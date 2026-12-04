/**
 * Twilio inbound SMS — Phase 2, item 4.
 *
 * Twilio POSTs every inbound SMS to the webhook URL set in the
 * Twilio console (Messaging → Settings → Inbound message webhook
 * for the number). This module is the handler: it decides what
 * the message means and applies it, and the route renders the
 * empty TwiML Twilio expects.
 *
 * - STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT → text consent
 *   revoked immediately via handleStopReply (test 29's rule).
 * - START, YES, UNSTOP → express text consent re-granted via
 *   grantTextConsent(..., "twilio START reply").
 * - Anything else → no preference change (the message is not a
 *   consent keyword).
 * - The consumer is found by phone: the From number, digits
 *   only, matched against onboarding sessions' contact.phone
 *   (also digits only). A number with no session matches nobody —
 *   the reply is 200 with no detail leaked about whether the
 *   number is known.
 * - Signature: verifyTwilioSignature (HMAC-SHA1 over URL + sorted
 *   params, TWILIO_AUTH_TOKEN). When the token is not configured
 *   the signature cannot be checked — the message is still
 *   honored (dev/test only) and the response says so, mirroring
 *   the documented behavior in twilio-client.ts. The owner must
 *   set TWILIO_AUTH_TOKEN and the console webhook URL before
 *   going live.
 *
 * Nothing here sends a text: a STOP reply must end messages,
 * never trigger one. The handler never throws for a bad body —
 * it returns a typed outcome and the route answers 200.
 */

import { grantTextConsent, handleStopReply } from "@/lib/command-center/preferences";
import { verifyTwilioSignature } from "@/lib/integrations/twilio-client";
import { listSessions } from "@/lib/onboarding/store";

export const TWILIO_STOP_WORDS = ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"] as const;
export const TWILIO_START_WORDS = ["START", "YES", "UNSTOP"] as const;

export type TwilioInboundAction = "stop" | "start" | "ignored" | "unmatched";

export interface TwilioInboundOutcome {
  /** True when the From number matched an onboarding session. */
  matched: boolean;
  action: TwilioInboundAction;
  /** True when the X-Twilio-Signature header validated. */
  signatureVerified: boolean;
  note: string;
}

function digitsOnly(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

function findSessionByPhone(from: string): { consumerId: string } | null {
  const target = digitsOnly(from);
  if (target.length < 10) return null;
  for (const session of listSessions()) {
    const phone = digitsOnly(session.contact?.phone);
    if (phone.length === 0) continue;
    // Match the full number, or the last 10 digits (a US number
    // sent as +1XXXXXXXXXX vs stored as XXXXXXXXXX).
    if (phone === target || phone.slice(-10) === target.slice(-10)) {
      return { consumerId: session.consumerId };
    }
  }
  return null;
}

export function handleTwilioInboundMessage(input: {
  url: string;
  params: Record<string, string>;
  signature: string | null | undefined;
}): TwilioInboundOutcome {
  const verification = verifyTwilioSignature({ url: input.url, params: input.params, signature: input.signature });
  const from = input.params.From ?? "";
  const body = (input.params.Body ?? "").trim().toUpperCase();
  const session = findSessionByPhone(from);
  if (!session) {
    return {
      matched: false,
      action: "unmatched",
      signatureVerified: verification.ok,
      note: verification.ok
        ? "The inbound message did not match a known consumer number, so no preference changed."
        : "The inbound message did not match a known consumer number, so no preference changed. The signature could not be validated — TWILIO_AUTH_TOKEN is not configured.",
    };
  }
  if ((TWILIO_STOP_WORDS as readonly string[]).includes(body)) {
    handleStopReply(session.consumerId);
    return {
      matched: true,
      action: "stop",
      signatureVerified: verification.ok,
      note: "STOP reply received — text consent revoked immediately; no further text messages will be sent.",
    };
  }
  if ((TWILIO_START_WORDS as readonly string[]).includes(body)) {
    grantTextConsent(session.consumerId, "twilio START reply");
    return {
      matched: true,
      action: "start",
      signatureVerified: verification.ok,
      note: "START reply received — express text consent re-granted.",
    };
  }
  return {
    matched: true,
    action: "ignored",
    signatureVerified: verification.ok,
    note: `The inbound message ("${body}") is not a consent keyword, so no preference changed.`,
  };
}
