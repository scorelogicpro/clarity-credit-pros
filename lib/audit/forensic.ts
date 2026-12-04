/**
 * Per-account forensic record — Master Prompt Part III §6.10.
 *
 * All 15 elements, for every account. Every derogatory account gets
 * its own record; accounts are never grouped under a shared
 * conclusion. The record is generated from stored findings,
 * extraction, and comparison — never edited by hand.
 */

import type { AccountInput, Finding, ForensicRecord } from "./types";
import { metro2Summary } from "./metro2";

export function buildForensicRecord(input: {
  accountPermanentId: string;
  creditor: string;
  accountLastFour: string | null;
  accountNumberPrefix?: string | null;
  accountType: string;
  reportedPerBureau: Partial<Record<string, AccountInput>>;
  bureausReporting: string[];
  findings: Finding[];
  comparisonNote: string | null;
  goalSummary: string | null;
}): ForensicRecord {
  const { accountPermanentId, creditor, accountLastFour, reportedPerBureau, bureausReporting, findings } = input;
  const firstBureau = bureausReporting[0] as keyof typeof reportedPerBureau;
  const first = reportedPerBureau[firstBureau];
  const furnisherOrCollector = first?.originalCreditor
    ? `${first.creditor} (original creditor: ${first.originalCreditor})`
    : creditor;

  const conflicting = findings.map((f) => `${f.bureau}: ${f.fieldName} — ${f.detail}`);
  if (input.comparisonNote) conflicting.push(input.comparisonNote);

  const fields = [...new Set(findings.map((f) => f.fieldName))];
  const evidence = [...new Set(findings.map((f) => f.exhibit))];
  const authorityIds = [...new Set(findings.flatMap((f) => f.authorityIds))];

  const metro2: string[] = [];
  if (findings.some((f) => f.tag.startsWith("M2-STRUCT"))) {
    metro2.push("Metro 2 is an industry reporting standard, cited here as evidence of the accuracy standard — not as federal law, and a Metro 2 deviation is not by itself an FCRA violation (§2).");
  }
  if (first?.specialComment) metro2.push(`Special comment reported: "${first.specialComment}".`);
  if (first?.complianceConditionCode) metro2.push(`Compliance condition code reported: ${first.complianceConditionCode}.`);
  // §5 Metro 2® by-name mapping (S2-06): every displayed value
  // mapped to its Base Segment element by name; every code
  // "inferred from disclosure" — no field number or code definition
  // is quoted (none verified against the CRRG).
  if (first) metro2.push(...metro2Summary(first));

  const overallClass = findings.length === 0 ? "No identifiable reporting issue" : findings[0].class;
  const deleteCount = findings.filter((f) => f.remedy === "Delete").length;
  const correctCount = findings.filter((f) => f.remedy === "Correct").length;
  const requested =
    findings.length === 0
      ? "No corrective action is requested. This account is not disputed."
      : deleteCount > 0 && correctCount === 0
        ? "Delete the item: it is past its § 1681c reporting period by its own dates."
        : "Correct the reported fields to the values established by the underlying records; delete only any item that is obsolete, not the consumer's, blocked, or unverifiable.";

  return {
    accountPermanentId,
    creditor,
    accountLastFour,
    accountNumberPrefix: input.accountNumberPrefix ?? null,
    accountType: input.accountType,
    furnisherOrCollector,
    bureausReporting: bureausReporting as ForensicRecord["bureausReporting"],
    reportedPerBureau: reportedPerBureau as ForensicRecord["reportedPerBureau"],
    conflictingInformation: conflicting,
    fieldsRequiringInvestigation: fields,
    evidence,
    authorityIds,
    metro2Considerations: metro2,
    potentialCraIssues:
      findings.length === 0
        ? []
        : ["Reasonable procedures to assure maximum possible accuracy (§ 1681e(b)); reinvestigation on dispute (§ 1681i)."],
    potentialFurnisherIssues:
      findings.length === 0
        ? []
        : ["Accuracy duties, including reporting the delinquency date and noting disputes (§ 1681s-2(a)); investigation after CRA notice (§ 1681s-2(b))."],
    disputeStrategy:
      findings.length === 0
        ? "No dispute. Accurate, current, verifiable information lawfully stays on the report."
        : `Dispute to the bureau(s) reporting this account under § 1681i, listing only the items that bureau reports. ${input.goalSummary ? `Ordered by impact on the consumer's stated goal: ${input.goalSummary}.` : ""} Knowledge-dependent items wait for §7 confirmation (Session 3).`,
    supportingDocumentationNeeded:
      findings.length === 0
        ? []
        : ["The report pages showing each finding (exhibits).", "Any statements, payoff or settlement letters, or payment records that establish the correct value."],
    requestedCorrectiveAction: requested,
    escalationIfUnresolved:
      findings.length === 0
        ? "None. This account is not disputed."
        : "If the reinvestigation does not resolve the item, request the procedure description under § 1681i(a)(7), follow up with new evidence, and, if still unresolved, consider a CFPB complaint or attorney referral (Session 3, §12).",
    overallClass,
  };
}
