/**
 * Postal mailing package — Master Prompt Part IV Module 7 (Tier 5,
 * F-S4-11).
 *
 * The postal path assembles a complete mailing package from the
 * stored request + profile BEFORE the postal submission is recorded:
 * the customized letter, the required identity documents, the
 * supporting documentation, the document checklist, the
 * agency-specific cover sheet, mailing instructions, and certified
 * mail / trackable delivery instructions.
 *
 * The package is an assembly of what the consumer mails. It is not
 * a claim that anything was mailed — the submission record still
 * needs the consumer's mailing evidence (tracking number or receipt),
 * and a mailing receipt proves mailing, never implementation.
 */

import { findAgency } from "./agencies";
import type { FreezeConsumerProfile, FreezeRequest, PostalPackage, SpecialtyAgency } from "./types";

/** The Module 6 supporting-document inventory for a profile. */
export function identityDocumentsForProfile(profile: FreezeConsumerProfile): string[] {
  return [
    "Government-issued photo identification",
    "Proof of current address",
    ...(profile.ftcIdentityTheftReport ? ["FTC Identity Theft Report"] : []),
    ...(profile.policeReport ? ["Police report"] : []),
  ];
}

export function supportingDocumentationForProfile(profile: FreezeConsumerProfile): string[] {
  const docs: string[] = [];
  if (profile.previousNames.length > 0) docs.push("Documentation of previous name(s)");
  if (profile.previousAddresses.length > 0) docs.push("Documentation of previous address(es)");
  if (profile.identityTheftOccurred) docs.push("Identity theft documentation on file");
  return docs;
}

/** The agency-specific cover sheet: agency, request, consumer, and
 *  the enclosed-document count — no invented address or procedure. */
export function buildCoverSheet(input: {
  agency: SpecialtyAgency;
  request: FreezeRequest;
  profile: FreezeConsumerProfile;
  enclosedCount: number;
}): string {
  const name = `${input.profile.legalFirstName}${input.profile.middleName ? ` ${input.profile.middleName}` : ""} ${input.profile.legalLastName}`;
  return [
    `SECURITY FREEZE REQUEST — COVER SHEET`,
    ``,
    `Agency: ${input.agency.legalName}`,
    `Request: ${input.request.template} — ${input.request.id}`,
    `Consumer: ${name}`,
    `Date: ${new Date().toISOString().slice(0, 10)}`,
    `Enclosed documents: ${input.enclosedCount}`,
    ``,
    `This package contains a security freeze request and the identity
documents listed on the enclosed checklist. Please send written
acknowledgment, written confirmation that the freeze has been
implemented, the effective date, and the PIN or authentication
instructions that apply.`,
    ``,
    input.agency.freezeMailingAddress.verified
      ? `Mailing address (verified): ${input.agency.freezeMailingAddress.value}`
      : `Mailing address: UNVERIFIED — verify the agency's freeze mailing address from an official source before mailing, or use the consumer-provided destination on the request (${input.request.destination}).`,
  ].join("\n");
}

export function buildMailingInstructions(request: FreezeRequest, agency: SpecialtyAgency): string {
  const destination = agency.freezeMailingAddress.verified
    ? agency.freezeMailingAddress.value
    : request.destination;
  return [
    `Mail the package to: ${destination}`,
    `Use USPS Certified Mail with Return Receipt Requested (see the certified-mail instructions).`,
    `Keep the certified mail receipt and the return receipt card; record the tracking number here so the submission is recorded from your mailing evidence.`,
    `A mailing receipt proves the letter was mailed, not that a freeze was implemented.`,
  ].join("\n");
}

export const CERTIFIED_MAIL_INSTRUCTIONS = [
  `USPS Certified Mail with Return Receipt Requested:`,
  `1. Take the package to a USPS retail location (or use Click-N-Ship) and request Certified Mail with Return Receipt Requested.`,
  `2. Keep the Certified Mail receipt with its tracking number — that number is the mailing evidence recorded for this submission.`,
  `3. The green Return Receipt card comes back signed when the agency receives the package; keep it with the receipt.`,
  `4. Track delivery at usps.com with the tracking number. Delivery confirmation is receipt evidence only; the freeze is confirmed only from the agency's own confirmation with an effective date and source.`,
].join("\n");

/**
 * Assemble the postal package from the stored request + profile.
 * Returns null (with a reason) when the request or profile is
 * missing — the package cannot be assembled from a request alone.
 */
export function buildPostalPackage(input: {
  request: FreezeRequest;
  profile: FreezeConsumerProfile | undefined;
}): { ok: true; package: PostalPackage } | { ok: false; reason: string } {
  const agency = findAgency(input.request.agencyId);
  if (!agency) {
    return { ok: false, reason: `No agency record exists for "${input.request.agencyId}".` };
  }
  if (!input.profile) {
    return {
      ok: false,
      reason: "The postal package needs the stored freeze profile (consumer identity and enclosed documents). Save the freeze profile first.",
    };
  }
  const identityDocuments = identityDocumentsForProfile(input.profile);
  const supportingDocumentation = supportingDocumentationForProfile(input.profile);
  const documentChecklist = [...identityDocuments, ...supportingDocumentation];
  const coverSheet = buildCoverSheet({ agency, request: input.request, profile: input.profile, enclosedCount: documentChecklist.length });
  return {
    ok: true,
    package: {
      letterText: input.request.letterText,
      identityDocuments,
      supportingDocumentation,
      documentChecklist,
      coverSheet,
      mailingInstructions: buildMailingInstructions(input.request, agency),
      certifiedMailInstructions: CERTIFIED_MAIL_INSTRUCTIONS,
      generatedAt: new Date().toISOString(),
    },
  };
}
