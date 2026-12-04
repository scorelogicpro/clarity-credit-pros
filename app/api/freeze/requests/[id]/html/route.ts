/**
 * One freeze request letter as printable HTML — Master Prompt Part
 * IV Module 12 (Tier 5, F-S4-17).
 *
 * GET /api/freeze/requests/<id>/html?consumerId= → { html }.
 * The stored letter text rendered at 8.5" x 11" with print CSS
 * (Tier 3 pattern). Access is checked against the consumer id,
 * the same as the other freeze routes.
 */

import { NextResponse } from "next/server";
import { renderFreezeRequestHtml } from "@/lib/freeze/render-html";
import { freezeRecordSessionRefusal, sessionIdFromQuery } from "@/lib/freeze/session";
import { getFreezeRequest } from "@/lib/freeze/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { identityImageKeysFor, loadHtmlEnclosures } from "@/lib/documents/enclosures";
import { getSession } from "@/lib/onboarding/store";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request, { params }: { params: { id: string } }) {
  await ensureHydrated();
  const consumerId = new URL(request.url).searchParams.get("consumerId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  const req = getFreezeRequest(params.id);
  if (!req) return NextResponse.json({ error: `No freeze request exists with id "${params.id}".` }, { status: 404 });
  // C18 (freeze audit, wave 3): the caller-supplied consumerId
  // comparison is replaced by the session guard — the request is
  // loaded first, then its owning session is required.
  const refusal = freezeRecordSessionRefusal(sessionIdFromQuery(request), req.consumerId);
  if (refusal) return refusal;
  // The consumer's current photo ID and proof of address print at
  // the bottom of the letter (session-owned uploads; I.10 one vault).
  const sessionId = sessionIdFromQuery(request);
  const images = await loadHtmlEnclosures(identityImageKeysFor(sessionId ? getSession(sessionId) : null));
  return NextResponse.json({ html: renderFreezeRequestHtml(req, images) });
});
