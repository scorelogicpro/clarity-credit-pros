/**
 * Identity Protection Mode auto-open from onboarding — Master Prompt
 * I.9, test 16 (Tier 4, S1-18).
 *
 * Before this tier the mode half of test 16 existed only as a
 * library: `openModeForFlag` was called only by
 * POST /api/freeze/mode, so flagging `identity_theft` during
 * onboarding never itself opened the mode. This module is the
 * onboarding flag path: when `identity_theft` first fires on a
 * session, the mode opens automatically.
 *
 * What is NOT built here: nothing about the mode open itself —
 * the checklist half (Tier 5, F-S4-14) is built: `openModeForFlag`
 * appends the §7 identity-theft questions to the real confirmation
 * checklist as cards when the mode opens. The mode itself carries
 * the questions (`confirmationQuestions`) and the § 1681c-2 elements
 * (all false at open: no block request is drafted until the elements
 * are in hand — `blockRequestEligible` is false).
 */

import type { CapturedProfile } from "./profile";
import type { OnboardingFlags } from "./flags";
import type { OnboardingSession } from "./store";
import { openModeForFlag } from "@/lib/freeze/engine";
import { getIdentityProtectionMode } from "@/lib/freeze/store";
import type { FreezeConsumerProfile, IdentityProtectionMode } from "@/lib/freeze/types";

/**
 * Open Identity Protection Mode when `identity_theft` first fires.
 * Returns the mode when this call opened it, null otherwise (no
 * flag, flag already fired on an earlier step, or a mode already
 * open for this consumer). The freeze profile is built from the
 * session contact where known and left blank where not — the
 * § 1681c-2 elements start false, so no block request can be
 * drafted from this open.
 */
export function maybeOpenIdentityProtectionMode(
  session: OnboardingSession,
  profile: CapturedProfile,
  flags: OnboardingFlags,
  previousFlags: OnboardingFlags | null,
): IdentityProtectionMode | null {
  if (!flags.identity_theft) return null;
  if (previousFlags?.identity_theft) return null;
  if (getIdentityProtectionMode(session.consumerId)) return null;
  const contact = session.contact;
  const address = [contact.mailingStreet, [contact.mailingCity, contact.mailingState].filter(Boolean).join(" "), contact.mailingZip]
    .filter(Boolean)
    .join(", ");
  const freezeProfile: FreezeConsumerProfile = {
    consumerId: session.consumerId,
    legalFirstName: contact.mailingFirstName ?? "",
    legalLastName: contact.mailingLastName ?? "",
    ...(contact.mailingMiddleName ? { middleName: contact.mailingMiddleName } : {}),
    previousNames: [],
    currentAddress: address,
    previousAddresses: [],
    dateOfBirth: contact.dateOfBirth ?? "",
    email: contact.email ?? "",
    telephone: contact.phone ?? "",
    stateOfResidence: contact.mailingState ?? "",
    /** Last four from the onboarding contact where the consumer
     *  entered it; null (never invented) otherwise. */
    ssnLastFour: contact.ssnLastFour ?? null,
    identityTheftOccurred: true,
    ftcIdentityTheftReport: false,
    policeReport: false,
    selectedAgencyIds: [],
    reusedFields: [],
    pendingApplication: ["home", "auto", "rental", "business_funding"].includes(profile.goal_category),
    timingNoticeAcknowledged: false,
    goalCategory: profile.goal_category,
    prepareAuthorized: false,
    submitAuthorized: false,
    prepareAuthorizationId: null,
    submitAuthorizationId: null,
  };
  return openModeForFlag({ consumerId: session.consumerId, identityTheft: true, profile: freezeProfile });
}
