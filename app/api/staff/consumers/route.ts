/**
 * Staff consumers API — Master Prompt Part VII.3.
 *
 * GET /api/staff/consumers → the consumers with stored
 * records, masked (last four only). Staff see masked identifiers by
 * default (I.7); there is no unmasking here — unmasking is a logged,
 * role-restricted action on the case view. Refused with 403 until
 * real staff sign-in exists (D-S1, P0-1) — the same interim control
 * as the mutations.
 */

import { NextResponse } from "next/server";
import { listAudits } from "@/lib/audit/store";
import { listDocuments } from "@/lib/documents/store";
import { listSessions } from "@/lib/onboarding/store";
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
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
  // Page-run audits (persist: false, see /api/audit/run) are not
  // attached to any consumer: their ephemeral "page-run-…" ids are
  // not consumers and must not appear here as "Unknown consumer".
  const ids = new Set<string>([
    ...listSessions().map((s) => s.consumerId),
    ...listAudits().map((r) => r.consumerId),
    ...listDocuments().map((d) => d.consumerId),
  ].filter((id) => !id.startsWith("page-run-")));
  const consumers = [...ids].sort().map((consumerId) => {
    const session = listSessions().find((s) => s.consumerId === consumerId);
    const doc = listDocuments().find((d) => d.consumerId === consumerId);
    return {
      consumerId,
      legalName: doc?.consumer.legalName ?? "Unknown consumer",
      ssnLastFourMasked: doc ? `•••-••-${doc.consumer.ssnLastFour}` : "•••-••-••••",
      goal: session?.profile.goal_summary || session?.profile.goal_category || "unknown",
      onboardingCompleted: session?.completed ?? false,
    };
  });
  return NextResponse.json({ consumers });
});
