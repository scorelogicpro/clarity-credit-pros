/**
 * Freeze session binding (Wave 3 — audit B1/B2/B3/B6/B7).
 *
 * Every freeze route requires the consumer's onboarding session:
 * the freeze consumer id is the session's consumerId, and the
 * session id is the ownership proof — the same mechanism as the
 * P0 consumer read lockdown (lib/command-center/session-guard.ts).
 * The freeze page mints the session in the background on first
 * visit (POST /api/onboarding/session, the same path the home page
 * uses); the customer never sees the onboarding wizard.
 *
 * Refusal semantics, uniform across all freeze routes:
 * - no session id at all → 403 with the shared plain-words
 *   message (the P0 refusal: the request carries nothing that
 *   owns these records);
 * - a session id that names no session → 404 ("Session not
 *   found.", the same wording as GET /api/onboarding/session);
 * - a session for a different consumer → 403 with the shared
 *   message.
 * The demo allowance is the shared P0 one, exact-match only: the
 * fixed demo consumer ("synthetic-consumer", synthetic fixture
 * data only) needs no session. No real consumer's records ever
 * carry that id.
 *
 * Server-only: imports the onboarding session store, so route
 * handlers (not client pages) import this module.
 */

import { NextResponse } from "next/server";
import {
  getOwnedSession,
  isDemoConsumerId,
  sessionRefusedResponse,
} from "@/lib/command-center/session-guard";

/**
 * The refusal for a session that does not own this consumer, or
 * null when the session owns the consumer (or the consumer is the
 * demo consumer). Callers return the response when non-null and
 * continue with the owned consumer otherwise.
 */
export function freezeSessionRefusal(sessionId: string, consumerId: string): NextResponse | null {
  if (isDemoConsumerId(consumerId)) return null;
  if (sessionId.length === 0) return sessionRefusedResponse();
  const session = getOwnedSession(sessionId);
  if (!session) {
    return NextResponse.json({ error: "Session not found." }, { status: 404 });
  }
  if (session.consumerId !== consumerId) return sessionRefusedResponse();
  return null;
}

/**
 * The refusal for a stored record's owner: the session must own
 * the record's consumer. Same three-way rule as
 * freezeSessionRefusal, keyed on the record rather than a
 * caller-supplied consumer id — id-keyed routes load the record
 * first and call this, so a wrong-owner session is refused even
 * when the caller names the right consumer id.
 */
export function freezeRecordSessionRefusal(sessionId: string, recordConsumerId: string): NextResponse | null {
  return freezeSessionRefusal(sessionId, recordConsumerId);
}

/** The session id a GET carries (?sessionId=), or "" when absent. */
export function sessionIdFromQuery(request: Request): string {
  return new URL(request.url).searchParams.get("sessionId") ?? "";
}

/** The session id a POST/PATCH/DELETE body carries, or "" when absent. */
export function sessionIdFromBody(body: Record<string, unknown>): string {
  return typeof body.sessionId === "string" ? body.sessionId : "";
}
