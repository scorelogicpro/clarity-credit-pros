import { NextResponse } from "next/server";
import { getSession } from "@/lib/onboarding/store";
import { assembleInput } from "@/lib/command-center/assemble";
import { buildJourney } from "@/lib/journey/stages";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

/**
 * GET /api/journey?sessionId=… — the consumer's workflow progress,
 * computed from real records (lib/journey/stages). The session id is
 * the credential: an unknown id gets 404 and no data.
 */
export const dynamic = "force-dynamic";

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const sessionId = new URL(request.url).searchParams.get("sessionId") ?? "";
  const session = sessionId ? getSession(sessionId) : undefined;
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const journey = buildJourney(assembleInput(session.consumerId, undefined, sessionId), sessionId);
  return NextResponse.json(journey, { headers: { "Cache-Control": "no-store" } });
});
