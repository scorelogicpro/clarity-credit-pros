/**
 * Freeze store — Master Prompt I.6 (Engine 3 tables), I.5.
 *
 * Persistence is Postgres (Supabase) with an in-memory fallback.
 * Every save mirrors the record to its typed table — consumer_freeze_profiles,
 * freeze_legal_assessments, freeze_requests, freeze_request_documents,
 * freeze_submissions, freeze_confirmations, fraud_alerts,
 * identity_protection_modes, freeze_lifts, freeze_followups,
 * consumer_disclosures, consumer_authorizations, freeze_complaints —
 * plus a whole-record snapshot row. When Supabase is not configured
 * the mirror is a no-op and this store behaves exactly as the Session 4
 * in-memory store. Nothing here is presented as persisted to a database
 * unless the repository reports postgres mode.
 *
 * Typed-row notes:
 * - Agency ids are slugs ("sagestream", "experian"); uuid columns use
 *   the deterministic agency uuid for the slug. The agency directory
 *   itself is seeded into specialty_agencies by hydration (the FK
 *   parent for every freeze row), and agency_relationships the same.
 * - consumer_freeze_profiles is one row per selected agency; its
 *   freeze_status is the latest request's Module 9 stage for that
 *   agency, or NOT STARTED when no request exists. The profile's
 *   personal fields (name, address, date of birth) have no typed
 *   column home and live in the snapshot only.
 * - freeze_requests carries request_text only; template, status,
 *   stage, destination, and PIN presence live in the snapshot.
 * - freeze_followups carries no request id or day in the table: the
 *   day is parsed from the followup id (`ffup-<request>-<day>`) and
 *   the request is joined by (consumer, agency). done / outcome live
 *   in the snapshot.
 * - freeze_confirmations carries no request id in the table; the
 *   typed rebuild joins the confirmation to the latest request for
 *   that (consumer, agency).
 * - freeze_legal_assessments.assessment holds the explanation text;
 *   outcome and authority ids live in the snapshot.
 * - freeze_complaints holds only agency + approval in typed columns;
 *   destination, draft, and status live in the snapshot.
 * - Tier 5 (F-S4-23): `freeze_activity_logs` IS written — the
 *   engine's activity log is mirrored there as well as to the shared
 *   `activity_log` table. `freeze_completion_reports` IS written —
 *   generated completion reports are persisted (typed columns +
 *   snapshot). `freeze_credentials_vault` IS written — the Tier 1
 *   vault mirrors each stored credential's opaque reference there
 *   (`vault_ref`); PIN values are never stored, only PIN-procedure
 *   use. The Module 16 deliverables with no dedicated table
 *   (relationship/coverage report, identity-document checklist,
 *   follow-up correspondence, Track B offers, correspondence) live
 *   in the whole-record snapshot, the same pattern as the
 *   profile's personal fields.
 *
 * Status isolation (I.6): freeze statuses live only in freeze
 * records. This store never writes a dispute status, and the
 * documents store never writes a freeze status (test 15).
 */

import type {
  AgencyResponseReport,
  DisclosureRequest,
  EligibilityAssessment,
  FollowupCorrespondence,
  FraudAlert,
  FreezeComplaint,
  FreezeCompletionReport,
  FreezeConfirmation,
  FreezeConsumerProfile,
  FreezeCorrespondence,
  FreezeFollowup,
  FreezeLift,
  FreezeRequest,
  FreezeSubmission,
  IdentityDocumentChecklist,
  IdentityProtectionMode,
  RelationshipCoverageReport,
  TrackBOffer,
} from "./types";
import { ALL_AGENCIES } from "./agencies";
import type { ConsentRecord } from "@/lib/foundation/consent";
import type { AuditEntry } from "@/lib/foundation/audit";
import { __consumerAppIdForUuid } from "@/lib/onboarding/store";
import { mirrorDelete, mirrorSnapshot, mirrorUpsert } from "@/lib/integrations/supabase-client";
import { agencyUuid, consumerUuid, uuidFor } from "@/lib/foundation/uuid";

const profiles = new Map<string, FreezeConsumerProfile>();
const assessments = new Map<string, EligibilityAssessment>();
const requests = new Map<string, FreezeRequest>();
const submissions = new Map<string, FreezeSubmission>();
const confirmations = new Map<string, FreezeConfirmation>();
const alerts = new Map<string, FraudAlert>();
const lifts = new Map<string, FreezeLift>();
const followups = new Map<string, FreezeFollowup>();
const disclosures = new Map<string, DisclosureRequest>();
const modes = new Map<string, IdentityProtectionMode>();
const complaints = new Map<string, FreezeComplaint>();
const completionReports = new Map<string, FreezeCompletionReport>();
const relationshipReports = new Map<string, RelationshipCoverageReport>();
const checklists = new Map<string, IdentityDocumentChecklist>();
const followupCorrespondence = new Map<string, FollowupCorrespondence>();
const trackBOffers = new Map<string, TrackBOffer>();
const correspondence = new Map<string, FreezeCorrespondence>();
/** Consumer-reported agency response states (wave 4, item 14):
 *  one stored report per (consumer, agency). */
const agencyResponses = new Map<string, AgencyResponseReport>();

/** agency uuid -> agency slug, for joining typed rows back to agencies. */
const agencyUuidIndex = new Map<string, string>();
for (const agency of ALL_AGENCIES) agencyUuidIndex.set(agencyUuid(agency.id), agency.id);
/** request row uuid -> request app id, for joining child rows. */
const requestUuidIndex = new Map<string, string>();
/** "consumerId:agencyId" -> latest Module 9 stage, from the profile rows. */
const profileStageIndex = new Map<string, string>();

function mirrorProfile(p: FreezeConsumerProfile): void {
  for (const agencyId of p.selectedAgencyIds) {
    const latest = [...requests.values()]
      .filter((r) => r.consumerId === p.consumerId && r.agencyId === agencyId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    mirrorUpsert("consumer_freeze_profiles", {
      id: uuidFor("consumer_freeze_profiles", `${p.consumerId}:${agencyId}`),
      app_id: `${p.consumerId}:${agencyId}`,
      consumer_id: consumerUuid(p.consumerId),
      agency_id: agencyUuid(agencyId),
      freeze_status: latest ? latest.module9Stage : "NOT STARTED",
      updated_at: new Date().toISOString(),
    });
  }
  mirrorSnapshot("consumer_freeze_profiles", p.consumerId, p.consumerId, p);
}

export function saveFreezeProfile(p: FreezeConsumerProfile): void {
  profiles.set(p.consumerId, p);
  mirrorProfile(p);
}
export function getFreezeProfile(consumerId: string): FreezeConsumerProfile | undefined { return profiles.get(consumerId); }

export function saveEligibilityAssessment(a: EligibilityAssessment): void {
  assessments.set(a.id, a);
  mirrorUpsert("freeze_legal_assessments", {
    id: uuidFor("freeze_legal_assessments", a.id),
    app_id: a.id,
    consumer_id: consumerUuid(a.consumerId),
    agency_id: agencyUuid(a.agencyId),
    assessment: a.explanation,
  });
  mirrorSnapshot("freeze_legal_assessments", a.id, a.consumerId, a);
}
export function getEligibilityAssessment(id: string): EligibilityAssessment | undefined { return assessments.get(id); }
export function listEligibilityAssessments(): EligibilityAssessment[] { return [...assessments.values()]; }

export function saveFreezeRequest(r: FreezeRequest): void {
  requests.set(r.id, r);
  mirrorUpsert("freeze_requests", {
    id: uuidFor("freeze_requests", r.id),
    app_id: r.id,
    consumer_id: consumerUuid(r.consumerId),
    agency_id: agencyUuid(r.agencyId),
    request_text: r.letterText,
  });
  mirrorSnapshot("freeze_requests", r.id, r.consumerId, r);
}
export function getFreezeRequest(id: string): FreezeRequest | undefined { return requests.get(id); }
export function listFreezeRequests(): FreezeRequest[] { return [...requests.values()]; }

export function saveFreezeSubmission(s: FreezeSubmission): void {
  submissions.set(s.id, s);
  mirrorUpsert("freeze_submissions", {
    id: uuidFor("freeze_submissions", s.id),
    app_id: s.id,
    consumer_id: consumerUuid(s.consumerId),
    freeze_request_id: uuidFor("freeze_requests", s.requestId),
    channel: s.channel,
    receipt_ref: s.receipt,
    submitted_at: s.submittedAt,
  });
  for (const documentId of s.documentIds) {
    mirrorUpsert("freeze_request_documents", {
      id: uuidFor("freeze_request_documents", `${s.requestId}:${documentId}`),
      app_id: `${s.requestId}:${documentId}`,
      freeze_request_id: uuidFor("freeze_requests", s.requestId),
      consumer_id: consumerUuid(s.consumerId),
      document_ref: documentId,
    });
  }
  mirrorSnapshot("freeze_submissions", s.id, s.consumerId, s);
}
export function listFreezeSubmissions(): FreezeSubmission[] { return [...submissions.values()]; }

/**
 * Mirror consent records (the transmission authorizations the freeze
 * engine receives with a submission) into the shared consent ledger.
 * Called by the freeze engine's submit path — the store never sees
 * these records otherwise.
 */
export function saveConsentRecords(records: ConsentRecord[]): void {
  for (const record of records) {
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
}

export function saveFreezeConfirmation(c: FreezeConfirmation): void {
  confirmations.set(c.id, c);
  mirrorUpsert("freeze_confirmations", {
    id: uuidFor("freeze_confirmations", c.id),
    app_id: c.id,
    consumer_id: consumerUuid(c.consumerId),
    agency_id: agencyUuid(c.agencyId),
    effective_date: c.evidence.effectiveDate,
    evidence_ref: c.evidence.confirmationNumber ?? c.evidence.agencyReferenceNumber ?? null,
    source: c.evidence.source,
  });
  mirrorSnapshot("freeze_confirmations", c.id, c.consumerId, c);
}
export function getFreezeConfirmationByRequest(requestId: string): FreezeConfirmation | undefined {
  return [...confirmations.values()].find((c) => c.requestId === requestId);
}
export function listFreezeConfirmations(): FreezeConfirmation[] { return [...confirmations.values()]; }

export function saveFraudAlert(a: FraudAlert): void {
  alerts.set(a.id, a);
  mirrorUpsert("fraud_alerts", {
    id: uuidFor("fraud_alerts", a.id),
    app_id: a.id,
    consumer_id: consumerUuid(a.consumerId),
    bureau_id: a.bureauId,
    alert_type: a.type,
    placed_at: a.placedAt,
    expires_at: a.expiresAt,
    confirmation_number: a.confirmationNumber,
    source: a.source,
    identity_theft_report_on_file: a.identityTheftReportOnFile,
    status: a.status,
  });
  mirrorSnapshot("fraud_alerts", a.id, a.consumerId, a);
}
export function listFraudAlerts(): FraudAlert[] { return [...alerts.values()]; }

export function saveFreezeLift(l: FreezeLift): void {
  lifts.set(l.id, l);
  mirrorUpsert("freeze_lifts", {
    id: uuidFor("freeze_lifts", l.id),
    app_id: l.id,
    freeze_request_id: uuidFor("freeze_requests", l.requestId),
    consumer_id: consumerUuid(l.consumerId),
    // freeze_lifts.agency_id is TEXT (the agency slug), unlike the
    // uuid agency columns elsewhere.
    agency_id: l.agencyId,
    kind: l.kind,
    lift_start: l.liftStart,
    lift_end: l.liftEnd,
    consequences_acknowledged: l.consequencesAcknowledged,
    approved_at: l.approvedAt,
    confirmation_number: l.confirmationNumber,
    status: l.status,
  });
  mirrorSnapshot("freeze_lifts", l.id, l.consumerId, l);
}
export function listFreezeLifts(): FreezeLift[] { return [...lifts.values()]; }

export function saveFreezeFollowups(list: FreezeFollowup[]): void {
  for (const f of list) {
    followups.set(f.id, f);
    const request = requests.get(f.requestId);
    mirrorUpsert("freeze_followups", {
      id: uuidFor("freeze_followups", f.id),
      app_id: f.id,
      consumer_id: consumerUuid(f.consumerId),
      agency_id: request ? agencyUuid(request.agencyId) : null,
      next_action: f.action,
      due_at: f.dueAt,
    });
    mirrorSnapshot("freeze_followups", f.id, f.consumerId, f);
  }
}
export function listFreezeFollowups(): FreezeFollowup[] { return [...followups.values()]; }

export function getFreezeFollowup(id: string): FreezeFollowup | undefined { return followups.get(id); }

export function saveDisclosureRequest(d: DisclosureRequest): void {
  disclosures.set(d.id, d);
  mirrorUpsert("consumer_disclosures", {
    id: uuidFor("consumer_disclosures", d.id),
    app_id: d.id,
    consumer_id: consumerUuid(d.consumerId),
    agency_id: agencyUuid(d.agencyId),
    received_at: d.receivedAt,
  });
  mirrorSnapshot("consumer_disclosures", d.id, d.consumerId, d);
}
export function getDisclosureRequest(id: string): DisclosureRequest | undefined { return disclosures.get(id); }
export function listDisclosureRequests(): DisclosureRequest[] { return [...disclosures.values()]; }

export function saveIdentityProtectionMode(m: IdentityProtectionMode): void {
  modes.set(m.id, m);
  mirrorUpsert("identity_protection_modes", {
    id: uuidFor("identity_protection_modes", m.id),
    app_id: m.id,
    consumer_id: consumerUuid(m.consumerId),
    opened_at: m.openedAt,
    status: m.status,
    opened_from_flag: m.openedFromFlag,
    ftc_identity_theft_report: m.ftcIdentityTheftReport,
    police_report: m.policeReport,
    fraudulent_account_documentation: m.fraudulentAccountDocumentation,
    unauthorized_inquiry_documentation: m.unauthorizedInquiryDocumentation,
    identity_verification_correspondence: m.identityVerificationCorrespondence,
    element_proof_of_identity: m.elements.proofOfIdentity,
    element_identity_theft_report: m.elements.identityTheftReport,
    element_identification_of_information: m.elements.identificationOfInformation,
    element_consumer_statement: m.elements.consumerStatement,
    block_request_eligible: m.blockRequestEligible,
  });
  mirrorSnapshot("identity_protection_modes", m.id, m.consumerId, m);
}
export function getIdentityProtectionMode(consumerId: string): IdentityProtectionMode | undefined {
  return [...modes.values()].find((m) => m.consumerId === consumerId && m.status === "open");
}
export function listIdentityProtectionModes(): IdentityProtectionMode[] { return [...modes.values()]; }

export function saveFreezeComplaint(c: FreezeComplaint): void {
  complaints.set(c.id, c);
  mirrorUpsert("freeze_complaints", {
    id: uuidFor("freeze_complaints", c.id),
    app_id: c.id,
    consumer_id: consumerUuid(c.consumerId),
    agency_id: agencyUuid(c.agencyId),
    complaint_ref: null,
    consumer_approved: c.consumerApproved,
  });
  mirrorSnapshot("freeze_complaints", c.id, c.consumerId, c);
}
export function listFreezeComplaints(): FreezeComplaint[] { return [...complaints.values()]; }

/** Tier 5 (F-S4-23): mirror one engine activity-log entry into the
 *  dedicated `freeze_activity_logs` table (the shared `activity_log`
 *  mirror in lib/integrations/activity-log.ts still runs alongside).
 *  The agency is taken from an `agency:<slug>` source/target record
 *  when the entry names one; otherwise null — the table's agency
 *  column is nullable and no agency is guessed. */
export function mirrorFreezeActivityLog(entry: AuditEntry): void {
  const agencySlug = [entry.sourceRecord, entry.targetRecord]
    .map((r) => (r === null ? null : (/^agency:([a-z0-9-]+)$/.exec(r)?.[1] ?? null)))
    .find((s) => s !== null);
  mirrorUpsert("freeze_activity_logs", {
    id: uuidFor("freeze_activity_logs", `freeze:${entry.id}`),
    app_id: `freeze:${entry.id}`,
    consumer_id: consumerUuid(entry.consumerId),
    agency_id: agencySlug ? agencyUuid(agencySlug) : null,
    action: entry.action,
    created_at: entry.createdAt,
  });
}

/** Tier 5 (F-S4-23): persist a generated completion report —
 *  typed columns in `freeze_completion_reports` plus the
 *  whole-record snapshot (the report text and per-agency rows live
 *  in the snapshot). */
export function saveFreezeCompletionReport(r: FreezeCompletionReport): void {
  completionReports.set(r.id, r);
  mirrorUpsert("freeze_completion_reports", {
    id: uuidFor("freeze_completion_reports", r.id),
    app_id: r.id,
    consumer_id: consumerUuid(r.consumerId),
    generated_at: r.generatedAt,
    total_agencies: r.totalAgencies,
    eligible_agencies: r.eligibleAgencies,
    confirmed_count: r.confirmedCount,
    submitted_count: r.submittedCount,
    awaiting_response_count: r.awaitingResponseCount,
    manual_action_count: r.manualActionCount,
    completion_rate: r.completionRate,
    all_eligible_confirmed: r.allEligibleConfirmed,
    report_text: r.text,
  });
  mirrorSnapshot("freeze_completion_reports", r.id, r.consumerId, r);
}
export function getFreezeCompletionReport(id: string): FreezeCompletionReport | undefined { return completionReports.get(id); }
export function listFreezeCompletionReports(): FreezeCompletionReport[] { return [...completionReports.values()]; }

/** The latest stored completion report for a consumer, or undefined. */
export function getLatestFreezeCompletionReport(consumerId: string): FreezeCompletionReport | undefined {
  return [...completionReports.values()].filter((r) => r.consumerId === consumerId).sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))[0];
}

/** Tier 5 (F-S4-24): Module 16 deliverable 2, stored. No dedicated
 *  table: the whole record lives in the snapshot. */
export function saveRelationshipCoverageReport(r: RelationshipCoverageReport): void {
  relationshipReports.set(r.id, r);
  mirrorSnapshot("freeze_relationship_reports", r.id, r.consumerId, r);
}
export function getRelationshipCoverageReport(consumerId: string): RelationshipCoverageReport | undefined {
  return [...relationshipReports.values()].filter((r) => r.consumerId === consumerId).sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))[0];
}
export function listRelationshipCoverageReports(): RelationshipCoverageReport[] { return [...relationshipReports.values()]; }

/** Tier 5 (F-S4-24): Module 16 deliverable 8, stored. Snapshot only. */
export function saveIdentityDocumentChecklist(c: IdentityDocumentChecklist): void {
  checklists.set(c.id, c);
  mirrorSnapshot("freeze_identity_checklists", c.id, c.consumerId, c);
}
export function getIdentityDocumentChecklist(consumerId: string): IdentityDocumentChecklist | undefined {
  return [...checklists.values()].filter((c) => c.consumerId === consumerId).sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))[0];
}
export function listIdentityDocumentChecklists(): IdentityDocumentChecklist[] { return [...checklists.values()]; }

/** Tier 5 (F-S4-24): Module 16 deliverable 12, stored. Snapshot only. */
export function saveFollowupCorrespondence(c: FollowupCorrespondence): void {
  followupCorrespondence.set(c.id, c);
  mirrorSnapshot("freeze_followup_correspondence", c.id, c.consumerId, c);
}
export function listFollowupCorrespondence(): FollowupCorrespondence[] { return [...followupCorrespondence.values()]; }

/** Tier 5 (F-S4-25): Track B / disclosure offers, stored. Snapshot only. */
export function saveTrackBOffer(o: TrackBOffer): void {
  trackBOffers.set(o.id, o);
  mirrorSnapshot("freeze_track_b_offers", o.id, o.consumerId, o);
}
export function getTrackBOffer(id: string): TrackBOffer | undefined { return trackBOffers.get(id); }
export function listTrackBOffers(): TrackBOffer[] { return [...trackBOffers.values()]; }

/** Tier 5 (F-S4-17): agency correspondence uploaded by the consumer. Snapshot only. */
export function saveFreezeCorrespondence(c: FreezeCorrespondence): void {
  correspondence.set(c.id, c);
  mirrorSnapshot("freeze_correspondence", c.id, c.consumerId, c);
}
export function listFreezeCorrespondence(): FreezeCorrespondence[] { return [...correspondence.values()]; }

/** Wave 4, item 14: the consumer's recorded report of what an
 *  agency said back. One report per (consumer, agency) — a newer
 *  report overwrites the earlier one. Snapshot only. */
export function saveAgencyResponse(r: AgencyResponseReport): void {
  agencyResponses.set(`${r.consumerId}:${r.agencyId}`, r);
  mirrorSnapshot("freeze_agency_responses", r.id, r.consumerId, r);
}
export function getAgencyResponse(consumerId: string, agencyId: string): AgencyResponseReport | undefined {
  return agencyResponses.get(`${consumerId}:${agencyId}`);
}
export function listAgencyResponses(): AgencyResponseReport[] { return [...agencyResponses.values()]; }

/** Test support: clear the local-only store between test cases. */
export function clearFreezeStore(): void {
  profiles.clear();
  assessments.clear();
  requests.clear();
  submissions.clear();
  confirmations.clear();
  alerts.clear();
  lifts.clear();
  followups.clear();
  disclosures.clear();
  modes.clear();
  complaints.clear();
  completionReports.clear();
  relationshipReports.clear();
  checklists.clear();
  followupCorrespondence.clear();
  trackBOffers.clear();
  correspondence.clear();
  agencyResponses.clear();
}

/**
 * Erasure (Forced Phase 1 (a)): delete every freeze record for one
 * consumer — profile, assessments, requests, submissions,
 * confirmations, fraud alerts, lifts, follow-ups, disclosures,
 * identity-protection mode, complaints, completion / relationship
 * reports, checklists, follow-up correspondence, Track B offers,
 * uploaded correspondence, and agency responses — in memory and
 * in Postgres. The typed mirror rows carry consumer_id as the
 * consumer uuid; the snapshot-only collections are covered by the
 * record_snapshots delete (consumer_id as the app id). The
 * hash-chained freeze activity log is NOT deleted — like the
 * shared activity_log, it is the tamper-evident trail, and the
 * erasure is recorded there as a tombstone (see
 * lib/privacy/erasure.ts). Returns per-collection counts.
 */
export function deleteFreezeDataForConsumer(consumerId: string): Record<string, number> {
  const counts: Record<string, number> = {};
  const sweep = (name: string, map: Map<string, { consumerId: string }>): void => {
    let n = 0;
    for (const [id, record] of [...map]) {
      if (record.consumerId === consumerId) {
        map.delete(id);
        n += 1;
      }
    }
    counts[name] = n;
  };
  sweep("profiles", profiles);
  sweep("assessments", assessments);
  sweep("requests", requests);
  sweep("submissions", submissions);
  sweep("confirmations", confirmations);
  sweep("fraudAlerts", alerts);
  sweep("lifts", lifts);
  sweep("followups", followups);
  sweep("disclosures", disclosures);
  sweep("identityProtectionModes", modes);
  sweep("complaints", complaints);
  sweep("completionReports", completionReports);
  sweep("relationshipReports", relationshipReports);
  sweep("checklists", checklists);
  sweep("followupCorrespondence", followupCorrespondence);
  sweep("trackBOffers", trackBOffers);
  sweep("correspondence", correspondence);
  sweep("agencyResponses", agencyResponses);
  const deletedAny = Object.values(counts).reduce((a, b) => a + b, 0);
  if (deletedAny === 0) return counts;
  const uuid = consumerUuid(consumerId);
  // consumerUuid is null only for an empty id; the uuid-keyed
  // tables hold no row for one, so skip them then.
  if (uuid !== null) {
    for (const table of [
      "consumer_freeze_profiles",
      "freeze_legal_assessments",
      "freeze_requests",
      "freeze_submissions",
      "freeze_request_documents",
      "consumer_authorizations",
      "freeze_confirmations",
      "fraud_alerts",
      "freeze_lifts",
      "freeze_followups",
      "consumer_disclosures",
      "identity_protection_modes",
      "freeze_complaints",
      "freeze_activity_logs",
      "freeze_completion_reports",
    ]) {
      mirrorDelete(table, "consumer_id", uuid);
    }
  }
  mirrorDelete("record_snapshots", "consumer_id", consumerId);
  return counts;
}

// ---------------------------------------------------------------------------
// Hydration. Snapshots (loaded last) replace the typed reconstruction
// with the whole record. The typed reconstruction below is the fallback
// when a snapshot is missing; it resolves consumer app ids through the
// onboarding-profile index (consumers who went through onboarding) and
// agency slugs through the seeded directory. Records whose consumer
// cannot be resolved are skipped in the typed pass and recovered from
// their snapshot instead.
// ---------------------------------------------------------------------------

function consumerAppId(row: Record<string, unknown>): string | undefined {
  return __consumerAppIdForUuid(row.consumer_id as string);
}

export function __hydrateFromRows(table: string, rows: Record<string, unknown>[]): void {
  switch (table) {
    case "consumer_freeze_profiles": {
      for (const row of rows) {
        const consumerId = consumerAppId(row);
        const agencyId = agencyUuidIndex.get(row.agency_id as string);
        if (!consumerId || !agencyId) continue;
        if (typeof row.freeze_status === "string") {
          profileStageIndex.set(`${consumerId}:${agencyId}`, row.freeze_status);
        }
        const existing = profiles.get(consumerId);
        if (existing) {
          if (!existing.selectedAgencyIds.includes(agencyId)) existing.selectedAgencyIds.push(agencyId);
          continue;
        }
        // Personal fields have no typed column home; the snapshot
        // replaces this shell when one exists.
        profiles.set(consumerId, {
          consumerId,
          legalFirstName: "",
          legalLastName: "",
          previousNames: [],
          currentAddress: "",
          previousAddresses: [],
          dateOfBirth: "",
          email: "",
          telephone: "",
          stateOfResidence: "",
          ssnLastFour: null,
          identityTheftOccurred: false,
          ftcIdentityTheftReport: false,
          policeReport: false,
          selectedAgencyIds: [agencyId],
          reusedFields: [],
          pendingApplication: false,
          timingNoticeAcknowledged: false,
          goalCategory: null,
          prepareAuthorized: false,
          submitAuthorized: false,
          prepareAuthorizationId: null,
          submitAuthorizationId: null,
        });
      }
      break;
    }
    case "freeze_legal_assessments": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = consumerAppId(row);
        const agencyId = agencyUuidIndex.get(row.agency_id as string);
        if (!id || !consumerId || !agencyId || assessments.has(id)) continue;
        assessments.set(id, {
          id,
          consumerId,
          agencyId,
          // The outcome is snapshot-only; the typed row holds the
          // explanation. The neutral outcome below means "not
          // recovered from typed rows" — see the report.
          outcome: "MANUAL REVIEW REQUIRED",
          authorityIds: [],
          explanation: (row.assessment as string) ?? "",
          notLegalOpinion: true,
          assessedAt: (row.created_at as string) ?? new Date().toISOString(),
          sourceLabel: "REPORT-SHOWN",
          confirmationState: "UNCONFIRMED",
        });
      }
      break;
    }
    case "freeze_requests": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = consumerAppId(row);
        const agencyId = agencyUuidIndex.get(row.agency_id as string);
        if (!id || !consumerId || !agencyId || requests.has(id)) continue;
        requestUuidIndex.set(row.id as string, id);
        // The Module 9 stage is recovered from the profile row (the
        // profile mirror writes the latest request's stage per
        // agency); the FreezeStatus itself is snapshot-only, so the
        // typed rebuild keeps the neutral NOT_STARTED.
        const stage = profileStageIndex.get(`${consumerId}:${agencyId}`);
        requests.set(id, {
          id,
          consumerId,
          agencyId,
          template: "A",
          status: "NOT_STARTED",
          module9Stage: (stage as FreezeRequest["module9Stage"]) ?? "NOT STARTED",
          letterText: (row.request_text as string) ?? "",
          authorityIds: [],
          eligibilityAssessmentId: "",
          destination: "",
          destinationSource: "unverified",
          createdAt: (row.created_at as string) ?? new Date().toISOString(),
          updatedAt: (row.created_at as string) ?? new Date().toISOString(),
          pinHeldByConsumer: false,
        });
      }
      break;
    }
    case "freeze_submissions": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = consumerAppId(row);
        const requestId = requestUuidIndex.get(row.freeze_request_id as string);
        if (!id || !consumerId || !requestId || submissions.has(id)) continue;
        submissions.set(id, {
          id,
          requestId,
          consumerId,
          channel: (row.channel as FreezeSubmission["channel"]) ?? "consumer-action",
          destination: "",
          documentIds: [],
          authorizationId: "",
          submittedAt: (row.submitted_at as string) ?? new Date().toISOString(),
          receipt: (row.receipt_ref as string | null) ?? null,
          guidedSteps: [],
          // The postal package lives in the whole-record snapshot.
          postalPackage: null,
          sourceLabel: "REPORT-SHOWN",
          confirmationState: "UNCONFIRMED",
        });
      }
      break;
    }
    case "freeze_confirmations": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = consumerAppId(row);
        const agencyId = agencyUuidIndex.get(row.agency_id as string);
        if (!id || !consumerId || !agencyId || confirmations.has(id)) continue;
        // The table carries no request id: join to the latest request
        // for this (consumer, agency).
        const request = [...requests.values()]
          .filter((r) => r.consumerId === consumerId && r.agencyId === agencyId)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
        confirmations.set(id, {
          id,
          requestId: request?.id ?? "",
          consumerId,
          agencyId,
          evidence: {
            kind: "official_written_confirmation",
            effectiveDate: (row.effective_date as string | null) ?? null,
            confirmationNumber: (row.evidence_ref as string | null) ?? null,
            agencyReferenceNumber: null,
            source: (row.source as string | null) ?? null,
            verificationDate: null,
            documentId: null,
          },
          confirmedAt: (row.created_at as string) ?? new Date().toISOString(),
        });
      }
      break;
    }
    case "fraud_alerts": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = consumerAppId(row);
        if (!id || !consumerId || alerts.has(id)) continue;
        alerts.set(id, {
          id,
          consumerId,
          bureauId: (row.bureau_id as string) ?? "",
          type: (row.alert_type as FraudAlert["type"]) ?? "initial",
          placedAt: (row.placed_at as string) ?? new Date().toISOString(),
          expiresAt: (row.expires_at as string) ?? "",
          confirmationNumber: (row.confirmation_number as string) ?? "",
          source: (row.source as string) ?? "",
          identityTheftReportOnFile: row.identity_theft_report_on_file === true,
          status: (row.status as FraudAlert["status"]) ?? "active",
        });
      }
      break;
    }
    case "identity_protection_modes": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = consumerAppId(row);
        if (!id || !consumerId || modes.has(id)) continue;
        modes.set(id, {
          id,
          consumerId,
          openedAt: (row.opened_at as string) ?? new Date().toISOString(),
          status: (row.status as IdentityProtectionMode["status"]) ?? "open",
          openedFromFlag: "identity_theft",
          ftcIdentityTheftReport: row.ftc_identity_theft_report === true,
          policeReport: row.police_report === true,
          fraudulentAccountDocumentation: row.fraudulent_account_documentation === true,
          unauthorizedInquiryDocumentation: row.unauthorized_inquiry_documentation === true,
          identityVerificationCorrespondence: row.identity_verification_correspondence === true,
          elements: {
            proofOfIdentity: row.element_proof_of_identity === true,
            identityTheftReport: row.element_identity_theft_report === true,
            identificationOfInformation: row.element_identification_of_information === true,
            consumerStatement: row.element_consumer_statement === true,
          },
          confirmationQuestions: [],
          actionPlan: [],
          blockRequestEligible: row.block_request_eligible === true,
        });
      }
      break;
    }
    case "freeze_lifts": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = consumerAppId(row);
        const requestId = requestUuidIndex.get(row.freeze_request_id as string);
        if (!id || !consumerId || !requestId || lifts.has(id)) continue;
        lifts.set(id, {
          id,
          requestId,
          consumerId,
          agencyId: (row.agency_id as string) ?? "",
          kind: (row.kind as FreezeLift["kind"]) ?? "temporary",
          liftStart: (row.lift_start as string | null) ?? null,
          liftEnd: (row.lift_end as string | null) ?? null,
          consequencesAcknowledged: row.consequences_acknowledged === true,
          approvedAt: (row.approved_at as string) ?? new Date().toISOString(),
          confirmationNumber: (row.confirmation_number as string | null) ?? null,
          // No typed columns: evidence source/kind and PIN-procedure
          // use live in the whole-record snapshot only.
          confirmationSource: null,
          evidenceKind: null,
          pinProcedureUsed: false,
          status: (row.status as FreezeLift["status"]) ?? "requested",
        });
      }
      break;
    }
    case "freeze_followups": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = consumerAppId(row);
        const agencyId = agencyUuidIndex.get(row.agency_id as string);
        if (!id || !consumerId || !agencyId || followups.has(id)) continue;
        // The day is encoded in the followup id: ffup-<request>-<day>.
        const day = Number(id.split("-").pop());
        const request = [...requests.values()]
          .filter((r) => r.consumerId === consumerId && r.agencyId === agencyId)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
        if (!request) continue;
        followups.set(id, {
          id,
          requestId: request.id,
          consumerId,
          day: (day === 0 || day === 1 || day === 5 || day === 10 || day === 15 || day === 30 ? day : 0) as FreezeFollowup["day"],
          dueAt: (row.due_at as string) ?? new Date().toISOString(),
          action: (row.next_action as string) ?? "",
          internalReminderOnly: true,
          done: false,
          doneAt: null,
          outcome: null,
        });
      }
      break;
    }
    case "consumer_disclosures": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = consumerAppId(row);
        const agencyId = agencyUuidIndex.get(row.agency_id as string);
        if (!id || !consumerId || !agencyId || disclosures.has(id)) continue;
        disclosures.set(id, {
          id,
          consumerId,
          agencyId,
          requestedAt: (row.received_at as string) ?? (row.created_at as string) ?? new Date().toISOString(),
          deliveryMethod: "",
          confirmationNumber: null,
          receivedAt: (row.received_at as string | null) ?? null,
          fileExists: null,
          freezeStillNecessary: null,
          freezeStillNecessaryReason: null,
          status: row.received_at ? "received" : "requested",
        });
      }
      break;
    }
    case "freeze_complaints": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = consumerAppId(row);
        const agencyId = agencyUuidIndex.get(row.agency_id as string);
        if (!id || !consumerId || !agencyId || complaints.has(id)) continue;
        complaints.set(id, {
          id,
          consumerId,
          agencyId,
          requestId: null,
          destination: "CFPB",
          draftText: "",
          authorityIds: [],
          consumerApproved: row.consumer_approved === true,
          approvedAt: null,
          status: "draft",
          trigger: "",
        });
      }
      break;
    }
    case "freeze_completion_reports": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = consumerAppId(row);
        if (!id || !consumerId || completionReports.has(id)) continue;
        completionReports.set(id, {
          id,
          consumerId,
          generatedAt: (row.generated_at as string) ?? (row.created_at as string) ?? new Date().toISOString(),
          totalAgencies: (row.total_agencies as number) ?? 0,
          eligibleAgencies: (row.eligible_agencies as number) ?? 0,
          confirmedCount: (row.confirmed_count as number) ?? 0,
          submittedCount: (row.submitted_count as number) ?? 0,
          awaitingResponseCount: (row.awaiting_response_count as number) ?? 0,
          manualActionCount: (row.manual_action_count as number) ?? 0,
          completionRate: (row.completion_rate as number | null) ?? null,
          allEligibleConfirmed: row.all_eligible_confirmed === true,
          // The per-agency rows live in the snapshot; the typed
          // rebuild keeps the counts and the text.
          perAgency: [],
          text: (row.report_text as string) ?? "",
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
          case "consumer_freeze_profiles":
            profiles.set(appId, snapshot as unknown as FreezeConsumerProfile);
            break;
          case "freeze_legal_assessments":
            assessments.set(appId, snapshot as unknown as EligibilityAssessment);
            break;
          case "freeze_requests":
            requests.set(appId, snapshot as unknown as FreezeRequest);
            break;
          case "freeze_submissions":
            submissions.set(appId, snapshot as unknown as FreezeSubmission);
            break;
          case "freeze_confirmations":
            confirmations.set(appId, snapshot as unknown as FreezeConfirmation);
            break;
          case "fraud_alerts":
            alerts.set(appId, snapshot as unknown as FraudAlert);
            break;
          case "identity_protection_modes":
            modes.set(appId, snapshot as unknown as IdentityProtectionMode);
            break;
          case "freeze_lifts":
            lifts.set(appId, snapshot as unknown as FreezeLift);
            break;
          case "freeze_followups":
            followups.set(appId, snapshot as unknown as FreezeFollowup);
            break;
          case "consumer_disclosures":
            disclosures.set(appId, snapshot as unknown as DisclosureRequest);
            break;
          case "freeze_complaints":
            complaints.set(appId, snapshot as unknown as FreezeComplaint);
            break;
          case "freeze_completion_reports":
            completionReports.set(appId, snapshot as unknown as FreezeCompletionReport);
            break;
          case "freeze_relationship_reports":
            relationshipReports.set(appId, snapshot as unknown as RelationshipCoverageReport);
            break;
          case "freeze_identity_checklists":
            checklists.set(appId, snapshot as unknown as IdentityDocumentChecklist);
            break;
          case "freeze_followup_correspondence":
            followupCorrespondence.set(appId, snapshot as unknown as FollowupCorrespondence);
            break;
          case "freeze_track_b_offers":
            trackBOffers.set(appId, snapshot as unknown as TrackBOffer);
            break;
          case "freeze_correspondence":
            correspondence.set(appId, snapshot as unknown as FreezeCorrespondence);
            break;
          case "freeze_agency_responses": {
            const report = snapshot as unknown as AgencyResponseReport;
            agencyResponses.set(`${report.consumerId}:${report.agencyId}`, report);
            break;
          }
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
