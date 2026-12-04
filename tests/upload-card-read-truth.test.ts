/**
 * Defect 1, second half — the Step 3 upload card must tell the
 * truth about what was READ (2026-11-21).
 *
 * Live evidence (walk on snapshot 49a26ffb): a merged file holding
 * only Equifax content was uploaded at Step 3. After the read, the
 * card still said "3 of 3 uploaded — one report is enough to
 * start", "Your reports are uploaded (3 of 3 uploaded) — they've
 * been read", and "Experian: Uploaded — synthetic-report.txt",
 * "Equifax: Uploaded", "TransUnion: Uploaded", while First Look on
 * the SAME page truthfully said "1 of 3 uploaded — Equifax read"
 * and the audit said "Bureaus received: Equifax".
 *
 * Root causes: (a) the wizard kept only the upload-time label in
 * state and the extraction poll never refreshed it; (b) the card
 * rendered slot status, which a merged upload marks for all three
 * bureaus before any read; (c) the merged tab copy was static.
 *
 * The fix: `uploadProgress(session)` is read-aware — before the
 * read it says "File received" with every bureau awaiting the
 * read; after the read it counts `bureausRead()`; the wizard page
 * stores that progress object and refreshes it from the poll; the
 * card renders per-bureau states from it.
 *
 * Each test here fails on the unfixed code (the old
 * `uploadProgress(slots)` counted slots: 3 of 3 before the read
 * and 3 of 3 after an Equifax-only read) and passes with the fix.
 *
 * All fixtures are synthetic/invented (Jordan Lee). No real
 * consumer data; the fake Anthropic key is the repo-standard
 * leak-check marker.
 *
 * Run: npx vitest run tests/upload-card-read-truth.test.ts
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
import type { OnboardingSession } from "@/lib/onboarding/store";
import { GET as getSessionSummary } from "@/app/api/onboarding/session/route";
import { GET as getExtraction } from "@/app/api/onboarding/extraction/route";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";

let savedKey: string | undefined;
beforeEach(() => {
  __clearStoreForTests();
  savedKey = process.env.ANTHROPIC_API_KEY;
process.env.ANTHROPIC_API_KEY=FAKE_KEY
});

afterEach(() => {
  __resetAnthropicForTests();
  __clearStoreForTests();
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
else process.env.ANTHROPIC_API_KEY=FAKE_KEY
});

function modelResponse(body: string) {
  return new Response(
    JSON.stringify({ content: [{ type: "text", text: body }], model: "claude-haiku-5-5" }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function account(creditor: string, lastFour: string, balance: number) {
  return {
    creditor,
    accountLastFour: lastFour,
    accountType: "Revolving",
    status: "Current",
    paymentStatus: "Current",
    balance,
    dateOpened: "2018-06-01",
    paymentHistory: { "2025-02": "30", "2025-01": "OK" },
  };
}

function report(bureau: string, accounts: ReturnType<typeof account>[]) {
  return {
    bureau,
    content: {
      personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
      addresses: [],
      accounts,
      inquiries: [{ company: "QuickCash Online", date: "2026-10-01", type: "hard" }],
      publicRecords: [],
    },
  };
}

/** The walk's Equifax-only merged file, as the model reports it. */
const EQUIFAX_ONLY_REPLY = {
  reportDate: "2026-11-21",
  reportNumberLastFour: null,
  reports: [report("Equifax", [account("Capital One", "1111", 1240)])],
  unattributed: [],
};

/** A true tri-merge file, as the model reports it. */
const TRI_MERGE_REPLY = {
  reportDate: "2026-11-21",
  reportNumberLastFour: null,
  reports: [
    report("TransUnion", [account("Capital One", "1111", 1240), account("Chase Freedom", "2222", 0)]),
    report("Experian", [account("Capital One", "1111", 1300), account("Discover It", "4444", 300)]),
    report("Equifax", [account("Capital One", "1111", 1240)]),
  ],
  unattributed: [],
};

const FILE_TXT = ["TransUnion", "Jordan Lee", "Equifax", "Jordan Lee"].join("\n");
const FILE_BYTES = Buffer.from(FILE_TXT, "utf8");
const FILE_HASH = createHash("sha256").update(FILE_BYTES).digest("hex");

/** A stored session for the synthetic consumer Jordan Lee. */
function jordanSession(): OnboardingSession {
  const session = createSession("jordan-consumer");
  Object.assign(session.contact, {
    email: "jordan@example.com",
    phone: "+15551234567",
    mailingFirstName: "Jordan",
    mailingLastName: "Lee",
  });
  saveSession(session);
  return session;
}

/** The upload route's merged path: all three slots marked uploaded
 *  at upload time, exactly as the live walk saw — and the upload
 *  records stored on the session, as the route does, so the card
 *  can tell a pending merged file from three separate uploads. */
function uploadMerged(session: OnboardingSession, fileName: string) {
  const { slots, records } = recordMergedUpload(session.uploadSlots, {
    fileName,
    fileType: "text/plain",
    fileSizeBytes: FILE_BYTES.length,
  });
  session.uploadSlots = slots;
  session.uploadRecords = [...session.uploadRecords, ...records];
  session.extractionStatus = "reading";
  saveSession(session);
}

async function runRead(session: OnboardingSession, reply: unknown, fileName: string) {
  __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(reply)));
  await runExtractionForSession(session, {
    bureau: "merged",
    fileName,
    fileType: "text/plain",
    bytes: FILE_BYTES,
    sourceUploadId: FILE_HASH,
  });
  const stored = getSession(session.id);
  if (!stored) throw new Error("session lost");
  return stored;
}

describe("upload card — single-bureau merged file (the walk's defect)", () => {
  it("before the read, the card says the file was received — never 3 of 3", async () => {
    const session = jordanSession();
    uploadMerged(session, "synthetic-report.txt");
    const card = uploadProgress(getSession(session.id)!);
    expect(card.uploaded).toBe(0);
    expect(card.label).toBe("File received");
    expect(card.mergedPending).toBe(true);
    expect(card.readSettled).toBe(false);
    expect(card.perBureau.map((b) => b.state)).toEqual([
      "awaiting-read",
      "awaiting-read",
      "awaiting-read",
    ]);
  });

  it("after the read, the card says 1 of 3 with Experian/TransUnion not received", async () => {
    const session = jordanSession();
    uploadMerged(session, "synthetic-report.txt");
    const stored = await runRead(session, EQUIFAX_ONLY_REPLY, "synthetic-report.txt");
    expect(stored.extractionStatus).toBe("ready");
    const card = uploadProgress(stored);
    expect(card.uploaded).toBe(1);
    expect(card.total).toBe(3);
    expect(card.label).toBe("1 of 3 uploaded");
    expect(card.partial).toBe(true);
    expect(card.readSettled).toBe(true);
    expect(card.received).toEqual(["Equifax"]);
    const byBureau = new Map(card.perBureau.map((b) => [b.bureau, b]));
    expect(byBureau.get("Experian")?.state).toBe("not-received");
    expect(byBureau.get("TransUnion")?.state).toBe("not-received");
    const equifax = byBureau.get("Equifax");
    expect(equifax?.state).toBe("received");
    expect(equifax?.fileName).toBe("synthetic-report.txt");
  });

  it("the session summary and the extraction poll return the same read-aware progress", async () => {
    const session = jordanSession();
    uploadMerged(session, "synthetic-report.txt");
    const stored = await runRead(session, EQUIFAX_ONLY_REPLY, "synthetic-report.txt");
    const summaryRes = await getSessionSummary(
      new Request(`http://localhost/api/onboarding/session?id=${encodeURIComponent(stored.id)}`),
    );
    expect(summaryRes.status).toBe(200);
    const summary = (await summaryRes.json()) as {
      uploadProgress?: { uploaded?: number; label?: string; received?: string[] };
    };
    expect(summary.uploadProgress?.uploaded).toBe(1);
    expect(summary.uploadProgress?.label).toBe("1 of 3 uploaded");
    expect(summary.uploadProgress?.received).toEqual(["Equifax"]);
    const exRes = await getExtraction(
      new Request(`http://localhost/api/onboarding/extraction?sessionId=${encodeURIComponent(stored.id)}`),
    );
    expect(exRes.status).toBe(200);
    const ex = (await exRes.json()) as {
      progress?: { uploaded?: number; label?: string; received?: string[] };
    };
    expect(ex.progress?.uploaded).toBe(1);
    expect(ex.progress?.label).toBe("1 of 3 uploaded");
    expect(ex.progress?.received).toEqual(["Equifax"]);
  });
});

describe("upload card — true tri-merge file", () => {
  it("after the read, the card says 3 of 3 with every bureau received", async () => {
    const session = jordanSession();
    uploadMerged(session, "report.txt");
    const stored = await runRead(session, TRI_MERGE_REPLY, "report.txt");
    expect(stored.extractionStatus).toBe("ready");
    const card = uploadProgress(stored);
    expect(card.uploaded).toBe(3);
    expect(card.label).toBe("3 of 3 uploaded");
    expect(card.partial).toBe(false);
    expect(card.readSettled).toBe(true);
    expect(card.received).toEqual(["Experian", "Equifax", "TransUnion"]);
    expect(card.perBureau.map((b) => b.state)).toEqual([
      "received",
      "received",
      "received",
    ]);
  });
});
