/**
 * Shared consumer session-ownership guard (D-S1, P0-1b).
 *
 * The same check wave 1 applied to /api/messages and
 * /api/command-center/preferences, factored out so the remaining
 * consumer read endpoints use exactly the same rule instead of
 * each re-implementing it: the session id is the ownership check,
 * the same mechanism as the document download route
 * (doc.consumerId !== session.consumerId → 403). A request with
 * no session id, an unknown session id, or a session for a
 * different consumer is refused with 403 and the shared
 * plain-words message, and sees or changes nothing.
 *
 * Server-only: imports the onboarding session store, so route
 * handlers (not client pages) import this module.
 *
 * Demo allowance (P0-2 demo identity): the FX-01 demo runs under
 * the fixed demo consumer id ("synthetic-consumer", see
 * lib/documents/mode.ts) and holds synthetic fixture data only —
 * no real consumer's records ever carry that id. A request for the
 * demo consumer, or for a stored record owned by the demo consumer,
 * is allowed without a session; every real record still needs its
 * owning session. The allowance is exact-match only.
 */

import { NextResponse } from "next/server";
import { DEMO_CONSUMER_ID } from "@/lib/documents/mode";
import { CONSUMER_SESSION_REQUIRED_MESSAGE } from "@/lib/command-center/session";
import { getSession } from "@/lib/onboarding/store";

/** True only for the fixed demo consumer id — never a real consumer. */
export function isDemoConsumerId(consumerId: string): boolean {
  return consumerId === DEMO_CONSUMER_ID;
}

/** The session must exist and belong to the consumer being read or
 *  changed; anything else is refused without exposing data. The
 *  demo consumer is allowed without a session (fixture data only). */
export function ownsConsumerSession(sessionId: string, consumerId: string): boolean {
  if (isDemoConsumerId(consumerId)) return true;
  if (sessionId.length === 0) return false;
  const session = getSession(sessionId);
  return session !== undefined && session.consumerId === consumerId;
}

/** The 403 refusal for a missing, unknown, or other-consumer
 *  session — the shared plain-words message, nothing exposed. */
export function sessionRefusedResponse() {
  return NextResponse.json({ error: CONSUMER_SESSION_REQUIRED_MESSAGE }, { status: 403 });
}

/** The owning session for a request, or null when the session id
 *  is missing or unknown. Callers compare the returned session's
 *  consumerId against the record being read or changed. */
export function getOwnedSession(sessionId: string): ReturnType<typeof getSession> {
  if (sessionId.length === 0) return undefined;
  return getSession(sessionId);
}

/** True when the session owns the stored record's consumer — or
 *  the record belongs to the demo consumer (synthetic fixture data
 *  only). Id-keyed routes use this after loading the record, so a
 *  demo record is readable without a session while a real record
 *  still needs its owning session. */
export function sessionOwnsRecord(sessionId: string, recordConsumerId: string): boolean {
  if (isDemoConsumerId(recordConsumerId)) return true;
  const session = getOwnedSession(sessionId);
  return session !== undefined && session.consumerId === recordConsumerId;
}
