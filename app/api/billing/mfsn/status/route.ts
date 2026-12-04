/** POST /api/billing/mfsn/status { sessionId } → masked link status (no report data). */
import { NextResponse } from "next/server";
import { withJsonErrors } from "@/lib/http/json-handler";
import { loadSessionFor } from "@/lib/billing/mfsn-route";
import { membershipStatus } from "@/lib/billing/mfsn-membership";

export const POST = withJsonErrors(async function POST(request: Request) {
  const loaded = await loadSessionFor(request);
  if (loaded instanceof NextResponse) return loaded;
  return NextResponse.json({ status: membershipStatus(loaded.session) });
});
