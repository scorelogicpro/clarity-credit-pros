/**
 * Forced Phase 1 (b) — re-classification rebuilds deliverables F
 * and J and re-runs the §14 second-pass review.
 *
 * The old reclassifyAuditRun re-ran §6.9 and updated the D
 * register rows in place, but deliverable F (dispute strategy)
 * kept naming the pre-reclassification recipient and J (audit
 * trail) kept the old unconfirmed / contradicted facts — so a run
 * re-classified onto the Collector-only route (timely §1692g
 * notice) still drafted CRA letters, and the second-pass review
 * stood over the pre-reclassification deliverables with its gate
 * failures intact.
 *
 * Synthetic data only (repo convention: Jordan Collections LLC /
 * Springfield IL). No live data.
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  reclassifyAuditRun,
  runAudit,
} from "@/lib/audit/engine";
import { clearAudits } from "@/lib/audit/store";
import type { ReportDocument } from "@/lib/audit/types";

const TIMELY_NOTICE_DATE = "2026-11-01";
const TODAY = "2026-11-20";

/** Collection account with no DOFD — a tradeline-data lead, not a
 *  collector-conduct lead (same shape as the collector-recipient
 *  tests). */
const MISSING_DOFD_ACCOUNT = {
  creditor: "Jordan Collections LLC",
  accountLastFour: "5566",
  status: "Collection",
  paymentStatus: "Collection",
  balance: 400,
  disputeNotation: true,
};

function report(content: ReportDocument["content"]): ReportDocument {
  return {
    bureau: "Experian",
    reportDate: "2026-11-10",
    pages: [{ pageNumber: 1, readable: true }],
    content,
  };
}

beforeEach(() => {
  clearAudits();
});

describe("re-classification rebuilds F and J", () => {
  it("a timely §1692g notice moves the finding to Collector-only in F, and J records the re-classification", () => {
    const run = runAudit({
      consumerId: "test-reclass-fj",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
      todayIso: TODAY,
    });
    const accountId = run.accounts[0].permanentId;
    const findingBefore = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    expect(findingBefore.recipient).toBe("CRA+Collector");

    // F before: the strategy row for this finding names the CRA.
    const strategyBefore = run.deliverables.disputeStrategy.filter(
      (row) => row.accountPermanentId === findingBefore.accountPermanentId,
    );
    expect(strategyBefore.length).toBeGreaterThan(0);
    expect(strategyBefore.some((row) => /CRA/.test(row.recipient))).toBe(true);

    const updated = reclassifyAuditRun(run, {
      collectorNoticeDates: { [accountId]: TIMELY_NOTICE_DATE },
      todayIso: TODAY,
    });
    expect(updated.id).toBe(run.id);
    const findingAfter = updated.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    expect(findingAfter.recipient).toBe("Collector");

    // F after: rebuilt — the strategy row for this finding now
    // names the Collector (§1692g) and no longer names the CRA.
    // On the unfixed code this still read "Experian (CRA) +
    // collector as furnisher", so drafting kept producing the
    // pre-reclassification letters.
    const strategyAfter = updated.deliverables.disputeStrategy.filter(
      (row) => row.accountPermanentId === findingAfter.accountPermanentId,
    );
    expect(strategyAfter.length).toBeGreaterThan(0);
    expect(strategyAfter.every((row) => row.recipient === "Collector (§ 1692g validation)")).toBe(true);
    expect(strategyAfter.every((row) => row.vehicle === "§ 1692g written dispute and validation request")).toBe(true);

    // D was rebuilt too (not just patched in place).
    const registerRow = updated.deliverables.discrepancyRegister.find((r) => r.findingId === findingAfter.id)!;
    expect(registerRow).toBeDefined();
    expect(registerRow.class).toBe(findingAfter.class);

    // J after: the audit trail records the re-classification and
    // its unconfirmed / contradicted facts come from the NEW
    // findings.
    const trail = updated.deliverables.auditTrail;
    expect(trail.decisions.some((d) => d.startsWith("Re-classified"))).toBe(true);
    expect(trail.unconfirmedFacts).toEqual(
      updated.findings.filter((f) => f.needsConfirmation).map((f) => `${f.bureau}: ${f.fieldName} — ${f.detail}`),
    );
    expect(trail.contradictedFacts).toEqual(
      updated.findings
        .filter((f) => f.class === "Confirmed inconsistency")
        .map((f) => `${f.bureau}: ${f.fieldName} — ${f.detail}`),
    );

    // Executive summary follows the new findings.
    expect(updated.deliverables.executiveSummary.findingsByClass[findingAfter.class]).toBeGreaterThan(0);
  });


});
