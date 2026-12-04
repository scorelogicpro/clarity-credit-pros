/**
 * Reports-still-missing check — Master Prompt VI.2 step 9, VI.7
 * (Tier 4, S1-16).
 *
 * POST /api/onboarding/reports-missing-check → { checked, fired, stillDue }
 *
 * Checks every onboarding session against the configured interval
 * (REPORTS_MISSING_REMINDER_INTERVAL_MS — 24 hours from the
 * session's creation) and fires `reports_still_missing` for each
 * due session (reports still missing, interval passed, no reminder
 * sent — or a full interval since the last one). One message per
 * event: firing is idempotent per interval, and a session whose
 * reports have all arrived is never reminded.
 *
 * SCHEDULING — there is NO automatic schedule in this repo. Call
 * this endpoint on a cadence that covers the reminder — e.g. every
 * 15 minutes, the same cadence as the notification flush
 * (POST /api/command-center/notifications/flush). The endpoint is
 * a no-op when nothing is due. No automatic schedule is claimed.
 *
 * Auth (FA-005): this endpoint iterates ALL sessions and fires
 * reminders, so it is a mass-send trigger. It accepts only the
 * Render cron, presenting the CRON_SECRET shared secret as the
 * x-cron-secret header (or Authorization: Bearer) — see
 * lib/http/cron-auth.ts. Without the secret the call is refused
 * with 403; when no secret is configured at all the endpoint
 * refuses every call with 503 (fail closed) until the owner sets
 * CRON_SECRET in Render. There is no per-consumer session path
 * here: one call covers every session, so no single consumer's
 * session can authorize it.
 *
 * Clock (FA-005): the check runs on server time only. A
 * caller-supplied `now` is refused with 400 — the old code
 * honoured it, so forging a future date made every session "due"
 * at once. Expired or revoked sessions are skipped, never
 * reminded.
 *
 * Rate limiting (FA-006): 10 calls per IP per minute.
 */

import { NextResponse } from "next/server";
import { isSessionExpired, listSessions } from "@/lib/onboarding/store";
import { fireReportsStillMissing } from "@/lib/onboarding/first-look-fire";
import { isReportsMissingReminderDue } from "@/lib/onboarding/first-look-notify";
import { requireCronAuth } from "@/lib/http/cron-auth";
import { checkRateLimit } from "@/lib/http/rate-limit";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const POST = withJsonErrors(async function POST(request: Request) {
  const limited = checkRateLimit(request, "cronTrigger");
  if (limited) return limited;
  await ensureHydrated();
  const body = (await request.json().catch(() => null)) as { now?: unknown } | null;
  // Server time only: a caller-supplied clock makes every session
  // "due" at once, so its presence is a 400, never a value to honour.
  if (body?.now !== undefined && body.now !== null) {
    return NextResponse.json(
      { error: "The check time is set by the server; a caller-supplied \"now\" is not accepted." },
      { status: 400 },
    );
  }
  const auth = requireCronAuth(request);
  if (auth) return auth;
  const now = new Date();
  const sessions = listSessions().filter((s) => !s.revokedAt && !isSessionExpired(s, now));
  let fired = 0;
  let stillDue = 0;
  for (const session of sessions) {
    const wasFired = await fireReportsStillMissing(session, now);
    if (wasFired) fired += 1;
  }
  for (const session of sessions) {
    if (isReportsMissingReminderDue(session, now)) stillDue += 1;
  }
  return NextResponse.json({ checked: sessions.length, fired, stillDue });
});
