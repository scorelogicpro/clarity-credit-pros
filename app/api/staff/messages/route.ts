/**
 * Staff message-thread API — Master Prompt Part VII.3 (S6-22).
 *
 * GET /api/staff/messages?consumerId=<id> → the
 * consumer↔staff message thread for the case view. Refused with 403
 * until real staff sign-in exists (D-S1, P0-1) — the same interim
 * control as the mutations.
 * POST /api/staff/messages { consumerId, body } → the
 * staff reply, recorded with the staff member's ID and
 * audit-logged. Staff cannot post as the consumer.
 */

import { NextResponse } from "next/server";
import { listThread, postStaffMessage } from "@/lib/staff/messages";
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
    return NextResponse.json({ consumerId, messages: listThread(consumerId) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
});

export const POST = withJsonErrors(async function POST(request: Request) {
  // Staff sign-in (Phase 2, item 5): the actor comes from the
  // signed-in session, never from a staffId in the body. Refused
  // with 403 before any message is recorded.
  let staff: StaffMember;
  try {
    staff = requireAuthenticatedStaffSession(request);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
  await ensureHydrated();
  const body = await request.json().catch(() => ({}));
  if (!body.consumerId || !body.body) {
    return NextResponse.json({ error: "consumerId and body are required." }, { status: 400 });
  }
  try {
    requireStaff(staff);
    return NextResponse.json({ message: postStaffMessage(body.consumerId, staff, body.body) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
});
