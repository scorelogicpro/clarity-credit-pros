/**
 * POST /api/billing/mfsn/refresh { sessionId } → { status, ingest }
 * Re-pulls all three bureaus for the next dispute round. Reports MFSN
 * reports as unchanged (same report id) are not re-read.
 */
import { NextResponse } from "next/server";
import { withJsonErrors } from "@/lib/http/json-handler";
import { loadSessionFor } from "@/lib/billing/mfsn-route";
import { membershipStatus, refreshReports } from "@/lib/billing/mfsn-membership";

export const POST = withJsonErrors(async function POST(request: Request) {
  const loaded = await loadSessionFor(request);
  if (loaded instanceof NextResponse) return loaded;
  const r = await refreshReports(loaded.session);
  if (!r.ok) return NextResponse.json({ error: r.message, code: r.code, status: membershipStatus(loaded.session) }, { status: r.status });
  return NextResponse.json({ status: membershipStatus(loaded.session), ingest: r.ingest });
});
