/**
 * Mail-received API — Master Prompt VI.5 state 2.
 *
 * GET /api/command-center/mail-received?consumerId=<id> → the open
 * mail-received markers for this consumer.
 *
 * POST { consumerId, bureau?, description? } → record that a response
 * or letter arrived in the mail. The next best action becomes
 * uploading it. The marker resolves when a response is recorded for
 * the consumer afterwards, or when the consumer marks it uploaded
 * (POST /api/command-center/mail-received/resolve { id }).
 *
 * Session ownership (D-S1, P0-1b): the session id is the ownership
 * check, the same mechanism as the document download route
 * (doc.consumerId !== session.consumerId → 403). A request with no
 * session id, an unknown session id, or a session for a different
 * consumer is refused with 403 and sees or changes nothing. The
 * resolve branch checks the stored marker's consumer against the
 * session before resolving it.
 */

import { NextResponse } from "next/server";
import { getOwnedSession, ownsConsumerSession, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { recordMailReceived, resolveMailReceived } from "@/lib/command-center/assemble";
import { getMailReceived } from "@/lib/command-center/store";
import { openMailMarkers } from "@/lib/command-center/orchestrator";
import { assembleInput } from "@/lib/command-center/assemble";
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
  return NextResponse.json({ markers: openMailMarkers(assembleInput(consumerId)) });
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
  if (b.resolve === true) {
    if (typeof b.id !== "string" || b.id.length === 0) return badRequest("id is required to resolve a marker.");
    // The marker is resolved only by the session that owns it —
    // the stored marker's consumer is checked before anything is
    // resolved, so a bare marker id resolves nothing. A missing or
    // unknown session is refused before the marker is even looked
    // up; a known session for another consumer is refused once the
    // marker's owner is known.
    const sessionId = typeof b.sessionId === "string" ? b.sessionId : "";
    const session = getOwnedSession(sessionId);
    if (!session) return sessionRefusedResponse();
    const marker = getMailReceived(b.id);
    if (!marker) return NextResponse.json({ error: `No mail-received marker ${b.id}.` }, { status: 404 });
    if (marker.consumerId !== session.consumerId) return sessionRefusedResponse();
    const resolved = resolveMailReceived(b.id);
    if (!resolved) return NextResponse.json({ error: `No mail-received marker ${b.id}.` }, { status: 404 });
    return NextResponse.json({ marker: resolved });
  }
  if (typeof b.consumerId !== "string" || b.consumerId.length === 0) return badRequest("consumerId is required.");
  if (!ownsConsumerSession(typeof b.sessionId === "string" ? b.sessionId : "", b.consumerId)) {
    return sessionRefusedResponse();
  }
  if (b.bureau !== undefined && b.bureau !== null && typeof b.bureau !== "string") {
    return badRequest("bureau must be a string when supplied.");
  }
  if (b.description !== undefined && typeof b.description !== "string") {
    return badRequest("description must be a string when supplied.");
  }
  const record = recordMailReceived({
    consumerId: b.consumerId,
    bureau: (b.bureau as string | null) ?? null,
    description: b.description as string | undefined,
  });
  return NextResponse.json({ marker: record });
});
