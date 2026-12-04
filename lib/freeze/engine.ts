/**
 * Freeze engine — Master Prompt Part IV Modules 1–16, I.9, I.10.
 *
 * Orchestrates Track B (I.8): agency research → eligibility →
 * disclosure retrieval (optional) → request generation → consumer
 * approval → submission → follow-up → verification → management →
 * escalation. Every step writes to the Session 0 hash-chained
 * activity log (append-only), naming the source and target records
 * (I.9 handoffs).
 *
 * The freeze-timing notice (I.9) runs before any freeze request is
 * approved when the consumer's goal involves a pending or imminent
 * application: a freeze restricts new access to that agency's file,
 * a temporary lift is a separate action with its own procedure and
 * timing, and Track B freezes are placed at specialty agencies
 * individually. The consumer's choice is recorded. A freeze is never
 * placed, lifted, or removed to manage a dispute outcome.
 */

import { requestDisclosure } from "./disclosure";
import { listDisclosureRequests, saveDisclosureRequest } from "./store";
import { appendAuditEntry, verifyAuditChain, type AuditEntry } from "@/lib/foundation/audit";
import { findTransmissionAuthorization, isConsentActive, listConsents, recordConsent } from "@/lib/foundation/consent";
import { mirrorActivityLog, mirrorActivityLogSnapshot } from "@/lib/integrations/activity-log";
import { assessEligibility, type EligibilityInput } from "./eligibility";
import { validateSsnLastFour } from "./profile-form";
import { confirmFreeze, transitionFreezeStatus } from "./verification";
import { buildFollowupSchedule } from "./followup";
import { generateFreezeRequest, guidedConsumerActionSteps } from "./requests";
import { submitFreezeRequest } from "./submission";
import { openIdentityProtectionMode } from "./mode";
import { appendIdentityTheftQuestionsToChecklist } from "./identity-questions";
import { buildIdentityDocumentChecklist } from "./deliverables";
import {
  getEligibilityAssessment,
  getFreezeRequest,
  getIdentityProtectionMode,
  mirrorFreezeActivityLog,
  saveConsentRecords,
  saveEligibilityAssessment,
  saveFreezeConfirmation,
  saveFreezeFollowups,
  saveFreezeProfile,
  saveFreezeRequest,
  saveFreezeSubmission,
  saveIdentityProtectionMode,
} from "./store";
import type {
  EligibilityAssessment,
  FreezeConsumerProfile,
  FreezeEvidence,
  FreezeRequest,
  FreezeRequestTemplate,
  IdentityProtectionMode,
} from "./types";
import type { ConsentRecord } from "@/lib/foundation/consent";

let activityLog: AuditEntry[] = [];

function log(input: Omit<AuditEntry, "id" | "createdAt" | "previousHash" | "hash">): void {
  activityLog = appendAuditEntry(activityLog, input);
  const entry = activityLog[activityLog.length - 1];
  mirrorActivityLog("freeze", entry);
  mirrorActivityLogSnapshot("freeze", activityLog);
  // F-S4-23: the same entry is mirrored into the dedicated
  // freeze_activity_logs table.
  mirrorFreezeActivityLog(entry);
}

export function getActivityLog(): AuditEntry[] {
  return activityLog;
}

export function verifyActivityLog(): boolean {
  return verifyAuditChain(activityLog);
}

/** Hydration: replace the in-memory log with entries loaded from Postgres (chain order). */
export function __loadActivityLog(entries: AuditEntry[]): void {
  activityLog = entries;
}

/** Step B1–B2 — assess eligibility for one agency and record it. */
export function runEligibility(input: EligibilityInput): EligibilityAssessment {
  const assessment = assessEligibility(input);
  saveEligibilityAssessment(assessment);
  log({
    consumerId: input.consumerId,
    actor: "freeze-engine",
    action: "eligibility-assessed",
    sourceRecord: `agency:${input.agencyId}`,
    targetRecord: `eligibility:${assessment.id}`,
    detail: `Eligibility for ${input.agencyId}: ${assessment.outcome}.`,
  });
  return assessment;
}

/**
 * Freeze-timing notice (I.9). Returns the notice text when the
 * consumer's goal involves a pending or imminent application, and
 * records whether the consumer acknowledged it.
 */
export function freezeTimingNotice(profile: FreezeConsumerProfile): { required: boolean; notice: string | null } {
  const pendingGoals = new Set(["home", "auto", "rental", "business"]);
  const applies = profile.pendingApplication || (profile.goalCategory !== null && pendingGoals.has(profile.goalCategory));
  if (!applies) return { required: false, notice: null };
  return {
    required: true,
    notice:
      "Before you place a freeze, know this: a freeze restricts new access to that agency's file, so a lender, landlord, or other party that needs to check that file will not be able to while the freeze is in place. A temporary lift is a separate action with its own procedure and timing — it is not instant and it is not automatic. Track B freezes are placed at each specialty agency individually; freezing one does not freeze the others. A freeze is never placed, lifted, or removed to manage a dispute outcome.",
  };
}

/** Step B4 — generate an individualized request from a stored assessment. */
export function generateRequest(input: {
  consumerId: string;
  agencyId: string;
  template: FreezeRequestTemplate;
  profile: FreezeConsumerProfile;
  assessmentId: string;
  consumerProvidedDestination?: string;
  /** Documents the consumer confirmed enclosed (C1, wave 4). */
  confirmedEnclosures?: string[];
}): ReturnType<typeof generateFreezeRequest> {
  const assessment = getEligibilityAssessment(input.assessmentId);
  if (!assessment) {
    return { ok: false, reason: "No eligibility assessment is stored for this request.", manualAction: ["Run the eligibility assessment for this agency first."] };
  }
  // B4 (freeze audit) — defense-in-depth behind the requests route:
  // the direct API path used to pass the caller profile straight
  // through, so a full SSN was printed verbatim in the letter and
  // persisted with the request. The profile carries the last four
  // only; a full SSN (nine digits, dashed, or five-plus digits) is
  // refused here too, before any letter is built or anything is
  // saved. The DOB must be YYYY-MM-DD, the shape the intake
  // enforces, so a malformed value is never printed in the letter.
  const ssn = validateSsnLastFour(input.profile.ssnLastFour);
  if (!ssn.ok) {
    return {
      ok: false,
      reason: ssn.reason,
      manualAction: ["Enter only the last four digits of the Social Security number. A full Social Security number is never collected, stored, or printed here."],
    };
  }
  if (typeof input.profile.dateOfBirth !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.profile.dateOfBirth.trim())) {
    return {
      ok: false,
      reason: "Date of birth must be in YYYY-MM-DD format.",
      manualAction: ["Enter the date of birth as YYYY-MM-DD."],
    };
  }
  const notice = freezeTimingNotice(input.profile);
  if (notice.required && !input.profile.timingNoticeAcknowledged) {
    return {
      ok: false,
      reason: "The freeze-timing notice has not been acknowledged.",
      manualAction: [notice.notice ?? "", "Record the consumer's choice to proceed or defer before the request is generated."],
    };
  }
  const result = generateFreezeRequest({
    consumerId: input.consumerId,
    agencyId: input.agencyId,
    template: input.template,
    profile: input.profile,
    assessment,
    consumerProvidedDestination: input.consumerProvidedDestination,
    confirmedEnclosures: input.confirmedEnclosures,
  });
  if (result.ok) {
    saveFreezeRequest(result.request);
    // The freeze letter (template A) carries the disclosure request
    // too: record it once per consumer and agency, so the status is
    // tracked without a separate step.
    if (input.template === "A" && !listDisclosureRequests().some((d) => d.consumerId === input.consumerId && d.agencyId === input.agencyId)) {
      const disclosure = requestDisclosure({ consumerId: input.consumerId, agencyId: input.agencyId, deliveryMethod: "mail — requested in the freeze letter" });
      saveDisclosureRequest(disclosure);
    }
    log({
      consumerId: input.consumerId,
      actor: "freeze-engine",
      action: "freeze-request-generated",
      sourceRecord: `eligibility:${assessment.id}`,
      targetRecord: `freeze-request:${result.request.id}`,
      detail: `Template ${input.template} generated for ${input.agencyId}; destination ${result.request.destinationSource}.`,
    });
  }
  return result;
}

/** Step B5–B6 — approve (status move) and submit a drafted request. */
export function approveAndSubmitRequest(input: {
  requestId: string;
  consumerId: string;
  channel: "online-portal" | "secure-upload" | "email" | "fax" | "postal" | "consumer-action";
  authorizations: ConsentRecord[];
  mailingEvidence?: { trackingNumber: string | null; mailedAt: string };
  /** Stored freeze profile — required on the postal path so the
   *  mailing package can be assembled (F-S4-11). */
  profile?: FreezeConsumerProfile;
}): ReturnType<typeof submitFreezeRequest> {
  const request = getFreezeRequest(input.requestId);
  if (!request) {
    return { ok: false, reason: `No freeze request exists with id "${input.requestId}".`, manualAction: [] };
  }
  const approval = transitionFreezeStatus(request.status, "AWAITING_CONSUMER_APPROVAL");
  if (!approval.ok && request.status !== "AWAITING_CONSUMER_APPROVAL") {
    return { ok: false, reason: approval.reason, manualAction: [] };
  }
  const approved: FreezeRequest = {
    ...request,
    status: "AWAITING_CONSUMER_APPROVAL",
    module9Stage: "AWAITING APPROVAL",
    updatedAt: new Date().toISOString(),
  };
  saveFreezeRequest(approved);
  log({
    consumerId: input.consumerId,
    actor: "consumer",
    action: "freeze-request-approved",
    sourceRecord: `freeze-request:${request.id}`,
    targetRecord: `freeze-request:${request.id}`,
    detail: `Consumer approved submission of the ${request.template} request to ${request.agencyId}.`,
  });
  const result = submitFreezeRequest({
    request: approved,
    consumerId: input.consumerId,
    channel: input.channel,
    // C6 (freeze audit, wave 4) — the print-and-mail path: when the
    // consumer mails a letter themselves, the "I mailed it" step
    // records a consumer-action submission. That still needs its own
    // per-transmission authorization row (destination + exact
    // documents, I.10). It is minted here from the standing submit
    // authorization the consumer gave at intake (the relabelled C2
    // checkbox: a standing authorization for a future submission
    // step) — never from nothing. Without a standing authorization
    // the submission refuses, as any transmission without one
    // would. The minted row is the one stored on the submission.
    authorizations:
      input.channel === "consumer-action" &&
      !findTransmissionAuthorization(input.authorizations, "external_submission", approved.destination, [approved.id]) &&
      listConsents(input.consumerId, "external_submission").some((r) => isConsentActive(r))
        ? [
            ...input.authorizations,
            recordConsent({
              consumerId: input.consumerId,
              scope: "external_submission",
              destination: approved.destination,
              documentIds: [approved.id],
            }),
          ]
        : input.authorizations,
    mailingEvidence: input.mailingEvidence,
    profile: input.profile,
  });
  if (result.ok) {
    const submitted: FreezeRequest = {
      ...approved,
      status: "SUBMITTED",
      module9Stage: "SUBMITTED",
      updatedAt: new Date().toISOString(),
    };
    saveFreezeRequest(submitted);
    saveFreezeSubmission(result.submission);
    // Record the transmission authorizations in the shared consent
    // ledger (consumer_authorizations) — they authorized this submission.
    saveConsentRecords(input.authorizations);
    saveFreezeFollowups(buildFollowupSchedule(submitted, result.submission.submittedAt));
    log({
      consumerId: input.consumerId,
      actor: "freeze-engine",
      action: "freeze-request-submitted",
      sourceRecord: `freeze-request:${request.id}`,
      targetRecord: `freeze-submission:${result.submission.id}`,
      detail: `Submitted via ${input.channel} to ${request.destination}. ${result.note}`,
    });
  }
  return result;
}

/** Step B8 — verify a freeze from stored evidence only (Module 9).
 *
 * Returns an HTTP status hint for the confirm route: ownership
 * refusals are 400 (plain-words, caller error), evidence refusals
 * stay 422. Callers that use this function directly read
 * `confirmed` / `reason` only. */
export function verifyFreeze(input: {
  requestId: string;
  consumerId: string;
  agencyId: string;
  evidence: FreezeEvidence;
}): { confirmed: boolean; reason: string; status?: number } {
  const request = getFreezeRequest(input.requestId);
  if (!request) return { confirmed: false, reason: `No freeze request exists with id "${input.requestId}".` };
  // B5 (freeze audit) — record-ownership check, the closable part:
  // a confirmation for a request that belongs to a different
  // consumer, or to a different agency, is refused before any
  // evidence is evaluated and before the stored status is touched.
  // This is a comparison against the stored request only, NOT
  // session enforcement: freeze intake still mints a per-tab
  // consumer id with no sign-in, so proving the caller owns that
  // id waits on the owner's session-binding product decision
  // (audit B1/B2/B3/B6/B7 — blocked). Until then, anyone who knows
  // a request id and its stored consumer/agency ids can still
  // confirm it; this check stops only the mismatched-id case.
  if (request.consumerId !== input.consumerId || request.agencyId !== input.agencyId) {
    const reason = "That freeze request does not belong to this consumer and agency, so it cannot be confirmed here.";
    log({
      consumerId: input.consumerId,
      actor: "freeze-engine",
      action: "freeze-confirmation-refused",
      sourceRecord: `freeze-request:${input.requestId}`,
      targetRecord: `freeze-request:${input.requestId}`,
      detail: reason,
    });
    return { confirmed: false, reason, status: 400 };
  }
  const { confirmation, evaluation } = confirmFreeze({
    requestId: input.requestId,
    consumerId: input.consumerId,
    agencyId: input.agencyId,
    evidence: input.evidence,
  });
  if (!confirmation) {
    log({
      consumerId: input.consumerId,
      actor: "freeze-engine",
      action: "freeze-confirmation-refused",
      sourceRecord: `freeze-request:${input.requestId}`,
      targetRecord: `freeze-request:${input.requestId}`,
      detail: evaluation.reason,
    });
    return { confirmed: false, reason: evaluation.reason };
  }
  saveFreezeConfirmation(confirmation);
  const confirmedRequest: FreezeRequest = {
    ...request,
    status: "FREEZE_CONFIRMED",
    module9Stage: "FREEZE CONFIRMED",
    updatedAt: new Date().toISOString(),
  };
  saveFreezeRequest(confirmedRequest);
  log({
    consumerId: input.consumerId,
    actor: "freeze-engine",
    action: "freeze-confirmed",
    sourceRecord: `freeze-request:${input.requestId}`,
    targetRecord: `freeze-confirmation:${confirmation.id}`,
    detail: `Freeze confirmed for ${input.agencyId} with effective date ${input.evidence.effectiveDate} from ${input.evidence.source}.`,
  });
  return { confirmed: true, reason: evaluation.reason };
}

/** Module 10 — open Identity Protection Mode from the identity_theft flag (test 16).
 *
 * Idempotent: when an open mode already exists for the consumer, the
 * existing mode is returned — no fresh mode, no reset of the § 1681c-2
 * elements, no re-append of the §7 questions. Elements always start
 * unticked at open: a profile flag (e.g. ftcIdentityTheftReport) is
 * not evidence, so it never pre-ticks an element. */
export function openModeForFlag(input: {
  consumerId: string;
  identityTheft: boolean;
  profile: FreezeConsumerProfile;
}): IdentityProtectionMode | null {
  if (!input.identityTheft) return null;
  const existing = getIdentityProtectionMode(input.consumerId);
  if (existing) return existing;
  const mode = openIdentityProtectionMode({
    consumerId: input.consumerId,
    ftcIdentityTheftReport: input.profile.ftcIdentityTheftReport,
    policeReport: input.profile.policeReport,
    fraudulentAccountDocumentation: false,
    unauthorizedInquiryDocumentation: false,
    identityVerificationCorrespondence: false,
    elements: {
      proofOfIdentity: false,
      identityTheftReport: false,
      identificationOfInformation: false,
      consumerStatement: false,
    },
  });
  saveIdentityProtectionMode(mode);
  // F-S4-14: the §7 identity-theft questions go onto the real
  // confirmation checklist as cards, so they are answered and
  // recorded like other §7 answers — not only stored on the mode.
  const checklist = appendIdentityTheftQuestionsToChecklist({ consumerId: input.consumerId, mode });
  log({
    consumerId: input.consumerId,
    actor: "freeze-engine",
    action: "identity-protection-mode-opened",
    sourceRecord: "onboarding-flag:identity_theft",
    targetRecord: `identity-protection-mode:${mode.id}`,
    detail: `Identity Protection Mode opened from the identity_theft flag. No block request is drafted until the § 1681c-2 elements are in hand. The §7 identity-theft questions were added to the confirmation checklist (${checklist.added} cards on set ${checklist.set.id}).`,
  });
  return mode;
}

/** Save a freeze consumer profile (Module 3 intake, shared with onboarding fields). */
export function saveProfile(profile: FreezeConsumerProfile): FreezeConsumerProfile {
  // F-S4-04: a full SSN is refused here as well as at the route —
  // the profile carries the last four only, never more.
  if (profile.ssnLastFour !== null && !/^\d{4}$/.test(profile.ssnLastFour)) {
    throw new Error("The freeze profile carries the last four of the Social Security number only — exactly four digits. A full SSN is never stored.");
  }
  saveFreezeProfile(profile);
  // F-S4-24 (deliverable 8): saving the profile generates the
  // Module 6 identity-document checklist from the profile. The
  // onboarding `documents_ready` prefill runs through the profile
  // route, which rebuilds the checklist with the handoff.
  buildIdentityDocumentChecklist({ consumerId: profile.consumerId, profile });
  log({
    consumerId: profile.consumerId,
    actor: "consumer",
    action: "freeze-profile-saved",
    sourceRecord: `consumer:${profile.consumerId}`,
    targetRecord: `consumer-freeze-profile:${profile.consumerId}`,
    detail: `Freeze profile saved for ${profile.selectedAgencyIds.length} selected agencies; reused fields: ${profile.reusedFields.join(", ") || "none"}.`,
  });
  return profile;
}

// S2-28: freezeModelStatus was removed — it had zero callers and
// was a fire-and-forget model call on no hot path. The freeze engine
// is deterministic rules in code; the model module (lib/freeze/model.ts)
// was deleted in P2 (it had no production caller).

/** Guided steps for an agency with no verified channel (Module 7 manual path). */
export function manualActionSteps(agencyId: string): string[] {
  return guidedConsumerActionSteps(agencyId);
}
