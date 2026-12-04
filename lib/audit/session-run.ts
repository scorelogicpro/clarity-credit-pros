/**
 * Session audit run — the audit over a session's stored extracted
 * report documents (Master Prompt Part III, session path of
 * POST /api/audit/run).
 *
 * Shared by two callers that used to duplicate this logic:
 * - POST /api/audit/run { sessionId } (the manual run from the
 *   documents / audit / game-plan pages).
 * - The extraction pipeline (lib/audit/extraction-pipeline.ts),
 *   which auto-runs the audit the moment a read lands, so the
 *   chain upload → extraction → audit → game plan completes with
 *   no further prompt (Phase 3, forced completion, 2026-11-21).
 *
 * The audit is deterministic rules in code; the §14 second-pass
 * model review follows asynchronously after the run is returned
 * (runAuditWithAsyncSecondPassReview), so calling this never waits
 * on a model call. The run id is recorded on the session as
 * auditRunId and the tracking log opens at audit completion, the
 * same as the route path. Returns null when the session holds no
 * extracted report documents yet — there is nothing to audit — so
 * a read that produced no documents (e.g. unattributed-only) is
 * not an audit failure.
 */

import { createHash } from "crypto";
import { runAudit, type RunAuditInput } from "./engine";
import { getAudit } from "./store";
import { ingestReports } from "./ingestion";
import { extractItems } from "./extraction";
import { isForensicV2Available, runForensicV2 } from "./forensic-v2/run";
import { openTrackingLogForAudit } from "@/lib/documents/engine";
import { listFraudAlerts, listFreezeConfirmations } from "@/lib/freeze/store";
import { getSession, saveSession, type OnboardingSession } from "@/lib/onboarding/store";
import type { AuditRun } from "./types";
import type { Bureau } from "@/lib/onboarding/first-look";

/** The session's legal name (§6.1, S2-08): mailing first + middle + last
 *  name from the stored contact, as on government ID. Null when
 *  the session holds no name — the §6.1 name check then simply
 *  does not run, and no name is ever guessed. */
export function sessionLegalName(session: OnboardingSession): string | null {
  const name = [session.contact.mailingFirstName, session.contact.mailingMiddleName ?? null, session.contact.mailingLastName]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .map((part) => part.trim())
    .join(" ");
  return name.length > 0 ? name : null;
}

/** Freeze / fraud-alert confirmations the freeze store holds for a
 *  consumer, in the engine's shape. Only bureau agencies map to a
 *  §6.5 bureau (experian / equifax / transunion slugs); specialty
 *  agencies have no §6.5 check and are skipped, never forced onto
 *  a bureau. A confirmation with no usable effective date is
 *  skipped — the §6.5 effective-date check needs a real date. */
const AGENCY_BUREAU: Record<string, Bureau> = {
  experian: "Experian",
  equifax: "Equifax",
  transunion: "TransUnion",
};

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function freezeConfirmationsForConsumer(consumerId: string): {
  bureau: Bureau;
  effectiveDate: string;
  kind: "freeze" | "fraud_alert";
}[] {
  const out: { bureau: Bureau; effectiveDate: string; kind: "freeze" | "fraud_alert" }[] = [];
  for (const confirmation of listFreezeConfirmations().filter((c) => c.consumerId === consumerId)) {
    const bureau = AGENCY_BUREAU[confirmation.agencyId.toLowerCase()];
    if (!bureau) continue;
    const effective = confirmation.evidence.effectiveDate ?? confirmation.confirmedAt.slice(0, 10);
    if (!isValidIsoDate(effective)) continue;
    out.push({ bureau, effectiveDate: effective, kind: "freeze" });
  }
  for (const alert of listFraudAlerts().filter((a) => a.consumerId === consumerId)) {
    const bureau = AGENCY_BUREAU[alert.bureauId.toLowerCase()];
    if (!bureau) continue;
    const effective = alert.placedAt.slice(0, 10);
    if (!isValidIsoDate(effective)) continue;
    out.push({ bureau, effectiveDate: effective, kind: "fraud_alert" });
  }
  return out;
}

export interface SessionAuditOverrides {
  /** A body-supplied legal name wins over the session's stored one. */
  legalName?: string | null;
  /** A body-supplied freeze list wins over the freeze store's. */
  freezeConfirmations?: { bureau: Bureau; effectiveDate: string; kind: "freeze" | "fraud_alert" }[];
  /** §9 within-30-days row: validation-notice dates by account permanent id. */
  collectorNoticeDates?: Record<string, string>;
  /** "Today" for the §1692g window (ISO). */
  todayIso?: string;
  /** §1681c-2 Block: item ids whose four elements are complete. */
  blockReadyItemIds?: string[];
  /** §9 furnisher proof: item ids with documentary proof. */
  documentaryProofItemIds?: string[];
  /** §6.9 Unsupported: item ids the §7 record shows could not be supported. */
  unsupportedItemIds?: string[];
}

/**
 * Run the audit over a session's stored extracted report
 * documents. Returns the run, or null when the session holds no
 * extracted documents yet. Records the run id on the session and
 * opens the tracking log, exactly as POST /api/audit/run does.
 */
/** Fingerprint of the report set a run was built from. */
/** Bumped whenever the v2.0 scoping, mapping or evidence check changes. */
export const V2_ENGINE_REVISION = "2.0-r4";

export function reportsFingerprint(session: OnboardingSession): string {
  // The engine revision is part of the key: a changed audit engine
  // re-audits an unchanged report set instead of serving the old run.
  return createHash("sha256").update(`${V2_ENGINE_REVISION}|${JSON.stringify(session.reportDocuments ?? [])}`).digest("hex").slice(0, 16);
}

const inFlight = new Map<string, Promise<AuditRun | null>>();

export async function runSessionAudit(
  session: OnboardingSession,
  overrides: SessionAuditOverrides = {},
): Promise<AuditRun | null> {
  if (!session.reportDocuments || session.reportDocuments.length === 0) return null;
  // Linking writes each account's cross-bureau key into the documents;
  // link first so the fingerprint is the same on every call.
  ingestReports(session.reportDocuments);
  const fingerprint = reportsFingerprint(session);
  const hasOverrides = Object.values(overrides).some((v) => v !== undefined && !(Array.isArray(v) && v.length === 0));
  // An unchanged report set reuses its stored v2.0 run: the model
  // audit is not re-run because a page was opened.
  const storedRunId = (getSession(session.id) ?? session).auditRunId;
  if (!hasOverrides && storedRunId) {
    const stored = getAudit(storedRunId);
    if (stored?.forensicV2?.reportsFingerprint === fingerprint) return stored;
  }
  const key = `${session.id}|${fingerprint}|${hasOverrides ? JSON.stringify(overrides) : ""}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const work = (async () => {
    const auditInput = {
      consumerId: session.consumerId,
      reports: session.reportDocuments,
      goalSummary: session.profile.goal_summary ?? null,
      goalCategory: session.profile.goal_category ?? null,
      legalName: overrides.legalName ?? sessionLegalName(session),
      freezeConfirmations: overrides.freezeConfirmations ?? freezeConfirmationsForConsumer(session.consumerId),
      collectorNoticeDates: overrides.collectorNoticeDates,
      todayIso: overrides.todayIso,
      blockReadyItemIds: overrides.blockReadyItemIds,
      documentaryProofItemIds: overrides.documentaryProofItemIds,
      unsupportedItemIds: overrides.unsupportedItemIds,
    };
    const run = await runForensicAudit(auditInput, fingerprint);
    const current = getSession(session.id) ?? session;
    current.auditRunId = run.id;
    saveSession(current);
    // S3-16: the tracking log opens at audit completion.
    openTrackingLogForAudit(run, current.consumerId);
    return run;
  })();
  inFlight.set(key, work);
  try {
    return await work;
  } finally {
    inFlight.delete(key);
  }
}

/** Re-read the session by id and run the audit over its stored
 *  documents. Null when the session does not exist or holds no
 *  extracted documents yet. */
export function runSessionAuditById(
  sessionId: string,
  overrides: SessionAuditOverrides = {},
): Promise<AuditRun | null> {
  const session = getSession(sessionId);
  if (!session) return Promise.resolve(null);
  return runSessionAudit(session, overrides);
}

/** Forensic Auditor v2.0 over a report set: the model runs the v2.0
 *  prompt per scope, code verifies every reported value, then the
 *  engine builds the run. Without the model configured the audit is
 *  refused (AUDIT_MODEL_REQUIRED) — there is no rule-engine fallback.
 *  (Tests without the model use the registered finding fixture.) */
export async function runForensicAudit(input: RunAuditInput, fingerprint?: string): Promise<AuditRun> {
  if (!isForensicV2Available()) return runAudit(input);
  ingestReports(input.reports);
  const { items, accounts } = extractItems(input.reports);
  const v2 = await runForensicV2({ reports: input.reports, accounts, items, todayIso: input.todayIso });
  if (fingerprint) v2.report.reportsFingerprint = fingerprint;
  return runAudit({ ...input, forensicV2: v2 });
}
