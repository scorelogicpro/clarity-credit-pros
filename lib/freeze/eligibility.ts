/**
 * Freeze eligibility engine — Master Prompt Part IV Module 4.
 *
 * Before generating a request, evaluate whether the agency is subject
 * to an applicable security freeze obligation. Every determination
 * includes supporting authority and source references, and is labelled
 * as not a legal opinion: AI-generated legal analysis is never
 * presented as a definitive legal opinion (Module 4).
 *
 * CRITICAL DISTINCTION (Part IV Integration Notes): the federal
 * security-freeze provision, 15 U.S.C. § 1681c-1(i), defines the
 * covered consumer reporting agency by reference to § 1681a(p), the
 * nationwide consumer reporting agencies. For a specialty agency the
 * freeze right may therefore rest on state law or on the agency's own
 * voluntary procedure rather than on § 1681c-1(i). This engine never
 * cites § 1681c-1(i) as the basis for a demand to an agency it has not
 * been verified to bind.
 *
 * A security freeze, fraud alert, identity theft block, marketing
 * suppression, and voluntary access restriction are different
 * mechanisms. This engine never represents one as another.
 */

import { mayCite } from "@/lib/legal/authorities";
import { findAgency } from "./agencies";
import { assessStateFreezeLaw } from "./state-law";
import type { EligibilityAssessment, EligibilityOutcome, SpecialtyAgency } from "./types";

let assessmentCounter = 0;
/**
 * Hydration: advance the id counter past the highest persisted id
 * so a record created after a restart never reuses an id (which
 * would overwrite the hydrated record in memory and upsert over
 * its Postgres row).
 */
export function __advanceCounterForHydration(minimum: number): void {
  if (minimum > assessmentCounter) assessmentCounter = minimum;
}


export interface EligibilityInput {
  consumerId: string;
  agencyId: string;
  /** Consumer's state of residence — state law is checked per state. */
  stateOfResidence?: string;
  /**
   * Server-recorded verification only (C9, wave 4): these flags
   * mean the procedure was verified from an official source and the
   * source is recorded — they are never accepted from a bare client
   * assertion. A flag set true without `verificationSource` is
   * ignored (the outcome stays NO VERIFIED PROCEDURE); the
   * eligibility route refuses client-supplied flags outright with
   * a 400. Server-recorded verification is currently none, so the
   * flags change no outcome today.
   */
  procedureVerifiedFromOfficialSource?: boolean;
  /** Whether the agency is recorded as a covered CRA with a verified source. */
  coveredCraVerified?: boolean;
  /** Whether a voluntary restriction procedure was verified from an official source. */
  voluntaryProcedureVerified?: boolean;
  /** The recorded official source for the verification above, when one exists. */
  verificationSource?: string;
  /** Whether identity verification is still outstanding for this consumer at this agency. */
  identityVerificationOutstanding?: boolean;
}

/**
 * Assess one agency. The outcome is deterministic from the agency
 * record and the assessment inputs — no model call, no inference
 * promoted to fact.
 */
export function assessEligibility(input: EligibilityInput): EligibilityAssessment {
  const agency = findAgency(input.agencyId);
  const assessedAt = new Date().toISOString();
  assessmentCounter += 1;
  const id = `elig-${assessmentCounter.toString(16).padStart(8, "0")}`;

  if (!agency) {
    return {
      id,
      consumerId: input.consumerId,
      agencyId: input.agencyId,
      outcome: "MANUAL REVIEW REQUIRED",
      authorityIds: [],
      explanation: `No agency record exists for "${input.agencyId}". Nothing is assessed and nothing is generated until the agency is identified from an official source.`,
      notLegalOpinion: true,
      assessedAt,
      sourceLabel: "UNVERIFIED_INFORMATION",
      confirmationState: "UNCONFIRMED",
      stateLaw: assessStateFreezeLaw(input.stateOfResidence),
    };
  }

  // Identity verification outstanding blocks a freeze request at any agency.
  if (input.identityVerificationOutstanding) {
    return outcome(input, agency, id, assessedAt, "IDENTITY VERIFICATION REQUIRED", [],
      "Identity verification is still outstanding for this consumer at this agency. A freeze request is not generated until verification is complete.");
  }

  // Nationwide bureaus: the statutory freeze right is verified.
  if (agency.kind === "bureau") {
    if (!mayCite("fcra-1681c-1")) {
      return outcome(input, agency, id, assessedAt, "ADDITIONAL LEGAL REVIEW REQUIRED", [],
        "The freeze statute is not in the verified authority library, so no statutory demand is drafted until it is verified.");
    }
    // The portal and mailing address are verified for the bureaus
    // (Phase 2, item 9) — the explanation says so when they are,
    // and keeps the UNVERIFIED warning when they are not.
    const channelsVerified = agency.freezePortal.verified || agency.freezeMailingAddress.verified;
    return outcome(input, agency, id, assessedAt, "STATUTORY FREEZE RIGHT VERIFIED", ["fcra-1681c-1"],
      channelsVerified
        ? "15 U.S.C. § 1681c-1(i) gives the consumer a security-freeze right at this nationwide consumer reporting agency. The freeze portal and mailing address used to exercise it are verified from an official source (see the agency record)."
        : "15 U.S.C. § 1681c-1(i) gives the consumer a security-freeze right at this nationwide consumer reporting agency. The freeze portal and mailing address used to exercise it are still UNVERIFIED in the agency record and must be verified from an official source before a request is sent to them.");
  }

  // Specialty agencies: no verified freeze procedure → that outcome, with nothing invented.
  // C9 (wave 4): a "verified" flag counts only with a recorded
  // official source. A bare client assertion (flag true, no source)
  // is ignored — it can never flip an outcome to VOLUNTARY
  // RESTRICTION AVAILABLE. Server-recorded verification is
  // currently none, so outcomes stay NO VERIFIED PROCEDURE.
  const verificationSource = typeof input.verificationSource === "string" ? input.verificationSource.trim() : "";
  const voluntaryVerified = input.voluntaryProcedureVerified === true && verificationSource.length > 0;
  const coveredCraVerified = input.coveredCraVerified === false && verificationSource.length > 0;
  if (agency.freezeProcedure === "none" || agency.freezeProcedure === "unverified") {
    if (voluntaryVerified) {
      return outcome(input, agency, id, assessedAt, "VOLUNTARY RESTRICTION AVAILABLE", [],
        "No statutory freeze procedure is verified for this agency, but a voluntary access-restriction procedure was verified from an official source. A voluntary restriction is not a security freeze, and it is never described as one.");
    }
    if (coveredCraVerified) {
      return outcome(input, agency, id, assessedAt, "NOT A COVERED CONSUMER REPORTING AGENCY", [],
        "This agency is recorded, with a verified source, as not a consumer reporting agency subject to the statutory freeze obligations. No statutory freeze demand is drafted.");
    }
    return outcome(input, agency, id, assessedAt, "NO VERIFIED FREEZE PROCEDURE", [],
      agency.freezeProcedure === "none"
        ? "This agency offers no security-freeze procedure — verified from an official source (see the agency record). Its contact fields are verified, but no freeze request is addressed to it, and the consumer-action path is offered instead."
        : "No freeze procedure for this agency has been confirmed from an official source. The agency record shows NO VERIFIED FREEZE PROCEDURE and its contact fields are UNVERIFIED. Nothing is invented: no request is addressed to an unverified destination, and the consumer-action path is offered instead.");
  }

  // A verified procedure on a specialty agency still needs its legal basis pinned down.
  if (agency.legalBasis.kind === "state-law" && agency.legalBasis.authorityId) {
    return outcome(input, agency, id, assessedAt, "STATUTORY FREEZE RIGHT VERIFIED", [agency.legalBasis.authorityId],
      `The freeze right for this agency rests on verified state law${agency.legalBasis.state ? ` (${agency.legalBasis.state})` : ""}.`);
  }
  if (agency.legalBasis.kind === "voluntary") {
    return outcome(input, agency, id, assessedAt, "VOLUNTARY RESTRICTION AVAILABLE", [],
      "This agency offers a voluntary access restriction. A voluntary restriction is not a security freeze, and it is never described as one.");
  }
  return outcome(input, agency, id, assessedAt, "ADDITIONAL LEGAL REVIEW REQUIRED", [],
    "A freeze procedure is recorded for this agency, but the legal basis for a demand has not been verified — the federal provision binds nationwide agencies, and state law for the consumer's state has not been checked. No statutory demand is drafted until review confirms the basis.");
}

function outcome(
  input: EligibilityInput,
  agency: SpecialtyAgency,
  id: string,
  assessedAt: string,
  outcomeValue: EligibilityOutcome,
  authorityIds: string[],
  explanation: string,
): EligibilityAssessment {
  return {
    id,
    consumerId: input.consumerId,
    agencyId: input.agencyId,
    outcome: outcomeValue,
    authorityIds: authorityIds.filter((a) => mayCite(a)),
    explanation,
    notLegalOpinion: true,
    assessedAt,
    sourceLabel: agency.verificationConfidence === "verified" ? "VERIFIED_INFORMATION" : "UNVERIFIED_INFORMATION",
    confirmationState: outcomeValue === "STATUTORY FREEZE RIGHT VERIFIED" ? "CONFIRMED" : "UNCONFIRMED",
    // C7 (wave 4): the state-law assessment rides on every
    // assessment where a state of residence was supplied.
    stateLaw: assessStateFreezeLaw(input.stateOfResidence),
  };
}

/** Outcomes that permit a freeze request to be generated at all. */
export function outcomePermitsRequest(outcome: EligibilityOutcome): boolean {
  return (
    outcome === "STATUTORY FREEZE RIGHT VERIFIED" ||
    outcome === "VOLUNTARY RESTRICTION AVAILABLE"
  );
}
