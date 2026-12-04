/**
 * Freeze domain types — Master Prompt Part IV (Engine 3), I.4, I.6, I.9, I.10.
 *
 * Status isolation (I.6): freeze statuses (Module 9, twenty values in
 * `lib/foundation/permissions.ts`) live in separate columns on separate
 * tables from the Part III §12 dispute statuses. Updating one never
 * modifies the other (test 15).
 *
 * Truth-state (I.4): every fact carries one source label and one
 * confirmation state. A freeze is never claimed as placed, lifted, or
 * thawed unless the action succeeded and evidence is stored.
 */

import type { FreezeStatus } from "@/lib/foundation/permissions";
import type { ConfirmationState, SourceLabel } from "@/lib/foundation/truth-state";

export type { FreezeStatus };

/** Module 9 workflow stages (display), mapped to the stored FreezeStatus. */
export const MODULE9_STAGES = [
  "NOT STARTED",
  "RESEARCHING AGENCY",
  "DISCLOSURE REQUESTED",
  "DISCLOSURE RECEIVED",
  "ELIGIBILITY VERIFIED",
  "REQUEST GENERATED",
  "AWAITING APPROVAL",
  "APPROVED",
  "READY FOR SUBMISSION",
  "SUBMITTED",
  "DELIVERY CONFIRMED",
  "AGENCY ACKNOWLEDGED",
  "IDENTITY VERIFICATION REQUIRED",
  "ADDITIONAL DOCUMENTS REQUIRED",
  "PROCESSING",
  "FREEZE CONFIRMED",
  "FREEZE DENIED",
  "FOLLOW-UP REQUIRED",
  "MANUAL ACTION REQUIRED",
  "UNAVAILABLE / NOT VERIFIED",
] as const;

export type Module9Stage = (typeof MODULE9_STAGES)[number];

/** Module 4 eligibility outcomes — exactly one per agency, with authority. */
export const ELIGIBILITY_OUTCOMES = [
  "STATUTORY FREEZE RIGHT VERIFIED",
  "ADDITIONAL LEGAL REVIEW REQUIRED",
  "VOLUNTARY RESTRICTION AVAILABLE",
  "IDENTITY VERIFICATION REQUIRED",
  "NOT A COVERED CONSUMER REPORTING AGENCY",
  "NO VERIFIED FREEZE PROCEDURE",
  "MANUAL REVIEW REQUIRED",
] as const;

export type EligibilityOutcome = (typeof ELIGIBILITY_OUTCOMES)[number];

export interface EligibilityAssessment {
  id: string;
  consumerId: string;
  agencyId: string;
  outcome: EligibilityOutcome;
  /** Verified authority rows only (mayCite). Never a free-text citation. */
  authorityIds: string[];
  explanation: string;
  /** AI-generated legal analysis is never presented as a definitive legal opinion (Module 4). */
  notLegalOpinion: true;
  assessedAt: string;
  sourceLabel: SourceLabel;
  confirmationState: ConfirmationState;
  /**
   * Module 4 state-law assessment (C7, wave 4), keyed on the
   * consumer's state of residence. Present when a state was
   * supplied; UNVERIFIED for every state until verified law is
   * recorded in lib/freeze/state-law.ts.
   */
  stateLaw?: {
    state: string;
    result: "VERIFIED" | "UNVERIFIED";
    statute: string | null;
    source: string | null;
    verifiedOn: string | null;
    note: string;
  };
}

/** A contact/procedure field whose value has not been independently verified. */
export type VerifiedField = { value: string; verified: true; source: string } | { value: "UNVERIFIED"; verified: false; source: null };

export type FreezeProcedureState = "statutory" | "verified" | "unverified" | "none";

export type LegalBasisKind = "federal-statutory" | "state-law" | "voluntary" | "unverified";

export interface AgencyLegalBasis {
  kind: LegalBasisKind;
  /** Verified authority row id, when the basis is verified. */
  authorityId?: string;
  /** State whose law was checked, when the basis is state law. */
  state?: string;
  note: string;
}

export interface SpecialtyAgency {
  id: string;
  /** The 15 secondary bureaus, plus the three nationwide bureaus. */
  kind: "specialty" | "bureau";
  legalName: string;
  dbaNames: string[];
  /** Only where Part IV states it (Module 2). Never inferred. */
  parentCompany: string | null;
  affiliatedDatabases: string[];
  officialWebsite: VerifiedField;
  consumerWebsite: VerifiedField;
  disclosurePortal: VerifiedField;
  freezePortal: VerifiedField;
  freezeMailingAddress: VerifiedField;
  verifiedEmail: VerifiedField;
  verifiedFax: VerifiedField;
  verifiedTelephone: VerifiedField;
  onlineSubmission: VerifiedField;
  mailSubmission: VerifiedField;
  faxSubmission: VerifiedField;
  identityVerificationRequirements: string[];
  supportingDocumentRequirements: string[];
  /** Expected processing timeframe, if published (Module 1). Null when not published. */
  expectedProcessingTimeframe: string | null;
  freezeRemovalProcedure: VerifiedField;
  temporaryLiftProcedure: VerifiedField;
  freezeProcedure: FreezeProcedureState;
  legalBasis: AgencyLegalBasis;
  lastVerificationDate: string | null;
  sourceCitations: string[];
  verificationConfidence: "verified" | "unverified";
  /** Each database has its own coverage status, even under one parent (test 12). */
  coverageStatus: "not-covered" | "covered" | "unknown";
  /** The button in the Freeze Center (2026-11-22): the agency's own
   *  freeze portal, or the official page that lists its current
   *  freeze options. Absent when no official page is on file. */
  freezeLink?: { url: string; label: string; kind: "portal" | "options" };
  /** One plain-words line shown with the agency (how to freeze it). */
  consumerNote?: string;
  /** False when the agency does not take freeze requests (or that it
   *  does could not be confirmed): no freeze letter is offered. */
  acceptsFreezeLetters?: boolean;
  /** The agency whose freeze covers this one (SageStream → LexisNexis). */
  freezeThrough?: string;
}

export interface AgencyRelationship {
  id: string;
  fromAgencyId: string;
  toAgencyId: string;
  relationship: "parent-company" | "affiliated-database" | "shared-process";
  /** One request covers multiple databases only when an authoritative combined process is confirmed. */
  combinedProcessVerified: boolean;
  coversMultiple: boolean;
  note: string;
}

export interface FreezeConsumerProfile {
  consumerId: string;
  legalFirstName: string;
  legalLastName: string;
  middleName?: string;
  previousNames: string[];
  currentAddress: string;
  previousAddresses: string[];
  dateOfBirth: string;
  email: string;
  telephone: string;
  stateOfResidence: string;
  /** Last four of the SSN only, or null until the consumer enters it.
   *  Exactly four digits — a longer value (a full SSN) is refused at
   *  intake and never stored (I.7, Module 3). Printed on freeze
   *  letters as the actual last four once present (F-S4-04); never
   *  printed in full, because only the last four ever exists. */
  ssnLastFour: string | null;
  identityTheftOccurred: boolean;
  ftcIdentityTheftReport: boolean;
  policeReport: boolean;
  selectedAgencyIds: string[];
  /** Module 3 smart intake: fields already captured elsewhere are reused with permission, never re-typed. */
  reusedFields: string[];
  /** I.9 freeze-timing notice: goal involves a pending/imminent application. */
  pendingApplication: boolean;
  timingNoticeAcknowledged: boolean;
  goalCategory: string | null;
  /** Module 3 authorizations (F-S4-04): separate consent records in
   *  the Tier 1 consent ledger. Prepare (`security_freeze_correspondence`)
   *  never implies submit (`external_submission`). The id fields hold
   *  the consent record ids once recorded, or null when the consumer
   *  has not granted that authorization. */
  prepareAuthorized: boolean;
  submitAuthorized: boolean;
  prepareAuthorizationId: string | null;
  submitAuthorizationId: string | null;
}

export type FreezeRequestTemplate =
  | "A" // Initial Security Freeze Request
  | "B" // Identity Verification Response
  | "C" // Additional Documentation Submission
  | "D" // Failure to Acknowledge Request
  | "E" // Delayed Processing Follow-Up
  | "F" // Improper Freeze Denial
  | "G" // Request for Written Confirmation
  | "H" // Request for Explanation of Freeze Coverage
  | "I" // Request for Temporary Lift Instructions
  | "J" // Request for Permanent Freeze Removal
  | "K" // Regulatory Complaint Preparation
  | "L"; // Final Escalation Correspondence

export interface FreezeRequest {
  id: string;
  consumerId: string;
  agencyId: string;
  template: FreezeRequestTemplate;
  status: FreezeStatus;
  module9Stage: Module9Stage;
  letterText: string;
  /** Verified authority rows cited. Never a free-text citation. */
  authorityIds: string[];
  eligibilityAssessmentId: string;
  /** Destination: verified agency address/portal, or a consumer-provided destination labelled as such. Never invented. */
  destination: string;
  destinationSource: "verified" | "consumer-provided" | "unverified";
  createdAt: string;
  updatedAt: string;
  /** A PIN is consumer-held. Only presence is recorded — never the PIN value (I.7). */
  pinHeldByConsumer: boolean;
  /**
   * Documents the consumer confirmed they will enclose with this
   * letter (C1, wave 4). The letter claims only these — when the
   * list is empty it claims no enclosures. Undefined on requests
   * generated before this field existed.
   */
  confirmedEnclosures?: string[];
}

/** The consumer's own report of what an agency said back about a
 *  letter they mailed (audit §4 caveat, wave 4 item 14). Stored,
 *  not just UI state — and the consumer's report only: it is never
 *  presented as agency-verified fact. One report per
 *  (consumer, agency); a newer report replaces the earlier one. */
export type AgencyResponseState =
  | "needs-more-identification"
  | "additional-documentation-required"
  | "denied"
  | "confirmation-number-issued";

export interface AgencyResponseReport {
  id: string;
  consumerId: string;
  agencyId: string;
  /** The drafted request the reply concerns, when one exists. */
  requestId: string | null;
  state: AgencyResponseState;
  /** The consumer's own words about what the agency said, when given. */
  detail: string | null;
  reportedAt: string;
  sourceLabel: "CONSUMER-PROVIDED_INFORMATION";
}

export interface FreezeSubmission {
  id: string;
  requestId: string;
  consumerId: string;
  channel: "online-portal" | "secure-upload" | "email" | "fax" | "postal" | "consumer-action";
  destination: string;
  /** Exact documents transmitted (I.10). */
  documentIds: string[];
  /** Matching authorization row id (external_submission scope). */
  authorizationId: string;
  submittedAt: string;
  /** Receipt / confirmation captured at submission. Not proof of a freeze. */
  receipt: string | null;
  /** Guided consumer-action steps, when the consumer submits it themselves. */
  guidedSteps: string[];
  /** Postal mailing package (Module 7, F-S4-11), assembled from the
   *  stored request + profile before the postal submission is
   *  recorded. Null on non-postal submissions. */
  postalPackage?: PostalPackage | null;
  sourceLabel: SourceLabel;
  confirmationState: ConfirmationState;
}

/** The Module 7 postal mailing package (F-S4-11): the customized
 *  letter, the identity documents and supporting documentation to
 *  enclose, the document checklist, the agency-specific cover sheet,
 *  mailing instructions, and certified-mail / trackable-delivery
 *  instructions. Generated from the stored request + profile; the
 *  package is an assembly of what the consumer mails, not a claim
 *  that anything was mailed. */
export interface PostalPackage {
  /** The customized letter text (the stored request's letter). */
  letterText: string;
  /** Required identity documents to enclose (Module 6 inventory). */
  identityDocuments: string[];
  /** Supporting documentation to enclose. */
  supportingDocumentation: string[];
  /** The document checklist: every enclosed item, checked off as the
   *  consumer assembles the package. */
  documentChecklist: string[];
  /** Agency-specific cover sheet. */
  coverSheet: string;
  /** Mailing instructions (address, method). */
  mailingInstructions: string;
  /** Certified-mail / trackable-delivery instructions (USPS Certified
   *  Mail with Return Receipt Requested). */
  certifiedMailInstructions: string;
  generatedAt: string;
}

export type FreezeEvidenceKind =
  | "official_written_confirmation"
  | "official_portal_confirmation"
  | "authenticated_agency_communication"
  | "agency_documentation"
  | "mailing_receipt"
  | "unverified_email"
  | "inference";

export interface FreezeEvidence {
  kind: FreezeEvidenceKind;
  /** Effective date of the freeze — required for FREEZE CONFIRMED (test 11). */
  effectiveDate: string | null;
  confirmationNumber: string | null;
  agencyReferenceNumber: string | null;
  /** Where the evidence came from. */
  source: string | null;
  verificationDate: string | null;
  /** Stored document id in the shared document store, when one exists. */
  documentId: string | null;
}

export interface FreezeConfirmation {
  id: string;
  requestId: string;
  consumerId: string;
  agencyId: string;
  evidence: FreezeEvidence;
  confirmedAt: string;
}

export type FraudAlertType = "initial" | "extended";

export interface FraudAlert {
  id: string;
  consumerId: string;
  /** Fraud alerts under § 1681c-1 bind nationwide CRAs only. */
  bureauId: string;
  type: FraudAlertType;
  placedAt: string;
  /** Computed in code: initial 1 year, extended 7 years. */
  expiresAt: string;
  /** Confirmation number from the bureau. Evidence is required — never claimed without it. */
  confirmationNumber: string;
  source: string;
  /** Extended alerts require an identity theft report. */
  identityTheftReportOnFile: boolean;
  status: "active" | "expired" | "removed";
}

/** Agency confirmation evidence for a lift/removal (Module 12).
 *  Mirrors the confirming kinds in FreezeEvidenceKind, plus the
 *  consumer's recorded confirmation from the agency's own channel
 *  (e.g. the confirmation number an agency representative gave on
 *  the phone, recorded by the consumer). A mailing receipt, an
 *  unverified email, or an inference is never evidence here. */
export type LiftEvidenceKind =
  | "official_written_confirmation"
  | "official_portal_confirmation"
  | "authenticated_agency_communication"
  | "agency_documentation"
  | "consumer_recorded_confirmation";

export interface LiftEvidence {
  confirmationNumber: string;
  /** The agency channel the confirmation came from. */
  source: string;
  kind: LiftEvidenceKind;
}

export interface FreezeLift {
  id: string;
  requestId: string;
  consumerId: string;
  agencyId: string;
  kind: "temporary" | "permanent";
  /** Temporary lifts carry dates; permanent removal has none. */
  liftStart: string | null;
  liftEnd: string | null;
  /** The consumer acknowledged the consequences in plain terms before proceeding (Module 12). */
  consequencesAcknowledged: boolean;
  /** Specific consumer approval (approval, date, time). */
  approvedAt: string;
  /** Confirmation evidence from the agency, or consumer-recorded confirmation. */
  confirmationNumber: string | null;
  /** Where the confirmation came from (the agency channel). */
  confirmationSource: string | null;
  /** What kind of evidence confirmed the lift/removal. */
  evidenceKind: LiftEvidenceKind | null;
  /** The agency's official authentication / PIN procedure was used,
   *  where the agency supports one. Only use is recorded — never a
   *  PIN value (I.7). */
  pinProcedureUsed: boolean;
  status: "requested" | "active" | "expired" | "removed";
}

export interface FreezeFollowup {
  id: string;
  requestId: string;
  consumerId: string;
  /** Module 8 internal workflow reminders — NOT statutory deadlines. */
  day: 0 | 1 | 5 | 10 | 15 | 30;
  dueAt: string;
  action: string;
  internalReminderOnly: true;
  done: boolean;
  doneAt: string | null;
  outcome: string | null;
}

export interface DisclosureRequest {
  id: string;
  consumerId: string;
  agencyId: string;
  requestedAt: string;
  deliveryMethod: string;
  confirmationNumber: string | null;
  receivedAt: string | null;
  fileExists: boolean | null;
  /** Module 5 (F-S4-08): whether a freeze request is still necessary
   *  for this agency, recorded when the returned disclosure is
   *  analyzed. Null until the determination is recorded. */
  freezeStillNecessary: boolean | null;
  /** Why the still-necessary determination was recorded (e.g. "no
   *  file exists", or the consumer's own determination). */
  freezeStillNecessaryReason: string | null;
  status: "requested" | "received" | "declined";
}

/** A Module 5 disclosure finding handed to Engine 2 as a lead (I.9). */
export interface DisclosureLead {
  id: string;
  consumerId: string;
  agencyId: string;
  kind: "unknown-account" | "unrecognized-address" | "incorrect-personal-information" | "fraudulent-inquiry" | "identity-verification-discrepancy" | "unrecognized-banking-relationship" | "suspicious-rental-information" | "potential-identity-theft-indicator";
  detail: string;
  sourceLabel: SourceLabel;
  confirmationState: ConfirmationState;
  /** Leads pass through §6.9 classification and §7 confirmation like any other lead. */
  needsClassification: true;
}

/** The four § 1681c-2 elements (Module 10). No block request until all four are in hand. */
export interface IdentityTheftElements {
  proofOfIdentity: boolean;
  identityTheftReport: boolean;
  identificationOfInformation: boolean;
  consumerStatement: boolean;
}

/** Evidence recorded for each § 1681c-2 element — a reference or
 *  note naming the document that puts the element in hand (e.g. the
 *  FTC Identity Theft Report number, the proof-of-identity document).
 *  Null until recorded. An element counts as in hand only when its
 *  checkbox is set AND its evidence is recorded; a checkbox alone
 *  never flips eligibility. */
export type IdentityTheftElementEvidence = Record<keyof IdentityTheftElements, string | null>;

export interface IdentityProtectionMode {
  id: string;
  consumerId: string;
  openedAt: string;
  status: "open" | "closed";
  openedFromFlag: "identity_theft";
  ftcIdentityTheftReport: boolean;
  policeReport: boolean;
  fraudulentAccountDocumentation: boolean;
  unauthorizedInquiryDocumentation: boolean;
  identityVerificationCorrespondence: boolean;
  elements: IdentityTheftElements;
  /** Evidence recorded per § 1681c-2 element (see
   *  IdentityTheftElementEvidence). Optional: a mode rebuilt from
   *  typed rows before a snapshot exists carries none, and is
   *  treated as having no evidence recorded — an element with no
   *  recorded evidence is never in hand. */
  elementEvidence?: IdentityTheftElementEvidence;
  /** The §7 identity-theft questions added to the confirmation checklist. */
  confirmationQuestions: string[];
  actionPlan: { step: string; documentationRequired: string }[];
  /** No block request is drafted until every § 1681c-2 element is in hand (test 16). */
  blockRequestEligible: boolean;
}

export interface FreezeComplaint {
  id: string;
  consumerId: string;
  agencyId: string;
  requestId: string | null;
  destination: "CFPB" | "FTC" | "state-AG" | "state-regulator";
  draftText: string;
  authorityIds: string[];
  /** The consumer must approve complaints before submission (Module 11). */
  consumerApproved: boolean;
  approvedAt: string | null;
  status: "draft" | "approved" | "submitted";
  /** A complaint is never generated merely because an internal reminder expired. */
  trigger: string;
}

export interface FreezeCompletionReport {
  id: string;
  consumerId: string;
  generatedAt: string;
  totalAgencies: number;
  eligibleAgencies: number;
  confirmedCount: number;
  submittedCount: number;
  awaitingResponseCount: number;
  manualActionCount: number;
  /** Computed only from confirmed eligible freezes (test 14). Null when no agency is eligible. */
  completionRate: number | null;
  allEligibleConfirmed: boolean;
  perAgency: {
    agencyId: string;
    agencyName: string;
    eligibilityOutcome: EligibilityOutcome;
    status: FreezeStatus;
    confirmationNumber: string | null;
    nextAction: string;
  }[];
  text: string;
}

/** Module 16 deliverable 2 — Agency Relationship and Coverage
 *  Report (F-S4-24). The stored form of `relationshipMapSummary()`:
 *  every database with its own coverage status, and every
 *  relationship with whether an authoritative combined process is
 *  confirmed. */
export interface RelationshipCoverageReport {
  id: string;
  consumerId: string;
  generatedAt: string;
  agencies: {
    agencyId: string;
    agencyName: string;
    kind: "specialty" | "bureau";
    parentCompany: string | null;
    coverageStatus: "not-covered" | "covered" | "unknown";
  }[];
  relationships: {
    id: string;
    fromAgencyId: string;
    fromAgencyName: string;
    toAgencyId: string;
    toAgencyName: string;
    relationship: AgencyRelationship["relationship"];
    combinedProcessVerified: boolean;
    coversMultiple: boolean;
    note: string;
  }[];
}

/** One item on the Module 6 identity-verification document
 *  checklist (Module 16 deliverable 8, F-S4-24). */
export interface IdentityChecklistItem {
  id: string;
  document: string;
  /** Which agency (or "all agencies") requires it. */
  requiredFor: string;
  /** Ready now — prefilled from the onboarding `documents_ready`
   *  handoff (I.9) where it applies, never guessed. */
  ready: boolean;
  /** Where the ready state came from ("onboarding documents_ready",
   *  or null when not ready). */
  readySource: string | null;
}

/** Module 16 deliverable 8 — Identity Verification Document
 *  Checklist (F-S4-24). Generated from the freeze profile (and the
 *  onboarding `documents_ready` handoff) when the profile is saved;
 *  the letters list enclosed documents inline, but this is the
 *  stored checklist object. */
export interface IdentityDocumentChecklist {
  id: string;
  consumerId: string;
  generatedAt: string;
  items: IdentityChecklistItem[];
}

/** Module 16 deliverable 12 — Follow-Up Correspondence (F-S4-24).
 *  A follow-up is a reminder record (`FreezeFollowup`) until the
 *  follow-up engine generates the correspondence for it: template D
 *  (failure to acknowledge), E (delayed processing), or C
 *  (additional documentation) as the follow-up's state calls for.
 *  The stored letter is the correspondence; the reminder alone is
 *  not. */
export interface FollowupCorrespondence {
  id: string;
  followupId: string;
  requestId: string;
  consumerId: string;
  agencyId: string;
  template: "C" | "D" | "E";
  /** The generated follow-up letter text. */
  letterText: string;
  /** The freeze request id of the generated letter. */
  freezeRequestId: string;
  generatedAt: string;
}

/** I.9 Engine 2 → Engine 3 — Track B / disclosure offer (F-S4-25).
 *  Offered at confirmation time when a confirmation card is answered
 *  "not mine", an inquiry "unrecognized", or a mixed-file indicator
 *  is confirmed. Offer only; the consumer chooses. The choice is
 *  recorded; an accepted offer does not itself request a disclosure
 *  — disclosure retrieval (Module 5) is a separate, authorized step. */
export interface TrackBOffer {
  id: string;
  consumerId: string;
  cardId: string;
  findingId: string;
  trigger: "not-mine-account" | "unrecognized-inquiry" | "mixed-file-indicator";
  offeredAt: string;
  choice: "pending" | "accepted" | "declined";
  choiceAt: string | null;
}

/** Module 12 — agency correspondence uploaded by the consumer
 *  (F-S4-17). The file bytes live in the file store (S3 when
 *  configured, session-only otherwise, per the documents upload
 *  pattern); this record is the metadata. `s3Key` is null when no
 *  file store is configured and only the description was recorded. */
export interface FreezeCorrespondence {
  id: string;
  consumerId: string;
  agencyId: string;
  fileName: string | null;
  s3Key: string | null;
  description: string;
  receivedAt: string;
}
