/**
 * Staff read-only consumer-screen API — Master Prompt Part VII.3
 * (S6-24).
 *
 * GET /api/staff/consumer-screen?consumerId=<id> →
 * the consumer's Command Center rendered read-only, with no
 * actions enabled. Staff cannot act from it. Refused with 403
 * until real staff sign-in exists (D-S1, P0-1) — the same interim
 * control as the mutations.
 */

import { NextResponse } from "next/server";
import { buildConsumerScreenView } from "@/lib/staff/cases";
import { requireStaff } from "@/lib/staff/guards";
import { requireAuthenticatedStaffSession } from "@/lib/staff/auth";
import type { StaffMember } from "@/lib/staff/types";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request) {
  // Staff sign-in (Phase 2, item 5): the actor comes from the
  // signed-in session, never from a staffId parameter — a caller
  // must not be able to act as someone else by passing an id.
  // Refused with 403 before any validation or data access.
  let staff: StaffMember;
  try {
    staff = requireAuthenticatedStaffSession(request);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const consumerId = params.get("consumerId") ?? "";
  if (!consumerId) return NextResponse.json({ error: "consumerId is required." }, { status: 400 });
  try {
    requireStaff(staff);
    return NextResponse.json(buildConsumerScreenView(consumerId, staff));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
});
