/**
 * Activity-log mirror — the Session 0 hash-chained audit log, persisted.
 *
 * Four modules keep their own in-memory hash-chained log (documents
 * engine, freeze engine, command-center store, staff store). Each log
 * is its own chain starting at GENESIS with entry ids `audit-1`,
 * `audit-2`, … — so the same entry id exists in four logs. The shared
 * `activity_log` table holds all four chains; the row id is the
 * deterministic uuid of "<log name>:<entry id>", and the app_id column
 * stores that same "<log name>:<entry id>" string so hydration can
 * route each row back to its log.
 *
 * The mirror is append-only in spirit: rows are upserted by their
 * deterministic id, so re-mirroring the same entry is idempotent, and
 * the app never updates or deletes an activity_log row.
 *
 * Routing on hydration uses the action name: every action string the
 * app logs belongs to exactly one log (see ACTIVITY_LOG_ACTIONS).
 * An entry whose action matches no known set is skipped with a
 * diagnostic rather than misrouted.
 */

import type { AuditEntry } from "@/lib/foundation/audit";
import { mirrorSnapshot, mirrorUpsert } from "./supabase-client";
import { consumerUuid, uuidFor } from "@/lib/foundation/uuid";

export type ActivityLogName = "documents" | "freeze" | "command-center" | "staff" | "onboarding";

export function isActivityLogName(value: unknown): value is ActivityLogName {
  return value === "documents" || value === "freeze" || value === "command-center" || value === "staff" || value === "onboarding";
}

/** Every action string each log writes. Keep in sync with the log()
 *  call sites in lib/documents/engine.ts, lib/freeze/engine.ts,
 *  lib/command-center/*.ts, and lib/staff/*.ts. */
export const ACTIVITY_LOG_ACTIONS: Record<ActivityLogName, ReadonlySet<string>> = {
  documents: new Set([
    "confirmation_set_created",
    "confirmation_answered",
    "track_b_offered",
    "documents_drafted",
    "document_opened",
    "document_signed",
    "mailing_authorized",
    "mailing_attempted",
    "mailing_recorded",
    "response_audited",
    // Forced Phase 1 (e): these three were logged by
    // lib/documents/engine.ts and mirrored, but never listed
    // here — hydration routed by action name, so every row
    // carrying one of them was skipped as "unknown action".
    // That drift is the root cause of the recurring "could not
    // be routed to a log" diagnostic.
    "document_regenerated",
    "document_removed",
    "tracking_log_opened",
  ]),
  freeze: new Set([
    "eligibility-assessed",
    "freeze-request-generated",
    "freeze-request-approved",
    "freeze-request-submitted",
    "freeze-confirmation-refused",
    "freeze-confirmed",
    "identity-protection-mode-opened",
    "freeze-profile-saved",
  ]),
  "command-center": new Set([
    "mail_received_recorded",
    "mail_received_resolved",
    "notification_fired",
    "notification_preferences_updated",
    "text_consent_granted",
    "text_consent_revoked_stop",
    "email_unsubscribed",
    // Forced Phase 1 (e): logged by flushQueuedNotifications
    // (lib/command-center/notifications.ts) on every flush, but
    // never listed here — same routing-drop root cause.
    "notification_flush",
  ]),
  staff: new Set([
    "two_person_release_set",
    "authority_added",
    "authority_verified",
    "authority_retired",
    "fixture_suite_run",
    "unmask_requested",
    "audit_trail_exported",
    "preference_override_refused",
    "legal_review_required",
    "item_released",
    "item_rejected",
    "document_redrafted",
    "item_held",
    "needs_human_task_resolved",
    "consumer_input_requested",
    "correction_recorded",
    // Forced Phase 1 (e): logged by the staff modules named in
    // parentheses, but never listed here — same routing-drop
    // root cause as the documents actions above.
    "bureau_address_verified", // lib/staff/addresses.ts
    "furnisher_address_recorded", // lib/staff/addresses.ts
    "walkthrough_step_updated", // lib/staff/admin.ts
    "agency_verification_recorded", // lib/staff/agency-history.ts
    "croa_checkpoint_recorded", // lib/staff/croa.ts
    "staff_message_sent", // lib/staff/messages.ts
    "item_assigned", // lib/staff/store.ts
    "notification_template_updated", // lib/staff/templates.ts
  ]),
  // Tier 4 (S1-17/S1-20): the onboarding completion handoffs and the
  // Stage A2 identity-intake step write here, one entry per handoff
  // naming its source and target record (I.9).
  onboarding: new Set([
    "onboarding_completed",
    "dispute_strategy_recorded",
    "documentation_checklist_recorded",
    "notification_preference_recorded",
    "case_manager_handoff_recorded",
    "communication_event_recorded",
    "stage_a2_opened",
    "identity_intake_completed",
    "case_team_message_received",
    // Forced Phase 1 (a): the erasure tombstone (see
    // lib/privacy/erasure.ts). Listed so the tombstone row
    // routes back to the onboarding log on hydration.
    "erasure_completed",
  ]),
};

export function activityLogNameForAction(action: string): ActivityLogName | null {
  for (const name of Object.keys(ACTIVITY_LOG_ACTIONS) as ActivityLogName[]) {
    if (ACTIVITY_LOG_ACTIONS[name].has(action)) return name;
  }
  return null;
}

/**
 * Route one activity_log row back to its log — Forced Phase 1 (e).
 *
 * ROOT CAUSE of the recurring "N entr(ies) could not be routed to
 * a log (unknown action or missing app_id)" diagnostic: hydration
 * routed purely by action name against ACTIVITY_LOG_ACTIONS, a
 * hand-maintained set that had drifted from the actual log()
 * call sites (document_regenerated, document_removed,
 * tracking_log_opened, notification_flush, and eight staff
 * actions were logged and mirrored but never listed). Every row
 * carrying one of those actions was silently skipped on every
 * restart, and the diagnostic counted them again each time.
 *
 * The fix is structural, not another list patch: the mirror
 * writes app_id as "<log name>:<entry id>" (see
 * mirrorActivityLog above), so the row carries its own log name.
 * Routing reads that prefix first — it is authoritative for every
 * row the mirror wrote, so a future action added to a log() call
 * site can no longer drop rows even before the map is updated.
 * The action map remains only as the fallback for rows whose
 * app_id is missing or malformed (e.g. rows written before the
 * app_id convention existed). A row with neither a usable prefix
 * nor a known action is still unroutable and returns null.
 */
export function activityLogNameForRow(row: Record<string, unknown>): ActivityLogName | null {
  const appId = row.app_id as string | undefined;
  if (typeof appId === "string" && appId.length > 0) {
    const sep = appId.indexOf(":");
    const prefix = sep >= 0 ? appId.slice(0, sep) : appId;
    if (isActivityLogName(prefix)) return prefix;
  }
  const action = row.action as string | undefined;
  if (typeof action === "string" && action.length > 0) {
    return activityLogNameForAction(action);
  }
  return null;
}

/** Mirror one audit-log entry to the shared activity_log table. */
export function mirrorActivityLog(logName: ActivityLogName, entry: AuditEntry): void {
  mirrorUpsert("activity_log", {
    id: uuidFor("activity_log", `${logName}:${entry.id}`),
    app_id: `${logName}:${entry.id}`,
    consumer_id: consumerUuid(entry.consumerId),
    actor: entry.actor,
    action: entry.action,
    source_record: entry.sourceRecord,
    target_record: entry.targetRecord,
    detail: entry.detail,
    previous_hash: entry.previousHash,
    hash: entry.hash,
    created_at: entry.createdAt,
  });
}

/** Mirror the whole log as a record_snapshots row (aggregate
 *  "activity_log", app_id = the log name). The typed rows above lose
 *  fidelity in one place: the entry hash covers the consumer APP id,
 *  but the typed row stores only the consumer uuid, and hydration
 *  resolves it back through the onboarding-profile index — an entry
 *  whose consumer has no profile row would come back with
 *  consumerId null and fail chain verification. The snapshot holds
 *  the exact entries (app ids and hashes intact), so hydration
 *  restores the chain exactly; typed rows remain the queryable
 *  mirror and the fallback when no snapshot exists. */
export function mirrorActivityLogSnapshot(logName: ActivityLogName, entries: AuditEntry[]): void {
  mirrorSnapshot("activity_log", logName, null, { entries });
}

/** Rebuild an AuditEntry from an activity_log row. The entry id and
 *  log name come from the row's app_id ("<log>:<entry id>"). The
 *  consumer app id is resolved through `resolveConsumer` (the
 *  onboarding-profile uuid index); entries whose consumer cannot be
 *  resolved keep consumerId null (they stay in the full trail, but
 *  per-consumer filters skip them).
 *
 *  created_at is canonicalized through Date → ISO: the entry hash
 *  covers createdAt as the string `new Date().toISOString()`
 *  produces ("...Z"), but PostgREST renders a timestamptz column
 *  with a numeric offset ("...+00:00") — same instant, different
 *  string, different hash. Without this step every typed row
 *  hydrated from live Postgres fails chain verification, and the
 *  failure only ever showed after a deploy, because the exact
 *  snapshot entries (JSON, strings intact) normally mask it
 *  (diagnostic fix round, 2026-11-22). A value that does not
 *  parse as a date is kept verbatim rather than dropped. */
export function activityLogEntryFromRow(
  row: Record<string, unknown>,
  resolveConsumer?: (consumerUuid: string) => string | undefined,
): AuditEntry | null {
  const appId = row.app_id as string | undefined;
  if (!appId) return null;
  const sep = appId.indexOf(":");
  const entryId = sep >= 0 ? appId.slice(sep + 1) : appId;
  const consumerUuidValue = row.consumer_id as string | undefined;
  const createdAtRaw = (row.created_at as string) ?? "";
  const createdAt = canonicalizeCreatedAt(createdAtRaw);
  return {
    id: entryId,
    consumerId: consumerUuidValue && resolveConsumer ? (resolveConsumer(consumerUuidValue) ?? null) : null,
    actor: (row.actor as string) ?? "",
    action: (row.action as string) ?? "",
    sourceRecord: (row.source_record as string | null) ?? null,
    targetRecord: (row.target_record as string | null) ?? null,
    detail: (row.detail as string) ?? "",
    createdAt,
    previousHash: (row.previous_hash as string) ?? "GENESIS",
    hash: (row.hash as string) ?? "",
  };
}

/** Render a stored timestamp in the exact form the hash was
 *  computed over: `new Date().toISOString()` ("...Z"). Postgres
 *  timestamptz round-trips the same instant as "...+00:00"; the
 *  parse + re-emit restores the original string (millisecond
 *  precision — appendAuditEntry always writes toISOString, which
 *  always carries milliseconds). Exported for snapshot repair
 *  (normalizeSnapshotEntry, below): snapshot entries must be
 *  canonicalized the same way typed rows are. */
export function canonicalizeCreatedAt(raw: string): string {
  if (!raw) return new Date().toISOString();
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toISOString();
}

/**
 * Repair one snapshot entry at hydration time (fix round 3,
 * 2026-11-22). The diagnostic round canonicalized createdAt on
 * TYPED rows and added a snapshot fallback, but it loaded the
 * snapshot VERBATIM — and a snapshot written from a pre-fix broken
 * load is poisoned forever: its entries carry createdAt in
 * PostgREST form ("...+00:00" instead of the "...Z" the hash was
 * computed over) and/or consumerId null (unresolvable at the
 * time), so they can never verify. Every later append re-mirrors
 * the broken log, so the poison survives every hydration and the
 * live error recurs with identical wording while the round's own
 * tests — which only ever built HEALTHY snapshots — pass.
 *
 * The repair applies the same two normalizations the typed-row
 * path already applies: canonicalize createdAt through Date →
 * ISO, and recover a null consumerId from the typed row for the
 * same entry id (the typed row stores the consumer uuid; the
 * profile index resolves it back to the app id). `repaired`
 * counts the fixes applied (0–2); the caller re-mirrors the
 * healed snapshot so the poison does not come back on the next
 * process start. A value that cannot be repaired (a genuinely
 * tampered detail, a consumer with no profile row) is left
 * alone — the caller then falls through to the typed rows or
 * reports the failure with the first broken entry id.
 */
export function normalizeSnapshotEntry(
  entry: AuditEntry,
  typedRow: Record<string, unknown> | undefined,
  resolveConsumer?: (consumerUuid: string) => string | undefined,
): { entry: AuditEntry; repaired: number } {
  let repaired = 0;
  let next = entry;
  const createdAt = canonicalizeCreatedAt(entry.createdAt);
  if (createdAt !== entry.createdAt) {
    next = { ...next, createdAt };
    repaired += 1;
  }
  if (next.consumerId === null && typedRow && resolveConsumer) {
    const consumerUuidValue = typedRow.consumer_id as string | undefined;
    const resolved = consumerUuidValue ? resolveConsumer(consumerUuidValue) : undefined;
    if (resolved !== undefined) {
      next = { ...next, consumerId: resolved };
      repaired += 1;
    }
  }
  return { entry: next, repaired };
}

/**
 * Order entries into hash-chain order (follow previousHash links from
 * GENESIS). Falls back to created_at order when the chain is broken
 * (e.g. rows written before a restart left a gap); the caller
 * verifies the chain afterwards and records a diagnostic if it fails.
 */
export function orderByHashChain(entries: AuditEntry[]): AuditEntry[] {
  const byPrevious = new Map<string, AuditEntry[]>();
  for (const entry of entries) {
    const list = byPrevious.get(entry.previousHash) ?? [];
    list.push(entry);
    byPrevious.set(entry.previousHash, list);
  }
  const ordered: AuditEntry[] = [];
  const seen = new Set<string>();
  let previous = "GENESIS";
  while (true) {
    const next = (byPrevious.get(previous) ?? []).find((e) => !seen.has(e.id));
    if (!next) break;
    ordered.push(next);
    seen.add(next.id);
    previous = next.hash;
  }
  // Any entries the chain walk missed (broken link) go after, in
  // created_at order.
  const remaining = entries.filter((e) => !seen.has(e.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return [...ordered, ...remaining];
}
