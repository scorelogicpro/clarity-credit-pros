/**
 * First Look / missing-reports notification firing — Master Prompt
 * VI.2 step 9, VI.7 (Tier 4, S1-16).
 *
 * SERVER-ONLY: this module imports the notification engine, which
 * pulls in the SMTP client (Node `net`/`tls`). It must never be
 * imported by `lib/onboarding/upload.ts` or anything the client
 * bundle reaches — the pure triggers (interval, timing, due-check)
 * live in `lib/onboarding/first-look-notify.ts` instead. Callers:
 * the upload route, the extraction pipeline, and
 * `POST /api/onboarding/reports-missing-check` only.
 */

import { getOrDefaultPreferences } from "@/lib/command-center/preferences";
import {
  fireEventNotification,
  firstLookFoundNothing,
  scanStoredFirstLook,
} from "@/lib/command-center/notifications";
import { saveSession, type OnboardingSession } from "./store";
import { isReportsMissingReminderDue } from "./first-look-notify";

/**
 * Fire `first_look_ready` for a session whose scan is ready and has
 * not been announced yet. Returns true when a notification was
 * fired. Delivery addresses are resolved inside
 * fireEventNotification from the consumer's stored session contact
 * (P2-8); no address is passed here and nothing is guessed. The
 * channel comes from the onboarding update preference via the
 * stored preferences (or the defaults when none are stored yet).
 *
 * Empty read (defect 2, 2026-11-21): when the ready scan found
 * nothing at all — no accounts, inquiries, public records, or
 * items under review — the success message is NOT sent. The
 * `report_read_empty` alert goes out instead, with a re-upload
 * call to action, and `firstLookNotifiedAt` is NOT set: a later
 * read that finds accounts still announces itself.
 */
export async function maybeFireFirstLookReady(session: OnboardingSession): Promise<boolean> {
  if (session.firstLook?.status !== "ready") return false;
  if (session.firstLookNotifiedAt) return false;
  const prefs = getOrDefaultPreferences(session.consumerId, session.profile.update_preference);
  // Route on the send-time recount, not the stored payload
  // (defect 2, 2026-11-21): the stored payload can be a stale
  // zero snapshot while the rows hold real accounts. Routing on
  // it would send the empty-read alert for a read that found
  // accounts — or, once the alert refuses, send nothing at all.
  // "Nothing found" needs both to agree: a non-empty stored scan
  // with empty rows means the rows were never persisted on this
  // path, and the read still happened (Tier 4 S1-16).
  const fresh = scanStoredFirstLook(session);
  const freshEmpty = fresh.status === "ready" && firstLookFoundNothing(fresh.payload);
  const storedEmpty = firstLookFoundNothing(session.firstLook.payload);
  if (freshEmpty && storedEmpty) {
    const empty = await fireEventNotification({
      consumerId: session.consumerId,
      event: "report_read_empty",
      triggerRecord: session.id,
      prefs,
    });
    return empty.ok;
  }
  const result = await fireEventNotification({
    consumerId: session.consumerId,
    event: "first_look_ready",
    triggerRecord: session.id,
    prefs,
  });
  if (!result.ok) return false;
  session.firstLookNotifiedAt = new Date().toISOString();
  saveSession(session);
  return true;
}

/**
 * Fire `reports_still_missing` for one due session. Returns true
 * when a notification was fired. A session that is not due, or
 * whose fire is refused (e.g. all three reports arrived since the
 * check), returns false and records nothing.
 */
export async function fireReportsStillMissing(session: OnboardingSession, now: Date = new Date()): Promise<boolean> {
  if (!isReportsMissingReminderDue(session, now)) return false;
  const prefs = getOrDefaultPreferences(session.consumerId, session.profile.update_preference);
  const result = await fireEventNotification({
    consumerId: session.consumerId,
    event: "reports_still_missing",
    triggerRecord: session.id,
    prefs,
    now,
  });
  if (!result.ok) return false;
  session.reportsMissingReminderSentAt = new Date().toISOString();
  saveSession(session);
  return true;
}
