/**
 * Final completion report — Master Prompt Part IV Module 16.
 *
 * For every completed consumer workflow: the agency directory, the
 * relationship and coverage report, the intake record, the
 * authorization record, the eligibility assessment, disclosure
 * requests, individualized letters, the identity verification
 * checklist, submission records, mailing and delivery evidence,
 * agency confirmation documents, follow-up correspondence, complaint
 * drafts where appropriate, and the final completion report.
 *
 * The final report identifies each agency separately. It never states
 * that all 14 databases are frozen if only some have confirmed
 * freezes (test 14): the phrase "all frozen" appears only when every
 * eligible agency is confirmed, and the report always lists the
 * confirmed count, the pending count, the unavailable-procedure
 * count, and the outstanding manual actions.
 */

import { findAgency } from "./agencies";
import { computeFreezeDashboard, type AgencyDashboardRow } from "./dashboard";
import type { FreezeCompletionReport } from "./types";

let reportCounter = 0;

export function buildCompletionReport(input: {
  consumerId: string;
  rows: AgencyDashboardRow[];
}): FreezeCompletionReport {
  const counts = computeFreezeDashboard({ rows: input.rows });
  const confirmed = input.rows.filter((r) => r.status === "FREEZE_CONFIRMED");
  const pending = input.rows.filter((r) =>
    ["SUBMITTED", "RECEIPT_CAPTURED", "AWAITING_RESPONSE", "FOLLOW_UP_DUE", "AWAITING_CONSUMER_APPROVAL", "REQUEST_DRAFTED"].includes(r.status),
  );
  const unavailable = input.rows.filter((r) => r.status === "NO_VERIFIED_FREEZE_PROCEDURE");
  const manual = input.rows.filter((r) => r.status === "MANUAL_ACTION_REQUIRED");
  const allEligibleConfirmed = counts.eligibleAgencies > 0 && confirmed.length === counts.eligibleAgencies;
  reportCounter += 1;
  const lines: string[] = [];
  lines.push(`Security Freeze Completion Report`);
  lines.push(`Consumer: ${input.consumerId}`);
  lines.push(`Generated: ${new Date().toISOString().slice(0, 10)}`);
  lines.push(``);
  lines.push(`Total agencies in the directory: ${counts.totalAgencies} (initial supported set: ${counts.initialSupportedSet} specialty agencies, plus the three nationwide bureaus).`);
  lines.push(`Eligible agencies (verified freeze right): ${counts.eligibleAgencies}.`);
  lines.push(`Freezes confirmed by evidence: ${confirmed.length}.`);
  lines.push(`Requests submitted: ${counts.requestsSubmitted}.`);
  lines.push(`Awaiting response: ${counts.awaitingResponse}.`);
  lines.push(`No verified freeze procedure: ${unavailable.length}.`);
  lines.push(`Manual actions outstanding: ${counts.manualActions}.`);
  lines.push(`Completion rate (confirmed eligible freezes only): ${counts.completionRate === null ? "not applicable — no agency is eligible yet" : `${Math.round(counts.completionRate * 100)}% (${confirmed.length} of ${counts.eligibleAgencies} eligible agencies confirmed)`}.`);
  lines.push(``);
  if (allEligibleConfirmed) {
    lines.push(`All eligible freezes are confirmed by evidence.`);
  } else {
    lines.push(`Not all eligible freezes are confirmed. ${pending.length} request(s) are still pending, ${unavailable.length} agenc(ies) have no verified freeze procedure, and ${manual.length} manual action(s) are outstanding.`);
  }
  lines.push(``);
  lines.push(`Per-agency status:`);
  for (const row of input.rows) {
    const agency = findAgency(row.agencyId);
    lines.push(
      `  - ${row.agencyName} (${agency?.kind ?? "unknown"}): eligibility ${row.eligibilityOutcome ?? "not assessed"}; status ${row.status}; confirmation ${row.confirmationNumber ?? "none recorded"}; next action: ${row.nextAction}`,
    );
  }
  const report: FreezeCompletionReport = {
    id: `frep-${reportCounter.toString(16).padStart(8, "0")}`,
    consumerId: input.consumerId,
    generatedAt: new Date().toISOString(),
    totalAgencies: counts.totalAgencies,
    eligibleAgencies: counts.eligibleAgencies,
    confirmedCount: confirmed.length,
    submittedCount: counts.requestsSubmitted,
    awaitingResponseCount: counts.awaitingResponse,
    manualActionCount: counts.manualActions,
    completionRate: counts.completionRate,
    allEligibleConfirmed,
    perAgency: input.rows.map((r) => ({
      agencyId: r.agencyId,
      agencyName: r.agencyName,
      eligibilityOutcome: r.eligibilityOutcome ?? "MANUAL REVIEW REQUIRED",
      status: r.status,
      confirmationNumber: r.confirmationNumber,
      nextAction: r.nextAction,
    })),
    text: lines.join("\n"),
  };
  return report;
}
