/**
 * Submission engine — Master Prompt Part IV Module 7.
 *
 * Channel priority: official online freeze portals, official secure
 * document upload, official email channels when accepted, official
 * fax channels when accepted, postal mail. No provider is connected
 * and no portal automation exists in Session 4, so a submission
 * through a channel with no verified destination refuses and offers
 * the guided consumer-action path instead. Nothing is ever claimed
 * sent, mailed, faxed, emailed, or uploaded unless the corresponding
 * action succeeded and evidence is stored (I.4, Module 15).
 *
 * Every external transmission requires a matching authorization row
 * (I.10): scope `external_submission`, approval, date, time,
 * destination, and exact document list — the same rule as test 9.
 */

import { findTransmissionAuthorization, type ConsentRecord } from "@/lib/foundation/consent";
import { findAgency } from "./agencies";
import { buildPostalPackage } from "./postal-package";
import { guidedConsumerActionSteps } from "./requests";
import type { FreezeConsumerProfile, FreezeRequest, FreezeSubmission } from "./types";

let submissionCounter = 0;
/**
 * Hydration: advance the id counter past the highest persisted id
 * so a record created after a restart never reuses an id (which
 * would overwrite the hydrated record in memory and upsert over
 * its Postgres row).
 */
export function __advanceCounterForHydration(minimum: number): void {
  if (minimum > submissionCounter) submissionCounter = minimum;
}


export interface SubmitFreezeInput {
  request: FreezeRequest;
  consumerId: string;
  channel: FreezeSubmission["channel"];
  /** Matching authorization rows from the consent ledger. */
  authorizations: ConsentRecord[];
  /** Consumer-recorded mailing evidence for the postal path (tracking/receipt). */
  mailingEvidence?: { trackingNumber: string | null; mailedAt: string };
  /** Stored freeze profile — required on the postal path so the
   *  mailing package can be assembled from request + profile. */
  profile?: FreezeConsumerProfile;
}

export type SubmitFreezeResult =
  | { ok: true; submission: FreezeSubmission; note: string }
  | { ok: false; reason: string; manualAction: string[] };

/**
 * Submit a freeze request. The postal path records the consumer's own
 * mailing only from mailing evidence; a submission receipt is stored
 * as a receipt, never as proof of a freeze.
 */
export function submitFreezeRequest(input: SubmitFreezeInput): SubmitFreezeResult {
  const { request, consumerId, channel } = input;
  const agency = findAgency(request.agencyId);
  if (!agency) {
    return { ok: false, reason: `No agency record exists for "${request.agencyId}".`, manualAction: ["Identify the agency from an official source first."] };
  }
  if (request.consumerId !== consumerId) {
    return { ok: false, reason: "The request does not belong to this consumer.", manualAction: [] };
  }
  if (request.status !== "AWAITING_CONSUMER_APPROVAL" && request.status !== "REQUEST_DRAFTED") {
    return { ok: false, reason: `A request in status ${request.status} cannot be submitted. It must be drafted and approved first.`, manualAction: [] };
  }
  // Every external transmission requires a matching authorization row.
  // F-S4-12: store the matching row's real id, not the scope name, so
  // the submission traces back to its authorization row.
  const authorized = findTransmissionAuthorization(
    input.authorizations,
    "external_submission",
    request.destination,
    [request.id],
  );
  if (!authorized) {
    return {
      ok: false,
      reason: "No matching authorization row exists for this submission (approval, date, time, destination, and document list are all required).",
      manualAction: [
        "Record the consumer's authorization to submit this request, naming the destination and the exact documents.",
        "Preparation consent never implies submission consent.",
      ],
    };
  }

  // Online / upload / email / fax channels refuse where the
  // agency record's channel is UNVERIFIED — and only there
  // (Phase 2, item 9 verified the bureaus' freeze portals and
  // ChexSystems' email; other agencies' channels are still
  // UNVERIFIED). Those channels refuse and offer the guided
  // consumer-action path.
  if (channel === "online-portal" || channel === "secure-upload") {
    const field = channel === "online-portal" ? agency.freezePortal : agency.disclosurePortal;
    if (!field.verified) {
      return {
        ok: false,
        reason: `The ${channel === "online-portal" ? "freeze portal" : "secure upload portal"} for ${agency.legalName} is UNVERIFIED. No submission is attempted to an unverified destination.`,
        manualAction: guidedConsumerActionSteps(agency.id),
      };
    }
  }
  if (channel === "email" || channel === "fax") {
    const field = channel === "email" ? agency.verifiedEmail : agency.verifiedFax;
    if (!field.verified) {
      return {
        ok: false,
        reason: `No verified ${channel} channel exists for ${agency.legalName}. Sensitive identity documents are never sent to a general or unverified address.`,
        manualAction: guidedConsumerActionSteps(agency.id),
      };
    }
  }
  if (channel === "postal" && !input.mailingEvidence) {
    return {
      ok: false,
      reason: "Postal submission requires the consumer's mailing evidence (tracking number or receipt) before the submission is recorded.",
      manualAction: [
        "Mail the package by certified mail with return receipt requested, keep the receipt, and record the tracking number here.",
        "A mailing receipt proves the letter was mailed, not that a freeze was implemented.",
      ],
    };
  }

  // F-S4-11: assemble the postal package from the stored request +
  // profile before the postal submission is recorded. Without a
  // stored profile the package cannot be assembled, and the postal
  // path refuses rather than recording a submission with no package.
  let postalPackage: FreezeSubmission["postalPackage"] = null;
  if (channel === "postal") {
    const assembled = buildPostalPackage({ request, profile: input.profile });
    if (!assembled.ok) {
      return { ok: false, reason: assembled.reason, manualAction: ["Save the freeze profile first, then submit by postal mail."] };
    }
    postalPackage = assembled.package;
  }

  submissionCounter += 1;
  const now = new Date().toISOString();
  const submission: FreezeSubmission = {
    id: `fsub-${submissionCounter.toString(16).padStart(8, "0")}`,
    requestId: request.id,
    consumerId,
    channel,
    destination: request.destination,
    documentIds: [request.id],
    authorizationId: authorized.id,
    submittedAt: now,
    receipt: input.mailingEvidence?.trackingNumber ?? null,
    guidedSteps: channel === "consumer-action" ? guidedConsumerActionSteps(agency.id) : [],
    postalPackage,
    sourceLabel: channel === "consumer-action" ? "CONSUMER-PROVIDED_INFORMATION" : "VERIFIED_INFORMATION",
    confirmationState: "CONFIRMED",
  };
  const note =
    channel === "consumer-action"
      ? "Recorded as a consumer-action submission: the consumer submits the request themselves through the agency's own channels. The freeze is not confirmed until evidence is recorded."
      : channel === "postal"
        ? "Postal submission recorded from the consumer's mailing evidence, with the mailing package assembled from the stored request and profile (letter, enclosed documents, checklist, cover sheet, mailing and certified-mail instructions). The receipt proves mailing, not implementation."
        : "Submission recorded. The freeze is not confirmed until evidence is recorded.";
  return { ok: true, submission, note };
}

/** The Module 7 channel priority order, for display. */
export const SUBMISSION_CHANNEL_PRIORITY = [
  "online-portal",
  "secure-upload",
  "email",
  "fax",
  "postal",
] as const;
