/**
 * Freeze intake form helpers — Master Prompt Part IV Module 3.
 *
 * Client-safe by design: this module imports NOTHING (only the
 * FreezeConsumerProfile type), so the Freeze Center page — a client
 * component — can use the same empty profile, the same SSN rule, and
 * the same completeness check the server uses. `lib/freeze/profile.ts`
 * re-exports these, so server code keeps importing from there.
 *
 * The profile carries the SSN last four only: exactly four digits.
 * Anything longer — a full SSN, a nine-digit run, a dashed SSN —
 * is refused before storage, never truncated into a last four and
 * never written to the vault.
 */

import type { FreezeConsumerProfile } from "./types";

/**
 * Validate an SSN last-four value. Accepts exactly four digits, or
 * null/empty (not supplied yet). Anything else — including a full
 * SSN in any form — is refused with a reason; the caller must not
 * store it, truncate it, or pass it on.
 */
export function validateSsnLastFour(value: unknown): { ok: true; value: string | null } | { ok: false, reason: string } {
  if (value === null || value === undefined || value === "") return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false, reason: "The last four of the Social Security number must be four digits." };
  const trimmed = value.trim();
  if (/^\d{4}$/.test(trimmed)) return { ok: true, value: trimmed };
  if (/[\d-]{9,}/.test(trimmed.replace(/\s/g, "")) || /\d{3}-\d{2}-\d{4}/.test(trimmed)) {
    return { ok: false, reason: "A full Social Security number is never collected here. Enter only the last four digits." };
  }
  return { ok: false, reason: "The last four of the Social Security number must be exactly four digits." };
}

export function emptyFreezeProfile(consumerId: string): FreezeConsumerProfile {
  return {
    consumerId,
    legalFirstName: "",
    legalLastName: "",
    previousNames: [],
    currentAddress: "",
    previousAddresses: [],
    dateOfBirth: "",
    email: "",
    telephone: "",
    stateOfResidence: "",
    ssnLastFour: null,
    identityTheftOccurred: false,
    ftcIdentityTheftReport: false,
    policeReport: false,
    selectedAgencyIds: [],
    reusedFields: [],
    pendingApplication: false,
    timingNoticeAcknowledged: false,
    goalCategory: null,
    prepareAuthorized: false,
    submitAuthorized: false,
    prepareAuthorizationId: null,
    submitAuthorizationId: null,
  };
}

/**
 * The fields a freeze letter needs that this profile does not yet
 * carry, in plain words, in the order the intake form asks for them.
 * Empty means the profile is complete enough for a letter to be
 * made. A full SSN is never "completed" by truncation — the SSN rule
 * above refuses it, and its reason is returned as the missing item.
 *
 * The timing-notice item uses the same rule as `freezeTimingNotice`
 * in lib/freeze/engine.ts (I.9): a pending application, or a goal in
 * the pending set, requires the consumer's acknowledgment first.
 * The authorizations are part of completeness: preparation consent
 * is what lets the letters be made at all, and it is never implied.
 */
export function missingFreezeProfileFields(profile: FreezeConsumerProfile): string[] {
  const missing: string[] = [];
  if (!profile.legalFirstName.trim()) missing.push("legal first name");
  if (!profile.legalLastName.trim()) missing.push("legal last name");
  if (!profile.currentAddress.trim()) missing.push("current address");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(profile.dateOfBirth.trim())) missing.push("date of birth (YYYY-MM-DD)");
  const ssn = validateSsnLastFour(profile.ssnLastFour);
  if (!ssn.ok) missing.push(ssn.reason);
  else if (ssn.value === null) missing.push("SSN last four (exactly 4 digits)");
  if (!profile.email.trim() || !profile.email.includes("@")) missing.push("email address");
  if (!profile.telephone.trim()) missing.push("telephone number");
  if (!/^[A-Za-z]{2}$/.test(profile.stateOfResidence.trim())) missing.push("state of residence (2 letters, e.g. IL)");
  if (!profile.prepareAuthorized) missing.push("authorization to prepare freeze correspondence");
  const pendingGoals = new Set(["home", "auto", "rental", "business"]);
  const noticeRequired =
    profile.pendingApplication || (profile.goalCategory !== null && pendingGoals.has(profile.goalCategory));
  if (noticeRequired && !profile.timingNoticeAcknowledged) {
    missing.push("acknowledgment of the freeze-timing notice");
  }
  return missing;
}
