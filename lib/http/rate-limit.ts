/**
 * Per-IP rate limiting (FA-006).
 *
 * No route enforced any rate limit, so a caller could guess
 * low-entropy session ids or hammer the send-triggering endpoints
 * at full speed. This is a small in-memory fixed-window limiter —
 * one process-local bucket per (scope, client IP) — sized for a
 * single-instance Render service. It is abuse control, not a
 * distributed quota: a multi-instance deployment would need a
 * shared store, and the limits below are documented per route so
 * a future move can keep the same contract.
 *
 * Limits (per IP, per 60-second window):
 * - sessionMint (POST /api/onboarding/session): 10 — the same
 *   10/min the Growth OS signup enforces; minting is the cheapest
 *   way to manufacture bearer ids.
 * - cronTrigger (flush, reports-missing-check): 10 — the only
 *   legitimate callers are a 15-minute cron and one owning
 *   consumer; anything faster is abuse.
 * - upload: 30 — uploads are heavy (base64 JSON, model reads).
 * - sessionRead (GET /api/onboarding/session): 60 — the
 *   session-guessing surface; reads are cheap but enumerable.
 * - sensitiveWrite (audit/run, documents draft/escalate/respond):
 *   120 — generous for real flows (the wizard re-runs the audit
 *   on navigation), still a ceiling on enumeration.
 *
 * - leadCapture (POST /api/leads): 5 — one visitor signs up once;
 *   anything faster is list-stuffing.
 *
 * A 429 carries a Retry-After header. Tests reset the buckets
 * with __resetRateLimitsForTests() between cases; the limiter
 * reads no environment, so production and test share the code.
 */

import { NextResponse } from "next/server";

export const RATE_LIMITS = {
  sessionMint: { limit: 10, windowMs: 60_000 },
  cronTrigger: { limit: 10, windowMs: 60_000 },
  upload: { limit: 30, windowMs: 60_000 },
  sessionRead: { limit: 60, windowMs: 60_000 },
  sensitiveWrite: { limit: 120, windowMs: 60_000 },
  signIn: { limit: 10, windowMs: 60_000 },
  signInLink: { limit: 5, windowMs: 15 * 60_000 },
  leadCapture: { limit: 5, windowMs: 60_000 },
} as const;

export type RateLimitScope = keyof typeof RATE_LIMITS;

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/** Best-effort client IP: the first X-Forwarded-For hop (Render
 *  sets it), else X-Real-IP, else "unknown". All callers behind
 *  one egress share a bucket when no header is present — that is
 *  the conservative direction for an abuse control. */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const real = request.headers.get("x-real-ip");
  if (real?.trim()) return real.trim();
  return "unknown";
}

/**
 * Record one attempt against (scope, client IP). Returns null
 * when the attempt is allowed, or a 429 response when the window
 * is exhausted. Call it first in the handler, before any
 * authentication or data access, so a refused attempt costs the
 * caller a bucket slot but the server no work.
 */
export function checkRateLimit(
  request: Request,
  scope: RateLimitScope,
): NextResponse | null {
  const { limit, windowMs } = RATE_LIMITS[scope];
  const now = Date.now();
  const key = `${scope}:${clientIp(request)}`;
  const bucket = buckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return null;
  }
  if (bucket.count >= limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return NextResponse.json(
      { error: "Too many requests. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(retryAfterSeconds) } },
    );
  }
  bucket.count += 1;
  return null;
}

/** For tests: clear every bucket between cases. */
export function __resetRateLimitsForTests(): void {
  buckets.clear();
}
