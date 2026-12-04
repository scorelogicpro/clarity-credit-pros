/**
 * Notification service — Master Prompt Part VI.7, I.12, test 29, test 30.
 *
 * Event-driven, through the channel chosen at onboarding. Each message:
 * what happened, what it means, what happens next, in three short
 * sentences, with one link.
 *
 * Rules enforced here, in code:
 * - One message per event (dedupe by event key).
 * - No SSN, account number, date of birth, or document content in any
 *   notification. Creditor and agency names appear only inside the
 *   authenticated app (the body), never on a lock-screen preview.
 * - No outcome promise and no statement that a company broke the law.
 *   Deadline messages state the computed date from the recorded
 *   receipt date and never state that a bureau or agency is
 *   noncompliant (test 30).
 * - A status is announced only when its evidence is stored:
 *   "delivered" from carrier confirmation, "corrected" from an
 *   updated report or written result, "freeze confirmed" from
 *   Module 9 evidence.
 * - Text messages require recorded express consent and honor STOP
 *   immediately (47 U.S.C. § 227). Email carries an unsubscribe for
 *   non-essential messages. Quiet hours respected in the consumer's
 *   time zone. A digest option replaces individual messages.
 * - Every notification is logged with its trigger record.
 *
 * Delivery honesty: a notification is NEVER recorded as "sent"
 * without provider evidence — "sent_email" only on the SMTP
 * server's 250 acceptance, "sent_text" only on Twilio's HTTP 201
 * with a Message SID. Until a provider is connected the attempt is
 * recorded as "not_sent_provider_not_configured"; when a provider
 * is connected but the consumer has no address on file the attempt
 * is blocked ("blocked_no_email_on_file" / "blocked_no_phone_on_file")
 * — no address is ever guessed or invented. In-app delivery is
 * evidenced by the stored record itself, listed in the portal.
 * Nothing here simulates a send.
 */

import { unsubscribePath, unsubscribeHeaderUrl } from "@/lib/email/unsubscribe";
import { absoluteUrl } from "@/lib/email/template";
import { renderEmailBody, type EmailBlock } from "@/lib/email/template";
import { createHash } from "crypto";
import { getAudit, listAudits } from "@/lib/audit/store";
import { computeResponseDeadline } from "@/lib/documents/tracking";
import {
  getConfirmationSet,
  getDocument,
  getResponseAudit,
  listTrackingLogs,
} from "@/lib/documents/store";
import { findAgency } from "@/lib/freeze/agencies";
import {
  getFreezeConfirmationByRequest,
  getFreezeProfile,
  getFreezeRequest,
} from "@/lib/freeze/store";
import { manualActionSteps } from "@/lib/freeze/engine";
import { getSession, listSessions, type OnboardingSession } from "@/lib/onboarding/store";
import { bureausRead, uploadProgress } from "@/lib/onboarding/upload";
import {
  accountsByBureau,
  BUREAUS,
  buildReportDates,
  scanFirstLook,
  type Bureau,
  type ExtractionRow,
} from "@/lib/onboarding/first-look";
import type { FirstLookPayload } from "@/lib/onboarding/model";
import { isSmtpConfigured, sendEmail } from "@/lib/integrations/smtp-client";
import { isTwilioConfigured, sendText } from "@/lib/integrations/twilio-client";
import { isQuietHours } from "./preferences";
import {
  findNotificationByEventKey,
  getPreferences,
  listNotifications,
  logCommandCenterActivity,
  saveNotification,
} from "./store";
import type {
  DeliveryAttempt,
  DeliveryChannel,
  DeliveryStatus,
  NotificationEventKind,
  NotificationPreferences,
  NotificationRecord,
} from "./types";

/**
 * Stored text (a response audit's next step, a case-team task reason,
 * a freeze manual-action step) is reduced to one sentence so the
 * three-sentence message shape holds. The stored record is unchanged;
 * only the notification wording is shortened.
 */
function oneSentence(text: string, fallback: string): string {
  const first = text.split(/(?<=[.!?])\s+/)[0]?.trim() ?? "";
  const sentence = first || fallback;
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

/** Escape text interpolated into the email HTML body. */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export interface NotificationContent {
  body: string;
  preview: string;
  link: string;
}

/** Outcome promises, law-breaking claims, and noncompliance language. */
const BANNED_PHRASES = [
  "guarantee",
  "will be deleted",
  "will be removed",
  "score will",
  "you will be approved",
  "broke the law",
  "violated the law",
  "violated federal law",
  "illegal",
  "noncompliant",
  "non-compliant",
  "missed the deadline",
  "failed to respond in time",
];

const SSN_PATTERN = /\b\d{3}-\d{2}-\d{4}\b|\b\d{3} \d{2} \d{4}\b/;
/** A bare 9-digit SSN (no dashes or spaces) — F-S5-04. A 9-digit
 *  run inside a longer digit run does not match: \b only fires at a
 *  word boundary, so a 20-digit tracking number or a 16-digit card
 *  number never trips this. */
const BARE_SSN_PATTERN = /\b\d{9}\b/;
/** Date-of-birth patterns — F-S5-04. MM/DD/YYYY, MM-DD-YYYY, and
 *  the long form ("January 2, 1990"). ISO dates (YYYY-MM-DD) are
 *  deliberately NOT matched: deadline and receipt dates in
 *  notifications are ISO, and flagging them would block every
 *  deadline reminder. A DOB printed in ISO form is still caught by
 *  the `forbiddenValues` check when the consumer's DOB is supplied
 *  (see `forbiddenIdentifierValues`). */
const DOB_PATTERN =
  /\b(0?[1-9]|1[0-2])[/-](0?[1-9]|[12]\d|3[01])[/-](\d{4}|\d{2})\b|\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}\b/;

/** VI.7 "response window closing" has no window in the spec, so the
 *  event needs a definition to be event-driven (F-S5-13): "closing"
 *  means the computed response deadline is 0–7 days away. Recorded
 *  here as the definition, not as an unstated gate. */
export const RESPONSE_WINDOW_CLOSING_DAYS = 7;

/**
 * Essential vs non-essential events (VI.7, F-S5-06). Email carries
 * an unsubscribe for NON-ESSENTIAL messages only: deadline and
 * response-window reminders and the mailing/delivery notices that
 * start the response clock stay essential and are never blocked by
 * an unsubscribe. Everything else is non-essential.
 */
export const ESSENTIAL_NOTIFICATION_EVENTS: ReadonlySet<NotificationEventKind> = new Set([
  "mailed",
  "delivered",
  "response_window_closing",
  "response_window_passed",
]);

export function isEssentialEvent(event: NotificationEventKind): boolean {
  return ESSENTIAL_NOTIFICATION_EVENTS.has(event);
}

/**
 * Unsubscribe line for non-essential email bodies (VI.7, F-S5-06).
 * Points at Consents & Settings, where the existing preferences
 * action (`POST /api/command-center/preferences { action:
 * "unsubscribe_email" }`) runs. Essential events never carry it —
 * they are not unsubscribable.
 */
/** Branded HTML body for one notification email (layout added by sendEmail). */
export function notificationEmailHtml(input: { preview: string; body: string; link: string; consumerId: string; essential: boolean }): string {
  const blocks: EmailBlock[] = [
    { type: "paragraph", text: input.body },
    { type: "button", label: input.essential ? "Review it now" : "Open in Clarity Credit Pros", href: input.link },
  ];
  if (input.essential) {
    blocks.splice(1, 0, { type: "callout", tone: "warning", title: "Time-sensitive", text: "This is time-sensitive. Open your case to see the full details and next step." });
  } else {
    blocks.push({ type: "html", html: unsubscribeHtml(input.consumerId) });
  }
  return renderEmailBody({
    preheader: input.preview,
    eyebrow: input.essential ? "Action needed" : "Case update",
    heading: input.preview,
    blocks,
  });
}

function unsubscribeHtml(consumerId: string): string {
  return `<p style="margin:8px 0 0 0;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:13px;line-height:20px;color:#5c5e69;"><a style="color:#5c5e69;text-decoration:underline;" href="${escapeHtml(unsubscribePath(consumerId))}">Unsubscribe from non-essential emails</a></p>`;
}

export function unsubscribeLine(consumerId: string): string {
  return `To stop non-essential emails, unsubscribe here: ${absoluteUrl(unsubscribePath(consumerId))}`;
}

export function validateNotificationContent(input: {
  body: string;
  preview: string;
  /** Identifier values that must never appear (SSN, account number, DOB). */
  forbiddenValues?: string[];
  /** Creditor / agency names: barred from the lock-screen preview only. */
  privateNames?: string[];
}): { ok: boolean; failures: string[] } {
  const failures: string[] = [];
  const { body, preview } = input;
  if (SSN_PATTERN.test(body) || SSN_PATTERN.test(preview)) {
    failures.push("Message contains a Social Security number pattern.");
  }
  if (BARE_SSN_PATTERN.test(body) || BARE_SSN_PATTERN.test(preview)) {
    failures.push("Message contains a bare 9-digit Social Security number pattern.");
  }
  if (DOB_PATTERN.test(body) || DOB_PATTERN.test(preview)) {
    failures.push("Message contains a date-of-birth pattern.");
  }
  for (const value of input.forbiddenValues ?? []) {
    if (value && value.length >= 4 && (body.includes(value) || preview.includes(value))) {
      failures.push(`Message contains a forbidden identifier value (${value.slice(0, 2)}…${value.slice(-2)}).`);
    }
  }
  for (const name of input.privateNames ?? []) {
    if (name && preview.includes(name)) {
      failures.push(`Lock-screen preview names "${name}"; creditor and agency names appear only inside the authenticated app.`);
    }
  }
  const lower = `${body} ${preview}`.toLowerCase();
  for (const phrase of BANNED_PHRASES) {
    if (lower.includes(phrase)) {
      failures.push(`Message contains a banned phrase: "${phrase}".`);
    }
  }
  const sentences = body.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
  if (sentences.length !== 3) {
    failures.push(`Body must be exactly three sentences (found ${sentences.length}).`);
  }
  if (!preview || preview.split(/\s+/).length > 20) {
    failures.push("Preview must be one short sentence (20 words or fewer).");
  }
  return { ok: failures.length === 0, failures };
}

/** Per-event message builders. Each returns exactly three sentences. */
export interface EventContext {
  accounts?: number;
  negatives?: number;
  toInvestigate?: number;
  /** Per-bureau account breakdown, preformatted at the fire site
   *  from the stored rows (defect 2, 2026-11-21) — e.g.
   *  "TU 8 · EX 7 · EQ 8". */
  breakdown?: string;
  /** Bureaus the read actually covered, preformatted at the fire
   *  site from the stored payload (defect 2, 2026-11-21) — e.g.
   *  "Equifax" or "Equifax, Experian and TransUnion". Names the
   *  report the empty-read alert is about. */
  bureausRead?: string;
  /** Inquiries the read found (0 when the read found none). */
  inquiriesFound?: number;
  uploaded?: number;
  total?: number;
  beingDisputed?: number;
  needsAnswer?: number;
  looksAccurate?: number;
  waitingCount?: number;
  recipientName?: string;
  bureau?: string;
  itemCount?: number;
  trackingNumber?: string;
  mailDate?: string;
  deliveryDate?: string;
  responseDate?: string;
  deadline?: string;
  addressedCount?: number;
  unansweredCount?: number;
  nextStep?: string;
  whatChanged?: string;
  agencyName?: string;
  effectiveDate?: string;
  stepRequired?: string;
  detail?: string;
}

export function buildEventContent(
  event: NotificationEventKind,
  ctx: EventContext,
): NotificationContent {
  switch (event) {
    case "first_look_ready": {
      // Counts from the stored rows at send time (defect 2,
      // 2026-11-21): the per-bureau breakdown names what each
      // bureau's read actually found, so the message can never say
      // "0 accounts" for a read that found accounts. "Things to
      // investigate" is the consumer wording for flagged items —
      // never "violations": a first-look item is an investigative
      // lead, not a confirmed legal conclusion (VI.1).
      const accounts = ctx.accounts ?? 0;
      const toInvestigate = ctx.toInvestigate ?? 0;
      const inquiries = ctx.inquiriesFound ?? 0;
      const breakdownPart = ctx.breakdown ? ` (${ctx.breakdown})` : "";
      const inquiryPart = inquiries > 0 ? ` and ${inquiries} ${inquiries === 1 ? "inquiry" : "inquiries"}` : "";
      return {
        body: `Your first look is ready. We counted ${accounts} ${accounts === 1 ? "account" : "accounts"}${breakdownPart}${inquiryPart}, with ${toInvestigate} ${toInvestigate === 1 ? "thing" : "things"} to investigate. Open your Command Center to see what we found.`,
        preview: "Your first look is ready.",
        link: "/command-center",
      };
    }
    case "report_read_empty": {
      // Names the bureau(s) the read actually covered, when known
      // (defect 2, 2026-11-21): the alert is about a specific
      // report, not reports in general. Without it the lead falls
      // back to the bureau-agnostic wording.
      const readLead = ctx.bureausRead ? `Your ${ctx.bureausRead} report was read` : "Your report was read";
      return {
        body: `${readLead}, but no accounts were found in it. The file may not have included your report pages, or the pages may not have been readable. Open the guided upload to try again with the full report file.`,
        preview: "No accounts were found — try the upload again.",
        link: "/onboarding",
      };
    }
    case "reports_still_missing":
      return {
        body: `You have uploaded ${ctx.uploaded ?? 0} of ${ctx.total ?? 3} reports. The other reports let us compare all three bureaus. Open the guided upload to get the rest in about 10 minutes.`,
        preview: "One more report to go — see how to get it.",
        link: "/onboarding",
      };
    case "audit_complete":
      return {
        body: `Your audit is complete. ${ctx.beingDisputed ?? 0} accounts are being disputed, ${ctx.needsAnswer ?? 0} need your answer, and ${ctx.looksAccurate ?? 0} look accurate. Open your Command Center to review each account.`,
        preview: "Your audit is complete.",
        link: "/command-center",
      };
    case "confirmation_cards_waiting":
      return {
        body: `${ctx.waitingCount ?? 0} quick questions are waiting before we prepare your letters. Each one takes a few seconds to answer. Open your confirmation cards to finish them.`,
        preview: "A few quick questions are waiting for you.",
        link: "/documents",
      };
    case "package_ready_to_sign":
      return {
        body: `Your dispute to ${ctx.recipientName ?? "the bureau"} is ready to sign. It covers ${ctx.itemCount ?? 0} item${(ctx.itemCount ?? 0) === 1 ? "" : "s"}. Open the package to review it, sign, and send it by certified mail.`,
        preview: "Your dispute package is ready to sign.",
        link: "/documents",
      };
    case "mailed":
      return {
        body: `Your dispute to ${ctx.recipientName ?? "the bureau"} was mailed on ${ctx.mailDate ?? "the recorded mail date"}. The tracking number is ${ctx.trackingNumber ?? "on your tracking log"}. We will tell you the day it is delivered, and the response clock starts then.`,
        preview: "Your dispute was mailed — tracking is in your Command Center.",
        link: "/command-center",
      };
    case "delivered":
      return {
        body: `Your dispute to ${ctx.recipientName ?? "the bureau"} was delivered on ${ctx.deliveryDate ?? "the recorded delivery date"}. The response date we computed from delivery is ${ctx.responseDate ?? "on your tracking log"}. Watch your mail and upload anything you receive.`,
        preview: "Your dispute was delivered.",
        link: "/command-center",
      };
    case "response_window_closing":
      return {
        body: `${ctx.bureau ?? "The bureau"}'s response window ends around ${ctx.deadline ?? "the computed date"}. Watch your mail and upload anything you receive. If nothing arrives by then, your next step needs your approval first.`,
        preview: "A response window is closing soon.",
        link: "/command-center",
      };
    case "response_received":
      return {
        body: `${ctx.bureau ?? "The bureau"} responded to your dispute. ${ctx.addressedCount ?? 0} issue${(ctx.addressedCount ?? 0) === 1 ? " was" : "s were"} addressed and ${ctx.unansweredCount ?? 0} still open. ${ctx.nextStep ?? "Open your tracking log to see the next step."}`,
        preview: "A response to your dispute arrived.",
        link: "/command-center",
      };
    case "item_corrected_or_deleted":
      return {
        body: `${ctx.bureau ?? "The bureau"} changed the item you disputed. ${ctx.whatChanged ?? "The item is now shown as corrected or deleted, confirmed from the bureau's written response."} Open your tracking log to see the result and your next step.`,
        preview: "One of your disputed items changed.",
        link: "/command-center",
      };
    case "response_window_passed":
      return {
        body: `The response window for your dispute to ${ctx.bureau ?? "the bureau"} ended on ${ctx.deadline ?? "the computed date"} with no response recorded. The next step is a follow-up dispute. That step needs your approval before we send anything.`,
        preview: "A response window ended with no response recorded.",
        link: "/command-center",
      };
    case "freeze_submitted":
      return {
        body: `Your freeze request to ${ctx.agencyName ?? "the agency"} was submitted. It is submitted, not yet confirmed. We will tell you when the agency confirms it.`,
        preview: "Your freeze request was submitted.",
        link: "/freeze",
      };
    case "freeze_confirmed":
      return {
        body: `Your freeze at ${ctx.agencyName ?? "the agency"} is confirmed, effective ${ctx.effectiveDate ?? "the recorded effective date"}. You can lift it temporarily or remove it from the Freeze Center. Keep your confirmation details somewhere safe.`,
        preview: "A freeze was confirmed.",
        link: "/freeze",
      };
    case "freeze_needs_you":
      return {
        body: `Your freeze at ${ctx.agencyName ?? "the agency"} needs you. ${ctx.stepRequired ?? "A step is required from you."} Open the Freeze Center to complete it.`,
        preview: "A freeze step needs your attention.",
        link: "/freeze",
      };
    case "case_team_message":
      return {
        body: `You have a message from your case team. ${ctx.detail ?? "It needs your attention."} Open your Command Center to read it.`,
        preview: "You have a message from your case team.",
        link: "/command-center",
      };
  }
}

/**
 * Deadline reminder (test 30): states the date computed from the
 * recorded receipt date and never states that a bureau or agency is
 * noncompliant.
 */
export function buildDeadlineReminder(input: {
  bureau: string;
  receiptDate: string;
  afterFreeAnnualReport?: boolean;
  additionalInfoSupplied?: boolean;
}): { body: string; preview: string; link: string; deadline: string; basis: string } {
  const { deadline, basis, days } = computeResponseDeadline({
    receiptDate: input.receiptDate,
    afterFreeAnnualReport: input.afterFreeAnnualReport,
    additionalInfoSupplied: input.additionalInfoSupplied,
  });
  return {
    body: `${input.bureau}'s response window ends around ${deadline}. That is ${days} days from the recorded receipt date of ${input.receiptDate}. Watch your mail and upload anything you receive.`,
    preview: `A response window ends around ${deadline}.`,
    link: "/command-center",
    deadline,
    basis,
  };
}

function newNotificationId(): string {
  return `notif_${createHash("sha256").update(`${Date.now()}:${Math.random()}`).digest("hex").slice(0, 16)}`;
}

export interface FireResult {
  ok: boolean;
  notification?: NotificationRecord;
  /** True when a notification for this event was already fired. */
  deduplicated?: boolean;
  reason?: string;
}

/**
 * The consumer's known identifier values (F-S5-04): DOB and account
 * last-fours on file, supplied as `forbiddenValues` on the real
 * event path so the validator can catch a builder interpolating one.
 * Only last fours — never a full SSN, which is never stored outside
 * the vault. The DOB is supplied in its stored ISO form and in the
 * printed forms a message could render it in (MM/DD/YYYY, long
 * form); the ISO form alone would miss a re-formatted DOB, and the
 * DOB *pattern* check deliberately does not match ISO dates (it
 * would false-positive on deadline dates).
 */
export function forbiddenIdentifierValues(consumerId: string): string[] {
  const values = new Set<string>();
  const addDob = (iso: string | null | undefined): void => {
    if (!iso) return;
    values.add(iso);
    for (const variant of dobVariants(iso)) values.add(variant);
  };
  for (const session of listSessions()) {
    if (session.consumerId !== consumerId) continue;
    addDob(session.contact.dateOfBirth);
    if (session.contact.ssnLastFour) values.add(session.contact.ssnLastFour);
  }
  const profile = getFreezeProfile(consumerId);
  addDob(profile?.dateOfBirth);
  if (profile?.ssnLastFour) values.add(profile.ssnLastFour);
  const runs = listAudits().filter((a) => a.consumerId === consumerId);
  const latest = runs[runs.length - 1];
  for (const account of latest?.accounts ?? []) {
    if (account.accountLastFour) values.add(account.accountLastFour);
  }
  return [...values];
}

function dobVariants(iso: string): string[] {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return [];
  const [, year, month, day] = match;
  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const monthName = monthNames[Number(month) - 1];
  return [`${Number(month)}/${Number(day)}/${year}`, `${month}/${day}/${year}`, `${monthName} ${Number(day)}, ${year}`];
}

/**
 * Fire one notification for a real event. The caller supplies the
 * event context built from stored records; this function validates
 * the content, dedupes by event key, and records one delivery
 * attempt per channel. It never claims a text/email was sent: with
 * no provider connected the attempt is recorded as
 * "not_sent_provider_not_configured"; with a provider connected the
 * attempt records the real outcome — "sent_email" only on SMTP 250
 * acceptance, "sent_text" only on Twilio HTTP 201 with a Message
 * SID, anything else a typed failure.
 *
 * Recipient addresses: delivery addresses come ONLY from the
 * consumer's stored onboarding session contact. `fireEventNotification`
 * resolves them with `resolveConsumerContact` and passes them in
 * here; these parameters are internal plumbing, never a
 * caller-supplied override — no outside caller may direct a send
 * to an address of its choosing (P2-8, mirroring the flush
 * lockdown in Wave 2b). When the stored contact has no address the
 * attempt is blocked (`blocked_no_email_on_file` /
 * `blocked_no_phone_on_file`) — never sent to a guessed or
 * invented address.
 */
export async function fireNotification(input: {
  consumerId: string;
  event: NotificationEventKind;
  eventKey: string;
  context: EventContext;
  prefs: NotificationPreferences;
  forbiddenValues?: string[];
  privateNames?: string[];
  now?: Date;
  /** Consumer's email, from the stored session contact only —
   *  internal plumbing: supplied by fireEventNotification after
   *  resolveConsumerContact, never by an outside caller (P2-8). */
  emailAddress?: string;
  /** Consumer's phone in E.164, from the stored session contact
   *  only — internal plumbing, as above (P2-8). */
  phoneNumber?: string;
}): Promise<FireResult> {
  const now = input.now ?? new Date();
  const existing = findNotificationByEventKey(input.consumerId, input.eventKey);
  if (existing) {
    return { ok: true, notification: existing, deduplicated: true };
  }
  const content = buildEventContent(input.event, input.context);
  const check = validateNotificationContent({
    body: content.body,
    preview: content.preview,
    forbiddenValues: input.forbiddenValues,
    privateNames: input.privateNames ?? [input.context.recipientName, input.context.agencyName, input.context.bureau].filter(
      (n): n is string => Boolean(n),
    ),
  });
  if (!check.ok) {
    return { ok: false, reason: `Notification content failed validation: ${check.failures.join(" ")}` };
  }

  const deliveries: DeliveryAttempt[] = [];
  const attemptedAt = now.toISOString();
  // In-app delivery is evidenced by the stored record itself.
  deliveries.push({
    channel: "in_app",
    status: "delivered_in_app",
    attemptedAt,
    reason: "Stored and listed in the authenticated portal.",
  });
  const channel = input.prefs.channel;
  const quiet = isQuietHours(now, input.prefs);
  if (channel === "text" || channel === "both") {
    let status: DeliveryAttempt["status"];
    let reason: string;
    if (input.prefs.digest) {
      status = "queued_digest";
      reason = "Digest is on: individual messages are held for the daily digest.";
    } else if (!input.prefs.textConsent.granted || input.prefs.textConsent.revokedAt) {
      status = input.prefs.textConsent.revokedAt ? "blocked_stop" : "blocked_no_text_consent";
      reason = input.prefs.textConsent.revokedAt
        ? "STOP reply recorded: text consent was revoked."
        : "No recorded express text consent for this consumer.";
    } else if (quiet) {
      status = "queued_quiet_hours";
      reason = `Quiet hours (${input.prefs.quietHoursStart}–${input.prefs.quietHoursEnd} ${input.prefs.timezone}): held for delivery after quiet hours.`;
    } else if (!isTwilioConfigured()) {
      status = "not_sent_provider_not_configured";
      reason = "No text provider is connected, so the message was not sent. It is recorded here, not as sent.";
    } else if (!input.phoneNumber) {
      status = "blocked_no_phone_on_file";
      reason = "No phone number is stored for this consumer, so the text was not sent. No number is guessed or invented.";
    } else {
      // SMS carries the lock-screen preview, not the full body: the
      // preview is written with no creditor/agency names and no
      // identifiers, and SMS shows on lock screens.
      const result = await sendText({ to: input.phoneNumber, body: content.preview });
      if (result.ok) {
        status = "sent_text";
        reason = `Sent via Twilio; Message SID ${result.messageSid}.`;
      } else {
        status = "failed_text";
        reason = result.error.message;
      }
    }
    deliveries.push({ channel: "text", status, attemptedAt, reason });
  }
  if (channel === "email" || channel === "both") {
    let status: DeliveryAttempt["status"];
    let reason: string;
    if (input.prefs.digest) {
      status = "queued_digest";
      reason = "Digest is on: individual messages are held for the daily digest.";
    } else if (input.prefs.emailUnsubscribedAt && !isEssentialEvent(input.event)) {
      // F-S5-06: the unsubscribe blocks NON-ESSENTIAL email only.
      // Deadline/response-window reminders and the mailing/delivery
      // notices that start the response clock stay essential and are
      // never blocked by an unsubscribe.
      status = "blocked_unsubscribed_email";
      reason = "Email unsubscribed for non-essential messages.";
    } else if (quiet) {
      status = "queued_quiet_hours";
      reason = `Quiet hours (${input.prefs.quietHoursStart}–${input.prefs.quietHoursEnd} ${input.prefs.timezone}): held for delivery after quiet hours.`;
    } else if (!isSmtpConfigured()) {
      status = "not_sent_provider_not_configured";
      reason = "No email provider is connected, so the message was not sent. It is recorded here, not as sent.";
    } else if (!input.emailAddress) {
      status = "blocked_no_email_on_file";
      reason = "No email address is stored for this consumer, so the email was not sent. No address is guessed or invented.";
    } else {
      // Non-essential email carries the unsubscribe line (VI.7,
      // F-S5-06); essential email never does — it is not
      // unsubscribable. The line is appended after validation: it
      // names no identifier and adds no sentence to the three-sentence
      // body (it is a footer, not message content).
      const essential = isEssentialEvent(input.event);
      const footer = essential ? "" : `\n\n${unsubscribeLine(input.consumerId)}`;
      const result = await sendEmail({
        to: input.emailAddress,
        subject: content.preview,
        textBody: `${content.body}\n\nOpen: ${content.link}${footer}`,
        htmlBody: notificationEmailHtml({ preview: content.preview, body: content.body, link: content.link, consumerId: input.consumerId, essential }),
        essential,
        unsubscribeUrl: unsubscribeHeaderUrl(input.consumerId),
      });
      if (result.ok) {
        status = "sent_email";
        reason = `Sent via SMTP; server accepted (${result.providerResponse}).`;
      } else {
        status = "failed_email";
        reason = result.error.message;
      }
    }
    deliveries.push({ channel: "email", status, attemptedAt, reason });
  }
  if (channel !== "text" && channel !== "email" && channel !== "both") {
    // No text/email attempt: the consumer did not choose that channel.
    const reason = `Channel "${channel}" was chosen: no text or email attempt was made.`;
    deliveries.push({ channel: "text", status: "blocked_channel_not_chosen", attemptedAt, reason });
    deliveries.push({ channel: "email", status: "blocked_channel_not_chosen", attemptedAt, reason });
  }

  const record: NotificationRecord = {
    id: newNotificationId(),
    consumerId: input.consumerId,
    event: input.event,
    eventKey: input.eventKey,
    body: content.body,
    preview: content.preview,
    link: content.link,
    triggerRecord: input.eventKey,
    digest: input.prefs.digest,
    deliveries,
    createdAt: attemptedAt,
  };
  saveNotification(record);
  logCommandCenterActivity({
    consumerId: input.consumerId,
    actor: "system",
    action: "notification_fired",
    sourceRecord: input.eventKey,
    targetRecord: record.id,
    detail: `Notification fired for event ${input.event}. Channels: ${deliveries.map((d) => `${d.channel}=${d.status}`).join(", ")}.`,
  });
  return { ok: true, notification: record };
}

/**
 * Re-run the First Look scan over a session's stored rows at send
 * time (defect 2, 2026-11-21): the stored payload is a snapshot
 * from when the read landed, and a notification must count what the
 * store holds now — never a stale zero. The read is complete by
 * definition here (the caller already checked the stored scan is
 * ready), so readCompleted is true: zero rows is a result, not a
 * wait.
 */
export function scanStoredFirstLook(session: OnboardingSession) {
  return scanFirstLook(
    session.extractionRows,
    bureausRead(session),
    buildReportDates({ uploadSlots: session.uploadSlots, reportDocuments: session.reportDocuments ?? [] }),
    {
      readCompleted: true,
      unattributedItems: session.extractionUnattributedItems,
      inquiriesFound: session.extractionCounts?.inquiries,
      publicRecordsFound: session.extractionCounts?.publicRecords,
    },
  );
}

/** True when a completed read found nothing at all — no accounts,
 *  no inquiries, no public records, nothing under review. That is
 *  an empty read, never a success to announce (defect 2). */
export function firstLookFoundNothing(payload: FirstLookPayload): boolean {
  return (
    payload.accounts_found === 0 &&
    (payload.inquiries_found ?? 0) === 0 &&
    (payload.public_records_found ?? 0) === 0 &&
    (payload.items_under_review ?? 0) === 0
  );
}

/** Bureau abbreviations for the first-look breakdown ("TU 8 · EX 7
 *  · EQ 8"). */
const BUREAU_ABBREVIATION: Record<Bureau, string> = { TransUnion: "TU", Experian: "EX", Equifax: "EQ" };

/** Per-bureau account breakdown from the stored rows, in bureau
 *  order — the count the first_look_ready notification sends
 *  (defect 2, 2026-11-21). Only bureaus with at least one account
 *  appear. */
export function firstLookBreakdown(rows: ExtractionRow[]): string {
  const counts = accountsByBureau(rows);
  return BUREAUS.filter((b) => counts[b] !== undefined)
    .map((b) => `${BUREAU_ABBREVIATION[b]} ${counts[b] as number}`)
    .join(" · ");
}

/** Bureau names in canonical order, joined for a sentence —
 *  "Equifax", "Equifax and Experian",
 *  "Experian, Equifax and TransUnion" (defect 2, 2026-11-21).
 *  Empty when no bureau was read. Takes plain strings so a stored
 *  payload's `reports_received: string[]` passes without a cast;
 *  unknown names are dropped. */
export function formatBureauList(bureaus: readonly string[]): string {
  const ordered = BUREAUS.filter((b) => bureaus.includes(b));
  if (ordered.length === 0) return "";
  if (ordered.length === 1) return ordered[0];
  return `${ordered.slice(0, -1).join(", ")} and ${ordered[ordered.length - 1]}`;
}

/**
 * Fire a notification for a real stored event. The trigger record is
 * loaded from the Session 0–4 stores and the event is refused when
 * the stored evidence does not show that the event happened.
 *
 * triggerRecord formats:
 * - session id: first_look_ready, report_read_empty, reports_still_missing, case_team_message ("sessionId:taskId")
 * - audit run id: audit_complete
 * - confirmation set id: confirmation_cards_waiting
 * - document id: package_ready_to_sign, mailed, delivered
 * - "trackingLogId:findingId": response_window_closing, response_window_passed, item_corrected_or_deleted
 * - response audit id (+ findingId): response_received
 * - freeze request id: freeze_submitted, freeze_confirmed, freeze_needs_you
 *
 * Lockdown (P2-8, Wave 1): this function takes NO caller-supplied
 * address — there is deliberately no `emailAddress` / `phoneNumber`
 * on its input. Delivery addresses come only from the consumer's
 * stored onboarding session contact (`resolveConsumerContact`,
 * below — the same lookup the flush uses), resolved inside the
 * `fire` helper and passed to `fireNotification` as internal
 * plumbing. A caller-supplied address would let a caller direct a
 * notification to an arbitrary inbox or phone, so the override is
 * removed rather than gated: there is no legitimate caller that
 * needs it (the one production caller that passed addresses,
 * `maybeFireFirstLookReady` / `fireReportsStillMissing`, passed
 * the same stored-contact values this lookup returns). A
 * notification with no address on file is recorded
 * `blocked_no_*_on_file`, never sent to a supplied address.
 */
export async function fireEventNotification(input: {
  consumerId: string;
  event: NotificationEventKind;
  triggerRecord: string;
  findingId?: string;
  prefs: NotificationPreferences;
  now?: Date;
}): Promise<FireResult> {
  const now = input.now ?? new Date();
  const { consumerId, event, triggerRecord } = input;
  // F-S5-04: every event is validated against the consumer's known
  // identifier values (DOB, account last-fours on file) — the check
  // is no longer dead code on the real event path.
  const forbiddenValues = forbiddenIdentifierValues(consumerId);
  const fire = (eventKey: string, context: EventContext, privateNames: string[] = []): Promise<FireResult> => {
    // Delivery addresses: ONLY the consumer's stored onboarding
    // session contact (P2-8 — no caller-supplied override, mirroring
    // the flush lockdown in Wave 2b). resolveConsumerContact lives
    // with the digest/flush section below; it is a hoisted function
    // declaration, so calling it here is safe.
    const storedContact = resolveConsumerContact(consumerId);
    return fireNotification({
      consumerId,
      event,
      eventKey,
      context,
      prefs: input.prefs,
      forbiddenValues,
      privateNames,
      now,
      emailAddress: storedContact?.email ?? undefined,
      phoneNumber: storedContact?.phone ?? undefined,
    });
  };

  switch (event) {
    case "first_look_ready": {
      const session = getSession(triggerRecord);
      if (!session || session.consumerId !== consumerId) return { ok: false, reason: `No onboarding session ${triggerRecord} for this consumer.` };
      if (!session.firstLook || session.firstLook.status !== "ready") {
        return { ok: false, reason: "First Look has not run for this session, so there is no first-look event to announce." };
      }
      // Count from the stored rows at send time (defect 2,
      // 2026-11-21): the stored payload is a snapshot from when
      // the read landed, and a notification fired from it would
      // report zeros for a read that found accounts. The fresh
      // scan is the count — except when the rows were never
      // persisted on this path: a non-empty stored scan with
      // empty rows means the scan is the only evidence, and the
      // read still happened (Tier 4 S1-16 fires from the stored
      // scan). "Nothing found" needs both to agree.
      const fresh = scanStoredFirstLook(session);
      if (fresh.status !== "ready") {
        return { ok: false, reason: "First Look has not run for this session, so there is no first-look event to announce." };
      }
      const payload = fresh.payload;
      if (firstLookFoundNothing(payload)) {
        const stored = session.firstLook.payload;
        if (firstLookFoundNothing(stored)) {
          return { ok: false, reason: "The read found no accounts, inquiries, public records, or items under review, so there is no first look to announce — the empty-read alert is the message for this case, never a success message." };
        }
        // Rows empty, stored scan non-empty: announce from the
        // stored scan. No per-bureau breakdown — there are no
        // stored rows to break down.
        return fire(`first-look:${session.id}`, {
          accounts: stored.accounts_found,
          negatives: stored.negative_items_found,
          toInvestigate: stored.items_to_investigate,
          inquiriesFound: stored.inquiries_found ?? 0,
          breakdown: firstLookBreakdown(session.extractionRows),
        });
      }
      return fire(`first-look:${session.id}`, {
        accounts: payload.accounts_found,
        negatives: payload.negative_items_found,
        toInvestigate: payload.items_to_investigate,
        inquiriesFound: payload.inquiries_found ?? 0,
        breakdown: firstLookBreakdown(session.extractionRows),
      });
    }
    case "report_read_empty": {
      const session = getSession(triggerRecord);
      if (!session || session.consumerId !== consumerId) return { ok: false, reason: `No onboarding session ${triggerRecord} for this consumer.` };
      if (!session.firstLook || session.firstLook.status !== "ready") {
        return { ok: false, reason: "First Look has not run for this session, so there is no empty-read event to announce." };
      }
      const fresh = scanStoredFirstLook(session);
      if (fresh.status !== "ready") {
        return { ok: false, reason: "First Look has not run for this session, so there is no empty-read event to announce." };
      }
      if (!firstLookFoundNothing(fresh.payload)) {
        return { ok: false, reason: "The read found accounts or other items, so the empty-read alert does not apply." };
      }
      // The stored scan must agree it found nothing: a non-empty
      // stored scan with empty rows means the rows were never
      // persisted on this path, not that the read found nothing —
      // the empty alert must not go out for it.
      if (!firstLookFoundNothing(session.firstLook.payload)) {
        return { ok: false, reason: "The stored First Look found accounts or other items, so the empty-read alert does not apply." };
      }
      return fire(`report-read-empty:${session.id}`, {
        bureausRead: formatBureauList(fresh.payload.reports_received),
      });
    }
    case "reports_still_missing": {
      const session = getSession(triggerRecord);
      if (!session || session.consumerId !== consumerId) return { ok: false, reason: `No onboarding session ${triggerRecord} for this consumer.` };
      const progress = uploadProgress(session);
      if (progress.uploaded >= progress.total) return { ok: false, reason: "All three reports are uploaded, so there is no missing-reports event." };
      return fire(`reports-missing:${session.id}`, { uploaded: progress.uploaded, total: progress.total });
    }
    case "audit_complete": {
      const run = getAudit(triggerRecord);
      if (!run || run.consumerId !== consumerId) return { ok: false, reason: `No audit run ${triggerRecord} for this consumer.` };
      const counts = { beingDisputed: 0, needsAnswer: 0, looksAccurate: 0 };
      for (const card of run.cards) {
        if (card.group === "Being disputed") counts.beingDisputed += 1;
        else if (card.group === "Needs your answer") counts.needsAnswer += 1;
        else counts.looksAccurate += 1;
      }
      return fire(`audit-complete:${run.id}`, counts);
    }
    case "confirmation_cards_waiting": {
      const set = getConfirmationSet(triggerRecord);
      if (!set || set.consumerId !== consumerId) return { ok: false, reason: `No confirmation set ${triggerRecord} for this consumer.` };
      const waiting = set.cards.filter((c) => c.answer === null).length;
      if (waiting === 0) return { ok: false, reason: "No confirmation cards are waiting, so there is no event to announce." };
      return fire(`confirmations-waiting:${set.id}`, { waitingCount: waiting });
    }
    case "package_ready_to_sign": {
      const doc = getDocument(triggerRecord);
      if (!doc || doc.consumerId !== consumerId) return { ok: false, reason: `No document ${triggerRecord} for this consumer.` };
      if (doc.readiness !== "MAIL-READY" || doc.signature) {
        return { ok: false, reason: "The document is not a package ready to sign (it must be MAIL-READY and unsigned)." };
      }
      return fire(
        `package-ready:${doc.id}`,
        { recipientName: doc.recipientName, itemCount: doc.findingIds.length },
        [doc.recipientName],
      );
    }
    case "mailed": {
      const doc = getDocument(triggerRecord);
      if (!doc || doc.consumerId !== consumerId) return { ok: false, reason: `No document ${triggerRecord} for this consumer.` };
      if (!doc.trackingNumber || !doc.mailDate) {
        return { ok: false, reason: "The document has no tracking number and mail date, so no mailing happened to announce." };
      }
      return fire(
        `mailed:${doc.id}`,
        { recipientName: doc.recipientName, trackingNumber: doc.trackingNumber, mailDate: doc.mailDate },
        [doc.recipientName],
      );
    }
    case "delivered": {
      const doc = getDocument(triggerRecord);
      if (!doc || doc.consumerId !== consumerId) return { ok: false, reason: `No document ${triggerRecord} for this consumer.` };
      const log = listTrackingLogs().find((l) => l.auditRunId === doc.auditRunId);
      const row = log?.rows.find((r) => doc.findingIds.includes(r.findingId) && r.dateReceived);
      if (!row || !row.dateReceived) {
        return { ok: false, reason: "No delivery date is recorded for this document, so no delivery happened to announce." };
      }
      return fire(
        `delivered:${doc.id}`,
        { recipientName: doc.recipientName, deliveryDate: row.dateReceived, responseDate: row.responseDeadline ?? undefined },
        [doc.recipientName],
      );
    }
    case "response_window_closing":
    case "response_window_passed":
    case "item_corrected_or_deleted": {
      const [logId, findingId] = triggerRecord.split(":");
      const log = listTrackingLogs().find((l) => l.id === logId);
      const row = log?.rows.find((r) => r.findingId === (findingId ?? input.findingId));
      if (!log || !row) return { ok: false, reason: `No tracking row ${triggerRecord} for this consumer.` };
      if (event === "response_window_closing") {
        if (!row.responseDeadline) return { ok: false, reason: "No response deadline is recorded for this item." };
        const daysLeft = Math.ceil(
          (new Date(row.responseDeadline + "T00:00:00Z").getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
        );
        // F-S5-13: "closing" means the computed deadline is 0–7 days
        // away (RESPONSE_WINDOW_CLOSING_DAYS). The window is the
        // definition of the event, not an unstated gate.
        if (daysLeft < 0 || daysLeft > RESPONSE_WINDOW_CLOSING_DAYS) {
          return { ok: false, reason: `The response window is not closing (deadline ${row.responseDeadline} is ${daysLeft} days away; closing means within ${RESPONSE_WINDOW_CLOSING_DAYS} days).` };
        }
        return fire(`window-closing:${log.id}:${row.findingId}`, { bureau: row.bureau, deadline: row.responseDeadline }, [row.bureau]);
      }
      if (event === "response_window_passed") {
        if (!row.responseDeadline) return { ok: false, reason: "No response deadline is recorded for this item." };
        if (row.status !== "Dispute Sent" && row.status !== "Still Pending") {
          return { ok: false, reason: `The item already has a recorded outcome (${row.status}), so the window has not simply passed.` };
        }
        if (new Date(row.responseDeadline + "T00:00:00Z").getTime() > now.getTime()) {
          return { ok: false, reason: `The response window has not passed yet (deadline ${row.responseDeadline}).` };
        }
        return fire(`window-passed:${log.id}:${row.findingId}`, { bureau: row.bureau, deadline: row.responseDeadline }, [row.bureau]);
      }
      // item_corrected_or_deleted
      if (row.status !== "Corrected-Deleted") {
        return { ok: false, reason: `The item is not recorded as corrected or deleted (status: ${row.status}).` };
      }
      // The response audit id is named in the row's dated progress note
      // ("Response audit <id>: ..."), written by recordResponse.
      const auditId = row.progressNotes
        .map((n) => /Response audit (\S+):/.exec(n.note)?.[1])
        .find(Boolean);
      const audit = auditId ? getResponseAudit(auditId) : undefined;
      const whatChanged = audit?.issuesAddressed[0]
        ? oneSentence(
            `The bureau addressed this issue: ${audit.issuesAddressed[0]}. The result is confirmed from the bureau's written response.`,
            "The item is now shown as corrected or deleted, confirmed from the bureau's written response.",
          )
        : "The item is now shown as corrected or deleted, confirmed from the bureau's written response.";
      return fire(
        `corrected:${log.id}:${row.findingId}`,
        { bureau: row.bureau, whatChanged },
        [row.bureau, row.accountName],
      );
    }
    case "response_received": {
      const audit = getResponseAudit(triggerRecord);
      if (!audit) return { ok: false, reason: `No response audit ${triggerRecord}.` };
      const findingId = input.findingId;
      const log = listTrackingLogs().find((l) => l.rows.some((r) => r.findingId === findingId));
      const row = log?.rows.find((r) => r.findingId === findingId);
      if (!findingId || !row) {
        return { ok: false, reason: "A response notification needs the finding id it covers." };
      }
      return fire(
        `response-received:${audit.id}`,
        {
          bureau: row.bureau,
          addressedCount: audit.issuesAddressed.length,
          unansweredCount: audit.issuesUnanswered.length,
          nextStep: oneSentence(
            audit.nextSteps[0] ?? "Open your tracking log to see the next step.",
            "Open your tracking log to see the next step.",
          ),
        },
        [row.bureau, row.accountName],
      );
    }
    case "freeze_submitted": {
      const request = getFreezeRequest(triggerRecord);
      if (!request || request.consumerId !== consumerId) return { ok: false, reason: `No freeze request ${triggerRecord} for this consumer.` };
      const submitted = ["SUBMITTED", "RECEIPT_CAPTURED", "AWAITING_RESPONSE", "FOLLOW_UP_DUE", "FREEZE_CONFIRMED", "FREEZE_NOT_CONFIRMED", "ESCALATED"].includes(
        request.status,
      );
      if (!submitted) return { ok: false, reason: `The freeze request has not been submitted (status: ${request.status}).` };
      const agency = findAgency(request.agencyId);
      return fire(`freeze-submitted:${request.id}`, { agencyName: agency?.legalName ?? request.agencyId }, [
        agency?.legalName ?? request.agencyId,
      ]);
    }
    case "freeze_confirmed": {
      const request = getFreezeRequest(triggerRecord);
      if (!request || request.consumerId !== consumerId) return { ok: false, reason: `No freeze request ${triggerRecord} for this consumer.` };
      const confirmation = getFreezeConfirmationByRequest(request.id);
      if (!confirmation) return { ok: false, reason: "No stored confirmation evidence exists for this freeze request." };
      const agency = findAgency(request.agencyId);
      return fire(
        `freeze-confirmed:${request.id}`,
        { agencyName: agency?.legalName ?? request.agencyId, effectiveDate: confirmation.evidence.effectiveDate ?? undefined },
        [agency?.legalName ?? request.agencyId],
      );
    }
    case "freeze_needs_you": {
      const request = getFreezeRequest(triggerRecord);
      if (!request || request.consumerId !== consumerId) return { ok: false, reason: `No freeze request ${triggerRecord} for this consumer.` };
      if (request.status !== "MANUAL_ACTION_REQUIRED" && request.status !== "AWAITING_CONSUMER_APPROVAL") {
        return { ok: false, reason: `This freeze does not currently need the consumer (status: ${request.status}).` };
      }
      const agency = findAgency(request.agencyId);
      const steps = manualActionSteps(request.agencyId);
      return fire(
        `freeze-needs-you:${request.id}`,
        {
          agencyName: agency?.legalName ?? request.agencyId,
          stepRequired: oneSentence(steps[0] ?? "A step is required from you.", "A step is required from you."),
        },
        [agency?.legalName ?? request.agencyId],
      );
    }
    case "case_team_message": {
      const [sessionId, taskId] = triggerRecord.split(":");
      const session = getSession(sessionId);
      const task = session?.caseManagerTasks.find((t) => t.id === taskId);
      if (!session || !task) return { ok: false, reason: `No case team task ${triggerRecord}.` };
      if (session.consumerId !== consumerId) return { ok: false, reason: "This case team task belongs to a different consumer." };
      return fire(`case-team:${task.id}`, {
        detail: oneSentence(task.reason, "It needs your attention."),
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Digest + quiet-hours flush (VI.7).
//
// With digest on, fireNotification records text/email attempts as
// queued_digest; in quiet hours it records queued_quiet_hours.
// Until this flush existed, nothing ever delivered those queues —
// the digest "replaced" individual messages with nothing. The flush
// below converts queued records into real sends through the same
// provider paths fireNotification uses (Twilio / SMTP), with the
// same gates (express text consent, STOP, email unsubscribe, the
// consumer's current channel, quiet hours).
//
// Rules:
// - A queued message is never lost: it stays queued (no attempt
//   appended) when the provider is not connected, no address is on
//   file, no preferences are stored, or quiet hours persist. Only a
//   sent_* or blocked_* attempt resolves the queue entry; a
//   failed_* attempt is recorded and retried on the next flush.
// - The flush is idempotent: calling it twice never sends twice.
// - Scheduling: a Render cron job (`clarity-credit-pros-notification-flush`
//   in render.yaml, P1-3, restored as a DAILY cron in Forced
//   Phase 1 (c)) POSTs to /api/command-center/notifications/flush
//   once a day at 08:00 America/Chicago (nominal; Render cron is
//   UTC — see render.yaml), so digest-queued messages go out as
//   one digest per channel per day. The sent_on key (Chicago
//   date) makes the daily bound hold even if the cron fires twice
//   or the endpoint is POSTed by hand. The cron call carries no
//   addresses: the flush resolves each consumer's email/phone from
//   their stored onboarding session contact (resolveConsumerContact,
//   below), and a message stays queued when no address is on file.
//   The endpoint is a no-op when nothing is queued or quiet hours
//   persist.
// ---------------------------------------------------------------------------

/** A queued text/email attempt that has not yet been delivered,
 *  blocked, or sent. */
export interface QueuedNotification {
  record: NotificationRecord;
  channel: DeliveryChannel;
  queuedIndex: number;
  reason: "digest" | "quiet_hours";
}

/** Attempts that resolve a queue entry. A failed_* attempt does not
 *  resolve it — a transient provider failure is retried on the next
 *  flush. */
const FLUSH_RESOLVING_STATUSES: DeliveryStatus[] = [
  "sent_text",
  "sent_email",
  "blocked_stop",
  "blocked_no_text_consent",
  "blocked_unsubscribed_email",
  "blocked_channel_not_chosen",
];

/** Every queued_digest / queued_quiet_hours attempt that no later
 *  attempt has resolved. */
export function listQueuedNotifications(consumerId?: string): QueuedNotification[] {
  const out: QueuedNotification[] = [];
  for (const record of listNotifications(consumerId)) {
    record.deliveries.forEach((attempt, index) => {
      if (attempt.status !== "queued_digest" && attempt.status !== "queued_quiet_hours") return;
      const resolved = record.deliveries
        .slice(index + 1)
        .some((later) => later.channel === attempt.channel && FLUSH_RESOLVING_STATUSES.includes(later.status));
      if (resolved) return;
      out.push({
        record,
        channel: attempt.channel,
        queuedIndex: index,
        reason: attempt.status === "queued_digest" ? "digest" : "quiet_hours",
      });
    });
  }
  return out;
}

export interface DigestMessage {
  textBody: string;
  emailSubject: string;
  emailTextBody: string;
  emailHtmlBody: string;
}

/** Assemble one consumer's digest-queued notifications into a single
 *  digest. The digest carries the lock-screen previews only —
 *  previews passed the VI.7 validator when fired (no SSN, account
 *  number, DOB, creditor/agency name, or outcome promise), so the
 *  digest cannot leak an identifier the individual message did not
 *  already clear. Bodies are never included. */
export function buildDigest(consumerId: string, queued: QueuedNotification[]): DigestMessage {
  const items = queued.filter((q) => q.record.consumerId === consumerId && q.reason === "digest");
  const previews = items.map((q) => q.record.preview);
  const textItems = previews.slice(0, 5);
  const textBody = [
    `Your daily digest: ${previews.length} update${previews.length === 1 ? "" : "s"}.`,
    ...textItems,
    ...(previews.length > 5
      ? [`And ${previews.length - 5} more in your Command Center.`]
      : ["Open your Command Center to see them."]),
  ].join(" ");
  const emailLines = items.map((q) => `- ${q.record.preview} — open: ${q.record.link}`).join("\n");
  return {
    textBody,
    emailSubject: `Your daily digest: ${previews.length} update${previews.length === 1 ? "" : "s"}`,
    emailTextBody: `Your daily digest: ${previews.length} update${previews.length === 1 ? "" : "s"}.\n\n${emailLines}\n\nOpen your Command Center to see each one.`,
    emailHtmlBody: renderEmailBody({
      preheader: `${previews.length} update${previews.length === 1 ? "" : "s"} on your case today.`,
      eyebrow: "Daily digest",
      heading: `${previews.length} update${previews.length === 1 ? "" : "s"} on your case`,
      blocks: [
        { type: "stat", label: "Updates today", value: String(previews.length), sub: "Each one links straight to the right screen." },
        { type: "list", items: items.map((q) => ({ text: q.record.preview, href: q.record.link })) },
        { type: "button", label: "Open Command Center", href: "/command-center" },
      ],
    }),
  };
}

/** The America/Chicago calendar date of a moment, "YYYY-MM-DD".
 *  The digest's sent_on key: a digest goes out at most once per
 *  consumer per channel per Chicago day, whatever time the flush
 *  runs (see digestAlreadySent). Render's cron schedule is UTC,
 *  so the fixed hour is nominal Chicago time — see render.yaml. */
export function chicagoDateString(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** True when this consumer already received a digest on this
 *  channel for this Chicago date (sent_on key). A digest send
 *  appends a "Digest sent via ..." attempt to every item it
 *  covers, so the sent record is the evidence — no separate
 *  ledger table, and the key survives a restart through the
 *  mirrored notification deliveries. */
export function digestAlreadySent(consumerId: string, channel: "text" | "email", sentOn: string): boolean {
  for (const record of listNotifications(consumerId)) {
    for (const attempt of record.deliveries) {
      if (attempt.channel !== channel) continue;
      if (attempt.status !== "sent_text" && attempt.status !== "sent_email") continue;
      if (!attempt.reason.startsWith("Digest sent")) continue;
      if (chicagoDateString(new Date(attempt.attemptedAt)) === sentOn) return true;
    }
  }
  return false;
}

/** Provider paths the flush sends through. Defaults to the real
 *  Twilio / SMTP clients; injectable in tests so a flush can be
 *  proven to deliver without a live provider. */
export interface FlushTransport {
  sendText: typeof sendText;
  sendEmail: typeof sendEmail;
}

export interface FlushInput {
  consumerId?: string;
  now?: Date;
  /** Transport override, tests only (injected fake Twilio/SMTP).
   *  There is deliberately NO address override here (P1-4, Wave
   *  2b): the flush endpoint is unauthenticated, so a
   *  caller-supplied email/phone would let anyone direct a queued
   *  message to an arbitrary inbox. Delivery addresses come only
   *  from the consumer's stored onboarding session contact
   *  (resolveConsumerContact, below); a message with no address on
   *  file stays queued. */
  transport?: FlushTransport;
}

export interface FlushEntry {
  notificationId: string;
  channel: DeliveryChannel;
  status: DeliveryStatus;
  detail: string;
}

export interface FlushResult {
  delivered: FlushEntry[];
  stillQueued: FlushEntry[];
  skipped: FlushEntry[];
}

/** The consumer's stored delivery addresses, from their onboarding
 *  session contact (email + E.164 phone, as the consumer entered
 *  them). Null when no session exists for the consumer or the
 *  contact carries no addresses — the flush then leaves the message
 *  queued rather than guessing an address. This is what makes the
 *  scheduled (address-less) flush able to deliver at all: the cron
 *  calls the endpoint with no body, so without this lookup every
 *  queued message would wait forever (D-C2, P1-3). */
function resolveConsumerContact(consumerId: string): { email: string | null; phone: string | null } | null {
  const session = listSessions().find((s) => s.consumerId === consumerId);
  if (!session) return null;
  const email = session.contact.email?.trim() ? session.contact.email : null;
  const phone = session.contact.phone?.trim() ? session.contact.phone : null;
  if (!email && !phone) return null;
  return { email, phone };
}

/**
 * Flush queued_digest and queued_quiet_hours attempts into real
 * sends. Digest-queued messages go out as one digest per channel;
 * quiet-hours-queued messages go out individually once quiet hours
 * have ended. Idempotent: an already-resolved queue entry is never
 * sent twice, and a message that cannot be sent yet stays queued —
 * it is never dropped.
 *
 * DAILY DIGEST (Forced Phase 1 (c)): the digest is strictly
 * daily — at most one digest per consumer per channel per
 * America/Chicago calendar day, sent by the once-daily Render
 * cron (08:00 America/Chicago nominal; see render.yaml). The
 * sent_on key is the Chicago date of the send, recorded on the
 * digest's own delivery attempts ("Digest sent via ..."), so a
 * second flush the same day — a cron retry, a manual POST, or a
 * second process — leaves the newly queued messages for
 * tomorrow's digest instead of sending a second one. The key is
 * read from the mirrored notification deliveries, so it survives
 * a process restart. Quiet-hours messages are NOT daily-gated:
 * they go out individually whenever quiet hours have ended.
 */
export async function flushQueuedNotifications(input: FlushInput = {}): Promise<FlushResult> {
  const now = input.now ?? new Date();
  const transport: FlushTransport = input.transport ?? { sendText, sendEmail };
  const result: FlushResult = { delivered: [], stillQueued: [], skipped: [] };
  const queued = listQueuedNotifications(input.consumerId);
  const byConsumer = new Map<string, QueuedNotification[]>();
  for (const q of queued) {
    const list = byConsumer.get(q.record.consumerId) ?? [];
    list.push(q);
    byConsumer.set(q.record.consumerId, list);
  }

  for (const [consumerId, items] of byConsumer) {
    const attemptedAt = now.toISOString();
    const before = { delivered: result.delivered.length, stillQueued: result.stillQueued.length, skipped: result.skipped.length };
    const prefs = getPreferences(consumerId);
    if (!prefs) {
      for (const q of items) {
        result.stillQueued.push({
          notificationId: q.record.id,
          channel: q.channel,
          status: q.record.deliveries[q.queuedIndex].status,
          detail: "No notification preferences are stored for this consumer, so the queued message stays queued.",
        });
      }
      continue;
    }
    const quiet = isQuietHours(now, prefs);

    // Delivery addresses for this consumer: ONLY the consumer's
    // stored onboarding session contact is an address source
    // (P1-4, Wave 2b — no caller-supplied override: the flush
    // endpoint is unauthenticated). No address is ever guessed or
    // invented: when the stored contact has none, the message stays
    // queued (see the `still` branches below), never sent and never
    // dropped.
    const storedContact = resolveConsumerContact(consumerId);
    const phoneNumber = storedContact?.phone || undefined;
    const emailAddress = storedContact?.email || undefined;

    /** Append an attempt to the stored record and classify it. */
    const appendAttempt = (q: QueuedNotification, attempt: DeliveryAttempt): void => {
      q.record.deliveries.push(attempt);
      saveNotification(q.record);
      const entry: FlushEntry = { notificationId: q.record.id, channel: q.channel, status: attempt.status, detail: attempt.reason };
      if (attempt.status === "sent_text" || attempt.status === "sent_email") result.delivered.push(entry);
      else if (attempt.status === "failed_text" || attempt.status === "failed_email") result.stillQueued.push(entry);
      else result.skipped.push(entry);
    };
    const still = (q: QueuedNotification, detail: string): void => {
      result.stillQueued.push({
        notificationId: q.record.id,
        channel: q.channel,
        status: q.record.deliveries[q.queuedIndex].status,
        detail,
      });
    };
    const channelChosen = (q: QueuedNotification): boolean =>
      prefs.channel === "both" || prefs.channel === q.channel;

    /** The terminal channel gates, mirroring fireNotification. */
    const textBlocked = (q: QueuedNotification): DeliveryAttempt | null => {
      if (!channelChosen(q)) {
        return { channel: "text", status: "blocked_channel_not_chosen", attemptedAt, reason: `Channel "${prefs.channel}" is chosen: no text attempt is made.` };
      }
      if (prefs.textConsent.revokedAt) {
        return { channel: "text", status: "blocked_stop", attemptedAt, reason: "STOP reply recorded: text consent was revoked." };
      }
      if (!prefs.textConsent.granted) {
        return { channel: "text", status: "blocked_no_text_consent", attemptedAt, reason: "No recorded express text consent for this consumer." };
      }
      return null;
    };
    const emailBlocked = (q: QueuedNotification, events: NotificationEventKind[] = [q.record.event]): DeliveryAttempt | null => {
      if (!channelChosen(q)) {
        return { channel: "email", status: "blocked_channel_not_chosen", attemptedAt, reason: `Channel "${prefs.channel}" is chosen: no email attempt is made.` };
      }
      // F-S5-06: the unsubscribe blocks NON-ESSENTIAL email only.
      // A digest is blocked only when every item in it is
      // non-essential; a digest carrying an essential item still
      // delivers (the essential item is why it exists).
      if (prefs.emailUnsubscribedAt && events.every((e) => !isEssentialEvent(e))) {
        return { channel: "email", status: "blocked_unsubscribed_email", attemptedAt, reason: "Email unsubscribed for non-essential messages." };
      }
      return null;
    };

    // --- Digest: one digest per channel, replacing the individual
    // queued messages. Still quiet hours → the digest waits.
    // Forced Phase 1 (c): strictly daily — the sent_on key
    // (Chicago date) gates each channel, so a second flush the
    // same day leaves newly queued messages for tomorrow.
    const digestItems = items.filter((q) => q.reason === "digest");
    if (digestItems.length > 0) {
      if (quiet) {
        for (const q of digestItems) {
          still(q, `Quiet hours (${prefs.quietHoursStart}–${prefs.quietHoursEnd} ${prefs.timezone}): the digest waits until quiet hours end.`);
        }
      } else {
        const digest = buildDigest(consumerId, digestItems);
        const sentOn = chicagoDateString(now);
        for (const channel of ["text", "email"] as const) {
          const channelItems = digestItems.filter((q) => q.channel === channel);
          if (channelItems.length === 0) continue;
          if (digestAlreadySent(consumerId, channel, sentOn)) {
            for (const q of channelItems) {
              still(
                q,
                `A digest was already sent on this channel for ${sentOn} (America/Chicago), so these messages wait for tomorrow's digest.`,
              );
            }
            continue;
          }
          if (channel === "text") {
            const blocked = channelItems.map((q) => ({ q, attempt: textBlocked(q) }));
            for (const { q, attempt } of blocked) if (attempt) appendAttempt(q, attempt);
            const sendable = blocked.filter((b) => !b.attempt).map((b) => b.q);
            if (sendable.length === 0) continue;
            if (!phoneNumber) {
              for (const q of sendable) still(q, "No phone number is stored for this consumer, so the digest text was not sent. No number is guessed or invented.");
              continue;
            }
            if (!input.transport && !isTwilioConfigured()) {
              for (const q of sendable) still(q, "No text provider is connected, so the digest text was not sent. It stays queued for a later flush.");
              continue;
            }
            const sent = await transport.sendText({ to: phoneNumber, body: digest.textBody });
            for (const q of sendable) {
              appendAttempt(
                q,
                sent.ok
                  ? { channel, status: "sent_text", attemptedAt, reason: `Digest sent via Twilio; Message SID ${sent.messageSid}.` }
                  : { channel, status: "failed_text", attemptedAt, reason: sent.error.message },
              );
            }
          } else {
            // A digest is one email: the unsubscribe decision is
            // per-digest (blocked only when every item is
            // non-essential), not per item.
            const digestEvents = channelItems.map((q) => q.record.event);
            const digestBlocked =
              prefs.emailUnsubscribedAt && digestEvents.every((e) => !isEssentialEvent(e))
                ? { channel: "email" as const, status: "blocked_unsubscribed_email" as const, attemptedAt, reason: "Email unsubscribed for non-essential messages." }
                : channelChosen(channelItems[0])
                  ? null
                  : { channel: "email" as const, status: "blocked_channel_not_chosen" as const, attemptedAt, reason: `Channel "${prefs.channel}" is chosen: no email attempt is made.` };
            if (digestBlocked) {
              for (const q of channelItems) appendAttempt(q, digestBlocked);
              continue;
            }
            const sendable = channelItems;
            if (!emailAddress) {
              for (const q of sendable) still(q, "No email address is stored for this consumer, so the digest email was not sent. No address is guessed or invented.");
              continue;
            }
            if (!input.transport && !isSmtpConfigured()) {
              for (const q of sendable) still(q, "No email provider is connected, so the digest email was not sent. It stays queued for a later flush.");
              continue;
            }
            const sent = await transport.sendEmail({ to: emailAddress, subject: digest.emailSubject, textBody: `${digest.emailTextBody}\n\n${unsubscribeLine(consumerId)}`, htmlBody: `${digest.emailHtmlBody}${unsubscribeHtml(consumerId)}`, unsubscribeUrl: unsubscribeHeaderUrl(consumerId) });
            for (const q of sendable) {
              appendAttempt(
                q,
                sent.ok
                  ? { channel, status: "sent_email", attemptedAt, reason: `Digest sent via SMTP; server accepted (${sent.providerResponse}).` }
                  : { channel, status: "failed_email", attemptedAt, reason: sent.error.message },
              );
            }
          }
        }
      }
    }

    // --- Quiet-hours queue: deliver each message individually now
    // that quiet hours have ended.
    const quietItems = items.filter((q) => q.reason === "quiet_hours");
    if (quietItems.length > 0) {
      if (quiet) {
        for (const q of quietItems) {
          still(q, `Quiet hours (${prefs.quietHoursStart}–${prefs.quietHoursEnd} ${prefs.timezone}): held for delivery after quiet hours.`);
        }
      } else {
        for (const q of quietItems) {
          if (q.channel === "text") {
            const blocked = textBlocked(q);
            if (blocked) {
              appendAttempt(q, blocked);
              continue;
            }
            if (!phoneNumber) {
              still(q, "No phone number is stored for this consumer, so the text was not sent. No number is guessed or invented.");
              continue;
            }
            if (!input.transport && !isTwilioConfigured()) {
              still(q, "No text provider is connected, so the text was not sent. It stays queued for a later flush.");
              continue;
            }
            const sent = await transport.sendText({ to: phoneNumber, body: q.record.preview });
            appendAttempt(
              q,
              sent.ok
                ? { channel: "text", status: "sent_text", attemptedAt, reason: `Sent via Twilio; Message SID ${sent.messageSid}.` }
                : { channel: "text", status: "failed_text", attemptedAt, reason: sent.error.message },
            );
          } else {
            const blocked = emailBlocked(q);
            if (blocked) {
              appendAttempt(q, blocked);
              continue;
            }
            if (!emailAddress) {
              still(q, "No email address is stored for this consumer, so the email was not sent. No address is guessed or invented.");
              continue;
            }
            if (!input.transport && !isSmtpConfigured()) {
              still(q, "No email provider is connected, so the email was not sent. It stays queued for a later flush.");
              continue;
            }
            const sent = await transport.sendEmail({
              to: emailAddress,
              subject: q.record.preview,
              textBody: `${q.record.body}\n\nOpen: ${q.record.link}${isEssentialEvent(q.record.event) ? "" : `\n\n${unsubscribeLine(consumerId)}`}`,
              htmlBody: notificationEmailHtml({ preview: q.record.preview, body: q.record.body, link: q.record.link, consumerId, essential: isEssentialEvent(q.record.event) }),
              essential: isEssentialEvent(q.record.event),
              unsubscribeUrl: unsubscribeHeaderUrl(consumerId),
            });
            appendAttempt(
              q,
              sent.ok
                ? { channel: "email", status: "sent_email", attemptedAt, reason: `Sent via SMTP; server accepted (${sent.providerResponse}).` }
                  : { channel: "email", status: "failed_email", attemptedAt, reason: sent.error.message },
            );
          }
        }
      }
    }

    logCommandCenterActivity({
      consumerId,
      actor: "system",
      action: "notification_flush",
      sourceRecord: `flush:${consumerId}`,
      targetRecord: `flush:${consumerId}:${attemptedAt}`,
      detail: `Notification flush for ${consumerId}: ${result.delivered.length - before.delivered} delivered, ${result.stillQueued.length - before.stillQueued} still queued, ${result.skipped.length - before.skipped} skipped (consent/channel).`,
    });
  }
  return result;
}
