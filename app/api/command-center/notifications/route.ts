/**
 * Notifications API — Master Prompt VI.7, test 29, test 30.
 *
 * GET /api/command-center/notifications?consumerId=<id> → the stored
 * notifications for this consumer, newest first.
 *
 * POST { consumerId, event, triggerRecord, findingId? } → fire one
 * notification for a real stored event. The trigger record is loaded
 * from the Session 0–4 stores and the event is refused when the
 * stored evidence does not show that the event happened. One message
 * per event: firing the same event twice returns the first record.
 * Text is attempted only where text consent is recorded; a STOP reply
 * ends text messages immediately. Email/SMS providers are
 * NOT_CONFIGURED, so text/email attempts are recorded as
 * "not_sent_provider_not_configured", never as "sent".
 *
 * Lockdown (P2-8, Wave 1): this endpoint takes NO caller-supplied
 * address — an `emailAddress` / `phoneNumber` in the body is
 * ignored, never used as a send destination. The body type carries
 * no address fields and nothing is forwarded to
 * `fireEventNotification`, which resolves delivery addresses only
 * from the consumer's stored onboarding session contact. A
 * caller-supplied address on a session-gated endpoint would still
 * let the owning session direct a notification to an arbitrary
 * inbox or phone, so the override is removed rather than gated —
 * there is no legitimate caller that needs it.
 */

import { NextResponse } from "next/server";
import { ownsConsumerSession, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { getRegisteredSession } from "@/lib/command-center/assemble";
import { fireEventNotification } from "@/lib/command-center/notifications";
import type { NotificationEventKind } from "@/lib/command-center/types";
import { getOrDefaultPreferences } from "@/lib/command-center/preferences";
import { listNotifications } from "@/lib/command-center/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

const EVENTS: NotificationEventKind[] = [
  "first_look_ready",
  "report_read_empty",
  "reports_still_missing",
  "audit_complete",
  "confirmation_cards_waiting",
  "package_ready_to_sign",
  "mailed",
  "delivered",
  "response_window_closing",
  "response_received",
  "item_corrected_or_deleted",
  "response_window_passed",
  "freeze_submitted",
  "freeze_confirmed",
  "freeze_needs_you",
  "case_team_message",
];

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const consumerId = params.get("consumerId") ?? "";
  if (!consumerId) return badRequest("consumerId is required.");
  if (!ownsConsumerSession(params.get("sessionId") ?? "", consumerId)) return sessionRefusedResponse();
  return NextResponse.json({ notifications: listNotifications(consumerId) });
});

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const { consumerId, event, triggerRecord, findingId, sessionId } = (body ?? {}) as {
    consumerId?: unknown;
    event?: unknown;
    triggerRecord?: unknown;
    findingId?: unknown;
    sessionId?: unknown;
  };
  if (typeof consumerId !== "string" || consumerId.length === 0) return badRequest("consumerId is required.");
  // Session ownership (D-S1, P0-1b): firing a notification for a
  // consumer needs that consumer's owning session — a bare
  // consumerId alone no longer triggers anyone's notification.
  if (!ownsConsumerSession(typeof sessionId === "string" ? sessionId : "", consumerId)) {
    return sessionRefusedResponse();
  }
  if (typeof event !== "string" || !EVENTS.includes(event as NotificationEventKind)) {
    return badRequest(`event must be one of: ${EVENTS.join(", ")}.`);
  }
  if (typeof triggerRecord !== "string" || triggerRecord.length === 0) {
    return badRequest("triggerRecord is required: the stored record that proves the event happened.");
  }
  if (findingId !== undefined && typeof findingId !== "string") return badRequest("findingId must be a string when supplied.");
  const channel = getRegisteredSession(consumerId)?.profile.update_preference ?? "unknown";
  const prefs = getOrDefaultPreferences(consumerId, channel);
  const result = await fireEventNotification({
    consumerId,
    event: event as NotificationEventKind,
    triggerRecord,
    findingId: findingId as string | undefined,
    prefs,
  });
  if (!result.ok) return NextResponse.json({ ok: false, reason: result.reason }, { status: 422 });
  return NextResponse.json({
    ok: true,
    deduplicated: result.deduplicated ?? false,
    notification: result.notification,
  });
});
