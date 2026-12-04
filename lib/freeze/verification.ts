/**
 * Freeze verification and status engine — Master Prompt Part IV Module 9.
 *
 * This module is mandatory. A request is not a completed freeze. A
 * delivery receipt is not a completed freeze. An acknowledgment is
 * not necessarily proof of implementation.
 *
 * To mark FREEZE CONFIRMED, reliable evidence is required: official
 * written confirmation, official portal confirmation, authenticated
 * agency communication, or agency documentation identifying the
 * implemented freeze — with an effective date and a source. A mailing
 * receipt, an unverified email, or an inference NEVER reaches
 * FREEZE CONFIRMED (test 11).
 *
 * Statuses stored here are the Session 0 Module 9 vocabulary
 * (`FREEZE_STATUSES` in lib/foundation/permissions.ts), separate from
 * the Part III §12 dispute statuses (test 15). The Module 9 workflow
 * stage is kept alongside as a display label, mapped below.
 */

import { FREEZE_STATUSES, assertStatusIsolation, isFreezeStatus, type FreezeStatus } from "@/lib/foundation/permissions";
import type { FreezeConfirmation, FreezeEvidence, FreezeEvidenceKind, Module9Stage } from "./types";

/** Evidence kinds that can prove a freeze was implemented. */
export const CONFIRMING_EVIDENCE_KINDS: FreezeEvidenceKind[] = [
  "official_written_confirmation",
  "official_portal_confirmation",
  "authenticated_agency_communication",
  "agency_documentation",
];

/** Evidence kinds that can never prove a freeze was implemented. */
export const NON_CONFIRMING_EVIDENCE_KINDS: FreezeEvidenceKind[] = [
  "mailing_receipt",
  "unverified_email",
  "inference",
];

export interface EvidenceEvaluation {
  accepted: boolean;
  reason: string;
}

/**
 * Evaluate one piece of freeze evidence. Accepted only when the kind
 * is a confirming kind AND an effective date AND a source are stored.
 */
export function evaluateFreezeEvidence(evidence: FreezeEvidence): EvidenceEvaluation {
  if (NON_CONFIRMING_EVIDENCE_KINDS.includes(evidence.kind)) {
    if (evidence.kind === "mailing_receipt") {
      return { accepted: false, reason: "A mailing receipt proves a letter was mailed, not that a freeze was implemented. It cannot reach FREEZE CONFIRMED." };
    }
    if (evidence.kind === "unverified_email") {
      return { accepted: false, reason: "An unverified email cannot reach FREEZE CONFIRMED. The sender and the confirmation must be authenticated first." };
    }
    return { accepted: false, reason: "An inference is never a confirmed fact. FREEZE CONFIRMED requires stored evidence with an effective date and a source." };
  }
  if (!CONFIRMING_EVIDENCE_KINDS.includes(evidence.kind)) {
    return { accepted: false, reason: `Unknown evidence kind "${evidence.kind}". Only official written confirmation, official portal confirmation, authenticated agency communication, or agency documentation can confirm a freeze.` };
  }
  if (!evidence.effectiveDate) {
    return { accepted: false, reason: "The evidence has no effective date. FREEZE CONFIRMED requires a stored effective date." };
  }
  if (!evidence.source) {
    return { accepted: false, reason: "The evidence has no recorded source. FREEZE CONFIRMED requires a stored source of verification." };
  }
  return { accepted: true, reason: "Reliable evidence with an effective date and a source." };
}

let confirmationCounter = 0;
/**
 * Hydration: advance the id counter past the highest persisted id
 * so a record created after a restart never reuses an id (which
 * would overwrite the hydrated record in memory and upsert over
 * its Postgres row).
 */
export function __advanceCounterForHydration(minimum: number): void {
  if (minimum > confirmationCounter) confirmationCounter = minimum;
}


/**
 * Confirm a freeze. Refuses unless the evidence is accepted. The
 * caller must already hold the request in a submittable state; this
 * function decides only the confirmation itself.
 *
 * Ownership is NOT checked here: confirmFreeze never sees the
 * stored request. The engine entry point (verifyFreeze) loads the
 * stored request first and refuses when its consumer/agency do not
 * match the caller's (audit B5). Call confirmFreeze only through
 * verifyFreeze, or after performing that same comparison yourself.
 */
export function confirmFreeze(input: {
  requestId: string;
  consumerId: string;
  agencyId: string;
  evidence: FreezeEvidence;
}): { confirmation: FreezeConfirmation | null; evaluation: EvidenceEvaluation } {
  const evaluation = evaluateFreezeEvidence(input.evidence);
  if (!evaluation.accepted) {
    return { confirmation: null, evaluation };
  }
  confirmationCounter += 1;
  const confirmation: FreezeConfirmation = {
    id: `fconf-${confirmationCounter.toString(16).padStart(8, "0")}`,
    requestId: input.requestId,
    consumerId: input.consumerId,
    agencyId: input.agencyId,
    evidence: input.evidence,
    confirmedAt: new Date().toISOString(),
  };
  return { confirmation, evaluation };
}

/** Module 9 workflow stage → stored Session 0 freeze status. */
export const MODULE9_STAGE_TO_STATUS: Record<Module9Stage, FreezeStatus> = {
  "NOT STARTED": "NOT_STARTED",
  "RESEARCHING AGENCY": "NOT_STARTED",
  "DISCLOSURE REQUESTED": "DISCLOSURE_REQUESTED",
  "DISCLOSURE RECEIVED": "ELIGIBLE",
  "ELIGIBILITY VERIFIED": "ELIGIBLE",
  "REQUEST GENERATED": "REQUEST_DRAFTED",
  "AWAITING APPROVAL": "AWAITING_CONSUMER_APPROVAL",
  "APPROVED": "AWAITING_CONSUMER_APPROVAL",
  "READY FOR SUBMISSION": "AWAITING_CONSUMER_APPROVAL",
  "SUBMITTED": "SUBMITTED",
  "DELIVERY CONFIRMED": "RECEIPT_CAPTURED",
  "AGENCY ACKNOWLEDGED": "AWAITING_RESPONSE",
  "IDENTITY VERIFICATION REQUIRED": "MANUAL_ACTION_REQUIRED",
  "ADDITIONAL DOCUMENTS REQUIRED": "MANUAL_ACTION_REQUIRED",
  "PROCESSING": "AWAITING_RESPONSE",
  "FREEZE CONFIRMED": "FREEZE_CONFIRMED",
  "FREEZE DENIED": "FREEZE_NOT_CONFIRMED",
  "FOLLOW-UP REQUIRED": "FOLLOW_UP_DUE",
  "MANUAL ACTION REQUIRED": "MANUAL_ACTION_REQUIRED",
  "UNAVAILABLE / NOT VERIFIED": "NO_VERIFIED_FREEZE_PROCEDURE",
};

/** Allowed status transitions. FREEZE_CONFIRMED is not in this table: it is reachable only through confirmFreeze with accepted evidence. */
export const ALLOWED_FREEZE_TRANSITIONS: Record<FreezeStatus, FreezeStatus[]> = {
  NOT_STARTED: ["ELIGIBLE", "NOT_ELIGIBLE", "DISCLOSURE_REQUESTED", "NO_VERIFIED_FREEZE_PROCEDURE", "MANUAL_ACTION_REQUIRED"],
  ELIGIBLE: ["REQUEST_DRAFTED", "DISCLOSURE_REQUESTED", "MANUAL_ACTION_REQUIRED", "NOT_ELIGIBLE"],
  NOT_ELIGIBLE: ["MANUAL_ACTION_REQUIRED"],
  DISCLOSURE_REQUESTED: ["ELIGIBLE", "MANUAL_ACTION_REQUIRED"],
  REQUEST_DRAFTED: ["AWAITING_CONSUMER_APPROVAL", "MANUAL_ACTION_REQUIRED"],
  AWAITING_CONSUMER_APPROVAL: ["SUBMITTED", "MANUAL_ACTION_REQUIRED", "REQUEST_DRAFTED"],  SUBMITTED: ["RECEIPT_CAPTURED", "AWAITING_RESPONSE", "MANUAL_ACTION_REQUIRED", "FREEZE_NOT_CONFIRMED"],
  RECEIPT_CAPTURED: ["AWAITING_RESPONSE", "MANUAL_ACTION_REQUIRED", "FREEZE_NOT_CONFIRMED"],
  AWAITING_RESPONSE: ["FOLLOW_UP_DUE", "MANUAL_ACTION_REQUIRED", "FREEZE_NOT_CONFIRMED", "ESCALATED"],
  FOLLOW_UP_DUE: ["AWAITING_RESPONSE", "MANUAL_ACTION_REQUIRED", "FREEZE_NOT_CONFIRMED", "ESCALATED"],
  FREEZE_CONFIRMED: ["TEMPORARY_LIFT_REQUESTED", "REMOVAL_REQUESTED", "MANUAL_ACTION_REQUIRED"],
  FREEZE_NOT_CONFIRMED: ["MANUAL_ACTION_REQUIRED", "ESCALATED"],
  MANUAL_ACTION_REQUIRED: ["ELIGIBLE", "REQUEST_DRAFTED", "SUBMITTED", "NOT_STARTED"],
  TEMPORARY_LIFT_REQUESTED: ["TEMPORARY_LIFT_ACTIVE", "FREEZE_CONFIRMED", "MANUAL_ACTION_REQUIRED"],
  TEMPORARY_LIFT_ACTIVE: ["TEMPORARY_LIFT_EXPIRED", "FREEZE_CONFIRMED"],
  TEMPORARY_LIFT_EXPIRED: ["FREEZE_CONFIRMED"],
  REMOVAL_REQUESTED: ["REMOVED", "FREEZE_CONFIRMED"],
  REMOVED: ["NOT_STARTED"],
  ESCALATED: ["AWAITING_RESPONSE", "MANUAL_ACTION_REQUIRED", "FREEZE_NOT_CONFIRMED"],
  NO_VERIFIED_FREEZE_PROCEDURE: ["MANUAL_ACTION_REQUIRED", "ELIGIBLE"],
};

export interface TransitionResult {
  ok: boolean;
  reason: string;
}

/**
 * Validate a status transition. FREEZE_CONFIRMED is refused here by
 * design — it is only ever written by confirmFreeze on accepted
 * evidence (test 11). A dispute status is refused outright (test 15).
 */
export function transitionFreezeStatus(from: FreezeStatus, to: string): TransitionResult {
  if (!isFreezeStatus(to)) {
    return { ok: false, reason: `"${to}" is not a freeze status and cannot be written to a freeze-status column (I.6 status isolation).` };
  }
  if (to === "FREEZE_CONFIRMED") {
    return { ok: false, reason: "FREEZE CONFIRMED is reachable only through confirmFreeze with accepted evidence (effective date and source). A plain status change cannot confirm a freeze." };
  }
  const allowed = ALLOWED_FREEZE_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to as FreezeStatus)) {
    return { ok: false, reason: `Freeze status cannot move from ${from} to ${to}.` };
  }
  return { ok: true, reason: `Freeze status moved from ${from} to ${to}.` };
}

/** Guard helper used by callers that hold both a dispute status and a freeze status. */
export function assertFreezeStatusIsolated(freezeStatus: FreezeStatus, disputeStatus: string): void {
  assertStatusIsolation(disputeStatus as never, freezeStatus);
  void FREEZE_STATUSES;
}
