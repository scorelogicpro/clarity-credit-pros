import { NextResponse } from "next/server";
import {
  getAnthropicStatus,
  getIntegrationStatus,
  getPersistenceStatusAsync,
  logAnthropicKeyExpiryAlertOnce,
} from "@/lib/integrations/status";
import { withJsonErrors } from "@/lib/http/json-handler";
import { getAuthenticatedStaffSession, requireStaffTokenAuth } from "@/lib/staff/auth";

/** Full diagnostics name env vars, webhook routes and cookie names,
 *  so they go only to signed-in staff or the owner's staff token.
 *  Everyone else gets the one fact the public app reads: whether
 *  LetterStream mail is available (app/documents/page.tsx). */
function isStaffRequest(request: Request): boolean {
  if (getAuthenticatedStaffSession(request)) return true;
  try {
    requireStaffTokenAuth(request);
    return true;
  } catch {
    return false;
  }
}

/** This route must run on every request. Without this, Next.js
 *  statically prerenders the GET handler at build time and the
 *  response is frozen: the anthropic diagnostics (callsAttempted,
 *  failures, lastCallMs) and the persistence state would always show
 *  their build-time values (0 / null) no matter what the live process
 *  recorded. That is exactly what hid the model-call failures: the
 *  step route recorded them, but /api/status served a build-time
 *  snapshot. POST handlers are always dynamic; GET handlers are not. */
export const dynamic = "force-dynamic";

export const GET = withJsonErrors(async function GET(request: Request) {
  // Startup key-expiry alert (Phase 3): one console.warn per
  // process when the Anthropic key is expiring or expired.
  logAnthropicKeyExpiryAlertOnce();
  if (!isStaffRequest(request)) {
    const letterStream = getIntegrationStatus().find((i) => i.name.startsWith("LetterStream"));
    return NextResponse.json(
      { integrations: letterStream ? [{ name: letterStream.name, state: letterStream.state }] : [] },
      { headers: { "x-robots-tag": "noindex" } },
    );
  }
  return NextResponse.json({
    session: "0-foundation",
    integrations: getIntegrationStatus(),
    // Async on purpose: the first call in this process runs the
    // one-shot live probe (real Postgres SELECT + vault decrypt
    // round-trip) and the response labels the mode live-verified
    // only when both round-trips actually succeeded (audit E-02).
    // Later calls reuse the cached probe outcome.
    persistence: await getPersistenceStatusAsync(),
    anthropic: getAnthropicStatus(),
    billing: "OFF — paid enrollment stays off until counsel approves (CR-01)",
  });
});
