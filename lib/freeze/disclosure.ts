/**
 * Disclosure retrieval and analysis — Master Prompt Part IV Module 5.
 *
 * Before placing freezes, offer the consumer the opportunity to
 * request their consumer disclosures. A disclosure request is recorded
 * with date, method, confirmation number, and receipt. An absence of
 * a consumer file is never confused with a confirmed security freeze.
 *
 * Findings from a returned disclosure flow to Engine 2 as LEADS
 * (I.9): unknown accounts, unrecognized addresses, incorrect personal
 * information, fraudulent inquiries, unrecognized banking
 * relationships, suspicious rental information, potential identity
 * theft indicators. They pass through §6.9 classification and §7
 * confirmation like any other lead, labelled with the specialty
 * agency as the reporting source. A lead is UNCONFIRMED as an
 * external fact until evidence promotes it (I.4).
 */

import { findAgency } from "./agencies";
import type { DisclosureLead, DisclosureRequest } from "./types";

let disclosureCounter = 0;
/**
 * Hydration: advance the id counter past the highest persisted id
 * so a record created after a restart never reuses an id (which
 * would overwrite the hydrated record in memory and upsert over
 * its Postgres row).
 */
export function __advanceCounterForHydration(minimum: number): void {
  if (minimum > disclosureCounter) disclosureCounter = minimum;
}

let leadCounter = 0;

export function requestDisclosure(input: {
  consumerId: string;
  agencyId: string;
  deliveryMethod: string;
}): DisclosureRequest {
  const agency = findAgency(input.agencyId);
  if (!agency) throw new Error(`No agency record exists for "${input.agencyId}".`);
  disclosureCounter += 1;
  return {
    id: `disc-${disclosureCounter.toString(16).padStart(8, "0")}`,
    consumerId: input.consumerId,
    agencyId: input.agencyId,
    requestedAt: new Date().toISOString(),
    deliveryMethod: input.deliveryMethod,
    confirmationNumber: null,
    receivedAt: null,
    fileExists: null,
    freezeStillNecessary: null,
    freezeStillNecessaryReason: null,
    status: "requested",
  };
}

export interface DisclosureAnalysisInput {
  consumerId: string;
  agencyId: string;
  /** What the returned disclosure actually shows. */
  unknownAccounts: string[];
  unrecognizedAddresses: string[];
  incorrectPersonalInformation: string[];
  fraudulentInquiries: string[];
  identityVerificationDiscrepancies: string[];
  unrecognizedBankingRelationships: string[];
  suspiciousRentalInformation: string[];
  potentialIdentityTheftIndicators: string[];
  /** Whether the agency reports that no consumer file exists. */
  noFileExists: boolean;
}

/**
 * Analyse a returned disclosure into Engine 2 leads. An absence of
 * a consumer file produces no freeze claim — it is recorded as
 * "no file exists", and no lead is created from the absence alone.
 */
export function analyzeDisclosure(input: DisclosureAnalysisInput): DisclosureLead[] {
  const leads: DisclosureLead[] = [];
  const add = (kind: DisclosureLead["kind"], detail: string): void => {
    leadCounter += 1;
    leads.push({
      id: `dlead-${leadCounter.toString(16).padStart(8, "0")}`,
      consumerId: input.consumerId,
      agencyId: input.agencyId,
      kind,
      detail,
      sourceLabel: "UNVERIFIED_INFORMATION",
      confirmationState: "UNCONFIRMED",
      needsClassification: true,
    });
  };
  for (const a of input.unknownAccounts) add("unknown-account", `Disclosure from ${input.agencyId} shows an account the consumer does not recognize: ${a}.`);
  for (const a of input.unrecognizedAddresses) add("unrecognized-address", `Disclosure from ${input.agencyId} shows an address the consumer does not recognize: ${a}.`);
  for (const a of input.incorrectPersonalInformation) add("incorrect-personal-information", `Disclosure from ${input.agencyId} shows incorrect personal information: ${a}.`);
  for (const a of input.fraudulentInquiries) add("fraudulent-inquiry", `Disclosure from ${input.agencyId} shows an inquiry the consumer does not recognize: ${a}.`);
  for (const a of input.identityVerificationDiscrepancies) add("identity-verification-discrepancy", `Disclosure from ${input.agencyId} shows an identity verification discrepancy: ${a}.`);
  for (const a of input.unrecognizedBankingRelationships) add("unrecognized-banking-relationship", `Disclosure from ${input.agencyId} shows a banking relationship the consumer does not recognize: ${a}.`);
  for (const a of input.suspiciousRentalInformation) add("suspicious-rental-information", `Disclosure from ${input.agencyId} shows suspicious rental information: ${a}.`);
  for (const a of input.potentialIdentityTheftIndicators) add("potential-identity-theft-indicator", `Disclosure from ${input.agencyId} shows a potential identity theft indicator: ${a}.`);
  return leads;
}

/** Plain-language summary of what a disclosure request found — never a freeze claim. */
export function disclosureSummary(request: DisclosureRequest, leads: DisclosureLead[]): string {
  if (request.status === "requested") return "Disclosure requested; not yet received.";
  if (request.fileExists === false) return "The agency reports no consumer file exists. That is not a confirmed security freeze.";
  if (leads.length === 0) return "Disclosure received. Nothing in it was flagged for review.";
  return `Disclosure received. ${leads.length} item${leads.length === 1 ? "" : "s"} flagged as leads for the audit engine to classify and confirm.`;
}

/**
 * The Module 5 "freeze still necessary" determination (F-S4-08).
 * When the agency reports no consumer file exists, no freeze is
 * necessary for that agency's file right now — there is no file to
 * freeze — and that determination is recorded, not left blank. (It
 * is not a freeze: an absence of a file is never confused with a
 * confirmed security freeze.) When a file exists, the consumer
 * decides: an explicit determination is recorded as given, and with
 * no explicit determination the field stays null — undetermined,
 * never guessed.
 */
export function determineFreezeStillNecessary(input: {
  noFileExists: boolean;
  freezeStillNecessary?: boolean;
}): { freezeStillNecessary: boolean | null; reason: string | null } {
  if (input.noFileExists) {
    return {
      freezeStillNecessary: false,
      reason: "The agency reports no consumer file exists, so no freeze is necessary for that agency's file right now. That is not a confirmed security freeze.",
    };
  }
  if (input.freezeStillNecessary !== undefined) {
    return {
      freezeStillNecessary: input.freezeStillNecessary,
      reason: input.freezeStillNecessary
        ? "The consumer determined a freeze request is still necessary for this agency."
        : "The consumer determined a freeze request is not necessary for this agency.",
    };
  }
  return { freezeStillNecessary: null, reason: null };
}

/**
 * Record a returned disclosure on its request (F-S4-08): the
 * no-file outcome is persisted onto the request (`fileExists`), and
 * the still-necessary determination is recorded with its reason.
 * Returns the updated request.
 */
export function recordDisclosureReceipt(
  request: DisclosureRequest,
  input: { noFileExists: boolean; freezeStillNecessary?: boolean; receivedAt?: string },
): DisclosureRequest {
  const determination = determineFreezeStillNecessary(input);
  return {
    ...request,
    status: "received",
    receivedAt: input.receivedAt ?? new Date().toISOString(),
    fileExists: input.noFileExists ? false : request.fileExists,
    freezeStillNecessary: determination.freezeStillNecessary,
    freezeStillNecessaryReason: determination.reason,
  };
}
