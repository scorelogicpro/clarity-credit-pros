/**
 * Command Center dashboard API — Master Prompt I.11, VI.5.
 *
 * GET /api/command-center/dashboard?consumerId=<id>&sessionId=<id> → the dashboard
 * snapshot: the single next best action, enforcement and protection
 * summaries, account-card group counts, and recent activity. Every
 * number is a count of stored records from Sessions 0–4; nothing is
 * invented, and empty sections say so plainly.
 *
 * Session ownership (D-S1, P0-1b): the session id is the ownership
 * check, the same mechanism as the document download route
 * (doc.consumerId !== session.consumerId → 403). A request with no
 * session id, an unknown session id, or a session for a different
 * consumer is refused with 403 and sees nothing — a bare
 * consumerId alone no longer opens anyone's dashboard.
 */

import { NextResponse } from "next/server";
import { ownsConsumerSession, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { assembleInput } from "@/lib/command-center/assemble";
import { buildDashboard } from "@/lib/command-center/orchestrator";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const consumerId = params.get("consumerId") ?? "";
  if (!consumerId) {
    return NextResponse.json({ error: "consumerId is required." }, { status: 400 });
  }
  if (!ownsConsumerSession(params.get("sessionId") ?? "", consumerId)) return sessionRefusedResponse();
  // The verified session id is the session for this dashboard
  // (defect 6, 2026-11-21): assembling from the registration map
  // alone reported "0 of 3 reports" for a consumer who had just
  // uploaded, because real sessions are never registered there.
  const snapshot = buildDashboard(assembleInput(consumerId, undefined, params.get("sessionId") ?? undefined));
  return NextResponse.json(snapshot);
});
