/**
 * Real-report extraction tests — Pass 1, Wave 2.
 *
 * Synthetic data only (repo convention: Jordan Lee / 123 Main St /
 * Springfield IL 62701 / jordan@example.com). No real consumer data,
 * no real report content, no full SSN, no full account number
 * anywhere in this file. The "model" is a fake fetch returning canned
 * JSON; no real API call is ever made.
 *
 * Covers: extractReportFromBytes validation (all-or-nothing), the
 * merged split + unattributed reporting, the async pipeline status
 * transitions, the upload route returning "reading" immediately, the
 * extraction-status endpoint, the audit-run { sessionId } path, and
 * the session route masking the SSN last-4.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
  getAnthropicDiagnostics,
} from "@/lib/integrations/anthropic-client";
import { extractReportFromBytes, CHUNK_PAGES, userReasonForExtractionFailure } from "@/lib/audit/extract-model";
import { runExtractionForSession, rowsFromAccounts, categoryForAccount } from "@/lib/audit/extraction-pipeline";
import { createSession, getSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { clearAudits } from "@/lib/audit/store";
import { POST as postUpload } from "@/app/api/onboarding/upload/route";
import { GET as getExtraction } from "@/app/api/onboarding/extraction/route";
import { GET as getSessionRoute } from "@/app/api/onboarding/session/route";
import { POST as postAuditRun } from "@/app/api/audit/run/route";
import type { ReportDocument } from "@/lib/audit/types";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";
const FAKE_BYTES = Buffer.from("%PDF-1.4 fake report bytes");

function modelResponse(text: string) {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text }],
        usage: { input_tokens: 4000, output_tokens: 900 },
      }),
  };
}

/** A valid model reply for Jordan Lee's Experian report. ZIP 62701
 *  (5 digits) and a six-digit balance are in here on purpose: the
 *  digit-run rule must NOT reject them. */
const JORDAN_EXPERIAN = {
  reportDate: "2026-11-10",
  reportNumberLastFour: "4321",
  reports: [
    {
      bureau: "Experian",
      content: {
        personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-01-15", ssnLastFour: "1234" },
        addresses: [{ street: "123 Main St", city: "Springfield", state: "IL", zip: "62701", current: true }],
        accounts: [
          {
            creditor: "First Bank Card",
            accountLastFour: "1234",
            accountType: "Revolving",
            status: "Charged off",
            paymentStatus: "Charged off",
            balance: 123456,
            dateOpened: "2019-03-01",
            dofd: "2021-05-01",
            dateReported: "2026-11-01",
          },
          {
            creditor: "Auto Finance Co",
            accountLastFour: "9876",
            accountType: "Auto",
            status: "Open",
            paymentStatus: "Current",
            balance: 8400,
            dateOpened: "2022-01-15",
            dateReported: "2026-11-01",
          },
        ],
        inquiries: [{ company: "Car Dealer", date: "2024-12-01", type: "hard" }],
        publicRecords: [],
      },
    },
  ],
  unattributed: [],
};

function jordanMerged(): unknown {
  const clone = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as {
    reports: Record<string, unknown>[];
    unattributed: unknown[];
    [key: string]: unknown;
  };
  clone.reports.push(
    {
      bureau: "Equifax",
      content: {
        personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-01-15", ssnLastFour: "1234" },
        accounts: [
          {
            creditor: "First Bank Card",
            accountLastFour: "1234",
            accountType: "Revolving",
            status: "Charged off",
            paymentStatus: "Charged off",
            balance: 123456,
            dateOpened: "2019-03-01",
            dofd: "2021-05-01",
            dateReported: "2026-11-01",
          },
        ],
        inquiries: [],
        publicRecords: [],
      },
    },
    {
      bureau: "TransUnion",
      content: {
        personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-01-15", ssnLastFour: "1234" },
        accounts: [],
        inquiries: [{ company: "Furniture Store", date: "2025-06-01", type: "hard" }],
        publicRecords: [
          { kind: "judgment", filedDate: "2020-03-01", status: "Satisfied", balance: 0, paid: true },
        ],
      },
    },
  );
  clone.unattributed = [
    { description: "An account printed between sections with no bureau heading", reason: "No bureau section heading" },
  ];
  return clone;
}

describe("extractReportFromBytes — validation", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    __resetAnthropicForTests();
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
  });

  function fakeModel(reply: unknown) {
    const text = typeof reply === "string" ? reply : JSON.stringify(reply);
    __setAnthropicFetchForTests(async () => modelResponse(text));
  }

  it("happy path: valid ReportDocuments + counts, ZIP and long balances not rejected", async () => {
    fakeModel(JORDAN_EXPERIAN);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.documents).toHaveLength(1);
    expect(result.documents[0].bureau).toBe("Experian");
    expect(result.documents[0].reportDate).toBe("2026-11-10");
    expect(result.documents[0].reportNumber).toBe("•••• 4321");
    expect(result.documents[0].pages).toEqual([{ pageNumber: 1, readable: true }]);
    expect(result.documents[0].content.accounts).toHaveLength(2);
    expect(result.documents[0].content.accounts?.[0].accountLastFour).toBe("1234");
    expect(result.documents[0].content.personalInfo?.ssnLastFour).toBe("1234");
    expect(result.counts).toEqual({ accounts: 2, inquiries: 1, publicRecords: 0 });
    expect(result.unattributed).toEqual([]);
  });

  it("merged split: three documents, right bureaus, unattributed reported", async () => {
    fakeModel(jordanMerged());
    const result = await extractReportFromBytes({
      bureau: "merged",
      fileName: "merged.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.documents.map((d) => d.bureau).sort()).toEqual(["Equifax", "Experian", "TransUnion"]);
    expect(result.counts).toEqual({ accounts: 3, inquiries: 2, publicRecords: 1 });
    expect(result.unattributed).toHaveLength(1);
    const tu = result.documents.find((d) => d.bureau === "TransUnion");
    expect(tu?.content.publicRecords?.[0].kind).toBe("judgment");
  });

  it("sends the PDF as a document block with 16384 max tokens", async () => {
    let capturedBody = "";
    __setAnthropicFetchForTests(async (_url, init) => {
      capturedBody = init.body;
      return modelResponse(JSON.stringify(JORDAN_EXPERIAN));
    });
    await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    const body = JSON.parse(capturedBody) as {
      max_tokens: number;
      messages: { content: { type: string; source?: { media_type: string; data: string } }[] }[];
    };
    expect(body.max_tokens).toBe(16384);
    const blocks = body.messages[0].content;
    expect(blocks[1].type).toBe("document");
    expect(blocks[1].source?.media_type).toBe("application/pdf");
    expect(blocks[1].source?.data).toBe(FAKE_BYTES.toString("base64"));
  });

  it("sends a photo as an image block with the file's media type", async () => {
    let capturedBody = "";
    __setAnthropicFetchForTests(async (_url, init) => {
      capturedBody = init.body;
      return modelResponse(JSON.stringify(JORDAN_EXPERIAN));
    });
    await extractReportFromBytes({
      bureau: "Experian",
      fileName: "photo.jpg",
      fileType: "image/jpeg",
      bytes: FAKE_BYTES,
    });
    const body = JSON.parse(capturedBody) as {
      messages: { content: { type: string; source?: { media_type: string } }[] }[];
    };
    expect(body.messages[0].content[1].type).toBe("image");
    expect(body.messages[0].content[1].source?.media_type).toBe("image/jpeg");
  });

  it("rejects a dashed full SSN in a free-text field", async () => {
    const bad = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as typeof JORDAN_EXPERIAN;
    (bad.reports[0].content.accounts as Record<string, unknown>[])[0].remarks = "Call 123-45-6789 to verify";
    fakeModel(bad);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/Social Security/i);
    expect(getAnthropicDiagnostics().some((d) => d.reason === "invalid_response")).toBe(true);
  });

  it("rejects a 9-digit SSN in a free-text field", async () => {
    const bad = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as typeof JORDAN_EXPERIAN;
    (bad.reports[0].content.accounts as Record<string, unknown>[])[0].specialComment = "SSN on file 123456789";
    fakeModel(bad);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/Social Security/i);
  });

  it("does NOT reject a 5-digit ZIP or a long balance in free text", async () => {
    const ok = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as typeof JORDAN_EXPERIAN;
    (ok.reports[0].content.accounts as Record<string, unknown>[])[0].remarks = "Mailed to 62701, balance 123456 confirmed";
    fakeModel(ok);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(true);
  });

  it("2026-11-22: reads the account number as each bureau prints it; never keeps a full number", async () => {
    const cases: Array<[Record<string, unknown>, string | null, string | null]> = [
      [{ accountNumber: "411111222233****" }, null, "411111"], // TransUnion: start shown
      [{ accountNumber: "000987XXXXX" }, null, "000987"], // Experian: start shown
      [{ accountNumber: "*KQWP" }, "KQWP", null], // Equifax: end shown, letters
      [{ accountNumber: "371234****0011" }, "0011", "371234"], // full number, truncated by the model
      [{ accountNumber: "4111112222337781" }, "7781", "411111"], // full number slipped through: truncated here
      [{ accountLastFour: "123456789012" }, "9012", "123456"], // legacy field, full number: truncated
      [{ accountNumber: "12" }, null, null], // unreadable: kept, flagged
    ];
    for (const [fields, lastFour, prefix] of cases) {
      const doc = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as typeof JORDAN_EXPERIAN;
      const account = (doc.reports[0].content.accounts as Record<string, unknown>[])[0];
      delete account.accountLastFour;
      Object.assign(account, fields);
      fakeModel(doc);
      const result = await extractReportFromBytes({ bureau: "Experian", fileName: "experian.pdf", fileType: "application/pdf", bytes: FAKE_BYTES });
      expect(result.ok, JSON.stringify(fields)).toBe(true);
      if (!result.ok) continue;
      const read = result.documents[0].content.accounts![0];
      expect(read.accountLastFour, JSON.stringify(fields)).toBe(lastFour);
      expect(read.accountNumberPrefix ?? null, JSON.stringify(fields)).toBe(prefix);
      expect(JSON.stringify(read)).not.toMatch(/\d{11,}/);
    }
  });

  it("rejects a missing creditor; a missing last four is kept as null, never invented", async () => {
    const noCreditor = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as typeof JORDAN_EXPERIAN;
    delete (noCreditor.reports[0].content.accounts as Record<string, unknown>[])[0].creditor;
    fakeModel(noCreditor);
    expect(
      (await extractReportFromBytes({ bureau: "Experian", fileName: "e.pdf", fileType: "application/pdf", bytes: FAKE_BYTES })).ok,
    ).toBe(false);

    // Chain fix round 2: the report simply prints no account number
    // for this account, so the account is KEPT with accountLastFour
    // null and flagged "account number not printed on the report" —
    // the old behaviour dropped the whole account (and the whole
    // chunk) from the counts. A PRESENT but malformed last four
    // ("12") still fails the chunk — see the test above.
    const noLastFour = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as typeof JORDAN_EXPERIAN;
    delete (noLastFour.reports[0].content.accounts as Record<string, unknown>[])[0].accountLastFour;
    fakeModel(noLastFour);
    const kept = await extractReportFromBytes({ bureau: "Experian", fileName: "e.pdf", fileType: "application/pdf", bytes: FAKE_BYTES });
    expect(kept.ok).toBe(true);
    if (kept.ok) {
      const doc = kept.documents[0];
      expect(doc?.content.accounts?.[0]?.accountLastFour).toBeNull();
    }
  });

  it("rejects malformed JSON and wrong shapes", async () => {
    fakeModel("this is not json {");
    expect(
      (await extractReportFromBytes({ bureau: "Experian", fileName: "e.pdf", fileType: "application/pdf", bytes: FAKE_BYTES })).ok,
    ).toBe(false);

    fakeModel({ reports: "not an array" });
    expect(
      (await extractReportFromBytes({ bureau: "Experian", fileName: "e.pdf", fileType: "application/pdf", bytes: FAKE_BYTES })).ok,
    ).toBe(false);

    fakeModel({ reports: [{ bureau: "Mars", content: {} }] });
    expect(
      (await extractReportFromBytes({ bureau: "Experian", fileName: "e.pdf", fileType: "application/pdf", bytes: FAKE_BYTES })).ok,
    ).toBe(false);

    // Single-bureau upload attributed to a different bureau.
    fakeModel(JORDAN_EXPERIAN);
    expect(
      (await extractReportFromBytes({ bureau: "Equifax", fileName: "e.pdf", fileType: "application/pdf", bytes: FAKE_BYTES })).ok,
    ).toBe(false);
  });

  it("captures a furnisher address when the report prints one, as printed", async () => {
    const withAddress = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as typeof JORDAN_EXPERIAN;
    (withAddress.reports[0].content.accounts as Record<string, unknown>[])[0].furnisherAddress =
      "PO Box 100, Springfield, IL 62701";
    fakeModel(withAddress);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.documents[0].content.accounts![0].furnisherAddress).toBe("PO Box 100, Springfield, IL 62701");
      // The other account shows no address — absent means absent.
      expect(result.documents[0].content.accounts![1].furnisherAddress).toBeUndefined();
    }
  });

  it("an empty furnisher address means the report shows none — nothing is stored", async () => {
    const blank = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as typeof JORDAN_EXPERIAN;
    (blank.reports[0].content.accounts as Record<string, unknown>[])[0].furnisherAddress = "   ";
    fakeModel(blank);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.documents[0].content.accounts![0].furnisherAddress).toBeUndefined();
  });

  it("rejects a non-string furnisher address — all-or-nothing, nothing is stored", async () => {
    const bad = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as typeof JORDAN_EXPERIAN;
    (bad.reports[0].content.accounts as Record<string, unknown>[])[0].furnisherAddress = 62701;
    fakeModel(bad);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/furnisher address/i);
  });

  it("rejects an SSN last-four that is not exactly 4 digits", async () => {
    const bad = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as typeof JORDAN_EXPERIAN;
    (bad.reports[0].content.personalInfo as Record<string, unknown>).ssnLastFour = "123456789";
    fakeModel(bad);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "e.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(false);
  });

  it("refuses without a key and never calls fetch", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    let calls = 0;
    __setAnthropicFetchForTests(async () => {
      calls += 1;
      return modelResponse(JSON.stringify(JORDAN_EXPERIAN));
    });
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "e.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(false);
    expect(calls).toBe(0);
    if (!result.ok) expect(result.reason).toMatch(/not connected/i);
  });

  it("a failed validation records a diagnostic without model prose or the key", async () => {
    fakeModel("not json");
    const before = getAnthropicDiagnostics().length;
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "e.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(false);
    const diagnostics = getAnthropicDiagnostics().slice(before);
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(JSON.stringify(diagnostics)).not.toContain(FAKE_KEY);
    expect(JSON.stringify(diagnostics)).not.toContain("not json");
  });
});

describe("rowsFromAccounts — deterministic First Look rows", () => {
  it("derives category and flags from the account input", () => {
    const docs: ReportDocument[] = [
      {
        bureau: "Experian",
        reportDate: "2026-11-10",
        pages: [{ pageNumber: 1, readable: true }],
        content: {
          accounts: [
            {
              creditor: "Old Store Card",
              accountLastFour: "3333",
              status: "Charged off",
              paymentStatus: "Charged off",
              balance: 410,
              dateOpened: "2015-02-01",
              dofd: "2017-01-01",
              dateReported: "2026-11-01",
            },
            {
              creditor: "Current Card",
              accountLastFour: "5555",
              status: "Current",
              paymentStatus: "Current",
              balance: 100,
              pastDue: 150,
              dateOpened: "2020-01-01",
              dateReported: "2026-11-01",
              paymentHistory: { "2026-09": "30" },
            },
            {
              creditor: "Closed Card",
              accountLastFour: "7777",
              status: "Closed",
              paymentStatus: "Current",
              balance: 0,
              dateOpened: "2018-01-01",
              dateClosed: "2025-01-01",
              dateReported: "2026-11-01",
            },
          ],
        },
      },
    ];
    const rows = rowsFromAccounts(docs);
    expect(rows).toHaveLength(3);
    const chargedOff = rows.find((r) => r.accountLastFour === "3333");
    expect(chargedOff?.category).toBe("charge-off");
    // DOFD 2017-01-01 → § 1681c period ended 2024-06-30, before the
    // 2026-11-10 report date.
    expect(chargedOff?.pastReportingPeriod).toBe(true);
    expect(chargedOff?.missingExpectedDate).toBeUndefined();
    const current = rows.find((r) => r.accountLastFour === "5555");
    expect(current?.category).toBe("late");
    expect(current?.statusCurrentWithLateMarks).toBe(true);
    expect(current?.pastDueGreaterThanBalance).toBe(true);
    const closed = rows.find((r) => r.accountLastFour === "7777");
    expect(closed?.closedStillUpdating).toBe(true);
    expect(categoryForAccount({ creditor: "X", accountLastFour: "0000", status: "Collection" })).toBe("collection");
  });

  it("flags a charge-off with no DOFD and an account missing its open date", () => {
    const docs: ReportDocument[] = [
      {
        bureau: "Equifax",
        reportDate: "2026-11-10",
        pages: [{ pageNumber: 1, readable: true }],
        content: {
          accounts: [
            {
              creditor: "No Dofd Collections",
              accountLastFour: "1111",
              status: "Collection",
              paymentStatus: "Collection",
              balance: 500,
            },
          ],
        },
      },
    ];
    const rows = rowsFromAccounts(docs);
    expect(rows[0].category).toBe("collection");
    expect(rows[0].chargeOffMissingDofd).toBe(true);
    expect(rows[0].missingExpectedDate).toBe("date opened");
  });
});

describe("extraction pipeline — status transitions", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    __resetAnthropicForTests();
    __clearStoreForTests();
    clearAudits();
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
    __clearStoreForTests();
  });

  it("reading → ready: stores documents, counts, and a real First Look", async () => {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(JORDAN_EXPERIAN)));
    const session = createSession("jordan-consumer");
    session.uploadSlots.forEach((s) => {
      if (s.bureau === "Experian") s.status = "uploaded";
    });
    await runExtractionForSession(session, {
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    const stored = getSession(session.id);
    expect(stored?.extractionStatus).toBe("ready");
    expect(stored?.extractionCounts).toEqual({ accounts: 2, inquiries: 1, publicRecords: 0 });
    expect(stored?.reportDocuments).toHaveLength(1);
    expect(stored?.extractionUnattributed).toBe(0);
    expect(stored?.firstLook?.status).toBe("ready");
    if (stored?.firstLook?.status === "ready") {
      expect(stored.firstLook.payload.accounts_found).toBe(2);
      expect(stored.firstLook.payload.negative_items_found).toBe(1);
    }
  });

  it("no bytes → failed with the plain-words reason", async () => {
    const session = createSession("jordan-consumer");
    await runExtractionForSession(session, {
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: null,
    });
    const stored = getSession(session.id);
    expect(stored?.extractionStatus).toBe("failed");
    expect(stored?.extractionFailureReason).toBe("No file bytes were received — upload the file again.");
    expect(stored?.reportDocuments).toEqual([]);
  });

  it("model not configured → failed with the not-connected reason", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const session = createSession("jordan-consumer");
    await runExtractionForSession(session, {
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    const stored = getSession(session.id);
    expect(stored?.extractionStatus).toBe("failed");
    expect(stored?.extractionFailureReason).toBe("The report reader is not connected yet — try again later.");
  });

  it("a failed re-upload keeps the previous ready documents and counts", async () => {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(JORDAN_EXPERIAN)));
    const session = createSession("jordan-consumer");
    await runExtractionForSession(session, {
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(getSession(session.id)?.extractionStatus).toBe("ready");
    // The re-upload fails validation.
    __setAnthropicFetchForTests(async () => modelResponse("not json"));
    await runExtractionForSession(session, {
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    const stored = getSession(session.id);
    expect(stored?.extractionStatus).toBe("failed");
    expect(stored?.extractionFailureReason).toMatch(/couldn't read/i);
    expect(stored?.reportDocuments).toHaveLength(1);
    expect(stored?.extractionCounts).toEqual({ accounts: 2, inquiries: 1, publicRecords: 0 });
  });
});

describe("upload + extraction routes — async status", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    __resetAnthropicForTests();
    __clearStoreForTests();
    clearAudits();
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
    __clearStoreForTests();
  });

  function postJson(url: string, body: unknown) {
    return new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function waitForStatus(sessionId: string, want: string, timeoutMs = 5000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const res = await getExtraction(
        new Request(`http://localhost/api/onboarding/extraction?sessionId=${sessionId}`),
      );
      const body = (await res.json()) as { status: string; counts: unknown; bureaus: string[]; unattributed: number };
      if (body.status === want) return body;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`extraction never reached ${want}`);
  }

  it("upload returns immediately with reading; extraction later reports ready with counts", async () => {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(jordanMerged())));
    const session = createSession("jordan-consumer");
    const res = await postUpload(
      postJson("http://localhost/api/onboarding/upload", {
        sessionId: session.id,
        merged: true,
        fileName: "merged.pdf",
        fileType: "application/pdf",
        fileSizeBytes: FAKE_BYTES.length,
        fileData: FAKE_BYTES.toString("base64"),
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { extractionStatus: string };
    expect(body.extractionStatus).toBe("reading");
    const ready = await waitForStatus(session.id, "ready");
    expect(ready.counts).toEqual({ accounts: 3, inquiries: 2, publicRecords: 1 });
    expect(ready.bureaus.sort()).toEqual(["Equifax", "Experian", "TransUnion"]);
    expect(ready.unattributed).toBe(1);
    const stored = getSession(session.id);
    expect(stored?.reportDocuments).toHaveLength(3);
    expect(stored?.firstLook?.status).toBe("ready");
  });

  it("metadata-only upload → extraction reports failed with the no-bytes reason", async () => {
    const session = createSession("jordan-consumer");
    const res = await postUpload(
      postJson("http://localhost/api/onboarding/upload", {
        sessionId: session.id,
        bureau: "Experian",
        fileName: "experian.pdf",
        fileType: "application/pdf",
        fileSizeBytes: 1234,
      }),
    );
    expect(res.status).toBe(200);
    const failed = await waitForStatus(session.id, "failed");
    expect(failed.counts).toBeNull();
    const stored = getSession(session.id);
    expect(stored?.extractionFailureReason).toBe("No file bytes were received — upload the file again.");
  });

  it("GET extraction: 400 without sessionId, 404 for an unknown session", async () => {
    const noId = await getExtraction(new Request("http://localhost/api/onboarding/extraction"));
    expect(noId.status).toBe(400);
    const unknown = await getExtraction(
      new Request("http://localhost/api/onboarding/extraction?sessionId=sess_nope"),
    );
    expect(unknown.status).toBe(404);
  });

  it("GET extraction on a fresh session reports idle with null counts", async () => {
    const session = createSession("jordan-consumer");
    const res = await getExtraction(
      new Request(`http://localhost/api/onboarding/extraction?sessionId=${session.id}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      status: string;
      counts: unknown;
      failureReason: unknown;
      bureaus: string[];
      unattributed: number;
      unattributedItems: unknown[];
      slots: unknown;
    };
    expect(body).toEqual({
      status: "idle",
      counts: null,
      failureReason: null,
      bureaus: [],
      unattributed: 0,
      unattributedItems: [],
      completedAt: null,
      partial: null,
      // Live page progress (2026-11-22): nothing is being read.
      readProgress: null,
      // The wizard refreshes the upload slots from this same poll
      // (Tier 4, S1-12): detected bureau/date/number/page count and
      // unreadable pages surface on the slots after a read.
      slots: session.uploadSlots,
      // Read-aware upload progress (defect 1, 2026-11-21, second
      // half): the poll refreshes the Step 3 headline from this
      // field, which counts bureaus actually read. A fresh session
      // has read nothing.
      progress: {
        uploaded: 0,
        total: 3,
        label: "0 of 3 uploaded",
        partial: false,
        received: [],
        reading: false,
        readSettled: false,
        mergedPending: false,
        perBureau: [
          { bureau: "Experian", state: "not-received", fileName: null, reportDate: null, pageCount: null, unreadablePages: [] },
          { bureau: "Equifax", state: "not-received", fileName: null, reportDate: null, pageCount: null, unreadablePages: [] },
          { bureau: "TransUnion", state: "not-received", fileName: null, reportDate: null, pageCount: null, unreadablePages: [] },
        ],
      },
    });
  });
});

describe("audit-run { sessionId } path", () => {
  beforeEach(() => {
    __clearStoreForTests();
    clearAudits();
  });

  afterEach(() => {
    __clearStoreForTests();
  });

  function postJson(url: string, body: unknown) {
    return new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("400 when no extracted report is stored for the session", async () => {
    const session = createSession("jordan-consumer");
    const res = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: session.id }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("No extracted report is stored for this session yet.");
  });

  it("404 for an unknown session", async () => {
    const res = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: "sess_nope" }));
    expect(res.status).toBe(404);
  });

  it("happy path returns the same summary shape and records auditRunId", async () => {
    const session = createSession("jordan-consumer");
    session.reportDocuments = [
      {
        bureau: "Experian",
        reportDate: "2026-11-10",
        pages: [{ pageNumber: 1, readable: true }],
        content: {
          personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-01-15", ssnLastFour: "1234" },
          accounts: [
            {
              creditor: "First Bank Card",
              accountLastFour: "1234",
              status: "Charged off",
              paymentStatus: "Charged off",
              balance: 2500,
              dateOpened: "2019-03-01",
              dofd: "2021-05-01",
              dateReported: "2026-11-01",
            },
          ],
          inquiries: [{ company: "Car Dealer", date: "2024-12-01", type: "hard" }],
        },
      },
    ];
    session.extractionStatus = "ready";
    const res = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: session.id }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      id: string;
      auditLabel: string;
      bureausReceived: string[];
      findings: number;
      accountsExamined: number;
      cards: number;
      qualityGate: { passed: boolean };
      engine: string;
      modelCalls: number;
    };
    expect(typeof body.id).toBe("string");
    expect(body.auditLabel).toBe("PARTIAL");
    expect(body.bureausReceived).toEqual(["Experian"]);
    expect(body.accountsExamined).toBe(1);
    expect(body.engine).toBe("deterministic-rules");
    expect(body.modelCalls).toBe(0);
    expect(getSession(session.id)?.auditRunId).toBe(body.id);
  });
});

describe("session route masks the SSN last-4", () => {
  beforeEach(() => {
    __clearStoreForTests();
  });

  afterEach(() => {
    __clearStoreForTests();
  });

  it("GET ?id= returns •••-••-1234, never the raw digits", async () => {
    const session = createSession("jordan-consumer");
    session.contact.ssnLastFour = "1234";
    session.contact.dateOfBirth = "1990-01-15";
    const res = await getSessionRoute(new Request(`http://localhost/api/onboarding/session?id=${session.id}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { contact: { ssnLastFour: string; dateOfBirth: string } };
    expect(body.contact.ssnLastFour).toBe("•••-••-1234");
    expect(body.contact.dateOfBirth).toBe("1990-01-15");
    expect(JSON.stringify(body)).not.toContain('"ssnLastFour":"1234"');
  });

  it("a session with no SSN still returns null for ssnLastFour", async () => {
    const session = createSession("jordan-consumer");
    const res = await getSessionRoute(new Request(`http://localhost/api/onboarding/session?id=${session.id}`));
    const body = (await res.json()) as { contact: { ssnLastFour: string | null } };
    expect(body.contact.ssnLastFour).toBeNull();
  });
});

describe("chunked extraction — long reports (extraction fix, 2026-11-19)", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    __resetAnthropicForTests();
    __clearStoreForTests();
    clearAudits();
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
    __clearStoreForTests();
  });

  /** A real 12-page PDF (pdf-lib), so the extractor takes the
   *  chunked path: 5 + 5 + 2 pages. */
  async function twelvePagePdf(): Promise<Buffer> {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < 12; i++) pdf.addPage([612, 792]);
    return Buffer.from(await pdf.save());
  }

  /** Fake model that answers each call from a queue, in order. */
  function queuedModel(replies: unknown[]) {
    let calls = 0;
    const prompts: string[] = [];
    __setAnthropicFetchForTests(async (_url, init) => {
      calls += 1;
      const body = JSON.parse(init.body) as {
        messages: { content: { type: string; text?: string }[] }[];
      };
      prompts.push(body.messages[0].content.map((b) => b.text ?? "").join("\n"));
      const next = replies.shift();
      return modelResponse(typeof next === "string" ? next : JSON.stringify(next));
    });
    return {
      calls: () => calls,
      prompts: () => prompts,
    };
  }

  /** Fake model that answers per chunk, keyed by the page range in
   *  the prompt — the honest model of the real API, where each
   *  call's reply depends on its own chunk, not on global arrival
   *  order. Needed now that chunks run in parallel (F-3): a shared
   *  queue hands chunk 3 the reply meant as chunk 2's retry, so
   *  any test with a per-chunk failure plan must use this one.
   *  Each chunk's replies are consumed in attempt order. */
  function chunkedModel(plan: Record<string, unknown[]>) {
    let calls = 0;
    __setAnthropicFetchForTests(async (_url, init) => {
      calls += 1;
      const body = JSON.parse(init.body) as {
        messages: { content: { type: string; text?: string }[] }[];
      };
      const prompt = body.messages[0].content.map((b) => b.text ?? "").join("\n");
      const match = /pages (\d+)–(\d+) of a (\d+)-page report/.exec(prompt);
      if (!match) throw new Error(`fake model got a prompt with no page range: ${prompt.slice(0, 120)}`);
      const replies = plan[`${match[1]}-${match[2]}`];
      if (!replies) throw new Error(`fake model has no reply planned for chunk ${match[1]}–${match[2]}`);
      const next = replies.shift();
      if (next === undefined) throw new Error(`fake model ran out of replies for chunk ${match[1]}–${match[2]}`);
      return modelResponse(typeof next === "string" ? next : JSON.stringify(next));
    });
    return {
      calls: () => calls,
    };
  }

  function experianChunk(accounts: unknown[], extra: Record<string, unknown> = {}) {
    return {
      reportDate: "2026-11-10",
      reportNumberLastFour: "4321",
      reports: [
        {
          bureau: "Experian",
          content: {
            personalInfo: { legalName: "Jordan Lee", ssnLastFour: "1234" },
            accounts,
            inquiries: [],
            publicRecords: [],
            ...extra,
          },
        },
      ],
      unattributed: [],
    };
  }

  const BANK = { creditor: "First Bank Card", accountLastFour: "1234", status: "Charged off", balance: 1000 };
  const AUTO = { creditor: "Auto Finance Co", accountLastFour: "9876", status: "Open", balance: 8400 };

  it("a 12-page report extracts end to end in chunks, dedupes an account split across a page boundary, and records the pages read", async () => {
    const spy = queuedModel([
      experianChunk([BANK]),
      experianChunk([BANK, AUTO]),
      experianChunk([], { inquiries: [{ company: "Car Dealer", date: "2024-12-01", type: "hard" }] }),
    ]);
    const bytes = await twelvePagePdf();
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(spy.calls()).toBe(3);
    expect(result.documents).toHaveLength(1);
    // The same account printed at the chunk boundary is counted once.
    expect(result.documents[0].content.accounts).toHaveLength(2);
    expect(result.counts).toEqual({ accounts: 2, inquiries: 1, publicRecords: 0 });
    expect(result.partial).toBeUndefined();
    // Pages actually read, per document — not a single placeholder.
    expect(result.documents[0].pages.map((p) => p.pageNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // Each chunk's prompt names its page range.
    expect(spy.prompts()[0]).toContain("pages 1–5 of a 12-page report");
    expect(spy.prompts()[1]).toContain("pages 6–10 of a 12-page report");
    expect(spy.prompts()[2]).toContain("pages 11–12 of a 12-page report");
    expect(CHUNK_PAGES).toBe(5);
  });

  it("boolean coercion: Yes/No/1/0 and numeric last-fours are accepted; a genuinely uninterpretable value still fails the chunk", async () => {
    const coerced = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as {
      reports: { bureau: string; content: Record<string, unknown> }[];
    };
    const coercedContent = coerced.reports[0].content;
    const account = (coercedContent.accounts as Record<string, unknown>[])[0];
    account.disputeNotation = "Yes";
    account.accountLastFour = 1234;
    (coercedContent.personalInfo as Record<string, unknown>).deceased = "No";
    (coercedContent.personalInfo as Record<string, unknown>).ssnLastFour = 1234;
    (coercedContent.addresses as Record<string, unknown>[])[0].current = 1;
    (coercedContent.accounts as Record<string, unknown>[])[1].notes = "ok";
    coercedContent.publicRecords = [
      { kind: "judgment", filedDate: "2020-03-01", status: "Satisfied", balance: 0, paid: "false" },
    ];
    coercedContent.inquiries = [
      { company: "Car Dealer", date: "2024-12-01", type: "hard", freezeOrAlertInPlace: 0 },
    ];
    const spy = queuedModel([coerced]);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "e.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(spy.calls()).toBe(1);
    const doc = result.documents[0];
    expect(doc.content.accounts![0].disputeNotation).toBe(true);
    expect(doc.content.accounts![0].accountLastFour).toBe("1234");
    expect(doc.content.personalInfo?.deceased).toBe(false);
    expect(doc.content.personalInfo?.ssnLastFour).toBe("1234");
    expect(doc.content.addresses![0].current).toBe(true);
    expect(doc.content.publicRecords![0].paid).toBe(false);
    expect(doc.content.inquiries![0].freezeOrAlertInPlace).toBe(false);

    // "maybe" is not a boolean in any representation: the chunk
    // fails, the repair retry gets the same bad value, and the read
    // fails with a plain-words reason (single-call path here).
    const bad = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as {
      reports: { bureau: string; content: Record<string, unknown> }[];
    };
    (bad.reports[0].content.accounts as Record<string, unknown>[])[0].disputeNotation = "maybe";
    const spy2 = queuedModel([bad, bad]);
    const failed = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "e.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(failed.ok).toBe(false);
    expect(spy2.calls()).toBe(2);
    if (!failed.ok) {
      expect(failed.reason).toMatch(/non-boolean disputeNotation/);
      expect(failed.userReason).toMatch(/couldn't read/i);
    }
  });

  it("chunk retry on invalid JSON: the first chunk's bad reply is repaired on the second call", async () => {
    const spy = queuedModel(["this is not json {", experianChunk([BANK])]);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "e.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(true);
    expect(spy.calls()).toBe(2);
    // The retry feeds the exact error back to the model.
    expect(spy.prompts()[1]).toContain("The model output was not valid JSON");
  });

  it("chunk retry on a validation error: the error is fed back and the fixed reply is accepted", async () => {
    const bad = JSON.parse(JSON.stringify(JORDAN_EXPERIAN)) as {
      reports: { bureau: string; content: Record<string, unknown> }[];
    };
    (bad.reports[0].content.accounts as Record<string, unknown>[])[0].disputeNotation = "maybe";
    const spy = queuedModel([bad, JORDAN_EXPERIAN]);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "e.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(true);
    expect(spy.calls()).toBe(2);
    expect(spy.prompts()[1]).toContain("non-boolean disputeNotation");
  });

  it("partial failure: a chunk that fails twice is recorded and the rest of the report still stands", async () => {
    const bytes = await twelvePagePdf();
    const spy = chunkedModel({
      "1-5": [experianChunk([BANK])],
      "6-10": ["not json", "still not json"],
      "11-12": [experianChunk([AUTO])],
    });
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // 4 chunk calls + pages 6–10 re-read one at a time (5 pages × 2 tries).
    expect(spy.calls()).toBe(14);
    expect(result.counts).toEqual({ accounts: 2, inquiries: 0, publicRecords: 0 });
    expect(result.partial).toEqual([
      { startPage: 6, endPage: 10, reason: "The model output was not valid JSON." },
    ]);
    expect(result.documents[0].pages.map((p) => p.pageNumber)).toEqual([1, 2, 3, 4, 5, 11, 12]);
  });

  it("all chunks failing still fails the read, with the first chunk's reason and a plain-words user reason", async () => {
    const bytes = await twelvePagePdf();
    const spy = queuedModel(["not json", "not json", "not json", "not json", "not json", "not json"]);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes,
    });
    expect(result.ok).toBe(false);
    // 6 chunk calls + every page re-read one at a time (12 pages × 2 tries).
    expect(spy.calls()).toBe(30);
    if (!result.ok) {
      expect(result.reason).toBe("The model output was not valid JSON.");
      expect(result.userReason).toMatch(/couldn't read/i);
      expect(userReasonForExtractionFailure(result.reason)).toBe(result.userReason);
    }
  });

  it("pipeline: a failed read marks NO pages unreadable and stores the plain-words reason", async () => {
    __setAnthropicFetchForTests(async () => modelResponse("not json"));
    const session = createSession("jordan-consumer");
    session.uploadSlots.forEach((s) => {
      if (s.bureau === "Experian") s.status = "uploaded";
    });
    await runExtractionForSession(session, {
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    const stored = getSession(session.id);
    expect(stored?.extractionStatus).toBe("failed");
    expect(stored?.extractionFailureReason).toMatch(/couldn't read.*couldn't use/i);
    const slot = stored?.uploadSlots.find((s) => s.bureau === "Experian");
    expect(slot?.unreadablePages ?? []).toEqual([]);
    // The fake bytes have no countable page structure, so no page
    // count is detected — null, never a guessed number.
    expect(slot?.pageCount).toBeNull();
  });

  it("pipeline: a partial read stores the good documents, reports ready with the failed pages, and the route returns them", async () => {
    const bytes = await twelvePagePdf();
    chunkedModel({
      "1-5": [experianChunk([BANK])],
      "6-10": ["not json", "not json"],
      "11-12": [experianChunk([AUTO])],
    });
    const session = createSession("jordan-consumer");
    await runExtractionForSession(session, {
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes,
    });
    const stored = getSession(session.id);
    expect(stored?.extractionStatus).toBe("ready");
    expect(stored?.extractionCounts).toEqual({ accounts: 2, inquiries: 0, publicRecords: 0 });
    expect(stored?.extractionPartial).toEqual([
      { startPage: 6, endPage: 10, reason: "The model output was not valid JSON." },
    ]);
    expect(stored?.reportDocuments).toHaveLength(1);
    const slot = stored?.uploadSlots.find((s) => s.bureau === "Experian");
    expect(slot?.unreadablePages ?? []).toEqual([]);
    const res = await getExtraction(
      new Request(`http://localhost/api/onboarding/extraction?sessionId=${session.id}`),
    );
    const body = (await res.json()) as { status: string; partial: unknown };
    expect(body.status).toBe("ready");
    expect(body.partial).toEqual([
      { startPage: 6, endPage: 10, reason: "The model output was not valid JSON." },
    ]);
  });
});
