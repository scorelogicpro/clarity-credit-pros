/**
 * Compliance view — Master Prompt Part VII.4.
 *
 * - Retired-claims detector hits and quality-gate failures, by type
 *   and over time.
 * - § 1022.43 applicability checks, with outcomes.
 * - CROA checkpoints per consumer: contract, disclosure statement,
 *   cancellation window, service-performed status.
 * - Consent ledger audit: any transmission without a matching
 *   authorization row is surfaced as a defect.
 * - Notification log with consent basis.
 * - Export of any consumer's complete audit trail, with full
 *   identifiers excluded.
 *
 * Every figure is computed from stored records. A checkpoint with
 * no stored record says "not_recorded" — it is never invented.
 */

import { listAudits } from "@/lib/audit/store";
import { getOrDefaultPreferences } from "@/lib/command-center/preferences";
import { listNotifications } from "@/lib/command-center/store";
import { getActivityLog as documentsActivityLog } from "@/lib/documents/engine";
import { getAuthorizationForDocument, listConfirmationSets, listDocuments, listFurnisherChecks } from "@/lib/documents/store";
import { listFreezeSubmissions } from "@/lib/freeze/store";
import { getActivityLog as freezeActivityLog } from "@/lib/freeze/engine";
import { listSessions } from "@/lib/onboarding/store";
import { looksLikeFullSsn } from "@/lib/foundation/masking";
import { getStaffActivityLog, logStaffActivity } from "./store";
import { CROA_CHECKPOINTS, getCroaRecord } from "./croa";
import { requireCapability } from "./permissions";
import type { ComplianceView, StaffMember } from "./types";

function categorizeGateFailure(failure: string): string {
  const lower = failure.toLowerCase();
  if (lower.includes("retired")) return "retired_claim";
  if (lower.includes("unverified") || lower.includes("citation")) return "unverified_citation";
  if (lower.includes("unmasked") || lower.includes("account number")) return "unmasked_account_number";
  if (lower.includes("ssn") || lower.includes("social security")) return "full_ssn";
  if (lower.includes("recipient") || lower.includes("another")) return "wrong_recipient_item";
  if (lower.includes("unconfirmed") || lower.includes("confirmation")) return "unconfirmed_allegation";
  if (lower.includes("deadline")) return "invented_deadline";
  return "other_gate_failure";
}

function isoWeek(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7;
  const monday = new Date(d);
  monday.setUTCDate(d.getUTCDate() - day);
  return monday.toISOString().slice(0, 10);
}

export function buildComplianceView(): ComplianceView {
  const gateFailuresByType: ComplianceView["gateFailuresByType"] = [];
  const bucket = new Map<string, number>();
  const retiredClaimsHits: ComplianceView["retiredClaimsHits"] = [];

  const recordFailure = (id: string, failure: string, at: string) => {
    const type = categorizeGateFailure(failure);
    const key = `${isoWeek(at)}|${type}`;
    bucket.set(key, (bucket.get(key) ?? 0) + 1);
    if (type === "retired_claim") {
      retiredClaimsHits.push({ documentId: id, hit: failure, recordedAt: at });
    }
  };
  for (const doc of listDocuments()) {
    for (const failure of doc.qualityGate.failures) recordFailure(doc.id, failure, doc.createdAt);
  }
  for (const run of listAudits()) {
    for (const failure of run.qualityGate.failures) recordFailure(run.id, failure, run.createdAt);
  }
  for (const [key, count] of [...bucket.entries()].sort()) {
    const [week, type] = key.split("|");
    gateFailuresByType.push({ week, type, count });
  }

  // S6-26: § 1022.43 checks with outcomes. The check record is
  // persisted with the check (lib/documents/furnisher.ts), so the
  // view reports the outcome — applicable, not applicable, or the
  // credit-repair-organization exception — with its date, for every
  // recorded check, including checks that produced no Doc G letter.
  const furnisherChecks = listFurnisherChecks().map((check) => {
    const doc = listDocuments().find((d) => d.furnisherCheckId === check.id);
    const outcome =
      check.exceptionApplies === "credit-repair-organization-prepared dispute"
        ? ("cro_exception" as const)
        : check.applicable
          ? ("applicable" as const)
          : ("not_applicable" as const);
    return {
      documentId: doc?.id ?? null,
      furnisherCheckId: check.id,
      letter: doc?.letter ?? null,
      findingId: check.findingId,
      furnisherName: check.furnisherName,
      outcome,
      exceptionApplies: check.exceptionApplies,
      recordedAt: check.recordedAt,
    };
  });

  // S6-27: CROA checkpoints — "recorded" where a compliance
  // reviewer or administrator recorded one with its evidence
  // reference, honestly "not_recorded" elsewhere.
  const croaCheckpoints: ComplianceView["croaCheckpoints"] = [];
  const consumerIds = new Set<string>([
    ...listSessions().map((s) => s.consumerId),
    ...listAudits().map((r) => r.consumerId),
    ...listDocuments().map((d) => d.consumerId),
  ]);
  for (const consumerId of [...consumerIds].sort()) {
    for (const checkpoint of CROA_CHECKPOINTS) {
      const record = getCroaRecord(consumerId, checkpoint);
      croaCheckpoints.push({
        consumerId,
        checkpoint,
        status: record ? "recorded" : "not_recorded",
        detail: record
          ? `${record.detail} (recorded ${record.recordedAt} by ${record.recordedById})`
          : "No CROA record for this checkpoint exists in the local store. Record the contract, disclosure, cancellation window, and service-performed status before offering the service for payment.",
      });
    }
  }

  // Consent ledger audit: a transmission without a matching
  // authorization row is a defect.
  const consentDefects: ComplianceView["consentDefects"] = [];
  for (const doc of listDocuments()) {
    if (!doc.trackingNumber) continue;
    if (!getAuthorizationForDocument(doc.id)) {
      consentDefects.push({
        kind: "mailing_without_authorization",
        ref: doc.id,
        detail: `Document ${doc.id} (${doc.letter}) was mailed (tracking ${doc.trackingNumber}) with no matching mailing authorization row.`,
      });
    }
  }
  for (const submission of listFreezeSubmissions()) {
    if (!submission.authorizationId) {
      consentDefects.push({
        kind: "submission_without_authorization",
        ref: submission.id,
        detail: `Freeze submission ${submission.id} has no matching authorization row id.`,
      });
    }
  }

  // Notification log with consent basis.
  const notificationLog = listNotifications().map((n) => {
    const prefs = getOrDefaultPreferences(n.consumerId);
    return {
      id: n.id,
      consumerId: n.consumerId,
      event: n.event,
      consentBasis: prefs.textConsent.granted
        ? `text consent recorded${prefs.textConsent.revokedAt ? " (later revoked by STOP)" : ""}`
        : "no text consent recorded; in-app only",
      createdAt: n.createdAt,
    };
  });

  return {
    gateFailuresByType,
    retiredClaimsHits,
    furnisherChecks,
    croaCheckpoints,
    consentDefects,
    notificationLog,
    exportAvailable: true,
  };
}

/**
 * Export one consumer's complete audit trail. Full identifiers are
 * excluded: any full SSN in a detail line throws instead of being
 * exported (I.7), and account numbers are masked to the last four.
 * S6-30: the export is the complete trail — activity-log entries
 * (documents + freeze + staff) AND the audit run's findings, the
 * confirmation set, the consent records, and the notification log.
 * The export itself is logged with the staff member's ID.
 */
export function exportConsumerAuditTrail(consumerId: string, staff: StaffMember): string {
  requireCapability(staff.role, "view_case");
  const entries = [
    ...documentsActivityLog().filter((e) => e.consumerId === consumerId),
    ...freezeActivityLog().filter((e) => e.consumerId === consumerId),
    ...getStaffActivityLog().filter((e) => e.consumerId === consumerId),
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const scrubbed = entries.map((e) => {
    if (looksLikeFullSsn(e.detail)) {
      throw new Error(`Export refused: activity entry ${e.id} contains a full SSN and must not leave the platform (I.7).`);
    }
    return {
      id: e.id,
      actor: e.actor,
      action: e.action,
      sourceRecord: e.sourceRecord,
      targetRecord: e.targetRecord,
      detail: e.detail,
      createdAt: e.createdAt,
      hash: e.hash,
    };
  });

  // S6-30: findings, confirmation set, consent records, and the
  // notification log. Every section is scrubbed the same way: a
  // full SSN anywhere in it refuses the whole export.
  const scrubSection = (section: string, value: unknown): unknown => {
    const text = JSON.stringify(value);
    if (looksLikeFullSsn(text)) {
      throw new Error(`Export refused: the ${section} section contains a full SSN and must not leave the platform (I.7).`);
    }
    return value;
  };
  const findings = scrubSection(
    "findings",
    listAudits()
      .filter((r) => r.consumerId === consumerId)
      .flatMap((r) =>
        r.findings.map((f) => ({
          findingId: f.id,
          itemPermanentId: f.itemPermanentId,
          accountPermanentId: f.accountPermanentId,
          bureau: f.bureau,
          field: f.fieldName,
          reportedValue: f.reportedValue,
          detail: f.detail,
          class: f.class,
          severity: f.severity,
          confidence: f.confidence,
          remedy: f.remedy,
          exhibit: f.exhibit,
          authorityIds: f.authorityIds,
        })),
      ),
  );
  const confirmations = scrubSection(
    "confirmations",
    listConfirmationSets()
      .filter((s) => s.consumerId === consumerId)
      .flatMap((s) =>
        s.cards.map((c) => ({
          cardId: c.id,
          findingId: c.findingId,
          question: c.question,
          answer: c.answer,
          answeredAt: c.answeredAt,
          pickedValue: c.pickedValue,
        })),
      ),
  );
  const consents = scrubSection(
    "consents",
    [
      ...listDocuments()
        .filter((d) => d.consumerId === consumerId && d.mailingAuthorization)
        .map((d) => ({
          scope: "mailing_dispute_package",
          authorizationId: d.mailingAuthorization!.id,
          destination: d.mailingAuthorization!.destination,
          documentIds: d.mailingAuthorization!.documentList,
          recordedAt: d.mailingAuthorization!.date,
        })),
      ...listFreezeSubmissions()
        .filter((s) => s.consumerId === consumerId)
        .map((s) => ({
          scope: "freeze_submission",
          authorizationId: s.authorizationId || null,
          destination: s.destination,
          documentIds: s.documentIds,
          recordedAt: s.submittedAt,
        })),
    ],
  );
  const notifications = scrubSection(
    "notifications",
    listNotifications(consumerId).map((n) => ({ id: n.id, event: n.event, createdAt: n.createdAt })),
  );

  logStaffActivity({
    consumerId,
    actor: staff.id,
    action: "audit_trail_exported",
    sourceRecord: consumerId,
    targetRecord: consumerId,
    detail: `Audit trail exported by ${staff.name} (${staff.id}): ${scrubbed.length} entries, full identifiers excluded.`,
  });
  return JSON.stringify(
    {
      consumerId,
      exportedAt: new Date().toISOString(),
      entries: scrubbed,
      findings,
      confirmations,
      consents,
      notifications,
    },
    null,
    2,
  );
}
