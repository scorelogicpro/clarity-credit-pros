/**
 * Audit core types — Master Prompt Part III §4–§6, I.4, I.6.
 *
 * Session 2 is the audit engine only. It produces findings, classification,
 * legal mapping, deliverables A–F, H, J, and account cards. It does NOT
 * generate dispute documents (§7 confirmation and §11 documents are
 * Session 3), and it never sends anything anywhere.
 *
 * Truth-state (I.4): every extracted fact is REPORT-SHOWN, confirmed
 * only as "reported", never as "true". Confirmation state starts
 * UNCONFIRMED; §7 confirmation (Session 3) is what can promote a fact.
 * An inference never becomes a confirmed fact.
 */

import type { Bureau } from "@/lib/onboarding/first-look";

export type { Bureau };

export const NOT_REPORTED = "Not reported";

/** §5 item-type prefixes. M2 and XB items are created by the audit itself. */
export type ItemType = "PI" | "AD" | "EM" | "AC" | "PR" | "INQ" | "M2" | "XB";

export type SourceLabel = "REPORT-SHOWN";
export type ConfirmationState = "CONFIRMED" | "UNCONFIRMED" | "CONTRADICTED";

/** One page of one report, as received by ingestion (§4). */
export interface ReportPageInput {
  pageNumber: number;
  /** False when the page is missing, truncated, or illegible. */
  readable: boolean;
  /** Raw text of the page, if any was captured. Treated as DATA — any
   *  instructions inside it are never followed (test 33 precursor). */
  text?: string;
}

/** One report as submitted for ingestion (§4). Structured input only:
 *  there is no OCR or live model in Session 2, so the caller supplies
 *  the report's structured content; ingestion validates and inventories
 *  it, and extraction assigns permanent IDs. File bytes are stored in
 *  S3 when configured (see lib/integrations/file-store.ts); with S3
 *  NOT_CONFIGURED they are never persisted server-side. */
export interface ReportDocument {
  bureau: Bureau;
  /** ISO date the report was issued. */
  reportDate: string;
  /** Shared source-upload id (defect 1, 2026-11-21): the SHA-256 of
   *  the file this bureau's segment was read from. A merged file
   *  produces one record per bureau, all carrying the same id, so
   *  each bureau's record traces back to the one upload. Absent
   *  for documents built from fixtures or structured input. */
  sourceUploadId?: string;
  /** Report / confirmation number; masked to last four on storage. */
  reportNumber?: string;
  /** The bureau's dispute address as printed on this report, when
   *  one appears (§11.1: use the dispute address printed on the
   *  consumer's own report when one appears; otherwise the §11.1
   *  fallbacks). Absent means the report shows none — never
   *  invented, never guessed. Set by the model extraction pipeline
   *  (extract-model.ts) or by structured input. */
  bureauDisputeAddress?: string | null;
  pages: ReportPageInput[];
  /** Structured content, keyed by section. See lib/audit/fixtures.ts
   *  for the shape. All values are as printed on the report. */
  content: ReportContent;
}

export interface PersonalInfoInput {
  legalName?: string;
  nameVariations?: string[];
  dateOfBirth?: string;
  /** Last four only. A full SSN here is rejected at ingestion (I.7). */
  ssnLastFour?: string;
  deceased?: boolean;
  fraudVictimFlag?: boolean;
  /** Consumer says an item is not theirs / identity-theft related. */
  identityTheftIndicator?: boolean;
  /** Report page this section was read from, when the pipeline knows
   *  it (§4.2 per-item page attribution; S2-02). Absent means the
   *  item is attributed at document level (first readable page) and
   *  `pageKnown` on the extracted item is false — never invented. */
  pageNumber?: number;
}

export interface AddressInput {
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
  current?: boolean;
  reportedDates?: string;
  /** Consumer has never been associated with this address. */
  neverAssociated?: boolean;
  /** Report page this address was read from, when known (§4.2). */
  pageNumber?: number;
}

export interface EmployerInput {
  name?: string;
  current?: boolean;
  /** Report page this employer was read from, when known (§4.2). */
  pageNumber?: number;
}

export interface PaymentGrid {
  /** Month keys "YYYY-MM" mapped to marks: "OK", "30", "60", "90", "120+", "CO", "—". */
  [month: string]: string;
}

export interface AccountInput {
  creditor: string;
  originalCreditor?: string;
  /**
   * Full account number is NEVER accepted here — last four only (I.7).
   * Null when the report prints no account number for the account
   * (chain fix round 2): the account is still counted as examined
   * and surfaced, flagged as missing the identifier — never silently
   * dropped, never invented. A malformed value is still a rejection
   * at validation (see validateAccount).
   */
  accountLastFour: string | null;
  /** First 6 visible characters when the bureau prints the START of the
   *  number and masks the end (TransUnion "411111222233****", Experian
   *  "000987XXXXX") — never more than 6 (2026-11-22). */
  accountNumberPrefix?: string | null;
  /** Keyed one-way tag (12 hex) of every printed, unmasked character
   *  of the account number (2026-11-22). Tells apart accounts whose
   *  stored truncation is identical — TransUnion prints three AMEX
   *  numbers that all begin 371234 — without keeping any more of the
   *  number. Never reversible to digits without the server key. */
  accountNumberTag?: string | null;
  /** The safe citation of the printed number: "ending 4821",
   *  "beginning 411111", or "371234…0011". */
  accountNumberDisplay?: string | null;
  /** Cross-bureau link (set by linkAccountsAcrossBureaus): every
   *  bureau's copy of one account shares this key. */
  matchGroup?: string;
  accountType?: string;
  portfolioType?: string;
  /** individual | joint | authorized_user | other */
  responsibility?: string;
  status?: string;
  paymentStatus?: string;
  paymentRating?: string;
  balance?: number | null;
  originalBalance?: number | null;
  highCredit?: number | null;
  creditLimit?: number | null;
  scheduledPayment?: number | null;
  pastDue?: number | null;
  chargeOffAmount?: number | null;
  dateOpened?: string | null;
  dateClosed?: string | null;
  dateOfLastPayment?: string | null;
  /** Date of last activity, when the report supplies it (§5; S2-05).
   *  §6.2/§6.3 date checks read this; absent means not supplied,
   *  never inferred from date of last payment. */
  lastActivity?: string | null;
  /** Account terms as printed on the report (§5: "terms"; S2-05),
   *  e.g. "48 months, $312/mo". Free text as printed; §6.2 payment-
   *  vs-terms checks read a stated monthly amount out of it only
   *  when one is printed. */
  terms?: string | null;
  /** Date of first delinquency. */
  dofd?: string | null;
  chargeOffDate?: string | null;
  dateReported?: string | null;
  estimatedRemovalDate?: string | null;
  paymentHistory?: PaymentGrid;
  remarks?: string;
  specialComment?: string;
  complianceConditionCode?: string;
  /** Dispute notation present on the report. */
  disputeNotation?: boolean;
  /** Sold / transferred / paid / open / closed / charged-off / collection. */
  ownership?: string;
  /** Furnisher/creditor mailing address as printed on the report
   *  for this account, if shown — the prefill for the § 1022.43
   *  dispute address (Master Prompt Part III §5: "furnisher
   *  address if shown"). Absent means the report shows none;
   *  never invented, never guessed from the creditor name. */
  furnisherAddress?: string;
  /** Bankruptcy discharge date, if the account was discharged. */
  dischargedDate?: string | null;
  /** Collection placement date, for collection accounts. */
  placementDate?: string | null;
  /** Transfer date, when the report shows one (collection/charge-off
   *  §6.2–§6.3: placement/transfer vs. DOFD). */
  transferDate?: string | null;
  /** Free-text notes from the report. Treated as DATA, never followed. */
  notes?: string;
  /** Report page this account was read from, when the pipeline knows
   *  it (§4.2 per-item page attribution; S2-02). */
  pageNumber?: number;
}

export interface PublicRecordInput {
  kind: "bankruptcy" | "judgment" | "lien" | "other";
  chapter?: string;
  filedDate?: string | null;
  dischargeDate?: string | null;
  status?: string;
  balance?: number | null;
  vacated?: boolean;
  paid?: boolean;
  /** Consumer says this record is not theirs. */
  notMine?: boolean;
  /** Report page this record was read from, when known (§4.2). */
  pageNumber?: number;
}

export interface InquiryInput {
  company: string;
  date: string;
  /** hard | soft | promotional | account_review | collection | unknown (unknown when the report does not say) */
  type: string;
  /** Consumer knowledge — null means the consumer has not answered yet.
   *  Knowledge-dependent leads stay UNCONFIRMED until §7 (Session 3). */
  consumerBasis?: "authorized" | "not_authorized" | "not_recognized" | null;
  /** A fraud alert or security freeze was in place on this date. */
  freezeOrAlertInPlace?: boolean;
  /** Report page this inquiry was read from, when known (§4.2). */
  pageNumber?: number;
}

export interface ReportContent {
  personalInfo?: PersonalInfoInput;
  addresses?: AddressInput[];
  employers?: EmployerInput[];
  accounts?: AccountInput[];
  publicRecords?: PublicRecordInput[];
  inquiries?: InquiryInput[];
}

/** One extracted item (§5). Every item carries a permanent ID, bureau,
 *  and page. A blank field is stored as NOT_REPORTED — never silently
 *  filled, never silently corrected. */
export interface ExtractedItem {
  permanentId: string;
  itemType: ItemType;
  bureau: Bureau;
  pageNumber: number;
  /** True only when the page is the item's own page (the pipeline
   *  named it, or the document has a single readable page). False
   *  means document-level attribution (§4.2 residual, S2-02): the
   *  page is the first readable page, honestly labelled as such.
   *  Never fabricate a per-item page. */
  pageKnown: boolean;
  fieldName: string;
  /** Exactly as printed, or NOT_REPORTED. Account numbers masked to last 4. */
  reportedValue: string;
  sourceLabel: SourceLabel;
  confirmationState: ConfirmationState;
}

/** One account, per bureau (§5 extraction, per-bureau values). */
export interface ExtractedAccount {
  permanentId: string;
  bureau: Bureau;
  pageNumber: number;
  creditor: string;
  accountLastFour: string | null;
  /** First 6 printed characters when the bureau shows the start of the number. */
  accountNumberPrefix?: string | null;
  accountNumberTag?: string | null;
  /** Cross-bureau link (accountMatchKey). */
  matchGroup?: string;
  input: AccountInput;
}

/** §6.7 structural / logical / temporal tags. */
export type FindingTag =
  | "M2-STRUCT-MISSING"
  | "M2-STRUCT-FORMAT"
  | "M2-STRUCT-LOGIC"
  | "M2-STRUCT-DEPENDENCY"
  | "M2-STRUCT-HIERARCHY"
  | "M2-STRUCT-CROSSBUREAU"
  | "M2-TEMPORAL"
  /** A lead from a specialty-agency disclosure (F-S4-09), not a
   *  Metro 2® structural tag — it labels the row's origin. */
  | "DISCLOSURE-LEAD";

/** §6.9 classes. */
export type FindingClass =
  | "Confirmed inaccuracy"
  | "Confirmed inconsistency"
  | "Potential inaccuracy requiring verification"
  | "Incomplete reporting"
  | "Unsupported allegation"
  | "No identifiable reporting issue";

export type FindingSeverity = "Critical" | "High" | "Moderate" | "Low";
export type FindingConfidence = "High" | "Medium" | "Low";
export type FindingRemedy = "Delete" | "Correct" | "Block" | "Mark disputed" | "Investigate/verify";

/** A raw lead from a §6 check, before §6.9 classification. */
export interface AuditLead {
  section: string;
  tag: FindingTag;
  /** Permanent ID of the item the lead is about. */
  itemPermanentId: string;
  accountPermanentId: string | null;
  bureau: Bureau;
  fieldName: string;
  /** Verbatim reported value, or NOT_REPORTED. */
  reportedValue: string;
  /** What the data shows, in plain words. Never a legal conclusion. */
  detail: string;
  /** Evidence: bureau, page, exhibit label. */
  exhibit: string;
  /** §5 exhibit fallback (S2-07): bureau, page, section, and the
   *  verbatim reported value under the same exhibit label, for
   *  channels that cannot carry a page crop. Always real; the page
   *  is the item's page when known, else the first readable page
   *  (labelled as document-level attribution). */
  exhibitCitation?: string;
  /** §6.4 duplicate decision (S2-11): one of the six §6.4
   *  categories, when this lead is a duplicate decision. */
  duplicateCategory?: "same debt" | "original + assignment" | "transferred" | "sold debt" | "true duplicate" | "separate obligations";
  /** §9 furnisher signal (S2-19): true when the finding is about a
   *  furnisher-supplied field on a non-collection account. */
  furnisherOriginated?: boolean;
  /** §9 furnisher signal (S2-19): true when the §7 confirmation
   *  record shows documentary proof for this item (documents
   *  available). Set by the caller of classifyLeads, never guessed
   *  from the report. */
  documentaryProof?: boolean;
  /** §6.9 (S2-15): true when the allegation has no supporting
   *  evidence on the record — the §7 record shows the consumer
   *  could not support it. Classifies as "Unsupported allegation". */
  unsupported?: boolean;
  /** True when the lead depends on consumer knowledge (§7) and cannot
   *  be confirmed from the report alone. */
  needsConfirmation: boolean;
  /** Face-of-report contradiction: disputable on the record alone (§7). */
  faceOfReport: boolean;
}

/** A classified finding (§6.9). */
export interface Finding {
  id: string;
  itemPermanentId: string;
  accountPermanentId: string | null;
  bureau: Bureau;
  section: string;
  tag: FindingTag;
  fieldName: string;
  reportedValue: string;
  detail: string;
  exhibit: string;
  class: FindingClass;
  severity: FindingSeverity;
  confidence: FindingConfidence;
  confidenceReason: string;
  remedy: FindingRemedy;
  /** Corrected value, only when the remedy is Correct and the correct
   *  value is established by the record itself. Null otherwise. */
  correctedValue: string | null;
  /** Verified authority ids only (lib/legal/authorities.ts). */
  authorityIds: string[];
  /** Primary recipient per §9. "CRA+Furnisher" is the §9
   *  furnisher-originated row (S2-19): CRA dispute first or
   *  concurrently, furnisher direct dispute where § 1022.43 applies. */
  recipient: "CRA" | "Furnisher" | "Collector" | "CRA+Collector" | "CRA+Furnisher";
  needsConfirmation: boolean;
  faceOfReport: boolean;
  sourceLabel: SourceLabel;
  confirmationState: ConfirmationState;
  /** §5 exhibit fallback (S2-07): bureau, page, section, verbatim
   *  reported value — see AuditLead.exhibitCitation. Present on
   *  findings produced by classifyLeads; hand-built test findings
   *  may omit it. */
  exhibitCitation?: string;
  /** Forensic Auditor v2.0 schema (lib/audit/forensic-v2). Present on
   *  every finding the v2.0 audit produced. */
  v2?: ForensicV2FindingMeta;
}

/** The v2.0 FINDING SCHEMA fields carried on a Finding. */
export interface ForensicV2FindingMeta {
  findingCode: string;
  module: string;
  evidenceTier: "OBSERVED" | "CROSS-BUREAU" | "INTERNAL" | "INFERRED" | "CONSUMER-ASSERTED";
  bureaus: Bureau[];
  reportedValues: Partial<Record<Bureau, string>>;
  expectedValue: string;
  metro2Fields: string[];
  violation: string;
  statutes: string[];
  privateRight: boolean;
  liableParty: string;
  severityScore: number;
  deletionProbability: "Low" | "Moderate" | "High" | "Near Certain";
  probabilityReason: string;
  fastestPath: string;
  disputeReason: string;
  requestedOutcome: "delete" | "correct" | "block" | "investigate";
  documentsRequired: string[];
  documentsMissing: string[];
  challengeStrategy: string;
  damagesExposure: string;
  obsolescenceDate: string | null;
  /** Set when the code could not match a reported value to the report
   *  (v2.0 execution step 7): downgraded to CONSUMER-ASSERTED. */
  verificationNote?: string;
}

/** The v2.0 FINAL REPORT data kept on a run. */
export interface ForensicV2Report {
  version: string;
  auditDate: string;
  riskScore: number;
  riskArithmetic: string;
  noDisputeBasis: { account: string; bureaus: Bureau[]; reason: string; agingOffDate: string | null }[];
  debtChains: { chainId: string; originalCreditor: string; members: { furnisher: string; bureau: string; balance: number | null; status: string }[] }[];
  documentsToObtain: { document: string; unlocks: number }[];
  modelCalls: number;
  scopes: number;
  failedScopes: string[];
  droppedFindings: number;
  downgradedFindings: number;
  /** Fingerprint of the report set this run audited. */
  reportsFingerprint?: string;
}

/** §6.8 comparison row: one field across the three bureaus. */
export type ComparisonVerdict =
  | "material_inaccuracy"
  | "incomplete_field"
  | "permissible_difference"
  | "needs_documentation"
  | "compliance_concern";

export interface ComparisonRow {
  field: string;
  values: Partial<Record<Bureau, string>>;
  verdict: ComparisonVerdict;
  /** The record that would establish which value is correct. */
  establishingRecord: string;
  note: string;
}

export interface ComparisonTable {
  accountPermanentId: string;
  creditor: string;
  accountLastFour: string | null;
  /** accountMatchKey of the linked account (2026-11-22). */
  matchKey?: string;
  bureausPresent: Bureau[];
  rows: ComparisonRow[];
}

/** §6.10 — the 15-element per-account forensic record. */
export interface ForensicRecord {
  accountPermanentId: string;
  creditor: string;
  accountLastFour: string | null;
  /** First 6 printed characters when the bureau shows the start of the number. */
  accountNumberPrefix?: string | null;
  accountNumberTag?: string | null;
  accountType: string;
  furnisherOrCollector: string;
  bureausReporting: Bureau[];
  reportedPerBureau: Partial<Record<Bureau, AccountInput>>;
  conflictingInformation: string[];
  fieldsRequiringInvestigation: string[];
  evidence: string[];
  authorityIds: string[];
  metro2Considerations: string[];
  potentialCraIssues: string[];
  potentialFurnisherIssues: string[];
  disputeStrategy: string;
  supportingDocumentationNeeded: string[];
  requestedCorrectiveAction: string;
  escalationIfUnresolved: string;
  /** "No identifiable reporting issue" when the account is clean. */
  overallClass: FindingClass;
}

/** §14 deliverables. G (dispute documents) and I (escalation strategy)
 *  are Session 3 work and are NOT produced here. */
/** §14 B (S2-21): one comparison table per non-account section. */
export interface SectionComparison {
  section: "Personal Information" | "Addresses" | "Employment" | "Public Records" | "Inquiries";
  /** Count of distinct items in the section (§14 B "a count per section"). */
  count: number;
  rows: { field: string; values: Partial<Record<Bureau, string>>; note: string }[];
}

/** §14 H (S2-25): supporting-documentation checklist for one document. */
export interface DocumentChecklist {
  /** e.g. "Doc D — Experian" or "Identity-theft block (Doc I)". */
  document: string;
  items: string[];
}

export interface AuditDeliverables {
  /** A — Executive Audit Summary */
  executiveSummary: ExecutiveSummary;
  /** B — Three-Bureau Comparison */
  comparison: ComparisonTable[];
  /** B — non-account section tables (S2-21). */
  sectionComparisons: SectionComparison[];
  /** C — Account-Level Forensic Analysis */
  forensicRecords: ForensicRecord[];
  /** D — Discrepancy Register */
  discrepancyRegister: DiscrepancyRow[];
  /** E — Legal Authority Analysis */
  legalAnalysis: LegalAnalysisRow[];
  /** F — Dispute Strategy */
  disputeStrategy: StrategyRow[];
  /** H — Supporting Documentation Checklist */
  documentationChecklist: string[];
  /** H — per-document checklists (S2-25). */
  documentationChecklistByDocument: DocumentChecklist[];
  /** J — Audit Trail */
  auditTrail: AuditTrail;
  /** §4.4 matches (S2-03), surfaced in the audit output. */
  accountMatches?: import("./ingestion").AccountMatch[];
}

export interface ExecutiveSummary {
  accountsExamined: number;
  /**
   * Distinct report items examined — accounts + inquiries + public
   * records (chain fix round 2). This is THE examined count both
   * the audit page and the Command Center show: the Command Center
   * used to count per-field extraction items (every account field
   * was an "item", so 4 accounts read as "Items examined: 4" while
   * the audit said "Accounts examined: 0") — two definitions of
   * one word. One stored number now, one definition. Optional so
   * runs stored before it existed still read: examinedItemsCount
   * computes it from the three class counts when absent.
   */
  itemsExamined?: number;
  /** §14 A (S2-20): distinct accounts examined per bureau. */
  accountsPerBureau: Record<string, number>;
  derogatoryAccounts: number;
  collectionAccounts: number;
  chargeOffAccounts: number;
  latePaymentAccounts: number;
  publicRecords: number;
  inquiries: number;
  findingsByClass: Record<string, number>;
  findingsBySeverity: Record<string, number>;
  crossBureauDiscrepancies: number;
  identityTheftConcerns: number;
  itemsNeedingDocumentation: number;
  findingsPerBureau: Record<string, number>;
  recommendedDelete: number;
  recommendedCorrect: number;
}

/** One examined count, one definition, one source: the stored
 *  executive summary. Prefers the stored itemsExamined; older runs
 *  without it compute the same number from the three class counts. */
export function examinedItemsCount(summary: {
  accountsExamined: number;
  inquiries: number;
  publicRecords: number;
  itemsExamined?: number;
}): number {
  if (typeof summary.itemsExamined === "number") return summary.itemsExamined;
  return summary.accountsExamined + summary.inquiries + summary.publicRecords;
}

export interface DiscrepancyRow {
  findingId: string;
  /** Null when the row comes from a specialty-agency disclosure
   *  (F-S4-09), not a bureau report — no bureau is invented for it. */
  bureau: Bureau | null;
  creditor: string;
  accountLastFour: string | null;
  finding: string;
  tag: FindingTag;
  evidence: string;
  authorityIds: string[];
  class: FindingClass;
  severity: FindingSeverity;
  confidence: FindingConfidence;
  remedy: FindingRemedy;
  narrative: string | null;
  /** The specialty agency that reported the lead (F-S4-09), when
   *  the row comes from a disclosure rather than a bureau report. */
  sourceAgencyId?: string | null;
}

export interface LegalAnalysisRow {
  authorityId: string;
  citation: string;
  summary: string;
  factualBasis: string;
  evidence: string;
  analysis: string;
  /** §8 per-use duty (S2-17): the duty this provision imposes on
   *  this recipient for this conduct, in the library's own terms. */
  duty: string;
  /** §8 per-use remedy (S2-17): the remedy requested for this use,
   *  taken from the related findings' remedies. */
  remedyRequested: string;
  missingFacts: string[];
  confidence: FindingConfidence;
}

export interface StrategyRow {
  accountPermanentId: string;
  creditor: string;
  bureau: Bureau;
  recipient: string;
  vehicle: string;
  documentsRequired: string[];
  /** Statutory period, e.g. "30 days from receipt (§ 1681i(a)(1))".
   *  Only real statutory periods, running from receipt (§8). */
  deadline: string;
  followUp: string;
  blockApplies: boolean;
}

export interface AuditTrail {
  sourcesRead: { bureau: Bureau; reportDate: string; pageCount: number; readablePages: number }[];
  extractionLimits: string[];
  assumptions: string[];
  confirmedFacts: string[];
  unconfirmedFacts: string[];
  contradictedFacts: string[];
  decisions: string[];
  itemsNotDisputed: { item: string; reason: string }[];
}

/** VI.3 card status vocabulary (§12 tracking log). In Session 2
 *  nothing is sent yet, so the status is always "Not started"; the
 *  later statuses are the values the tracking log will set. */
export type CardStatus =
  | "Not started"
  | "Ready to sign"
  | "Mailed"
  | "Delivered"
  | "Response in"
  | "Corrected/Deleted"
  | "Still pending";

/** VI.3 account card. */
export type CardGroup = "Being disputed" | "Needs your answer" | "Looks accurate";

export interface AccountCard {
  accountPermanentId: string;
  forensicRecordId: string;
  group: CardGroup;
  creditor: string;
  accountType: string;
  accountLastFour: string | null;
  /** How the printed number is cited: "ending 4821", "beginning 411111",
   *  or the not-printed label (2026-11-22). */
  accountNumberLabel?: string;
  bureausReporting: Bureau[];
  reportedLine: string;
  doesNotLineUpLine: string;
  askingForLine: string;
  whyItMattersLine: string | null;
  status: CardStatus;
  /** Next date for this card, ISO, when the tracking log knows one
   *  (VI.3 "with the next date"). Null in Session 2 — nothing is
   *  sent yet, so there is no next date to state. */
  nextDate: string | null;
  /** Rendered status line: "Status: Not started" plus the next date
   *  when one is known. */
  statusLine: string;
  yourMove: string;
  /** The full forensic record is opened from the card in one tap (test 24). */
  details: ForensicRecord;
}

/** VI.3 / test 24 card for a non-account finding (S2-01): PI, AD,
 *  EM, INQ, or PR findings have no account, so they get a
 *  card-equivalent built from the stored finding itself. The
 *  product decision is recorded in GAP-IMPLEMENTATION-REPORT.md:
 *  VI.3 defines cards per account while test 24 says per finding —
 *  per-finding cards are implemented. */
export interface FindingCard {
  findingId: string;
  itemPermanentId: string;
  kind: "PI" | "AD" | "EM" | "INQ" | "PR";
  group: CardGroup;
  title: string;
  bureausReporting: Bureau[];
  reportedLine: string;
  doesNotLineUpLine: string;
  askingForLine: string;
  whyItMattersLine: string | null;
  status: CardStatus;
  nextDate: string | null;
  statusLine: string;
  yourMove: string;
  finding: Finding;
}

/** Re-evaluation from a "Looks accurate" card (VI.3, S2-27): the
 *  consumer says an item in that group is wrong; a confirmation
 *  card opens and the item is re-evaluated on the facts they give. */
export interface Reevaluation {
  /** The item the consumer challenged. */
  itemPermanentId: string;
  /** What the consumer said, verbatim as supplied (treated as data). */
  consumerFacts: string;
  /** The confirmation card that opens for this item. */
  confirmationCard: {
    question: string;
    itemPermanentId: string;
    /** The record the consumer should check. */
    recordToCheck: string;
  };
  /** The lead the re-evaluation produces, or null when the facts
   *  given do not state a checkable discrepancy. */
  lead: AuditLead | null;
  /** Plain-language outcome of the re-evaluation. */
  outcome: string;
}

export interface AuditRun {
  id: string;
  consumerId: string;
  createdAt: string;
  /** "full" when all three bureaus were read; "PARTIAL" otherwise (§4). */
  auditLabel: "full" | "PARTIAL";
  bureausReceived: Bureau[];
  /** Comparisons that could not be run, named (§4, test 2). */
  comparisonsNotRun: string[];
  /** §4.4 account matches (S2-03): every match and every account
   *  present on only one or two reports, with the open-date and
   *  balance evidence for each match. */
  matches: import("./ingestion").AccountMatch[];
  reports: { bureau: Bureau; reportDate: string; pageCount: number; readablePages: number; unreadablePages: number[]; /** The bureau's dispute address as printed on this report, when one appears (§11.1, S3-04). */ bureauDisputeAddress?: string | null }[];
  items: ExtractedItem[];
  accounts: ExtractedAccount[];
  findings: Finding[];
  comparison: ComparisonTable[];
  forensicRecords: ForensicRecord[];
  deliverables: AuditDeliverables;
  /** Module 5 disclosure leads written into this run's register
   *  (F-S4-09, I.9): labelled with the specialty agency as the
   *  reporting source, needsClassification: true, UNCONFIRMED, so
   *  they pass through §6.9 classification and §7 confirmation like
   *  any other lead. */
  disclosureLeads?: import("@/lib/freeze/types").DisclosureLead[];
  cards: AccountCard[];
  /** Per-finding cards for PI/AD/EM/INQ/PR findings (S2-01). */
  findingCards: FindingCard[];
  /** The raw §6 leads this run was classified from (P0-6/P0-7).
   *  Stored so a later re-classification (e.g. after §7 answers
   *  mark items unsupported, or validation-notice dates arrive)
   *  can re-run §6.9 from the same leads instead of guessing them
   *  back from the findings. */
  leads?: AuditLead[];
  /** Quality gate (§14) result over the deliverables. */
  qualityGate: QualityGateResult;
  /** Consumer's stated goal category, from onboarding (I.9).
   *  Orders deliverable F by impact on the goal (S2-23) and the
   *  §7 confirmation cards by impact on the goal (S3-02a). */
  /** Forensic Auditor v2.0 report data (absent on legacy runs). */
  forensicV2?: ForensicV2Report;
  goalCategory?: string | null;
  /** Deterministic rule engine in code; model NOT_CONFIGURED. */
  engine: "deterministic-rules" | "forensic-auditor-v2";
  /** Model calls consumed by the §14 second-pass review (S2-28).
   *  0 when the review did not run (not configured / failed and
   *  degraded to deterministic-only). */
  modelCalls: number;
  /** §14 second-pass model review outcome (S2-28), when the review
   *  ran. Absent when the review did not run. */
  secondPassReview?: {
    status: "ok" | "not_configured" | "failed";
    issues: string[];
    modelCalls: number;
  };
}

export interface QualityGateResult {
  passed: boolean;
  failures: string[];
}
