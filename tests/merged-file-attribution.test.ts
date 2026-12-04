/**
 * Defect 1 — merged file counts as one bureau (2026-11-21).
 *
 * Live evidence: a merged upload marked all three bureaus
 * "Uploaded" / "3 of 3 uploaded", but the audit received Equifax
 * only — "1 of 3 reports", PARTIAL, no cross-bureau comparison.
 * Root cause: the upload slot was marked "uploaded" at upload time
 * and First Look's reports_received was derived from slot status,
 * not from the bureaus the parser actually read.
 *
 * The fix, per the owner's directive:
 * - The merged-file prompt splits by bureau section AND by
 *   side-by-side column position (TU | EX | EQ columns are never
 *   read as one column).
 * - One report record per bureau, each linked to the shared
 *   source_upload_id (the file's SHA-256).
 * - Every row is tagged with its own bureau; the same tradeline on
 *   more than one bureau is stored as separate per-bureau rows
 *   sharing the match key (creditor + last four — the key the §6.8
 *   comparison groups by; see the note in
 *   lib/audit/ingestion.ts on why the open date is evidence, not
 *   part of the key: making it part of the key would split one
 *   account and hide the open-date/balance difference).
 * - Cross-bureau comparison runs on those rows (balance, status,
 *   DOFD, payment grid, date-reported).
 * - The upload counter and the parser read the same source of
 *   truth: "3 of 3" displays only after three bureau segments
 *   exist in the store.
 *
 * Retest: a tri-merge file yields three report rows, per-bureau
 * tradeline counts > 0 for each bureau present, cross-bureau
 * mismatches detected, and letters drafted per bureau. A merged
 * file holding only one bureau's section leaves the other slots
 * empty and the audit PARTIAL.
 *
 * All fixtures are synthetic/invented (Jordan Lee). No real
 * consumer data; the fake Anthropic key is the repo-standard
 * leak-check marker.
 *
 * Run: npx vitest run tests/merged-file-attribution.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createHash } from "crypto";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";
import { runExtractionForSession } from "@/lib/audit/extraction-pipeline";
import {
  createSession,
  getSession,
  saveSession,
  __clearStoreForTests,
} from "@/lib/onboarding/store";
import { recordMergedUpload, uploadProgress } from "@/lib/onboarding/upload";
import { clearAudits, getAudit } from "@/lib/audit/store";
import { clearDocumentsStore, getDocument } from "@/lib/documents/store";
import { clearCommandCenterStore } from "@/lib/command-center/store";
import { POST as postAuditRun } from "@/app/api/audit/run/route";
import { POST as postDraft } from "@/app/api/documents/draft/route";
import { prepareConfirmationSet } from "@/lib/documents/engine";
import type { OnboardingSession } from "@/lib/onboarding/store";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";

let savedKey: string | undefined;
beforeEach(() => {
  __clearStoreForTests();
  clearAudits();
  clearDocumentsStore();
  clearCommandCenterStore();
  savedKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = FAKE_KEY;
});

afterEach(() => {
  __resetAnthropicForTests();
  __clearStoreForTests();
  clearAudits();
  clearDocumentsStore();
  clearCommandCenterStore();
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

function postJson(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function modelResponse(body: string) {
  return new Response(
    JSON.stringify({ content: [{ type: "text", text: body }], model: "claude-haiku-5-5" }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

/** The walk's synthetic tri-merge file, as plain text with one
 *  section per bureau. Capital One appears on all three bureaus:
 *  same last four and open date, a different balance on Experian
 *  ($1300 vs $1240) and a DOFD on Equifax only — both are §6.8
 *  mismatches the comparison must catch. Every bureau also has a
 *  current-status account with late marks in its payment history,
 *  so each bureau yields a face-of-report finding for the letters
 *  step. */
const TRI_MERGE_TXT = [
  "TransUnion",
  "Jordan Lee",
  "Account: Capital One Visa, ending 1111, Revolving, Current, balance $1240, opened 2018-06-01",
  "Account: Chase Freedom, ending 2222, Revolving, Current, balance $0, opened 2020-03-01",
  "Inquiry: QuickCash Online, 2026-10-01",
  "Experian",
  "Jordan Lee",
  "Account: Capital One Visa, ending 1111, Revolving, Current, balance $1300, opened 2018-06-01",
  "Account: Discover It, ending 4444, Revolving, Current, balance $300, opened 2019-04-01",
  "Inquiry: QuickCash Online, 2026-10-01",
  "Equifax",
  "Jordan Lee",
  "Account: Capital One Visa, ending 1111, Revolving, Current, balance $1240, opened 2018-06-01",
  "Inquiry: QuickCash Online, 2026-10-01",
].join("\n");

function triMergeAccount(
  creditor: string,
  lastFour: string,
  balance: number,
  lateMonth: string,
  lateMark: string,
  dofd?: string,
) {
  return {
    creditor,
    accountLastFour: lastFour,
    accountType: "Revolving",
    status: "Current",
    paymentStatus: "Current",
    balance,
    dateOpened: "2018-06-01",
    ...(dofd ? { dofd } : {}),
    paymentHistory: { [lateMonth]: lateMark, "2025-01": "OK" },
  };
}

/** A valid tri-merge model reply: one report per bureau found. */
const TRI_MERGE_REPLY = {
  reportDate: "2026-11-21",
  reportNumberLastFour: null,
  reports: [
    {
      bureau: "TransUnion",
      content: {
        personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
        addresses: [{ street: "123 Main St", city: "Springfield", state: "IL", zip: "62701" }],
        accounts: [
          triMergeAccount("Capital One", "1111", 1240, "2025-02", "30"),
          triMergeAccount("Chase Freedom", "2222", 0, "2025-02", "30"),
        ],
        inquiries: [{ company: "QuickCash Online", date: "2026-10-01", type: "hard" }],
        publicRecords: [],
      },
    },
    {
      bureau: "Experian",
      content: {
        personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
        addresses: [{ street: "123 Main St", city: "Springfield", state: "IL", zip: "62701" }],
        accounts: [
          triMergeAccount("Capital One", "1111", 1300, "2025-03", "60"),
          triMergeAccount("Discover It", "4444", 300, "2025-03", "30"),
        ],
        inquiries: [{ company: "QuickCash Online", date: "2026-10-01", type: "hard" }],
        publicRecords: [],
      },
    },
    {
      bureau: "Equifax",
      content: {
        personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
        addresses: [{ street: "123 Main St", city: "Springfield", state: "IL", zip: "62701" }],
        accounts: [triMergeAccount("Capital One", "1111", 1240, "2025-02", "30", "2024-01-15")],
        inquiries: [{ company: "QuickCash Online", date: "2026-10-01", type: "hard" }],
        publicRecords: [],
      },
    },
  ],
  unattributed: [],
};

/** A merged file holding one bureau's section only — the walk's
 *  Equifax-only case. */
const EQUIFAX_ONLY_REPLY = {
  reportDate: "2026-11-21",
  reportNumberLastFour: null,
  reports: [
    {
      bureau: "Equifax",
      content: {
        personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
        addresses: [],
        accounts: [triMergeAccount("Capital One", "1111", 1240, "2025-02", "30")],
        inquiries: [{ company: "QuickCash Online", date: "2026-10-01", type: "hard" }],
        publicRecords: [],
      },
    },
  ],
  unattributed: [],
};

const TRI_MERGE_BYTES = Buffer.from(TRI_MERGE_TXT, "utf8");
const TRI_MERGE_HASH = createHash("sha256").update(TRI_MERGE_BYTES).digest("hex");

/** A stored session for the synthetic consumer Jordan Lee, with a
 *  complete contact so letters can be drafted from it. */
function jordanSession(): OnboardingSession {
  const session = createSession("jordan-consumer");
  Object.assign(session.contact, {
    email: "jordan@example.com",
    phone: "+15551234567",
    mailingFirstName: "Jordan",
    mailingLastName: "Lee",
    mailingStreet: "123 Main St",
    mailingCity: "Springfield",
    mailingState: "IL",
    mailingZip: "62701",
    dateOfBirth: "1990-01-15",
    ssnLastFour: "1234",
  });
  saveSession(session);
  return session;
}

describe("merged-file prompt — section headers and side-by-side columns", () => {
  it("the merged prompt tells the model to split by section AND by column, never reading columns as one", async () => {
    let capturedPrompt = "";
    __setAnthropicFetchForTests(async (_url, init) => {
      const body = JSON.parse(init.body) as {
        messages: { content: { type: string; text?: string }[] }[];
      };
      capturedPrompt = body.messages[0].content.map((b) => b.text ?? "").join("\n");
      return modelResponse(JSON.stringify(TRI_MERGE_REPLY));
    });
    const result = await runExtractionForSession(
      (() => {
        const s = jordanSession();
        return s;
      })(),
      { bureau: "merged", fileName: "report.txt", fileType: "text/plain", bytes: TRI_MERGE_BYTES },
    );
    expect(capturedPrompt).toContain("side-by-side columns");
    expect(capturedPrompt).toContain("read each column as that column's bureau only");
    expect(capturedPrompt).toContain("never read as one column");
    expect(result).toBeUndefined();
  });
});

describe("tri-merge upload — three report rows, one per bureau", () => {
  async function uploadTriMerge(): Promise<OnboardingSession> {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(TRI_MERGE_REPLY)));
    const session = jordanSession();
    // The upload route's merged path: all three slots marked
    // uploaded at upload time, exactly as the live walk saw — and
    // the upload records stored on the session, as the route does.
    const { slots, records } = recordMergedUpload(session.uploadSlots, {
      fileName: "report.txt",
      fileType: "text/plain",
      fileSizeBytes: TRI_MERGE_BYTES.length,
    });
    session.uploadSlots = slots;
    session.uploadRecords = [...session.uploadRecords, ...records];
    session.extractionStatus = "reading";
    saveSession(session);
    await runExtractionForSession(session, {
      bureau: "merged",
      fileName: "report.txt",
      fileType: "text/plain",
      bytes: TRI_MERGE_BYTES,
      sourceUploadId: TRI_MERGE_HASH,
    });
    const stored = getSession(session.id);
    if (!stored) throw new Error("session lost");
    return stored;
  }

  it("three report rows, each linked to the shared source upload", async () => {
    const stored = await uploadTriMerge();
    expect(stored.extractionStatus).toBe("ready");
    expect(stored.reportDocuments).toHaveLength(3);
    const bureaus = stored.reportDocuments.map((d) => d.bureau).sort();
    expect(bureaus).toEqual(["Equifax", "Experian", "TransUnion"]);
    // One record per bureau, each linked to the shared source upload.
    for (const doc of stored.reportDocuments) {
      expect(doc.sourceUploadId).toBe(TRI_MERGE_HASH);
    }
    // Per-bureau tradeline counts > 0 for each bureau present.
    for (const doc of stored.reportDocuments) {
      expect(doc.content.accounts?.length ?? 0).toBeGreaterThan(0);
    }
    expect(stored.reportDocuments.find((d) => d.bureau === "TransUnion")?.content.accounts).toHaveLength(2);
    expect(stored.reportDocuments.find((d) => d.bureau === "Experian")?.content.accounts).toHaveLength(2);
    expect(stored.reportDocuments.find((d) => d.bureau === "Equifax")?.content.accounts).toHaveLength(1);
    // Every row is tagged with its own bureau.
    const rowsByBureau = new Map<string, number>();
    for (const row of stored.extractionRows) {
      rowsByBureau.set(row.bureau, (rowsByBureau.get(row.bureau) ?? 0) + 1);
    }
    expect(rowsByBureau.get("TransUnion")).toBe(2);
    expect(rowsByBureau.get("Experian")).toBe(2);
    expect(rowsByBureau.get("Equifax")).toBe(1);
  });

  it("the upload counter and the parser agree: 3 of 3 only with three segments", async () => {
    const stored = await uploadTriMerge();
    expect(uploadProgress(stored)).toMatchObject({ uploaded: 3, total: 3 });
    expect(stored.firstLook?.status).toBe("ready");
    if (stored.firstLook?.status === "ready") {
      expect(stored.firstLook.payload.reports_received).toEqual(["Experian", "Equifax", "TransUnion"]);
      expect(stored.firstLook.payload.reports_missing).toEqual([]);
      expect(stored.firstLook.payload.accounts_found).toBe(5);
    }
  });

  it("the audit receives all three bureaus, full label, with cross-bureau mismatches", async () => {
    const stored = await uploadTriMerge();
    const res = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: stored.id }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string };
    const run = getAudit(body.id);
    expect(run).toBeDefined();
    expect(run!.bureausReceived).toEqual(["Experian", "Equifax", "TransUnion"]);
    expect(run!.auditLabel).toBe("full");
    expect(run!.comparisonsNotRun).toEqual([]);
    // The same tradeline on three bureaus is stored as separate
    // per-bureau rows sharing the match key (creditor + last four),
    // so the comparison groups them into one table.
    const capitalOne = run!.deliverables.comparison.find((t) => t.creditor === "Capital One");
    expect(capitalOne).toBeDefined();
    expect(capitalOne!.bureausPresent).toEqual(["Experian", "Equifax", "TransUnion"]);
    const balanceRow = capitalOne!.rows.find((r) => r.field === "balance");
    expect(balanceRow).toBeDefined();
    expect(balanceRow!.values).toMatchObject({ TransUnion: "$1240", Experian: "$1300", Equifax: "$1240" });
    expect(balanceRow!.verdict).not.toBe("permissible_difference");
    // DOFD on Equifax only is a mismatch, not a silent split (one
    // account per bureau cannot show a display convention).
    const dofdRow = capitalOne!.rows.find((r) => r.field === "date_of_first_delinquency");
    expect(dofdRow).toBeDefined();
    expect(dofdRow!.verdict).not.toBe("permissible_difference");
    expect(run!.deliverables.executiveSummary.crossBureauDiscrepancies).toBeGreaterThan(0);
  });

  it("letters are drafted per bureau", async () => {
    const stored = await uploadTriMerge();
    const res = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: stored.id }));
    const body = (await res.json()) as { id: string };
    const run = getAudit(body.id);
    expect(run).toBeDefined();
    const set = prepareConfirmationSet(run!, "jordan-consumer");
    const draftRes = await postDraft(
      postJson("http://localhost/api/documents/draft", {
        auditRunId: run!.id,
        setId: set.id,
        sessionId: stored.id,
        identityEnclosures: { photoId: true, proofOfAddress: true },
        identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
      }),
    );
    expect(draftRes.status).toBe(200);
    const data = (await draftRes.json()) as { documents: { id: string }[] };
    expect(data.documents.length).toBeGreaterThan(0);
    const recipients = new Set(
      data.documents.map((d) => getDocument(d.id)?.recipientName).filter(Boolean),
    );
    // Letters go to at least two of the three bureaus — the
    // per-bureau findings each produce their bureau's letter.
    expect(recipients.size).toBeGreaterThanOrEqual(2);
  });
});

describe("merged file holding one bureau only — the walk's Equifax-only case", () => {
  it("the other slots go back to empty, First Look claims one bureau, the audit is PARTIAL", async () => {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(EQUIFAX_ONLY_REPLY)));
    const session = jordanSession();
    const { slots, records } = recordMergedUpload(session.uploadSlots, {
      fileName: "report.txt",
      fileType: "text/plain",
      fileSizeBytes: TRI_MERGE_BYTES.length,
    });
    session.uploadSlots = slots;
    session.uploadRecords = [...session.uploadRecords, ...records];
    session.extractionStatus = "reading";
    saveSession(session);
    // Before the read lands, the card must NOT claim 3 of 3: the
    // file was offered for all three bureaus but none is confirmed
    // yet (defect 1, 2026-11-21, second half — the walk saw the
    // card claim "3 of 3 uploaded" for a merged file that held
    // only Equifax). The card says the file was received and the
    // bureaus are awaiting the read.
    const preRead = uploadProgress(getSession(session.id)!);
    expect(preRead.uploaded).toBe(0);
    expect(preRead.label).toBe("File received");
    expect(preRead.mergedPending).toBe(true);
    expect(preRead.perBureau.map((b) => b.state)).toEqual(["awaiting-read", "awaiting-read", "awaiting-read"]);
    await runExtractionForSession(session, {
      bureau: "merged",
      fileName: "report.txt",
      fileType: "text/plain",
      bytes: TRI_MERGE_BYTES,
      sourceUploadId: TRI_MERGE_HASH,
    });
    const stored = getSession(session.id);
    if (!stored) throw new Error("session lost");
    expect(stored.extractionStatus).toBe("ready");
    expect(stored.reportDocuments).toHaveLength(1);
    expect(stored.reportDocuments[0].bureau).toBe("Equifax");
    // The parser read one segment: the counter follows the parser.
    expect(uploadProgress(stored)).toMatchObject({ uploaded: 1, total: 3 });
    expect(stored.uploadSlots.find((s) => s.bureau === "Experian")?.status).toBe("empty");
    expect(stored.uploadSlots.find((s) => s.bureau === "TransUnion")?.status).toBe("empty");
    expect(stored.uploadSlots.find((s) => s.bureau === "Equifax")?.status).toBe("uploaded");
    expect(stored.firstLook?.status).toBe("ready");
    if (stored.firstLook?.status === "ready") {
      expect(stored.firstLook.payload.reports_received).toEqual(["Equifax"]);
      expect(stored.firstLook.payload.reports_missing).toEqual(["Experian", "TransUnion"]);
    }
    const res = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: stored.id }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string };
    const run = getAudit(body.id);
    expect(run!.bureausReceived).toEqual(["Equifax"]);
    expect(run!.auditLabel).toBe("PARTIAL");
    expect(run!.comparisonsNotRun.join(" ")).toMatch(/no Experian report was received/);
    expect(run!.comparisonsNotRun.join(" ")).toMatch(/no TransUnion report was received/);
  });
});
