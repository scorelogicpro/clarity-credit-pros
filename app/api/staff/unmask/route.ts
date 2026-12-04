/**
 * Staff unmask API — Master Prompt Part VII.6, I.7.
 *
 * POST /api/staff/unmask { consumerId, reason } → the
 * masked case view plus a note. Unmasking is a logged,
 * role-restricted action (compliance reviewer / administrator).
 * The local store holds last-four values only — full identifiers
 * live only in the vault — so there is nothing further to unmask
 * here, and the response says so plainly.
 */

import { NextResponse } from "next/server";
import { requestUnmask } from "@/lib/staff/cases";
import { requireAuthenticatedStaffSession } from "@/lib/staff/auth";
import type { StaffMember } from "@/lib/staff/types";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const POST = withJsonErrors(async function POST(request: Request) {
  // Staff sign-in (Phase 2, item 5): unmasking exposes unmasked
  // consumer identifiers, so the actor comes from the signed-in
  // session, never from a staffId in the body. Refused with 403
  // before any validation or data access.
  let staff: StaffMember;
  try {
    staff = requireAuthenticatedStaffSession(request);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
  await ensureHydrated();
  const body = await request.json().catch(() => ({}));
  if (!body.consumerId || !body.reason) {
    return NextResponse.json({ error: "consumerId and reason are required." }, { status: 400 });
  }
  try {
    return NextResponse.json(requestUnmask(body.consumerId, staff, body.reason));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
});
