/**
 * Game plan tests — Pass 2.
 *
 * Synthetic data only (repo convention: Jordan Lee / 123 Main St /
 * Springfield IL 62701 / jordan@example.com). No real consumer data.
 *
 * Covers:
 * - buildGamePlan sequencing: identity first, strongest findings
 *   first, grouped by bureau; FX-01 shape verified end to end.
 * - Inquiries: unauthorized → disputable (needs confirmation);
 *   soft → not disputable; hard with no answer → needs your answer.
 * - Public records: obsolete bankruptcy → Delete; current
 *   judgment with no finding → not disputable.
 * - Collection accounts carry the collector note (never a guessed
 *   recipient).
 * - Cost calculator: the spokesperson-scripts example reproduces
 *   exactly ($396 vs $508/mo, ~$6,700 more interest).
 * - Education: every citation is a verified row; no outcome is
 *   promised anywhere.
 * - Session summary returns auditRunId (the documents page and the
 *   game plan read it to load a stored run instead of re-running).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { FX_01, FX_02 } from "@/lib/audit/fixtures";
import { buildGamePlan } from "@/lib/game-plan/plan";
import { isGamePlanStale } from "@/lib/game-plan/freshness";
import {
  compareLoanCosts,
  DEFAULT_EXAMPLE,
  LOAN_PRESETS,
  loanCost,
  monthlyPaymentCents,
  presetForGoal,
} from "@/lib/game-plan/cost-of-credit";
import { EDUCATION_DISCLAIMER, PROCESS_STEPS, ROUND_TWO_OUTCOMES } from "@/lib/game-plan/education";
import { mayCite } from "@/lib/legal/authorities";
import type { ReportDocument } from "@/lib/audit/types";
import { createSession, getSession, saveSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { GET } from "@/app/api/onboarding/session/route";
import { getAudit, clearAudits } from "@/lib/audit/store";
import { GET as getExtraction } from "@/app/api/onboarding/extraction/route";
import { GET as getAuditById } from "@/app/api/audit/[id]/route";
import { POST as postAuditRun } from "@/app/api/audit/run/route";
import { runExtractionForSession } from "@/lib/audit/extraction-pipeline";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";

function report(content: ReportDocument["content"], bureau: ReportDocument["bureau"] = "Experian"): ReportDocument {
  return { bureau, reportDate: "2026-11-10", pages: [{ pageNumber: 1, readable: true }], content };
}

describe("buildGamePlan — FX-01 sequencing", () => {
  it("identity first, then Confirmed-inaccuracy accounts grouped by bureau", () => {
    const run = runAudit({ consumerId: "test-plan-fx01", reports: FX_01 });
    const plan = buildGamePlan(run);
    expect(plan.auditRunId).toBe(run.id);
    expect(plan.round1.identity).toHaveLength(1);
    expect(plan.round1.identity[0].kind).toBe("identity");
    expect(plan.round1.identity[0].creditor).toBeNull();
    expect(plan.round1.identity[0].violation).toMatch(/name variation/i);
    expect(plan.round1.byBureau.map((g) => g.bureau)).toEqual(["Experian", "Equifax", "TransUnion"]);
    for (const group of plan.round1.byBureau) {
      expect(group.items).toHaveLength(1);
      expect(group.items[0].class).toBe("Confirmed inaccuracy");
      expect(group.items[0].severity).toBe("Critical");
      expect(group.items[0].remedy).toBe("Delete");
      expect(group.items[0].deadlineBasis).toMatch(/1681i/);
    }
    expect(plan.round1.total).toBe(4);
    expect(plan.summary.recommendedDelete).toBe(3);
    expect(plan.needsConfirmationCount).toBe(1);
  });

  it("the FX-01 hard inquiry needs the consumer's answer — it is not assumed authorized", () => {
    const run = runAudit({ consumerId: "test-plan-fx01-inq", reports: FX_01 });
    const plan = buildGamePlan(run);
    expect(plan.inquiries).toHaveLength(1);
    const inq = plan.inquiries[0];
    expect(inq.company).toBe("Car Dealer");
    expect(inq.date).toBe("2024-12-01");
    expect(inq.type).toBe("hard");
    expect(inq.disputable).toBe(false);
    expect(inq.needsAnswer).toBe(true);
    expect(inq.findingId).toBeNull();
  });

  it("a clean run has an empty round 1 and says so in the data", () => {
    const run = runAudit({ consumerId: "test-plan-clean", reports: FX_02 });
    const plan = buildGamePlan(run);
    expect(plan.round1.total).toBe(0);
    expect(plan.round1.identity).toEqual([]);
    expect(plan.round1.byBureau).toEqual([]);
  });
});

describe("buildGamePlan — inquiries", () => {
  it("unauthorized / unrecognized hard inquiries are disputable but need confirmation first", () => {
    const docs = [
      report({
        inquiries: [
          { company: "Unknown Lender", date: "2026-05-01", type: "hard", consumerBasis: "not_authorized" },
          { company: "Mystery Bank", date: "2026-04-01", type: "hard", consumerBasis: "not_recognized" },
        ],
      }),
    ];
    const run = runAudit({ consumerId: "test-plan-inq2", reports: docs });
    const plan = buildGamePlan(run);
    expect(plan.inquiries).toHaveLength(2);
    for (const inq of plan.inquiries) {
      expect(inq.disputable).toBe(true);
      expect(inq.needsAnswer).toBe(true);
      expect(inq.findingId).not.toBeNull();
      expect(inq.reason).toMatch(/permissible purpose/);
    }
    // Knowledge-dependent inquiry findings never enter round 1 as
    // account items — they live in the inquiries section.
    expect(plan.round1.total).toBe(0);
  });

  it("soft and promotional inquiries are not disputable", () => {
    const docs = [
      report({
        inquiries: [
          { company: "Card Prescreen", date: "2026-05-01", type: "promotional" },
          { company: "Bank Review", date: "2026-05-02", type: "account_review" },
        ],
      }),
    ];
    const run = runAudit({ consumerId: "test-plan-inq3", reports: docs });
    const plan = buildGamePlan(run);
    expect(plan.inquiries).toHaveLength(2);
    for (const inq of plan.inquiries) {
      expect(inq.disputable).toBe(false);
      expect(inq.needsAnswer).toBe(false);
      expect(inq.findingId).toBeNull();
    }
  });
});

describe("buildGamePlan — public records", () => {
  it("bankruptcy past its 10-year period is disputable for deletion", () => {
    const docs = [
      report({ publicRecords: [{ kind: "bankruptcy", filedDate: "2015-01-01", dischargeDate: "2015-06-01", status: "Discharged" }] }),
    ];
    const run = runAudit({ consumerId: "test-plan-bk", reports: docs });
    const plan = buildGamePlan(run);
    expect(plan.publicRecords).toHaveLength(1);
    const rec = plan.publicRecords[0];
    expect(rec.kind).toBe("bankruptcy");
    expect(rec.disputable).toBe(true);
    expect(rec.remedy).toBe("Delete");
    expect(rec.findingId).not.toBeNull();
    expect(rec.reason).toMatch(/10-year/);
  });

  it("a current judgment with no finding is not disputed", () => {
    const docs = [
      report({ publicRecords: [{ kind: "judgment", filedDate: "2025-01-01", status: "Open" }] }),
    ];
    const run = runAudit({ consumerId: "test-plan-judg", reports: docs });
    const plan = buildGamePlan(run);
    expect(plan.publicRecords).toHaveLength(1);
    const rec = plan.publicRecords[0];
    expect(rec.disputable).toBe(false);
    expect(rec.remedy).toBeNull();
    expect(rec.findingId).toBeNull();
    expect(rec.reason).toMatch(/never disputed as if inaccurate/);
  });
});

describe("buildGamePlan — collection accounts", () => {
  it("a collection account past its reporting period routes to the CRA alone (obsolete — § 1681c), with the collector note naming no collector letter", () => {
    const docs = [
      report({
        accounts: [
          {
            creditor: "Jordan Collections LLC",
            accountLastFour: "4455",
            ownership: "collection",
            status: "Collection",
            dofd: "2017-01-01",
            dateReported: "2024-01-01",
          },
        ],
      }),
    ];
    const run = runAudit({ consumerId: "test-plan-coll", reports: docs });
    const plan = buildGamePlan(run);
    expect(plan.round1.total).toBeGreaterThan(0);
    const item = plan.round1.byBureau[0].items[0];
    expect(item.creditor).toBe("Jordan Collections LLC");
    expect(item.accountLastFour).toBe("4455");
    expect(item.collectorNote).toBe(true);
    expect(item.class).toBe("Confirmed inaccuracy");
    expect(item.remedy).toBe("Delete");
    // Obsolete items go to the bureau alone: only the bureau deletes
    // under § 1681c, so no collector letter is produced for this item.
    expect(item.recipient).toBe("CRA");
    expect(item.recipientDisplay).toBe("Experian (CRA)");
    expect(item.vehicle).toBe("§ 1681i reinvestigation dispute");
    const finding = run.findings.find((f) => f.id === item.findingId)!;
    expect(finding.authorityIds).not.toContain("fdcpa-1692e");
    expect(finding.authorityIds).not.toContain("fdcpa-1692g");
  });
});

describe("cost of credit — calculator", () => {
  it("reproduces the spokesperson-scripts example exactly", () => {
    expect(DEFAULT_EXAMPLE.principalCents).toBe(2_000_000);
    expect(DEFAULT_EXAMPLE.months).toBe(60);
    expect(DEFAULT_EXAMPLE.goodAprPct).toBe(7);
    expect(DEFAULT_EXAMPLE.weakAprPct).toBe(18);
    const good = monthlyPaymentCents(2_000_000, 7, 60);
    const weak = monthlyPaymentCents(2_000_000, 18, 60);
    expect(good).toBe(39602); // $396.02/month → "≈ $396/mo" in the scripts
    expect(weak).toBe(50787); // $507.87/month → "≈ $508/mo" in the scripts
    const cmp = compareLoanCosts({ principalCents: 2_000_000, months: 60, goodAprPct: 7, weakAprPct: 18 });
    expect(cmp.extraMonthlyCents).toBe(11185); // $111.85 more a month
    expect(cmp.extraInterestCents).toBe(671100); // $6,711 more interest → "≈ $6,700" in the scripts
  });

  it("zero APR divides the principal evenly; presets and goal mapping agree", () => {
    expect(monthlyPaymentCents(120_000, 0, 12)).toBe(10_000);
    expect(loanCost(120_000, 0, 12).totalInterestCents).toBe(0);
    expect(LOAN_PRESETS.auto).toBe(DEFAULT_EXAMPLE);
    expect(presetForGoal("home")).toBe(LOAN_PRESETS.home);
    expect(presetForGoal("auto")).toBe(LOAN_PRESETS.auto);
    expect(presetForGoal("unknown")).toBe(DEFAULT_EXAMPLE);
    expect(presetForGoal(null)).toBe(DEFAULT_EXAMPLE);
    expect(presetForGoal("cleanup")).toBe(DEFAULT_EXAMPLE);
  });
});

describe("process education — citations and promises", () => {
  it("every cited authority is a verified row", () => {
    for (const step of PROCESS_STEPS) {
      if (step.citationId) expect(mayCite(step.citationId)).toBe(true);
    }
  });

  it("no outcome is promised anywhere in the education copy", () => {
    const allText = [...PROCESS_STEPS.map((s) => `${s.title} ${s.body}`), ...ROUND_TWO_OUTCOMES.flatMap((o) => [o.title, o.intro, ...o.steps])].join(" ");
    for (const banned of ["guaranteed deletion", "will delete", "will be deleted", "score will", "your score will rise", "we guarantee"]) {
      expect(allText.toLowerCase()).not.toContain(banned);
    }
    expect(EDUCATION_DISCLAIMER).toMatch(/not a law firm/);
    expect(EDUCATION_DISCLAIMER).toMatch(/promises a deletion, a score change, or any outcome/);
  });

  it("the 30-day investigation duty is stated with its statutory basis", () => {
    const step = PROCESS_STEPS.find((s) => s.title.includes("30 days"));
    expect(step).toBeDefined();
    expect(step!.citationId).toBe("fcra-1681i");
    expect(step!.body).toMatch(/45 days/);
  });
});

describe("GET /api/onboarding/session — auditRunId is returned", () => {
  beforeEach(() => {
    __clearStoreForTests();
  });

  it("a session with a stored audit run reports its id", async () => {
    const session = createSession("consumer_test_plan_session");
    session.auditRunId = "audit-test-123";
    saveSession(session);
    const res = await GET(new Request(`http://localhost/api/onboarding/session?id=${session.id}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { auditRunId: string | null };
    expect(body.auditRunId).toBe("audit-test-123");
    expect(getSession(session.id)!.auditRunId).toBe("audit-test-123");
  });

  it("a session with no audit run reports null", async () => {
    const session = createSession("consumer_test_plan_session2");
    const res = await GET(new Request(`http://localhost/api/onboarding/session?id=${session.id}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { auditRunId: string | null };
    expect(body.auditRunId).toBeNull();
  });
});

describe("isGamePlanStale — C-M5", () => {
  it("an extraction newer than the stored run is stale", () => {
    expect(
      isGamePlanStale({
        extractionStatus: "ready",
        extractionCompletedAt: "2026-11-20T12:00:00.000Z",
        auditRunCreatedAt: "2026-11-20T11:00:00.000Z",
      }),
    ).toBe(true);
  });

  it("an extraction older than, or at the same instant as, the run is current", () => {
    expect(
      isGamePlanStale({
        extractionStatus: "ready",
        extractionCompletedAt: "2026-11-20T10:00:00.000Z",
        auditRunCreatedAt: "2026-11-20T11:00:00.000Z",
      }),
    ).toBe(false);
    expect(
      isGamePlanStale({
        extractionStatus: "ready",
        extractionCompletedAt: "2026-11-20T11:00:00.000Z",
        auditRunCreatedAt: "2026-11-20T11:00:00.000Z",
      }),
    ).toBe(false);
  });

  it("an unprovable comparison is not stale — missing or invalid timestamps", () => {
    const base = {
      extractionStatus: "ready",
      extractionCompletedAt: "2026-11-20T12:00:00.000Z",
      auditRunCreatedAt: "2026-11-20T11:00:00.000Z",
    };
    // Legacy sessions predate the extraction stamp: served as-is.
    expect(isGamePlanStale({ ...base, extractionCompletedAt: null })).toBe(false);
    expect(isGamePlanStale({ ...base, extractionCompletedAt: undefined })).toBe(false);
    expect(isGamePlanStale({ ...base, auditRunCreatedAt: null })).toBe(false);
    expect(isGamePlanStale({ ...base, extractionCompletedAt: "not a date" })).toBe(false);
    expect(isGamePlanStale({ ...base, auditRunCreatedAt: "not a date" })).toBe(false);
  });

  it("a read that has not produced new documents is not stale, even with a newer stamp", () => {
    const newer = {
      extractionCompletedAt: "2026-11-20T12:00:00.000Z",
      auditRunCreatedAt: "2026-11-20T11:00:00.000Z",
    };
    // "reading": the re-upload is still in flight; the stored
    // documents are the last completed extraction. "failed": a
    // failed re-upload never overwrites the previous ready
    // documents, so the stored plan still matches them.
    expect(isGamePlanStale({ ...newer, extractionStatus: "reading" })).toBe(false);
    expect(isGamePlanStale({ ...newer, extractionStatus: "failed" })).toBe(false);
    expect(isGamePlanStale({ ...newer, extractionStatus: "idle" })).toBe(false);
    expect(isGamePlanStale({ ...newer, extractionStatus: null })).toBe(false);
  });
});

describe("extractionCompletedAt plumbing — C-M5", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    __resetAnthropicForTests();
    __clearStoreForTests();
    clearAudits();
    process.env.ANTHROPIC_API_KEY = "test-api-key-fake-for-game-plan-tests";
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
    __clearStoreForTests();
  });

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

  /** Minimal valid model reply for Jordan Lee's Experian report. */
  const JORDAN_MINIMAL = {
    reportDate: "2026-11-10",
    reports: [
      {
        bureau: "Experian",
        content: {
          accounts: [
            {
              creditor: "First Bank Card",
              accountLastFour: "1234",
              status: "Charged off",
              paymentStatus: "Charged off",
              balance: 123456,
              dateOpened: "2019-03-01",
              dofd: "2021-05-01",
              dateReported: "2026-11-01",
            },
          ],
        },
      },
    ],
    unattributed: [],
  };

  it("a fresh session reports completedAt null (idle, no successful read yet)", async () => {
    const session = createSession("jordan-consumer");
    expect(session.extractionCompletedAt).toBeNull();
    const res = await getExtraction(
      new Request(`http://localhost/api/onboarding/extraction?sessionId=${session.id}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; completedAt: string | null };
    expect(body.status).toBe("idle");
    expect(body.completedAt).toBeNull();
  });

  it("a ready session reports its extraction completion time", async () => {
    const session = createSession("jordan-consumer");
    session.extractionStatus = "ready";
    session.extractionCompletedAt = "2026-11-20T12:00:00.000Z";
    saveSession(session);
    const res = await getExtraction(
      new Request(`http://localhost/api/onboarding/extraction?sessionId=${session.id}`),
    );
    const body = (await res.json()) as { status: string; completedAt: string | null };
    expect(body.status).toBe("ready");
    expect(body.completedAt).toBe("2026-11-20T12:00:00.000Z");
  });

  it("a successful extraction stamps the completion time; a failed re-upload keeps the old stamp", async () => {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(JORDAN_MINIMAL)));
    const session = createSession("jordan-consumer");
    const before = Date.now();
    await runExtractionForSession(session, {
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: Buffer.from("%PDF-1.4 fake report bytes"),
    });
    const stored = getSession(session.id);
    expect(stored?.extractionStatus).toBe("ready");
    expect(stored?.extractionCompletedAt).not.toBeNull();
    const stamp = Date.parse(stored!.extractionCompletedAt!);
    expect(stamp).toBeGreaterThanOrEqual(before);
    expect(stamp).toBeLessThanOrEqual(Date.now());
    // The re-upload fails validation: the old stamp — and the old
    // documents it describes — stay in place.
    __setAnthropicFetchForTests(async () => modelResponse("not json"));
    await runExtractionForSession(session, {
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes: Buffer.from("%PDF-1.4 fake report bytes"),
    });
    const afterFailure = getSession(session.id);
    expect(afterFailure?.extractionStatus).toBe("failed");
    expect(afterFailure?.extractionCompletedAt).toBe(stored!.extractionCompletedAt);
    expect(afterFailure?.reportDocuments).toHaveLength(1);
  });
});

describe("stale run → rebuild, current run → served — C-M5", () => {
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

  it("a run built after the extraction is current; a later extraction makes it stale; re-running the audit rebuilds a current plan from the newer documents", async () => {
    const session = createSession("jordan-consumer");
    session.reportDocuments = FX_01;
    session.extractionStatus = "ready";
    session.extractionCompletedAt = "2026-11-10T00:00:00.000Z";
    saveSession(session);

    const first = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: session.id }));
    expect(first.status).toBe(200);
    const firstSummary = (await first.json()) as { id: string };
    const run1 = getAudit(firstSummary.id);
    expect(run1).toBeDefined();
    expect(getSession(session.id)?.auditRunId).toBe(firstSummary.id);
    // Current: the run was built after the extraction finished.
    expect(
      isGamePlanStale({
        extractionStatus: "ready",
        extractionCompletedAt: "2026-11-10T00:00:00.000Z",
        auditRunCreatedAt: run1!.createdAt,
      }),
    ).toBe(false);
    expect(buildGamePlan(run1!).round1.total).toBe(4);

    // Re-upload: new documents land, stamped after the stored run.
    // The stamp is captured in real time (after a short delay, so
    // it is strictly after run1's creation) and before the rebuild
    // below, so the rebuilt run is strictly after the stamp — the
    // same ordering the real flow has.
    await new Promise((r) => setTimeout(r, 10));
    const stored = getSession(session.id)!;
    stored.reportDocuments = FX_02;
    stored.extractionCompletedAt = new Date().toISOString();
    saveSession(stored);
    expect(
      isGamePlanStale({
        extractionStatus: "ready",
        extractionCompletedAt: stored.extractionCompletedAt,
        auditRunCreatedAt: run1!.createdAt,
      }),
    ).toBe(true);

    // Rebuild (the game plan's automatic path: POST /api/audit/run
    // { sessionId }, no model extraction repeated) — the new plan
    // comes from the newer documents, and is current again.
    const second = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: session.id }));
    expect(second.status).toBe(200);
    const secondSummary = (await second.json()) as { id: string };
    expect(secondSummary.id).not.toBe(firstSummary.id);
    const run2 = getAudit(secondSummary.id);
    expect(run2).toBeDefined();
    expect(getSession(session.id)?.auditRunId).toBe(secondSummary.id);
    expect(
      isGamePlanStale({
        extractionStatus: "ready",
        extractionCompletedAt: stored.extractionCompletedAt,
        auditRunCreatedAt: run2!.createdAt,
      }),
    ).toBe(false);
    expect(buildGamePlan(run2!).round1.total).toBe(0);
    // The old plan is unchanged — it is the stale one, never served.
    expect(buildGamePlan(run1!).round1.total).toBe(4);
  });

  it("no session / no reports → the audit-run path keeps its empty errors", async () => {
    const unknown = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: "sess_nope" }));
    expect(unknown.status).toBe(404);
    const fresh = createSession("jordan-consumer");
    const noReports = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: fresh.id }));
    expect(noReports.status).toBe(400);
    const noReportsBody = (await noReports.json()) as { error: string };
    expect(noReportsBody.error).toMatch(/No extracted report is stored/);
    const missingRun = await getAuditById(new Request(`http://localhost/api/audit/audit_nope?sessionId=${fresh.id}`), {
      params: { id: "audit_nope" },
    });
    expect(missingRun.status).toBe(404);
  });
});
