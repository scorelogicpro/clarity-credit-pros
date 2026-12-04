/**
 * Staff store — Master Prompt I.6 (review_queue, review_decisions),
 * VII.
 *
 * Persistence is Postgres (Supabase) with an in-memory fallback.
 * Every mutation mirrors to its typed table — review_queue (the FK
 * parent, created on demand), review_decisions, staff_legal_review_outcomes,
 * staff_assignments, staff_unmask_events, staff_release_settings — plus
 * a whole-record snapshot row. When Supabase is not configured the
 * mirror is a no-op and this store behaves exactly as the Session 6
 * in-memory store. Nothing here is presented as persisted to a
 * database unless the repository reports postgres mode.
 *
 * Typed-row notes:
 * - review_decisions.decision only allows ('released','rejected')
 *   (migration 0001 check). Decisions of kind 'held' and
 *   'correction_recorded' are snapshot-only — they never reach the
 *   typed table, and the typed rebuild recovers only released /
 *   rejected decisions.
 * - DocumentReviewRecord has no table: document reviews are
 *   snapshot-only (aggregate "document_reviews").
 * - staff_members are the four synthetic identities (STAFF_MEMBERS);
 *   they are seeded into the table by hydration, not mirrored from
 *   here — there is no staff-creation path in the app yet.
 * - staff_input_requests is NOT written: a staff input request
 *   creates a confirmation card (mirrored by the documents store)
 *   and a staff activity-log entry; there is no StaffInputRequest
 *   record in the app to persist.
 * - staff_release_settings.slaHours has no typed column home; it
 *   lives in the snapshot only.
 *
 * Staff actions write to the Session 0 hash-chained activity log via
 * logStaffActivity — the log is the audit trail, not this store.
 * Nothing here is presented as persisted to a database.
 */

import { appendAuditEntry, verifyAuditChain, type AuditEntry } from "@/lib/foundation/audit";
import type {
  DocumentReviewRecord,
  DocumentReviewState,
  LegalReviewOutcome,
  ReviewDecision,
  ReviewDecisionKind,
  StaffMember,
} from "./types";
import { __consumerAppIdForUuid } from "@/lib/onboarding/store";
import { mirrorActivityLog, mirrorActivityLogSnapshot } from "@/lib/integrations/activity-log";
import { mirrorDelete, mirrorSnapshot, mirrorUpsert } from "@/lib/integrations/supabase-client";
import { consumerUuid, staffUuid, uuidFor } from "@/lib/foundation/uuid";

export const STAFF_MEMBERS: StaffMember[] = [
  { id: "staff-cm-1", name: "Case Manager One", role: "case_manager", synthetic: true },
  { id: "staff-cr-1", name: "Compliance Reviewer One", role: "compliance_reviewer", synthetic: true },
  { id: "staff-cr-2", name: "Compliance Reviewer Two", role: "compliance_reviewer", synthetic: true },
  { id: "staff-adm-1", name: "Administrator One", role: "administrator", synthetic: true },
];

export function listStaffMembers(): StaffMember[] {
  return [...STAFF_MEMBERS];
}

export function getStaffMember(id: string): StaffMember | undefined {
  return STAFF_MEMBERS.find((m) => m.id === id);
}

const decisions: ReviewDecision[] = [];
const legalReviewOutcomes = new Map<string, LegalReviewOutcome>();
const documentReviews = new Map<string, DocumentReviewRecord>();
const assignments = new Map<string, string>();
const unmaskLog: { consumerId: string; staffId: string; reason: string; at: string }[] = [];

export interface StaffSettings {
  /** VII.6 (D-S2, P1-8): a reviewer cannot release their own
   *  correction without a second reviewer. ON by default — an
   *  administrator may disable it deliberately through
   *  setTwoPersonRelease, but a fresh install never starts with
   *  self-release allowed. INERT TODAY: no real staff sign-in
   *  exists (audit §13 decision 3), the console is read-only and
   *  the admin toggle endpoint refuses with 403, so this default
   *  changes no live behaviour until sign-in is built — it only
   *  sets what the rule will be when sign-in lands. */
  twoPersonReleaseEnabled: boolean;
  /** Stuck-consumer interval (VII.1): no progress past a gate for
   *  this many days. */
  stuckIntervalDays: number;
  /** Service-level hours per queue (VII.1). */
  slaHours: Record<string, number>;
}

const settings: StaffSettings = {
  // P1-8 (D-S2): two-person release defaults ON. See the
  // StaffSettings comment above for why this is inert until real
  // staff sign-in exists (audit §13 decision 3).
  twoPersonReleaseEnabled: true,
  stuckIntervalDays: 7,
  slaHours: {
    needs_human: 24,
    review_before_release: 48,
    red_flags: 24,
    responses_to_audit: 72,
    escalation_ready: 24,
    freeze_manual_actions: 72,
    stuck_consumers: 168,
  },
};

/** Administrator who last changed the release settings (for the mirror). */
let lastSettingsUpdatedBy: string | null = null;

export function getStaffSettings(): StaffSettings {
  return { ...settings, slaHours: { ...settings.slaHours } };
}

function mirrorSettings(): void {
  mirrorUpsert("staff_release_settings", {
    id: uuidFor("staff_release_settings", "settings"),
    app_id: "settings",
    two_person_release_enabled: settings.twoPersonReleaseEnabled,
    stuck_interval_days: settings.stuckIntervalDays,
    updated_by: staffUuid(lastSettingsUpdatedBy),
    updated_at: new Date().toISOString(),
  });
  mirrorSnapshot("staff_release_settings", "settings", null, settings);
}

export function setTwoPersonRelease(enabled: boolean, adminId: string): StaffSettings {
  settings.twoPersonReleaseEnabled = enabled;
  lastSettingsUpdatedBy = adminId;
  logStaffActivity({
    consumerId: null,
    actor: adminId,
    action: "two_person_release_set",
    sourceRecord: "staff_settings",
    targetRecord: "staff_settings",
    detail: `Two-person release ${enabled ? "enabled" : "disabled"} by ${adminId}.`,
  });
  mirrorSettings();
  return getStaffSettings();
}

function mirrorReviewQueueRow(decision: ReviewDecision): void {
  mirrorUpsert("review_queue", {
    id: uuidFor("review_queue", decision.itemKey),
    app_id: decision.itemKey,
    consumer_id: consumerUuid(decision.consumerId),
    item_type: decision.itemType,
    item_ref: decision.itemKey,
    reason: decision.reason,
  });
}

export function saveReviewDecision(decision: ReviewDecision): void {
  decisions.push(decision);
  mirrorReviewQueueRow(decision);
  if (decision.decision === "released" || decision.decision === "rejected") {
    mirrorUpsert("review_decisions", {
      id: uuidFor("review_decisions", decision.id),
      app_id: decision.id,
      review_queue_id: uuidFor("review_queue", decision.itemKey),
      reviewer_id: staffUuid(decision.reviewerId),
      decision: decision.decision,
      reason: decision.reason,
      reviewer_name: decision.reviewerName,
      document_version: decision.documentVersion,
      item_type: decision.itemType,
      created_at: decision.createdAt,
    });
  }
  // 'held' and 'correction_recorded' cannot be written to the typed
  // table (the 0001 check allows only released/rejected) — they are
  // snapshot-only.
  mirrorSnapshot("review_decisions", decision.id, decision.consumerId, decision);
}

export function listReviewDecisions(): ReviewDecision[] {
  return [...decisions];
}

export function listDecisionsForItem(itemKey: string): ReviewDecision[] {
  return decisions.filter((d) => d.itemKey === itemKey);
}

/** Latest release logged for the item, if any. */
export function getReleaseFor(itemKey: string): ReviewDecision | undefined {
  const released = decisions.filter((d) => d.itemKey === itemKey && d.decision === "released");
  return released[released.length - 1];
}

function mirrorLegalReviewOutcome(outcome: LegalReviewOutcome): void {
  mirrorUpsert("staff_legal_review_outcomes", {
    id: uuidFor("staff_legal_review_outcomes", outcome.itemKey),
    app_id: outcome.itemKey,
    item_key: outcome.itemKey,
    consumer_id: consumerUuid(outcome.consumerId),
    recorded_by: staffUuid(outcome.recordedById),
    reason: outcome.reason,
    cleared_by_decision_id: outcome.clearedByDecisionId
      ? uuidFor("review_decisions", outcome.clearedByDecisionId)
      : null,
    created_at: outcome.recordedAt,
  });
  mirrorSnapshot("staff_legal_review_outcomes", outcome.itemKey, outcome.consumerId, outcome);
}

export function markLegalReviewRequired(outcome: LegalReviewOutcome): void {
  legalReviewOutcomes.set(outcome.itemKey, outcome);
  mirrorLegalReviewOutcome(outcome);
}

export function getLegalReviewOutcome(itemKey: string): LegalReviewOutcome | undefined {
  return legalReviewOutcomes.get(itemKey);
}

export function listLegalReviewOutcomes(): LegalReviewOutcome[] {
  return [...legalReviewOutcomes.values()];
}

export function clearLegalReviewOutcome(itemKey: string, decisionId: string): void {
  const outcome = legalReviewOutcomes.get(itemKey);
  if (outcome) {
    const updated = { ...outcome, clearedByDecisionId: decisionId };
    legalReviewOutcomes.set(itemKey, updated);
    mirrorLegalReviewOutcome(updated);
  }
}

export function getDocumentReview(documentId: string): DocumentReviewRecord | undefined {
  return documentReviews.get(documentId);
}

export function setDocumentReview(record: DocumentReviewRecord): void {
  documentReviews.set(record.documentId, record);
  // No typed table exists for document reviews — snapshot only.
  mirrorSnapshot("document_reviews", record.documentId, null, record);
}

export function listDocumentReviews(): DocumentReviewRecord[] {
  return [...documentReviews.values()];
}

export function assignItem(itemKey: string, staffId: string, assignedById?: string): void {
  assignments.set(itemKey, staffId);
  // S6-12 (VII.2): every action is logged with reviewer ID and
  // time. The assignment itself is the action; the actor is the
  // staff member who assigned it (the assignee when the caller
  // does not name one — e.g. self-assignment from the queue).
  const actor = assignedById ?? staffId;
  logStaffActivity({
    consumerId: null,
    actor,
    action: "item_assigned",
    sourceRecord: itemKey,
    targetRecord: staffId,
    detail: `Item ${itemKey} assigned to ${staffId} by ${actor}.`,
  });
  mirrorUpsert("staff_assignments", {
    id: uuidFor("staff_assignments", itemKey),
    app_id: itemKey,
    item_key: itemKey,
    staff_member_id: staffUuid(staffId),
    assigned_at: new Date().toISOString(),
  });
  mirrorSnapshot("staff_assignments", itemKey, null, { itemKey, staffId });
}

export function getAssignment(itemKey: string): string | null {
  return assignments.get(itemKey) ?? null;
}

/**
 * Correction author per item (S6-40, VII.6). recordCorrection sets
 * the author on finding:/task: items too — the document path
 * already records it on the DocumentReviewRecord
 * (correctedById) — so releaseItem can enforce the two-person
 * rule for every item kind, not only documents.
 */
const correctionAuthors = new Map<string, string>();

export function setCorrectionAuthor(itemKey: string, staffId: string): void {
  correctionAuthors.set(itemKey, staffId);
  mirrorSnapshot("correction_authors", itemKey, null, { itemKey, staffId });
}

export function getCorrectionAuthor(itemKey: string): string | null {
  return correctionAuthors.get(itemKey) ?? null;
}

export function logUnmask(entry: { consumerId: string; staffId: string; reason: string; at: string }): void {
  unmaskLog.push(entry);
  mirrorUpsert("staff_unmask_events", {
    id: uuidFor("staff_unmask_events", `${entry.staffId}:${entry.consumerId}:${entry.at}`),
    app_id: `${entry.staffId}:${entry.consumerId}:${entry.at}`,
    consumer_id: consumerUuid(entry.consumerId),
    staff_member_id: staffUuid(entry.staffId),
    reason: entry.reason,
    created_at: entry.at,
  });
  mirrorSnapshot("staff_unmask_events", `${entry.staffId}:${entry.consumerId}:${entry.at}`, entry.consumerId, entry);
}

export function listUnmaskLog(): { consumerId: string; staffId: string; reason: string; at: string }[] {
  return [...unmaskLog];
}

let activityLog: AuditEntry[] = [];

export function logStaffActivity(input: Omit<AuditEntry, "id" | "createdAt" | "previousHash" | "hash">): AuditEntry {
  const next = appendAuditEntry(activityLog, input);
  activityLog = next;
  const entry = activityLog[activityLog.length - 1];
  mirrorActivityLog("staff", entry);
  mirrorActivityLogSnapshot("staff", activityLog);
  return entry;
}

export function getStaffActivityLog(): AuditEntry[] {
  return [...activityLog];
}

export function verifyStaffActivityLog(): boolean {
  return verifyAuditChain(activityLog);
}

/** Hydration: replace the in-memory log with entries loaded from Postgres (chain order). */
export function __loadActivityLog(entries: AuditEntry[]): void {
  activityLog = entries;
}

export function clearStaffStore(): void {
  decisions.length = 0;
  legalReviewOutcomes.clear();
  documentReviews.clear();
  assignments.clear();
  correctionAuthors.clear();
  unmaskLog.length = 0;
  // Reset restores the default (P1-8, D-S2): two-person release ON.
  settings.twoPersonReleaseEnabled = true;
  settings.stuckIntervalDays = 7;
  activityLog = [];
}

/**
 * Erasure (Forced Phase 1 (a)): delete every staff-side record
 * for one consumer — review decisions (and their review-queue
 * rows), legal-review outcomes, unmask events, and document
 * reviews for the consumer's deleted documents — in memory and
 * in Postgres. The review_queue rows carry consumer_id as the
 * consumer uuid; review_decisions rows carry no consumer_id, so
 * they are deleted per review_queue_id (one per deleted
 * decision's item key). The snapshots carry consumer_id as the
 * app id. The hash-chained staff activity log is NOT deleted —
 * like the shared activity_log, it is the tamper-evident trail,
 * and the erasure is recorded there as a tombstone (see
 * lib/privacy/erasure.ts). Returns per-collection counts.
 */
export function deleteStaffDataForConsumer(
  consumerId: string,
  scope: { documentIds: Set<string> },
): {
  reviewDecisions: number;
  legalReviewOutcomes: number;
  unmaskEvents: number;
  documentReviews: number;
} {
  const counts = { reviewDecisions: 0, legalReviewOutcomes: 0, unmaskEvents: 0, documentReviews: 0 };
  const doomedDecisions = decisions.filter((d) => d.consumerId === consumerId);
  if (doomedDecisions.length > 0) {
    for (const d of doomedDecisions) decisions.splice(decisions.indexOf(d), 1);
    counts.reviewDecisions = doomedDecisions.length;
  }
  for (const [itemKey, outcome] of [...legalReviewOutcomes]) {
    if (outcome.consumerId === consumerId) {
      legalReviewOutcomes.delete(itemKey);
      counts.legalReviewOutcomes += 1;
    }
  }
  const keptUnmask = unmaskLog.filter((e) => e.consumerId !== consumerId);
  counts.unmaskEvents = unmaskLog.length - keptUnmask.length;
  unmaskLog.length = 0;
  unmaskLog.push(...keptUnmask);
  for (const [documentId] of [...documentReviews]) {
    if (scope.documentIds.has(documentId)) {
      documentReviews.delete(documentId);
      counts.documentReviews += 1;
    }
  }
  const deletedAny =
    counts.reviewDecisions + counts.legalReviewOutcomes + counts.unmaskEvents + counts.documentReviews;
  if (deletedAny === 0) return counts;
  const uuid = consumerUuid(consumerId);
  // consumerUuid is null only for an empty id; the uuid-keyed
  // tables hold no row for one, so skip them then.
  if (uuid !== null) {
    mirrorDelete("review_queue", "consumer_id", uuid);
    mirrorDelete("staff_legal_review_outcomes", "consumer_id", uuid);
    mirrorDelete("staff_unmask_events", "consumer_id", uuid);
  }
  for (const d of doomedDecisions) {
    mirrorDelete("review_decisions", "review_queue_id", uuidFor("review_queue", d.itemKey));
  }
  mirrorDelete("record_snapshots", "consumer_id", consumerId);
  return counts;
}

export type { DocumentReviewState, ReviewDecisionKind };

// ---------------------------------------------------------------------------
// Hydration. Snapshots (loaded last) replace the typed reconstruction
// with the whole record. The typed reconstruction below is the fallback
// when a snapshot is missing. Staff uuids are inverted through the
// synthetic directory; consumer app ids through the onboarding-profile
// index. Decisions of kind 'held' / 'correction_recorded' never reach
// the typed table and are recovered from snapshots only.
// ---------------------------------------------------------------------------

/** review_queue row uuid -> { itemKey, consumerId, itemType }. */
const reviewQueueIndex = new Map<string, { itemKey: string; consumerId: string; itemType: string }>();
/** review_decisions row uuid -> decision app id (for clearing outcomes). */
const decisionUuidIndex = new Map<string, string>();

function staffAppIdForUuid(uuid: string | null | undefined): string | undefined {
  if (!uuid) return undefined;
  return STAFF_MEMBERS.find((m) => staffUuid(m.id) === uuid)?.id;
}

export function __hydrateFromRows(table: string, rows: Record<string, unknown>[]): void {
  switch (table) {
    case "review_queue": {
      for (const row of rows) {
        const itemKey = row.app_id as string | undefined;
        const consumerId = __consumerAppIdForUuid(row.consumer_id as string);
        if (!itemKey || !consumerId) continue;
        reviewQueueIndex.set(row.id as string, {
          itemKey,
          consumerId,
          itemType: (row.item_type as string) ?? "finding",
        });
      }
      break;
    }
    case "review_decisions": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const queue = reviewQueueIndex.get(row.review_queue_id as string);
        if (!id || !queue || decisions.some((d) => d.id === id)) continue;
        decisionUuidIndex.set(row.id as string, id);
        decisions.push({
          id,
          itemKey: queue.itemKey,
          itemType: (row.item_type as ReviewDecision["itemType"]) ?? (queue.itemType as ReviewDecision["itemType"]),
          consumerId: queue.consumerId,
          decision: (row.decision as ReviewDecision["decision"]) ?? "released",
          reviewerId: staffAppIdForUuid(row.reviewer_id as string) ?? "",
          reviewerName: (row.reviewer_name as string) ?? "",
          reason: (row.reason as string | null) ?? null,
          documentVersion: typeof row.document_version === "number" ? row.document_version : null,
          createdAt: (row.created_at as string) ?? new Date().toISOString(),
        });
      }
      break;
    }
    case "staff_legal_review_outcomes": {
      for (const row of rows) {
        const itemKey = row.app_id as string | undefined;
        const consumerId = __consumerAppIdForUuid(row.consumer_id as string);
        if (!itemKey || !consumerId || legalReviewOutcomes.has(itemKey)) continue;
        legalReviewOutcomes.set(itemKey, {
          itemKey,
          consumerId,
          recordedById: staffAppIdForUuid(row.recorded_by as string) ?? "",
          reason: (row.reason as string) ?? "",
          recordedAt: (row.created_at as string) ?? new Date().toISOString(),
          clearedByDecisionId: row.cleared_by_decision_id
            ? (decisionUuidIndex.get(row.cleared_by_decision_id as string) ?? null)
            : null,
        });
      }
      break;
    }
    case "staff_assignments": {
      for (const row of rows) {
        const itemKey = row.app_id as string | undefined;
        const staffId = staffAppIdForUuid(row.staff_member_id as string);
        if (!itemKey || !staffId || assignments.has(itemKey)) continue;
        assignments.set(itemKey, staffId);
      }
      break;
    }
    case "staff_unmask_events": {
      for (const row of rows) {
        const consumerId = __consumerAppIdForUuid(row.consumer_id as string);
        const staffId = staffAppIdForUuid(row.staff_member_id as string);
        if (!consumerId || !staffId) continue;
        const at = (row.created_at as string) ?? new Date().toISOString();
        if (unmaskLog.some((e) => e.consumerId === consumerId && e.staffId === staffId && e.at === at)) continue;
        unmaskLog.push({ consumerId, staffId, reason: (row.reason as string) ?? "", at });
      }
      break;
    }
    case "staff_release_settings": {
      for (const row of rows) {
        settings.twoPersonReleaseEnabled = row.two_person_release_enabled === true;
        if (typeof row.stuck_interval_days === "number") settings.stuckIntervalDays = row.stuck_interval_days;
        lastSettingsUpdatedBy = staffAppIdForUuid(row.updated_by as string) ?? null;
      }
      break;
    }
    case "record_snapshots": {
      for (const row of rows) {
        const snapshot = row.snapshot as Record<string, unknown> | undefined;
        const appId = row.app_id as string | undefined;
        if (!snapshot || !appId) continue;
        switch (row.aggregate) {
          case "review_decisions": {
            const decision = snapshot as unknown as ReviewDecision;
            if (!decisions.some((d) => d.id === decision.id)) decisions.push(decision);
            break;
          }
          case "staff_legal_review_outcomes":
            legalReviewOutcomes.set(appId, snapshot as unknown as LegalReviewOutcome);
            break;
          case "document_reviews":
            documentReviews.set(appId, snapshot as unknown as DocumentReviewRecord);
            break;
          case "staff_assignments": {
            const record = snapshot as unknown as { itemKey: string; staffId: string };
            assignments.set(record.itemKey, record.staffId);
            break;
          }
          case "correction_authors": {
            const record = snapshot as unknown as { itemKey: string; staffId: string };
            correctionAuthors.set(record.itemKey, record.staffId);
            break;
          }
          case "staff_unmask_events": {
            const entry = snapshot as unknown as { consumerId: string; staffId: string; reason: string; at: string };
            if (!unmaskLog.some((e) => e.consumerId === entry.consumerId && e.staffId === entry.staffId && e.at === entry.at)) {
              unmaskLog.push(entry);
            }
            break;
          }
          case "staff_release_settings":
            Object.assign(settings, snapshot as unknown as StaffSettings);
            break;
          default:
            break;
        }
      }
      break;
    }
    default:
      break;
  }
}
