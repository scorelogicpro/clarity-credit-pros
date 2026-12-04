/**
 * POST /api/billing/mfsn/disconnect { sessionId } → { status }
 * Ends Clarity's access to the membership and the plan here. The
 * MyFreeScoreNow membership itself is cancelled with MyFreeScoreNow.
 */
import { NextResponse } from "next/server";
import { withJsonErrors } from "@/lib/http/json-handler";
import { loadSessionFor } from "@/lib/billing/mfsn-route";
import { disconnectMembership, membershipStatus } from "@/lib/billing/mfsn-membership";

export const POST = withJsonErrors(async function POST(request: Request) {
  const loaded = await loadSessionFor(request);
  if (loaded instanceof NextResponse) return loaded;
  disconnectMembership(loaded.session);
  return NextResponse.json({ status: membershipStatus(loaded.session) });
});
