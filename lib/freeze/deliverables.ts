/**
 * Module 16 deliverables with no stored deliverable (Tier 5,
 * F-S4-24):
 *
 * - 2. Agency Relationship and Coverage Report — the stored form of
 *   `relationshipMapSummary()`: every database with its own coverage
 *   status, and every relationship with whether an authoritative
 *   combined process is confirmed.
 * - 8. Identity Verification Document Checklist — the stored
 *   checklist object (letters list enclosed documents inline only).
 *   The onboarding `documents_ready` handoff (I.9) prefills it:
 *   `photo_id` / `proof_of_address` mark those items ready. Nothing
 *   is marked ready without that handoff or the profile itself.
 * - 12. Follow-Up Correspondence — the follow-up engine generates
 *   and stores the template D/E (or C) letter when a follow-up fires
 *   for a state that calls for correspondence. A reminder alone is
 *   not correspondence. The other consumer-triggered templates are
 *   NOT engine letters and are NOT stored here: B/F/G are generated
 *   from the Freeze Center reply flow when the consumer reports what
 *   the agency said (stored as ordinary freeze requests, because
 *   this correspondence type only covers C/D/E), and I/J from the
 *   lift/remove flow. H/K/L have no workflow trigger and stay
 *   API-only — the full per-template mapping is
 *   TEMPLATE_WORKFLOW_TRIGGERS in lib/freeze/requests.ts (P2-3).
 *
 * Deliverable ids are deterministic per consumer / follow-up, so
 * regenerating one overwrites the same record instead of
 * accumulating copies.
 */

import { ALL_AGENCIES, findAgency } from "./agencies";
import { generateFreezeRequest } from "./requests";
import { AGENCY_RELATIONSHIPS } from "./relationships";
import {
  getEligibilityAssessment,
  saveFollowupCorrespondence,
  saveFreezeRequest,
  saveIdentityDocumentChecklist,
  saveRelationshipCoverageReport,
} from "./store";
import type {
  EligibilityAssessment,
  FollowupCorrespondence,
  FreezeConsumerProfile,
  FreezeFollowup,
  FreezeRequest,
  IdentityDocumentChecklist,
  IdentityChecklistItem,
  RelationshipCoverageReport,
} from "./types";
import type { FollowupState } from "./followup";

/** Build + store the relationship/coverage report for a consumer. */
export function buildRelationshipCoverageReport(consumerId: string): RelationshipCoverageReport {
  const report: RelationshipCoverageReport = {
    id: `frel-${consumerId}`,
    consumerId,
    generatedAt: new Date().toISOString(),
    agencies: ALL_AGENCIES.map((a) => ({
      agencyId: a.id,
      agencyName: a.legalName,
      kind: a.kind,
      parentCompany: a.parentCompany,
      coverageStatus: a.coverageStatus,
    })),
    relationships: AGENCY_RELATIONSHIPS.map((r) => ({
      id: r.id,
      fromAgencyId: r.fromAgencyId,
      fromAgencyName: findAgency(r.fromAgencyId)?.legalName ?? r.fromAgencyId,
      toAgencyId: r.toAgencyId,
      toAgencyName: findAgency(r.toAgencyId)?.legalName ?? r.toAgencyId,
      relationship: r.relationship,
      combinedProcessVerified: r.combinedProcessVerified,
      coversMultiple: r.coversMultiple,
      note: r.note,
    })),
  };
  saveRelationshipCoverageReport(report);
  return report;
}

/** The onboarding `documents_ready` values that prefill checklist items. */
const DOCUMENTS_READY_MAP: Record<string, string> = {
  photo_id: "Government-issued photo identification",
  proof_of_address: "Proof of current address",
};

/** Build + store the Module 6 identity-document checklist. */
export function buildIdentityDocumentChecklist(input: {
  consumerId: string;
  profile: FreezeConsumerProfile;
  /** Onboarding `documents_ready` values (I.9 handoff). */
  documentsReady?: string[];
}): IdentityDocumentChecklist {
  const readyDocuments = new Set((input.documentsReady ?? []).map((d) => DOCUMENTS_READY_MAP[d]).filter(Boolean));
  const items: IdentityChecklistItem[] = [];
  const add = (document: string, requiredFor: string, readySource: string | null): void => {
    const ready = readyDocuments.has(document);
    items.push({
      id: `fcheck-item-${items.length + 1}`,
      document,
      requiredFor,
      ready,
      readySource: ready ? readySource : null,
    });
  };
  add("Government-issued photo identification", "all agencies", "onboarding documents_ready");
  add("Proof of current address", "all agencies", "onboarding documents_ready");
  if (input.profile.ftcIdentityTheftReport) {
    add("FTC Identity Theft Report", "all agencies", null);
  }
  if (input.profile.policeReport) {
    add("Police report", "all agencies", null);
  }
  // Agency-specific supporting documents, from the Module 1
  // records for the consumer's selected agencies. The seed carries
  // none, so this adds nothing today — the loop is the mechanism
  // for when an agency record lists requirements.
  for (const agencyId of input.profile.selectedAgencyIds) {
    const agency = findAgency(agencyId);
    if (!agency) continue;
    for (const doc of agency.supportingDocumentRequirements) {
      if (!items.some((i) => i.document === doc)) add(doc, agency.legalName, null);
    }
  }
  const checklist: IdentityDocumentChecklist = {
    id: `fcheck-${input.consumerId}`,
    consumerId: input.consumerId,
    generatedAt: new Date().toISOString(),
    items,
  };
  saveIdentityDocumentChecklist(checklist);
  return checklist;
}

/**
 * Which follow-up correspondence template, if any, a fired
 * follow-up calls for. Day 15 with no response → E (delayed
 * processing); Day 5 with no acknowledgment → D (failure to
 * acknowledge); Day 10 with more documentation required → C
 * (additional documentation). Day 0/1 and Day 30 call for no letter:
 * Day 30 escalates for legal and procedural review instead.
 *
 * This covers only the automatic, day-based letters. The
 * consumer-triggered templates are wired elsewhere, not here:
 * B (agency asked for identity verification), F (agency denied the
 * freeze), and G (agency gave a confirmation number) are offered in
 * the Freeze Center reply flow, and I/J in the lift/remove flow —
 * see TEMPLATE_WORKFLOW_TRIGGERS in lib/freeze/requests.ts. They
 * are generated as ordinary freeze requests because this
 * correspondence type only stores C/D/E.
 */
export function correspondenceTemplateForFollowup(input: {
  day: FreezeFollowup["day"];
  state: FollowupState;
}): { template: "C" | "D" | "E"; reason: string } | { template: null; reason: string } {
  if (input.day === 15 && input.state === "no-response") {
    return { template: "E", reason: "No response after 15 days: delayed-processing follow-up (template E)." };
  }
  if (input.day === 5 && input.state === "no-response") {
    return { template: "D", reason: "No acknowledgment after 5 days: failure-to-acknowledge follow-up (template D)." };
  }
  if (input.day === 10 && input.state === "additional-documentation-required") {
    return { template: "C", reason: "The agency asked for more documentation: additional-documentation submission (template C)." };
  }
  if (input.day === 30) {
    return { template: null, reason: "Day 30 escalates for legal and procedural review; no follow-up letter is generated automatically." };
  }
  return { template: null, reason: "This follow-up state calls for no correspondence — it is a reminder only." };
}

/**
 * Generate and store the follow-up correspondence for a fired
 * follow-up. The generated freeze request is saved like any other
 * request, and the correspondence record links it to the follow-up.
 * Returns null (with a reason) when the follow-up calls for no
 * letter, or when the letter cannot be generated.
 */
export function generateFollowupCorrespondence(input: {
  followup: FreezeFollowup;
  request: FreezeRequest;
  profile: FreezeConsumerProfile;
  assessment: EligibilityAssessment;
  state: FollowupState;
}): { ok: true; correspondence: FollowupCorrespondence } | { ok: false; reason: string } {
  const pick = correspondenceTemplateForFollowup({ day: input.followup.day, state: input.state });
  if (!pick.template) return { ok: false, reason: pick.reason };
  const result = generateFreezeRequest({
    consumerId: input.request.consumerId,
    agencyId: input.request.agencyId,
    template: pick.template,
    profile: input.profile,
    assessment: input.assessment,
    consumerProvidedDestination: input.request.destinationSource === "consumer-provided" ? input.request.destination : undefined,
  });
  if (!result.ok) return { ok: false, reason: result.reason };
  saveFreezeRequest(result.request);
  const correspondence: FollowupCorrespondence = {
    id: `fcorr-${input.followup.id}`,
    followupId: input.followup.id,
    requestId: input.request.id,
    consumerId: input.request.consumerId,
    agencyId: input.request.agencyId,
    template: pick.template,
    letterText: result.request.letterText,
    freezeRequestId: result.request.id,
    generatedAt: new Date().toISOString(),
  };
  saveFollowupCorrespondence(correspondence);
  return { ok: true, correspondence };
}

/** The eligibility assessment a follow-up's request was generated from, if stored. */
export function assessmentForRequest(request: FreezeRequest): EligibilityAssessment | undefined {
  return getEligibilityAssessment(request.eligibilityAssessmentId);
}
