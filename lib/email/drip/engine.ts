/**
 * "45 Days of Clarity Credit Pros" drip — one fact email per day.
 *
 * Schedule: anchored on the consumer's trial start
 * (contact.trial.startedAt, durable in record_snapshots). Day 1 is the
 * first America/Chicago calendar day after the trial start; day 45 is
 * the last. The daily Render cron (notifications flush, 08:00 Chicago
 * nominal) calls runCreditFactsDrip once; a missed cron day is skipped,
 * never doubled up.
 *
 * Gates (all server-side, in order):
 *   EMAIL_DRIP_ENABLED === "true" · SMTP configured · email on file ·
 *   trial started and not cancelled · not unsubscribed from
 *   non-essential email · notification channel is not text-only ·
 *   today's day not already sent (ledger, mirrored to email_drip_sends).
 *
 * Non-essential marketing email: every message carries the unsubscribe
 * line and link, and the CAN-SPAM footer comes from sendEmail.
 */

import { unsubscribePath, unsubscribeHeaderUrl } from "@/lib/email/unsubscribe";
import { absoluteUrl } from "@/lib/email/template";
import { CREDIT_FACTS, DRIP_LENGTH, type CreditFact } from "@/lib/email/drip/credit-facts";
import { renderEmailBody, renderEmailText, type EmailContent } from "@/lib/email/template";
import { chicagoDateString } from "@/lib/command-center/notifications";
import { getPreferences } from "@/lib/command-center/store";
import { listSessions } from "@/lib/onboarding/store";
import { isSmtpConfigured, sendEmail } from "@/lib/integrations/smtp-client";
import { mirrorUpsert } from "@/lib/integrations/supabase-client";
import { consumerUuid, uuidFor } from "@/lib/foundation/uuid";
import { analyticsIdSync } from "@/lib/analytics/id-server";

export const DRIP_CAMPAIGN = "credit-facts-45";

type Send = typeof sendEmail;

export interface DripResult {
  sent: { consumerId: string; day: number }[];
  skipped: { consumerId: string; reason: string }[];
  failed: { consumerId: string; day: number; reason: string }[];
}

// ---------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------

const ledger = new Map<string, string>(); // key → sent_on
const key = (consumerId: string, day: number) => `${consumerId}:${DRIP_CAMPAIGN}:${day}`;

export function dripAlreadySent(consumerId: string, day: number): boolean {
  return ledger.has(key(consumerId, day));
}

function recordSend(consumerId: string, day: number, sentOn: string): void {
  const k = key(consumerId, day);
  ledger.set(k, sentOn);
  mirrorUpsert("email_drip_sends", {
    id: uuidFor("email_drip_sends", k),
    app_id: k,
    consumer_id: consumerUuid(consumerId),
    campaign: DRIP_CAMPAIGN,
    day,
    sent_on: sentOn,
  });
}

export function __hydrateDripFromRows(rows: Record<string, unknown>[]): void {
  for (const row of rows) {
    const appId = typeof row.app_id === "string" ? row.app_id : "";
    const sentOn = typeof row.sent_on === "string" ? row.sent_on : "";
    if (appId.includes(`:${DRIP_CAMPAIGN}:`) && sentOn) ledger.set(appId, sentOn);
  }
}

export function __resetDripForTests(): void {
  ledger.clear();
}

// ---------------------------------------------------------------------
// Schedule
// ---------------------------------------------------------------------

/** Whole Chicago calendar days from `start` to `now`. */
function chicagoDaysBetween(start: Date, now: Date): number {
  const a = Date.parse(`${chicagoDateString(start)}T00:00:00Z`);
  const b = Date.parse(`${chicagoDateString(now)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** The drip day due on `now` (1..45), or null outside the campaign. */
export function dripDayFor(trialStartedAt: string, now: Date): number | null {
  const start = new Date(trialStartedAt);
  if (Number.isNaN(start.getTime())) return null;
  const day = chicagoDaysBetween(start, now);
  return day >= 1 && day <= DRIP_LENGTH ? day : null;
}

// ---------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------

export function creditFactContent(fact: CreditFact, consumerId: string): EmailContent {
  const unsubscribe = unsubscribePath(consumerId);
  const pct = Math.round((fact.day / DRIP_LENGTH) * 100);
  // Primary destination is the landing page (/) (message continuity: it reads
  // utm_content=day-N and leads with this email's theme, and its resume
  // panel sends returning customers to their real next step). The fact's
  // own page stays as the secondary link.
  const primary = { label: START_CTA_LABEL, href: tagDripLink("/", fact.day, consumerId) };
  const secondary = { label: fact.cta.label, href: tagDripLink(fact.cta.href, fact.day, consumerId) };
  return {
    preheader: fact.preheader,
    eyebrow: `Day ${fact.day} of ${DRIP_LENGTH} · ${fact.theme}`,
    heading: fact.heading,
    blocks: [
      { type: "paragraph", text: fact.fact },
      { type: "callout", tone: "info", title: "The law", text: `${fact.law}\n${fact.lawText}` },
      { type: "steps", title: "Your move today", items: [{ title: fact.move }] },
      { type: "button", label: primary.label, href: primary.href, secondary },
      { type: "divider" },
      {
        type: "html",
        html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 6px 0;"><tr><td style="font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:12px;line-height:16px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#5c5e69;">45 Days of Clarity Credit Pros · ${pct}%</td></tr>
<tr><td style="padding-top:8px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eceef3;border-radius:999px;"><tr><td width="${pct}%" height="8" bgcolor="#ff3d9a" style="height:8px;line-height:8px;font-size:0;border-radius:999px;background:#ff3d9a;background-image:linear-gradient(90deg,#ffb3d7,#ff3d9a);">&nbsp;</td><td style="font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr></table>`,
      },
      {
        type: "note",
        text: fact.day < DRIP_LENGTH ? "Tomorrow: another enforcement fact, one statute at a time." : "That's all 45. You now know more credit law than most people who report to the bureaus.",
      },
      {
        type: "html",
        html: `<p style="margin:4px 0 0 0;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:13px;line-height:20px;color:#5c5e69;"><a style="color:#5c5e69;text-decoration:underline;" href="${unsubscribe}">Unsubscribe from non-essential emails</a></p>`,
      },
    ],
  };
}

export function renderCreditFactEmail(day: number, consumerId: string): { subject: string; htmlBody: string; textBody: string } {
  const fact = CREDIT_FACTS[day - 1];
  if (!fact || fact.day !== day) throw new Error(`No credit fact for day ${day}.`);
  const content = creditFactContent(fact, consumerId);
  return {
    subject: fact.subject,
    htmlBody: renderEmailBody(content),
    textBody: `${renderEmailText(content)}\n\nUnsubscribe from non-essential emails: ${absoluteUrl(unsubscribePath(consumerId))}`,
  };
}

/** UTM + hashed person id on drip links, so PostHog attributes the
 *  click to the campaign day and to the person (no raw identifiers). */
export const START_CTA_LABEL = "Start your free credit review";

export function tagDripLink(href: string, day: number, consumerId: string): string {
  const params = new URLSearchParams({
    utm_source: "email",
    utm_medium: "drip",
    utm_campaign: DRIP_CAMPAIGN,
    utm_content: `day-${day}`,
  });
  if (!consumerId.startsWith("seed:")) params.set("ce_r", analyticsIdSync(consumerId));
  return `${href}${href.includes("?") ? "&" : "?"}${params.toString()}`;
}

// ---------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------

export function dripEnabled(): boolean {
  return process.env.EMAIL_DRIP_ENABLED === "true";
}

export async function runCreditFactsDrip(input: { now?: Date; send?: Send; consumerId?: string } = {}): Promise<DripResult> {
  const now = input.now ?? new Date();
  const send = input.send ?? sendEmail;
  const result: DripResult = { sent: [], skipped: [], failed: [] };
  if (!dripEnabled()) return result;
  if (!input.send && !isSmtpConfigured()) return result;
  const sentOn = chicagoDateString(now);
  const seen = new Set<string>();

  for (const session of listSessions()) {
    const consumerId = session.consumerId;
    if (input.consumerId && consumerId !== input.consumerId) continue;
    if (seen.has(consumerId)) continue;
    seen.add(consumerId);
    const skip = (reason: string) => result.skipped.push({ consumerId, reason });

    const email = session.contact?.email?.trim();
    if (!email) { skip("no_email"); continue; }
    const trial = session.contact?.trial;
    if (!trial?.startedAt) { skip("not_enrolled"); continue; }
    if (trial.cancelled) { skip("trial_cancelled"); continue; }
    const prefs = getPreferences(consumerId);
    if (prefs?.emailUnsubscribedAt) { skip("unsubscribed"); continue; }
    if (prefs?.channel === "text") { skip("text_only"); continue; }
    const day = dripDayFor(trial.startedAt, now);
    if (day === null) { skip("outside_campaign"); continue; }
    if (dripAlreadySent(consumerId, day)) { skip("already_sent"); continue; }

    const msg = renderCreditFactEmail(day, consumerId);
    const sent = await send({ to: email, subject: msg.subject, textBody: msg.textBody, htmlBody: msg.htmlBody, unsubscribeUrl: unsubscribeHeaderUrl(consumerId) });
    if (sent.ok) {
      recordSend(consumerId, day, sentOn);
      result.sent.push({ consumerId, day });
    } else {
      result.failed.push({ consumerId, day, reason: sent.error.message });
    }
  }
  // Seed inboxes (owner monitoring): the same day's email, anchored
  // on EMAIL_DRIP_SEED_START (YYYY-MM-DD, Chicago) — day 1 is the
  // next day. Seeds skip consumer gates; the ledger still dedupes.
  if (!input.consumerId) {
    for (const seed of dripSeedRecipients()) {
      const seedId = `seed:${seed}`;
      const start = process.env.EMAIL_DRIP_SEED_START?.trim();
      if (!start || !/^\d{4}-\d{2}-\d{2}$/.test(start)) { result.skipped.push({ consumerId: seedId, reason: "no_seed_start" }); continue; }
      const day = dripDayFor(`${start}T18:00:00Z`, now);
      if (day === null) { result.skipped.push({ consumerId: seedId, reason: "outside_campaign" }); continue; }
      if (dripAlreadySent(seedId, day)) { result.skipped.push({ consumerId: seedId, reason: "already_sent" }); continue; }
      const msg = renderCreditFactEmail(day, seedId);
      const sent = await send({ to: seed, subject: msg.subject, textBody: msg.textBody, htmlBody: msg.htmlBody });
      if (sent.ok) {
        recordSend(seedId, day, sentOn);
        result.sent.push({ consumerId: seedId, day });
      } else {
        result.failed.push({ consumerId: seedId, day, reason: sent.error.message });
      }
    }
  }
  return result;
}

/** Inboxes that receive every drip email for monitoring.
 *  EMAIL_DRIP_SEEDS (comma-separated) overrides the default. */
export function dripSeedRecipients(): string[] {
  const raw = process.env.EMAIL_DRIP_SEEDS ?? "info@claritycreditpros.com";
  return [...new Set(raw.split(",").map((e) => e.trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))];
}
