/**
 * Consents & Settings API — Master Prompt I.6, I.10, I.11 (F-S5-03).
 *
 * The consent ledger is the single record of every authorization:
 * specific, timestamped, revocable where appropriate, auditable.
 * Preparation consent never implies submission consent.
 *
 * GET ?consumerId=<id> → { consents } (oldest first).
 * POST { consumerId, id, action: "revoke" } → revokes one consent.
 * The record stays in the ledger with `revokedAt` set; revoking
 * never deletes history. Notification preferences themselves live
 * on `POST /api/command-center/preferences`.
 *
 * Session ownership (D-S1, P0-1b): the session id is the ownership
 * check, the same mechanism as the document download route
 * (doc.consumerId !== session.consumerId → 403). A request with no
 * session id, an unknown session id, or a session for a different
 * consumer is refused with 403 and sees or changes nothing — a bare
 * consumerId alone no longer reads or revokes anyone's consent
 * ledger.
 */

import { NextResponse } from "next/server";
import { ownsConsumerSession, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { getConsent, listConsents, revokeConsent } from "@/lib/foundation/consent";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const consumerId = params.get("consumerId") ?? "";
  if (!consumerId) return badRequest("consumerId is required.");
  if (!ownsConsumerSession(params.get("sessionId") ?? "", consumerId)) return sessionRefusedResponse();
  return NextResponse.json({ consents: listConsents(consumerId) });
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
  if (!ownsConsumerSession(typeof b.sessionId === "string" ? b.sessionId : "", b.consumerId)) {
    return sessionRefusedResponse();
  }
  if (b.action !== "revoke") return badRequest(`Unknown action "${String(b.action)}". Only "revoke" is supported.`);
  if (typeof b.id !== "string" || b.id.length === 0) return badRequest("id is required to revoke a consent.");
  const existing = getConsent(b.id);
  if (!existing) return NextResponse.json({ error: `No consent ${b.id}.` }, { status: 404 });
  if (existing.consumerId !== b.consumerId) {
    return NextResponse.json({ error: "That consent belongs to a different consumer." }, { status: 403 });
  }
  const revoked = revokeConsent(b.id);
  if (!revoked) return NextResponse.json({ error: `No active consent ${b.id} for this consumer.` }, { status: 404 });
  return NextResponse.json({ consent: revoked });
});
