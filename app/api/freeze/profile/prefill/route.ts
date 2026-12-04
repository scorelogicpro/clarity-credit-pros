/**
 * Freeze smart-intake prefill — Master Prompt Part IV Module 3
 * (Tier 5, F-S4-05).
 *
 * GET ?consumerId=&sessionId= → the prefill plan: every Module 3
 * intake field with whether onboarding already collected it, the
 * registry source record, and a preview (masked for sensitive
 * fields). The consumer permits reuse per field; nothing is copied
 * until they do (POST /api/freeze/profile with `reuse`).
 */

import { NextResponse } from "next/server";
import { getSession } from "@/lib/onboarding/store";
import { buildPrefillPlan } from "@/lib/freeze/prefill";
import { freezeSessionRefusal, sessionIdFromQuery } from "@/lib/freeze/session";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const consumerId = params.get("consumerId");
  const sessionId = params.get("sessionId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  if (!sessionId) return badRequest("sessionId query parameter is required.");
  // Wave 3: the prefill plan belongs to the owning session's
  // consumer — an unknown session is a 404 and a session for
  // another consumer is a 403, the uniform freeze rule (previously
  // both were 400s).
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  const session = getSession(sessionId);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  return NextResponse.json({ fields: buildPrefillPlan(consumerId, session) });
});
