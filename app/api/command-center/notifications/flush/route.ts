/**
 * Flush queued notifications — Master Prompt VI.7, Tier 0 F-S5-08.
 *
 * POST /api/command-center/notifications/flush
 *   { consumerId?, sessionId? } → { delivered, stillQueued, skipped }
 *
 * Converts queued_digest and queued_quiet_hours attempts into real
 * sends through the existing Twilio / SMTP paths (digest-queued
 * messages go out as one digest per channel; quiet-hours-queued
 * messages go out individually once quiet hours have ended). A
 * queued message is never dropped: it stays queued when the
 * provider is not connected, no address is on file, or quiet hours
 * persist. The flush is idempotent — calling it twice never sends
 * twice.
 *
 * Scheduling: a Render cron job (`clarity-credit-pros-notification-flush` in
 * render.yaml, P1-3) POSTs here once a day at 08:00
 * America/Chicago (nominal — Render cron is UTC; see render.yaml).
 * The flush resolves each consumer's email/phone from their stored
 * onboarding session contact, and a message stays queued when no
 * address is on file. The digest is strictly daily: the sent_on
 * key (Chicago date) means a second flush the same day never
 * sends a second digest.
 *
 * Lockdown (P1-4, Wave 2b): this endpoint is unauthenticated, so
 * it takes NO caller-supplied address — an `emailAddress` /
 * `phoneNumber` in the body is ignored, never used as a send
 * destination. Recon: the only production caller is the Render
 * cron (empty body); no UI and no other server caller ever
 * supplied an address; the only address source is the stored
 * session contact (resolveConsumerContact). A caller-supplied
 * address on an unauthenticated endpoint would let anyone direct
 * a queued message to an arbitrary phone or inbox, so the override
 * is removed rather than gated — there is no legitimate caller
 * that needs it.
 *
 * Auth (FA-004): the endpoint no longer accepts anonymous calls.
 * Two callers are authorized, and nothing else:
 * - the Render cron, presenting the CRON_SECRET shared secret as
 *   the x-cron-secret header (or Authorization: Bearer). Without
 *   the secret the call is refused; when no secret is configured
 *   at all the endpoint refuses every cron call with 503 (fail
 *   closed) until the owner sets CRON_SECRET in Render.
 * - the owning consumer, presenting their sessionId: the flush
 *   then covers only that session's consumer, never anyone else's.
 * A caller-supplied consumerId with no session and no secret is
 * refused with 403.
 *
 * Clock (FA-004): the flush runs on server time only. A
 * caller-supplied `now` is refused with 400 — the old code
 * honoured it, so anyone could forge a daytime timestamp and
 * defeat quiet-hours gating. The Render cron sends no `now`.
 *
 * Rate limiting (FA-006): 10 calls per IP per minute.
 */

import { NextResponse } from "next/server";
import { flushQueuedNotifications } from "@/lib/command-center/notifications";
import { listDocuments, saveDocument } from "@/lib/documents/store";
import { refreshLetterStreamTracking } from "@/lib/documents/mailing";
import { getSession } from "@/lib/onboarding/store";
import { sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { requireCronAuth } from "@/lib/http/cron-auth";
import { checkRateLimit } from "@/lib/http/rate-limit";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";
import { runJourneyRecovery } from "@/lib/email/recovery";
import { runCreditFactsDrip } from "@/lib/email/drip/engine";

export const POST = withJsonErrors(async function POST(request: Request) {
  const limited = checkRateLimit(request, "cronTrigger");
  if (limited) return limited;
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const b = (body ?? {}) as {
    consumerId?: unknown;
    sessionId?: unknown;
    now?: unknown;
  };
  // Server time only: a caller-supplied clock defeats quiet-hours
  // gating, so its presence is a 400, never a value to honour.
  if (b.now !== undefined && b.now !== null) {
    return NextResponse.json(
      { error: "The flush time is set by the server; a caller-supplied \"now\" is not accepted." },
      { status: 400 },
    );
  }
  let consumerId: string | undefined;
  if (typeof b.sessionId === "string" && b.sessionId.length > 0) {
    // Owning-consumer path: the flush covers only this session's
    // consumer. A consumerId naming anyone else is refused.
    const session = getSession(b.sessionId);
    if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
    if (typeof b.consumerId === "string" && b.consumerId.length > 0 && b.consumerId !== session.consumerId) {
      return sessionRefusedResponse();
    }
    consumerId = session.consumerId;
  } else {
    // Cron path: the shared secret is the only credential.
    const auth = requireCronAuth(request);
    if (auth) return auth;
    consumerId = typeof b.consumerId === "string" ? b.consumerId : undefined;
  }
  const result = await flushQueuedNotifications({ consumerId });
  // Daily cron: also pick up USPS tracking numbers for letters
  // LetterStream has printed and mailed since the last run.
  if (!consumerId) {
    await refreshLetterStreamTracking(
      listDocuments().filter((d) => d.letterStream && !d.trackingNumber),
      saveDocument,
    ).catch(() => []);
  }
  // Daily cron: "45 Days of Clarity Credit Pros" drip — one fact per
  // enrolled consumer per day (gated by EMAIL_DRIP_ENABLED).
  if (!consumerId) {
    const drip = await runCreditFactsDrip().catch(() => null);
    // Journey recovery: one reminder per stalled stage (gated by
    // EMAIL_RECOVERY_ENABLED; see lib/email/recovery.ts).
    const recovery = await runJourneyRecovery().catch(() => null);
    return NextResponse.json({
      ...result,
      drip: drip ? { sent: drip.sent.length, skipped: drip.skipped.length, failed: drip.failed.length } : { error: "drip_failed" },
      recovery: recovery ? { sent: recovery.sent.length, skipped: recovery.skipped.length, failed: recovery.failed.length } : { error: "recovery_failed" },
    });
  }
  return NextResponse.json(result);
});
