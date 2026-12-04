/**
 * Defect 5 — game-plan summary says "0 with late payments" while
 * round 1 leads with the late-marks finding (2026-11-21).
 *
 * Live evidence: the audit's lead finding was Capital One,
 * "Status says current, but the payment history shows late marks",
 * while the game-plan summary said "0 with late payments". Root
 * cause: the executive-summary late count in lib/audit/engine.ts
 * counted only accounts whose status text contains "late". An
 * account whose status says "current" but whose payment history
 * shows late marks — exactly what the §6.2 check flags — was not
 * counted.
 *
 * The fix: the count uses the same signal the finding does — status
 * or payment status says late, OR the payment history holds a late
 * mark (lib/audit/checks.ts hasLateMarks, now exported and shared).
 * The game plan reads the summary, so the label and the lead item
 * now agree.
 *
 * Synthetic data only (Jordan Lee). No real consumer data.
 *
 * Run: npx vitest run tests/game-plan-late-payments.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { buildGamePlan } from "@/lib/game-plan/plan";
import { clearAudits } from "@/lib/audit/store";
import { __clearStoreForTests } from "@/lib/onboarding/store";
import type { ReportDocument } from "@/lib/audit/types";

beforeEach(() => {
  __clearStoreForTests();
  clearAudits();
});

afterEach(() => {
  __clearStoreForTests();
  clearAudits();
});

/** One Equifax report: Capital One says "Current" but its payment
 *  history shows a 30-day late mark — the walk's lead finding. */
const CAPITAL_ONE_LATE_MARKS_DOC: ReportDocument = {
  bureau: "Equifax",
  reportDate: "2026-11-21",
  pages: [{ pageNumber: 1, readable: true }],
  content: {
    personalInfo: { legalName: "Jordan Lee" },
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
        paymentHistory: { "2025-02": "30", "2025-01": "OK" },
      },
      {
        creditor: "Chase Freedom",
        accountLastFour: "2222",
        accountType: "Revolving",
        status: "Current",
        paymentStatus: "Current",
        balance: 0,
        dateOpened: "2020-03-01",
        paymentHistory: { "2025-02": "OK", "2025-01": "OK" },
      },
    ],
    inquiries: [],
    publicRecords: [],
  },
};

describe("late-payment summary counts the late-marks accounts", () => {
  it("the executive summary counts the current-status account with late marks", () => {
    const run = runAudit({ consumerId: "jordan-consumer", reports: [CAPITAL_ONE_LATE_MARKS_DOC] });
    expect(run.deliverables.executiveSummary.latePaymentAccounts).toBe(1);
    // The finding the count must agree with.
    const lateFinding = run.findings.find((f) =>
      f.detail.includes("payment history shows late marks"),
    );
    expect(lateFinding).toBeDefined();
    expect(lateFinding!.reportedValue).toBe("Current");
  });

  it("the game-plan summary and the round-1 lead item agree", () => {
    const run = runAudit({ consumerId: "jordan-consumer", reports: [CAPITAL_ONE_LATE_MARKS_DOC] });
    const plan = buildGamePlan(run);
    expect(plan.summary.latePaymentAccounts).toBe(1);
    const leadItems = plan.round1.byBureau.flatMap((g) => g.items);
    expect(leadItems.some((item) => item.violation.match(/late marks/))).toBe(true);
  });

  it("an account with no late marks anywhere still counts zero", () => {
    const clean: ReportDocument = {
      ...CAPITAL_ONE_LATE_MARKS_DOC,
      content: {
        ...CAPITAL_ONE_LATE_MARKS_DOC.content,
        accounts: [
          {
            creditor: "Chase Freedom",
            accountLastFour: "2222",
            accountType: "Revolving",
            status: "Current",
            paymentStatus: "Current",
            balance: 0,
            dateOpened: "2020-03-01",
            paymentHistory: { "2025-02": "OK", "2025-01": "OK" },
          },
        ],
      },
    };
    const run = runAudit({ consumerId: "jordan-consumer", reports: [clean] });
    expect(run.deliverables.executiveSummary.latePaymentAccounts).toBe(0);
  });
});
