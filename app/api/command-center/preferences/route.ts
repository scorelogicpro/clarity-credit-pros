/**
 * Notification preferences API — Master Prompt I.9, VI.7.
 *
 * GET /api/command-center/preferences?consumerId=<id>&sessionId=<id>
 * → the stored preferences (channel from the onboarding
 * update_preference handoff, text consent, digest, quiet hours,
 * timezone).
 *
 * POST { consumerId, sessionId, ... } → change preferences, record
 * express text consent, handle a STOP reply, or unsubscribe email.
 * A change affects FUTURE notifications only. A STOP reply revokes
 * text consent immediately.
 *
 * Session ownership (D-S1, P0-1): the session id is the ownership
 * check, the same mechanism as the document download route
 * (doc.consumerId !== session.consumerId → 403). A request with no
 * session id, an unknown session id, or a session for a different
 * consumer is refused with 403 and changes nothing — a bare
 * consumerId alone no longer reads or grants anyone's preferences
 * (including text consent).
 *
 * Body actions:
 * - { channel?, digest?, quietHoursStart?, quietHoursEnd?, timezone? }
 *   → update preferences.
 * - { action: "grant_text_consent", source } → record express text
 *   consent (47 U.S.C. § 227).
 * - { action: "stop" } → STOP reply: text consent revoked immediately.
 * - { action: "unsubscribe_email" } → unsubscribe non-essential email.
 */

import { NextResponse } from "next/server";
import { CONSUMER_SESSION_REQUIRED_MESSAGE } from "@/lib/command-center/session";
import { getSession } from "@/lib/onboarding/store";
import { getRegisteredSession } from "@/lib/command-center/assemble";
import {
  getOrDefaultPreferences,
  grantTextConsent,
  handleStopReply,
  unsubscribeEmail,
  updatePreferences,
} from "@/lib/command-center/preferences";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

/** The session must exist and belong to the consumer being read or
 *  changed; anything else is refused without exposing data. */
function ownsSession(sessionId: string, consumerId: string): boolean {
  if (sessionId.length === 0) return false;
  const session = getSession(sessionId);
  return session !== undefined && session.consumerId === consumerId;
}

function sessionRefused() {
  return NextResponse.json({ error: CONSUMER_SESSION_REQUIRED_MESSAGE }, { status: 403 });
}

const CHANNELS = ["text", "email", "both", "portal", "unknown"] as const;

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const consumerId = params.get("consumerId") ?? "";
  if (!consumerId) return badRequest("consumerId is required.");
  if (!ownsSession(params.get("sessionId") ?? "", consumerId)) return sessionRefused();
  const channel = getRegisteredSession(consumerId)?.profile.update_preference ?? "unknown";
  return NextResponse.json({ preferences: getOrDefaultPreferences(consumerId, channel) });
});

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.consumerId !== "string" || b.consumerId.length === 0) return badRequest("consumerId is required.");
  const consumerId = b.consumerId;
  if (!ownsSession(typeof b.sessionId === "string" ? b.sessionId : "", consumerId)) return sessionRefused();
  const channel = getRegisteredSession(consumerId)?.profile.update_preference ?? "unknown";

  if (b.action === "grant_text_consent") {
    if (typeof b.source !== "string" || b.source.length === 0) return badRequest("source is required to record text consent.");
    return NextResponse.json({ preferences: grantTextConsent(consumerId, b.source, channel) });
  }
  if (b.action === "stop") {
    return NextResponse.json({ preferences: handleStopReply(consumerId, channel) });
  }
  if (b.action === "unsubscribe_email") {
    return NextResponse.json({ preferences: unsubscribeEmail(consumerId, channel) });
  }
  if (b.action !== undefined) return badRequest(`Unknown action "${String(b.action)}".`);

  const patch: Parameters<typeof updatePreferences>[1] = {};
  if (b.channel !== undefined) {
    if (typeof b.channel !== "string" || !CHANNELS.includes(b.channel as (typeof CHANNELS)[number])) {
      return badRequest(`channel must be one of: ${CHANNELS.join(", ")}.`);
    }
    patch.channel = b.channel as (typeof CHANNELS)[number];
  }
  if (b.digest !== undefined) {
    if (typeof b.digest !== "boolean") return badRequest("digest must be a boolean.");
    patch.digest = b.digest;
  }
  if (b.quietHoursStart !== undefined) {
    if (typeof b.quietHoursStart !== "string" || !/^\d{2}:\d{2}$/.test(b.quietHoursStart)) {
      return badRequest("quietHoursStart must be HH:MM.");
    }
    patch.quietHoursStart = b.quietHoursStart;
  }
  if (b.quietHoursEnd !== undefined) {
    if (typeof b.quietHoursEnd !== "string" || !/^\d{2}:\d{2}$/.test(b.quietHoursEnd)) {
      return badRequest("quietHoursEnd must be HH:MM.");
    }
    patch.quietHoursEnd = b.quietHoursEnd;
  }
  if (b.timezone !== undefined) {
    if (typeof b.timezone !== "string" || b.timezone.length === 0) return badRequest("timezone must be a non-empty string.");
    patch.timezone = b.timezone;
  }
  return NextResponse.json({ preferences: updatePreferences(consumerId, patch, channel) });
});
