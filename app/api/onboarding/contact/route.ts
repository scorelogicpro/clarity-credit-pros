/**
 * Onboarding contact API — 2026-11-19 redesign.
 *
 * POST { sessionId, ... } — saves contact details the consumer types
 * during onboarding onto the session (snapshot-carried; no migration):
 * - { email } → validated email address.
 * - { phone, textConsent? } → validated phone (E.164-normalized).
 *   When textConsent is true, express text consent is also recorded
 *   on the command center preferences (source "onboarding phone
 *   screen") — the same consent record the notification engine
 *   checks before any text. STOP revokes it there.
 * - { firstName, lastName, street, city, state, zip } → mailing name
 *   and address printed on dispute letters (shown live in the letter
 *   preview). All six fields are validated together.
 * - { dateOfBirth } → ISO YYYY-MM-DD date of birth, printed on
 *   dispute letters in the identification block. Must be a real
 *   calendar date in the past, no more than 120 years ago.
 * - { ssnLastFour } → exactly the last 4 digits of the SSN, stored
 *   as the 4 digits. A full SSN (9 digits, XXX-XX-XXXX, or any 5+
 *   digits) is rejected and never stored or echoed. The response
 *   carries the masked form •••-••-1234, never raw digits.
 * - { trial: "start" } → starts the 3-day free trial (startedAt now,
 *   endsAt 3 days later). { trial: "cancel" } → marks the trial
 *   cancelled. No payment is collected here — billing stays OFF
 *   (CR-01) until counsel approves and a legal_approvals record exists.
 *   Trial start is the enrollment entry point, so it is gated
 *   server-side by the paid-enrollment gate (Forced Phase 1 (f)):
 *   the PAID_ENROLLMENT_ENABLED flag AND a complete counsel
 *   approval (name, firm, date) in the DB must both hold, or the
 *   start is refused with 403. Trial cancel is never gated.
 * - { notificationsAllowed: boolean } → the consumer's answer on the
 *   notifications screen (allow / later).
 *
 * Session gate (Forced Phase 1 (d)): the session is minted
 * asynchronously on mount, and a fast Continue tap used to race
 * it. The client disables every save button until the session is
 * minted, and this handler returns 409 — never throws, never a
 * bare 500 — when the session does not exist (yet), so a retry
 * after the mint lands succeeds. A 409 here means "not minted
 * yet", not "bad request".
 *
 * Nothing is invented: every value comes from the consumer's own
 * input, and a field is only changed when the request supplies it.
 * Returns { contact } with ssnLastFour masked (•••-••-1234).
 */

import { NextResponse } from "next/server";
import {
  getSession,
  saveSession,
  validateDateOfBirth,
  validateEmail,
  validateMailingAddress,
  validatePhone,
  validateSsnLastFour,
} from "@/lib/onboarding/store";
import type { SessionContact } from "@/lib/onboarding/store";
import { maskSsnLastFour } from "@/lib/foundation/masking";
import { isPaidEnrollmentEnabled } from "@/lib/billing/enrollment-gate";
import { cancelSubscription, isStripeConfigured } from "@/lib/billing/stripe";
import { billingProvider } from "@/lib/billing/provider";
import { disconnectMembership } from "@/lib/billing/mfsn-membership";
import { grantTextConsent } from "@/lib/command-center/preferences";
import { trialEndsAt } from "@/lib/marketing/content";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { updateIdentityIntakeCompletion } from "@/lib/onboarding/completion";
import { recordCollectedField } from "@/lib/foundation/intake-fields";
import { withJsonErrors } from "@/lib/http/json-handler";
import { analyticsIdSync } from "@/lib/analytics/id-server";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

/** The contact as returned to the browser: the SSN last-4 is masked
 *  (•••-••-1234) — raw digits never leave the server. */
function publicContact(contact: SessionContact): SessionContact {
  return {
    ...contact,
    ssnLastFour: contact.ssnLastFour ? maskSsnLastFour(contact.ssnLastFour) : null,
  };
}

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.sessionId !== "string" || b.sessionId.length === 0) {
    return badRequest("sessionId is required.");
  }
  const session = getSession(b.sessionId);
  // Forced Phase 1 (d): 409, never a throw — the session may
  // still be minting (fast Continue before the mount mint lands),
  // or the tab may hold a stale id after a restart. The client
  // retries once the session exists; nothing here throws.
  if (!session) {
    return NextResponse.json(
      { error: "Session not found yet. The session may still be starting — try again in a moment." },
      { status: 409 },
    );
  }

  const contact = session.contact;
  let changed = false;

  if (b.email !== undefined) {
    if (typeof b.email !== "string") return badRequest("email must be a string.");
    const result = validateEmail(b.email);
    if (!result.ok) return badRequest(result.reason);
    contact.email = result.normalized;
    changed = true;
  }

  if (b.phone !== undefined) {
    if (typeof b.phone !== "string") return badRequest("phone must be a string.");
    const result = validatePhone(b.phone);
    if (!result.ok) return badRequest(result.reason);
    contact.phone = result.normalized;
    changed = true;
    if (b.textConsent === true && !contact.textConsent) {
      const channel = session.profile.update_preference ?? "unknown";
      grantTextConsent(session.consumerId, "onboarding phone screen", channel);
      contact.textConsent = true;
    }
  }

  const hasMailingField =
    b.firstName !== undefined ||
    b.middleName !== undefined ||
    b.lastName !== undefined ||
    b.street !== undefined ||
    b.city !== undefined ||
    b.state !== undefined ||
    b.zip !== undefined;
  if (hasMailingField) {
    const fields = {
      firstName: typeof b.firstName === "string" ? b.firstName : "",
      lastName: typeof b.lastName === "string" ? b.lastName : "",
      street: typeof b.street === "string" ? b.street : "",
      city: typeof b.city === "string" ? b.city : "",
      state: typeof b.state === "string" ? b.state : "",
      zip: typeof b.zip === "string" ? b.zip : "",
    };
    const result = validateMailingAddress(fields);
    if (!result.ok) return badRequest(result.reason);
    contact.mailingFirstName = fields.firstName.trim();
    if (b.middleName !== undefined) {
      if (typeof b.middleName !== "string") return badRequest("middleName must be a string.");
      const middle = b.middleName.trim().replace(/\s+/g, " ");
      if (middle.length > 60) return badRequest("Middle name is too long.");
      contact.mailingMiddleName = middle.length > 0 ? middle : null;
    }
    contact.mailingLastName = fields.lastName.trim();
    contact.mailingStreet = fields.street.trim();
    contact.mailingCity = fields.city.trim();
    contact.mailingState = fields.state.trim().toUpperCase();
    contact.mailingZip = fields.zip.trim();
    changed = true;
  }

  if (b.dateOfBirth !== undefined) {
    if (typeof b.dateOfBirth !== "string") return badRequest("dateOfBirth must be a string.");
    const result = validateDateOfBirth(b.dateOfBirth);
    if (!result.ok) return badRequest(result.reason);
    contact.dateOfBirth = result.normalized;
    changed = true;
  }

  if (b.ssnLastFour !== undefined) {
    if (typeof b.ssnLastFour !== "string") return badRequest("ssnLastFour must be a string.");
    const result = validateSsnLastFour(b.ssnLastFour);
    if (!result.ok) return badRequest(result.reason);
    contact.ssnLastFour = result.normalized;
    changed = true;
  }

  if (b.trial !== undefined) {
    if (b.trial === "start" && billingProvider() === "mfsn") {
      // MyFreeScoreNow billing: the plan starts only when a paid MFSN
      // membership is linked (POST /api/billing/mfsn/link) — never from
      // a bare trial start, which would grant the plan with no payment.
      return NextResponse.json(
        { error: "Your plan starts when you link your MyFreeScoreNow membership." },
        { status: 409 },
      );
    } else if (b.trial === "start") {
      // Forced Phase 1 (f): trial start IS paid enrollment (it
      // converts to $49/month), so the CR-01 counsel gate applies
      // here, server-side — flag AND complete DB approval, never
      // UI-only. CROA § 1679b(b): no fee before the services are
      // fully performed.
      const gate = await isPaidEnrollmentEnabled();
      if (!gate.allowed) {
        return NextResponse.json({ error: gate.reason }, { status: 403 });
      }
      if (!contact.trial.startedAt) {
        const started = new Date();
        contact.trial.startedAt = started.toISOString();
        contact.trial.endsAt = trialEndsAt(started);
      }
      changed = true;
    } else if (b.trial === "cancel") {
      // MyFreeScoreNow plan: cancelling here disconnects Clarity's access;
      // the membership itself is cancelled with MyFreeScoreNow.
      if (contact.billing?.provider === "mfsn") {
        disconnectMembership(session);
      }
      // Cancelling the trial cancels the Stripe subscription too, so
      // nothing is billed after day 3.
      else if (contact.billing?.subscriptionId && isStripeConfigured()) {
        await cancelSubscription(contact.billing.subscriptionId);
        contact.billing = { ...contact.billing, status: "canceled", updatedAt: new Date().toISOString() };
      }
      contact.trial.cancelled = true;
      changed = true;
    } else {
      return badRequest('trial must be "start" or "cancel".');
    }
  }

  if (b.notificationsAllowed !== undefined) {
    if (typeof b.notificationsAllowed !== "boolean") {
      return badRequest("notificationsAllowed must be a boolean.");
    }
    contact.notificationsAllowed = b.notificationsAllowed;
    changed = true;
  }

  if (b.identityTheft !== undefined) {
    if (b.identityTheft !== "yes" && b.identityTheft !== "no" && b.identityTheft !== "unsure") {
      return badRequest('identityTheft must be "yes", "no" or "unsure".');
    }
    contact.identityTheft = b.identityTheft;
    // "yes" qualifies the consumer for Identity Protection; "no"
    // clears a flag the onboarding chat may have guessed; "unsure"
    // leaves the flag off and the Identity Protection page screens
    // again with plain-language signs.
    session.flags.identity_theft = b.identityTheft === "yes";
    changed = true;
  }

  if (!changed) return badRequest("Nothing to save: supply email, phone, mailing address, date of birth, SSN last 4, identity theft answer, trial, or notificationsAllowed.");

  // Shared intake registry (test 18): record the contact fields
  // saved here, so Engines 2/3 reuse them with permission instead
  // of re-asking. The registry stores presence + source record only
  // — never the value (DOB and SSN last-4 are presence-only).
  if (b.email !== undefined) recordCollectedField(session.consumerId, "email", `onboarding-contact:${session.id}`, "onboarding");
  if (b.phone !== undefined) recordCollectedField(session.consumerId, "phone", `onboarding-contact:${session.id}`, "onboarding");
  if (hasMailingField) {
    recordCollectedField(session.consumerId, "first_name", `onboarding-contact:${session.id}`, "onboarding");
    recordCollectedField(session.consumerId, "last_name", `onboarding-contact:${session.id}`, "onboarding");
    recordCollectedField(session.consumerId, "mailing_address", `onboarding-contact:${session.id}`, "onboarding");
  }
  if (b.dateOfBirth !== undefined) recordCollectedField(session.consumerId, "date_of_birth", `onboarding-contact:${session.id}`, "onboarding");
  if (b.ssnLastFour !== undefined) recordCollectedField(session.consumerId, "ssn_last_four", `onboarding-contact:${session.id}`, "onboarding");

  // Stage A2 exit gate: an open identity intake completes when the
  // required identity fields are present and the upload-and-analysis
  // consent is recorded.
  updateIdentityIntakeCompletion(session);
  saveSession(session);
  return NextResponse.json({
    contact: publicContact(contact),
    identityIntake: { status: session.identityIntake.status },
    flags: { identity_theft: session.flags.identity_theft },
    // Pseudonymous PostHog id (same hash sign-in uses), so the
    // visitor's pre-signup browsing joins this consumer. Never the email.
    analyticsId: contact.email ? analyticsIdSync(session.consumerId) : null,
  });
});
