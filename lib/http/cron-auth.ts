/**
 * Cron / scheduled-job authentication (FA-004, FA-005).
 *
 * The notification flush and the reports-missing check were built
 * for a Render cron that was never scheduled, and left open: anyone
 * could POST and trigger real Twilio/SMTP sends. Both endpoints now
 * require the shared cron secret.
 *
 * The secret is the `CRON_SECRET` environment variable, set in the
 * Render dashboard (it is listed in render.yaml with sync: false,
 * so the value never lives in the repo). The caller sends it as
 * the `x-cron-secret` header, or as `Authorization: Bearer <secret>`.
 * Comparison is constant-time.
 *
 * Fail-closed: when CRON_SECRET is not configured the endpoint
 * refuses with 503 — it never falls back to unauthenticated
 * access, in any environment. The owner provisions the secret once
 * in Render; until then the endpoints stay shut and queued
 * notifications simply stay queued (nothing is dropped).
 *
 * The secret is read from process.env at call time (not import
 * time) so tests can set it per case.
 */

import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";

export const CRON_SECRET_ENV_VAR = "CRON_SECRET";

/** True when a cron secret is configured in this process. */
export function cronSecretConfigured(): boolean {
  const secret = process.env[CRON_SECRET_ENV_VAR];
  return typeof secret === "string" && secret.length > 0;
}

function secretsEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function presentedSecret(request: Request): string | null {
  const header = request.headers.get("x-cron-secret");
  if (header && header.length > 0) return header;
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) {
    const token = auth.slice("Bearer ".length).trim();
    if (token.length > 0) return token;
  }
  return null;
}

/**
 * Authorize a scheduled-job call. Returns null when the caller
 * presented the configured cron secret, or a refusal response:
 * 503 when no secret is configured at all (fail closed — the
 * endpoint stays shut until the owner provisions CRON_SECRET),
 * 403 when the presented secret is missing or wrong.
 */
export function requireCronAuth(request: Request): NextResponse | null {
  const expected = process.env[CRON_SECRET_ENV_VAR];
  if (typeof expected !== "string" || expected.length === 0) {
    return NextResponse.json(
      {
        error:
          "The scheduled-job secret (CRON_SECRET) is not configured, so this endpoint refuses every call. Set CRON_SECRET in the Render dashboard to enable it.",
      },
      { status: 503 },
    );
  }
  const presented = presentedSecret(request);
  if (!presented || !secretsEqual(presented, expected)) {
    return NextResponse.json(
      { error: "A valid cron secret is required to call this endpoint." },
      { status: 403 },
    );
  }
  return null;
}
