/**
 * Staff queues API — Master Prompt Part VII.1.
 *
 * GET /api/staff/queues → the staff member's role
 * work lists (S6-09: one prioritized work list per role), built
 * only from real stored state in Sessions 0–5. Each row shows age,
 * a service-level timer, the consumer's goal and deadline, and the
 * assigned reviewer. Opening the queues also sweeps past-deadline
 * tracking rows into stored escalations (S6-05). Refused with 403
 * until real staff sign-in exists (D-S1, P0-1) — the same interim
 * control as the mutations — and the sweep does not run on a denied
 * request. FA-013: the owner-held staff token (STAFF_RELEASE_TOKEN)
 * opens this queue, so the owner can see the blocked items; the
 * console UI stays disabled and holds no token.
 */

import { NextResponse } from "next/server";
import { buildQueuesForRole, sweepPastDeadlineEscalations } from "@/lib/staff/queues";
import { getStaffMember } from "@/lib/staff/store";
import { requireStaff } from "@/lib/staff/guards";
import {
  STAFF_AUTH_UNAVAILABLE_MESSAGE,
  requireAuthenticatedStaffSession,
  requireStaffTokenAuth,
} from "@/lib/staff/auth";
import type { StaffMember } from "@/lib/staff/types";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request) {
  // Staff auth — merged (auth wave FA-013 + Phase 2 item 5): a
  // signed-in staff session OR the owner-held staff token opens
  // this queue; with neither, 403 and the deadline sweep does not
  // run. Session first (the real mechanism); token second (the
  // interim owner-tooling path). When no token is configured, a
  // caller with no session gets the sign-in message; when a token
  // IS configured and the caller presents a wrong one (or none),
  // the token refusal is returned.
  let staff: StaffMember | undefined;
  let tokenAuthorized = false;
  try {
    staff = requireAuthenticatedStaffSession(request);
  } catch (sessionError) {
    try {
      requireStaffTokenAuth(request);
      tokenAuthorized = true;
    } catch (tokenError) {
      const tokenMissing =
        (tokenError as Error).message === STAFF_AUTH_UNAVAILABLE_MESSAGE;
      const err = tokenMissing ? (sessionError as Error) : (tokenError as Error);
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
  }
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  try {
    if (tokenAuthorized) {
      // Token path: the actor is named by the query staffId,
      // exactly as the interim control did.
      staff = getStaffMember(params.get("staffId") ?? "");
    }
    staff = requireStaff(staff);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
  // S6-05: a deadline that passed silently still creates its
  // escalation — the sweep runs when the queue is opened, so the
  // escalation-ready queue a reviewer sees already carries it.
  sweepPastDeadlineEscalations();
  // S6-09: one prioritized work list per role.
  return NextResponse.json({ queues: buildQueuesForRole(staff.role) });
});
