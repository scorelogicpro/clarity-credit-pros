/**
 * Staff sign-in status — GET /api/staff/auth/status.
 *
 * { signedIn: true, staff } when the request carries a valid
 * staff session, { signedIn: false } otherwise. The console
 * calls this on load to decide whether to show the sign-in form
 * or the console. Never 403s — an unsigned-in answer is the
 * normal state, not an error.
 */

import { NextResponse } from "next/server";
import { getAuthenticatedStaffSession } from "@/lib/staff/auth";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request) {
  const staff = getAuthenticatedStaffSession(request);
  if (!staff) return NextResponse.json({ signedIn: false });
  return NextResponse.json({ signedIn: true, staff });
});
