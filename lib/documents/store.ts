/**
 * Documents store — Master Prompt I.6 (dispute tables), I.5.
 *
 * Persistence is Postgres (Supabase) with an in-memory fallback.
 * Every save mirrors the record to its typed table — confirmation_sets,
 * document_packages, document_signatures, document_mailing_authorizations,
 * document_tracking_logs, document_response_audits, document_escalations
 * — plus a whole-record snapshot row. When Supabase is not configured
 * the mirror is a no-op and this store behaves exactly as the Session 3
 * in-memory store. Nothing here is presented as persisted to a database
 * unless the repository reports postgres mode.
 *
 * Typed-row notes:
 * - All Session 3 tables use text ids (the app's `confirm-…`, `pkg-…`,
 *   `sig-…`, `auth-…`, `track-…`, `resp-audit-…`, `esc-…`), so typed
 *   rows alone can rebuild every record.
 * - The consumer profile on a DisputeDocument (legal name, address,
 *   date of birth, SSN last four) has no typed column home: it lives
 *   in the snapshot only. A typed-only rebuild uses an empty profile
 *   (documented in SUPABASE-DATA-LAYER-REPORT.md).
 * - Signatures and mailing authorizations are embedded on the
 *   DisputeDocument AND stored in their own tables; the typed rebuild
 *   reattaches them by document id. The document's openedAt is
 *   recovered from its signature event when one exists.
 * - consumer_fact_confirmations and the Session 0 dispute_* tables
 *   (dispute_documents, dispute_mailings, dispute_tracking_log,
 *   dispute_progress_notes, dispute_responses, response_audits,
 *   dispute_escalations) are NOT written: the Session 3 run-level
 *   tables above are the app's records, and the card-answer enum
 *   ("yes"/"no"/"not_sure"/"ready") does not map onto the
 *   fact-confirmation enum without interpretation. Answers live in
 *   the confirmation set's cards jsonb and in the snapshot.
 *
 * Every action that changes a document, a signature, a mailing, or a
 * tracking row is also written to the Session 0 hash-chained activity
 * log by the engine (see engine.ts) — the log is the audit trail, not
 * this store.
 */

import type {
  ConfirmationSet,
  DisputeDocument,
  Escalation,
  FurnisherCheck,
  MailingAuthorization,
  ResponseAudit,
  SavedSignature,
  SignatureEvent,
  TrackingLog,
} from "./types";
import { mirrorDelete, mirrorSnapshot, mirrorUpsert } from "@/lib/integrations/supabase-client";

const confirmationSets = new Map<string, ConfirmationSet>();
const documents = new Map<string, DisputeDocument>();
const signatures = new Map<string, SignatureEvent>();
const authorizations = new Map<string, MailingAuthorization>();
const trackingLogs = new Map<string, TrackingLog>();
const responseAudits = new Map<string, ResponseAudit>();
const escalations = new Map<string, Escalation>();
/** § 1022.43 checks, persisted per finding (S6-26) — previously
 *  the check existed only on the Doc G letter as furnisherCheckId,
 *  with its outcome nowhere. */
const furnisherChecks = new Map<string, FurnisherCheck>();

/** Persist one recorded § 1022.43 check (S6-26). Keyed by finding
 *  id; a re-recorded check for the same finding replaces the
 *  earlier one (the latest check is the operative one). */
export function saveFurnisherCheck(check: FurnisherCheck): void {
  furnisherChecks.set(check.findingId, check);
  mirrorSnapshot("furnisher_checks", check.id, null, check);
}

export function getFurnisherCheck(findingId: string): FurnisherCheck | undefined {
  return furnisherChecks.get(findingId);
}

export function listFurnisherChecks(): FurnisherCheck[] {
  return [...furnisherChecks.values()];
}

export function saveConfirmationSet(set: ConfirmationSet): void {
  confirmationSets.set(set.id, set);
  mirrorUpsert("confirmation_sets", {
    id: set.id,
    app_id: set.id,
    audit_run_id: set.auditRunId,
    consumer_id: set.consumerId,
    cards: set.cards,
    created_at: set.createdAt,
    updated_at: set.updatedAt,
  });
  mirrorSnapshot("confirmation_sets", set.id, set.consumerId, set);
}
export function getConfirmationSet(id: string): ConfirmationSet | undefined {
  return confirmationSets.get(id);
}
export function listConfirmationSets(): ConfirmationSet[] {
  return [...confirmationSets.values()];
}

export function saveDocument(doc: DisputeDocument): void {
  documents.set(doc.id, doc);
  mirrorUpsert("document_packages", {
    id: doc.id,
    app_id: doc.id,
    audit_run_id: doc.auditRunId,
    confirmation_set_id: doc.confirmationSetId,
    consumer_id: doc.consumerId,
    bureau: doc.bureau,
    letter: doc.letter,
    title: doc.title,
    recipient_type: doc.recipientType,
    recipient_name: doc.recipientName,
    recipient_address: doc.recipientAddress,
    finding_ids: doc.findingIds,
    item_ids: doc.itemIds,
    authority_ids: doc.authorityIds,
    body: doc.body,
    version: doc.version,
    quality_gate_passed: doc.qualityGate.passed,
    quality_gate_failures: doc.qualityGate.failures,
    readiness: doc.readiness,
    has_identity_enclosures: doc.hasIdentityEnclosures,
    missing_enclosures: doc.missingEnclosures,
    furnisher_check_id: doc.furnisherCheckId,
    tracking_number: doc.trackingNumber,
    mail_date: doc.mailDate,
    created_at: doc.createdAt,
  });
  mirrorSnapshot("document_packages", doc.id, doc.consumerId, doc);
}
export function getDocument(id: string): DisputeDocument | undefined {
  return documents.get(id);
}
export function listDocuments(): DisputeDocument[] {
  return [...documents.values()];
}
/** Remove a stored document (S3-02c): a letter whose finding can
 *  no longer be regenerated after a confirmation answer changes is
 *  removed rather than left stale. The Postgres mirror is deleted
 *  too; the hash-chained activity log keeps the record that the
 *  document existed. */
export function removeDocument(id: string): void {
  const doc = documents.get(id);
  if (!doc) return;
  documents.delete(id);
  mirrorDelete("document_packages", "id", id);
}

export function saveSignature(event: SignatureEvent): void {
  signatures.set(event.id, event);
  mirrorUpsert("document_signatures", {
    id: event.id,
    app_id: event.id,
    document_id: event.documentId,
    document_version: event.documentVersion,
    consumer_id: event.consumerId,
    signature_text: event.signatureText,
    method: event.method,
    statement_checked: event.statementChecked,
    opened_at: event.openedAt,
    signed_at: event.signedAt,
  });
  mirrorSnapshot("document_signatures", event.id, event.consumerId, event);
}
export function getSignature(id: string): SignatureEvent | undefined {
  return signatures.get(id);
}

/**
 * Saved signature (S3-21): one per consumer, kept so the consumer
 * can re-apply it to each document by tapping — the engine never
 * auto-applies a saved signature. A drawn signature is stored as
 * the consumer's own image data URL; a typed signature as text.
 * There is no typed table for this; it lives in the snapshot only.
 */
const savedSignatures = new Map<string, SavedSignature>();

export function saveSavedSignature(sig: SavedSignature): void {
  savedSignatures.set(sig.consumerId, sig);
  mirrorSnapshot("saved_signatures", sig.consumerId, sig.consumerId, sig);
}
export function getSavedSignature(consumerId: string): SavedSignature | undefined {
  return savedSignatures.get(consumerId);
}
export function removeSavedSignature(consumerId: string): void {
  savedSignatures.delete(consumerId);
  mirrorDelete("saved_signatures", "id", consumerId);
}

export function saveAuthorization(auth: MailingAuthorization): void {
  authorizations.set(auth.id, auth);
  mirrorUpsert("document_mailing_authorizations", {
    id: auth.id,
    app_id: auth.id,
    document_id: auth.documentId,
    approval: auth.approval,
    date: auth.date,
    time: auth.time,
    destination: auth.destination,
    document_list: auth.documentList,
    consumer_id: auth.consumerId,
    created_at: auth.createdAt,
  });
  mirrorSnapshot("document_mailing_authorizations", auth.id, auth.consumerId, auth);
}
export function getAuthorizationForDocument(documentId: string): MailingAuthorization | undefined {
  return [...authorizations.values()].find((a) => a.documentId === documentId);
}

export function saveTrackingLog(log: TrackingLog): void {
  trackingLogs.set(log.id, log);
  mirrorUpsert("document_tracking_logs", {
    id: log.id,
    app_id: log.id,
    audit_run_id: log.auditRunId,
    consumer_id: log.consumerId,
    rows: log.rows,
    created_at: log.createdAt,
    updated_at: log.updatedAt,
  });
  mirrorSnapshot("document_tracking_logs", log.id, log.consumerId, log);
}
export function getTrackingLog(id: string): TrackingLog | undefined {
  return trackingLogs.get(id);
}
export function listTrackingLogs(): TrackingLog[] {
  return [...trackingLogs.values()];
}

export function saveResponseAudit(audit: ResponseAudit): void {
  responseAudits.set(audit.id, audit);
  mirrorUpsert("document_response_audits", {
    id: audit.id,
    app_id: audit.id,
    response_id: audit.responseId,
    issues_addressed: audit.issuesAddressed,
    issues_unanswered: audit.issuesUnanswered,
    evidence_compared: audit.evidenceCompared,
    newly_reported: audit.newlyReported,
    remaining_inaccuracies: audit.remainingInaccuracies,
    duties_satisfied: audit.dutiesSatisfied,
    frivolous_claimed: audit.frivolousDetermination.claimed,
    frivolous_notice_met: audit.frivolousDetermination.noticeRequirementsMet,
    reinsertion_detected: audit.reinsertionDetected,
    attorney_referral_flag: audit.attorneyReferralFlag,
    next_steps: audit.nextSteps,
    proposed_documents: audit.proposedDocuments,
  });
  mirrorSnapshot("document_response_audits", audit.id, null, audit);
}
export function getResponseAudit(id: string): ResponseAudit | undefined {
  return responseAudits.get(id);
}
/**
 * Session 5 additive export: list every stored response audit. The
 * audit itself carries no consumer id; callers scope it through the
 * tracking log, whose progress notes name the audit id.
 */
export function listResponseAudits(): ResponseAudit[] {
  return [...responseAudits.values()];
}

export function saveEscalation(esc: Escalation): void {
  escalations.set(esc.id, esc);
  mirrorUpsert("document_escalations", {
    id: esc.id,
    app_id: esc.id,
    finding_id: esc.findingId,
    step: esc.step,
    reason: esc.reason,
    created_at: esc.createdAt,
  });
  mirrorSnapshot("document_escalations", esc.id, null, esc);
}
export function listEscalations(): Escalation[] {
  return [...escalations.values()];
}

export function clearDocumentsStore(): void {
  confirmationSets.clear();
  documents.clear();
  signatures.clear();
  authorizations.clear();
  trackingLogs.clear();
  responseAudits.clear();
  escalations.clear();
  furnisherChecks.clear();
}

/**
 * Erasure (Forced Phase 1 (a)): delete every documents record for
 * one consumer — confirmation sets, derived letters (documents),
 * signatures, saved signatures, mailing authorizations, tracking
 * logs, response audits, escalations, and § 1022.43 checks — in
 * memory and in Postgres.
 *
 * Scoping: most records carry consumerId directly. Response
 * audits and escalations carry none — they are scoped through the
 * findings they cover, so the caller passes the finding ids of
 * the consumer's deleted audit runs, and the response-audit ids
 * named in the deleted tracking logs' row notes ("Response audit
 * <id>: ...", the linkage recordResponse itself writes). Mirror
 * notes: the typed rows for sets / documents / signatures /
 * authorizations / tracking logs carry consumer_id as the app id;
 * document_response_audits and document_escalations carry no
 * consumer_id, so they are deleted per record id, as are their
 * snapshots (written with consumer_id null). Furnisher checks
 * are snapshot-only (consumer null), deleted by snapshot app_id.
 */
export function deleteDocumentsForConsumer(
  consumerId: string,
  scope: { findingIds: Set<string>; responseAuditIds: Set<string> },
): {
  confirmationSets: number;
  documents: number;
  signatures: number;
  savedSignatures: number;
  authorizations: number;
  trackingLogs: number;
  responseAudits: number;
  escalations: number;
  furnisherChecks: number;
} {
  const counts = {
    confirmationSets: 0,
    documents: 0,
    signatures: 0,
    savedSignatures: 0,
    authorizations: 0,
    trackingLogs: 0,
    responseAudits: 0,
    escalations: 0,
    furnisherChecks: 0,
  };
  for (const [id, set] of [...confirmationSets]) {
    if (set.consumerId === consumerId) {
      confirmationSets.delete(id);
      counts.confirmationSets += 1;
    }
  }
  for (const [id, doc] of [...documents]) {
    if (doc.consumerId === consumerId) {
      documents.delete(id);
      counts.documents += 1;
    }
  }
  for (const [id, event] of [...signatures]) {
    if (event.consumerId === consumerId) {
      signatures.delete(id);
      counts.signatures += 1;
    }
  }
  if (savedSignatures.has(consumerId)) {
    removeSavedSignature(consumerId);
    counts.savedSignatures += 1;
  }
  for (const [id, auth] of [...authorizations]) {
    if (auth.consumerId === consumerId) {
      authorizations.delete(id);
      counts.authorizations += 1;
    }
  }
  for (const [id, log] of [...trackingLogs]) {
    if (log.consumerId === consumerId) {
      trackingLogs.delete(id);
      counts.trackingLogs += 1;
    }
  }
  for (const [id, audit] of [...responseAudits]) {
    if (scope.responseAuditIds.has(id)) {
      responseAudits.delete(id);
      counts.responseAudits += 1;
      mirrorDelete("document_response_audits", "id", audit.id);
      mirrorDelete("record_snapshots", "app_id", audit.id);
    }
  }
  for (const [id, esc] of [...escalations]) {
    if (scope.findingIds.has(esc.findingId)) {
      escalations.delete(id);
      counts.escalations += 1;
      mirrorDelete("document_escalations", "id", esc.id);
      mirrorDelete("record_snapshots", "app_id", esc.id);
    }
  }
  for (const [id, check] of [...furnisherChecks]) {
    if (scope.findingIds.has(check.findingId)) {
      furnisherChecks.delete(id);
      counts.furnisherChecks += 1;
      mirrorDelete("record_snapshots", "app_id", check.id);
    }
  }
  const deletedAny =
    counts.confirmationSets +
    counts.documents +
    counts.signatures +
    counts.savedSignatures +
    counts.authorizations +
    counts.trackingLogs +
    counts.responseAudits +
    counts.escalations +
    counts.furnisherChecks;
  if (deletedAny === 0) return counts;
  for (const table of [
    "confirmation_sets",
    "document_packages",
    "document_signatures",
    "document_mailing_authorizations",
    "document_tracking_logs",
  ]) {
    mirrorDelete(table, "consumer_id", consumerId);
  }
  mirrorDelete("record_snapshots", "consumer_id", consumerId);
  return counts;
}

// ---------------------------------------------------------------------------
// Hydration. Snapshots (loaded last) replace the typed reconstruction
// with the whole record. The typed reconstruction below is the fallback
// when a snapshot is missing. Documents rebuilt from typed rows get
// their signature / mailing authorization reattached by document id,
// and an empty consumer profile (the profile has no typed column).
// ---------------------------------------------------------------------------

export function __hydrateFromRows(table: string, rows: Record<string, unknown>[]): void {
  switch (table) {
    case "confirmation_sets": {
      for (const row of rows) {
        const id = row.id as string | undefined;
        if (!id || confirmationSets.has(id)) continue;
        confirmationSets.set(id, {
          id,
          auditRunId: (row.audit_run_id as string) ?? "",
          consumerId: (row.consumer_id as string) ?? "",
          cards: Array.isArray(row.cards) ? (row.cards as ConfirmationSet["cards"]) : [],
          createdAt: (row.created_at as string) ?? new Date().toISOString(),
          updatedAt: (row.updated_at as string) ?? new Date().toISOString(),
        });
      }
      break;
    }
    case "document_packages": {
      for (const row of rows) {
        const id = row.id as string | undefined;
        if (!id || documents.has(id)) continue;
        documents.set(id, {
          id,
          auditRunId: (row.audit_run_id as string) ?? "",
          confirmationSetId: (row.confirmation_set_id as string) ?? "",
          consumerId: (row.consumer_id as string) ?? "",
          bureau: (row.bureau as DisputeDocument["bureau"]) ?? null,
          letter: (row.letter as DisputeDocument["letter"]) ?? "D",
          title: (row.title as string) ?? "",
          recipientType: (row.recipient_type as DisputeDocument["recipientType"]) ?? "CRA",
          recipientName: (row.recipient_name as string) ?? "",
          recipientAddress: (row.recipient_address as string) ?? "",
          // No typed column home: empty profile until a snapshot
          // replaces this reconstruction.
          consumer: {
            legalName: "",
            street: "",
            city: "",
            state: "",
            zip: "",
            phone: "",
            email: "",
            dateOfBirth: "",
            ssnLastFour: "",
          },
          findingIds: Array.isArray(row.finding_ids) ? (row.finding_ids as string[]) : [],
          itemIds: Array.isArray(row.item_ids) ? (row.item_ids as string[]) : [],
          authorityIds: Array.isArray(row.authority_ids) ? (row.authority_ids as string[]) : [],
          body: (row.body as string) ?? "",
          version: typeof row.version === "number" ? row.version : 1,
          // No typed column home for the S3 key: null until a snapshot
          // replaces this reconstruction.
          s3Key: null,
          s3StoredAt: null,
          qualityGate: {
            passed: row.quality_gate_passed === true,
            failures: Array.isArray(row.quality_gate_failures) ? (row.quality_gate_failures as string[]) : [],
          },
          readiness: (row.readiness as DisputeDocument["readiness"]) ?? "not_ready",
          hasIdentityEnclosures: row.has_identity_enclosures === true,
          missingEnclosures: Array.isArray(row.missing_enclosures) ? (row.missing_enclosures as string[]) : [],
          furnisherCheckId: (row.furnisher_check_id as string | null) ?? null,
          signature: null,
          openedAt: null,
          mailingAuthorization: null,
          trackingNumber: (row.tracking_number as string | null) ?? null,
          mailDate: (row.mail_date as string | null) ?? null,
          createdAt: (row.created_at as string) ?? new Date().toISOString(),
        });
      }
      break;
    }
    case "document_signatures": {
      for (const row of rows) {
        const id = row.id as string | undefined;
        if (!id || signatures.has(id)) continue;
        signatures.set(id, {
          id,
          documentId: (row.document_id as string) ?? "",
          documentVersion: typeof row.document_version === "number" ? row.document_version : 1,
          consumerId: (row.consumer_id as string) ?? "",
          signatureText: (row.signature_text as string) ?? "",
          method: (row.method as SignatureEvent["method"]) ?? "typed",
          statementChecked: true,
          openedAt: (row.opened_at as string) ?? "",
          signedAt: (row.signed_at as string) ?? new Date().toISOString(),
        });
      }
      break;
    }
    case "document_mailing_authorizations": {
      for (const row of rows) {
        const id = row.id as string | undefined;
        if (!id || authorizations.has(id)) continue;
        authorizations.set(id, {
          id,
          documentId: (row.document_id as string) ?? "",
          approval: true,
          date: (row.date as string) ?? "",
          time: (row.time as string) ?? "",
          destination: (row.destination as string) ?? "",
          documentList: Array.isArray(row.document_list) ? (row.document_list as string[]) : [],
          consumerId: (row.consumer_id as string) ?? "",
          createdAt: (row.created_at as string) ?? new Date().toISOString(),
        });
      }
      break;
    }
    case "document_tracking_logs": {
      for (const row of rows) {
        const id = row.id as string | undefined;
        if (!id || trackingLogs.has(id)) continue;
        trackingLogs.set(id, {
          id,
          auditRunId: (row.audit_run_id as string) ?? "",
          consumerId: (row.consumer_id as string) ?? "",
          rows: Array.isArray(row.rows) ? (row.rows as TrackingLog["rows"]) : [],
          createdAt: (row.created_at as string) ?? new Date().toISOString(),
          updatedAt: (row.updated_at as string) ?? new Date().toISOString(),
        });
      }
      break;
    }
    case "document_response_audits": {
      for (const row of rows) {
        const id = row.id as string | undefined;
        if (!id || responseAudits.has(id)) continue;
        responseAudits.set(id, {
          id,
          responseId: (row.response_id as string) ?? "",
          issuesAddressed: Array.isArray(row.issues_addressed) ? (row.issues_addressed as string[]) : [],
          issuesUnanswered: Array.isArray(row.issues_unanswered) ? (row.issues_unanswered as string[]) : [],
          evidenceCompared: (row.evidence_compared as string) ?? "",
          newlyReported: Array.isArray(row.newly_reported) ? (row.newly_reported as string[]) : [],
          remainingInaccuracies: Array.isArray(row.remaining_inaccuracies) ? (row.remaining_inaccuracies as string[]) : [],
          dutiesSatisfied: (row.duties_satisfied as ResponseAudit["dutiesSatisfied"]) ?? {
            timeliness: false,
            writtenResults: false,
            updatedReport: false,
            evidenceConsidered: false,
            disputeNotation: false,
            reinsertionNotice: false,
          },
          frivolousDetermination: {
            claimed: row.frivolous_claimed === true,
            noticeRequirementsMet: (row.frivolous_notice_met as boolean | null) ?? null,
          },
          reinsertionDetected: row.reinsertion_detected === true,
          attorneyReferralFlag: row.attorney_referral_flag === true,
          nextSteps: Array.isArray(row.next_steps) ? (row.next_steps as string[]) : [],
          proposedDocuments: Array.isArray(row.proposed_documents)
            ? (row.proposed_documents as ResponseAudit["proposedDocuments"])
            : [],
        });
      }
      break;
    }
    case "document_escalations": {
      for (const row of rows) {
        const id = row.id as string | undefined;
        if (!id || escalations.has(id)) continue;
        escalations.set(id, {
          id,
          findingId: (row.finding_id as string) ?? "",
          step: (row.step as Escalation["step"]) ?? "cra_dispute",
          reason: (row.reason as string) ?? "",
          createdAt: (row.created_at as string) ?? new Date().toISOString(),
        });
      }
      break;
    }
    case "record_snapshots": {
      for (const row of rows) {
        const snapshot = row.snapshot as Record<string, unknown> | undefined;
        const appId = row.app_id as string | undefined;
        if (!snapshot || !appId) continue;
        switch (row.aggregate) {
          case "confirmation_sets":
            confirmationSets.set(appId, snapshot as unknown as ConfirmationSet);
            break;
          case "document_packages":
            documents.set(appId, snapshot as unknown as DisputeDocument);
            break;
          case "document_signatures":
            signatures.set(appId, snapshot as unknown as SignatureEvent);
            break;
          case "document_mailing_authorizations":
            authorizations.set(appId, snapshot as unknown as MailingAuthorization);
            break;
          case "document_tracking_logs":
            trackingLogs.set(appId, snapshot as unknown as TrackingLog);
            break;
          case "document_response_audits":
            responseAudits.set(appId, snapshot as unknown as ResponseAudit);
            break;
          case "document_escalations":
            escalations.set(appId, snapshot as unknown as Escalation);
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

/**
 * Reattach signatures / mailing authorizations onto documents rebuilt
 * from typed rows, and recover openedAt from the signature event.
 * Called by the hydration orchestrator after all document tables have
 * loaded. Documents that received a snapshot already carry these.
 */
export function __finalizeDocumentsHydration(snapshotDocumentIds: Set<string>): void {
  const signatureByDocument = new Map<string, SignatureEvent>();
  for (const event of signatures.values()) {
    if (!signatureByDocument.has(event.documentId)) signatureByDocument.set(event.documentId, event);
  }
  const authorizationByDocument = new Map<string, MailingAuthorization>();
  for (const auth of authorizations.values()) {
    if (!authorizationByDocument.has(auth.documentId)) authorizationByDocument.set(auth.documentId, auth);
  }
  for (const [id, doc] of documents) {
    if (snapshotDocumentIds.has(id)) continue;
    const signature = signatureByDocument.get(id);
    if (signature && !doc.signature) {
      doc.signature = signature;
      if (!doc.openedAt) doc.openedAt = signature.openedAt;
    }
    const authorization = authorizationByDocument.get(id);
    if (authorization && !doc.mailingAuthorization) doc.mailingAuthorization = authorization;
  }
}
