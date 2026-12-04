/**
 * Freeze dashboard API — Master Prompt Part IV Module 13 (Tier 5,
 * F-S4-18).
 *
 * GET ?consumerId= → the six computed dashboard counts, the
 * per-agency rows (as the Command Center assembler builds them,
 * with submission/confirmation detail and disclosure status), and
 * the relationship map summary. The Freeze Center renders its
 * counts header, agency cards, and relationship map from this.
 */

import { NextResponse } from "next/server";
import { buildFreezeRows } from "@/lib/command-center/assemble";
import { computeFreezeDashboard } from "@/lib/freeze/dashboard";
import { relationshipMapSummary } from "@/lib/freeze/relationships";
import { freezeSessionRefusal, sessionIdFromQuery } from "@/lib/freeze/session";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const consumerId = new URL(request.url).searchParams.get("consumerId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  // Wave 3: the dashboard rows belong to the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  const rows = buildFreezeRows(consumerId);
  return NextResponse.json({
    counts: computeFreezeDashboard({ rows }),
    rows,
    relationships: relationshipMapSummary(),
  });
});
