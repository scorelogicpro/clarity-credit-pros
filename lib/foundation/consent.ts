/**
 * Consent ledger — Master Prompt I.6, I.10.
 *
 * `consumer_authorizations` is the single consent ledger for all three
 * engines. Every authorization is specific, timestamped, revocable where
 * appropriate, and auditable. Preparation consent never implies
 * submission consent. Nothing is alleged, sworn, submitted, or
 * transmitted without a matching authorization row.
 *
 * Tier 1: this module is now a ledger, not only a checker. `recordConsent`
 * / `revokeConsent` / `listConsents` are the write/read paths; every
 * record is mirrored to `consumer_authorizations` (typed row + snapshot)
 * and the table's `scope` column is CHECK-constrained to the 11 scopes
 * below (migration 0009). The freeze engine's `saveConsentRecords`
 * mirrors the same rows by the same deterministic id, so the two paths
 * write one ledger, not two.
 */

import { mirrorSnapshot, mirrorUpsert } from "@/lib/integrations/supabase-client";
import { consumerUuid, uuidFor } from "@/lib/foundation/uuid";

export const CONSENT_SCOPES = [
  "credit_report_upload_and_analysis",
  "identity_document_processing",
  "dispute_document_generation",
  "consumer_signature_on_document",
  "mailing_dispute_package",
  "consumer_disclosure_retrieval",
  "security_freeze_correspondence",
  "external_submission",
  "regulatory_complaint_preparation",
  "regulatory_complaint_submission",
  "ongoing_freeze_monitoring",
] as const;

export type ConsentScope = (typeof CONSENT_SCOPES)[number];

export interface ConsentRecord {
  id: string;
  consumerId: string;
  scope: ConsentScope;
  granted: boolean;
  grantedAt: string; // ISO timestamp
  revokedAt: string | null;
  /** Destination / document list, where the scope requires it (I.10). */
  destination?: string;
  documentIds?: string[];
}

export function isConsentActive(record: ConsentRecord, now = new Date()): boolean {
  if (!record.granted) return false;
  if (record.revokedAt && new Date(record.revokedAt) <= now) return false;
  return true;
}

/**
 * A transmission (mailing / submission) requires a matching authorization
 * row holding approval, date, time, destination, and document list (test 9).
 * `findTransmissionAuthorization` returns the matching row itself, so a
 * submission can store the row's real id (F-S4-12) instead of the scope
 * name; `hasTransmissionAuthorization` is the boolean view of the same
 * match.
 */
export function findTransmissionAuthorization(
  records: ConsentRecord[],
  scope: Extract<ConsentScope, "mailing_dispute_package" | "external_submission" | "regulatory_complaint_submission">,
  destination: string,
  documentIds: string[],
): ConsentRecord | null {
  return (
    records.find(
      (r) =>
        r.scope === scope &&
        isConsentActive(r) &&
        r.destination === destination &&
        documentIds.every((d) => r.documentIds?.includes(d)),
    ) ?? null
  );
}

export function hasTransmissionAuthorization(
  records: ConsentRecord[],
  scope: Extract<ConsentScope, "mailing_dispute_package" | "external_submission" | "regulatory_complaint_submission">,
  destination: string,
  documentIds: string[],
): boolean {
  return findTransmissionAuthorization(records, scope, destination, documentIds) !== null;
}

// --- Ledger: record / revoke / list (Tier 1) ----------------------------

const ledger = new Map<string, ConsentRecord>();
let consentCounter = 0;

function sameDocumentList(a: string[] | undefined, b: string[] | undefined): boolean {
  const left = [...(a ?? [])].sort();
  const right = [...(b ?? [])].sort();
  return left.length === right.length && left.every((v, i) => v === right[i]);
}

function mirrorConsent(record: ConsentRecord): void {
  mirrorUpsert("consumer_authorizations", {
    id: uuidFor("consumer_authorizations", record.id),
    app_id: record.id,
    consumer_id: consumerUuid(record.consumerId),
    scope: record.scope,
    granted: record.granted,
    granted_at: record.grantedAt,
    revoked_at: record.revokedAt,
    destination: record.destination ?? null,
    document_ids: record.documentIds ?? [],
  });
  mirrorSnapshot("consumer_authorizations", record.id, record.consumerId, record);
}

export interface RecordConsentInput {
  consumerId: string;
  scope: ConsentScope;
  /** Destination / document list, where the scope requires it (I.10). */
  destination?: string;
  documentIds?: string[];
  /** Defaults to now. A backdated grant is never invented: callers pass
   *  a timestamp only when it is the real time the consumer granted it. */
  grantedAt?: string;
}

/**
 * Record one consent in the ledger. The scope must be one of the 11
 * I.10 scopes (anything else throws — the DB CHECK in migration 0009
 * enforces the same rule server-side). Recording is idempotent: an
 * already-active record for the same consumer, scope, destination, and
 * document list is returned unchanged instead of duplicated. A revoked
 * record is never silently re-activated by a second record call for
 * the same scope — revoke first, then record a fresh grant.
 */
export function recordConsent(input: RecordConsentInput): ConsentRecord {
  if (!input.consumerId) throw new Error("recordConsent requires a consumerId.");
  if (!(CONSENT_SCOPES as readonly string[]).includes(input.scope)) {
    throw new Error(`Unknown consent scope: ${String(input.scope)} (I.10 lists 11 scopes).`);
  }
  const grantedAt = input.grantedAt ?? new Date().toISOString();
  for (const existing of ledger.values()) {
    if (
      existing.consumerId === input.consumerId &&
      existing.scope === input.scope &&
      (existing.destination ?? undefined) === (input.destination ?? undefined) &&
      sameDocumentList(existing.documentIds, input.documentIds) &&
      isConsentActive(existing, new Date(grantedAt))
    ) {
      return existing;
    }
  }
  consentCounter += 1;
  const record: ConsentRecord = {
    id: `consent_${Date.now().toString(36)}_${consentCounter}_${Math.random().toString(36).slice(2, 8)}`,
    consumerId: input.consumerId,
    scope: input.scope,
    granted: true,
    grantedAt,
    revokedAt: null,
    destination: input.destination,
    documentIds: input.documentIds ? [...input.documentIds] : undefined,
  };
  ledger.set(record.id, record);
  mirrorConsent(record);
  return record;
}

/**
 * Revoke a consent. The record stays in the ledger (auditable) with
 * `revokedAt` set; `isConsentActive` then returns false. Revoking an
 * already-revoked or unknown record returns null.
 */
export function revokeConsent(id: string, revokedAt?: string): ConsentRecord | null {
  const record = ledger.get(id);
  if (!record || record.revokedAt) return null;
  record.revokedAt = revokedAt ?? new Date().toISOString();
  mirrorConsent(record);
  return record;
}

/** One consumer's consents, oldest first; optionally filtered to a scope. */
export function listConsents(consumerId: string, scope?: ConsentScope): ConsentRecord[] {
  return [...ledger.values()]
    .filter((r) => r.consumerId === consumerId && (!scope || r.scope === scope))
    .sort((a, b) => a.grantedAt.localeCompare(b.grantedAt));
}

export function getConsent(id: string): ConsentRecord | undefined {
  return ledger.get(id);
}

/** For tests: clear the in-memory ledger between cases. */
export function __clearConsentLedgerForTests(): void {
  ledger.clear();
  consentCounter = 0;
}

/**
 * Erasure (Forced Phase 1 (a)): forget every consent record for
 * one consumer. The ledger is in-memory only; the Postgres mirror
 * (consumer_authorizations) is deleted by the freeze-store
 * erasure. Returns the number of records forgotten.
 */
export function deleteConsentsForConsumer(consumerId: string): number {
  let n = 0;
  for (const [id, record] of [...ledger]) {
    if (record.consumerId === consumerId) {
      ledger.delete(id);
      n += 1;
    }
  }
  return n;
}
