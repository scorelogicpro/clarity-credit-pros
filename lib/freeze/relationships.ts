/**
 * Relationship map — Master Prompt Part IV Module 2.
 *
 * Each database has its own coverage status, even when multiple
 * databases share one parent company. A parent-company freeze does
 * NOT auto-cover an affiliate (test 12): one request covers multiple
 * databases only when an authoritative combined process is confirmed,
 * and none is confirmed in the seed. Never omit an independently
 * covered database simply because it belongs to the same family.
 */

import { findAgency } from "./agencies";
import type { AgencyRelationship, SpecialtyAgency } from "./types";

export const AGENCY_RELATIONSHIPS: AgencyRelationship[] = [
  {
    id: "rel-sagestream-lexisnexis",
    fromAgencyId: "sagestream",
    toAgencyId: "id-analytics-lexisnexis",
    relationship: "affiliated-database",
    combinedProcessVerified: false,
    coversMultiple: false,
    note: "SageStream and LexisNexis Risk Solutions are affiliated databases (Module 2). No authoritative combined freeze process is confirmed: a SageStream freeze does not cover the LexisNexis database, and each needs its own request and its own coverage status.",
  },
  {
    id: "rel-rentbureau-experian",
    fromAgencyId: "rentbureau",
    toAgencyId: "experian",
    relationship: "parent-company",
    combinedProcessVerified: false,
    coversMultiple: false,
    note: "RentBureau and Experian share a parent organization (Module 2). No authoritative combined freeze process is confirmed: an Experian freeze does not cover RentBureau, and a RentBureau freeze does not cover Experian.",
  },
  {
    id: "rel-idanalytics-lexisnexis",
    fromAgencyId: "id-analytics-lexisnexis",
    toAgencyId: "sagestream",
    relationship: "affiliated-database",
    combinedProcessVerified: false,
    coversMultiple: false,
    note: "ID Analytics and LexisNexis Risk Solutions are affiliated databases (Module 2). No authoritative combined freeze process is confirmed: each database keeps its own coverage status.",
  },
];

export function relationshipsFor(agencyId: string): AgencyRelationship[] {
  return AGENCY_RELATIONSHIPS.filter(
    (r) => r.fromAgencyId === agencyId || r.toAgencyId === agencyId,
  );
}

/**
 * Does a confirmed freeze at `fromAgencyId` cover `toAgencyId`?
 * Only when an authoritative combined process is confirmed — never
 * by parentage alone (test 12).
 */
export function parentFreezeCoversAffiliate(fromAgencyId: string, toAgencyId: string): boolean {
  if (fromAgencyId === toAgencyId) return true;
  return AGENCY_RELATIONSHIPS.some(
    (r) =>
      ((r.fromAgencyId === fromAgencyId && r.toAgencyId === toAgencyId) ||
        (r.fromAgencyId === toAgencyId && r.toAgencyId === fromAgencyId)) &&
      r.combinedProcessVerified &&
      r.coversMultiple,
  );
}

/** Each database's own coverage status, independent of its relatives. */
export function coverageStatusFor(agencyId: string): SpecialtyAgency["coverageStatus"] {
  return findAgency(agencyId)?.coverageStatus ?? "unknown";
}

/** The relationship map as a plain summary for the Module 16 report. */
export function relationshipMapSummary(): { agencyId: string; agencyName: string; related: { agencyId: string; agencyName: string; relationship: string; combinedProcessVerified: boolean }[] }[] {
  return AGENCY_RELATIONSHIPS.reduce(
    (acc, r) => {
      const from = findAgency(r.fromAgencyId);
      const to = findAgency(r.toAgencyId);
      if (!from || !to) return acc;
      const entry = acc.find((e) => e.agencyId === from.id) ?? { agencyId: from.id, agencyName: from.legalName, related: [] };
      if (!acc.find((e) => e.agencyId === from.id)) acc.push(entry);
      entry.related.push({
        agencyId: to.id,
        agencyName: to.legalName,
        relationship: r.relationship,
        combinedProcessVerified: r.combinedProcessVerified,
      });
      return acc;
    },
    [] as { agencyId: string; agencyName: string; related: { agencyId: string; agencyName: string; relationship: string; combinedProcessVerified: boolean }[] }[],
  );
}
