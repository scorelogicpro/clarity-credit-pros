/**
 * §14 quality gate for dispute documents — Master Prompt Part III §14,
 * §2, §8, §11.1; exit tests 6, 7, 8.
 *
 * Runs on EVERY document before delivery. A failure blocks delivery
 * and names the failure — the document is never delivered as if it
 * passed. Checks, in order:
 *
 * Factual: account numbers, dates, balances match the report exactly
 *   (checked against the stored finding/forensic record) · every
 *   statement supported by the report or a confirmed fact ·
 *   unconfirmed allegations excluded · only this recipient's items
 *   included.
 * Legal: each provision exists, is current, and binds this recipient
 *   (verified library rows only) · deadlines stated correctly ·
 *   Metro 2® framed as an industry standard · each remedy one the law
 *   makes available · nothing from the Retired Claims list appears.
 * Writing: specific to the account · names the actual defect · one
 *   clear remedy per item · no guarantee, no damages sum, no full SSN,
 *   no unmasked account number · no placeholders beyond the permitted
 *   blanks (signature, date signed, tracking fields, notary jurat).
 * Mail-ready: identity enclosures present, or the document is marked
 *   DRAFT — NOT MAIL-READY (test 7 — a readiness state, not a gate
 *   failure: the letter is still delivered to the consumer, marked).
 * Furnisher letters: a recorded § 1022.43 check with applicable=true
 *   is required (test 8).
 */

import { scanDeliverableText, validateCitation } from "@/lib/audit/legal";
import { looksLikeFullAccountNumber, looksLikeFullSsn } from "@/lib/foundation/masking";
import type { Finding } from "@/lib/audit/types";
import type { DisputeDocument, FurnisherCheck, QualityGateResult } from "./types";

/**
 * Find unmasked account numbers embedded in prose. The Session 2
 * scan checks the whole text (anchored), which cannot see a number
 * buried in a letter. Here, dates (YYYY-MM-DD), phone numbers, the
 * masked-SSN line, and short numeric references (statute numbers,
 * ZIP codes, dollar amounts) are stripped first; what remains is a
 * run of 10 or more digits, allowing spaces or hyphens between them
 * — the shape of a real account number, never a legitimate value in
 * a dispute letter (account numbers appear masked to the last four).
 * Phones are stripped in every form the letter can print: the US
 * dashed / spaced / parenthesised forms, and international numbers
 * in E.164 form — a leading "+" with a country code and 7–15 digits
 * in total, with digits optionally separated by spaces, dots,
 * hyphens, or parentheses (C-m6). The strip is phone-shaped only:
 * the trailing lookahead refuses a run that continues past 15
 * digits, so a 16+-digit run after "+" is left whole for the scan
 * below — the gate stays fail-closed, and a genuine
 * account-number-shaped run is still caught.
 */
export function findUnmaskedAccountNumbers(text: string): string[] {
  let scrubbed = text
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(/•{3}-•{2}-\d{4}/g, " ")
    .replace(/\+\d(?:[\s().-]*\d){6,14}(?![\s().-]*\d)/g, " ")
    .replace(/\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, " ");
  const hits: string[] = [];
  // Nine groups plus the final digit: a run of 10 or more digits in
  // total. (The old `{10,}` bound needed 11 — one digit short of the
  // documented 10-digit rule — so an exactly-10-digit account number
  // slipped through. C-m6, fail-closed.)
  for (const m of scrubbed.matchAll(/(?:\d[\s-]?){9,}\d/g)) {
    const digits = m[0].replace(/\D/g, "");
    if (digits.length >= 10) hits.push(m[0].trim());
  }
  return [...new Set(hits)];
}

export interface GateContext {
  /** Findings the document is built from, as stored by the audit. */
  findings: Finding[];
  /** Findings the confirmation set marked disputable (ready or
   *  confirmed). Anything else is an unconfirmed allegation. */
  disputableFindingIds: Set<string>;
  /** Recorded § 1022.43 check, for furnisher letters only. */
  furnisherCheck?: FurnisherCheck | null;
}

/** Permitted blanks (§11.1): signature, date signed, tracking
 *  fields, and the notary jurat. Any other bracketed placeholder
 *  fails the gate. */
const PERMITTED_BLANKS = [
  "signature",
  "printed name",
  "date signed",
  "tracking number",
  "date mailed",
  "delivery confirmed",
  "return receipt received",
  "notary",
  "state",
  "county",
  "jurat",
];

export function runDocumentQualityGate(
  doc: Omit<DisputeDocument, "qualityGate" | "readiness"> & { qualityGate?: QualityGateResult; readiness?: DisputeDocument["readiness"] },
  ctx: GateContext,
): { gate: QualityGateResult; readiness: DisputeDocument["readiness"] } {
  const failures: string[] = [];

  // --- Factual: only this recipient's items, only disputable items.
  for (const findingId of doc.findingIds) {
    const finding = ctx.findings.find((f) => f.id === findingId);
    if (!finding) {
      failures.push(`Finding ${findingId} is not in the stored audit — the document cites an item with no stored record.`);
      continue;
    }
    if (doc.bureau !== null && finding.bureau !== doc.bureau) {
      failures.push(`Finding ${findingId} belongs to ${finding.bureau}, not to this letter's recipient ${doc.bureau} — another recipient's item must never appear in a letter.`);
    }
    if (!ctx.disputableFindingIds.has(findingId)) {
      failures.push(`Finding ${findingId} is not confirmed or ready on the record — an unconfirmed allegation must never be drafted as a dispute.`);
    }
    // P0-7 / C-M4: defence in depth — an "Unsupported allegation"
    // finding fails the gate even if it somehow reached the
    // disputable set. The "never alleged" guarantee is enforced
    // here as well as in cardIsDisputable and drafting.
    if (finding.class === "Unsupported allegation") {
      failures.push(`Finding ${findingId} is recorded as an unsupported allegation — the consumer could not support it with evidence, so it must never be drafted as a dispute.`);
    }
    // Reported values in the body must match the stored finding.
    if (!doc.body.includes(finding.reportedValue)) {
      failures.push(`Finding ${findingId}: the reported value "${finding.reportedValue}" does not appear verbatim in the letter — account numbers, dates, and balances must match the report exactly.`);
    }
  }

  // --- Text scan: retired claims, invented deadlines, full SSN,
  // unmasked account number, guarantee language, damages sums.
  failures.push(...scanDeliverableText(doc.body));
  if (looksLikeFullSsn(doc.body)) failures.push("Full SSN present — only the last four may appear.");
  if (looksLikeFullAccountNumber(doc.body)) failures.push("Unmasked account number present — mask to the last four.");
  for (const hit of findUnmaskedAccountNumbers(doc.body)) {
    failures.push(`Unmasked account number present ("${hit}") — mask to the last four.`);
  }

  // --- Legal: citations must be verified library rows that bind
  // this recipient. TILA is never asserted against a CRA — but in
  // Doc E the TILA arguments are addressed to the creditor/assignee
  // (with a cc line), so TILA rows are validated against the
  // creditor, not the bureau.
  const recipientLabel = doc.recipientType === "CRA" ? "CRA" : doc.recipientType;
  for (const authorityId of doc.authorityIds) {
    const binds = doc.letter === "E" && authorityId.startsWith("tila-") ? "Creditor" : recipientLabel;
    const err = validateCitation(authorityId, binds);
    if (err) failures.push(err);
  }
  // Any citation-looking text in the body must be one of the listed
  // authority rows for this document — free-text citations fail.
  const SECTION_FOR_ID: Record<string, string> = {
    "fcra-1681b": "1681b", "fcra-1681c": "1681c", "fcra-1681c-2": "1681c-2",
    "fcra-1681e-b": "1681e", "fcra-1681g": "1681g", "fcra-1681i": "1681i",
    "fcra-1681j": "1681j", "fcra-1681m": "1681m", "fcra-1681s-2a": "1681s-2",
    "fcra-1681s-2b": "1681s-2", "fcra-1681n": "1681n", "fcra-1681o": "1681o",
    "fcra-1681p": "1681p",
    "fdcpa-1692c": "1692c", "fdcpa-1692d": "1692d", "fdcpa-1692e": "1692e",
    "fdcpa-1692f": "1692f", "fdcpa-1692g": "1692g", "fdcpa-1692k": "1692k",
    "tila-1635": "1635", "tila-1638": "1638", "tila-1640": "1640", "tila-1641": "1641",
  };
  const allowedSections = new Set(doc.authorityIds.map((id) => SECTION_FOR_ID[id]).filter(Boolean));
  for (const m of doc.body.matchAll(/15 U\.S\.C\. § ([\d\w.-]+)/g)) {
    // The capture class includes ".", so a citation at the end of a
    // sentence arrives with a trailing period — strip it.
    const cited = m[1].replace(/[^0-9a-z-]+$/i, "");
    // 28 U.S.C. § 1746 in an affidavit (Doc C) is the one non-library
    // cite the spec permits (§11.3 C).
    if (doc.letter === "C" && cited === "1746") continue;
    if (!allowedSections.has(cited)) {
      failures.push(`Free-text citation "15 U.S.C. § ${cited}" in the letter body — cite only verified rows from the legal authority library.`);
    }
  }

  // --- Writing: no placeholders beyond the permitted blanks.
  for (const m of doc.body.matchAll(/\[([^\]]+)\]/g)) {
    const blank = m[1].trim().toLowerCase();
    if (!PERMITTED_BLANKS.some((p) => blank.includes(p))) {
      failures.push(`Unpermitted placeholder "[${m[1]}]" in the letter — the only blanks permitted are signature, date signed, tracking fields, and the notary jurat.`);
    }
  }
  // --- Recipient address: a letter that is mailed must be addressed
  // to a real postal address (§11.1 — the dispute address shown on
  // the report, statement, or notice). A placeholder string such as
  // "Address shown on the validation notice" is not an address and
  // fails the gate, even though it carries no brackets. A postal
  // address has a street/box number and a city/state or ZIP. The
  // affidavit (Doc C) is enclosed with the dispute package, not
  // mailed alone, so its "See the accompanying dispute letter"
  // recipient line is exempt. Complaints (Docs F and K) are filed
  // through the regulator's own portal, not mailed — they carry no
  // postal recipient address and are exempt here; no address is
  // ever invented for them.
  if (doc.letter !== "C" && doc.letter !== "F" && doc.letter !== "K") {
    const address = doc.recipientAddress ?? "";
    const looksLikePostalAddress =
      /\d/.test(address) && (/,/.test(address) || /\b\d{5}(-\d{4})?\b/.test(address));
    const placeholderPhrasing = /address shown on|see the accompanying|shown on the|to be confirmed|\btbc\b/i.test(address);
    if (placeholderPhrasing || !looksLikePostalAddress) {
      failures.push(`Recipient address "${address}" is not a postal address — use the dispute address shown on the report, statement, or notice (§11.1). If none is in the record, list the address as an open item and hold the letter; never fabricate one.`);
    }
  }
  if (/guarantee/i.test(doc.body) && !/no one can (honestly )?guarantee/i.test(doc.body)) {
    failures.push("Guarantee language present — never guarantee deletion, score increases, or outcomes.");
  }

  // --- Furnisher letters: the § 1022.43 check must be recorded
  // and applicable (test 8).
  if (doc.letter === "G") {
    if (!ctx.furnisherCheck) {
      failures.push("No § 1022.43 applicability check is recorded for this furnisher letter — a furnisher letter is not produced until the check is recorded.");
    } else if (!ctx.furnisherCheck.applicable) {
      failures.push(`The recorded § 1022.43 check does not apply: ${ctx.furnisherCheck.reasons.join(" ")}`);
    } else if (ctx.furnisherCheck.findingId !== doc.findingIds[0]) {
      failures.push("The recorded § 1022.43 check is for a different finding than this letter disputes.");
    }
  }

  // --- Identity-theft block letters: the four § 1681c-2 elements
  // must be in hand (test 16 regression).
  if (doc.letter === "I" && !doc.body.includes("identity theft report")) {
    failures.push("Identity-theft block request without the identity theft report identified — the § 1681c-2 elements must be in hand.");
  }

  const gate: QualityGateResult = { passed: failures.length === 0, failures };

  // --- Mail-ready: identity enclosures. Missing enclosures do not
  // fail the gate — the letter is delivered to the consumer marked
  // DRAFT — NOT MAIL-READY (test 7), and it cannot be sent (test 27).
  const readiness: DisputeDocument["readiness"] = !gate.passed
    ? "GATE-BLOCKED"
    : doc.hasIdentityEnclosures
      ? "MAIL-READY"
      : "DRAFT — NOT MAIL-READY: identity enclosures outstanding";

  return { gate, readiness };
}
