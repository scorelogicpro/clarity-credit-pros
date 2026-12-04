/**
 * First Look / missing-reports notification triggers — Master Prompt
 * II.2, VI.2 step 9, VI.7 (Tier 4, S1-16).
 *
 * This module is the PURE half: the configured interval, the VI.1
 * 90-second timing, and the due-check. It is imported by
 * `lib/onboarding/upload.ts`, which the client-side game-plan page
 * reaches through the audit import chain — so it must stay free of
 * the notification engine (`lib/command-center/notifications.ts`
 * pulls in the SMTP client, which uses Node's `net`/`tls` and
 * breaks the client bundle). The actual firing lives in
 * `lib/onboarding/first-look-fire.ts` (server-only: imported by
 * the upload route, the extraction pipeline, and the
 * reports-missing-check route only).
 *
 * - `first_look_ready` fires when a scan first becomes ready
 *   (`maybeFireFirstLookReady` in first-look-fire.ts), called from
 *   the upload route and the real-report extraction pipeline.
 *   One message per event: the session records
 *   `firstLookNotifiedAt`, and the notification store dedupes on
 *   the event key.
 * - `reports_still_missing` fires from
 *   `POST /api/onboarding/reports-missing-check`, which checks
 *   every session against the configured interval. There is NO
 *   automatic schedule in this repo: the endpoint must be called
 *   on a cadence (e.g. every 15 minutes, the same cadence as the
 *   notification flush) by whatever runs scheduled jobs. The
 *   endpoint is a no-op when nothing is due, and the schedule it
 *   needs is documented here and on the route — not claimed as
 *   automatic.
 *
 * Timing instrumentation for the VI.1 90-second target lives in
 * `recordFirstLookTiming` (called from `applyExtractionRows` and
 * the upload route's legacy path): first upload -> First Look
 * ready, in milliseconds, with whether it met the 90-second
 * target. It is a measurement, not a promise: when the read is
 * slower, onboarding continues and the card arrives by
 * notification, exactly as VI.1 requires.
 */

import { uploadProgress } from "./upload";
import type { OnboardingSession } from "./store";

/** The configured interval for the reports-still-missing reminder
 *  (VI.2 step 9: "a reminder goes out under VI.7 if reports are
 *  still missing after the configured interval"). 24 hours from the
 *  session's creation; an Administrator changes this one constant.
 *  A second reminder goes out only after another full interval. */
export const REPORTS_MISSING_REMINDER_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * Record the VI.1 90-second timing when a scan first becomes ready.
 * Set once: a second bureau's scan does not overwrite the first
 * ready time. `firstUploadAt` is the earliest upload record, or the
 * session's creation when the rows arrived without an upload record.
 */
export function recordFirstLookTiming(
  session: {
    firstLook: import("./first-look").FirstLookResult | null;
    uploadRecords: { uploadedAt: string }[];
    createdAt: string;
    firstLookTiming: import("./store").FirstLookTiming | null;
  },
  now: Date = new Date(),
): void {
  if (session.firstLook?.status !== "ready") return;
  if (session.firstLookTiming) return;
  const firstUploadAt =
    session.uploadRecords.length > 0
      ? session.uploadRecords.map((r) => r.uploadedAt).sort()[0]
      : session.createdAt;
  const readyMs = Math.max(0, now.getTime() - new Date(firstUploadAt).getTime());
  session.firstLookTiming = {
    firstUploadAt,
    readyAt: now.toISOString(),
    readyMs,
    within90s: readyMs <= 90000,
  };
}

/**
 * Is the reports-still-missing reminder due for this session?
 * Due when reports are still missing, the configured interval has
 * passed since the session was created, and no reminder has been
 * sent (or a full interval has passed since the last one).
 */
export function isReportsMissingReminderDue(session: OnboardingSession, now: Date = new Date()): boolean {
  const progress = uploadProgress(session);
  if (progress.uploaded >= progress.total) return false;
  const elapsed = now.getTime() - new Date(session.createdAt).getTime();
  if (elapsed < REPORTS_MISSING_REMINDER_INTERVAL_MS) return false;
  if (!session.reportsMissingReminderSentAt) return true;
  return now.getTime() - new Date(session.reportsMissingReminderSentAt).getTime() >= REPORTS_MISSING_REMINDER_INTERVAL_MS;
}
