/**
 * Staff administration API — Master Prompt Part VII.5.
 *
 * GET /api/staff/admin → the admin view (legal
 * library, agency intelligence, walkthrough content, recipient
 * addresses, notification templates, fixture runner, roles).
 * Refused with 403 until real staff sign-in exists (D-S1, P0-1) —
 * the same interim control as the mutations.
 * POST /api/staff/admin { action, ... } → administrator
 * actions: add_authority, verify_authority, retire_authority,
 * two_person (enable/disable two-person release), run_fixtures,
 * edit_walkthrough, record_agency_verification,
 * verify_bureau_address, add_furnisher_address,
 * edit_notification_template.
 */

import { NextResponse } from "next/server";
import {
  addAuthority,
  addFurnisherAddress,
  buildAdminView,
  editNotificationTemplate,
  editWalkthroughStep,
  recordAgencyVerificationEvent,
  retireAuthority,
  runFixtureSuite,
  verifyAuthority,
  verifyBureauAddress,
} from "@/lib/staff/admin";
import { setTwoPersonRelease } from "@/lib/staff/store";
import { requireStaff } from "@/lib/staff/guards";
import { requireAuthenticatedStaffSession } from "@/lib/staff/auth";
import type { StaffMember } from "@/lib/staff/types";
import { requireCapability } from "@/lib/staff/permissions";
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
    requireCapability(staff.role, "administer");
    return NextResponse.json(buildAdminView());
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
});

export const POST = withJsonErrors(async function POST(request: Request) {
  // Staff sign-in (Phase 2, item 5): the actor comes from the
  // signed-in session, never from a staffId in the body. Refused
  // with 403 before any validation or admin action runs.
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
    requireCapability(staff.role, "administer");
    switch (body.action) {
      case "add_authority":
        return NextResponse.json({
          authority: addAuthority(
            {
              id: body.id,
              kind: body.kind,
              citation: body.citation,
              substance: body.substance,
              binds: body.binds,
              source: body.source ?? "Staff console",
            },
            staff,
          ),
        });
      case "verify_authority":
        return NextResponse.json({ authority: verifyAuthority(body.id, staff, body.verificationDate ?? new Date().toISOString().slice(0, 10)) });
      case "retire_authority":
        return NextResponse.json({ authority: retireAuthority(body.id, staff, body.reason ?? "") });
      case "two_person":
        return NextResponse.json({ settings: setTwoPersonRelease(Boolean(body.enabled), staff.id) });
      case "run_fixtures":
        return NextResponse.json(runFixtureSuite(Boolean(body.reviewerConfirmed)));
      case "edit_walkthrough":
        return NextResponse.json({
          step: editWalkthroughStep(Number(body.index), {
            title: body.title,
            body: body.body,
            verificationSource: body.verificationSource,
            lastVerified: body.lastVerified,
          }, staff),
        });
      case "record_agency_verification":
        return NextResponse.json({
          event: recordAgencyVerificationEvent({
            agencyId: body.agencyId,
            date: body.date,
            source: body.source,
            outcome: body.outcome,
            fields: Array.isArray(body.fields) ? body.fields : [],
          }, staff),
        });
      case "verify_bureau_address":
        return NextResponse.json({
          address: verifyBureauAddress({ bureau: body.bureau, verificationDate: body.verificationDate, source: body.source }, staff),
        });
      case "add_furnisher_address":
        return NextResponse.json({
          address: addFurnisherAddress({ name: body.name, address: body.address, source: body.source, verificationDate: body.verificationDate ?? null }, staff),
        });
      case "edit_notification_template":
        return NextResponse.json({
          template: editNotificationTemplate({ eventKind: body.eventKind, body: body.body, preview: body.preview }, staff),
        });
      default:
        return NextResponse.json({ error: `Unknown action "${body.action}".` }, { status: 400 });
    }
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
});
