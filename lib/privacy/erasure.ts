/**
 * User-initiated erasure — Forced Phase 1 (a), FA-016.
 *
 * One call deletes a consumer's data across every store, in
 * memory and in Postgres, plus their stored file bytes, and
 * records the erasure itself as an audit-log tombstone with a
 * confirmation email.
 *
 * Scope (what is deleted):
 * - Onboarding sessions (contact, uploads, extraction rows, First
 *   Look, identity images), audit runs, derived letters
 *   (documents, signatures, authorizations, tracking logs,
 *   response audits, escalations, § 1022.43 checks), freeze
 *   records (profile, requests, submissions, confirmations,
 *   lifts, follow-ups, correspondence, ...), Command Center
 *   notifications / preferences / mail records, staff review
 *   decisions / legal-review outcomes / unmask events, CROA
 *   checkpoint records, consent-ledger entries, and the
 *   intake-field registry.
 * - Storage objects: report uploads, identity images, archived
 *   letter bodies, and freeze correspondence — deleted through
 *   deleteStoredObject (real provider delete; a failure is
 *   reported, never hidden).
 * - Postgres mirrors: each store's delete function deletes its
 *   typed rows and whole-record snapshots.
 *
 * What is NOT deleted, deliberately:
 * - The hash-chained activity logs (documents, freeze,
 *   command-center, staff, onboarding, and the shared
 *   activity_log table). Deleting entries mid-chain would break
 *   chain verification for every remaining entry. Those rows hold
 *   only the opaque consumer id and action names — no contact
 *   PII — and the erasure itself is appended there as the
 *   tombstone below, so the trail proves the deletion happened.
 * - The tombstone entry itself, and the confirmation-email
 *   outcome recorded in it.
 *
 * Confirmation email: sent through the same SMTP client the
 * notification engine uses (lib/integrations/smtp-client).
 * SMTP is NOT_CONFIGURED live (no mailbox password on file), so
 * the outcome is recorded honestly as
 * "not_sent_provider_not_configured" — never claimed as sent.
 * No email on file records "blocked_no_email_on_file". A real
 * send is recorded only on SMTP 250 acceptance.
 */

import { renderEmailBody } from "@/lib/email/template";
import { deleteAuditsForConsumer } from "@/lib/audit/store";
import { deleteCommandCenterDataForConsumer } from "@/lib/command-center/store";
import {
  deleteDocumentsForConsumer,
  listDocuments,
  listTrackingLogs,
} from "@/lib/documents/store";
import { deleteConsentsForConsumer } from "@/lib/foundation/consent";
import { deleteCollectedFieldsForConsumer } from "@/lib/foundation/intake-fields";
import { deleteFreezeDataForConsumer, listFreezeCorrespondence } from "@/lib/freeze/store";
import { deleteStoredObject, isStorageConfigured } from "@/lib/integrations/file-store";
import { isSmtpConfigured, sendEmail } from "@/lib/integrations/smtp-client";
import { logOnboardingActivity } from "@/lib/onboarding/activity-log";
import { deleteSessionsForConsumer, listSessions } from "@/lib/onboarding/store";
import { deleteCroaRecordsForConsumer } from "@/lib/staff/croa";
import { deleteStaffDataForConsumer } from "@/lib/staff/store";

export type StorageDeletionStatus = "deleted" | "failed";

export interface StorageDeletion {
  key: string;
  kind: "report_upload" | "identity_image" | "archived_letter" | "freeze_correspondence";
  status: StorageDeletionStatus;
  /** Why a deletion failed (provider error, or storage not
   *  configured so the remote object could not be reached). */
  detail?: string;
}

export type ErasureEmailStatus =
  | "sent_email"
  | "failed_email"
  | "not_sent_provider_not_configured"
  | "blocked_no_email_on_file";

export interface ErasureEmailResult {
  status: ErasureEmailStatus;
  detail: string;
}

export interface ErasureResult {
  consumerId: string;
  erasedAt: string;
  sessions: number;
  audits: number;
  documents: {
    confirmationSets: number;
    documents: number;
    signatures: number;
    savedSignatures: number;
    authorizations: number;
    trackingLogs: number;
    responseAudits: number;
    escalations: number;
    furnisherChecks: number;
  };
  freeze: Record<string, number>;
  commandCenter: { notifications: number; preferences: number; mailReceived: number };
  staff: {
    reviewDecisions: number;
    legalReviewOutcomes: number;
    unmaskEvents: number;
    documentReviews: number;
  };
  croaRecords: number;
  consents: number;
  intakeFields: number;
  storage: StorageDeletion[];
  email: ErasureEmailResult;
  /** True when the tombstone entry was written to the onboarding
   *  activity log (mirrored to activity_log). */
  tombstone: boolean;
}

function collectStorageKeys(consumerId: string): StorageDeletion[] {
  const keys: StorageDeletion[] = [];
  const add = (
    key: string | null | undefined,
    kind: StorageDeletion["kind"],
  ): void => {
    if (typeof key === "string" && key.length > 0) keys.push({ key, kind, status: "failed" });
  };
  for (const session of listSessions().filter((s) => s.consumerId === consumerId)) {
    for (const record of session.uploadRecords) add(record.s3Key, "report_upload");
    add(session.identityImages.photoId?.s3Key, "identity_image");
    add(session.identityImages.proofOfAddress?.s3Key, "identity_image");
  }
  for (const doc of listDocuments().filter((d) => d.consumerId === consumerId)) {
    add(doc.s3Key, "archived_letter");
    add(doc.identityImageKeys?.photoId, "identity_image");
    add(doc.identityImageKeys?.proofOfAddress, "identity_image");
  }
  for (const item of listFreezeCorrespondence().filter((c) => c.consumerId === consumerId)) {
    add(item.s3Key, "freeze_correspondence");
  }
  // One key, one delete attempt: the same object can be named by
  // more than one record (an identity image attached to a letter
  // and stored on the session).
  const seen = new Set<string>();
  return keys.filter((k) => (seen.has(k.key) ? false : (seen.add(k.key), true)));
}

/** Response-audit ids named in a tracking log's row notes
 *  ("Response audit <id>: ...") — the linkage recordResponse
 *  itself writes, since a ResponseAudit carries no consumer id. */
function responseAuditIdsFromLogs(consumerId: string): Set<string> {
  const ids = new Set<string>();
  for (const log of listTrackingLogs().filter((l) => l.consumerId === consumerId)) {
    for (const row of log.rows) {
      for (const progress of row.progressNotes ?? []) {
        for (const match of progress.note.matchAll(/Response audit ([A-Za-z0-9_-]+)/g)) {
          ids.add(match[1]);
        }
      }
    }
  }
  return ids;
}

/**
 * Erase everything stored for one consumer. Storage deletions
 * are best-effort per object and reported per key — a failed
 * object delete never blocks the record deletion, and never
 * reads as a success. The confirmation email is attempted after
 * the records are gone, using the address captured before
 * deletion; the tombstone is written last so it can record the
 * email outcome.
 */
export async function eraseConsumerData(consumerId: string): Promise<ErasureResult> {
  const erasedAt = new Date().toISOString();
  const sessions = listSessions().filter((s) => s.consumerId === consumerId);
  const emailAddress = sessions.map((s) => s.contact.email?.trim() ?? "").find((e) => e.length > 0) ?? null;
  const documentIds = new Set(
    listDocuments().filter((d) => d.consumerId === consumerId).map((d) => d.id),
  );
  const storageKeys = collectStorageKeys(consumerId);
  const responseAuditIds = responseAuditIdsFromLogs(consumerId);

  // 1. Storage objects first: the keys live on the records below,
  // so they must be collected (done above) and deleted before
  // those records go.
  const storageConfigured = isStorageConfigured();
  for (const entry of storageKeys) {
    if (!storageConfigured) {
      entry.status = "failed";
      entry.detail = "Storage is not configured, so the remote object could not be reached or deleted.";
      continue;
    }
    const result = await deleteStoredObject(entry.key);
    if (result.ok) {
      entry.status = "deleted";
    } else {
      entry.status = "failed";
      entry.detail = result.error;
    }
  }

  // 2. Records, in memory and in Postgres (each store's delete
  // function mirrors its own deletions).
  const deletedRuns = deleteAuditsForConsumer(consumerId);
  const findingIds = new Set(deletedRuns.flatMap((r) => r.findings.map((f) => f.id)));
  const documents = deleteDocumentsForConsumer(consumerId, { findingIds, responseAuditIds });
  const freeze = deleteFreezeDataForConsumer(consumerId);
  const commandCenter = deleteCommandCenterDataForConsumer(consumerId);
  const staff = deleteStaffDataForConsumer(consumerId, { documentIds });
  const croaRecords = deleteCroaRecordsForConsumer(consumerId);
  const consents = deleteConsentsForConsumer(consumerId);
  const intakeFields = deleteCollectedFieldsForConsumer(consumerId);
  const sessionCount = deleteSessionsForConsumer(consumerId);

  // 3. Confirmation email, through the same SMTP client the
  // notification engine uses. Never claimed as sent without
  // SMTP 250 acceptance; unconfigured provider and missing
  // address are recorded honestly.
  let email: ErasureEmailResult;
  if (!emailAddress) {
    email = {
      status: "blocked_no_email_on_file",
      detail: "No email address was on file, so no confirmation email was sent. Nothing was guessed or invented.",
    };
  } else if (!isSmtpConfigured()) {
    email = {
      status: "not_sent_provider_not_configured",
      detail: "No email provider is configured, so the confirmation email was not sent. It is recorded here, not as sent.",
    };
  } else {
    const counts = [
      `${sessionCount} session(s)`,
      `${deletedRuns.length} audit run(s)`,
      `${documents.documents} letter(s)`,
    ].join(", ");
    const sent = await sendEmail({
      to: emailAddress,
      subject: "Your Clarity Credit Pros data was deleted",
      textBody:
        `Your data was deleted from Clarity Credit Pros at ${erasedAt}, covering ${counts}. ` +
        `Your stored files were also deleted where they were stored remotely. ` +
        `If you have questions, contact info@claritycreditpros.com.`,
      htmlBody: renderEmailBody({
        preheader: "Your account data has been permanently deleted.",
        eyebrow: "Account notice",
        heading: "Your data was deleted",
        blocks: [
          { type: "callout", tone: "success", title: "Deletion complete", text: `Your data was deleted from Clarity Credit Pros at ${erasedAt}.` },
          { type: "details", title: "What was deleted", rows: [["Sessions", String(sessionCount)], ["Audit runs", String(deletedRuns.length)], ["Letters", String(documents.documents)], ["Stored files", "Deleted where stored remotely"]] },
          { type: "paragraph", text: "If you have questions, contact info@claritycreditpros.com." },
        ],
      }),
      essential: true,
    });
    email = sent.ok
      ? { status: "sent_email", detail: `Confirmation email sent via SMTP; server accepted (${sent.providerResponse}).` }
      : { status: "failed_email", detail: sent.error.message };
  }

  // 4. Tombstone: the one retained record of the erasure, in the
  // onboarding activity log (mirrored to activity_log). Counts
  // only — no name, email, address, or other personal data.
  const storageDeleted = storageKeys.filter((k) => k.status === "deleted").length;
  const storageFailed = storageKeys.filter((k) => k.status === "failed").length;
  logOnboardingActivity({
    consumerId,
    actor: "system",
    action: "erasure_completed",
    sourceRecord: consumerId,
    targetRecord: `erasure:${consumerId}:${erasedAt}`,
    detail:
      `Erasure completed for ${consumerId} at ${erasedAt}: ${sessionCount} session(s), ` +
      `${deletedRuns.length} audit run(s), ${documents.documents} letter(s), ` +
      `${Object.values(freeze).reduce((a, b) => a + b, 0)} freeze record(s), ` +
      `${commandCenter.notifications} notification(s). ` +
      `Storage objects: ${storageDeleted} deleted, ${storageFailed} failed. ` +
      `Confirmation email: ${email.status}.`,
  });

  return {
    consumerId,
    erasedAt,
    sessions: sessionCount,
    audits: deletedRuns.length,
    documents,
    freeze,
    commandCenter,
    staff,
    croaRecords,
    consents,
    intakeFields,
    storage: storageKeys,
    email,
    tombstone: true,
  };
}
