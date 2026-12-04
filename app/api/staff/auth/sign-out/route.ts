/**
 * Staff sign-out — POST /api/staff/auth/sign-out.
 *
 * Invalidates the session token (the token stops working
 * immediately) and clears the `staff_session` cookie. Always
 * answers 200, signed in or not — sign-out must never fail
 * because a session already ended.
 */

import { NextResponse } from "next/server";
import { readStaffSessionToken } from "@/lib/staff/auth";
import { signOutStaff, STAFF_SESSION_COOKIE } from "@/lib/staff/accounts";
import { withJsonErrors } from "@/lib/http/json-handler";

export const POST = withJsonErrors(async function POST(request: Request) {
  signOutStaff(readStaffSessionToken(request));
  const res = NextResponse.json({ signedIn: false });
  res.headers.set(
    "Set-Cookie",
    `${STAFF_SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`,
  );
  return res;
});
