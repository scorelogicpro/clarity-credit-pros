/**
 * Regulatory escalation center — Master Prompt Part IV Module 11.
 *
 * When an agency fails to process a request, denies it, or raises an
 * unresolved issue, assess escalation. A complaint draft contains the
 * agency, consumer details, chronological events, request date,
 * submission evidence, agency response, applicable legal authority,
 * the unresolved issue, the requested resolution, and supporting
 * documentation. The consumer must approve complaints before
 * submission. Never fabricate a violation, and never generate a
 * complaint merely because an agency has not responded to an internal
 * reminder.
 */

import { findAuthority, mayCite } from "@/lib/legal/authorities";
import { findAgency } from "./agencies";
import type { FreezeComplaint, FreezeConsumerProfile, FreezeRequest } from "./types";

let complaintCounter = 0;
/**
 * Hydration: advance the id counter past the highest persisted id
 * so a record created after a restart never reuses an id (which
 * would overwrite the hydrated record in memory and upsert over
 * its Postgres row).
 */
export function __advanceCounterForHydration(minimum: number): void {
  if (minimum > complaintCounter) complaintCounter = minimum;
}


export interface EscalationAssessmentInput {
  request: FreezeRequest;
  agencyResponse: string | null;
  daysSinceSubmission: number;
  /** The only trigger so far is an expired internal reminder. */
  onlyTriggerIsExpiredReminder: boolean;
  denialReason: string | null;
  applicableDeadlineExpired: boolean;
}

export interface EscalationAssessment {
  complaintAppropriate: boolean;
  reasons: string[];
  destinations: FreezeComplaint["destination"][];
}

/** Assess whether a complaint is appropriate. An expired internal reminder alone never qualifies. */
export function assessEscalation(input: EscalationAssessmentInput): EscalationAssessment {
  const reasons: string[] = [];
  const destinations: FreezeComplaint["destination"][] = ["CFPB", "FTC", "state-AG", "state-regulator"];
  if (input.onlyTriggerIsExpiredReminder) {
    return {
      complaintAppropriate: false,
      reasons: ["The only trigger so far is an expired internal reminder. Internal reminders are not statutory deadlines, and a complaint is never generated on that basis alone."],
      destinations: [],
    };
  }
  if (input.denialReason) {
    reasons.push(`The agency denied the freeze request: ${input.denialReason}. The denial and its stated reason must be reviewed before a complaint is drafted.`);
    return { complaintAppropriate: true, reasons, destinations };
  }
  if (input.applicableDeadlineExpired) {
    reasons.push("An applicable legal deadline has expired with no agency response. The deadline, its source, and the submission evidence must be stated in the complaint.");
    return { complaintAppropriate: true, reasons, destinations };
  }
  if (input.daysSinceSubmission >= 30 && !input.agencyResponse) {
    reasons.push("No agency response after 30 days. Escalation for legal and procedural review is appropriate; a complaint is drafted only if the review finds a basis for one.");
    return { complaintAppropriate: true, reasons, destinations };
  }
  return {
    complaintAppropriate: false,
    reasons: ["No basis for a complaint is established yet: no denial, no expired applicable deadline, and no unresolved issue beyond the normal processing window."],
    destinations: [],
  };
}

export interface DraftComplaintInput {
  consumerId: string;
  agencyId: string;
  request: FreezeRequest | null;
  destination: FreezeComplaint["destination"];
  chronologicalEvents: string[];
  submissionEvidence: string;
  agencyResponse: string | null;
  unresolvedIssue: string;
  requestedResolution: string;
  supportingDocumentation: string[];
  trigger: string;
  /** The freeze consumer profile (F-S4-15): the draft renders the
   *  consumer's name, address, and contact details in the first
   *  person, as with freeze letters. Without a profile the draft
   *  falls back to the bare consumer id — and says so. */
  profile?: FreezeConsumerProfile | null;
}

export type DraftComplaintResult =
  | { ok: true; complaint: FreezeComplaint }
  | { ok: false; reason: string };

/** Draft a complaint. Drafting is not submission: submission needs separate consumer approval. */
export function draftFreezeComplaint(input: DraftComplaintInput): DraftComplaintResult {
  const agency = findAgency(input.agencyId);
  if (!agency) {
    return { ok: false, reason: `No agency record exists for "${input.agencyId}".` };
  }
  if (input.trigger === "expired-internal-reminder") {
    return { ok: false, reason: "A complaint is never generated merely because an internal reminder expired." };
  }
  const authorityIds = (input.request?.authorityIds ?? []).filter((a) => mayCite(a));
  const citationText = authorityIds
    .map((id) => {
      const a = findAuthority(id);
      return a ? a.citation : "";
    })
    .filter(Boolean)
    .join("; ");
  complaintCounter += 1;
  // F-S4-15: real consumer details in the first person, as with
  // freeze letters — name, address, and contact details from the
  // freeze profile. Without a profile the draft falls back to the
  // bare consumer id and says so, rather than inventing details.
  const consumerDetails = input.profile
    ? [
        `Consumer: ${input.profile.legalFirstName}${input.profile.middleName ? ` ${input.profile.middleName}` : ""} ${input.profile.legalLastName}`,
        `Address: ${input.profile.currentAddress}`,
        `Email: ${input.profile.email} · Telephone: ${input.profile.telephone}`,
      ].join("\n")
    : `Consumer: ${input.consumerId} (consumer id only — no freeze profile was supplied, so no name or address is on file for this draft)`;
  const draftText = [
    `Complaint regarding a security freeze request — ${agency.legalName}`,
    ``,
    consumerDetails,
    `Agency: ${agency.legalName}`,
    `Request date: ${input.request ? input.request.createdAt.slice(0, 10) : "not recorded"}`,
    `Submission evidence: ${input.submissionEvidence}`,
    `Agency response: ${input.agencyResponse ?? "None recorded."}`,
    ``,
    `Chronology:`,
    ...input.chronologicalEvents.map((e) => `  - ${e}`),
    ``,
    `Applicable authority: ${citationText || "None verified for this agency."}`,
    ``,
    `Unresolved issue: ${input.unresolvedIssue}`,
    ``,
    `Requested resolution: ${input.requestedResolution}`,
    ``,
    `Supporting documentation: ${input.supportingDocumentation.join("; ") || "None listed."}`,
    ``,
    `This draft requires the consumer's approval before submission.`,
  ].join("\n");
  const complaint: FreezeComplaint = {
    id: `fcomp-${complaintCounter.toString(16).padStart(8, "0")}`,
    consumerId: input.consumerId,
    agencyId: input.agencyId,
    requestId: input.request?.id ?? null,
    destination: input.destination,
    draftText,
    authorityIds,
    consumerApproved: false,
    approvedAt: null,
    status: "draft",
    trigger: input.trigger,
  };
  return { ok: true, complaint };
}

/** Approve a complaint draft for submission (separate consent from preparation). */
export function approveFreezeComplaint(complaint: FreezeComplaint): FreezeComplaint {
  return { ...complaint, consumerApproved: true, approvedAt: new Date().toISOString(), status: "approved" };
}
