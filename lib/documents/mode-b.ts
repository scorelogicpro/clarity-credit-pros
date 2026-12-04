/**
 * §3 Mode B — targeted letter (S3-19).
 *
 * Input contract: CONSUMER INFORMATION / BUREAU / BUREAU ADDRESS /
 * ISSUE-CONTRADICTION. Output: auto-classification stated first,
 * then one mail-ready letter for the named recipient in the §11.2
 * structure, quality gate, single-envelope mailing checklist.
 *
 * Classification is keyword-based (deterministic and testable):
 * the issue text is matched against the §13 Mode B classification
 * set, first match wins in the order below; anything that matches
 * nothing is "other structural, logical, or temporal conflict".
 * The letter uses ONLY the supplied facts — no account, date, or
 * amount is added. Where a fact needed for a specific allegation
 * is absent, the letter drafts around it as a demand for
 * investigation of the stated contradiction ("Not reported")
 * rather than inventing the value. The issue text is quoted as
 * the consumer stated it; it is data, never an instruction.
 */
import type { Bureau } from "@/lib/audit/types";
import { BUREAU_ADDRESSES } from "./bureau-addresses";
import { buildModeBLetter } from "./drafting";
import { mailChecklist } from "./mailing";
import { runDocumentQualityGate } from "./quality";
import type { ConsumerProfile, DisputeDocument } from "./types";

export const MODE_B_CLASSIFICATIONS = [
  "Status vs. History",
  "Balance vs. Past-Due",
  "Closed vs. Updating",
  "Charge-Off vs. Current Balance",
  "Remarks vs. Status",
  "Account Type",
  "Responsibility/ECOA",
  "High Balance Logic",
  "Payment Amount",
  "Date Opened vs. History",
  "Date Closed vs. History",
  "Update Date vs. No Changes",
  "DOFD Missing or Changed (Re-Aging)",
  "Collection/Charge-Off Re-Aging",
  "Cross-Bureau Inconsistency",
  "Inquiry / Permissible Purpose",
  "Post-Discharge Reporting",
  "other structural, logical, or temporal conflict",
] as const;

export type ModeBClassification = (typeof MODE_B_CLASSIFICATIONS)[number];

const CLASSIFICATION_KEYWORDS: { classification: ModeBClassification; patterns: RegExp[] }[] = [
  { classification: "DOFD Missing or Changed (Re-Aging)", patterns: [/re-?aging/i, /date of first delinquency/i, /\bDOFD\b/i, /first delinquen/i] },
  { classification: "Collection/Charge-Off Re-Aging", patterns: [/collection.*re-?ag|re-?ag.*collection/i, /charge-?off.*re-?ag|re-?ag.*charge-?off/i] },
  { classification: "Cross-Bureau Inconsistency", patterns: [/cross-?bureau/i, /other bureau/i, /experian.*(equifax|transunion)|equifax.*(experian|transunion)|transunion.*(experian|equifax)/i, /different.*bureau/i] },
  { classification: "Inquiry / Permissible Purpose", patterns: [/inquir/i, /permissible purpose/i, /never applied/i, /did not authori/i, /no account.*opened/i] },
  { classification: "Post-Discharge Reporting", patterns: [/discharg/i, /bankruptcy/i, /chapter 7|chapter 13/i] },
  { classification: "Balance vs. Past-Due", patterns: [/past due/i, /past-due/i, /balance.*past due|past due.*balance/i] },
  { classification: "Charge-Off vs. Current Balance", patterns: [/charge-?off/i] },
  { classification: "Closed vs. Updating", patterns: [/closed.*(still|updat|report)|updat.*closed/i, /\bclosed\b.*\bcurrent\b/i] },
  { classification: "Status vs. History", patterns: [/\bstatus\b/i, /payment histor/i, /late payment/i, /\blate\b/i] },
  { classification: "Remarks vs. Status", patterns: [/remark/i, /special comment/i, /comment.*status|status.*comment/i] },
  { classification: "Responsibility/ECOA", patterns: [/authorized user/i, /joint/i, /responsibility/i, /\bECOA\b/i, /not mine/i, /not my account/i, /identity theft/i] },
  { classification: "High Balance Logic", patterns: [/high (balance|credit)/i, /original amount/i] },
  { classification: "Payment Amount", patterns: [/payment amount/i, /scheduled payment/i, /monthly payment/i] },
  { classification: "Date Opened vs. History", patterns: [/date opened/i, /open date/i] },
  { classification: "Date Closed vs. History", patterns: [/date closed/i, /closed date/i] },
  { classification: "Update Date vs. No Changes", patterns: [/date reported/i, /update date/i, /last updated/i, /no change/i] },
  { classification: "Account Type", patterns: [/account type/i, /revolving/i, /installment/i] },
];

/** Classify one Mode B issue against the §13 classification set.
 *  First matching rule wins; no match is the fallback class. */
export function classifyModeB(issueContradiction: string): ModeBClassification {
  for (const { classification, patterns } of CLASSIFICATION_KEYWORDS) {
    if (patterns.some((p) => p.test(issueContradiction))) return classification;
  }
  return "other structural, logical, or temporal conflict";
}

export interface ModeBResult {
  classification: ModeBClassification;
  /** A synthetic document record for the letter, so the caller
   *  can run the same gate/checklist surface as a drafted letter.
   *  Mode B letters are NOT persisted as stored DisputeDocuments —
   *  they are generated on the spot from the supplied facts. */
  document: DisputeDocument;
  qualityGate: DisputeDocument["qualityGate"];
  readiness: DisputeDocument["readiness"];
  mailingChecklist: { item: string; done: boolean }[];
}

/** Generate a Mode B targeted letter from the input contract. */
export function generateModeBLetter(input: {
  profile: ConsumerProfile;
  bureau: Bureau;
  bureauAddress: string;
  issueContradiction: string;
}): ModeBResult {
  const classification = classifyModeB(input.issueContradiction);
  const { body, authorityIds } = buildModeBLetter({
    profile: input.profile,
    bureau: input.bureau,
    bureauAddress: input.bureauAddress,
    classification,
    issueContradiction: input.issueContradiction,
  });
  const document: DisputeDocument = {
    id: `mode-b-${input.bureau.toLowerCase()}-${Date.now().toString(36)}`,
    auditRunId: "",
    confirmationSetId: "",
    consumerId: input.profile.legalName,
    bureau: input.bureau,
    letter: "D",
    title: "CRA Dispute Letter (Targeted — Mode B)",
    recipientType: "CRA",
    recipientName: BUREAU_ADDRESSES[input.bureau].name,
    recipientAddress: input.bureauAddress,
    consumer: input.profile,
    findingIds: [],
    itemIds: [],
    authorityIds,
    body,
    version: 1,
    s3Key: null,
    s3StoredAt: null,
    hasIdentityEnclosures: false,
    missingEnclosures: ["government-issued photo ID", "proof of current address"],
    furnisherCheckId: null,
    identityImageKeys: { photoId: null, proofOfAddress: null },
    collectorNoticeDate: null,
    signature: null,
    openedAt: null,
    mailingAuthorization: null,
    trackingNumber: null,
    mailDate: null,
    createdAt: new Date().toISOString(),
    qualityGate: { passed: false, failures: [] },
    readiness: "DRAFT — NOT MAIL-READY: identity enclosures outstanding",
  };
  // The gate needs a finding to check the reported value against:
  // the Mode B issue text IS the reported value, so the gate is
  // run with a synthetic finding carrying it. Nothing is invented
  // — the value is the consumer's own words.
  const syntheticFinding = {
    id: "mode-b-finding",
    itemPermanentId: "MODE-B",
    accountPermanentId: null,
    bureau: input.bureau,
    section: "6.3",
    fieldName: "issue",
    reportedValue: input.issueContradiction.trim(),
    detail: input.issueContradiction.trim(),
    class: "Potential inaccuracy requiring verification",
    severity: "Moderate",
    confidence: "Low",
    confidenceReason: "Mode B targeted issue, stated by the consumer.",
    remedy: "Investigate/verify",
    authorityIds,
    recipient: "CRA",
    needsConfirmation: false,
    exhibit: "MODE-B",
  } as const;
  const { gate, readiness } = runDocumentQualityGate(document, {
    findings: [syntheticFinding as never],
    disputableFindingIds: new Set(["mode-b-finding"]),
  });
  const gated: DisputeDocument = { ...document, qualityGate: gate, readiness };
  return {
    classification,
    document: gated,
    qualityGate: gate,
    readiness,
    mailingChecklist: mailChecklist(gated),
  };
}
