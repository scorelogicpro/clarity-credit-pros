/**
 * Chain auto-run tests — upload → extraction → audit → game plan
 * with no further prompt (Phase 3, forced completion, 2026-11-21).
 *
 * The gap: the upload route fired extraction fire-and-forget, but
 * nothing ever ran the audit after a read landed. The game-plan
 * page stopped at "needs-audit" and waited for a click on "Run the
 * audit and build my game plan", and the audit/documents pages
 * likewise needed a manual run. A re-upload therefore left the
 * game plan empty until someone clicked.
 *
 * The fix, two layers:
 * - Server: the extraction pipeline auto-runs the audit over the
 *   documents just stored (lib/audit/session-run.ts, shared with
 *   POST /api/audit/run { sessionId } so the two paths cannot
 *   drift). Best-effort — an audit failure never fails the read.
 * - Client: the game-plan page auto-runs the audit when it finds
 *   a ready read with no stored audit run (the fallback for a read
 *   that finished before the server auto-run existed, or whose
 *   server-side run failed); the button stays for a failed run.
 *
 * All fixtures are synthetic/invented (Jordan Lee, Springfield IL).
 * No real consumer data anywhere; the fake Anthropic key is the
 * repo-standard leak-check marker. Never log consumer data.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";
import {
  runExtractionForSession,
} from "@/lib/audit/extraction-pipeline";
import { getAudit, clearAudits } from "@/lib/audit/store";
import { runSessionAudit, runSessionAuditById } from "@/lib/audit/session-run";
import {
  createSession,
  getSession,
  saveSession,
  __clearStoreForTests,
} from "@/lib/onboarding/store";
import { POST as postAuditRun } from "@/app/api/audit/run/route";
import type { ReportDocument } from "@/lib/audit/types";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";

let savedKey: string | undefined;
beforeEach(() => {
  __clearStoreForTests();
  clearAudits();
  savedKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = FAKE_KEY;
});

afterEach(() => {
  __resetAnthropicForTests();
  __clearStoreForTests();
  clearAudits();
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

function modelResponse(body: string) {
  return new Response(
    JSON.stringify({ content: [{ type: "text", text: body }], model: "claude-haiku-5-5" }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function postJson(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** The walk's synthetic report, as plain text with one bureau named at the top. */
const SYNTHETIC_TXT = [
  "Bureau: Equifax",
  "Jordan Lee",
  "123 Main St, Springfield IL 62701",
  "Account: Capital One Visa, ending 1111, Revolving, Current, balance $1240, opened 2018-06-01",
  "Late payment: Capital One, 30 days late, 2025-02",
  "Account: Chase Freedom, ending 2222, Revolving, Current, balance $0, opened 2020-03-01",
  "Account: Synchrony Bank, ending 3333, Revolving, Current, balance $540, opened 2021-11-01",
  "Collection: Midland Credit Management, $412, opened 2024-08-01",
  "Inquiry: QuickCash Online, 2026-10-01",
].join("\n");

/** A valid single-bureau model reply for the synthetic report. */
const EQUIFAX_REPLY = {
  reportDate: "2026-11-21",
  reportNumberLastFour: null,
  reports: [
    {
      bureau: "Equifax",
      content: {
        personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
        addresses: [],
        accounts: [
          {
            creditor: "Capital One",
            accountLastFour: "1111",
            accountType: "Revolving",
            status: "Current",
            paymentStatus: "Current",
            balance: 1240,
            dateOpened: "2018-06-01",
            paymentHistory: { "2025-02": "30" },
          },
          {
            creditor: "Chase Freedom",
            accountLastFour: "2222",
            accountType: "Revolving",
            status: "Current",
            paymentStatus: "Current",
            balance: 0,
            dateOpened: "2020-03-01",
          },
          {
            creditor: "Synchrony Bank",
            accountLastFour: "3333",
            accountType: "Revolving",
            status: "Current",
            paymentStatus: "Current",
            balance: 540,
            dateOpened: "2021-11-01",
          },
          {
            creditor: "Midland Credit Management",
            accountLastFour: "4444",
            accountType: "Collection",
            status: "Collection",
            paymentStatus: "Collection",
            balance: 412,
            dateOpened: "2024-08-01",
          },
        ],
        inquiries: [{ company: "QuickCash Online", date: "2026-10-01", type: "hard" }],
        publicRecords: [],
      },
    },
  ],
  unattributed: [],
};

/** The same Equifax report as a stored ReportDocument. */
const EQUIFAX_DOC: ReportDocument = {
  bureau: "Equifax",
  reportDate: "2026-11-21",
  pages: [{ pageNumber: 1, readable: true }],
  content: {
    personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
    addresses: [],
    accounts: [
      {
        creditor: "Capital One",
        accountLastFour: "1111",
        accountType: "Revolving",
        status: "Current",
        paymentStatus: "Current",
        balance: 1240,
        dateOpened: "2018-06-01",
        paymentHistory: { "2025-02": "30" },
      },
      {
        creditor: "Chase Freedom",
        accountLastFour: "2222",
        accountType: "Revolving",
        status: "Current",
        paymentStatus: "Current",
        balance: 0,
        dateOpened: "2020-03-01",
      },
      {
        creditor: "Synchrony Bank",
        accountLastFour: "3333",
        accountType: "Revolving",
        status: "Current",
        paymentStatus: "Current",
        balance: 540,
        dateOpened: "2021-11-01",
      },
      {
        creditor: "Midland Credit Management",
        accountLastFour: "4444",
        accountType: "Collection",
        status: "Collection",
        paymentStatus: "Collection",
        balance: 412,
        dateOpened: "2024-08-01",
      },
    ],
    inquiries: [{ company: "QuickCash Online", date: "2026-10-01", type: "hard" }],
    publicRecords: [],
  },
};

describe("extraction auto-runs the audit — no click needed", () => {
  it("a successful read lands an audit run id on the session and a stored run", async () => {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(EQUIFAX_REPLY)));
    const session = createSession("jordan-consumer");
    await runExtractionForSession(session, {
      bureau: "merged",
      fileName: "report.txt",
      fileType: "text/plain",
      bytes: Buffer.from(SYNTHETIC_TXT, "utf8"),
    });
    const stored = getSession(session.id);
    expect(stored?.extractionStatus).toBe("ready");
    // The chain completed without any further call: the audit ran
    // from the documents the read just stored.
    expect(stored?.auditRunId).toBeTruthy();
    const run = getAudit(stored!.auditRunId as string);
    expect(run).toBeDefined();
    expect(run!.findings.length).toBeGreaterThan(0);
    expect(run!.deliverables.executiveSummary.accountsExamined).toBe(4);
  });

  it("a read that produced no documents audits nothing — and still stays ready", async () => {
    __setAnthropicFetchForTests(async () =>
      modelResponse(
        JSON.stringify({
          reportDate: "2026-11-21",
          reportNumberLastFour: null,
          reports: [],
          unattributed: [
            { description: "Capital One Visa, ending 1111", reason: "No bureau section named" },
          ],
        }),
      ),
    );
    const session = createSession("jordan-consumer");
    await runExtractionForSession(session, {
      bureau: "merged",
      fileName: "report.txt",
      fileType: "text/plain",
      bytes: Buffer.from(SYNTHETIC_TXT, "utf8"),
    });
    const stored = getSession(session.id);
    // The read is ready (the unattributed item is listed for
    // review); there is nothing to audit, so no run id — and the
    // auto-run did not fail the extraction.
    expect(stored?.extractionStatus).toBe("ready");
    expect(stored?.auditRunId).toBeFalsy();
  });

  it("runSessionAudit returns null with no documents and the run with documents", async () => {
    const empty = createSession("jordan-consumer");
    expect(await runSessionAudit(empty)).toBeNull();
    expect(await runSessionAuditById("no-such-session")).toBeNull();

    const session = createSession("jordan-consumer");
    session.reportDocuments = [EQUIFAX_DOC];
    session.extractionStatus = "ready";
    saveSession(session);
    const run = await runSessionAudit(session);
    expect(run).not.toBeNull();
    expect(run!.findings.length).toBeGreaterThan(0);
    expect(getSession(session.id)?.auditRunId).toBe(run!.id);
    // By id, the same helper re-reads and runs.
    const again = await runSessionAuditById(session.id);
    expect(again).not.toBeNull();
  });
});

describe("POST /api/audit/run session path still works after the shared-helper refactor", () => {
  it("scores the stored documents and sets session.auditRunId", async () => {
    const session = createSession("jordan-consumer");
    session.reportDocuments = [EQUIFAX_DOC];
    session.extractionStatus = "ready";
    session.extractionCompletedAt = new Date().toISOString();
    saveSession(session);

    const res = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: session.id }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; findings: number; accountsExamined: number };
    expect(body.id).toBeTruthy();
    expect(body.findings).toBeGreaterThan(0);
    expect(body.accountsExamined).toBe(4);
    expect(getSession(session.id)?.auditRunId).toBe(body.id);
    expect(getAudit(body.id)).toBeDefined();
  });

  it("still refuses a session with no stored documents", async () => {
    const session = createSession("jordan-consumer");
    const res = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: session.id }));
    expect(res.status).toBe(400);
  });
});

describe("game-plan page auto-runs the audit when the read is ready", () => {
  function readPage(path: string) {
    return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  }

  it("the ready branch auto-runs instead of stopping at needs-audit", () => {
    const src = readPage("app/game-plan/page.tsx");
    // The auto-run call, with the needs-audit state kept only as
    // the fallback when the run fails.
    expect(src).toContain("const built = await runAuditAndBuild(id);");
    expect(src).toContain('if (!built) setState("needs-audit");');
  });

  it("the extraction pipeline calls the session audit after a successful read", () => {
    const src = readPage("lib/audit/extraction-pipeline.ts");
    expect(src).toContain("runSessionAuditById(current.id)");
  });
});
