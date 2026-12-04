/**
 * Hydration — rebuild the in-memory stores from Postgres once per process.
 *
 * Every API route awaits `ensureHydrated()` first (except /api/health
 * and /api/status, which must stay fast and dependency-free). The first
 * call loads every table in dependency order, seeds the agency
 * directory + synthetic staff members (the FK parents), routes the
 * shared activity_log rows back to their four hash-chained logs, and
 * advances the freeze id counters past the highest persisted id.
 * The typed loads run in dependency stages (F-4): tables inside one
 * stage are independent and load in parallel under a cap of 8, so
 * the first request pays ~5 sequential waves instead of ~44
 * sequential loads. The seed stays sequential first, and the
 * snapshot / finalize / activity-log / counter phases keep their
 * order after the typed loads.
 *
 * Rules:
 * - Hydration is merge-only: a row never overwrites an entry that
 *   already exists in memory (records created in this process win).
 * - Typed rows load first; record_snapshots load last and replace the
 *   typed reconstruction with the whole aggregate (the only copy with
 *   snapshot-only fields).
 * - ensureHydrated() NEVER rejects: a Supabase outage means the app
 *   keeps working in memory. A failed attempt is recorded as a
 *   diagnostic and retried at most once a minute.
 * - A table that fails to load (e.g. a migration not yet applied)
 *   records a diagnostic and hydration continues with the rest.
 */

import { firstChainBreak, firstFailingEntryId, verifiedPrefix, verifyAuditChain, type AuditEntry } from "@/lib/foundation/audit";
import { ALL_AGENCIES } from "@/lib/freeze/agencies";
import { AGENCY_RELATIONSHIPS } from "@/lib/freeze/relationships";
import { __advanceCounterForHydration as advanceRequestCounter } from "@/lib/freeze/requests";
import { __advanceCounterForHydration as advanceSubmissionCounter } from "@/lib/freeze/submission";
import { __advanceCounterForHydration as advanceConfirmationCounter } from "@/lib/freeze/verification";
import { __advanceCounterForHydration as advanceAlertCounter } from "@/lib/freeze/alerts";
import { __advanceCounterForHydration as advanceDisclosureCounter } from "@/lib/freeze/disclosure";
import { __advanceCounterForHydration as advanceComplaintCounter } from "@/lib/freeze/escalation";
import { __advanceCounterForHydration as advanceLiftCounter } from "@/lib/freeze/management";
import { __advanceCounterForHydration as advanceModeCounter } from "@/lib/freeze/mode";
import { __advanceCounterForHydration as advanceAssessmentCounter } from "@/lib/freeze/eligibility";
import { __hydrateFromRows as hydrateOnboarding, __consumerAppIdForUuid } from "@/lib/onboarding/store";
import { __finalizeAuditHydration, __hydrateFromRows as hydrateAudit } from "@/lib/audit/store";
import { __finalizeDocumentsHydration, __hydrateFromRows as hydrateDocuments } from "@/lib/documents/store";
import {
  __hydrateFromRows as hydrateFreeze,
  listEligibilityAssessments,
  listFreezeComplaints,
  listFreezeConfirmations,
  listFreezeLifts,
  listFreezeRequests,
  listFraudAlerts,
  listIdentityProtectionModes,
  listDisclosureRequests,
  listFreezeSubmissions,
} from "@/lib/freeze/store";
import { __hydrateFromRows as hydrateCommandCenter } from "@/lib/command-center/store";
import { __hydrateFromRows as hydrateStaff, STAFF_MEMBERS } from "@/lib/staff/store";
import { __hydrateStaffAccountsFromRows as hydrateStaffAccounts } from "@/lib/staff/accounts";
import { __hydrateDripFromRows as hydrateDrip } from "@/lib/email/drip/engine";
import { __hydrateRecoveryFromRows as hydrateRecovery } from "@/lib/email/recovery";
import { __hydrateConsumerCredentialsFromRows as hydrateConsumerCredentials } from "@/lib/account/credentials";
import { __hydrateLeadsFromRows as hydrateLeads } from "@/lib/leads/store";
import { hydrateVaultSecrets } from "@/lib/foundation/vault";
import { __loadActivityLog as loadDocumentsLog, verifyActivityLog as verifyDocumentsLog } from "@/lib/documents/engine";
import { __loadActivityLog as loadFreezeLog, verifyActivityLog as verifyFreezeLog } from "@/lib/freeze/engine";
import {
  __loadActivityLog as loadCommandCenterLog,
  verifyCommandCenterActivityLog,
} from "@/lib/command-center/store";
import { __loadActivityLog as loadStaffLog, verifyStaffActivityLog } from "@/lib/staff/store";
import {
  __loadOnboardingActivityLog as loadOnboardingLog,
  verifyOnboardingActivityLog,
} from "@/lib/onboarding/activity-log";
import {
  activityLogEntryFromRow,
  activityLogNameForRow,
  isActivityLogName,
  mirrorActivityLogSnapshot,
  normalizeSnapshotEntry,
  orderByHashChain,
  type ActivityLogName,
} from "./activity-log";
import {
  getRepositoryAdapter,
  mirrorSnapshot,
  recordRepositoryDiagnostic,
  type RepositoryAdapter,
} from "./supabase-client";
import { agencyUuid, staffUuid, uuidFor } from "@/lib/foundation/uuid";

const HYDRATION_RETRY_COOLDOWN_MS = 60_000;

let hydrated = false;
let lastAttemptAt = 0;
let hydrationPromise: Promise<void> | null = null;

/** True once a hydration attempt has succeeded in this process. */
export function isHydrated(): boolean {
  return hydrated;
}

export function ensureHydrated(): Promise<void> {
  if (hydrated) return Promise.resolve();
  // Never during `next build`: route handlers are prerendered there,
  // and loading the whole database inside the build timed static
  // generation out on Render (2026-11-22). The running server
  // hydrates on its first request.
  if (process.env.NEXT_PHASE === "phase-production-build") return Promise.resolve();
  const now = Date.now();
  if (hydrationPromise && now - lastAttemptAt < HYDRATION_RETRY_COOLDOWN_MS) return hydrationPromise;
  lastAttemptAt = now;
  hydrationPromise = runHydration()
    .then(() => {
      hydrated = true;
    })
    .catch((err) => {
      // Never reject into a route: the app keeps working in memory.
      // The next call after the cooldown retries.
      recordRepositoryDiagnostic("hydration", "ensure", err instanceof Error ? err.message : String(err));
    });
  return hydrationPromise;
}

/** Test support: reset hydration state so a test can re-run it. */
export function __resetHydrationForTests(): void {
  hydrated = false;
  lastAttemptAt = 0;
  hydrationPromise = null;
}

function recordHydrationDiagnostic(table: string, message: string): void {
  recordRepositoryDiagnostic(table, "hydrate", message);
}

async function loadTable(
  adapter: RepositoryAdapter,
  table: string,
  orderBy: string | undefined,
  handler: (rows: Record<string, unknown>[]) => void,
): Promise<void> {
  try {
    const rows = await adapter.selectAll(table, orderBy);
    handler(rows);
  } catch (err) {
    recordHydrationDiagnostic(table, err instanceof Error ? err.message : String(err));
    // The snapshots are the only complete copy of every aggregate
    // (sessions with their reports, audits, letters). A partial load
    // must not count as hydrated: running on the typed reconstruction
    // would save stripped sessions over their good stored copies.
    // Failing here leaves hydration unfinished, so it retries.
    if (table === "record_snapshots") throw err;
  }
}

/**
 * Max table loads in flight inside one hydration stage (F-4). A
 * stage holds only independent tables (see runHydration), so they
 * run together — but one connection per table unbounded would open
 * ~46 simultaneous selects on the first request, so the pool stays
 * small. No new dependency: a few lines of workers pulling from a
 * shared index, the same shape as the extraction limiter.
 */
const HYDRATION_CONCURRENCY = 8;

/** Run async tasks with at most `limit` in flight. Results are not
 *  needed here (each load applies its own handler), only completion. */
async function runWithConcurrencyLimit(tasks: (() => Promise<void>)[], limit: number): Promise<void> {
  let next = 0;
  async function worker(): Promise<void> {
    while (next < tasks.length) {
      const index = next;
      next += 1;
      await tasks[index]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, () => worker()));
}

interface HydrationLoad {
  table: string;
  orderBy: string | undefined;
  handler: (rows: Record<string, unknown>[]) => void;
}

/**
 * One dependency stage of Phase A: every load in the stage is
 * independent of the others, so they run in parallel under the cap.
 * Stages run in order — a stage's loads may only depend on tables
 * loaded in earlier stages (or on static constants), never on a
 * load in the same or a later stage.
 */
async function loadStage(adapter: RepositoryAdapter, loads: HydrationLoad[]): Promise<void> {
  await runWithConcurrencyLimit(
    loads.map((load) => () => loadTable(adapter, load.table, load.orderBy, load.handler)),
    HYDRATION_CONCURRENCY,
  );
}

/** Seed the agency directory + synthetic staff members (FK parents
 *  for every freeze / staff row). Idempotent upserts. */
async function seedDirectory(adapter: RepositoryAdapter): Promise<void> {
  try {
    for (const agency of ALL_AGENCIES) {
      await adapter.upsert("specialty_agencies", {
        id: agencyUuid(agency.id),
        app_id: agency.id,
        name: agency.legalName,
        // The statutory freeze right is verified for the three
        // nationwide bureaus (§ 1681c-1(i)); no specialty agency has
        // a verified freeze procedure in the seed.
        verified_procedure: agency.freezeProcedure === "statutory" || agency.freezeProcedure === "verified",
        coverage_status: agency.coverageStatus,
      });
    }
    for (const rel of AGENCY_RELATIONSHIPS) {
      await adapter.upsert("agency_relationships", {
        id: uuidFor("agency_relationships", rel.id),
        app_id: rel.id,
        agency_id: agencyUuid(rel.fromAgencyId),
        related_agency_id: agencyUuid(rel.toAgencyId),
        relationship: rel.relationship,
      });
    }
    for (const member of STAFF_MEMBERS) {
      await adapter.upsert("staff_members", {
        id: staffUuid(member.id),
        app_id: member.id,
        name: member.name,
        role: member.role,
        synthetic: true,
      });
    }
  } catch (err) {
    recordHydrationDiagnostic("seed", err instanceof Error ? err.message : String(err));
  }
}

function maxCounterId(ids: string[], prefix: string): number {
  let max = 0;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const n = parseInt(id.slice(prefix.length), 16);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return max;
}

/**
 * Audit entry ids are "audit-N" with N decimal (assigned by
 * appendAuditEntry as log.length + 1) — unlike the freeze ids
 * above, which are hex. Whether a dropped entry id falls inside
 * a quarantine marker's [fromId, throughId] range, i.e. whether
 * it is the orphaned tail of that quarantine rather than a
 * genuinely new row. Fix round 4, 2026-11-22.
 */
function auditEntryNumber(id: string): number | null {
  if (!id.startsWith("audit-")) return null;
  const n = parseInt(id.slice("audit-".length), 10);
  return Number.isNaN(n) ? null : n;
}

function isCoveredByQuarantine(
  entryId: string,
  marker: { fromId: string; throughId: string } | undefined,
): boolean {
  if (!marker) return false;
  const n = auditEntryNumber(entryId);
  const from = auditEntryNumber(marker.fromId);
  const through = auditEntryNumber(marker.throughId);
  return n !== null && from !== null && through !== null && n >= from && n <= through;
}

/** Advance every freeze id counter past the highest persisted id, so
 *  a record created after a restart never reuses an id. */
function reseedFreezeCounters(): void {
  advanceRequestCounter(maxCounterId(listFreezeRequests().map((r) => r.id), "freq-"));
  advanceSubmissionCounter(maxCounterId(listFreezeSubmissions().map((s) => s.id), "fsub-"));
  advanceConfirmationCounter(maxCounterId(listFreezeConfirmations().map((c) => c.id), "fconf-"));
  advanceAlertCounter(maxCounterId(listFraudAlerts().map((a) => a.id), "falert-"));
  advanceDisclosureCounter(maxCounterId(listDisclosureRequests().map((d) => d.id), "disc-"));
  advanceComplaintCounter(maxCounterId(listFreezeComplaints().map((c) => c.id), "fcomp-"));
  advanceLiftCounter(maxCounterId(listFreezeLifts().map((l) => l.id), "flift-"));
  advanceModeCounter(maxCounterId(listIdentityProtectionModes().map((m) => m.id), "ipm-"));
  advanceAssessmentCounter(maxCounterId(listEligibilityAssessments().map((a) => a.id), "elig-"));
}

async function runHydration(): Promise<void> {
  const adapter = getRepositoryAdapter();
  if (!adapter) return; // Memory mode: nothing to hydrate.

  await seedDirectory(adapter);

  // Phase A — typed rows, in dependency stages (F-4, 2026-11-21).
  // The old code awaited all ~44 loads one by one; the loads are
  // now grouped into stages and each stage runs in parallel under
  // the cap. The grouping is the recon, and it matters — the
  // hydrate handlers silently DROP rows whose parent has not
  // loaded yet (audit `credit_reports` needs `audit_runs`,
  // `report_pages`/`report_items` need `credit_reports`,
  // `findings` needs `report_items`; onboarding `profiles` needs
  // `sessions`, `flags` needs `profiles`; every freeze /
  // command-center / staff row resolves its consumer through the
  // `consumerUuidIndex` that only `onboarding_profiles` builds;
  // `freeze_submissions`/`lifts` need `freeze_requests`,
  // `notification_deliveries` needs `notifications`,
  // `review_decisions` needs `review_queue`, and
  // `staff_legal_review_outcomes` needs `review_decisions` for its
  // cleared-by join). A table is in a stage only when everything
  // it depends on loaded in an earlier stage; tables in the same
  // stage are independent of each other. The seed stays sequential
  // first (FK parents), and Phases B–E keep their order: snapshots
  // replace the typed reconstruction, the finalize steps assemble
  // it, the activity log routes through the snapshot-collected
  // chains, and the counters reseed last.
  //
  // Stage 0 — roots: nothing in hydration yet. `staff_assignments`
  // and `staff_release_settings` resolve staff ids from the static
  // STAFF_MEMBERS list, not from a load; `finding_exhibits`,
  // `audit_deliverables`, and `audit_account_cards` stage into
  // maps keyed by run id and are joined by the finalize step.
  await loadStage(adapter, [
    { table: "onboarding_sessions", orderBy: "created_at", handler: (rows) => hydrateOnboarding("onboarding_sessions", rows) },
    { table: "audit_runs", orderBy: "created_at", handler: (rows) => hydrateAudit("audit_runs", rows) },
    { table: "confirmation_sets", orderBy: "created_at", handler: (rows) => hydrateDocuments("confirmation_sets", rows) },
    { table: "document_packages", orderBy: "created_at", handler: (rows) => hydrateDocuments("document_packages", rows) },
    { table: "document_signatures", orderBy: "created_at", handler: (rows) => hydrateDocuments("document_signatures", rows) },
    { table: "document_mailing_authorizations", orderBy: "created_at", handler: (rows) => hydrateDocuments("document_mailing_authorizations", rows) },
    { table: "document_tracking_logs", orderBy: "created_at", handler: (rows) => hydrateDocuments("document_tracking_logs", rows) },
    { table: "document_response_audits", orderBy: "created_at", handler: (rows) => hydrateDocuments("document_response_audits", rows) },
    { table: "document_escalations", orderBy: "created_at", handler: (rows) => hydrateDocuments("document_escalations", rows) },
    { table: "notification_preferences", orderBy: "created_at", handler: (rows) => hydrateCommandCenter("notification_preferences", rows) },
    { table: "staff_assignments", orderBy: "created_at", handler: (rows) => hydrateStaff("staff_assignments", rows) },
    { table: "staff_release_settings", orderBy: "created_at", handler: (rows) => hydrateStaff("staff_release_settings", rows) },
    { table: "staff_accounts", orderBy: "created_at", handler: (rows) => hydrateStaffAccounts(rows) },
    { table: "email_drip_sends", orderBy: "created_at", handler: (rows) => { hydrateDrip(rows); hydrateRecovery(rows); } },
    { table: "finding_exhibits", orderBy: "created_at", handler: (rows) => hydrateAudit("finding_exhibits", rows) },
    { table: "audit_deliverables", orderBy: "created_at", handler: (rows) => hydrateAudit("audit_deliverables", rows) },
    { table: "audit_account_cards", orderBy: "created_at", handler: (rows) => hydrateAudit("audit_account_cards", rows) },
  ]);

  // Stage 1 — after sessions + audit_runs.
  await loadStage(adapter, [
    { table: "onboarding_profiles", orderBy: "created_at", handler: (rows) => hydrateOnboarding("onboarding_profiles", rows) },
    { table: "credit_reports", orderBy: "created_at", handler: (rows) => hydrateAudit("credit_reports", rows) },
    { table: "account_bureau_values", orderBy: "created_at", handler: (rows) => hydrateAudit("account_bureau_values", rows) },
    { table: "case_manager_tasks", orderBy: "created_at", handler: (rows) => hydrateOnboarding("case_manager_tasks", rows) },
    { table: "onboarding_responses", orderBy: "created_at", handler: (rows) => hydrateOnboarding("onboarding_responses", rows) },
    { table: "first_look_cards", orderBy: "created_at", handler: (rows) => hydrateOnboarding("first_look_cards", rows) },
  ]);

  // Stage 2 — after profiles (consumerUuidIndex) + credit_reports
  // (stagedReports). Freeze rows resolve their agency from the
  // static ALL_AGENCIES list, so only the consumer lookup gates
  // them here.
  await loadStage(adapter, [
    { table: "onboarding_flags", orderBy: "created_at", handler: (rows) => hydrateOnboarding("onboarding_flags", rows) },
    { table: "report_pages", orderBy: "created_at", handler: (rows) => hydrateAudit("report_pages", rows) },
    { table: "report_items", orderBy: "created_at", handler: (rows) => hydrateAudit("report_items", rows) },
    { table: "notifications", orderBy: "created_at", handler: (rows) => hydrateCommandCenter("notifications", rows) },
    { table: "mail_received_records", orderBy: "created_at", handler: (rows) => hydrateCommandCenter("mail_received_records", rows) },
    { table: "consumer_freeze_profiles", orderBy: "created_at", handler: (rows) => hydrateFreeze("consumer_freeze_profiles", rows) },
    { table: "freeze_legal_assessments", orderBy: "created_at", handler: (rows) => hydrateFreeze("freeze_legal_assessments", rows) },
    { table: "fraud_alerts", orderBy: "created_at", handler: (rows) => hydrateFreeze("fraud_alerts", rows) },
    { table: "identity_protection_modes", orderBy: "created_at", handler: (rows) => hydrateFreeze("identity_protection_modes", rows) },
    { table: "consumer_disclosures", orderBy: "created_at", handler: (rows) => hydrateFreeze("consumer_disclosures", rows) },
    { table: "freeze_complaints", orderBy: "created_at", handler: (rows) => hydrateFreeze("freeze_complaints", rows) },
    { table: "freeze_completion_reports", orderBy: "created_at", handler: (rows) => hydrateFreeze("freeze_completion_reports", rows) },
    { table: "review_queue", orderBy: "created_at", handler: (rows) => hydrateStaff("review_queue", rows) },
    { table: "staff_unmask_events", orderBy: "created_at", handler: (rows) => hydrateStaff("staff_unmask_events", rows) },
  ]);

  // Stage 3 — after report_items (stagedItems), freeze profiles
  // (profileStageIndex), notifications (notificationUuidIndex),
  // and review_queue (reviewQueueIndex).
  await loadStage(adapter, [
    { table: "findings", orderBy: "created_at", handler: (rows) => hydrateAudit("findings", rows) },
    { table: "freeze_requests", orderBy: "created_at", handler: (rows) => hydrateFreeze("freeze_requests", rows) },
    { table: "notification_deliveries", orderBy: "created_at", handler: (rows) => hydrateCommandCenter("notification_deliveries", rows) },
    { table: "review_decisions", orderBy: "created_at", handler: (rows) => hydrateStaff("review_decisions", rows) },
  ]);

  // Stage 4 — after freeze_requests (requestUuidIndex / requests
  // map) and review_decisions (decisionUuidIndex).
  await loadStage(adapter, [
    { table: "freeze_submissions", orderBy: "created_at", handler: (rows) => hydrateFreeze("freeze_submissions", rows) },
    { table: "freeze_confirmations", orderBy: "created_at", handler: (rows) => hydrateFreeze("freeze_confirmations", rows) },
    { table: "freeze_lifts", orderBy: "created_at", handler: (rows) => hydrateFreeze("freeze_lifts", rows) },
    { table: "freeze_followups", orderBy: "created_at", handler: (rows) => hydrateFreeze("freeze_followups", rows) },
    { table: "staff_legal_review_outcomes", orderBy: "created_at", handler: (rows) => hydrateStaff("staff_legal_review_outcomes", rows) },
  ]);

  // Phase B — snapshots last: the whole aggregate replaces the typed
  // reconstruction. Collect which runs / documents got a snapshot so
  // the finalize steps can skip them, and collect the activity-log
  // snapshots (aggregate "activity_log", app_id = the log name) for
  // Phase D — they hold the exact entries, hashes intact.
  const snapshotRunIds = new Set<string>();
  const snapshotDocumentIds = new Set<string>();
  const activityLogSnapshots: Array<{ logName: ActivityLogName; entries: AuditEntry[] }> = [];
  // Fix round 4, 2026-11-22: quarantine markers, one per log,
  // recorded when that log was quarantined (Phase D below).
  // The marker's id range names the orphaned tail so a later
  // hydration knows those rows were already reported and does
  // not re-report them — without it a healed log would keep
  // mirrorErrors above zero forever (the orphaned typed rows
  // stay in Postgres). The range is sound because entry ids are
  // assigned sequentially from log.length + 1: a genuinely new
  // row gets an id above throughId (the highest id known at
  // quarantine time), while a reused id inside the range lands
  // in the snapshot (the new row overwrites the old typed row),
  // so it is never dropped. One edge: a genuinely new row
  // written while the snapshot is stale AND whose id still falls
  // inside the range is suppressed without a diagnostic — the
  // rows still heal on the next snapshot re-mirror; the gap is
  // transient and the alternative (re-reporting) would keep the
  // steady state above zero.
  const quarantineMarkers = new Map<ActivityLogName, { fromId: string; throughId: string }>();
  await loadTable(adapter, "record_snapshots", "updated_at", (rows) => {
    for (const row of rows) {
      if (row.aggregate === "audit_runs" && typeof row.app_id === "string") snapshotRunIds.add(row.app_id);
      if (row.aggregate === "document_packages" && typeof row.app_id === "string") snapshotDocumentIds.add(row.app_id);
      if (row.aggregate === "activity_log" && isActivityLogName(row.app_id)) {
        const snapshot = row.snapshot as { entries?: unknown } | null;
        if (snapshot && Array.isArray(snapshot.entries)) {
          activityLogSnapshots.push({ logName: row.app_id, entries: snapshot.entries as AuditEntry[] });
        }
      }
      if (
        row.aggregate === "activity_log"
        && typeof row.app_id === "string"
        && row.app_id.endsWith(":quarantine")
      ) {
        const logName = row.app_id.slice(0, -":quarantine".length);
        const marker = row.snapshot as { fromId?: unknown; throughId?: unknown } | null;
        if (
          isActivityLogName(logName)
          && marker
          && typeof marker.fromId === "string"
          && typeof marker.throughId === "string"
        ) {
          quarantineMarkers.set(logName, { fromId: marker.fromId, throughId: marker.throughId });
        }
      }
    }
    hydrateOnboarding("record_snapshots", rows);
    hydrateAudit("record_snapshots", rows);
    hydrateDocuments("record_snapshots", rows);
    hydrateFreeze("record_snapshots", rows);
    hydrateCommandCenter("record_snapshots", rows);
    hydrateStaff("record_snapshots", rows);
    hydrateConsumerCredentials(rows);
    hydrateLeads(rows);
  });

  // Phase C — assemble the typed reconstructions that had no snapshot.
  __finalizeAuditHydration(snapshotRunIds);
  __finalizeDocumentsHydration(snapshotDocumentIds);

  // Phase D — the shared activity log, routed back to its four chains.
  await loadTable(adapter, "activity_log", "created_at", (rows) => {
    const byLog: Record<ActivityLogName, AuditEntry[]> = {
      documents: [],
      freeze: [],
      "command-center": [],
      staff: [],
      onboarding: [],
    };
    let unknown = 0;
    for (const row of rows) {
      const entry = activityLogEntryFromRow(row, __consumerAppIdForUuid);
      if (!entry) {
        unknown += 1;
        continue;
      }
      // Forced Phase 1 (e): route by the row's own app_id prefix
      // ("<log>:<entry id>", written by the mirror), falling back
      // to the action map. Routing by action alone dropped every
      // row whose action was missing from ACTIVITY_LOG_ACTIONS.
      const logName = activityLogNameForRow(row);
      if (!logName) {
        unknown += 1;
        continue;
      }
      byLog[logName].push(entry);
    }
    if (unknown > 0) {
      recordHydrationDiagnostic("activity_log", `${unknown} entr(ies) could not be routed to a log (unknown action or missing app_id) and were skipped.`);
    }
    const loaders: Record<ActivityLogName, (entries: AuditEntry[]) => void> = {
      documents: loadDocumentsLog,
      freeze: loadFreezeLog,
      "command-center": loadCommandCenterLog,
      staff: loadStaffLog,
      onboarding: loadOnboardingLog,
    };
    const verifiers: Record<ActivityLogName, () => boolean> = {
      documents: verifyDocumentsLog,
      freeze: verifyFreezeLog,
      "command-center": verifyCommandCenterActivityLog,
      staff: verifyStaffActivityLog,
      onboarding: verifyOnboardingActivityLog,
    };
    // Which typed rows carried a consumer uuid, by entry id — so
    // the snapshot fallback below can tell an entry whose consumer
    // genuinely does not resolve apart from one that never had
    // one (consumerId null is legitimate for system entries).
    const typedConsumerUuidByEntryId = new Map<string, string>();
    // The raw typed row, by entry id — so a poisoned snapshot
    // entry can be repaired from its own typed row (fix round 3,
    // 2026-11-22: normalizeSnapshotEntry recovers a null
    // consumerId from the row's consumer uuid).
    const rawByEntryId = new Map<string, Record<string, unknown>>();
    for (const row of rows) {
      const appId = row.app_id as string | undefined;
      const consumerUuidValue = row.consumer_id as string | undefined;
      if (typeof appId === "string" && typeof consumerUuidValue === "string" && consumerUuidValue.length > 0) {
        const sep = appId.indexOf(":");
        typedConsumerUuidByEntryId.set(sep >= 0 ? appId.slice(sep + 1) : appId, consumerUuidValue);
      }
      if (typeof appId === "string") {
        const sep = appId.indexOf(":");
        rawByEntryId.set(sep >= 0 ? appId.slice(sep + 1) : appId, row);
      }
    }
    for (const name of Object.keys(byLog) as ActivityLogName[]) {
      const snapshot = activityLogSnapshots.find((s) => s.logName === name);
      const typed = byLog[name];
      // Fix round 3, 2026-11-22: NORMALIZE the snapshot before
      // anything trusts it. The diagnostic round loaded it
      // VERBATIM, but a snapshot written from a pre-fix broken
      // load is poisoned forever — its entries carry createdAt in
      // PostgREST form ("...+00:00" instead of the "...Z" the
      // hash was computed over) and/or consumerId null, so they
      // can never verify. Every later append re-mirrored the
      // broken log, so the poison survived every hydration and
      // live kept failing with identical wording while the
      // round's own tests — which only ever built HEALTHY
      // snapshots — passed. Normalizing here heals it, and the
      // healed snapshot is re-mirrored below so the poison does
      // not come back on the next process start.
      let normalizedSnapshot: AuditEntry[] | null = null;
      let repaired = 0;
      if (snapshot) {
        normalizedSnapshot = [];
        for (const entry of snapshot.entries) {
          const fixed = normalizeSnapshotEntry(entry, rawByEntryId.get(entry.id), __consumerAppIdForUuid);
          normalizedSnapshot.push(fixed.entry);
          repaired += fixed.repaired;
        }
      }
      const snapshotOrdered = normalizedSnapshot ? orderByHashChain(normalizedSnapshot) : null;
      const typedOrdered = orderByHashChain(typed);
      const mergedOrdered = snapshotOrdered
        ? orderByHashChain([
            ...normalizedSnapshot!,
            ...typed.filter((e) => !normalizedSnapshot!.some((s) => s.id === e.id)),
          ])
        : typedOrdered;
      // Candidates, in trust order — each verified BEFORE loading.
      // A snapshot that fails is never trusted over typed rows
      // that verify: the old code loaded a failing snapshot alone
      // and reported the same hash-chain error live forever.
      let loaded: AuditEntry[];
      let loadedFrom: "merged" | "snapshot" | "typed" | "quarantined";
      // Fix round 4, 2026-11-22: the quarantine for an entry no
      // candidate can verify (live: onboarding audit-9). Set when
      // the else branch below truncates the log at the first
      // unverifiable entry; the diagnostic after loading names it.
      let quarantine: { entryId: string; kind: "link" | "hash"; detail: string; kept: number; leftOut: number } | null = null;
      if (snapshotOrdered && verifyAuditChain(mergedOrdered)) {
        loaded = mergedOrdered;
        loadedFrom = "merged";
      } else if (snapshotOrdered && verifyAuditChain(snapshotOrdered)) {
        // Fix round 6, 2026-11-22: the merged chain broke past the
        // snapshot, but its verified prefix may run PAST the
        // snapshot — typed rows that validly continue it (appended
        // after it by a process whose log started from the healed
        // snapshot) are a legitimate continuation, not dropped
        // rows. The old code loaded ONLY the snapshot here and
        // dropped every typed row past it, even the valid ones —
        // live: a 6-entry documents snapshot with 30 valid
        // continuations, all dropped with "their hashes do not
        // reproduce". Load the prefix instead; the rows after the
        // break are the superseded tail, reported below. The guard
        // keeps the snapshot itself as the floor: the chain walk
        // takes the snapshot entries first, so the prefix is never
        // shorter than the snapshot, but a fork mid-snapshot must
        // not truncate what already verified.
        const prefix = verifiedPrefix(mergedOrdered);
        loaded = prefix.length >= snapshotOrdered.length ? prefix : snapshotOrdered;
        loadedFrom = "snapshot";
      } else if (typed.length > 0 && verifyAuditChain(typedOrdered)) {
        loaded = typedOrdered;
        loadedFrom = "typed";
      } else if (!snapshotOrdered && typed.length === 0) {
        // Nothing persisted yet: the log is empty, not broken.
        // (An empty chain verifies vacuously, but the branches
        // above all require a snapshot or typed rows, so an empty
        // log reaches here — it must not be quarantined.)
        loaded = [];
        loadedFrom = "merged";
      } else {
        // Nothing verifies. Round 3 stopped here: it loaded the
        // broken chain as "unverified" and reported the same
        // hash-chain error on every process start, and its heal
        // never re-mirrored because the re-mirror below is gated
        // on `verifies`. The poison was permanent.
        //
        // The entry that breaks it is unrecoverable by any field
        // repair normalizeSnapshotEntry can do: createdAt is
        // already canonicalized, and a null consumerId can only be
        // recovered when the typed row's uuid still resolves — the
        // live audit-9 consumer's profile row was lost (mirror
        // queue cut off at a deploy cutover, mechanism A in
        // tests/activity-log-hydration-chain.test.ts), so nothing
        // in Postgres still holds its app id. A broken
        // previousHash link (predecessor superseded) and any other
        // field mismatch are equally unrepairable at load time.
        //
        // So quarantine: keep the longest verified prefix of the
        // best candidate (ties break toward the more trusted
        // source), load that as the log, and re-mirror it as the
        // healed snapshot below. The entries after the break stay
        // in Postgres as typed rows — queryable, never deleted —
        // and the diagnostic names the break exactly (kind +
        // reason), so the next live walk can confirm which shape
        // audit-9 is. New appends continue from the prefix
        // length, reusing the quarantined ids with fresh, valid
        // entries; the orphaned tail is recognised by the
        // dropped-rows split below and not re-reported on every
        // later hydration.
        const candidates: { entries: AuditEntry[]; from: "merged" | "snapshot" | "typed" }[] = [];
        if (snapshotOrdered) {
          candidates.push({ entries: mergedOrdered, from: "merged" });
          candidates.push({ entries: snapshotOrdered, from: "snapshot" });
        }
        if (typed.length > 0) candidates.push({ entries: typedOrdered, from: "typed" });
        let best: AuditEntry[] = [];
        for (const candidate of candidates) {
          const prefix = verifiedPrefix(candidate.entries);
          if (prefix.length > best.length) best = prefix;
        }
        // The first entry after the best prefix, in the candidate
        // it came from. A candidate that verifies would have been
        // taken above, so the entry after the longest prefix
        // always exists when any candidate is non-empty.
        const source = candidates.find((c) => verifiedPrefix(c.entries).length === best.length && c.entries.length > best.length)?.entries
          ?? candidates[0]?.entries
          ?? [];
        const broken = source[best.length];
        let detail = "no entries to inspect";
        let kind: "link" | "hash" = "hash";
        if (broken) {
          const chainBreak = firstChainBreak(source);
          // firstChainBreak walks from GENESIS, so on the ordered
          // candidate it reports exactly the entry after the
          // verified prefix.
          kind = chainBreak?.kind ?? "hash";
          detail = chainBreak?.detail ?? "entry does not verify";
          if (kind === "hash") {
            // Enrich a hash failure with the typed-row evidence:
            // a consumer uuid that does not resolve proves the
            // entry belongs to a consumer whose profile is gone
            // (mechanism A); a resolving consumer proves the
            // mismatch is in another stored field.
            const raw = rawByEntryId.get(broken.id);
            const uuid = raw?.consumer_id as string | undefined;
            if (typeof uuid === "string" && uuid.length > 0) {
              detail += __consumerAppIdForUuid(uuid) === undefined
                ? ` The typed row carries consumer uuid ${uuid.slice(0, 8)}… which does not resolve to a profile or session (the hash covers the consumer app id).`
                : ` The typed row's consumer resolves, so the mismatch is in another stored field.`;
            }
          }
        }
        const knownIds = new Set<string>();
        for (const entry of snapshotOrdered ?? []) knownIds.add(entry.id);
        for (const entry of typed) knownIds.add(entry.id);
        quarantine = {
          entryId: broken?.id ?? "unknown",
          kind,
          detail,
          kept: best.length,
          leftOut: Math.max(0, knownIds.size - best.length),
        };
        loaded = best;
        loadedFrom = "quarantined";
        // Record the quarantine durably so later hydrations know
        // the orphaned tail was already reported: a separate
        // record_snapshots row (aggregate "activity_log", app_id
        // "<log>:quarantine") carrying the id range of the tail.
        // The dropped-rows branch above suppresses rows inside
        // this range; without the marker the healed log would
        // re-report the same tail on every process start and
        // mirrorErrors could never reach zero. The marker row is
        // never overwritten by the log's own snapshot mirrors
        // (those write app_id "<log>"), and a later quarantine
        // overwrites it with the new range.
        const throughNumber = Math.max(
          0,
          ...[...knownIds].map((id) => auditEntryNumber(id) ?? 0),
        );
        if (broken) {
          mirrorSnapshot("activity_log", `${name}:quarantine`, null, {
            fromId: broken.id,
            throughId: throughNumber > 0 ? `audit-${throughNumber}` : broken.id,
            kind,
            detail,
            at: new Date().toISOString(),
          });
        }
      }
      // Fix round 6: how many typed rows past the snapshot the
      // loaded prefix recovered (0 when the prefix is just the
      // snapshot — the second-genesis shape). The re-mirror below
      // must fire for a recovery: without it the healed snapshot
      // would stay stale and the next hydration would drop the
      // same rows again.
      const recovered =
        loadedFrom === "snapshot" ? loaded.length - (snapshot?.entries.length ?? 0) : 0;
      loaders[name](loaded);
      const verifies = verifiers[name]();
      if (loadedFrom === "snapshot" && snapshot) {
        // Diagnostic fix round, 2026-11-22: a typed row appended
        // past a stale snapshot can carry a fidelity loss the hash
        // cannot survive — an unresolvable consumer (the hash
        // covers the consumer app id; the typed row stores only
        // the uuid) or a field the typed row does not reproduce
        // exactly. Loading it poisons the exact snapshot chain,
        // so the whole log then fails verification at every later
        // hydration. The dropped rows stay in Postgres as
        // queryable typed rows; the gap is named in the
        // diagnostic instead of failing the log silently.
        //
        // Fix round 4: a dropped row is NOT reported when it is
        // covered by this log's quarantine marker (recorded when
        // the log was quarantined, see below) — it is the orphaned
        // tail of that quarantine, already named then. Without
        // this, a healed log would re-report the same tail on
        // every process start and mirrorErrors could never reach
        // zero. A dropped row outside the marker's range is
        // genuinely new (written after the snapshot) and is
        // reported as before. When nothing fresh was dropped,
        // no diagnostic is recorded at all.
        //
        // Fix round 6: "dropped" now means "not in the LOADED
        // prefix", not "not in the snapshot" — the rows that
        // validly continue the snapshot were recovered above and
        // are not dropped. And the marker is EXTENDED over the
        // dropped tail: the old code only ever covered the
        // original quarantine's range, so a tail written after it
        // was "fresh" on every process start and the same failure
        // re-reported forever (live: 30 documents rows, every
        // hydration). Extending the marker makes the failure
        // diagnosed once — the next hydration suppresses these ids
        // as already-reported. Recovered ids are in the loaded
        // prefix, never in the dropped set, so the marker cannot
        // swallow a row the loader trusts; a later append reusing
        // a dropped id overwrites its typed row and lands in the
        // snapshot, so it is loaded, not dropped. The break itself
        // is named (kind + first failing entry) instead of
        // claiming a hash failure for every shape — the old
        // message said "their hashes do not reproduce" even for a
        // link break.
        const loadedIds = new Set(loaded.map((e) => e.id));
        const dropped = typed.filter((e) => !loadedIds.has(e.id));
        const marker = quarantineMarkers.get(name);
        const fresh = dropped.filter((e) => !isCoveredByQuarantine(e.id, marker));
        const orphaned = dropped.length - fresh.length;
        if (fresh.length > 0) {
          const chainBreak = firstChainBreak(mergedOrdered);
          const unresolved = fresh.filter(
            (e) => e.consumerId === null && typedConsumerUuidByEntryId.has(e.id),
          ).length;
          const reason = chainBreak
            ? `${chainBreak.kind} at ${chainBreak.entryId}: ${chainBreak.detail}`
            : "their hashes do not reproduce from the typed rows";
          recordHydrationDiagnostic(
            "activity_log",
            `Dropped ${fresh.length} typed ${name} log row(s) written after the latest snapshot: ${reason}. ` +
              (unresolved > 0
                ? `${unresolved} with a consumer uuid that did not resolve to a profile (the hash covers the consumer app id, the typed row stores only the uuid). `
                : "") +
              `Loaded the ${loaded.length} verified entr(ies) before the break (the snapshot held ${snapshot.entries.length}); the dropped rows remain in Postgres.` +
              (orphaned > 0 ? ` ${orphaned} older orphaned row(s) were not re-reported (already quarantined).` : "") +
              ` The healed snapshot was re-mirrored and the quarantine extended over the dropped rows, so they are not re-reported on later hydrations.`,
          );
          const droppedNumbers = fresh
            .map((e) => auditEntryNumber(e.id))
            .filter((n): n is number => n !== null);
          if (droppedNumbers.length > 0) {
            const existingFrom = marker ? auditEntryNumber(marker.fromId) : null;
            const existingThrough = marker ? auditEntryNumber(marker.throughId) : null;
            const fromNum = Math.min(...droppedNumbers, existingFrom ?? Infinity);
            const throughNum = Math.max(...droppedNumbers, existingThrough ?? 0);
            const extended = { fromId: `audit-${fromNum}`, throughId: `audit-${throughNum}` };
            mirrorSnapshot("activity_log", `${name}:quarantine`, null, {
              ...extended,
              kind: chainBreak?.kind ?? "hash",
              detail: chainBreak?.detail ?? "dropped rows",
              at: new Date().toISOString(),
            });
            quarantineMarkers.set(name, extended);
          }
        }
      }
      if (loadedFrom === "typed" && snapshotOrdered) {
        recordHydrationDiagnostic(
          "activity_log",
          `The ${name} log snapshot failed chain verification (first unverifiable entry: ${firstFailingEntryId(snapshotOrdered) ?? "unknown"}); loaded the typed rows instead (${typed.length} entries).`,
        );
      }
      if (verifies && (repaired > 0 || loadedFrom === "typed" || loadedFrom === "quarantined" || recovered > 0)) {
        // Heal the stored snapshot durably: re-mirror the verified
        // log so the next process start loads exact entries
        // instead of re-poisoning itself. Without this the repair
        // above would heal only this process and the poison would
        // return on the next restart. The quarantine above is
        // included: its healed snapshot is the truncated prefix,
        // and re-mirroring it is what stops the failure from
        // recurring — round 3 gated this on `verifies` alone and
        // the broken log never verified, so the poison was never
        // rewritten.
        mirrorActivityLogSnapshot(name, loaded);
        if (repaired > 0) {
          recordHydrationDiagnostic(
            "activity_log",
            `Repaired ${repaired} entr(ies) in the ${name} log snapshot (createdAt re-formatted and/or consumer recovered from the typed row) and re-mirrored the healed snapshot.`,
          );
        }
      }
      if (loadedFrom === "quarantined" && quarantine) {
        // The quarantine itself is the diagnostic, recorded after
        // the re-mirror above so its "was re-mirrored" is already
        // true. It names the entry, the kind of failure, and the
        // reason, so the next live walk can confirm which shape
        // audit-9 is.
        recordHydrationDiagnostic(
          "activity_log",
          `Quarantined the ${name} log at ${quarantine.entryId} (${quarantine.kind}: ${quarantine.detail}). ` +
            `Loaded the ${quarantine.kept} verified entr(ies) before it; ${quarantine.leftOut} later entr(ies) remain in Postgres as typed rows and are not in the live log. The healed snapshot was re-mirrored and the quarantine recorded, so the left-out rows are not re-reported on later hydrations.`,
        );
      }
      if (!verifies) {
        recordHydrationDiagnostic(
          "activity_log",
          `Hash chain verification failed after hydration for the ${name} log (first unverifiable entry: ${firstFailingEntryId(loaded) ?? "unknown"}).`,
        );
      }
    }
  });

  // Phase E — freeze id counters.
  reseedFreezeCounters();

  // Vault secrets last: durable ciphertext rows (migration 0014)
  // reload into the in-memory map so a stored secret survives a
  // process restart before any job needs it. No dependency on the
  // stages above; hydrateVaultSecrets never throws and skips the
  // probe row, so a missing table (0014 unapplied) is only a
  // diagnostic, never a failed hydration.
  await hydrateVaultSecrets();
}
