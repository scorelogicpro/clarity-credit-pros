/**
 * Staff compliance view API — Master Prompt Part VII.4.
 *
 * GET /api/staff/compliance → gate failures by type
 * and over time, retired-claims hits, § 1022.43 checks, CROA
 * checkpoints, consent defects, and the notification log with its
 * consent basis. Refused with 403 until real staff sign-in exists
 * (D-S1, P0-1) — the same interim control as the mutations.
 * POST /api/staff/compliance { consumerId } → the
 * consumer's audit-trail export, with full identifiers excluded.
 */

import { NextResponse } from "next/server";
import { buildComplianceView, exportConsumerAuditTrail } from "@/lib/staff/compliance";
import { recordCroaCheckpoint } from "@/lib/staff/croa";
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
  try {
    requireStaff(staff);
    return NextResponse.json(buildComplianceView());
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
});

export const POST = withJsonErrors(async function POST(request: Request) {
  // Staff sign-in (Phase 2, item 5): the actor comes from the
  // signed-in session, never from a staffId in the body. The
  // export hands out a consumer's audit trail, so it stays behind
  // the same control as the mutations. Refused with 403 before
  // any validation or data access.
  let staff: StaffMember;
  try {
    staff = requireAuthenticatedStaffSession(request);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
  await ensureHydrated();
  const body = await request.json().catch(() => ({}));
  try {
    requireStaff(staff);
    // S6-27: record one CROA checkpoint for a consumer.
    if (body.action === "record_croa") {
      if (!body.consumerId) return NextResponse.json({ error: "consumerId is required." }, { status: 400 });
      return NextResponse.json({
        record: recordCroaCheckpoint({
          consumerId: body.consumerId,
          checkpoint: body.checkpoint,
          detail: body.detail ?? "",
          staff: staff,
        }),
      });
    }
    if (!body.consumerId) {
      return NextResponse.json({ error: "consumerId is required." }, { status: 400 });
    }
    const exported = exportConsumerAuditTrail(body.consumerId, staff);
    return NextResponse.json({ export: exported });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
});
