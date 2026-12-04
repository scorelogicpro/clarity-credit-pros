/**
 * Defect 2 — notification says "0 accounts" (2026-11-21).
 *
 * Live evidence: the first_look_ready notification said "We
 * counted 0 accounts, 0 negative items, and 0 things to
 * investigate" while First Look actually counted 4 accounts and 2
 * inquiries. Root cause, two parts:
 * (a) finishUpload marked the read complete (`readCompleted: true`)
 *     before the model had read anything, fabricating a ready
 *     First Look with all-zero counts — and the upload route fired
 *     the notification on those zeros. The trigger fired on upload,
 *     not on parse completion.
 * (b) the notification counted from the stored payload snapshot
 *     instead of the stored rows at send time.
 *
 * The fix, per the owner's directive:
 * - The notification fires only after parse status = complete for
 *   every bureau segment (the pipeline landing the read, not a
 *   timer, and not the upload).
 * - The count is taken from the stored rows at send time: total
 *   tradelines plus a per-bureau breakdown ("TU 8 · EX 7 · EQ 8").
 *   The wording keeps the system's consumer language — "things to
 *   investigate", never "violations": a first-look item is an
 *   investigative lead, not a confirmed legal conclusion (VI.1).
 * - If the count is truly 0, the success message is never sent:
 *   a parse-failure alert with a re-upload call to action goes out
 *   instead.
 *
 * All fixtures are synthetic/invented (Jordan Lee). No real
 * consumer data; the fake Anthropic key is the repo-standard
 * leak-check marker.
 *
 * Run: npx vitest run tests/first-look-notify-counts.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";
import { runExtractionForSession, rowsFromAccounts } from "@/lib/audit/extraction-pipeline";
import {
  createSession,
  getSession,
  saveSession,
  __clearStoreForTests,
} from "@/lib/onboarding/store";
import { applyExtractionRows, recordMergedUpload, rescanFirstLook } from "@/lib/onboarding/upload";
import { scanFirstLook } from "@/lib/onboarding/first-look";
import { maybeFireFirstLookReady } from "@/lib/onboarding/first-look-fire";
import {
  buildEventContent,
  fireEventNotification,
  firstLookBreakdown,
  formatBureauList,
} from "@/lib/command-center/notifications";
import { clearCommandCenterStore, listNotifications } from "@/lib/command-center/store";
import { clearAudits } from "@/lib/audit/store";
import { getOrDefaultPreferences } from "@/lib/command-center/preferences";
import type { ReportDocument } from "@/lib/audit/types";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";

let savedKey: string | undefined;
beforeEach(() => {
  __clearStoreForTests();
  clearAudits();
  clearCommandCenterStore();
  savedKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = FAKE_KEY;
});

afterEach(() => {
  __resetAnthropicForTests();
  __clearStoreForTests();
  clearAudits();
  clearCommandCenterStore();
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

function modelResponse(body: string) {
  return new Response(
    JSON.stringify({ content: [{ type: "text", text: body }], model: "claude-haiku-5-5" }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

/** The walk's synthetic Equifax report: 4 accounts, 2 inquiries. */
const EQUIFAX_DOC: ReportDocument = {
  bureau: "Equifax",
  reportDate: "2026-11-21",
  pages: [{ pageNumber: 1, readable: true }],
  content: {
    personalInfo: { legalName: "Jordan Lee" },
    addresses: [],
    accounts: [
      { creditor: "Capital One", accountLastFour: "1111", accountType: "Revolving", status: "Current", paymentStatus: "Current", balance: 1240, dateOpened: "2018-06-01", paymentHistory: { "2025-02": "30", "2025-01": "OK" } },
      { creditor: "Chase Freedom", accountLastFour: "2222", accountType: "Revolving", status: "Current", paymentStatus: "Current", balance: 0, dateOpened: "2020-03-01" },
      { creditor: "Synchrony Bank", accountLastFour: "3333", accountType: "Revolving", status: "Current", paymentStatus: "Current", balance: 540, dateOpened: "2021-11-01" },
      { creditor: "Midland Credit Management", accountLastFour: "4444", accountType: "Collection", status: "Collection", paymentStatus: "Collection", balance: 412, dateOpened: "2024-08-01" },
    ],
    inquiries: [
      { company: "QuickCash Online", date: "2026-10-01", type: "hard" },
      { company: "LendUp", date: "2026-09-15", type: "hard" },
    ],
    publicRecords: [],
  },
};

describe("the trigger — no notification before the parse completes", () => {
  it("a bytes-only upload leaves First Look pending: no ready-zero card, no notification", () => {
    const session = createSession("jordan-consumer");
    // The upload route's merged path before the read lands: slots
    // uploaded, no rows, extraction still reading.
    const { slots } = recordMergedUpload(session.uploadSlots, {
      fileName: "report.txt",
      fileType: "text/plain",
      fileSizeBytes: 100,
    });
    session.uploadSlots = slots;
    session.extractionStatus = "reading";
    saveSession(session);
    // rescanFirstLook is the shared scan: with no rows and a read
    // still in flight, the scan stays PENDING — the old finishUpload
    // fabricated a ready scan with 0 accounts here.
    rescanFirstLook(session);
    expect(session.firstLook?.status).toBe("pending");
  });

  it("maybeFireFirstLookReady does not fire while the scan is pending", async () => {
    const session = createSession("jordan-consumer");
    session.firstLook = { status: "pending", reason: "The report has not been read yet." };
    saveSession(session);
    expect(await maybeFireFirstLookReady(session)).toBe(false);
    expect(listNotifications("jordan-consumer")).toHaveLength(0);
  });
});

describe("the count — from the stored rows at send time, per bureau", () => {
  it("the body carries the real counts and the per-bureau breakdown", () => {
    const rows = rowsFromAccounts([EQUIFAX_DOC]);
    expect(rows).toHaveLength(4);
    expect(firstLookBreakdown(rows)).toBe("EQ 4");
    const content = buildEventContent("first_look_ready", {
      accounts: 4,
      negatives: 2,
      toInvestigate: 1,
      inquiriesFound: 2,
      breakdown: firstLookBreakdown(rows),
    });
    expect(content.body).toBe(
      "Your first look is ready. We counted 4 accounts (EQ 4) and 2 inquiries, with 1 thing to investigate. Open your Command Center to see what we found.",
    );
    expect(content.preview).toBe("Your first look is ready.");
    expect(content.link).toBe("/command-center");
  });

  it("a stale zero payload does not reach the consumer: the send-time scan recounts", async () => {
    const session = createSession("jordan-consumer");
    // The read landed: real rows, real counts.
    const rows = rowsFromAccounts([EQUIFAX_DOC]);
    session.reportDocuments = [EQUIFAX_DOC];
    session.extractionStatus = "ready";
    session.extractionCounts = { accounts: 4, inquiries: 2, publicRecords: 0 };
    applyExtractionRows(session, rows, ["Equifax"]);
    saveSession(session);
    // Now corrupt the stored payload the way the old race did — a
    // ready snapshot with all-zero counts — and fire.
    session.firstLook = {
      status: "ready",
      payload: {
        reports_received: ["Equifax"],
        reports_missing: ["Experian", "TransUnion"],
        accounts_found: 0,
        negative_items_found: 0,
        items_to_investigate: 0,
        cross_bureau_compared: false,
        report_dates: {},
        examples: [],
        inquiries_found: 0,
        public_records_found: 0,
        items_under_review: 0,
        accounts_missing_identifier: 0,
        under_review_examples: [],
      },
    };
    saveSession(session);
    const prefs = getOrDefaultPreferences(session.consumerId, session.profile.update_preference);
    const result = await fireEventNotification({
      consumerId: session.consumerId,
      event: "first_look_ready",
      triggerRecord: session.id,
      prefs,
    });
    expect(result.ok).toBe(true);
    const sent = listNotifications("jordan-consumer")[0];
    expect(sent).toBeDefined();
    expect(sent.body).toContain("We counted 4 accounts (EQ 4)");
    expect(sent.body).not.toContain("0 accounts");
    expect(sent.body).toContain("2 inquiries");
  });

  it("maybeFireFirstLookReady recounts a stale zero payload instead of sending the empty alert", async () => {
    const session = createSession("jordan-consumer");
    // The read landed: real rows, real counts.
    const rows = rowsFromAccounts([EQUIFAX_DOC]);
    session.reportDocuments = [EQUIFAX_DOC];
    session.extractionStatus = "ready";
    session.extractionCounts = { accounts: 4, inquiries: 2, publicRecords: 0 };
    applyExtractionRows(session, rows, ["Equifax"]);
    saveSession(session);
    // Corrupt the stored payload the way the old race did — a
    // ready snapshot with all-zero counts.
    session.firstLook = {
      status: "ready",
      payload: {
        reports_received: ["Equifax"],
        reports_missing: ["Experian", "TransUnion"],
        accounts_found: 0,
        negative_items_found: 0,
        items_to_investigate: 0,
        cross_bureau_compared: false,
        report_dates: {},
        examples: [],
        inquiries_found: 0,
        public_records_found: 0,
        items_under_review: 0,
        accounts_missing_identifier: 0,
        under_review_examples: [],
      },
    };
    saveSession(session);
    // Routing on the stored payload would send the empty-read
    // alert for a read that found accounts — and the alert would
    // refuse, so nothing would go out at all. The recount routes
    // to the success message with the real counts.
    expect(await maybeFireFirstLookReady(session)).toBe(true);
    const sent = listNotifications("jordan-consumer");
    expect(sent).toHaveLength(1);
    expect(sent[0].event).toBe("first_look_ready");
    expect(sent[0].body).toContain("We counted 4 accounts (EQ 4)");
    expect(sent[0].body).toContain("2 inquiries");
    expect(getSession(session.id)?.firstLookNotifiedAt).not.toBeNull();
  });

  it("the full pipeline fires with the walk's real counts (4 accounts, 2 inquiries)", async () => {
    __setAnthropicFetchForTests(async () =>
      modelResponse(
        JSON.stringify({
          reportDate: "2026-11-21",
          reportNumberLastFour: null,
          reports: [
            {
              bureau: "Equifax",
              content: {
                personalInfo: { legalName: "Jordan Lee" },
                addresses: [],
                accounts: EQUIFAX_DOC.content.accounts,
                inquiries: EQUIFAX_DOC.content.inquiries,
                publicRecords: [],
              },
            },
          ],
          unattributed: [],
        }),
      ),
    );
    const session = createSession("jordan-consumer");
    const { slots } = recordMergedUpload(session.uploadSlots, {
      fileName: "report.txt",
      fileType: "text/plain",
      fileSizeBytes: 100,
    });
    session.uploadSlots = slots;
    session.extractionStatus = "reading";
    saveSession(session);
    await runExtractionForSession(session, {
      bureau: "merged",
      fileName: "report.txt",
      fileType: "text/plain",
      bytes: Buffer.from("Bureau: Equifax\nJordan Lee\n", "utf8"),
    });
    const stored = getSession(session.id);
    expect(stored?.firstLook?.status).toBe("ready");
    const sent = listNotifications("jordan-consumer").find((n) => n.event === "first_look_ready");
    expect(sent).toBeDefined();
    expect(sent!.body).toContain("We counted 4 accounts (EQ 4)");
    expect(sent!.body).toContain("2 inquiries");
    expect(sent!.body).not.toContain("0 accounts");
  });
});

describe("the empty read — never a success message", () => {
  it("a completed read that found nothing sends the parse-failure alert, not first_look_ready", async () => {
    const session = createSession("jordan-consumer");
    session.extractionStatus = "ready";
    session.extractionCounts = { accounts: 0, inquiries: 0, publicRecords: 0 };
    // A completed read with zero rows is a ready scan with zeros.
    session.firstLook = scanFirstLook([], [], {}, {
      readCompleted: true,
      unattributedItems: [],
      inquiriesFound: 0,
      publicRecordsFound: 0,
    });
    expect(session.firstLook.status).toBe("ready");
    saveSession(session);
    expect(await maybeFireFirstLookReady(session)).toBe(true);
    const sent = listNotifications("jordan-consumer");
    expect(sent).toHaveLength(1);
    expect(sent[0].event).toBe("report_read_empty");
    expect(sent[0].body).toMatch(/no accounts were found/);
    expect(sent[0].body).toMatch(/try again with the full report file/);
    expect(sent[0].link).toBe("/onboarding");
    // No success message was recorded, and the session is NOT
    // marked notified — a later read that finds accounts still
    // announces itself.
    expect(sent.some((n) => n.event === "first_look_ready")).toBe(false);
    expect(getSession(session.id)?.firstLookNotifiedAt).toBeNull();
  });

  it("the empty-read alert names the bureau that was read", async () => {
    const session = createSession("jordan-consumer");
    session.extractionStatus = "ready";
    session.extractionCounts = { accounts: 0, inquiries: 0, publicRecords: 0 };
    // An Equifax report document was stored, but the read found
    // nothing in it — no rows, no inquiries, nothing under review.
    const emptyEquifaxDoc: ReportDocument = {
      bureau: "Equifax",
      reportDate: "2026-11-21",
      pages: [{ pageNumber: 1, readable: true }],
      content: {
        personalInfo: { legalName: "Jordan Lee" },
        addresses: [],
        accounts: [],
        inquiries: [],
        publicRecords: [],
      },
    };
    session.reportDocuments = [emptyEquifaxDoc];
    session.firstLook = scanFirstLook([], ["Equifax"], {}, {
      readCompleted: true,
      unattributedItems: [],
      inquiriesFound: 0,
      publicRecordsFound: 0,
    });
    expect(session.firstLook.status).toBe("ready");
    saveSession(session);
    expect(await maybeFireFirstLookReady(session)).toBe(true);
    const sent = listNotifications("jordan-consumer");
    expect(sent).toHaveLength(1);
    expect(sent[0].event).toBe("report_read_empty");
    expect(sent[0].body).toContain("Your Equifax report was read");
    expect(sent[0].body).toMatch(/no accounts were found/);
    expect(sent[0].link).toBe("/onboarding");
    expect(getSession(session.id)?.firstLookNotifiedAt).toBeNull();
  });

  it("fireEventNotification refuses a first_look_ready for an all-zero read", async () => {
    const session = createSession("jordan-consumer");
    session.extractionStatus = "ready";
    session.extractionCounts = { accounts: 0, inquiries: 0, publicRecords: 0 };
    session.firstLook = scanFirstLook([], [], {}, {
      readCompleted: true,
      unattributedItems: [],
      inquiriesFound: 0,
      publicRecordsFound: 0,
    });
    saveSession(session);
    const prefs = getOrDefaultPreferences(session.consumerId, session.profile.update_preference);
    const result = await fireEventNotification({
      consumerId: session.consumerId,
      event: "first_look_ready",
      triggerRecord: session.id,
      prefs,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/no first look to announce/);
    expect(listNotifications("jordan-consumer")).toHaveLength(0);
  });

  it("an inquiries-only read is not empty: it announces with 0 accounts and the inquiry count", async () => {
    const session = createSession("jordan-consumer");
    session.extractionStatus = "ready";
    session.extractionCounts = { accounts: 0, inquiries: 2, publicRecords: 0 };
    session.firstLook = scanFirstLook([], ["Equifax"], {}, {
      readCompleted: true,
      unattributedItems: [],
      inquiriesFound: 2,
      publicRecordsFound: 0,
    });
    expect(session.firstLook.status).toBe("ready");
    saveSession(session);
    expect(await maybeFireFirstLookReady(session)).toBe(true);
    const sent = listNotifications("jordan-consumer");
    expect(sent).toHaveLength(1);
    expect(sent[0].event).toBe("first_look_ready");
    expect(sent[0].body).toContain("We counted 0 accounts");
    expect(sent[0].body).toContain("2 inquiries");
  });
});

describe("formatBureauList — bureau names in canonical order", () => {
  it("joins zero, one, two and three bureaus for a sentence", () => {
    expect(formatBureauList([])).toBe("");
    expect(formatBureauList(["Equifax"])).toBe("Equifax");
    expect(formatBureauList(["TransUnion", "Experian"])).toBe("Experian and TransUnion");
    expect(formatBureauList(["TransUnion", "Equifax", "Experian"])).toBe("Experian, Equifax and TransUnion");
  });
});
