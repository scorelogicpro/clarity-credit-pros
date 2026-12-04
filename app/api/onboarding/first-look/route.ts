/**
 * First Look API — Master Prompt VI.1.
 *
 * GET ?sessionId= — re-run the First Look scanner over the session's
 * stored extraction rows and return the result. When no extraction
 * rows exist, the result is PENDING: no placeholder counts are shown,
 * and the card says the first look is being prepared.
 */

import { NextResponse } from "next/server";
import { getSession, saveSession } from "@/lib/onboarding/store";
import { rescanFirstLook } from "@/lib/onboarding/upload";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const session = getSession(new URL(request.url).searchParams.get("sessionId") ?? "");
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  // The shared scan (rescanFirstLook): reports received come from
  // the bureaus actually read, never from slot status, and a read
  // still in flight leaves the scan PENDING (defects 1 and 2,
  // 2026-11-21).
  rescanFirstLook(session);
  saveSession(session);
  return NextResponse.json({ firstLook: session.firstLook });
});
