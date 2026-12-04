/**
 * Audit deliverables — Master Prompt Part III §14.
 *
 * Produced in Session 2: A (Executive Audit Summary), B (Three-Bureau
 * Comparison), C (Account-Level Forensic Analysis), D (Discrepancy
 * Register), E (Legal Authority Analysis), F (Dispute Strategy),
 * H (Supporting Documentation Checklist), J (Audit Trail).
 *
 * NOT produced here: G (Finished Dispute Documents — §11, Session 3)
 * and I (Escalation Strategy — §12, Session 3). Nothing here drafts,
 * signs, or mails a dispute.
 *
 * The §14 quality gate runs over every deliverable text before it is
 * returned: factual, legal, and writing checks. If any check fails,
 * the deliverables are returned marked blocked, with the reasons —
 * never delivered as if they passed.
 */

import { LEGAL_AUTHORITIES } from "@/lib/legal/authorities";
import { scanDeliverableText, validateCitation, validateFindingCitations } from "./legal";
import { buildSectionComparisons } from "./comparison";
import type {
  AuditDeliverables,
  ComparisonTable,
  DiscrepancyRow,
  DocumentChecklist,
  ExtractedAccount,
  ExtractedItem,
  Finding,
  ForensicRecord,
  LegalAnalysisRow,
  QualityGateResult,
  StrategyRow,
} from "./types";

/**
 * The recipient + vehicle shown for a finding in a strategy row — the
 * human-readable form of finding.recipient. Shared by deliverable F
 * and the game plan so the two never drift apart.
 *
 * - CRA: the bureau that reports the item, § 1681i reinvestigation.
 * - Furnisher: a direct dispute, and only after the § 1022.43
 *   direct-dispute check (documentary proof of a furnisher-originated
 *   error) — the check is the gate, the string never skips it.
 * - Collector: the collector itself, § 1692g written dispute and
 *   validation request (Doc H).
 * - CRA+Collector: the bureau first (its § 1681i duty) and the
 *   collector as furnisher — a direct furnisher dispute where
 *   § 1022.43 applies, alongside the § 1681i reinvestigation.
 */
export function strategyRecipientAndVehicle(
  recipient: Finding["recipient"],
  bureau: string,
): { recipient: string; vehicle: string } {
  if (recipient === "CRA") return { recipient: `${bureau} (CRA)`, vehicle: "§ 1681i reinvestigation dispute" };
  if (recipient === "Furnisher")
    return {
      recipient: "Furnisher (direct dispute, § 1022.43 check required first)",
      vehicle: "§ 1022.43 direct dispute",
    };
  if (recipient === "CRA+Furnisher")
    return {
      recipient: `${bureau} (CRA) + furnisher (direct dispute, § 1022.43 check required first)`,
      vehicle: "§ 1681i reinvestigation dispute; furnisher direct dispute where § 1022.43 applies",
    };
  if (recipient === "Collector")
    return { recipient: "Collector (§ 1692g validation)", vehicle: "§ 1692g written dispute and validation request" };
  return {
    recipient: `${bureau} (CRA) + collector as furnisher (§ 1022.43 check required first)`,
    vehicle: "§ 1681i reinvestigation dispute; furnisher direct dispute where § 1022.43 applies",
  };
}

/** Goal-impact ordering for deliverable F (§14 F with I.9, S2-23).
 *  Lower is earlier. Identity-theft / block items come first for
 *  every goal (a block changes the whole file); then the findings
 *  whose subject bears most on the consumer's stated goal category
 *  (home/auto/rental: derogatory accounts, collections, charge-offs,
 *  lates, public records; lower_rates: balance/limit and derogatory
 *  items); then severity. The goal is taken from the session
 *  (goal_category / goal_summary); with no goal, severity alone
 *  orders the strategy. */
export function goalImpactScore(finding: Finding, goalCategory: string | null | undefined): number {
  const severityScore: Record<Finding["severity"], number> = { Critical: 0, High: 1, Moderate: 2, Low: 3 };
  let score = severityScore[finding.severity];
  if (finding.remedy === "Block" || finding.section === "6.1") score -= 3;
  const derogatory =
    finding.section === "6.6" ||
    /collection|charge.?off|late/i.test(finding.fieldName) ||
    /collection|charge.?off|late/i.test(finding.detail);
  if (goalCategory === "home" || goalCategory === "auto" || goalCategory === "rental") {
    if (derogatory) score -= 2;
  } else if (goalCategory === "lower_rates") {
    if (derogatory || /balance|credit_limit|past_due/i.test(finding.fieldName)) score -= 1;
  } else if (goalCategory === "business_funding" || goalCategory === "employment" || goalCategory === "cleanup") {
    if (derogatory) score -= 2;
  }
  return score;
}

export function buildDeliverables(input: {
  findings: Finding[];
  comparison: ComparisonTable[];
  forensicRecords: ForensicRecord[];
  /** Extracted accounts, for the creditor/last-four lookup (§14 D/F,
   *  S2-24). Findings carry per-bureau account ids; forensic records
   *  are deduped to the first bureau's id, so neither is a safe
   *  lookup key — creditor + last four is (as the card builder
   *  already does). */
  accounts: ExtractedAccount[];
  /** Extracted items, for the §14 B section tables (S2-21). */
  items: ExtractedItem[];
  accountsExamined: number;
  /** §14 A (S2-20): distinct accounts examined per bureau. */
  accountsPerBureau: Record<string, number>;
  derogatoryAccounts: number;
  collectionAccounts: number;
  chargeOffAccounts: number;
  latePaymentAccounts: number;
  publicRecords: number;
  inquiries: number;
  identityTheftConcerns: number;
  /** Consumer's stated goal (I.9) for the §14 F ordering (S2-23). */
  goalCategory?: string | null;
  goalSummary?: string | null;
  auditTrail: AuditDeliverables["auditTrail"];
}): { deliverables: AuditDeliverables; qualityGate: QualityGateResult } {
  const { findings, comparison, forensicRecords } = input;

  const countBy = (key: (f: Finding) => string): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const f of findings) out[key(f)] = (out[key(f)] ?? 0) + 1;
    return out;
  };

  // Creditor / last-four lookup by creditor + last four (S2-24):
  // the account a finding belongs to, resolved through the run's
  // extracted accounts — never through a forensic record's
  // (deduped) accountPermanentId.
  const accountById = new Map(input.accounts.map((a) => [a.permanentId, a]));
  const creditorFor = (f: Finding): { creditor: string; accountLastFour: string | null } => {
    const account = f.accountPermanentId ? accountById.get(f.accountPermanentId) : undefined;
    if (account) return { creditor: account.creditor, accountLastFour: account.accountLastFour };
    // §6.8 comparison findings carry the first bureau's account id,
    // which may not be in the map when the finding's bureau is a
    // later one — fall back to the comparison table.
    const table = comparison.find((t) => t.accountPermanentId === f.accountPermanentId);
    if (table) return { creditor: table.creditor, accountLastFour: table.accountLastFour };
    // Non-account findings (PI/AD/EM/INQ/PR) have no creditor — the
    // register shows "—" (the row already carries the bureau) rather
    // than inventing one (C-m1).
    return { creditor: "—", accountLastFour: "••••" };
  };

  const discrepancyRegister: DiscrepancyRow[] = findings.map((f) => ({
    findingId: f.id,
    bureau: f.bureau,
    creditor: creditorFor(f).creditor,
    accountLastFour: creditorFor(f).accountLastFour,
    finding: `${f.fieldName}: ${f.detail}`,
    tag: f.tag,
    evidence: f.exhibit,
    authorityIds: f.authorityIds,
    class: f.class,
    severity: f.severity,
    confidence: f.confidence,
    remedy: f.remedy,
    narrative:
      f.severity === "Critical" || f.severity === "High"
        ? `What the finding is: ${f.detail} What the data shows: the reported value is "${f.reportedValue}" (${f.bureau}). What the standard requires: the reported field must be accurate, complete, and verifiable under § 1681e(b). The provision: ${f.authorityIds.join(", ") || "none cited"}. Why the remedy is warranted: ${f.confidenceReason}`
        : null,
  }));

  const legalAnalysis: LegalAnalysisRow[] = [...new Set(findings.flatMap((f) => f.authorityIds))].map((id) => {
    const row = LEGAL_AUTHORITIES.find((a) => a.id === id)!;
    const related = findings.filter((f) => f.authorityIds.includes(id));
    // §8 per-use duty and remedy (S2-17): the duty this provision
    // imposes on this recipient for this conduct, and the remedy
    // requested for this use — both taken from the library row and
    // the related findings, never invented.
    const recipients = [...new Set(related.map((f) => f.recipient))].join(", ");
    const remedies = [...new Set(related.map((f) => f.remedy))].join(", ");
    return {
      authorityId: id,
      citation: row.citation,
      summary: row.substance,
      factualBasis: related.map((f) => `${f.bureau}: ${f.fieldName} — ${f.reportedValue}`).join("; "),
      evidence: related.map((f) => f.exhibit).join("; "),
      analysis: `This provision binds ${row.binds}. It is applied here only to the facts listed, and only where those facts support it.`,
      duty: `Duty imposed by ${row.citation} (${row.binds}) on ${recipients}: ${row.substance} For this use — ${related.map((f) => `${f.bureau} ${f.fieldName}`).join("; ")} — the duty requires the recipient to investigate the reported field and correct, delete, or block it where the reporting is inaccurate, incomplete, or unverifiable.`,
      remedyRequested: `Requested remedy for this use: ${remedies}. ${related.some((f) => f.remedy === "Delete") ? "Deletion is requested only where the item is obsolete, not the consumer's, blocked, or cannot be verified; otherwise correction is requested." : "Correction is requested to the value established by the underlying records."}`,
      missingFacts: related.filter((f) => f.needsConfirmation).map((f) => `${f.fieldName} needs §7 confirmation before it can be alleged.`),
      confidence: related.every((f) => f.confidence === "High") ? "High" : related.some((f) => f.confidence === "Low") ? "Low" : "Medium",
    };
  });


  const disputeStrategy: StrategyRow[] = findings
    .filter((f) => f.class !== "No identifiable reporting issue")
    .map((f) => {
      const { recipient, vehicle } = strategyRecipientAndVehicle(f.recipient, f.bureau);
      const row: StrategyRow = {
        accountPermanentId: f.accountPermanentId ?? "—",
        creditor: creditorFor(f).creditor,
        bureau: f.bureau,
        recipient,
        vehicle,
        documentsRequired: ["Report pages showing the finding (exhibits).", "Any statement or payment record establishing the correct value."],
        deadline: "30 days from receipt (§ 1681i(a)(1)); 45 days if the consumer supplies additional relevant information during the 30 days, or after a free annual report (§ 1681j(a)(3)).",
        followUp: "If the response is verified without substance, request the procedure description under § 1681i(a)(7), then follow up with new evidence.",
        blockApplies: f.authorityIds.includes("fcra-1681c-2"),
      };
      return { row, finding: f };
    })
    // §14 F ordered by impact on the consumer's stated goal (S2-23).
    .sort((a, b) => goalImpactScore(a.finding, input.goalCategory) - goalImpactScore(b.finding, input.goalCategory))
    .map(({ row }) => row);

  // §14 H per-document checklists (S2-25): one checklist per
  // document the audit produces, not one static list for the audit.
  const documentationChecklistByDocument: DocumentChecklist[] = [];
  const bureausWithFindings = [...new Set(findings.map((f) => f.bureau))];
  for (const bureau of bureausWithFindings) {
    const bureauFindings = findings.filter((f) => f.bureau === bureau);
    const items: string[] = [
      "Government photo ID — the bureaus require proof of identity before they will process a dispute.",
      "Proof of current address (utility bill, bank statement, or lease, dated within 60 days).",
      `The ${bureau} report pages showing each disputed item (exhibits: ${bureauFindings.map((f) => f.exhibit).join("; ")}).`,
      ...bureauFindings.map((f) => `Supporting evidence for ${f.fieldName} (${f.bureau}): ${f.exhibitCitation ?? f.exhibit} — the statement, payoff or settlement letter, or payment record that establishes the correct value.`),
      "Any prior dispute letters and bureau/furnisher responses for these items.",
    ];
    documentationChecklistByDocument.push({ document: `Doc D — ${bureau} (CRA dispute)`, items });
  }
  if (findings.some((f) => f.recipient === "Furnisher" || f.recipient === "CRA+Furnisher" || f.recipient === "CRA+Collector")) {
    documentationChecklistByDocument.push({
      document: "Doc G — direct furnisher dispute (§ 1022.43)",
      items: [
        "Government photo ID and proof of current address.",
        "The § 1022.43 applicability check as recorded for each furnisher finding.",
        "Documents establishing the furnisher-originated error (statements, payment records).",
        "The furnisher's dispute address as printed on the report or statement.",
      ],
    });
  }
  if (findings.some((f) => f.remedy === "Block")) {
    documentationChecklistByDocument.push({
      document: "Doc I — identity-theft block request (§ 1681c-2)",
      items: [
        "Proof of identity.",
        "FTC Identity Theft Report.",
        "Identification of the information to be blocked.",
        "The consumer's statement that the information does not relate to any transaction by the consumer.",
      ],
    });
  }
  if (findings.some((f) => f.recipient === "Collector")) {
    documentationChecklistByDocument.push({
      document: "Doc H — collector dispute / validation request (§ 1692g)",
      items: [
        "Copy of the validation notice, when one was received (the notice date decides the 30-day window).",
        "The collector's dispute address as shown on the validation notice, report, or statement.",
        "Government photo ID and proof of current address.",
      ],
    });
  }

  const deliverables: AuditDeliverables = {
    executiveSummary: {
      accountsExamined: input.accountsExamined,
      // The one examined count (chain fix round 2): distinct items
      // examined — accounts + inquiries + public records. Both the
      // audit page and the Command Center read this stored number
      // (examinedItemsCount), so the two counts can no longer drift.
      itemsExamined: input.accountsExamined + input.inquiries + input.publicRecords,
      accountsPerBureau: input.accountsPerBureau,
      derogatoryAccounts: input.derogatoryAccounts,
      collectionAccounts: input.collectionAccounts,
      chargeOffAccounts: input.chargeOffAccounts,
      latePaymentAccounts: input.latePaymentAccounts,
      publicRecords: input.publicRecords,
      inquiries: input.inquiries,
      findingsByClass: countBy((f) => f.class),
      findingsBySeverity: countBy((f) => f.severity),
      crossBureauDiscrepancies: comparison.reduce((n, t) => n + t.rows.filter((r) => r.verdict !== "permissible_difference").length, 0),
      identityTheftConcerns: input.identityTheftConcerns,
      itemsNeedingDocumentation: findings.filter((f) => f.needsConfirmation).length,
      findingsPerBureau: countBy((f) => f.bureau),
      recommendedDelete: findings.filter((f) => f.remedy === "Delete").length,
      recommendedCorrect: findings.filter((f) => f.remedy === "Correct").length,
    },
    comparison,
    sectionComparisons: buildSectionComparisons(input.items),
    forensicRecords,
    discrepancyRegister,
    legalAnalysis,
    disputeStrategy,
    documentationChecklist: [
      "Government photo ID — the bureaus require proof of identity before they will process a dispute.",
      "Proof of current address (utility bill, bank statement, or lease, dated within 60 days).",
      "The credit reports themselves (all three bureaus).",
      "Any statements, payoff or settlement letters, or payment records that establish the correct value for a disputed field.",
      "Any prior dispute letters and bureau/furnisher responses.",
      "For identity-theft items: FTC Identity Theft Report and police report, if available.",
    ],
    documentationChecklistByDocument,
    auditTrail: input.auditTrail,
  };

  // ---- §14 quality gate over the deliverables --------------------------
  const failures: string[] = [];
  const text = JSON.stringify(deliverables);
  failures.push(...scanDeliverableText(text));
  for (const f of findings) {
    for (const id of f.authorityIds) {
      const err = validateCitation(id, f.recipient);
      if (err) failures.push(err);
    }
    // Fix round 5, 2026-11-22: per-recipient citation coverage, in
    // code. A finding's authorityIds are a union across its
    // recipient legs, so each leg needs at least one cited
    // authority that binds it, and each cited authority must bind
    // at least one leg — this is the deterministic answer to the
    // question the second-pass model review used to judge (and
    // flip on, run to run). See validateFindingCitations.
    failures.push(...validateFindingCitations(f));
    if (f.class === "Confirmed inaccuracy" || f.class === "Confirmed inconsistency") {
      if (f.needsConfirmation) {
        failures.push(`Finding ${f.id} is classed as confirmed but depends on unconfirmed consumer knowledge.`);
      }
    }
  }
  // A cross-bureau finding must never be classed as a confirmed violation.
  for (const f of findings) {
    if (f.section === "6.8" && (f.class === "Confirmed inaccuracy" || f.class === "Confirmed inconsistency")) {
      failures.push(`Finding ${f.id} (§6.8 cross-bureau) is classed as confirmed — a cross-bureau mismatch is an investigative lead, never a confirmed violation.`);
    }
  }

  return { deliverables, qualityGate: { passed: failures.length === 0, failures } };
}
