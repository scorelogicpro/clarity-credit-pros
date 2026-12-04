/**
 * Staff sign-in — POST /api/staff/auth/sign-in.
 *
 * Body: { email, password }. On success sets the `staff_session`
 * HttpOnly cookie (12-hour session, SameSite=Lax, Secure in
 * production) and returns the signed-in staff member (id, name,
 * role, email — never a password hash). On failure the answer is
 * always the same generic message, whether the email exists or
 * not, so a caller can never tell which — no existence leak.
 * Rate limiting is the platform's (Render) — there is no
 * per-account lockout yet; a failed sign-in is logged only as a
 * count in /api/status, never with the email or password.
 *
 * Staff only. Customer session-based identity is unchanged and
 * never touches this route.
 */

import { NextResponse } from "next/server";
import { signInStaff, STAFF_SESSION_COOKIE, STAFF_SESSION_TTL_MS } from "@/lib/staff/accounts";
import { withJsonErrors } from "@/lib/http/json-handler";

const GENERIC_FAILURE = "Invalid email or password.";

function sessionCookie(token: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${STAFF_SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${Math.floor(STAFF_SESSION_TTL_MS / 1000)}; SameSite=Lax${secure}`;
}

export const POST = withJsonErrors(async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const email = typeof body.email === "string" ? body.email : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password) {
    return NextResponse.json({ error: GENERIC_FAILURE }, { status: 401 });
  }
  const signedIn = signInStaff(email, password);
  if (!signedIn) {
    return NextResponse.json({ error: GENERIC_FAILURE }, { status: 401 });
  }
  const res = NextResponse.json({ staff: signedIn.staff });
  res.headers.set("Set-Cookie", sessionCookie(signedIn.token));
  return res;
});
