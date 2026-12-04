/**
 * Freeze dashboard — Master Prompt Part IV Module 13.
 *
 * Every count is a query against stored records. No placeholder
 * numbers, no estimated totals. The completion rate is computed only
 * from confirmed eligible freezes (test 14): confirmed eligible
 * freezes divided by eligible agencies. "All frozen" never appears
 * while any agency is unconfirmed.
 */

import { ALL_AGENCIES, SPECIALTY_AGENCIES, findAgency } from "./agencies";
import type { EligibilityOutcome, FreezeStatus } from "./types";

export interface FreezeDashboardCounts {
  totalAgencies: number;
  /** The 14-agency initial set (reconciliation #14); the live verified count is shown beside it when research changes the set. */
  initialSupportedSet: number;
  /** The directory split, so the display counts bureaus separately
   *  and never folds them into the agency total (F-S4-19): 14
   *  specialty agencies + 3 bureaus. */
  specialtyAgencies: number;
  bureauAgencies: number;
  freezesConfirmed: number;
  requestsSubmitted: number;
  awaitingResponse: number;
  manualActions: number;
  /** Null when no agency is eligible — a rate over zero eligible agencies is not a number. */
  completionRate: number | null;
  eligibleAgencies: number;
}

export interface AgencyDashboardRow {
  agencyId: string;
  agencyName: string;
  parentCompany: string | null;
  eligibilityOutcome: EligibilityOutcome | null;
  status: FreezeStatus;
  submittedAt: string | null;
  confirmedAt: string | null;
  confirmationNumber: string | null;
  nextAction: string;
  coverageStatus: "not-covered" | "covered" | "unknown";
  /** Module 5 disclosure status for this agency (Module 13 card
   *  field, F-S4-20). "not-requested" when no disclosure was ever
   *  requested. */
  disclosureStatus?: "not-requested" | "requested" | "received" | "declined";
}

/**
 * Compute dashboard counts from stored records only.
 *
 * - eligible: agencies whose eligibility outcome is STATUTORY FREEZE
 *   RIGHT VERIFIED (a verified right is what a completion rate can
 *   be measured against).
 * - confirmed: eligible agencies whose stored status is FREEZE_CONFIRMED.
 * - completionRate: confirmed / eligible, or null when eligible is 0.
 */
export function computeFreezeDashboard(input: {
  rows: AgencyDashboardRow[];
}): FreezeDashboardCounts {
  const eligible = input.rows.filter((r) => r.eligibilityOutcome === "STATUTORY FREEZE RIGHT VERIFIED");
  const confirmed = eligible.filter((r) => r.status === "FREEZE_CONFIRMED");
  const submitted = input.rows.filter((r) =>
    ["SUBMITTED", "RECEIPT_CAPTURED", "AWAITING_RESPONSE", "FOLLOW_UP_DUE", "FREEZE_CONFIRMED", "FREEZE_NOT_CONFIRMED", "ESCALATED"].includes(r.status),
  );
  const awaiting = input.rows.filter((r) => ["AWAITING_RESPONSE", "FOLLOW_UP_DUE", "AWAITING_CONSUMER_APPROVAL"].includes(r.status));
  const manual = input.rows.filter((r) => r.status === "MANUAL_ACTION_REQUIRED" || r.status === "NO_VERIFIED_FREEZE_PROCEDURE");
  return {
    totalAgencies: ALL_AGENCIES.length,
    initialSupportedSet: SPECIALTY_AGENCIES.length,
    specialtyAgencies: ALL_AGENCIES.filter((a) => a.kind === "specialty").length,
    bureauAgencies: ALL_AGENCIES.filter((a) => a.kind === "bureau").length,
    freezesConfirmed: confirmed.length,
    requestsSubmitted: submitted.length,
    awaitingResponse: awaiting.length,
    manualActions: manual.length,
    completionRate: eligible.length === 0 ? null : confirmed.length / eligible.length,
    eligibleAgencies: eligible.length,
  };
}

/** Filter agency rows the way the Module 13 dashboard filters them. */
export function filterAgencyRows(
  rows: AgencyDashboardRow[],
  filter: "confirmed" | "pending" | "submitted" | "denied" | "requires-documentation" | "manual-action-required" | "no-verified-freeze-process" | "all",
): AgencyDashboardRow[] {
  switch (filter) {
    case "confirmed":
      return rows.filter((r) => r.status === "FREEZE_CONFIRMED");
    case "pending":
      return rows.filter((r) => ["AWAITING_RESPONSE", "FOLLOW_UP_DUE", "AWAITING_CONSUMER_APPROVAL", "SUBMITTED", "RECEIPT_CAPTURED"].includes(r.status));
    case "submitted":
      return rows.filter((r) => ["SUBMITTED", "RECEIPT_CAPTURED", "AWAITING_RESPONSE", "FOLLOW_UP_DUE"].includes(r.status));
    case "denied":
      return rows.filter((r) => r.status === "FREEZE_NOT_CONFIRMED");
    case "requires-documentation":
      return rows.filter((r) => r.status === "MANUAL_ACTION_REQUIRED" && /document/i.test(r.nextAction));
    case "manual-action-required":
      return rows.filter((r) => r.status === "MANUAL_ACTION_REQUIRED");
    case "no-verified-freeze-process":
      return rows.filter((r) => r.status === "NO_VERIFIED_FREEZE_PROCEDURE");
    default:
      return rows;
  }
}

/** The next action for an agency row, from its stored status — never a promise. */
export function nextActionFor(status: FreezeStatus, eligibilityOutcome: EligibilityOutcome | null): string {
  switch (status) {
    case "NOT_STARTED":
      return "Run the eligibility assessment for this agency.";
    case "ELIGIBLE":
      return "Generate the individualized freeze request.";
    case "NOT_ELIGIBLE":
      return "Review why this agency is not eligible; a manual review may still be needed.";
    case "DISCLOSURE_REQUESTED":
      return "Wait for the disclosure, or decline disclosure retrieval.";
    case "REQUEST_DRAFTED":
      return "Review the request and approve it for submission.";
    case "AWAITING_CONSUMER_APPROVAL":
      return "Approve the request for submission.";
    case "SUBMITTED":
    case "RECEIPT_CAPTURED":
      return "Verify the submission receipt.";
    case "AWAITING_RESPONSE":
      return "Wait for the agency's response; the next reminder is on the follow-up schedule.";
    case "FOLLOW_UP_DUE":
      return "Send the follow-up for this request.";
    case "FREEZE_CONFIRMED":
      return "Nothing needed right now. The freeze is confirmed by evidence.";
    case "FREEZE_NOT_CONFIRMED":
      return "Review the denial or failed confirmation and decide on a follow-up or escalation.";
    case "MANUAL_ACTION_REQUIRED":
      return "You need to act: follow the guided steps for this agency.";
    case "TEMPORARY_LIFT_REQUESTED":
      return "Confirm the temporary lift with the agency.";
    case "TEMPORARY_LIFT_ACTIVE":
      return "The lift is active until its end date; the freeze returns after that.";
    case "TEMPORARY_LIFT_EXPIRED":
      return "The lift has expired; the freeze is back in place.";
    case "REMOVAL_REQUESTED":
      return "Confirm the removal with the agency.";
    case "REMOVED":
      return "The freeze was removed. A new freeze needs a new request.";
    case "ESCALATED":
      return "Escalation is in progress; review the complaint draft.";
    case "NO_VERIFIED_FREEZE_PROCEDURE":
      return eligibilityOutcome === "NO VERIFIED FREEZE PROCEDURE"
        ? "No verified freeze procedure exists for this agency. Verify the procedure from an official source, or place the freeze yourself and record the confirmation."
        : "No verified freeze procedure exists for this agency.";
    default:
      return "Review this agency.";
  }
}

export function agencyDisplayName(agencyId: string): string {
  return findAgency(agencyId)?.legalName ?? agencyId;
}
