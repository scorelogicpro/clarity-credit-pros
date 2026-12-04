/**
 * Inbound SMS webhook handling — Master Prompt VI.7 (F-S5-05).
 *
 * A STOP reply ends text messages immediately (47 U.S.C. § 227,
 * test 29). Until this module existed, the only trigger was a manual
 * `POST /api/command-center/preferences { action: "stop" }` — a real
 * STOP text from a consumer's phone revoked nothing. The webhook
 * route (`POST /api/command-center/sms-inbound`) receives Twilio's
 * inbound POST and calls `handleStopReply` for the consumer that
 * phone number belongs to.
 *
 * Consumer lookup: no phone number is stored on any consumer record
 * (the known gap from the email/SMS build), so the lookup matches
 * the sender against the phone on the consumer's onboarding session
 * contact (`SessionContact.phone`, E.164-normalized when valid).
 * The match is on the last 10 digits, so "+1 (555) 010-1234" and
 * "5550101234" resolve to the same consumer. A number with no
 * session is answered 200 with no action — Twilio retries non-2xx
 * responses, and an unknown number is not an error.
 *
 * Keywords (Twilio conventions):
 * - STOP / STOPALL / UNSUBSCRIBE / END / CANCEL / QUIT → revoke
 *   text consent immediately via `handleStopReply`.
 * - HELP / INFO → TwiML reply with how to stop texts and where to
 *   manage preferences. No consent change.
 * - START / UNSTOP → NO re-subscribe. A keyword alone is not
 *   recorded express consent: the consumer re-enables texts in the
 *   app, where the consent is recorded with its source
 *   (`grant_text_consent`). The TwiML reply says so.
 * - Anything else → no action (empty TwiML response).
 *
 * Signature: the route validates `X-Twilio-Signature` with
 * `verifyTwilioSignature` when `TWILIO_AUTH_TOKEN` is configured
 * and rejects a mismatch with 403. When the token is not
 * configured the signature cannot be checked and the route accepts
 * the request (dev/test only) — live receipt requires the token set
 * AND the webhook URL configured in the Twilio console (an external
 * ops step; see the route header).
 */

import { listSessions } from "@/lib/onboarding/store";
import { handleStopReply } from "./preferences";

/** Last 10 digits of a phone number, for matching across formats. */
export function phoneKey(value: string | null | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/** The consumer whose onboarding session contact carries this phone number, or null. */
export function findConsumerByPhone(from: string): string | null {
  const key = phoneKey(from);
  if (key.length < 10) return null;
  for (const session of listSessions()) {
    if (session.contact.phone && phoneKey(session.contact.phone) === key) {
      return session.consumerId;
    }
  }
  return null;
}

export type InboundSmsAction = "stop" | "help" | "start" | "ignored";

/** Classify an inbound message body by keyword (case-insensitive,
 *  surrounding whitespace and punctuation ignored). */
export function classifyInboundSms(body: string): InboundSmsAction {
  const word = body.trim().toUpperCase().replace(/[^A-Z]/g, "");
  if (["STOP", "STOPALL", "UNSUBSCRIBE", "END", "CANCEL", "QUIT"].includes(word)) return "stop";
  if (["HELP", "INFO"].includes(word)) return "help";
  if (["START", "UNSTOP"].includes(word)) return "start";
  return "ignored";
}

export interface InboundSmsResult {
  action: InboundSmsAction;
  /** Consumer the message was matched to, or null. */
  consumerId: string | null;
  /** True when text consent was revoked by this message. */
  stopped: boolean;
  /** TwiML reply body, when the sender should get a text back. */
  reply: string | null;
}

/** Handle one inbound SMS: classify, resolve the consumer, revoke
 *  on STOP. Pure except for the `handleStopReply` write. */
export function handleInboundSms(input: { from: string; body: string }): InboundSmsResult {
  const action = classifyInboundSms(input.body);
  const consumerId = findConsumerByPhone(input.from);
  if (action === "stop") {
    if (!consumerId) return { action, consumerId: null, stopped: false, reply: null };
    handleStopReply(consumerId);
    return { action, consumerId, stopped: true, reply: null };
  }
  if (action === "help") {
    return {
      action,
      consumerId,
      stopped: false,
      reply:
        "Clarity Credit Pros: to stop text messages, reply STOP. To manage notifications, open Consents & Settings in the app. Message and data rates may apply.",
    };
  }
  if (action === "start") {
    return {
      action,
      consumerId,
      stopped: false,
      reply:
        "Clarity Credit Pros: to get text messages again, turn texts back on in Consents & Settings in the app. Replying START alone does not turn them back on.",
    };
  }
  return { action, consumerId, stopped: false, reply: null };
}

/** Wrap a reply (or no reply) in the TwiML Twilio expects. */
export function twimlResponse(reply: string | null): string {
  if (!reply) return `<?xml version="1.0" encoding="UTF-8"?><Response></Response>`;
  const escaped = reply
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escaped}</Message></Response>`;
}
