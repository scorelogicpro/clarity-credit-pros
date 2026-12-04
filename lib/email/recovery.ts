/**
 * Journey recovery — one reminder when a customer stalls at a stage.
 *
 * Gates (all server-side, in order):
 *   EMAIL_RECOVERY_ENABLED === "true" · SMTP configured · email on file ·
 *   not unsubscribed from non-essential email · channel not text-only ·
 *   a next stage exists and is one the customer can act on (not the
 *   bureau-response wait) · no activity for RECOVERY_IDLE_DAYS ·
 *   this stage's reminder never sent before · no reminder of any kind
 *   in the last RECOVERY_GAP_DAYS.
 *
 * Privacy: the subject and preheader name the step only — never a
 * creditor, bureau, account or amount. Links carry UTMs and the hashed
 * person id (ce_r), never an email or consumer id. Ledger rows share
 * the email_drip_sends table (campaign "journey-recovery").
 */
import { unsubscribePath, unsubscribeHeaderUrl } from "@/lib/email/unsubscribe";
import { absoluteUrl } from "@/lib/email/template";
import { renderEmailBody, renderEmailText, type EmailContent } from "@/lib/email/template";
import { chicagoDateString } from "@/lib/command-center/notifications";
import { getPreferences } from "@/lib/command-center/store";
import { listSessions } from "@/lib/onboarding/store";
import { assembleInput } from "@/lib/command-center/assemble";
import { buildJourney, type JourneyStageId } from "@/lib/journey/stages";
import type { OrchestratorInput } from "@/lib/command-center/orchestrator";
import { isSmtpConfigured, sendEmail } from "@/lib/integrations/smtp-client";
import { mirrorUpsert } from "@/lib/integrations/supabase-client";
import { consumerUuid, uuidFor } from "@/lib/foundation/uuid";
import { analyticsIdSync } from "@/lib/analytics/id-server";

export const RECOVERY_CAMPAIGN = "journey-recovery";
export const RECOVERY_IDLE_DAYS = 3;
export const RECOVERY_GAP_DAYS = 7;
const DAY_MS = 86_400_000;

const STAGE_ORDER: JourneyStageId[] = ["upload", "analyze", "review", "approve", "generate", "execute", "track"];

/** Copy per stalled stage. Generic by design: nothing from the file. */
const COPY: Partial<Record<JourneyStageId, { subject: string; preheader: string; heading: string; body: string; cta: string }>> = {
  upload: {
    subject: "Your credit file is waiting on one step",
    preheader: "Add your three bureau reports to start the audit.",
    heading: "Add your reports to start the audit",
    body: "Your account is set up. The audit starts once your Experian, Equifax and TransUnion reports are uploaded — free copies come from annualcreditreport.com.",
    cta: "Upload your reports",
  },
  analyze: {
    subject: "Your reports are in — run the audit",
    preheader: "One click compares all three bureaus field by field.",
    heading: "Your reports are uploaded",
    body: "Run the audit to compare your three reports field by field and flag every inconsistency worth reviewing.",
    cta: "Run the audit",
  },
  review: {
    subject: "Your audit findings are ready to review",
    preheader: "A short question about each flagged item.",
    heading: "Your findings are ready",
    body: "Each flagged item has one short question. Your answers decide what gets disputed — nothing is sent without your approval.",
    cta: "Review findings",
  },
  approve: {
    subject: "Finish reviewing to approve your disputes",
    preheader: "A few findings still need your answer.",
    heading: "A few findings still need your answer",
    body: "You've started reviewing. Answer the remaining questions so the disputes you want are approved and ready to draft.",
    cta: "Finish reviewing",
  },
  generate: {
    subject: "Your disputes are approved — draft the letters",
    preheader: "Letters cite the statute and include your statement.",
    heading: "Your disputes are approved",
    body: "Draft the letters for the items you approved. Each one cites 15 U.S.C. § 1681i(a) and carries your own statement of the dispute.",
    cta: "Draft your letters",
  },
  execute: {
    subject: "Your letters are drafted — send them when you're ready",
    preheader: "The 30-day clock starts when the bureau receives your letter.",
    heading: "Your letters are ready to send",
    body: "Send each approved letter by mail through LetterStream; the cost is shown before anything goes out. The bureau's 30-day reinvestigation window under § 1681i(a)(1) runs from receipt.",
    cta: "Send my letters",
  },
};

type Send = typeof sendEmail;

export interface RecoveryResult {
  sent: { consumerId: string; stage: JourneyStageId }[];
  skipped: { consumerId: string; reason: string }[];
  failed: { consumerId: string; stage: JourneyStageId; reason: string }[];
}

// Ledger ------------------------------------------------------------

const ledger = new Map<string, string>(); // "<consumerId>:journey-recovery:<n>" → sent_on
const lkey = (consumerId: string, stage: JourneyStageId) => `${consumerId}:${RECOVERY_CAMPAIGN}:${STAGE_ORDER.indexOf(stage) + 1}`;

function lastRecoveryOn(consumerId: string): string | null {
  let last: string | null = null;
  for (const [k, on] of ledger) if (k.startsWith(`${consumerId}:${RECOVERY_CAMPAIGN}:`) && (!last || on > last)) last = on;
  return last;
}

function recordRecovery(consumerId: string, stage: JourneyStageId, sentOn: string): void {
  const k = lkey(consumerId, stage);
  ledger.set(k, sentOn);
  mirrorUpsert("email_drip_sends", {
    id: uuidFor("email_drip_sends", k),
    app_id: k,
    consumer_id: consumerUuid(consumerId),
    campaign: RECOVERY_CAMPAIGN,
    day: STAGE_ORDER.indexOf(stage) + 1,
    sent_on: sentOn,
  });
}

export function __hydrateRecoveryFromRows(rows: Record<string, unknown>[]): void {
  for (const row of rows) {
    const appId = typeof row.app_id === "string" ? row.app_id : "";
    const sentOn = typeof row.sent_on === "string" ? row.sent_on : "";
    if (appId.includes(`:${RECOVERY_CAMPAIGN}:`) && sentOn) ledger.set(appId, sentOn);
  }
}

export function __resetRecoveryForTests(): void {
  ledger.clear();
}

// Activity ----------------------------------------------------------

/** Latest timestamp across the customer's records. */
export function lastActivity(input: OrchestratorInput): number {
  let latest = 0;
  const visit = (v: unknown, depth: number) => {
    if (depth > 4 || v === null || typeof v !== "object") return;
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (typeof val === "string" && /(At|^date[A-Z]\w*)$/.test(k)) {
        const t = Date.parse(val);
        if (!Number.isNaN(t) && t > latest) latest = t;
      } else if (typeof val === "object") visit(val, depth + 1);
    }
  };
  visit({ session: input.session, audits: input.audits, sets: input.confirmationSets, docs: input.documents, logs: input.trackingLogs }, 0);
  return latest;
}

// Rendering ---------------------------------------------------------

export function tagRecoveryLink(href: string, stage: JourneyStageId, consumerId: string): string {
  const params = new URLSearchParams({ utm_source: "email", utm_medium: "lifecycle", utm_campaign: RECOVERY_CAMPAIGN, utm_content: stage });
  params.set("ce_r", analyticsIdSync(consumerId));
  return `${href}${href.includes("?") ? "&" : "?"}${params.toString()}`;
}

export function recoveryContent(stage: JourneyStageId, href: string, consumerId: string): EmailContent {
  const c = COPY[stage];
  if (!c) throw new Error(`No recovery copy for stage ${stage}.`);
  const idx = STAGE_ORDER.indexOf(stage);
  const unsubscribe = unsubscribePath(consumerId);
  return {
    preheader: c.preheader,
    eyebrow: `Step ${idx + 1} of ${STAGE_ORDER.length}`,
    heading: c.heading,
    blocks: [
      { type: "paragraph", text: c.body },
      { type: "button", label: c.cta, href: tagRecoveryLink(href, stage, consumerId) },
      { type: "note", text: "Your progress is saved. Pick up exactly where you left off." },
      {
        type: "html",
        html: `<p style="margin:4px 0 0 0;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:13px;line-height:20px;color:#5c5e69;"><a style="color:#5c5e69;text-decoration:underline;" href="${unsubscribe}">Unsubscribe from non-essential emails</a></p>`,
      },
    ],
  };
}

// Runner ------------------------------------------------------------

export function recoveryEnabled(): boolean {
  return process.env.EMAIL_RECOVERY_ENABLED === "true";
}

export async function runJourneyRecovery(input: { now?: Date; send?: Send } = {}): Promise<RecoveryResult> {
  const now = input.now ?? new Date();
  const send = input.send ?? sendEmail;
  const result: RecoveryResult = { sent: [], skipped: [], failed: [] };
  if (!recoveryEnabled()) return result;
  if (!input.send && !isSmtpConfigured()) return result;
  const sentOn = chicagoDateString(now);
  const seen = new Set<string>();

  for (const session of listSessions()) {
    const consumerId = session.consumerId;
    if (seen.has(consumerId)) continue;
    seen.add(consumerId);
    const skip = (reason: string) => result.skipped.push({ consumerId, reason });

    const email = session.contact?.email?.trim();
    if (!email) { skip("no_email"); continue; }
    if (session.revokedAt) { skip("session_revoked"); continue; }
    const prefs = getPreferences(consumerId);
    if (prefs?.emailUnsubscribedAt) { skip("unsubscribed"); continue; }
    if (prefs?.channel === "text") { skip("text_only"); continue; }

    const data = assembleInput(consumerId, now, session.id);
    const journey = buildJourney(data, session.id);
    const next = journey.next;
    if (!next || !COPY[next.id]) { skip("nothing_actionable"); continue; }
    const idle = lastActivity(data) || Date.parse(session.updatedAt);
    if (now.getTime() - idle < RECOVERY_IDLE_DAYS * DAY_MS) { skip("recently_active"); continue; }
    if (ledger.has(lkey(consumerId, next.id))) { skip("already_sent"); continue; }
    const last = lastRecoveryOn(consumerId);
    if (last && now.getTime() - Date.parse(`${last}T12:00:00Z`) < RECOVERY_GAP_DAYS * DAY_MS) { skip("recent_reminder"); continue; }

    // Path only: a session id in an email link would work like a
    // password for anyone the email is forwarded to. Same device →
    // the stored session; new device → sign-in, then back here.
    const content = recoveryContent(next.id, next.href.split("?")[0], consumerId);
    const c = COPY[next.id]!;
    const sent = await send({
      to: email,
      subject: c.subject,
      htmlBody: renderEmailBody(content),
      unsubscribeUrl: unsubscribeHeaderUrl(consumerId),
      textBody: `${renderEmailText(content)}\n\nUnsubscribe from non-essential emails: ${absoluteUrl(unsubscribePath(consumerId))}`,
    });
    if (sent.ok) {
      recordRecovery(consumerId, next.id, sentOn);
      result.sent.push({ consumerId, stage: next.id });
    } else {
      result.failed.push({ consumerId, stage: next.id, reason: sent.error.message });
    }
  }
  return result;
}
