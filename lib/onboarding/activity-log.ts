/**
 * Onboarding activity log — Master Prompt I.9, II.6 (Tier 4, S1-17).
 *
 * Every onboarding handoff writes an activity-log entry naming the
 * source record and the target record. Before this tier there was no
 * appendAuditEntry call anywhere in the onboarding flow; this module
 * is the onboarding flow's log, following the freeze engine's
 * pattern: a hash-chained in-process log mirrored to the shared
 * `activity_log` table (log name "onboarding") and to a
 * whole-log snapshot row.
 */

import { appendAuditEntry, verifyAuditChain, type AuditEntry } from "@/lib/foundation/audit";
import { mirrorActivityLog, mirrorActivityLogSnapshot } from "@/lib/integrations/activity-log";

let activityLog: AuditEntry[] = [];

export function logOnboardingActivity(
  input: Omit<AuditEntry, "id" | "createdAt" | "previousHash" | "hash">,
): void {
  activityLog = appendAuditEntry(activityLog, input);
  mirrorActivityLog("onboarding", activityLog[activityLog.length - 1]);
  mirrorActivityLogSnapshot("onboarding", activityLog);
}

export function getOnboardingActivityLog(): AuditEntry[] {
  return activityLog;
}

export function verifyOnboardingActivityLog(): boolean {
  return verifyAuditChain(activityLog);
}

/** Hydration: replace the in-memory log with entries loaded from Postgres (chain order). */
export function __loadOnboardingActivityLog(entries: AuditEntry[]): void {
  activityLog = entries;
}

/** For tests: clear the local-only log between cases. */
export function __clearOnboardingActivityLogForTests(): void {
  activityLog = [];
}
