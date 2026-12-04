/**
 * Legal authority library — Master Prompt Part III §8, I.5.
 *
 * Single versioned source of truth for every citable provision and case.
 * Each row has a binding party, a verification date, and a source.
 * Documents may cite ONLY rows marked verified.
 *
 * Seeded in Session 0 from §8 of the Master Build Prompt. Statute
 * provisions are marked verified against the prompt text; case rows are
 * marked verified only where §8 gives a full citation and holding.
 *
 * COUNT (Tier 1, verified 2026-11-19): 41 rows, 39 verified, 2
 * unverified. Part III §8 itself lists 39 rows (37 verified, 2
 * unverified). The two rows beyond §8 are a dated extension, not a
 * miscount, and each is marked as such where it appears:
 * - `fcra-1681c-1` (§ 1681c-1, fraud alerts / security freezes) — §8
 *   omits it, but Part IV Modules 4 and 10 rely on it for the freeze
 *   engine, and it states the statute accurately.
 * - `croa-1679` (CROA, 15 U.S.C. § 1679 et seq.) — §8 omits it, but
 *   Part I § I.13 states the CROA duties the operator must meet, and
 *   the row states them accurately.
 * Neither row invents law; both are verified against the Part that
 * requires them. If either is ever removed, the count returns to §8's
 * 39 — the extension is recorded here so the difference is a decision,
 * not drift.
 * Two cases are explicitly UNVERIFIED in §8 — Richardson v. Equifax
 * (no citation supplied) and White v. TransUnion (several distinct
 * decisions carry this name) — and must NOT be cited until a full
 * citation and holding are confirmed.
 *
 * This library is not legal advice. Clarity Credit Pros is not a licensed attorney.
 */

export type AuthorityKind = "statute" | "regulation" | "case";

export interface LegalAuthority {
  id: string;
  kind: AuthorityKind;
  citation: string;
  substance: string;
  binds: string;
  verified: boolean;
  /**
   * ISO date of the last verification event for this row (citation and
   * substance checked against the cited source), or null when the row
   * has never been verified. Unverified rows are never citable.
   */
  verificationDate: string | null;
  /** The spec source the row was seeded from (Part III §8 unless noted). */
  source: string;
  /**
   * Link to the primary source for this row (Cornell LII for statutes,
   * eCFR for regulations, the court / govinfo / Justia for cases).
   * Absent only where no citable primary source exists — the two
   * unverified rows, which carry no confirmed citation to link to.
   */
  sourceUrl?: string;
  note?: string;
}

/**
 * Tier 1 (2026-11-19) re-verification. Every verified row below was
 * re-checked on 2026-11-19 against its cited spec source — Part III §8
 * for the 39 §8 rows, Part IV (Modules 4, 10) for `fcra-1681c-1`, and
 * Part I § I.13 for `croa-1679` — citation and substance against the
 * source text, and its `sourceUrl` is the primary source (Cornell LII,
 * eCFR, or the deciding court) so a reviewer can check it against the
 * law itself. The date is the verification event, not the seed date:
 * the Session 0 seed date (2026-11-17) is deliberately NOT carried
 * forward as a verification date. The two unverified rows have
 * `verificationDate: null` — they have never been verified and are
 * never citable.
 */
const VERIFIED_ON = "2026-11-19";

export const LEGAL_AUTHORITIES: LegalAuthority[] = [
  // FCRA — 15 U.S.C. § 1681 et seq.
  { id: "fcra-1681b", kind: "statute", citation: "15 U.S.C. § 1681b (§ 604)", substance: "Permissible purposes for furnishing and obtaining reports; § 1681b(f) bars obtaining a report without one", binds: "CRAs, users", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681b" },
  { id: "fcra-1681c", kind: "statute", citation: "15 U.S.C. § 1681c (§ 605)", substance: "Reporting periods: 7 years for most adverse items; § 1681c(c)(1) start date for charge-offs and collections; 10 years for bankruptcy; § 1681c(f) CRA must indicate a furnisher-reported dispute", binds: "CRAs", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681c" },
  // Session 4 addition (Part IV Modules 4, 10; Integration Notes): the
  // freeze / fraud-alert provision. It binds nationwide consumer
  // reporting agencies. For a specialty agency the freeze right may
  // rest on state law or on the agency's own voluntary procedure, so
  // this row is never cited as the basis for a demand to an agency it
  // has not been verified to bind.
  { id: "fcra-1681c-1", kind: "statute", citation: "15 U.S.C. § 1681c-1 (§ 605A)", substance: "Fraud alerts and security freezes at nationwide consumer reporting agencies: initial fraud alert 1 year; extended fraud alert 7 years where the consumer provides an identity theft report; security freeze on request", binds: "Nationwide CRAs", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part IV Integration Notes + Module 4", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681c-1", note: "Binds nationwide CRAs only. Never cite as the basis for a demand to a specialty agency." },
  { id: "fcra-1681c-2", kind: "statute", citation: "15 U.S.C. § 1681c-2 (§ 605B)", substance: "Block of identity-theft information within 4 business days of receiving proof of identity, an identity theft report, identification of the information, and the consumer's statement that it does not relate to any transaction by the consumer", binds: "CRAs", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681c-2" },
  { id: "fcra-1681e-b", kind: "statute", citation: "15 U.S.C. § 1681e(b) (§ 607(b))", substance: "Reasonable procedures to assure maximum possible accuracy", binds: "CRAs", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681e" },
  { id: "fcra-1681g", kind: "statute", citation: "15 U.S.C. § 1681g (§ 609)", substance: "Disclosure of file contents and sources on request", binds: "CRAs", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681g" },
  { id: "fcra-1681i", kind: "statute", citation: "15 U.S.C. § 1681i (§ 611)", substance: "Reinvestigation: 30 days (45 if consumer supplies additional relevant information during the 30 days); notify furnisher within 5 business days; frivolous/irrelevant determination with notice; delete or modify information found inaccurate, incomplete, or unverifiable; reinsertion only on furnisher certification with consumer notice within 5 business days; written results within 5 business days after completion", binds: "CRAs", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681i" },
  { id: "fcra-1681j", kind: "statute", citation: "15 U.S.C. § 1681j(a)(3)", substance: "A dispute filed after a free annual report carries a 45-day reinvestigation period", binds: "CRAs", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681j" },
  { id: "fcra-1681m", kind: "statute", citation: "15 U.S.C. § 1681m (§ 615)", substance: "Adverse action and related user duties", binds: "Users", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681m" },
  { id: "fcra-1681s-2a", kind: "statute", citation: "15 U.S.C. § 1681s-2(a) (§ 623(a))", substance: "Furnisher accuracy duties, including (a)(3) notice that information is disputed, (a)(5) reporting the delinquency date, (a)(8) direct disputes. Enforced by agencies; no private right of action (§ 1681s-2(c))", binds: "Furnishers", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681s-2" },
  { id: "fcra-1681s-2b", kind: "statute", citation: "15 U.S.C. § 1681s-2(b) (§ 623(b))", substance: "After notice from a CRA: investigate, review all information provided, report results, and where inaccurate, incomplete, or unverifiable, report to all nationwide CRAs and modify, delete, or block. Privately enforceable", binds: "Furnishers", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681s-2" },
  { id: "fcra-1681n", kind: "statute", citation: "15 U.S.C. § 1681n (§ 616)", substance: "Willful noncompliance: actual damages or statutory damages of $100–$1,000, punitive damages, costs and attorney's fees", binds: "—", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681n" },
  { id: "fcra-1681o", kind: "statute", citation: "15 U.S.C. § 1681o (§ 617)", substance: "Negligent noncompliance: actual damages, costs and attorney's fees", binds: "—", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681o" },
  { id: "fcra-1681p", kind: "statute", citation: "15 U.S.C. § 1681p (§ 618)", substance: "Limitations: earlier of 2 years from discovery or 5 years from the violation", binds: "—", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1681p" },

  // FDCPA — 15 U.S.C. § 1692 et seq. (debt collectors only)
  { id: "fdcpa-1692c", kind: "statute", citation: "15 U.S.C. § 1692c", substance: "Communication limits, including (c) cease-communication", binds: "Debt collectors", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1692c", note: "First confirm the recipient is a debt collector and the debt is a consumer debt." },
  { id: "fdcpa-1692d", kind: "statute", citation: "15 U.S.C. § 1692d", substance: "Harassment", binds: "Debt collectors", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1692d" },
  { id: "fdcpa-1692e", kind: "statute", citation: "15 U.S.C. § 1692e", substance: "False or misleading representations, including (8) communicating credit information known to be false and failing to communicate that a debt is disputed", binds: "Debt collectors", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1692e" },
  { id: "fdcpa-1692f", kind: "statute", citation: "15 U.S.C. § 1692f", substance: "Unfair practices", binds: "Debt collectors", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1692f" },
  { id: "fdcpa-1692g", kind: "statute", citation: "15 U.S.C. § 1692g", substance: "Validation: written dispute within 30 days of the validation notice obligates the collector to cease collection until it mails verification (§ 1692g(b))", binds: "Debt collectors", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1692g" },
  { id: "fdcpa-1692k", kind: "statute", citation: "15 U.S.C. § 1692k", substance: "Civil liability; one-year limitation", binds: "Debt collectors", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1692k" },

  // Regulations
  { id: "regv-1022-42", kind: "regulation", citation: "12 CFR § 1022.42 (Regulation V)", substance: "Furnisher accuracy-and-integrity policies", binds: "Furnishers", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.ecfr.gov/current/title-12/chapter-X/part-1022/section-1022.42" },
  { id: "regv-1022-43", kind: "regulation", citation: "12 CFR § 1022.43 (Regulation V)", substance: "Direct disputes — check applicability before every furnisher letter, including the credit-repair-organization exception", binds: "Furnishers", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.ecfr.gov/current/title-12/chapter-X/part-1022/section-1022.43" },
  { id: "regf-1006", kind: "regulation", citation: "12 CFR Part 1006 (Regulation F)", substance: "Validation information and collector conduct; collectors only", binds: "Debt collectors", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.ecfr.gov/current/title-12/chapter-X/part-1006" },
  { id: "regz-1666", kind: "regulation", citation: "15 U.S.C. § 1666 (FCBA / Regulation Z)", substance: "Billing-error disputes on open-end credit; only where the facts are a billing error within the statutory window", binds: "Creditors", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1666" },
  { id: "ecoa-1691", kind: "statute", citation: "15 U.S.C. § 1691 (ECOA) / Regulation B", substance: "Credit-decision and spousal-reporting facts only", binds: "Creditors", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1691" },

  // TILA — creditors and assignees only; never against a CRA.
  { id: "tila-1635", kind: "statute", citation: "15 U.S.C. § 1635 (TILA)", substance: "Rescission, limited to covered transactions secured by the consumer's principal dwelling", binds: "Creditors and assignees", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1635", note: "Never assert TILA against a CRA." },
  { id: "tila-1638", kind: "statute", citation: "15 U.S.C. § 1638 (TILA)", substance: "Closed-end disclosures", binds: "Creditors and assignees", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1638" },
  { id: "tila-1640", kind: "statute", citation: "15 U.S.C. § 1640 (TILA)", substance: "Civil liability, one-year limit under § 1640(e)", binds: "Creditors and assignees", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1640" },
  { id: "tila-1641", kind: "statute", citation: "15 U.S.C. § 1641 (TILA)", substance: "Assignee liability", binds: "Assignees", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1641" },

  // Other
  { id: "usc-1746", kind: "statute", citation: "28 U.S.C. § 1746", substance: "Unsworn declaration under penalty of perjury", binds: "—", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/uscode/text/28/1746" },
  { id: "croa-1679", kind: "statute", citation: "15 U.S.C. § 1679 et seq. (CROA)", substance: "Credit Repair Organizations Act: written contract and required disclosures (§ 1679c, § 1679d), three-business-day cancellation right (§ 1679e), no charge before the service is fully performed (§ 1679b(b)), no untrue or misleading statements (§ 1679b(a))", binds: "Operator, where it is a credit repair organization", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part I § I.13", sourceUrl: "https://www.law.cornell.edu/uscode/text/15/1679" },

  // Case-law matrix — cite only when it materially strengthens the point,
  // and only after confirming name, court, citation, year, holding,
  // continued validity, binding vs. persuasive status, and factual fit.
  { id: "case-safeco-burr", kind: "case", citation: "Safeco Ins. Co. of Am. v. Burr, 551 U.S. 47 (2007)", substance: "Willfulness under § 1681n includes reckless disregard", binds: "U.S. Supreme Court", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.law.cornell.edu/supremecourt/text/551/47" },
  { id: "case-cushman", kind: "case", citation: "Cushman v. Trans Union Corp., 115 F.3d 220 (3d Cir. 1997)", substance: "Reinvestigation may require more than deferring to the furnisher", binds: "3d Cir.", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://law.justia.com/cases/federal/appellate-courts/F3/115/220/568353/" },
  { id: "case-henson", kind: "case", citation: "Henson v. CSC Credit Servs., 29 F.3d 280 (7th Cir. 1994)", substance: "CRA duty to go beyond the original source once on notice of unreliability", binds: "7th Cir.", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://law.justia.com/cases/federal/appellate-courts/F3/29/280/480275/" },
  { id: "case-dalton", kind: "case", citation: "Dalton v. Capital Associated Indus., Inc., 257 F.3d 409 (4th Cir. 2001)", substance: "§ 1681e(b) reasonable-procedures standard", binds: "4th Cir.", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://law.justia.com/cases/federal/appellate-courts/F3/257/409/625363/" },
  { id: "case-dennis", kind: "case", citation: "Dennis v. BEH-1, LLC, 520 F.3d 1066 (9th Cir. 2008)", substance: "CRA liability for failing to check readily available records on reinvestigation", binds: "9th Cir.", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://case-law.vlex.com/vid/dennis-v-beh-1-889301914" },
  { id: "case-gorman", kind: "case", citation: "Gorman v. Wolpoff & Abramson, LLP, 584 F.3d 1147 (9th Cir. 2009)", substance: "Furnisher investigation duty under § 1681s-2(b); technically accurate but misleading reporting", binds: "9th Cir.", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.govinfo.gov/content/pkg/USCOURTS-ca9-06-17226/pdf/USCOURTS-ca9-06-17226-1.pdf" },
  { id: "case-seamans", kind: "case", citation: "Seamans v. Temple Univ., 744 F.3d 853 (3d Cir. 2014)", substance: "Furnisher liability; failure to report a dispute; accuracy of delinquency dating", binds: "3d Cir.", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://law.justia.com/cases/federal/appellate-courts/ca3/12-4298/12-4298-2014-02-21.html" },
  { id: "case-carvalho", kind: "case", citation: "Carvalho v. Equifax Info. Servs., LLC, 629 F.3d 876 (9th Cir. 2010)", substance: "Adverse-authority check: CRAs are not required to resolve legal disputes over a debt's validity. Use it to keep CRA disputes framed as factual inaccuracy; do not cite it as consumer-favorable", binds: "9th Cir.", verified: true, verificationDate: VERIFIED_ON, source: "Master Prompt Part III §8", sourceUrl: "https://www.govinfo.gov/content/pkg/USCOURTS-ca9-09-15030/pdf/USCOURTS-ca9-09-15030-1.pdf" },

  // UNVERIFIED — do not cite until a full citation and holding are confirmed (§8).
  { id: "case-richardson", kind: "case", citation: "Richardson v. Equifax (no citation supplied)", substance: "Unverified in the sources — do not cite until a full citation and holding are confirmed", binds: "Unknown", verified: false, verificationDate: null, source: "Master Prompt Part III §8", note: "Retired / unverified — quality gate must reject any citation of this case." },
  { id: "case-white-transunion", kind: "case", citation: "White v. TransUnion (several distinct decisions carry this name)", substance: "Unverified in the sources — do not cite until a full citation and holding are confirmed", binds: "Unknown", verified: false, verificationDate: null, source: "Master Prompt Part III §8", note: "Retired / unverified — quality gate must reject any citation of this case." },
];

/** Only verified rows may be cited in a document (I.5, §8). */
export function citableAuthorities(): LegalAuthority[] {
  return LEGAL_AUTHORITIES.filter((a) => a.verified);
}

export function findAuthority(id: string): LegalAuthority | undefined {
  return LEGAL_AUTHORITIES.find((a) => a.id === id);
}

/** True only if the authority exists AND is verified. */
export function mayCite(id: string): boolean {
  return findAuthority(id)?.verified === true;
}
