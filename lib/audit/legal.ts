/**
 * Legal mapping — Master Prompt Part III §8, §2, §14 quality gate.
 *
 * Cite ONLY rows marked verified in the Session 0 legal authority
 * library. Free-text citations are rejected. Unverified rows
 * (Richardson v. Equifax, White v. TransUnion) are never citable.
 * TILA is never asserted against a CRA (reconciliation #7). Nothing
 * from the §2 Retired Claims list may appear in any output.
 */

import { LEGAL_AUTHORITIES, mayCite } from "@/lib/legal/authorities";
import { looksLikeFullAccountNumber, looksLikeFullSsn } from "@/lib/foundation/masking";

/** Retired claims (§2) — never assert any of these. */
export const RETIRED_CLAIMS: { pattern: RegExp; claim: string }[] = [
  { pattern: /cross-bureau mismatch is (automatically )?a violation/i, claim: "A cross-bureau mismatch is automatically a violation." },
  // Tight on purpose: a sentence saying Metro 2 is NOT federal law is
  // correct, not a retired claim — only the bare assertion matches.
  { pattern: /metro 2 is (a )?federal law/i, claim: "Metro 2 is federal law." },
  { pattern: /metro 2 (deviation|non-?compliance) is( by itself)? (an? )?fcra violation/i, claim: "A Metro 2 deviation is by itself an FCRA violation." },
  { pattern: /charge-?off extinguishes the debt/i, claim: "A charge-off extinguishes the debt." },
  { pattern: /charged-?off account may never carry a balance/i, claim: "A charged-off account may never carry a balance." },
  { pattern: /1099-C automatically eliminates/i, claim: "A 1099-C automatically eliminates the debt." },
  { pattern: /debt is invalid because no signed/i, claim: "A debt is invalid because no signed contract was produced." },
  { pattern: /affidavit compels deletion/i, claim: "A consumer affidavit compels deletion." },
  { pattern: /statute of limitations bars credit reporting/i, claim: "An expired statute of limitations bars credit reporting." },
  { pattern: /\bfcpaa\b/i, claim: "\"FCPAA\" — no such statute." },
  { pattern: /red flags rule.*c?a? ?dispute/i, claim: "The FACTA Red Flags Rule as a basis for a CRA dispute." },
  { pattern: /tila against a (credit )?bureau/i, claim: "TILA against a credit bureau." },
  // S3-01 — the remaining §2 retired claims (Session 3, test 6).
  // "High balance / original amount on an installment loan is
  // prohibited" — a bare mention of a high balance is fine; only
  // the prohibition claim matches.
  { pattern: /(high balance|original (loan )?amount).{0,60}\bprohibited\b/i, claim: "High balance / original amount on an installment loan is prohibited." },
  { pattern: /\bprohibited\b.{0,60}(high balance|original (loan )?amount)/i, claim: "High balance / original amount on an installment loan is prohibited." },
  // "An inquiry is unlawful because no account was opened."
  { pattern: /inquiry.{0,60}(unlawful|illegal).{0,60}no account (was )?(ever )?opened/i, claim: "An inquiry is unlawful because no account was opened." },
  { pattern: /no account (was )?(ever )?opened.{0,60}inquiry.{0,60}(unlawful|illegal)/i, claim: "An inquiry is unlawful because no account was opened." },
  // "A stale 'date reported' on a closed account is a violation."
  { pattern: /stale.{0,40}date reported.{0,60}(is a )?violation/i, claim: "A stale 'date reported' on a closed account is a violation." },
  { pattern: /date reported.{0,60}stale.{0,40}violation/i, claim: "A stale 'date reported' on a closed account is a violation." },
  // "Every direct consumer dispute triggers § 1681s-2(b)."
  // (Only notice from a CRA under § 1681i(a)(2) does.)
  { pattern: /every direct (consumer )?dispute.{0,60}triggers.{0,30}1681s-2\(b\)/i, claim: "Every direct consumer dispute triggers § 1681s-2(b)." },
  // "'Any access to my file beyond this dispute is an impermissible
  // purpose.'"
  { pattern: /any access.{0,60}(beyond this dispute|to my file).{0,60}impermissible purpose/i, claim: "'Any access to my file beyond this dispute is an impermissible purpose.'" },
  // "A bureau must certify the accuracy of the remaining file."
  // REQUIREMENT-form only: the letters correctly only *request*
  // written confirmation ("I request written confirmation that the
  // remaining file has been reviewed for accuracy"), which must
  // keep passing. Only must / required-to / duty-to certify matches.
  { pattern: /\b(must|is required to|has (a )?duty to) certify.{0,60}accurac/i, claim: "A bureau must certify the accuracy of the remaining file." },
  { pattern: /certif(y|ication).{0,40}(of )?(the )?(remaining|entire|whole) file.{0,40}(is )?(a )?(statutory )?(requirement|duty|obligation)/i, claim: "A bureau must certify the accuracy of the remaining file." },
  // "'Per violation' multipliers stated as settled law" — a sum
  // demanded per violation. (The damages-sum form is already
  // caught by scanDeliverableText; this is the per-violation form.)
  // A bare "per violation" with no sum is not a demand and does not
  // match; neither does the real § 1681n range stated as a range.
  { pattern: /\$\d[\d,]*(?:\.\d{2})?\s*per violation/i, claim: "'Per violation' multipliers stated as settled law." },
  { pattern: /per violation.{0,40}(damages|owed|entitled|liable).{0,20}\$/i, claim: "'Per violation' multipliers stated as settled law." },
];

/** Invented compliance deadlines (§2): only real statutory periods. */
const INVENTED_DEADLINE_PATTERNS = [
  /\b5-day\b.*compliance/i,
  /\b72-hour\b.*compliance/i,
  /\b15-day\b.*(delet|compliance|remov)/i,
  /delete within 30 days/i,
];

/** Find every retired claim present in a text. Empty means clean. */
export function findRetiredClaims(text: string): string[] {
  const hits: string[] = [];
  for (const { pattern, claim } of RETIRED_CLAIMS) {
    if (pattern.test(text)) hits.push(claim);
  }
  return hits;
}

export function findInventedDeadlines(text: string): string[] {
  const hits: string[] = [];
  for (const re of INVENTED_DEADLINE_PATTERNS) {
    if (re.test(text)) hits.push(`Invented deadline language matching ${re.source}`);
  }
  return hits;
}

/** Authority ids that may be cited for a given finding section/tag. */
export function mapAuthorities(input: {
  section: string;
  tag: string;
  fieldName: string;
  recipient: "CRA" | "Furnisher" | "Collector" | "CRA+Collector" | "CRA+Furnisher";
  /** The account's type as printed (e.g. "Revolving", "Installment"),
   *  for the TILA rule below. */
  accountType?: string | null;
  /** The original creditor, when the account was assigned — the
   *  assignee-liability signal. */
  originalCreditor?: string | null;
}): string[] {
  // Obsolescence of a public record (§6.6, filed_date): the reporting
  // period itself is the whole issue, and the only authority for it
  // is § 1681c. Return it alone — the general CRA accuracy /
  // reinvestigation duties are not also cited for what is purely a
  // reporting-period lead. (fcra-1681c is a verified library row.)
  if (input.section === "6.6" && input.fieldName === "filed_date" && input.tag === "M2-TEMPORAL") {
    return ["fcra-1681c"];
  }
  const ids: string[] = [];
  const add = (id: string) => {
    if (mayCite(id) && !ids.includes(id)) ids.push(id);
  };
  // Accuracy / reinvestigation duties bind the CRA.
  if (input.recipient === "CRA" || input.recipient === "CRA+Collector" || input.recipient === "CRA+Furnisher") {
    add("fcra-1681e-b");
    add("fcra-1681i");
  }
  // Obsolescence.
  if (input.section === "6.3" || input.fieldName === "date_of_first_delinquency") {
    add("fcra-1681c");
  }
  // Furnisher duties.
  if (input.recipient === "Furnisher" || input.recipient === "CRA+Collector" || input.recipient === "CRA+Furnisher") {
    add("fcra-1681s-2a");
    add("fcra-1681s-2b");
    add("regv-1022-43");
  }
  // Inquiries / permissible purpose.
  if (input.section === "6.5") add("fcra-1681b");
  // Collections / validation.
  if (input.recipient === "Collector") {
    add("fdcpa-1692g");
    add("fdcpa-1692e");
  }
  // Identity theft / block.
  if (input.section === "6.1" && /identity/i.test(input.fieldName)) {
    add("fcra-1681c-2");
  }
  // TILA (§11.3 E, S3-06): TILA binds creditors and assignees on
  // consumer credit only — never a CRA. A finding gets a TILA
  // authority only when it is about a credit account's own terms
  // (balance, amount, payment, limit, or terms/disclosures) — the
  // facts that support a TILA argument against the creditor or
  // assignee — AND the finding is routed to the furnisher as well
  // as the bureau (recipient "CRA+Furnisher" / "Furnisher"): the
  // audit gate rejects any tila-* authority on a plain-"CRA"
  // finding, because TILA is never asserted against a CRA. A
  // finding about an assigned account (original creditor recorded)
  // also carries assignee liability (§ 1641). TILA is never added
  // for inquiries, personal information, public records,
  // non-credit-account findings, or §6.8 cross-bureau leads (a
  // mismatch between bureaus is an investigative lead about the
  // bureaus' records, not a disclosure defect by the creditor),
  // and it is never cited against the bureau: Doc E addresses the
  // TILA arguments to the creditor / assignee only (the gate
  // validates tila-* rows against the creditor for letter E).
  const termsField = /balance|past_due|scheduled_?payment|payment_?amount|high_?credit|credit_?limit|terms|disclosure|original_?balance|charge_?off_?amount/i.test(input.fieldName);
  const isCreditAccount =
    typeof input.accountType === "string" &&
    /revolv|installment|credit ?card|mortgage|auto|student|personal|line of credit|open-?end|closed-?end/i.test(input.accountType);
  const tilaRecipient = input.recipient === "CRA+Furnisher" || input.recipient === "Furnisher";
  // Non-account sections never carry TILA: §6.1 personal
  // information, §6.5 inquiries, §6.6 public records, and §6.8
  // cross-bureau leads are not about a creditor's disclosures.
  const accountSection = !["6.1", "6.5", "6.6", "6.8"].includes(input.section);
  if (termsField && isCreditAccount && tilaRecipient && accountSection) add("tila-1638");
  if (termsField && input.originalCreditor && input.originalCreditor.trim().length > 0 && tilaRecipient && accountSection) add("tila-1641");
  // Dispute notation.
  if (input.fieldName === "dispute_notation") add("fcra-1681s-2a");
  return ids;
}

/**
 * Validate a citation. Returns an error string, or null when the
 * citation is a verified library row. Free-text citations, unverified
 * rows, and TILA-against-a-CRA are all rejected.
 */
export function validateCitation(authorityId: string, recipient: string): string | null {
  const row = LEGAL_AUTHORITIES.find((a) => a.id === authorityId);
  if (!row) return `Unknown authority "${authorityId}" — free-text citations are rejected. Cite only verified rows from the legal authority library.`;
  if (!row.verified) return `"${row.citation}" is unverified and must never be cited until a full citation and holding are confirmed.`;
  if (recipient === "CRA" && row.id.startsWith("tila-")) {
    return `TILA (${row.citation}) binds creditors and assignees only — it is never asserted against a CRA.`;
  }
  return null;
}

/** One leg of a finding's recipient (§9): a finding addressed to
 *  "CRA+Collector" has a CRA leg and a Collector leg, each with its
 *  own supporting citations. */
export type RecipientLeg = "CRA" | "Furnisher" | "Collector";

/** The recipient legs of a finding's §9 recipient. */
export function recipientLegs(recipient: string): RecipientLeg[] | null {
  switch (recipient) {
    case "CRA":
      return ["CRA"];
    case "Furnisher":
      return ["Furnisher"];
    case "Collector":
      return ["Collector"];
    case "CRA+Collector":
      return ["CRA", "Collector"];
    case "CRA+Furnisher":
      return ["CRA", "Furnisher"];
    default:
      return null;
  }
}

/**
 * Which recipient legs a library row's `binds` value covers.
 * The `binds` field also carries court names for case rows
 * ("9th Cir.", "U.S. Supreme Court") and "—" for provisions
 * that impose no party duty (damages §§ 1681n/1681o, limitations
 * § 1681p) — none of those cover a dispute leg.
 *
 * - "CRAs" / "Nationwide CRAs" cover the CRA leg.
 * - "Furnishers" cover the Furnisher leg AND the Collector leg:
 *   the collector leg of a CRA+Collector finding is addressed
 *   "as furnisher" — a direct furnisher dispute where § 1022.43
 *   applies (see strategyRecipientAndVehicle) — so the furnisher
 *   duties (§§ 1681s-2(a)/(b), Reg V § 1022.43) are its support.
 * - "Debt collectors" cover the Collector leg.
 * - "Creditors" / "Creditors and assignees" / "Assignees" cover
 *   the Furnisher leg: the furnisher is the creditor (or its
 *   assignee), and TILA is only ever added for CRA+Furnisher /
 *   Furnisher recipients (mapAuthorities).
 */
export function bindsCoversLeg(binds: string, leg: RecipientLeg): boolean {
  const parts = binds.split(",").map((p) => p.trim().toLowerCase());
  switch (leg) {
    case "CRA":
      return parts.includes("cras") || parts.includes("nationwide cras");
    case "Furnisher":
      return (
        parts.includes("furnishers") ||
        parts.includes("creditors") ||
        parts.includes("creditors and assignees") ||
        parts.includes("assignees")
      );
    case "Collector":
      return parts.includes("furnishers") || parts.includes("debt collectors");
  }
}

/**
 * Per-recipient citation coverage for one finding (§14, fix round 5,
 * 2026-11-22). A finding's authorityIds are a UNION across its
 * recipient legs — mapAuthorities adds the CRA duties (§§ 1681e(b),
 * 1681i) for the CRA leg and the furnisher duties (§§ 1681s-2(a)/(b),
 * Reg V § 1022.43) for the furnisher/collector leg — so the §14
 * rule ("each provision exists, is current, and binds this
 * recipient"; "recipient's duties not confused with another
 * party's") is a per-recipient rule, not a per-citation-must-bind-
 * every-leg rule. A citation that binds only one leg is correct
 * as long as every leg has at least one supporting citation.
 * Two failures are reported:
 * (a) a leg with no cited authority that binds it;
 * (b) a cited authority that binds no leg of this finding at all
 *     (e.g. § 1681i on a pure-Collector finding, or a damages
 *     provision such as § 1681n on any finding).
 * Unknown/unverified rows are skipped here — validateCitation
 * already rejects them — and only verified rows count as cover.
 */
export function validateFindingCitations(finding: {
  id: string;
  recipient: string;
  authorityIds: string[];
}): string[] {
  const failures: string[] = [];
  const legs = recipientLegs(finding.recipient);
  if (!legs) {
    return [`Finding ${finding.id} has unknown recipient "${finding.recipient}" — no citation can be checked against it.`];
  }
  const cited = finding.authorityIds.map((id) => ({
    id,
    row: LEGAL_AUTHORITIES.find((a) => a.id === id),
  }));
  for (const leg of legs) {
    const covered = cited.some((c) => c.row?.verified && bindsCoversLeg(c.row.binds, leg));
    if (!covered) {
      failures.push(
        `Finding ${finding.id}: no cited authority binds the ${leg} recipient — the ${leg} leg of this ${finding.recipient} finding has no supporting citation.`,
      );
    }
  }
  for (const { id, row } of cited) {
    if (!row || !row.verified) continue; // validateCitation rejects these already.
    if (!legs.some((leg) => bindsCoversLeg(row.binds, leg))) {
      failures.push(
        `Finding ${finding.id}: ${row.citation} binds ${row.binds} and does not bind any recipient of this finding (${finding.recipient}).`,
      );
    }
  }
  return failures;
}

/**
 * Quality-gate text scan (§14) for one deliverable text. Returns every
 * failure; empty means the text passes. Checks: retired claims,
 * invented deadlines, full SSN, unmasked account number, guarantee
 * language, damages sums.
 */
export function scanDeliverableText(text: string): string[] {
  const failures: string[] = [];
  for (const claim of findRetiredClaims(text)) {
    failures.push(`Retired claim present: ${claim}`);
  }
  failures.push(...findInventedDeadlines(text));
  if (looksLikeFullSsn(text)) failures.push("Full SSN present — only the last four may appear.");
  if (looksLikeFullAccountNumber(text)) failures.push("Unmasked account number present — mask to the last four.");
  if (/guarantee(d)? (deletion|removal|a higher score)/i.test(text)) {
    failures.push("Guarantee language present — never guarantee deletion, score increases, or outcomes.");
  }
  if (/\$\d[\d,]*\s*(in )?(statutory )?damages/i.test(text)) {
    failures.push("Damages sum demanded — statutory damages are never demanded as a sum owed in a dispute document.");
  }
  return failures;
}
