/**
 * Disclosure leads → Engine 2 discrepancy register — Master Prompt
 * Part IV Module 5 + I.9 (Tier 5, F-S4-09).
 *
 * A disclosure analysis that surfaces unknown accounts, unrecognized
 * addresses, incorrect personal information, fraudulent inquiries,
 * unrecognized banking relationships, suspicious rental information,
 * or potential identity theft indicators creates LEADS in the Engine 2
 * discrepancy register, labelled with the specialty agency as the
 * reporting source. They pass through §6.9 classification and §7
 * confirmation like any other lead.
 *
 * Shape: a disclosure lead is not bureau data, so no bureau is
 * invented for its register row (`DiscrepancyRow.bureau` is null,
 * `sourceAgencyId` names the agency). The row carries the §6.9
 * outcome for a knowledge-dependent lead — "Potential inaccuracy
 * requiring verification", Moderate, Low confidence,
 * Investigate/verify — the same branch `classifyLeads` takes for a
 * lead whose confirmation depends on consumer knowledge. The lead
 * itself is stored on the run (`run.disclosureLeads`) with
 * `needsClassification: true` and UNCONFIRMED, so the classification
 * and confirmation steps can pick it up.
 *
 * The writer needs a stored audit run to write into. With no audit
 * run for the consumer yet, the leads are returned by the disclosures
 * API but not written anywhere — the writer says so, and never
 * invents a run.
 */

import { listAudits, saveAudit } from "@/lib/audit/store";
import type { DiscrepancyRow } from "@/lib/audit/types";
import { findAgency } from "./agencies";
import type { DisclosureLead } from "./types";

/** The §6.9 classification outcome for a disclosure lead: it
 *  depends on consumer knowledge (§7) and cannot be confirmed from
 *  the disclosure alone. */
export const DISCLOSURE_LEAD_CLASSIFICATION = {
  class: "Potential inaccuracy requiring verification",
  severity: "Moderate",
  confidence: "Low",
  remedy: "Investigate/verify",
} as const;

export function disclosureLeadToRegisterRow(lead: DisclosureLead): DiscrepancyRow {
  const agency = findAgency(lead.agencyId);
  return {
    findingId: lead.id,
    bureau: null,
    creditor: agency?.legalName ?? lead.agencyId,
    accountLastFour: "••••",
    finding: lead.detail,
    tag: "DISCLOSURE-LEAD",
    evidence: `Disclosure from ${agency?.legalName ?? lead.agencyId}: ${lead.detail}`,
    authorityIds: [],
    class: DISCLOSURE_LEAD_CLASSIFICATION.class,
    severity: DISCLOSURE_LEAD_CLASSIFICATION.severity,
    confidence: DISCLOSURE_LEAD_CLASSIFICATION.confidence,
    remedy: DISCLOSURE_LEAD_CLASSIFICATION.remedy,
    narrative: null,
    sourceAgencyId: lead.agencyId,
  };
}

export type WriteDisclosureLeadsResult =
  | { ok: true; runId: string; rowsAdded: number; leadsStored: number }
  | { ok: false; reason: string };

/**
 * Insert disclosure leads into the consumer's latest audit run's
 * discrepancy register. Idempotent per lead id: a lead already on
 * the run is not written twice.
 */
export function writeDisclosureLeadsToRegister(input: {
  consumerId: string;
  leads: DisclosureLead[];
}): WriteDisclosureLeadsResult {
  if (input.leads.length === 0) {
    return { ok: false, reason: "No disclosure leads to write." };
  }
  const run = listAudits()
    .filter((r) => r.consumerId === input.consumerId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!run) {
    return {
      ok: false,
      reason: "No audit run exists for this consumer yet — disclosure leads need a run's discrepancy register to land in. Run an audit first, then re-analyze the disclosure.",
    };
  }
  const existingFindingIds = new Set(run.deliverables.discrepancyRegister.map((d) => d.findingId));
  const existingLeadIds = new Set((run.disclosureLeads ?? []).map((l) => l.id));
  const fresh = input.leads.filter((l) => !existingFindingIds.has(l.id) && !existingLeadIds.has(l.id));
  if (fresh.length === 0) {
    return { ok: true, runId: run.id, rowsAdded: 0, leadsStored: 0 };
  }
  const rows = fresh.map(disclosureLeadToRegisterRow);
  const updated = {
    ...run,
    disclosureLeads: [...(run.disclosureLeads ?? []), ...fresh],
    deliverables: {
      ...run.deliverables,
      discrepancyRegister: [...run.deliverables.discrepancyRegister, ...rows],
    },
  };
  saveAudit(updated);
  return { ok: true, runId: run.id, rowsAdded: rows.length, leadsStored: fresh.length };
}
