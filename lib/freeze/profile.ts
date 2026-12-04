/**
 * Freeze consumer profile intake — Master Prompt Part IV Module 3
 * (Tier 5, F-S4-04).
 *
 * The profile carries the SSN last four only: exactly four digits.
 * Anything longer — a full SSN, a nine-digit run, a dashed SSN —
 * is refused before storage, never truncated into a last four and
 * never written to the vault (the vault's "ssn" kind is for a full
 * SSN, which Module 3 never collects; the last four lives on the
 * profile exactly as onboarding stores it on the session contact).
 *
 * Prepare and submit authorizations are separate consent records in
 * the Tier 1 consent ledger (`security_freeze_correspondence` for
 * preparation, `external_submission` for submission). Preparation
 * consent never implies submission consent — and the standing submit
 * authorization recorded at intake is not the per-transmission
 * authorization: every external transmission still requires its own
 * matching row holding approval, date, time, destination, and the
 * exact documents (test 9; F-S4-12).
 */

import { recordConsent, type ConsentRecord } from "@/lib/foundation/consent";
import type { FreezeConsumerProfile } from "./types";

/** Client-safe intake helpers (empty profile, SSN rule, completeness
 *  check) live in profile-form.ts so the Freeze Center page — a client
 *  component — can use them; they are re-exported here so server code
 *  keeps importing from this module. */
import { emptyFreezeProfile, missingFreezeProfileFields, validateSsnLastFour } from "./profile-form";
export { emptyFreezeProfile, missingFreezeProfileFields, validateSsnLastFour };


/** The Module 3 fields a profile intake form supplies. Everything
 *  except the consumer id is optional on the way in: the route
 *  merges them over the stored profile (or a blank shell). */
export interface FreezeProfileInput {
  consumerId: string;
  legalFirstName?: string;
  legalLastName?: string;
  middleName?: string;
  previousNames?: string[];
  currentAddress?: string;
  previousAddresses?: string[];
  dateOfBirth?: string;
  email?: string;
  telephone?: string;
  stateOfResidence?: string;
  ssnLastFour?: string | null;
  identityTheftOccurred?: boolean;
  ftcIdentityTheftReport?: boolean;
  policeReport?: boolean;
  selectedAgencyIds?: string[];
  reusedFields?: string[];
  pendingApplication?: boolean;
  timingNoticeAcknowledged?: boolean;
  goalCategory?: string | null;
  prepareAuthorized?: boolean;
  submitAuthorized?: boolean;
}


/**
 * Merge intake input over an existing profile (or a blank shell),
 * validating the SSN last four. Returns the merged profile, or a
 * refusal naming the bad field. Authorization ids are never taken
 * from the caller — they are set by `recordProfileAuthorizations`
 * from the ledger records it creates.
 */
export function mergeFreezeProfile(
  existing: FreezeConsumerProfile | undefined,
  input: FreezeProfileInput,
): { ok: true; profile: FreezeConsumerProfile } | { ok: false; reason: string } {
  const base = existing ?? emptyFreezeProfile(input.consumerId);
  if (base.consumerId !== input.consumerId) {
    return { ok: false, reason: "The profile does not belong to this consumer." };
  }
  if (input.ssnLastFour !== undefined) {
    const checked = validateSsnLastFour(input.ssnLastFour);
    if (!checked.ok) return { ok: false, reason: checked.reason };
    base.ssnLastFour = checked.value;
  }
  const merged: FreezeConsumerProfile = {
    ...base,
    legalFirstName: input.legalFirstName ?? base.legalFirstName,
    legalLastName: input.legalLastName ?? base.legalLastName,
    middleName: input.middleName ?? base.middleName,
    previousNames: input.previousNames ?? base.previousNames,
    currentAddress: input.currentAddress ?? base.currentAddress,
    previousAddresses: input.previousAddresses ?? base.previousAddresses,
    dateOfBirth: input.dateOfBirth ?? base.dateOfBirth,
    email: input.email ?? base.email,
    telephone: input.telephone ?? base.telephone,
    stateOfResidence: input.stateOfResidence ?? base.stateOfResidence,
    identityTheftOccurred: input.identityTheftOccurred ?? base.identityTheftOccurred,
    ftcIdentityTheftReport: input.ftcIdentityTheftReport ?? base.ftcIdentityTheftReport,
    policeReport: input.policeReport ?? base.policeReport,
    selectedAgencyIds: input.selectedAgencyIds ?? base.selectedAgencyIds,
    reusedFields: input.reusedFields ?? base.reusedFields,
    pendingApplication: input.pendingApplication ?? base.pendingApplication,
    timingNoticeAcknowledged: input.timingNoticeAcknowledged ?? base.timingNoticeAcknowledged,
    goalCategory: input.goalCategory ?? base.goalCategory,
    prepareAuthorized: input.prepareAuthorized ?? base.prepareAuthorized,
    submitAuthorized: input.submitAuthorized ?? base.submitAuthorized,
  };
  return { ok: true, profile: merged };
}

/**
 * Record the profile's prepare / submit authorizations as consent
 * records in the shared ledger, and stamp the record ids onto the
 * profile. Idempotent through `recordConsent`: re-saving an already
 * authorized profile returns the same records, never duplicates.
 * A withdrawn authorization (prepare/submit false) records nothing
 * and clears the stored id — the ledger record itself stays
 * auditable; revocation is a separate `revokeConsent` call.
 */
export function recordProfileAuthorizations(profile: FreezeConsumerProfile): {
  profile: FreezeConsumerProfile;
  prepare: ConsentRecord | null;
  submit: ConsentRecord | null;
} {
  let prepare: ConsentRecord | null = null;
  let submit: ConsentRecord | null = null;
  let next = profile;
  if (profile.prepareAuthorized) {
    prepare = recordConsent({ consumerId: profile.consumerId, scope: "security_freeze_correspondence" });
    next = { ...next, prepareAuthorizationId: prepare.id };
  } else {
    next = { ...next, prepareAuthorizationId: null };
  }
  if (profile.submitAuthorized) {
    submit = recordConsent({ consumerId: profile.consumerId, scope: "external_submission" });
    next = { ...next, submitAuthorizationId: submit.id };
  } else {
    next = { ...next, submitAuthorizationId: null };
  }
  return { profile: next, prepare, submit };
}
