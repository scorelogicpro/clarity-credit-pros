/**
 * Staff case view API — Master Prompt Part VII.3.
 *
 * GET /api/staff/case?consumerId=<id> → one consumer
 * on one screen: journey position on both tracks, account cards,
 * tracking log, documents and versions, mailings, freezes with
 * evidence, consent records, message thread, activity count.
 * Identifiers are masked by default (I.7). Refused with 403 until
 * real staff sign-in exists (D-S1, P0-1) — the same interim control
 * as the mutations.
 */

import { NextResponse } from "next/server";
import { buildCaseView } from "@/lib/staff/cases";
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
  if (!consumerId) {
    return NextResponse.json({ error: "consumerId is required." }, { status: 400 });
  }
  try {
    requireStaff(staff);
    return NextResponse.json(buildCaseView(consumerId, staff));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
});
