/**
 * Consumer Messages API — Master Prompt Part VII.3 (S6-22), I.11
 * navigation (Messages).
 *
 * GET /api/messages?consumerId=<id>&sessionId=<id> → the
 * consumer↔staff thread. POST /api/messages { consumerId, body,
 * sessionId } → the consumer's message in the thread. Consumers
 * post only as themselves; staff replies arrive through the staff
 * console (POST /api/staff/messages).
 *
 * Session ownership (D-S1, P0-1): the session id is the ownership
 * check, the same mechanism as the document download route
 * (doc.consumerId !== session.consumerId → 403). A request with no
 * session id, an unknown session id, or a session for a different
 * consumer is refused with 403 and sees nothing — a bare
 * consumerId alone no longer opens anyone's thread.
 */

import { NextResponse } from "next/server";
import { CONSUMER_SESSION_REQUIRED_MESSAGE } from "@/lib/command-center/session";
import { getSession } from "@/lib/onboarding/store";
import { listThread, postConsumerMessage } from "@/lib/staff/messages";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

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

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const consumerId = params.get("consumerId") ?? "";
  if (!consumerId) return NextResponse.json({ error: "consumerId is required." }, { status: 400 });
  if (!ownsSession(params.get("sessionId") ?? "", consumerId)) return sessionRefused();
  return NextResponse.json({ consumerId, messages: listThread(consumerId) });
});

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  const body = await request.json().catch(() => ({}));
  if (!body.consumerId || !body.body) {
    return NextResponse.json({ error: "consumerId and body are required." }, { status: 400 });
  }
  if (!ownsSession(typeof body.sessionId === "string" ? body.sessionId : "", body.consumerId)) {
    return sessionRefused();
  }
  try {
    return NextResponse.json({ message: postConsumerMessage(body.consumerId, body.body) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
});
