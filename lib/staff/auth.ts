import { timingSafeEqual } from "crypto";

/**
 * Staff sign-in — Phase 2, item 5 (replaces the interim control).
 *
 * Real staff sign-in is built now (lib/staff/accounts.ts): each
 * staff member has their own email + password account, signs in
 * for a 12-hour session, and every staff route reads the actor
 * from that session — never from a `staffId` query parameter or
 * POST body, so a caller can no longer act as someone else by
 * passing an id. The four synthetic test identities in the console
 * picker (STAFF_MEMBERS) are not accounts and can never sign in.
 *
 * The gate is fail-closed: no session token, an unknown token, or
 * an expired token throws, and the route answers 403 before any
 * validation, data access, or side effect. With no staff accounts
 * at all, nobody can sign in — provisioning the first account is
 * the owner's single action (scripts/provision-staff.mjs).
 *
 * The message is plain words on purpose — it is shown to staff
 * and returned by the API, so it must make sense without any
 * context.
 */

import { getStaffSession, STAFF_SESSION_COOKIE } from "./accounts";
import type { StaffMember } from "./types";

export const STAFF_SIGN_IN_REQUIRED_MESSAGE =
  "Staff sign-in is required — sign in with your own staff email and password. " +
  "No staff account is signed in, so no staff record is shown and no staff action runs.";

export { STAFF_SESSION_COOKIE };

/**
 * Read the staff session token from a request: the
 * `staff_session` HttpOnly cookie first, then an
 * `Authorization: Bearer <token>` header.
 */
export function readStaffSessionToken(request: Request): string | null {
  const cookie = request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === STAFF_SESSION_COOKIE) return decodeURIComponent(rest.join("="));
  }
  const auth = request.headers.get("authorization") ?? "";
  const bearer = auth.match(/^Bearer\s+(.+)$/i);
  if (bearer) return bearer[1].trim();
  return null;
}

/** The signed-in staff member for this request, or null. */
export function getAuthenticatedStaffSession(request: Request): StaffMember | null {
  return getStaffSession(readStaffSessionToken(request)) ?? null;
}

/**
 * Return the signed-in staff member, or throw the plain-words
 * 403 message. Call it first in every /api/staff/* handler,
 * before any body validation, identity lookup, or data access,
 * so an unauthenticated request is refused before it can read
 * or change anything.
 */
export function requireAuthenticatedStaffSession(request: Request): StaffMember {
  const staff = getAuthenticatedStaffSession(request);
  if (!staff) throw new Error(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  return staff;
}

// ---------------------------------------------------------------------------
// Staff token auth (FA-013) — the grantable release path.
//
// The interim control above made review-queue releases ungrantable:
// a gated letter could never leave, because the only release path
// (POST /api/staff/decisions) was 403-locked for everyone. Real
// staff sign-in still does not exist, so this is not sign-in — it
// is a single owner-held shared secret that authorizes staff
// actions from the owner's tooling until sign-in lands.
//
// The secret is the `STAFF_RELEASE_TOKEN` environment variable, set
// in the Render dashboard (listed in render.yaml with sync: false,
// so the value never lives in the repo). The caller sends it as the
// `x-staff-token` header, or as `Authorization: Bearer <token>`.
// Comparison is constant-time. The token authenticates the CALLER
// as staff; the staffId in the request body still names which staff
// identity the decision is logged under, and the role checks
// (requireCapability) still apply — a case manager still cannot
// release, and the two-person rule still applies.
//
// Fail-closed, in the same words as the interim control: when no
// token is configured, requireStaffTokenAuth throws
// STAFF_AUTH_UNAVAILABLE_MESSAGE, so every endpoint that uses it
// behaves exactly as it did before the token existed. A missing or
// wrong token is a different refusal (the token exists, the caller
// did not present it), so the owner can tell the two apart.
//
// Only the release path uses this today: POST /api/staff/decisions
// (grant a release, reject, hold, correct, resolve) and GET
// /api/staff/queues (the owner-visible queue of blocked items).
// Every other /api/staff/* endpoint keeps the interim control.
// The staff console UI stays disabled — it holds no token — so
// releases are granted from the owner's tooling, never from a
// browser picker. When real staff sign-in lands, this function is
// replaced by it and the token is retired.
// ---------------------------------------------------------------------------

export const STAFF_RELEASE_TOKEN_ENV_VAR = "STAFF_RELEASE_TOKEN";

export const STAFF_AUTH_UNAVAILABLE_MESSAGE =
  "Staff actions are disabled — real staff sign-in has not been built yet, so nobody is signed in as a staff member. " +
  "The names in the picker are test identities, not logins.";

export const STAFF_TOKEN_UNAUTHORIZED_MESSAGE =
  "A staff token is required to act as staff. The token is set in the Render dashboard (STAFF_RELEASE_TOKEN); send it as the x-staff-token header.";

function staffSecretsEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Authorize a staff call with the owner-held token. Throws
 * STAFF_AUTH_UNAVAILABLE_MESSAGE when no token is configured
 * (the interim control: nothing can be granted yet), and
 * STAFF_TOKEN_UNAUTHORIZED_MESSAGE when the token is configured
 * but the caller did not present it. Returns normally only when
 * the presented token matches. Call it first in the handler,
 * before any body validation, identity lookup, or data access.
 */
export function requireStaffTokenAuth(request: Request): void {
  const expected = process.env[STAFF_RELEASE_TOKEN_ENV_VAR];
  if (typeof expected !== "string" || expected.length === 0) {
    throw new Error(STAFF_AUTH_UNAVAILABLE_MESSAGE);
  }
  const header = request.headers.get("x-staff-token");
  const auth = request.headers.get("authorization");
  const presented =
    (header && header.length > 0 ? header : null) ??
    (auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length).trim() : "") ??
    "";
  if (!presented || !staffSecretsEqual(presented, expected)) {
    throw new Error(STAFF_TOKEN_UNAUTHORIZED_MESSAGE);
  }
}
