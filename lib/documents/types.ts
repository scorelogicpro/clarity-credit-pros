/**
 * Documents types — Master Prompt Part III §7, §9, §11, §12, §13, §14;
 * VI.4 confirmation cards, VI.6 Sign & Send.
 *
 * Session 3 builds confirmation → drafting → quality gate → signature →
 * mailing → tracking → response handling. It produces §14 deliverable G
 * (Finished Dispute Documents) and I (Escalation Strategy). It does NOT
 * build the freeze engine (Session 4), the Command Center (Session 5),
 * or the staff console (Session 6).
 *
 * Truth-state (I.4, §7): every fact is CONFIRMED / UNCONFIRMED /
 * CONTRADICTED. An unconfirmed fact never becomes an allegation. Sworn
 * documents contain only confirmed facts. Face-of-report defects are
 * disputable on the record alone; knowledge-dependent defects wait for
 * the consumer's answer.
 */

import type { Bureau, Finding } from "@/lib/audit/types";

/** §4 consumer data, as supplied at intake (I.10 single intake). */
export interface ConsumerProfile {
  legalName: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  phone: string;
  email: string;
  /** ISO date. */
  dateOfBirth: string;
  /** Last four only. A full SSN is never accepted (I.7). */
  ssnLastFour: string;
  /** Per-bureau report / confirmation number, where available. */
  reportNumbers?: Partial<Record<Bureau, string>>;
}

/** One question inside a card's §7 question set (S3-03). The card's
 *  top-level `question` / `answer` / `disputesIf` are the primary
 *  (defect-relevant) question; `questions` is the full per-item set
 *  §7 requires. Each entry carries its own answer; a supplementary
 *  answer that contradicts the defect holds the item
 *  (`blocksDisputeIf`), and "not sure" on any question holds it. */
export interface ConfirmationQuestion {
  id: string;
  question: string;
  /** The answer that confirms the defect for this question. */
  disputesIf: "yes" | "no";
  /** Answering this value to THIS question holds the item out of
   *  every document (the answer shows the reported value is right
   *  after all). Null when the question never blocks on its own. */
  blocksDisputeIf: "yes" | "no" | null;
  answer: "yes" | "no" | "not_sure" | null;
  answeredAt: string | null;
  /** What would help the consumer check, shown on "Not sure". */
  evidencePrompt: string;
}

/** One confirmation card (VI.4): one item, one question at a time. */
export type ConfirmationAnswer = "yes" | "no" | "not_sure" | "ready" | null;

export type ConfirmationCardKind =
  | "account"
  | "inquiry"
  | "public_record"
  | "personal_info"
  /** §7 identity-theft questions from Identity Protection Mode
   *  (F-S4-14): answered and recorded like other §7 answers, never
   *  disputable on their own. */
  | "identity_theft"
  /** §7 confirmation card for a specialty-agency disclosure lead
   *  (F-S4-09): the lead is confirmed or contradicted by the
   *  consumer like any other lead. Not bureau-reported (bureau null). */
  | "disclosure_lead";

export interface IdentityTheftAnswers {
  /** FTC Identity Theft Report obtained (IdentityTheft.gov). */
  ftcReport: boolean;
  /** Police report filed. */
  policeReport: boolean;
  /** Proof of identity available. */
  proofOfIdentity: boolean;
  /** Consumer's statement that the item does not relate to any
   *  transaction by the consumer. */
  statementNotMine: boolean;
}

/** The four § 1681c-2 elements are in hand only when every one of
 *  these is true. Until then no block request is drafted (test 16). */
export function identityTheftElementsComplete(a: IdentityTheftAnswers): boolean {
  return a.ftcReport && a.policeReport && a.proofOfIdentity && a.statementNotMine;
}

export interface ConfirmationCard {
  id: string;
  findingId: string;
  itemPermanentId: string;
  accountPermanentId: string | null;
  /** The bureau that reported the item. Null for identity-theft
   *  question cards (F-S4-14): the questions are not bureau-reported,
   *  so no bureau is invented for them. */
  bureau: Bureau | null;
  kind: ConfirmationCardKind;
  /** The audit's specific defect, beside the question (§7). */
  defect: string;
  question: string;
  /** The answer that confirms the defect (e.g. "no" to "Is this
   *  account yours?"). "ready" means a face-of-report item that needs
   *  no answer. */
  disputesIf: "yes" | "no" | "ready";
  /** Face-of-report items are pre-marked ready (VI.4). */
  faceOfReport: boolean;
  answer: ConfirmationAnswer;
  answeredAt: string | null;
  /** What would help the consumer check, shown on "Not sure". */
  evidencePrompt: string;
  /** Opened when the consumer answers "no" to "Is this account
   *  yours?" — nothing is labelled fraud on the tap alone (VI.4). */
  identityTheftBranch: boolean;
  identityTheft: IdentityTheftAnswers | null;
  /** For personal-information cards: the reported values to pick from. */
  pickOptions: string[] | null;
  pickedValue: string | null;
  /** The full §7 per-item question set (S3-03): for account and
   *  public-record cards, all eight §7 questions with the
   *  defect-relevant (primary) question first; the primary question
   *  is questions[0] and mirrors `question` / `disputesIf` above.
   *  Inquiry, collector-gate, and personal-information cards carry
   *  only their primary question here (their §7 set is the single
   *  question the spec names for them). */
  questions: ConfirmationQuestion[];
}

export interface ConfirmationSet {
  id: string;
  auditRunId: string;
  consumerId: string;
  cards: ConfirmationCard[];
  createdAt: string;
  updatedAt: string;
}

/** §11.3 document letters. */
export type DocumentLetter = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I" | "J" | "K";

export const DOCUMENT_TITLES: Record<DocumentLetter, string> = {
  A: "Formal Dispute of Inaccurate Personal Information — Request for Deletion",
  B: "Formal Dispute of Hard Inquiries — Request for Investigation of Permissible Purpose",
  C: "Affidavit of Facts",
  D: "Formal Dispute of Inaccurate Credit Reporting",
  E: "Formal Dispute of Inaccurate Credit Reporting — FCRA / TILA",
  F: "CFPB Complaint",
  G: "Direct Furnisher Dispute",
  H: "Debt Validation / Collector Dispute",
  I: "Identity Theft Block Request",
  J: "Verification-Procedure Request / Follow-Up Dispute",
  K: "State Attorney General / Other Regulator Complaint",
};

export type RecipientType = "CRA" | "Furnisher" | "Collector" | "CFPB" | "Attorney General";

export type DocumentReadiness =
  | "MAIL-READY"
  | "DRAFT — NOT MAIL-READY: identity enclosures outstanding"
  | "GATE-BLOCKED";

export interface QualityGateResult {
  passed: boolean;
  failures: string[];
}

/** One generated dispute document (§11, §14 deliverable G). */
/** Mailing receipt artifact (VII.3, S6-19): the evidence the
 *  package left — the provider response for a LetterStream mailing
 *  (job id + tracking number) or the consumer's manual-mailing
 *  confirmation (the certified-mail receipt they recorded the
 *  tracking number and mail date from). Null until mailed. No typed
 *  Postgres column: lives in the whole-record snapshot like s3Key.
 *  A re-draft clears it with the old version's tracking state. */
export interface MailingReceipt {
  kind: "provider" | "manual";
  /** USPS tracking number. Null for first-class mailings — first
   *  class has no tracking number. */
  trackingNumber: string | null;
  mailDate: string;
  /** LetterStream job id, provider mailings only. */
  providerJobId: string | null;
  recordedAt: string;
  /** What the receipt is, in plain words. */
  detail: string;
}

export interface DisputeDocument {
  id: string;
  auditRunId: string;
  confirmationSetId: string;
  consumerId: string;
  bureau: Bureau | null;
  letter: DocumentLetter;
  title: string;
  recipientType: RecipientType;
  recipientName: string;
  recipientAddress: string;
  consumer: ConsumerProfile;
  findingIds: string[];
  itemIds: string[];
  /** Verified authority ids cited in the body, from the library only. */
  authorityIds: string[];
  body: string;
  version: number;
  /** Demo sample (P0-2): true when the letter was drafted in the
   *  synthetic FX-01 demo flow. Demo letters are stamped "SAMPLE —
   *  NOT FOR MAILING" in their rendered text and can never be
   *  signed or sent. Optional: records drafted before the flag
   *  existed are still recognised by their demo consumer id (see
   *  isDemoDocument in lib/documents/mode.ts). */
  isDemo?: boolean;
  /** S3 object key for the archived letter body, set ONLY after an
   *  S3 200 (see archiveLetterToS3 in lib/integrations/file-store.ts).
   *  Null until the letter is signed and archived. No typed Postgres
   *  column: the value lives in the whole-record snapshot. */
  s3Key: string | null;
  /** When the letter body was archived to S3, or null. */
  s3StoredAt: string | null;
  qualityGate: QualityGateResult;
  readiness: DocumentReadiness;
  hasIdentityEnclosures: boolean;
  missingEnclosures: string[];
  /** § 1022.43 check id, for furnisher letters (Doc G) only. */
  furnisherCheckId: string | null;
  /** S3 object keys of the consumer's actual uploaded identity
   *  images (§11.1, S3-04): the photo ID and the proof of address
   *  as stored by the identity-image upload flow. Null when the
   *  image has not been supplied. The printable-HTML renderer
   *  embeds the bytes behind these keys; a letter is never rendered
   *  with a placeholder image. */
  identityImageKeys?: { photoId: string | null; proofOfAddress: string | null };
  /** Validation-notice date the Doc H letter was drafted from, for
   *  collector letters only (null: no notice was received, so the
   *  letter takes the no-notice form). Recorded so a re-draft
   *  regenerates the same § 1692g window judgment. No typed column:
   *  lives in the whole-record snapshot like s3Key. */
  collectorNoticeDate?: string | null;
  signature: SignatureEvent | null;
  openedAt: string | null;
  mailingAuthorization: MailingAuthorization | null;
  trackingNumber: string | null;
  mailDate: string | null;
  /** Mailing receipt artifact (S6-19) — null until mailed. */
  mailingReceipt?: MailingReceipt | null;
  /** LetterStream submission (2026-11-22): the tracking number is
   *  filled in after LetterStream prints and mails the letter. */
  letterStream?: {
    docId: string;
    job: string | null;
    submittedAt: string;
    lastCheckedAt: string | null;
    note: string | null;
    /** First class has no tracking number to fetch. */
    mailClass?: "certified" | "first-class";
  } | null;
  createdAt: string;
}

/** § 1022.43 direct-dispute applicability check (§8, test 8). */
export interface FurnisherCheck {
  id: string;
  findingId: string;
  furnisherName: string;
  /** The confirmed dispute address the Doc G letter is sent to —
   *  the address the furnisher designates for disputes, or a
   *  business address where none is designated. */
  furnisherAddress: string;
  coveredSubject: boolean;
  sentToDesignatedAddress: boolean;
  identifiesAccount: boolean;
  identifiesDisputedInformation: boolean;
  statesBasis: boolean;
  includesSupportingDocumentation: boolean;
  /** Exceptions: identifying information, inquiries, public-record
   *  information, fraud alerts, another furnisher's information,
   *  or a credit-repair-organization-prepared dispute. */
  exceptionApplies: string | null;
  applicable: boolean;
  reasons: string[];
  recordedAt: string;
}

/** VI.6 signature event — one document, one signature. */
export interface SignatureEvent {
  id: string;
  documentId: string;
  documentVersion: number;
  consumerId: string;
  /** Typed (or drawn) signature text, as the consumer entered it. */
  signatureText: string;
  method: "typed" | "drawn";
  /** The drawn signature image (data URL) when method is "drawn"
   *  (S3-20). Null for typed signatures. Stored with the event so
   *  the signature that was applied can be shown again; it is the
   *  consumer's own mark on their own document. */
  signatureImage?: string | null;
  /** "Everything in this letter is true to the best of my knowledge." */
  statementChecked: true;
  /** The consumer must have opened the document before signing is
   *  enabled (test 27). */
  openedAt: string;
  signedAt: string;
}

/** VI.6 mailing authorization — approval, date, time, destination,
 *  and the exact document list (test 9). */
export interface MailingAuthorization {
  id: string;
  documentId: string;
  approval: true;
  date: string;
  time: string;
  destination: string;
  documentList: string[];
  consumerId: string;
  createdAt: string;
}

/** Certified-mail package (VI.6, §11.4): one recipient's envelope. */
export interface MailPackage {
  id: string;
  documentId: string;
  recipientName: string;
  recipientAddress: string;
  via: "USPS Certified Mail, Return Receipt Requested" | "USPS First-Class Mail";
  electronicReturnReceipt: boolean;
  trackingNumber: string | null;
  mailDate: string | null;
  /** "provider" (LetterStream) or "manual" (consumer mails it). */
  mailedBy: "provider" | "manual" | null;
  status: PackageStatus;
}

/** VI.3 / VI.6 package status — one state at a time, with next date. */
export type PackageStatus =
  | "Not started"
  | "Ready to sign"
  | "Mailed"
  | "Delivered"
  | "Response in"
  | "Corrected/Deleted"
  | "Still pending";

/** §12 tracking-log row: one row per item per bureau. */
export type TrackingStatus =
  | "Not Started"
  | "Dispute Sent"
  | "Response Received"
  | "Corrected-Deleted"
  | "Still Pending";

export interface ProgressNote {
  date: string;
  note: string;
}

export interface TrackingRow {
  auditId: string;
  findingId: string;
  accountName: string;
  /** Null when the report prints no account number (chain fix round 2). */
  accountLastFour: string | null;
  bureau: Bureau;
  type: string;
  lastDateOfActivity: string | null;
  furnisherAddress: string | null;
  status: TrackingStatus;
  dateSent: string | null;
  deliveryMethod: string | null;
  trackingNumber: string | null;
  dateReceived: string | null;
  /** Computed from the recorded receipt date (§1681i(a)(1) / §1681j(a)(3)). */
  responseDeadline: string | null;
  responseDeadlineBasis: string | null;
  disputeRound: number;
  progressNotes: ProgressNote[];
}

export interface TrackingLog {
  id: string;
  auditRunId: string;
  consumerId: string;
  rows: TrackingRow[];
  createdAt: string;
  updatedAt: string;
}

/** §12 bureau / furnisher / collector response. */
export type ResponseType =
  | "verified"
  | "deleted"
  | "corrected"
  | "frivolous"
  | "no_response"
  | "other";

export interface BureauResponse {
  id: string;
  trackingRowId: string;
  findingIds: string[];
  receivedDate: string | null;
  type: ResponseType;
  summary: string;
  /** Updated report enclosed with the response. */
  updatedReportEnclosed: boolean;
  /** For a frivolous determination: was the required notice given? */
  frivolousNoticeGiven: boolean | null;
  /** Item previously deleted that has reappeared (FX-10). */
  reinsertionClaimed: boolean;
  reinsertionNoticeGiven: boolean | null;
}

/** §12 response audit — the eight checks, in order. */
export interface ResponseAudit {
  id: string;
  responseId: string;
  issuesAddressed: string[];
  issuesUnanswered: string[];
  evidenceCompared: string;
  newlyReported: string[];
  remainingInaccuracies: string[];
  dutiesSatisfied: {
    timeliness: boolean;
    writtenResults: boolean;
    updatedReport: boolean;
    evidenceConsidered: boolean;
    disputeNotation: boolean;
    reinsertionNotice: boolean;
  };
  frivolousDetermination: { claimed: boolean; noticeRequirementsMet: boolean | null };
  reinsertionDetected: boolean;
  attorneyReferralFlag: boolean;
  nextSteps: string[];
  /** Documents the audit proposes: J (verification/follow-up), F
   *  (CFPB complaint), K (AG complaint). */
  proposedDocuments: ("J" | "F" | "K")[];
}

/** §12 escalation ladder step. */
export type EscalationStep =
  | "cra_dispute"
  | "verification_procedure"
  | "follow_up_dispute"
  | "cfpb_complaint"
  | "attorney_general"
  | "attorney_referral";

export interface Escalation {
  id: string;
  findingId: string;
  step: EscalationStep;
  reason: string;
  createdAt: string;
}

/** VI.6 saved signature (S3-21): one consumer's saved signature,
 *  reused only when the consumer taps to apply it to a document —
 *  saving it never applies it. The tap is per document, on the
 *  Sign & Send screen; the engine never applies a saved signature
 *  on its own. */
export interface SavedSignature {
  consumerId: string;
  signatureText: string;
  method: "typed" | "drawn";
  /** The drawn signature image (data URL) when method is "drawn". */
  signatureImage: string | null;
  savedAt: string;
}

/** §14 deliverable I — Escalation Strategy (§12, S3-15). A
 *  consolidated strategy built from the escalation rows and the
 *  response audits for an audit run: one entry per finding, stating
 *  where it sits on the §12 ladder, what comes next, and the
 *  deadline the next step runs from. Produced at draft time (and
 *  re-built whenever a response is audited). */
export interface EscalationStrategyEntry {
  findingId: string;
  itemPermanentId: string;
  bureau: Bureau;
  accountName: string;
  currentStep: EscalationStep | "cra_dispute";
  nextStep: string;
  /** The document that executes the next step, when one exists
   *  ("J", "F", "K", or null when the next step is a dispute that
   *  has not been drafted yet). */
  nextDocument: "J" | "F" | "K" | null;
  /** The date the next step's clock runs from (delivery / receipt
   *  date), or null when no clock has started. */
  deadlineBasis: string | null;
  responseDeadline: string | null;
  attorneyReferral: boolean;
  reason: string;
}

export interface EscalationStrategy {
  auditRunId: string;
  consumerId: string;
  createdAt: string;
  entries: EscalationStrategyEntry[];
  summary: string;
}

/** A finding as stored by the Session 2 audit, re-exported for the
 *  documents engine so callers do not need a second import. */
export type { Finding };
