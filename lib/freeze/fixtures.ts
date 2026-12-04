/**
 * Freeze fixtures — Master Prompt Part VIII.
 *
 * SYNTHETIC ONLY. Invented consumers, agencies, creditors, dates,
 * and balances. Real redacted fixtures FX-01–FX-16 are still
 * Awaiting Integration from the operator; these synthetic fixtures
 * stand in for the freeze-relevant ones (FX-12, FX-13, FX-14) until
 * then. Fixtures never appear in a consumer account or a production
 * count.
 */

import type { FreezeConsumerProfile, FreezeEvidence } from "./types";

export const FIXTURE_LABELS: Record<string, string> = {
  "FX-12": "Specialty-agency disclosure with an unrecognized account and address (synthetic)",
  "FX-13": "Freeze evidence set: official written confirmation · mailing receipt only · unverified email (synthetic)",
  "FX-14": "Agency record with no confirmable freeze procedure (synthetic)",
  "FX-FREEZE-PROFILE": "Synthetic consumer freeze profile: identity theft, FTC report on file, goal home purchase (synthetic)",
};

/** Synthetic consumer profile for freeze tests. */
export const FX_FREEZE_PROFILE: FreezeConsumerProfile = {
  consumerId: "synthetic-consumer-1",
  legalFirstName: "Alex",
  legalLastName: "Morgan",
  middleName: "J",
  previousNames: ["Alex J. Rivera"],
  currentAddress: "100 Example Way, Springfield, IL 62701",
  previousAddresses: ["200 Old Road, Springfield, IL 62701"],
  dateOfBirth: "1985-04-12",
  email: "alex.morgan@example.test",
  telephone: "555-010-1234",
  stateOfResidence: "IL",
  /** Synthetic last four only — never a full SSN. */
  ssnLastFour: "1234",
  identityTheftOccurred: true,
  ftcIdentityTheftReport: true,
  policeReport: false,
  selectedAgencyIds: ["experian", "equifax", "transunion", "chexsystems", "sagestream"],
  reusedFields: ["legalFirstName", "legalLastName", "currentAddress", "dateOfBirth", "email", "telephone"],
  pendingApplication: true,
  timingNoticeAcknowledged: false,
  goalCategory: "home",
  prepareAuthorized: true,
  submitAuthorized: true,
  prepareAuthorizationId: null,
  submitAuthorizationId: null,
};

/** FX-12 — disclosure findings: one unrecognized account, one unrecognized address. */
export const FX12_DISCLOSURE = {
  consumerId: "synthetic-consumer-1",
  agencyId: "chexsystems",
  unknownAccounts: ["Checking account ending 7788 at First Example Bank"],
  unrecognizedAddresses: ["77 Unknown Lane, Springfield, IL 62701"],
  incorrectPersonalInformation: [],
  fraudulentInquiries: [],
  identityVerificationDiscrepancies: [],
  unrecognizedBankingRelationships: [],
  suspiciousRentalInformation: [],
  potentialIdentityTheftIndicators: ["Unrecognized account and address on the same disclosure."],
  noFileExists: false,
};

/** FX-13 — the three evidence kinds, only the first of which confirms a freeze. */
export const FX13_EVIDENCE: Record<"official" | "receipt" | "email", FreezeEvidence> = {
  official: {
    kind: "official_written_confirmation",
    effectiveDate: "2026-11-10",
    confirmationNumber: "EX-FX13-001",
    agencyReferenceNumber: "REF-FX13-001",
    source: "Official written confirmation from Experian, received by mail",
    verificationDate: "2026-11-12",
    documentId: "doc-fx13-official",
  },
  receipt: {
    kind: "mailing_receipt",
    effectiveDate: null,
    confirmationNumber: null,
    agencyReferenceNumber: null,
    source: "Certified mail receipt, tracking 9407110200000000000001",
    verificationDate: "2026-11-05",
    documentId: null,
  },
  email: {
    kind: "unverified_email",
    effectiveDate: "2026-11-10",
    confirmationNumber: "EMAIL-123",
    agencyReferenceNumber: null,
    source: "Email from an address that has not been authenticated as the agency's",
    verificationDate: "2026-11-11",
    documentId: null,
  },
};

/** FX-14 — an agency with no confirmable freeze procedure. */
export const FX14_AGENCY = {
  id: "meridian-data-services",
  legalName: "Meridian Data Services (synthetic)",
  note: "No freeze procedure can be confirmed from any official source for this agency. Its record shows NO VERIFIED FREEZE PROCEDURE and every contact field is UNVERIFIED. Nothing is invented for it.",
};
