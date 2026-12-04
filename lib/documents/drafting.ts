/**
 * Drafting — Master Prompt Part III §9, §10, §11; VI.4 review;
 * exit tests 5, 7, 8.
 *
 * Deterministic drafting from the stored finding + forensic record +
 * verified authority only. No model output is simulated (see
 * model.ts — Anthropic NOT_CONFIGURED). Every letter is in the
 * consumer's first person, signed by the consumer, sent from the
 * consumer's address — no company branding, no template markers, no
 * third-party return address (§9 sender rule).
 *
 * Only disputable findings are drafted: face-of-report items (ready
 * on the record alone) and knowledge items the consumer confirmed.
 * Unanswered and "Not sure" items are held out of every document
 * (test 5). One letter per bureau per document type, containing only
 * that bureau's items (§11).
 */

import { accountNumberPhrase } from "@/lib/audit/account-number";
import { createHash } from "crypto";
import { LEGAL_AUTHORITIES, mayCite } from "@/lib/legal/authorities";
import type { AccountInput, AuditRun, Bureau, Finding } from "@/lib/audit/types";
import { BUREAU_ADDRESSES } from "./bureau-addresses";
export { BUREAU_ADDRESSES } from "./bureau-addresses";
import { cardIsDisputable } from "./confirmation";
import { DEMO_CONSUMER_ID, DEMO_SAMPLE_STAMP } from "./mode";
import { runDocumentQualityGate } from "./quality";
import { repeatDisputeBlocked } from "./responses";
import type {
  ConsumerProfile,
  ConfirmationSet,
  DisputeDocument,
  DocumentLetter,
  FurnisherCheck,
  IdentityTheftAnswers,
} from "./types";
import { DOCUMENT_TITLES, identityTheftElementsComplete } from "./types";
import { cycleCap, CYCLE_TWO_REASON } from "@/lib/audit/forensic-v2/cycle";

export interface IdentityEnclosures {
  photoId: boolean;
  proofOfAddress: boolean;
}

export function missingEnclosureNames(e: IdentityEnclosures): string[] {
  const out: string[] = [];
  if (!e.photoId) out.push("government-issued photo ID");
  if (!e.proofOfAddress) out.push("proof of current address");
  return out;
}

function dateWrittenOut(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

function maskedAccount(lastFour: string): string {
  return `•••• ${lastFour}`;
}

function citationText(authorityId: string): string {
  return LEGAL_AUTHORITIES.find((a) => a.id === authorityId)?.citation ?? authorityId;
}

/** The consumer-confirmed fact for one card, in first person. */
export function confirmedFactSentence(card: {
  question: string;
  answer: string | null;
  pickedValue: string | null;
  defect: string;
}): string | null {
  return factSentenceForQuestion(card.question, card.answer, card.pickedValue);
}

/** One fact sentence for one answered §7 question (S3-03). The
 *  primary question uses the card's top-level answer; supplementary
 *  questions use their own answers. A "yes" to "Previously
 *  disputed?" or "Documents available?" is a fact about the
 *  dispute's history, not a new allegation. */
export function factSentenceForQuestion(question: string, answer: string | null, pickedValue?: string | null): string | null {
  if (answer === null || answer === "not_sure" || answer === "ready") return null;
  if (question === "Is this account yours?" && answer === "no") {
    return "This account is not mine. I did not open it, and it does not relate to any transaction by me.";
  }
  if (question === "Did you open it?" && answer === "no") {
    return "I did not open this account, and it does not relate to any transaction by me.";
  }
  if (question === "Is the balance accurate?" && answer === "no") {
    return "The balance reported for this account is not accurate.";
  }
  if (question === "Was this payment late?" && answer === "no") {
    return "The payment reported as late was not late.";
  }
  if (question === "Were the reported late payments late?" && answer === "no") {
    return "The payments reported as late were not late.";
  }
  if (question === "Has it been paid, settled, or discharged?" && answer === "yes") {
    return "This account has been paid, settled, or discharged.";
  }
  if (question === "Did you apply with this company?" && answer === "no") {
    return "I did not apply with this company and I did not authorize this inquiry.";
  }
  if (question === "Previously disputed?" && answer === "yes") {
    return "I previously disputed this item.";
  }
  if (question === "Response received?" && answer === "yes") {
    return "I received a response to my earlier dispute of this item.";
  }
  if (question === "Documents available?" && answer === "yes") {
    return "I have documents that support this dispute.";
  }
  if (question.startsWith("Which is the correct") && answer === "yes" && pickedValue) {
    return `The correct value is: ${pickedValue}.`;
  }
  return null;
}

/** Every consumer-confirmed fact sentence for a card: the primary
 *  answer plus every answered supplementary §7 question (S3-03).
 *  Deduplicated, in question order. */
export function confirmedFactSentences(card: {
  question: string;
  answer: string | null;
  pickedValue: string | null;
  defect: string;
  questions?: { question: string; answer: string | null }[];
}): string[] {
  const out: string[] = [];
  const push = (s: string | null) => {
    if (s && !out.includes(s)) out.push(s);
  };
  push(confirmedFactSentence(card));
  for (const q of card.questions ?? []) {
    if (q.question === card.question) continue;
    push(factSentenceForQuestion(q.question, q.answer));
  }
  return out;
}

function remedySentence(finding: Finding, remedyOverride?: string): string {
  if (remedyOverride) return remedyOverride;
  switch (finding.remedy) {
    case "Delete":
      return "Delete this item from my file.";
    case "Correct":
      return finding.correctedValue
        ? `Correct this item to: ${finding.correctedValue}.`
        : "Correct this item to the accurate value established by your reinvestigation.";
    case "Block":
      return "Block this information from my file.";
    case "Mark disputed":
      return "Mark this item as disputed on my file.";
    default:
      return "Investigate this item, and if it cannot be verified, delete it under 15 U.S.C. § 1681i(a)(5)(A).";
  }
}

/** §11.2 DATA-ELEMENT REVIEW (S3-05): status · payment rating ·
 *  responsibility · DOFD · balance · past due · high credit ·
 *  payment amount · date reported · special comment — each
 *  "consistent" or "inconsistent — [reason]". Only elements the
 *  report shows are listed. An element is inconsistent when the
 *  finding is about that element, or when the account's own values
 *  contradict each other on it (e.g. past due above the balance,
 *  a DOFD later than the last payment). Nothing here invents a
 *  value: every element comes from the account input as printed. */
export function dataElementReview(finding: Finding, account: AccountInput | null | undefined): string | null {
  if (!account) return null;
  const field = finding.fieldName;
  const detail = finding.detail;
  // The finding is "about" an element when its field name names
  // that element. The detail is free text and often mentions other
  // fields in passing, so it is never used to mark an element
  // inconsistent — only the field name and the account's own values
  // decide.
  const about = (re: RegExp): boolean => re.test(field);
  const entries: string[] = [];
  const add = (label: string, shown: boolean, inconsistentReason: string | null) => {
    if (!shown) return;
    entries.push(inconsistentReason ? `${label}: inconsistent — ${inconsistentReason}` : `${label}: consistent`);
  };
  const statusText = `${account.status ?? ""} ${account.paymentStatus ?? ""}`.trim();
  add(
    "status",
    statusText.length > 0,
    about(/status|payment_status/i)
      ? detail
      : /current/i.test(statusText) && (account.pastDue ?? 0) > 0
        ? "the status is current but a past-due amount is reported"
        : null,
  );
  add(
    "payment rating",
    typeof account.paymentRating === "string" && account.paymentRating.length > 0,
    about(/payment_?rating|payment_?status|payment_?history|late/i) ? detail : null,
  );
  add(
    "responsibility",
    typeof account.responsibility === "string" && account.responsibility.length > 0,
    about(/responsibility|authorized.?user|ecoA/i)
      ? detail
      : /authorized_user/i.test(account.responsibility ?? "") && /late/i.test(detail)
        ? "an authorized user is reported with late payments"
        : null,
  );
  add(
    "DOFD",
    typeof account.dofd === "string" && account.dofd.length > 0,
    about(/dofd|date_of_first_delinquency|first delinquency/i)
      ? detail
      : account.dofd && account.dateOfLastPayment && account.dofd > account.dateOfLastPayment
        ? `the date of first delinquency (${account.dofd}) is later than the last payment (${account.dateOfLastPayment})`
        : account.dofd && account.dateOpened && account.dofd < account.dateOpened
          ? `the date of first delinquency (${account.dofd}) is before the account was opened (${account.dateOpened})`
          : null,
  );
  add(
    "balance",
    typeof account.balance === "number",
    about(/^balance$|balance/i)
      ? detail
      : account.balance !== null && account.balance !== undefined && account.pastDue !== null && account.pastDue !== undefined && account.pastDue > account.balance
        ? `the past-due amount (${account.pastDue}) is greater than the balance (${account.balance})`
        : /sold|transferred|paid/i.test(account.ownership ?? "") && (account.balance ?? 0) > 0
          ? `a balance of ${account.balance} is reported on an account shown as ${account.ownership}`
          : null,
  );
  add(
    "past due",
    typeof account.pastDue === "number",
    about(/past_?due/i)
      ? detail
      : account.pastDue !== null && account.pastDue !== undefined && account.balance !== null && account.balance !== undefined && account.pastDue > account.balance
        ? `the past-due amount (${account.pastDue}) is greater than the balance (${account.balance})`
        : (account.pastDue ?? 0) > 0 && /current/i.test(statusText)
          ? "a past-due amount is reported while the status is current"
          : null,
  );
  add(
    "high credit",
    typeof account.highCredit === "number",
    about(/high_?credit|credit_?limit/i)
      ? detail
      : account.creditLimit !== null && account.creditLimit !== undefined && account.balance !== null && account.balance !== undefined && account.balance > account.creditLimit
        ? `the balance (${account.balance}) exceeds the credit limit (${account.creditLimit})`
        : null,
  );
  add(
    "payment amount",
    typeof account.scheduledPayment === "number",
    about(/scheduled_?payment|payment_?amount/i) ? detail : null,
  );
  add(
    "date reported",
    typeof account.dateReported === "string" && account.dateReported.length > 0,
    about(/date_?reported/i) ? detail : null,
  );
  const comment = account.specialComment ?? account.remarks ?? "";
  add(
    "special comment",
    comment.length > 0,
    about(/special_?comment|remarks|compliance_?condition/i) ? detail : null,
  );
  if (entries.length === 0) return null;
  return `DATA-ELEMENT REVIEW: ${entries.join(" · ")}`;
}

/** A stored field name as plain words: "date_of_first_delinquency"
 *  → "Date of first delinquency". */
export function fieldLabel(name: string): string {
  const words = name.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return words.length > 0 ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

/** Money as printed in a letter: "$1,284" / "$1,284.50". */
function letterMoney(n: number | null | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "Not reported";
  const cents = Math.round(n * 100) % 100 !== 0;
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 })}`;
}

function letterText(v: string | null | undefined): string {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : "Not reported";
}

/** §11.2 item identification: "ITEM [AC-##] — [Creditor] — Acct ending
 *  [####]" and "Reported by [Bureau]: type / status / balance / past
 *  due / opened / closed / DOFD / last reported", from the stored
 *  extraction for this bureau. Values are printed exactly as
 *  extracted; anything the report left blank prints "Not reported".
 *  Findings with no account (personal information, inquiries) name
 *  the reported item instead. */
export function itemIdentification(finding: Finding, account?: AccountInput | null): string[] {
  if (!account) {
    return [`ITEM ${finding.itemPermanentId} — ${fieldLabel(finding.fieldName)}: ${finding.reportedValue}`, `Exhibit: ${finding.exhibit}`];
  }
  const number = accountNumberPhrase(account) ?? "Account number not reported";
  const lines = [
    `ITEM ${finding.itemPermanentId} — ${account.creditor} — ${number}`,
  ];
  if (account.originalCreditor && account.originalCreditor.trim().length > 0 && account.originalCreditor.trim() !== account.creditor) {
    lines.push(`Original creditor: ${account.originalCreditor.trim()}`);
  }
  lines.push(
    `Reported by ${finding.bureau}: type ${letterText(account.accountType)} / status ${letterText(account.status)} / balance ${letterMoney(account.balance)} / past due ${letterMoney(account.pastDue)} / opened ${letterText(account.dateOpened)} / closed ${letterText(account.dateClosed)} / DOFD ${letterText(account.dofd)} / last reported ${letterText(account.dateReported)}`,
    `Exhibit: ${finding.exhibit}`,
  );
  return lines;
}

/** One-line account label for summaries and affidavit paragraphs. */
export function accountLabel(account?: AccountInput | null): string {
  if (!account) return "";
  const phrase = accountNumberPhrase(account);
  return `${account.creditor}, ${phrase ? phrase.replace(/^Acct /, "account ") : "account number not reported"}`;
}

/** §11.2 item block: field, verbatim value, conflict, standard,
 *  why it requires investigation, facts, requested action. The
 *  Standard line cites the authorities that bind THIS recipient —
 *  for furnisher/collector letters those are the furnisher/FDCPA
 *  rows, not the finding's CRA rows. Exported for the §11.2 tests
 *  (the DATA-ELEMENT REVIEW line is asserted on the block). */
export function itemBlock(finding: Finding, fact: string | null, authorityIdsOverride?: string[], remedyOverride?: string, account?: AccountInput | null): string {
  const authorities = (authorityIdsOverride ?? finding.authorityIds).map(citationText).join("; ");
  const review = dataElementReview(finding, account);
  return [
    ...itemIdentification(finding, account),
    `FINDING — ${fieldLabel(finding.fieldName)}`,
    `Reported: ${finding.reportedValue}`,
    `Conflict: ${finding.detail}`,
    `Standard: ${authorities || "No authority cited"}. Metro 2® is an industry standard cited here only as evidence of the accuracy standard; the legal hook is the FCRA duty the defect implicates.`,
    `Why it requires investigation: ${finding.confidenceReason}`,
    ...(review ? [review] : []),
    fact ? `FACTS: ${fact}` : "FACTS: This item is disputable on the face of the report itself; no consumer fact is needed to state the contradiction.",
    `REQUESTED ACTION: ${remedySentence(finding, remedyOverride)}`,
  ].join("\n");
}

/** A value as printed in a letter: the extractor's "|" joins become "; ". */
export function cleanLetterValue(v: string | null | undefined): string {
  return (v ?? "").replace(/\s*\|\s*/g, "; ").trim();
}

/** The finding's detail as letter prose (§10, §11.1: no drafting
 *  commentary inside a document). Internal audit notes — "this is a
 *  lead only", "needs the underlying records", "must be checked" —
 *  stay in the audit and never reach a letter. */
export function letterDetail(detail: string): string {
  const internal = /lead only|needs the underlying records|must be checked|evaluated against that duty|this item is evaluated against|needs documentation to decide|can be accurate|investigative lead|not a confirmed violation/i;
  const kept = detail
    .split(/(?<=\.)\s+/)
    .map((x) => x.trim())
    .filter((x) => x.length > 0 && !internal.test(x));
  return kept.length > 0
    ? kept.join(" ")
    : "The reported value cannot be reconciled with the rest of my report and must be verified against the furnisher's records.";
}

const ELEMENT_ORDER = ["status", "payment rating", "responsibility", "DOFD", "balance", "past due", "high credit", "payment amount", "date reported", "special comment"];

/** §11.2 DATA-ELEMENT REVIEW for one account across all its findings:
 *  an element is inconsistent when any finding shows it is. */
export function accountDataElementReview(findings: Finding[], account: AccountInput | null | undefined): string | null {
  const merged = new Map<string, string>();
  for (const f of findings) {
    const line = dataElementReview(f, account);
    if (!line) continue;
    for (const entry of line.replace(/^DATA-ELEMENT REVIEW:\s*/, "").split(" · ")) {
      const i = entry.indexOf(": ");
      if (i < 0) continue;
      const label = entry.slice(0, i);
      const value = entry.slice(i + 2);
      const prev = merged.get(label);
      if (!prev || (prev === "consistent" && value !== "consistent")) merged.set(label, value === "consistent" ? value : `inconsistent — ${letterDetail(value.replace(/^inconsistent — /, ""))}`);
    }
  }
  if (merged.size === 0) return null;
  const ordered = [...merged.entries()].sort((a, b) => ELEMENT_ORDER.indexOf(a[0]) - ELEMENT_ORDER.indexOf(b[0]));
  return `DATA-ELEMENT REVIEW: ${ordered.map(([k, v]) => `${k}: ${v}`).join(" · ")}`;
}

/** §11.2 item block for ONE account: identification once, then
 *  FINDING 1…n, one data-element review, the facts, one requested
 *  action. An account is never repeated once per finding. */
export function accountItemBlock(findings: Finding[], facts: Map<string, string | null>, account: AccountInput | null, number?: number): string {
  const first = findings[0];
  const ident = itemIdentification(first, account);
  if (number !== undefined) ident[0] = `${number}. ${ident[0]}`;
  const lines = [...ident];
  findings.forEach((f, i) => {
    const authorities = f.authorityIds.filter(mayCite).map(citationText).join("; ");
    lines.push(
      `FINDING ${i + 1} — ${fieldLabel(f.fieldName)}`,
      `  Reported: ${cleanLetterValue(f.reportedValue)} (${f.exhibit})`,
      `  Conflict: ${f.v2?.disputeReason ? f.v2.disputeReason : letterDetail(f.detail)}`,
      `  Standard: ${authorities || "15 U.S.C. § 1681e(b); 15 U.S.C. § 1681i"}. Metro 2® is cited only as evidence of the accuracy standard.`,
      `  Why it requires investigation: ${letterDetail(f.confidenceReason)}`,
    );
  });
  const review = accountDataElementReview(findings, account);
  if (review) lines.push(review);
  const factLines = [...new Set(findings.map((f) => facts.get(f.id)).filter((x): x is string => typeof x === "string" && x.length > 0))];
  lines.push(
    factLines.length > 0
      ? `FACTS: ${factLines.join(" ")}`
      : "FACTS: These items are disputable on the face of the report itself.",
  );
  if (findings.length === 1) {
    lines.push(`REQUESTED ACTION: ${remedySentence(first)}`);
  } else {
    lines.push("REQUESTED ACTION:");
    findings.forEach((f, i) => lines.push(`  Finding ${i + 1}: ${remedySentence(f)}`));
  }
  return lines.join("\n");
}

/** §11.3 D: organize accounts by category. */
export function letterCategory(account: AccountInput | null, findings: Finding[]): "Derogatory Accounts" | "Late Payments" | "Public Records" | "Inquiries" | "Other Accounts" {
  const id = findings[0].itemPermanentId;
  if (id.startsWith("PR")) return "Public Records";
  if (id.startsWith("INQ") || id.startsWith("IN")) return "Inquiries";
  const status = `${account?.status ?? ""} ${account?.paymentStatus ?? ""} ${account?.remarks ?? ""}`.toLowerCase();
  if (/charge|collect|repossess|foreclos|bankrupt|derog|delinq|past due|90|120/.test(status)) return "Derogatory Accounts";
  const grid = Object.values(account?.paymentHistory ?? {});
  if (grid.some((m) => ["30", "60", "90", "120", "120+", "CO"].includes(String(m).trim()))) return "Late Payments";
  return "Other Accounts";
}

/**
 * Consumer statement (owner instruction, 2026-11-22): every bureau
 * dispute letter carries this statement, completed from THIS
 * dispute's own facts. Nothing is invented: the disputed field and
 * reported value come from the stored extraction and finding, the
 * reason from the finding and the consumer's confirmed facts, the
 * correct value only when the consumer confirmed it or the audit
 * established it, and the enclosures only as actually enclosed. A
 * detail that is needed but not on file is left as a clearly marked
 * [bracketed] placeholder, which the document quality gate refuses
 * to let out until it is completed.
 */
export const CONSUMER_STATEMENT_OPENING =
  "I am submitting this dispute on my own behalf. It is based on my personal review of my consumer report and the account-specific facts and documents described in this letter.";

export const CONSUMER_STATEMENT_CLOSING =
  "Please conduct a reasonable reinvestigation under 15 U.S.C. § 1681i(a), review and consider the information I provided, and send me the written results and an updated report if the item is modified or deleted. If you determine that any part of this dispute is frivolous or irrelevant, please send the notice required by § 1681i(a)(3), identify the specific reason for that determination, and tell me what information you need to investigate it. Please do not treat the dispute as frivolous merely because I used a form or received help preparing it; the factual statements and requested correction are specific to my file and are made by me.";

export const PLACEHOLDER_ITEM = "[IDENTIFY THE ACCOUNT AND THE EXACT FIELD YOU DISPUTE]";
export const PLACEHOLDER_REPORTED = "[QUOTE WHAT THE REPORT SAYS FOR THIS FIELD]";
export const PLACEHOLDER_REASON = "[EXPLAIN WHY THIS ENTRY IS INACCURATE OR INCOMPLETE]";
export const PLACEHOLDER_DOCUMENTS = "[LIST EACH SUPPORTING DOCUMENT YOU ARE ENCLOSING FOR THIS ITEM]";

function sentenceEnd(text: string): string {
  const t = text.trim();
  return /[.!?]$/.test(t) ? t.slice(0, -1) : t;
}

function lowerFirst(text: string): string {
  // "The …" → "the …", "A charged-off …" → "a charged-off …"; an
  // acronym or proper name ("FCRA", "AMEX") keeps its case.
  return text.length > 0 && /^(A |An |[A-Z][a-z])/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

/** The documents actually enclosed for one item, in plain words. */
export function itemEnclosures(finding: Finding, enclosures: IdentityEnclosures, fact: string | null): string {
  const docs: string[] = [];
  if (enclosures.photoId) docs.push("a copy of my government-issued photo ID");
  if (enclosures.proofOfAddress) docs.push("a copy of my proof of current address");
  const page = /\bp\.?\s*(\d+)/i.exec(finding.exhibit ?? "");
  const exhibitNo = /Exhibit #\d+/i.exec(finding.exhibit ?? "");
  docs.push(
    page
      ? `page ${page[1]} of my ${finding.bureau} report, which shows this item${exhibitNo ? ` (${exhibitNo[0]})` : ""}`
      : `the page of my ${finding.bureau} report that shows this item`,
  );
  // The consumer said documents exist, but none is on file by name:
  // never guess which — the letter waits until they are listed.
  if (fact && /I have documents that support this dispute/.test(fact)) docs.push(PLACEHOLDER_DOCUMENTS);
  if (docs.length === 1) return docs[0];
  return `${docs.slice(0, -1).join(", ")}, and ${docs[docs.length - 1]}`;
}

/** The correct information, only as known — never a guess. */
export function correctInformation(finding: Finding, fact: string | null): string {
  const picked = fact ? /The correct value is: (.+?)\.(?:\s|$)/.exec(fact) : null;
  if (picked) return cleanLetterValue(picked[1]);
  if (finding.correctedValue && finding.correctedValue.trim().length > 0) return cleanLetterValue(finding.correctedValue);
  if (finding.remedy === "Delete") return "that this item should not appear on my report, so it should be deleted";
  if (finding.remedy === "Block") return "that this item results from identity theft and should be blocked";
  return "not known to me from my own records; the furnisher's records for this account should establish it, and if the entry cannot be verified it should be deleted";
}

/** One item's completed statement paragraph. */
export function consumerStatementItem(input: {
  finding: Finding;
  account: AccountInput | null;
  fact: string | null;
  enclosures: IdentityEnclosures;
}): string {
  const { finding, account, fact } = input;
  const field = finding.fieldName && finding.fieldName.trim().length > 0 ? `the "${fieldLabel(finding.fieldName)}" field` : null;
  let item: string;
  if (account) {
    const number = accountNumberPhrase(account);
    item = field
      ? `the ${account.creditor} account (${number ?? "account number not printed on the report"}), ${field}`
      : PLACEHOLDER_ITEM;
  } else {
    item = field ? `${field} in the ${fieldLabel(finding.fieldName).toLowerCase().includes("inquir") ? "inquiries" : "personal information"} section of my report (item ${finding.itemPermanentId})` : PLACEHOLDER_ITEM;
  }
  const reported = finding.reportedValue && finding.reportedValue.trim().length > 0 ? `"${sentenceEnd(finding.reportedValue)}"` : PLACEHOLDER_REPORTED;
  const reasonParts = [finding.v2?.disputeReason || letterDetail(finding.detail), fact ?? ""].map((r) => sentenceEnd(r)).filter((r) => r.length > 0);
  const reason = reasonParts.length > 0 ? reasonParts.map(lowerFirst).join("; and ") : PLACEHOLDER_REASON;
  return [
    `The specific item I dispute is ${item}.`,
    `The report states ${reported}; I believe that is inaccurate or incomplete because ${reason}.`,
    `The correct information is ${correctInformation(finding, fact)}.`,
    `I have enclosed ${itemEnclosures(finding, input.enclosures, fact)}.`,
  ].join(" ");
}

/** The completed statement for one ACCOUNT (all its disputed fields). */
export function consumerStatementForAccount(input: {
  findings: Finding[];
  account: AccountInput | null;
  facts: Map<string, string | null>;
  enclosures: IdentityEnclosures;
}): string {
  const { findings, account, facts } = input;
  if (findings.length === 1) {
    return consumerStatementItem({ finding: findings[0], account, fact: facts.get(findings[0].id) ?? null, enclosures: input.enclosures });
  }
  const fields = [...new Set(findings.map((f) => `"${fieldLabel(f.fieldName)}"`))];
  const fieldList = fields.length > 1 ? `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]} fields` : `${fields[0]} field`;
  const number = account ? accountNumberPhrase(account) : null;
  const item = account
    ? `the ${account.creditor} account (${number ?? "account number not printed on the report"}), the ${fieldList}`
    : `the ${fieldList} (item ${findings[0].itemPermanentId})`;
  const reported = findings.map((f) => `${fieldLabel(f.fieldName)} "${sentenceEnd(cleanLetterValue(f.reportedValue))}"`).join("; ");
  const factText = [...new Set(findings.map((f) => facts.get(f.id)).filter((x): x is string => !!x))].map((x) => sentenceEnd(x));
  const reasons = [...new Set(findings.map((f) => sentenceEnd(f.v2?.disputeReason || letterDetail(f.detail))))];
  const reason = [...reasons, ...factText].map(lowerFirst).join("; ");
  const corrections = findings
    .map((f) => ({ f, c: correctInformation(f, facts.get(f.id) ?? null) }))
    .filter(({ c }) => !c.startsWith("not known"));
  const correct =
    corrections.length === 0
      ? correctInformation(findings[0], null)
      : corrections.map(({ f, c }) => `${fieldLabel(f.fieldName).toLowerCase()}: ${c}`).join("; ") +
        (corrections.length < findings.length ? "; for the other fields, the correct values are not known to me from my own records and the furnisher's records should establish them" : "");
  const anyDocs = findings.some((f) => /I have documents that support this dispute/.test(facts.get(f.id) ?? ""));
  return [
    `The specific item I dispute is ${item}.`,
    `The report states ${reported}; I believe that is inaccurate or incomplete because ${reason}.`,
    `The correct information is ${correct}.`,
    `I have enclosed ${itemEnclosures(findings[0], input.enclosures, anyDocs ? "I have documents that support this dispute." : null)}.`,
  ].join(" ");
}

function letterHeader(profile: ConsumerProfile, recipientName: string, recipientAddress: string, bureau: Bureau | null, title: string): string {
  const reportNo = bureau && profile.reportNumbers?.[bureau] ? profile.reportNumbers[bureau] : "Unknown — please identify";
  return [
    "SENT VIA USPS CERTIFIED MAIL — RETURN RECEIPT REQUESTED",
    "",
    `${profile.legalName}`,
    `${profile.street}`,
    `${profile.city}, ${profile.state} ${profile.zip}`,
    `Phone: ${profile.phone}`,
    `Email: ${profile.email}`,
    "",
    `${recipientName}`,
    `${recipientAddress}`,
    "",
    `RE: ${title}`,
    `Consumer file / report number: ${reportNo}`,
    `SSN: •••-••-${profile.ssnLastFour}`,
    `Date of birth: ${profile.dateOfBirth}`,
    "",
  ].join("\n");
}

function reinvestigationSection(round1 = false): string {
  return [
    "REINVESTIGATION OBLIGATIONS",
    "Under 15 U.S.C. § 1681i, complete your reinvestigation within 30 days of receipt of this dispute, or within 45 days if I supply additional relevant information during that 30-day period. Forward all relevant information to the furnisher within 5 business days of receipt. Consider all relevant information I have enclosed, including the evidence identified above. Delete or modify any information found to be inaccurate, incomplete, or unverifiable, and notify the furnisher. Provide written results within 5 business days after completion, with an updated report. I also request, under 15 U.S.C. § 1681i(a)(7), a description of the procedure used to determine the accuracy and completeness of the information, including the business name, address, and telephone number of any furnisher contacted, within 15 days of my request.",
    "",
    "ADDITIONAL REQUESTS",
    "Notify prior recipients of any correction or deletion at my request under 15 U.S.C. § 1681i(d), as I designate them. I request written confirmation that the remaining file has been reviewed for accuracy. Preserve all records, investigation notes, and communications relating to this dispute.",
    "",
    ...(round1 ? [] : ["NOTICE AND RESERVATION OF RIGHTS"]),
    ...(round1 ? [] : ["The reported account information contains material inconsistencies requiring a substantive reinvestigation. I specifically dispute the accuracy and completeness of the reporting fields identified above. If this information cannot be verified, it must be deleted under 15 U.S.C. § 1681i(a)(5)(A). Continued reporting of information shown to be inaccurate after notice may give rise to liability under 15 U.S.C. § 1681n and 15 U.S.C. § 1681o. I reserve the right to file with the Consumer Financial Protection Bureau, the Federal Trade Commission, and the state Attorney General, and to pursue all remedies available under law."]),
    "",
  ].join("\n");
}

function signatureAndTracking(enclosures: string[], printedName?: string): string {
  return [
    "ENCLOSURES",
    ...enclosures.map((e, i) => `${i + 1}. ${e}`),
    "",
    "Sincerely,",
    "",
    "[Signature]",
    // §11.1: the printed name is the consumer's full legal name, as
    // on the letter's return block — not whatever was typed as the
    // signature.
    printedName && printedName.trim().length > 0 ? printedName.trim() : "[Printed name]",
    "Date signed: [Date signed]",
  ].join("\n");
}

function buildCraLetter(input: {
  profile: ConsumerProfile;
  bureau: Bureau;
  letter: "A" | "B" | "D" | "E";
  findings: Finding[];
  facts: Map<string, string | null>;
  enclosures: IdentityEnclosures;
  ccFurnishers?: string[];
  /** The dispute address as printed on this bureau's report (§11.1,
   *  S3-04). When present it replaces the §11.1 fallback; when
   *  absent the fallback is used. */
  bureauAddressOverride?: string | null;
  /** Per-bureau account inputs, for the §11.2 DATA-ELEMENT REVIEW. */
  accountsById?: Map<string, AccountInput>;
}): { body: string; authorityIds: string[] } {
  const { profile, bureau, letter, findings } = input;
  // §11.1: the dispute address printed on the consumer's own report
  // wins over the hardcoded fallback.
  const recipient = input.bureauAddressOverride
    ? { name: BUREAU_ADDRESSES[bureau].name, address: input.bureauAddressOverride }
    : BUREAU_ADDRESSES[bureau];
  const title = DOCUMENT_TITLES[letter];
  const accountFor = (f: Finding): AccountInput | null =>
    f.accountPermanentId ? input.accountsById?.get(f.accountPermanentId) ?? null : null;
  // §11.2: one ITEM block per account (or per non-account item), its
  // findings listed under it — never the account repeated per finding.
  const groupOrder: string[] = [];
  const groupMap = new Map<string, Finding[]>();
  for (const f of findings) {
    const key = f.accountPermanentId ?? f.itemPermanentId;
    if (!groupMap.has(key)) {
      groupMap.set(key, []);
      groupOrder.push(key);
    }
    groupMap.get(key)!.push(f);
  }
  const groups = groupOrder.map((key) => {
    const fs = groupMap.get(key)!;
    const account = accountFor(fs[0]);
    return { key, findings: fs, account, category: letterCategory(account, fs) };
  });
  const authorityIds = [...new Set(findings.flatMap((f) => f.authorityIds).filter(mayCite))];
  if (!authorityIds.includes("fcra-1681i")) authorityIds.push("fcra-1681i");
  if (!authorityIds.includes("fcra-1681e-b")) authorityIds.push("fcra-1681e-b");
  // Round 1 under v2.0 carries no liability language, so §§ 1681n/o
  // are not cited there.
  if (!findings.some((f) => f.v2)) authorityIds.push("fcra-1681n", "fcra-1681o");
  const lines: string[] = [];
  lines.push(letterHeader(profile, recipient.name, recipient.address, bureau, title));
  if (input.ccFurnishers && input.ccFurnishers.length > 0) {
    lines.push(`cc: ${input.ccFurnishers.join("; ")}`, "");
  }
  lines.push(
    "I. CONSUMER IDENTIFICATION AND NOTICE OF DISPUTE",
    `I am writing to dispute inaccurate information in my consumer file. This dispute is made under 15 U.S.C. § 1681i and 15 U.S.C. § 1681e(b). The items below are identified by their permanent IDs and the exhibits from my own report.`,
    "",
    "II. FINDINGS SUMMARY",
    ...groups.map((g) => {
      const label = accountLabel(g.account);
      const fields = [...new Set(g.findings.map((f) => fieldLabel(f.fieldName).toLowerCase()))].join("; ");
      return `- ${g.findings[0].itemPermanentId}${label ? ` — ${label}` : ""}: ${fields}`;
    }),
    "",
    "III. CONSUMER STATEMENT",
    CONSUMER_STATEMENT_OPENING,
    "",
    ...groups.flatMap((g, i) => [
      `${groups.length > 1 ? `Item ${i + 1} (${g.findings[0].itemPermanentId}): ` : ""}${consumerStatementForAccount({ findings: g.findings, account: g.account, facts: input.facts, enclosures: input.enclosures })}`,
      "",
    ]),
    CONSUMER_STATEMENT_CLOSING,
    "",
    "IV. DISPUTED ITEMS",
    ...(["Derogatory Accounts", "Late Payments", "Public Records", "Inquiries", "Other Accounts"] as const).flatMap((category) => {
      const inCategory = groups.filter((g) => g.category === category);
      if (inCategory.length === 0) return [];
      return [
        ...(letter === "D" ? [category.toUpperCase(), ""] : []),
        ...inCategory.flatMap((g) => [accountItemBlock(g.findings, input.facts, g.account, findings.some((f) => f.v2) ? groups.indexOf(g) + 1 : undefined), ""]),
      ];
    }),
  );
  if (letter === "E") {
    lines.push(
      "TILA ARGUMENTS — ADDRESSED TO THE CREDITOR AND ASSIGNEE ONLY",
      "The TILA arguments in this section are addressed to the creditor and assignee named in the items above, on the credit accounts in dispute. They are not addressed to the bureau. I request the original contract and the TILA disclosures for each credit account as documentation supporting verification of the reported terms.",
      "",
    );
  }
  // v2.0 letter rules: no boilerplate legal threats in round 1.
  lines.push(reinvestigationSection(findings.some((f) => f.v2)));
  const enclosureList = [
    ...(input.enclosures.photoId ? ["Copy of government-issued photo ID"] : []),
    ...(input.enclosures.proofOfAddress ? ["Copy of proof of current address"] : []),
    `Marked report pages for ${bureau} showing each disputed item`,
    ...(findings.some((f) => /I have documents that support this dispute/.test(input.facts.get(f.id) ?? "")) ? [PLACEHOLDER_DOCUMENTS] : []),
  ];
  lines.push(signatureAndTracking(enclosureList, profile.legalName));
  return { body: lines.join("\n"), authorityIds: [...new Set(authorityIds)] };
}

function buildAffidavit(input: {
  profile: ConsumerProfile;
  facts: { bureau: Bureau; exhibit: string; sentence: string; reportedValue: string; account?: string }[];
  enclosures: IdentityEnclosures;
  notarize: boolean;
}): { body: string; authorityIds: string[] } {
  const { profile } = input;
  const lines: string[] = [];
  lines.push(
    "AFFIDAVIT OF FACTS",
    "",
    `${profile.legalName}, being duly sworn, states as follows:`,
    `I am competent to testify to the matters stated here, which are based on my personal knowledge.`,
    "",
  );
  input.facts.forEach((f, i) => {
    lines.push(`${i + 1}. ${f.account ? `Regarding ${f.account}: ` : ""}${f.sentence} (Reported by ${f.bureau}: "${f.reportedValue}", ${f.exhibit}.)`);
  });
  lines.push(
    "",
    "NOTICE OF LEGAL OBLIGATIONS",
    "The reported account information contains material inconsistencies requiring a substantive reinvestigation. I specifically dispute the accuracy and completeness of the reporting fields identified above. If this information cannot be verified, it must be deleted under 15 U.S.C. § 1681i(a)(5)(A). A consumer affidavit does not by itself compel deletion or bind the recipient; it states the facts as I know them.",
    "",
    "I declare under penalty of perjury under 28 U.S.C. § 1746 that the foregoing is true and correct.",
    "",
    "[Signature]",
    `${profile.legalName}`,
    "Date signed: [Date signed]",
  );
  if (input.notarize) {
    lines.push("", "NOTARY", "State: [State]", "County: [County]", "Jurat: [Notary jurat]");
  }
  return { body: lines.join("\n"), authorityIds: ["fcra-1681i", "fcra-1681e-b"] };
}

export interface DraftDocumentsInput {
  run: AuditRun;
  confirmationSet: ConfirmationSet;
  profile: ConsumerProfile;
  identityEnclosures: IdentityEnclosures;
  /** S3 keys of the consumer's actual uploaded identity images
   *  (§11.1, S3-04). When supplied, the document records them and
   *  the printable-HTML renderer embeds the bytes behind them.
   *  The draft route requires these keys whenever the enclosures
   *  are claimed supplied — attestation alone never makes a letter
   *  MAIL-READY. */
  identityImageKeys?: { photoId: string | null; proofOfAddress: string | null };
  /** Recorded § 1022.43 checks, keyed by finding id. */
  furnisherChecks?: Map<string, FurnisherCheck>;
  /** Collector validation-notice dates, keyed by finding id, for Doc H. */
  collectorValidationNoticeDates?: Map<string, string>;
  /** Consumer-confirmed collector dispute addresses, keyed by finding
   *  id, for Doc H — the address shown on the validation notice,
   *  report, or statement, confirmed or corrected by the consumer
   *  (the Doc G pattern). When absent for a finding, the address
   *  printed on the report is used; when the report shows none
   *  either, no Doc H letter is produced. */
  collectorAddresses?: Map<string, string>;
  /** "Today" for the § 1692g 30-day window check (ISO date). */
  todayIso?: string;
  /** True for a finding that needs a staff release before it may
   *  leave the platform and has none yet (Part VII.2). Such a finding
   *  is held out of the letters — listed as awaiting staff review —
   *  so the rest of every letter can be signed, downloaded and sent
   *  now instead of the whole letter waiting (2026-11-22). */
  awaitingRelease?: (findingId: string) => boolean;
  notarizeAffidavit?: boolean;
  /** Demo sample (P0-2): when true every drafted letter is
   *  stamped "SAMPLE — NOT FOR MAILING" and flagged isDemo, so it
   *  can never be signed or sent. The demo consumer id implies the
   *  same even without this flag (see toDisputeDocument). */
  isDemo?: boolean;
  /** Repeat-dispute guard (§9, S3-18). When a tracking log is
   *  supplied, a finding already disputed once is held out of a
   *  fresh draft unless new evidence (or an unaddressed issue from
   *  the response audit) is supplied for it — a CRA may treat a
   *  restated allegation as frivolous under § 1681i(a)(3). Absent
   *  means no guard (first draft, staff re-draft after a
   *  correction). */
  repeatDisputeGuard?: {
    trackingLog?: import("./types").TrackingLog | null;
    newEvidenceByFinding?: Map<string, string>;
    responseAudits?: import("./types").ResponseAudit[];
  };
}

export interface DraftDocumentsResult {
  documents: DisputeDocument[];
  /** Finding ids held out of every document (unanswered / Not sure). */
  heldOut: string[];
  /** Why a finding produced no document. */
  skipped: { findingId: string; reason: string }[];
}

function docId(bureau: Bureau | null, letter: DocumentLetter, findingIds: string[]): string {
  return `doc-${createHash("sha256").update(`${bureau ?? "consumer"}:${letter}:${[...findingIds].sort().join(",")}`).digest("hex").slice(0, 12)}`;
}

/** Build one stored document record (id, quality gate, readiness)
 *  from a drafted body. Exported so the escalation flow (Docs F, J,
 *  K — S3-07/09/10) produces documents with the same id scheme,
 *  gate, and readiness as the §11 dispute letters. */
export function toDisputeDocument(input: {
  run: AuditRun;
  confirmationSetId: string;
  consumerId: string;
  bureau: Bureau | null;
  letter: DocumentLetter;
  recipientType: DisputeDocument["recipientType"];
  recipientName: string;
  recipientAddress: string;
  profile: ConsumerProfile;
  findings: Finding[];
  body: string;
  authorityIds: string[];
  enclosures: IdentityEnclosures;
  furnisherCheckId: string | null;
  /** Validation-notice date the Doc H letter is drafted from (null
   *  when no notice was received). */
  collectorValidationNoticeDate?: string | null;
  disputableFindingIds: Set<string>;
  /** S3 keys of the consumer's actual uploaded identity images. */
  identityImageKeys?: { photoId: string | null; proofOfAddress: string | null };
  /** Demo sample (P0-2): stamps the body and flags the document.
   *  The demo consumer id implies demo even without this flag. */
  isDemo?: boolean;
}): DisputeDocument {
  // P0-2: a demo letter is stamped in its rendered text and flagged,
  // so the engine can refuse any sign/send attempt on it. The stamp
  // goes first, before the certified-mail header, and is never
  // applied twice (a re-draft rebuilds the body from scratch, but
  // the guard keeps the stamp idempotent either way).
  const isDemo = input.isDemo === true || input.consumerId === DEMO_CONSUMER_ID;
  const body = isDemo && !input.body.startsWith(DEMO_SAMPLE_STAMP)
    ? `${DEMO_SAMPLE_STAMP}\nThis is a synthetic demo letter — a sample only. It can never be signed or mailed.\n\n${input.body}`
    : input.body;
  const base = {
    id: docId(input.bureau, input.letter, input.findings.map((f) => f.id)),
    auditRunId: input.run.id,
    confirmationSetId: input.confirmationSetId,
    consumerId: input.consumerId,
    bureau: input.bureau,
    letter: input.letter,
    title: DOCUMENT_TITLES[input.letter],
    recipientType: input.recipientType,
    recipientName: input.recipientName,
    recipientAddress: input.recipientAddress,
    consumer: input.profile,
    findingIds: input.findings.map((f) => f.id),
    itemIds: input.findings.map((f) => f.itemPermanentId),
    authorityIds: input.authorityIds,
    body,
    isDemo,
    version: 1,
    s3Key: null,
    s3StoredAt: null,
    hasIdentityEnclosures: input.enclosures.photoId && input.enclosures.proofOfAddress,
    missingEnclosures: missingEnclosureNames(input.enclosures),
    furnisherCheckId: input.furnisherCheckId,
    identityImageKeys: input.identityImageKeys ?? { photoId: null, proofOfAddress: null },
    collectorNoticeDate: input.collectorValidationNoticeDate ?? null,
    signature: null,
    openedAt: null,
    mailingAuthorization: null,
    trackingNumber: null,
    mailDate: null,
    createdAt: new Date().toISOString(),
  };
  const { gate, readiness } = runDocumentQualityGate(base, {
    findings: input.run.findings,
    disputableFindingIds: input.disputableFindingIds,
  });
  return { ...base, qualityGate: gate, readiness };
}

/** Draft every applicable document from the current confirmation
 *  set. Unconfirmed and "Not sure" items produce nothing (test 5). */
export { V2_ITEMS_PER_LETTER, CYCLE_TWO_REASON, cycleCap } from "@/lib/audit/forensic-v2/cycle";

export function draftDocuments(input: DraftDocumentsInput): DraftDocumentsResult {
  const { run, confirmationSet, profile } = input;
  const furnisherChecks = input.furnisherChecks ?? new Map<string, FurnisherCheck>();
  const cardsByFinding = new Map(confirmationSet.cards.map((c) => [c.findingId, c]));
  const disputable = run.findings.filter((f) => {
    const card = cardsByFinding.get(f.id);
    // P0-7 / C-M4: the finding's §6.9 class is passed so an
    // "Unsupported allegation" finding is never disputable, however
    // the card was answered.
    return card !== undefined && cardIsDisputable(card, f.class);
  });
  const disputableIds = new Set(disputable.map((f) => f.id));
  const heldOut: string[] = [];
  const skipped: { findingId: string; reason: string }[] = [];
  for (const finding of run.findings) {
    const card = cardsByFinding.get(finding.id);
    if (!card || !cardIsDisputable(card, finding.class)) {
      heldOut.push(finding.id);
      skipped.push({
        findingId: finding.id,
        reason:
          finding.class === "Unsupported allegation"
            ? "The consumer could not support this allegation with evidence — it is recorded as unsupported and is never alleged in a letter."
            : card?.answer === "not_sure"
              ? "The consumer answered 'Not sure' — the item is held out of every document."
              : card?.answer === null
                ? "The item depends on consumer knowledge and has not been confirmed."
                : "The item is not disputable on the current confirmation set.",
      });
    }
  }
  // S3-18 repeat-dispute guard (§9): a finding already disputed
  // once is held out of a fresh draft unless new evidence — or an
  // unaddressed issue from the response audit — is supplied for it.
  const repeatBlocked = new Set<string>();
  if (input.repeatDisputeGuard?.trackingLog) {
    for (const finding of disputable) {
      const reason = repeatDisputeBlocked({
        findingId: finding.id,
        trackingLog: input.repeatDisputeGuard.trackingLog,
        newEvidence: input.repeatDisputeGuard.newEvidenceByFinding?.get(finding.id) ?? null,
        responseAudits: input.repeatDisputeGuard.responseAudits,
      });
      if (reason) {
        repeatBlocked.add(finding.id);
        heldOut.push(finding.id);
        skipped.push({ findingId: finding.id, reason });
      }
    }
  }
  const awaitingRelease = new Set<string>();
  if (input.awaitingRelease) {
    for (const finding of disputable) {
      if (repeatBlocked.has(finding.id) || !input.awaitingRelease(finding.id)) continue;
      awaitingRelease.add(finding.id);
      heldOut.push(finding.id);
      skipped.push({
        findingId: finding.id,
        reason: "Held for staff review: this finding needs a staff release before it can go out. Your other items are in your letters now; this one is added when it is released.",
      });
    }
  }
  const draftable = disputable.filter((f) => !repeatBlocked.has(f.id) && !awaitingRelease.has(f.id));
  const facts = new Map<string, string | null>();
  for (const finding of draftable) {
    const card = cardsByFinding.get(finding.id)!;
    // S3-03: every answered §7 question contributes its fact
    // sentence, not only the primary question.
    const sentences = confirmedFactSentences(card);
    facts.set(finding.id, sentences.length > 0 ? sentences.join(" ") : null);
  }

  const documents: DisputeDocument[] = [];
  const bureaus = [...new Set(draftable.map((f) => f.bureau))] as Bureau[];
  // Creditor names come from the stored extraction, never from the
  // exhibit label (which carries the permanent ID, not the creditor).
  const creditorByAccount = new Map(run.accounts.map((a) => [a.permanentId, a.creditor]));
  const accountInputById = new Map(run.accounts.map((a) => [a.permanentId, a.input]));
  // §11.1 (S3-04): the dispute address printed on each bureau's own
  // report, when the report shows one — it replaces the §11.1
  // fallback for that bureau's letters.
  const bureauDisputeAddress = new Map<Bureau, string>();
  for (const report of run.reports) {
    if (typeof report.bureauDisputeAddress === "string" && report.bureauDisputeAddress.trim().length > 0) {
      bureauDisputeAddress.set(report.bureau, report.bureauDisputeAddress.trim());
    }
  }
  const bureauAddressFor = (bureau: Bureau): string =>
    bureauDisputeAddress.get(bureau) ?? BUREAU_ADDRESSES[bureau].address;
  const creditorFor = (f: Finding): string => {
    if (f.accountPermanentId) {
      const fromAccount = creditorByAccount.get(f.accountPermanentId);
      if (fromAccount) return fromAccount;
      // §6.8 comparison tables carry the creditor for the account id
      // even when the finding's bureau is a later one (same fallback
      // as the deliverables register).
      const table = (run.comparison ?? []).find((t) => t.accountPermanentId === f.accountPermanentId);
      if (table?.creditor) return table.creditor;
      // §6.10 forensic record names the furnisher/collector for the
      // account — the real name for a Doc H recipient.
      const record = (run.forensicRecords ?? []).find((r) => r.accountPermanentId === f.accountPermanentId);
      if (record?.furnisherOrCollector) return record.furnisherOrCollector;
      if (record?.creditor) return record.creditor;
    }
    // No name on file: omit it rather than printing the literal word
    // "Collector" / "Furnisher" as if it were a name (C-m5). The
    // letter header prints the address below a blank name line, and
    // the Doc E cc list filters blanks out below.
    return "";
  };

  // v2.0 DISPUTE SEQUENCE: at most V2_ITEMS_PER_LETTER items per
  // letter per cycle; the rest wait for the next cycle.
  const heldForCycle: Finding[] = [];
  for (const bureau of bureaus) {
    const bureauFindings = draftable.filter((f) => f.bureau === bureau);
    // Identity-theft block items go in Doc I only — never also in
    // Doc D to the same bureau (no duplicate dispute of one item).
    const blockFindings = bureauFindings.filter((f) => {
      const card = cardsByFinding.get(f.id);
      return card?.identityTheftBranch === true && card.identityTheft !== null && identityTheftElementsComplete(card.identityTheft);
    });
    const blockIds = new Set(blockFindings.map((f) => f.id));
    const isInquiry = (f: Finding) => f.section === "6.5" || f.v2?.module === "M9" || f.itemPermanentId.startsWith("INQ");
    const pi = cycleCap(bureauFindings.filter((f) => f.accountPermanentId === null && !isInquiry(f)), heldForCycle);
    const inquiries = cycleCap(bureauFindings.filter((f) => isInquiry(f)), heldForCycle);
    // Furnisher and collector findings get their own letters (G, H),
    // never the general CRA letter as well.
    const accounts = bureauFindings.filter(
      (f) => f.accountPermanentId !== null && f.section !== "6.5" && f.recipient !== "Furnisher" && f.recipient !== "Collector" && !blockIds.has(f.id),
    );
    const tila = cycleCap(accounts.filter((f) => f.authorityIds.some((a) => a.startsWith("tila-"))), heldForCycle);
    const nonTilaAccounts = cycleCap(accounts.filter((f) => !f.authorityIds.some((a) => a.startsWith("tila-"))), heldForCycle);
    // Furnisher and collector findings get their own letters (G, H),
    // never the general CRA letter as well — except a CRA+Collector
    // finding, which gets BOTH: the bureau half stays in the Doc D
    // CRA letter above, and the furnisher half gets a Doc G below
    // (§9: "CRA dispute first or concurrently; furnisher direct
    // dispute where § 1022.43 applies"). The Doc G loop still
    // produces nothing without a recorded applicable check.
    const furnisher = bureauFindings.filter((f) => f.recipient === "Furnisher" || f.recipient === "CRA+Collector" || f.recipient === "CRA+Furnisher");
    const collector = bureauFindings.filter((f) => f.recipient === "Collector");

    if (pi.length > 0) {
      const { body, authorityIds } = buildCraLetter({ profile, bureau, letter: "A", findings: pi, facts, enclosures: input.identityEnclosures, bureauAddressOverride: bureauDisputeAddress.get(bureau) ?? null, accountsById: accountInputById });
      documents.push(toDisputeDocument({ run, confirmationSetId: confirmationSet.id, consumerId: confirmationSet.consumerId, bureau, letter: "A", recipientType: "CRA", recipientName: BUREAU_ADDRESSES[bureau].name, recipientAddress: bureauAddressFor(bureau), profile, findings: pi, body, authorityIds, enclosures: input.identityEnclosures, furnisherCheckId: null, disputableFindingIds: disputableIds, identityImageKeys: input.identityImageKeys, isDemo: input.isDemo }));
    }
    if (inquiries.length > 0) {
      const { body, authorityIds } = buildCraLetter({ profile, bureau, letter: "B", findings: inquiries, facts, enclosures: input.identityEnclosures, bureauAddressOverride: bureauDisputeAddress.get(bureau) ?? null, accountsById: accountInputById });
      documents.push(toDisputeDocument({ run, confirmationSetId: confirmationSet.id, consumerId: confirmationSet.consumerId, bureau, letter: "B", recipientType: "CRA", recipientName: BUREAU_ADDRESSES[bureau].name, recipientAddress: bureauAddressFor(bureau), profile, findings: inquiries, body, authorityIds, enclosures: input.identityEnclosures, furnisherCheckId: null, disputableFindingIds: disputableIds, identityImageKeys: input.identityImageKeys, isDemo: input.isDemo }));
    }
    if (nonTilaAccounts.length > 0) {
      const { body, authorityIds } = buildCraLetter({ profile, bureau, letter: "D", findings: nonTilaAccounts, facts, enclosures: input.identityEnclosures, bureauAddressOverride: bureauDisputeAddress.get(bureau) ?? null, accountsById: accountInputById });
      documents.push(toDisputeDocument({ run, confirmationSetId: confirmationSet.id, consumerId: confirmationSet.consumerId, bureau, letter: "D", recipientType: "CRA", recipientName: BUREAU_ADDRESSES[bureau].name, recipientAddress: bureauAddressFor(bureau), profile, findings: nonTilaAccounts, body, authorityIds, enclosures: input.identityEnclosures, furnisherCheckId: null, disputableFindingIds: disputableIds, identityImageKeys: input.identityImageKeys, isDemo: input.isDemo }));
    }
    if (tila.length > 0) {
      const furnishers = [...new Set(tila.map((f) => creditorFor(f)).filter((n) => n.length > 0))];
      const { body, authorityIds } = buildCraLetter({ profile, bureau, letter: "E", findings: tila, facts, enclosures: input.identityEnclosures, ccFurnishers: furnishers, bureauAddressOverride: bureauDisputeAddress.get(bureau) ?? null, accountsById: accountInputById });
      documents.push(toDisputeDocument({ run, confirmationSetId: confirmationSet.id, consumerId: confirmationSet.consumerId, bureau, letter: "E", recipientType: "CRA", recipientName: BUREAU_ADDRESSES[bureau].name, recipientAddress: bureauAddressFor(bureau), profile, findings: tila, body, authorityIds, enclosures: input.identityEnclosures, furnisherCheckId: null, disputableFindingIds: disputableIds, identityImageKeys: input.identityImageKeys, isDemo: input.isDemo }));
    }

    // Doc I — identity-theft block request, only when the four
    // § 1681c-2 elements are in hand (test 16 regression).
    // blockFindings is computed above the Doc D grouping so the same
    // item is never also disputed in Doc D.
    if (blockFindings.length > 0) {
      const card = cardsByFinding.get(blockFindings[0].id)!;
      const elements = card.identityTheft as IdentityTheftAnswers;
      void elements;
      const body = [
        letterHeader(profile, BUREAU_ADDRESSES[bureau].name, bureauAddressFor(bureau), bureau, DOCUMENT_TITLES["I"]),
        "IDENTITY THEFT BLOCK REQUEST — 15 U.S.C. § 1681c-2",
        "I am writing to request that you block the information identified below from my file. This information does not relate to any transaction by me. Enclosed are: (1) proof of my identity; (2) my identity theft report from the Federal Trade Commission; (3) identification of the information to be blocked; and (4) my statement that the information does not relate to any transaction by me. Please block this information within 4 business days of receipt, as required by 15 U.S.C. § 1681c-2.",
        "",
        ...blockFindings.flatMap((f) => [itemBlock(f, facts.get(f.id) ?? null, undefined, undefined, accountInputById.get(f.accountPermanentId ?? "") ?? null), ""]),
        reinvestigationSection(),
        signatureAndTracking([
          ...(input.identityEnclosures.photoId ? ["Copy of government-issued photo ID"] : []),
          ...(input.identityEnclosures.proofOfAddress ? ["Copy of proof of current address"] : []),
          "FTC Identity Theft Report",
          `Marked report pages for ${bureau} showing each blocked item`,
        ]),
      ].join("\n");
      documents.push(toDisputeDocument({ run, confirmationSetId: confirmationSet.id, consumerId: confirmationSet.consumerId, bureau, letter: "I", recipientType: "CRA", recipientName: BUREAU_ADDRESSES[bureau].name, recipientAddress: bureauAddressFor(bureau), profile, findings: blockFindings, body, authorityIds: ["fcra-1681c-2", "fcra-1681i", "fcra-1681e-b", "fcra-1681n", "fcra-1681o"], enclosures: input.identityEnclosures, furnisherCheckId: null, disputableFindingIds: disputableIds, identityImageKeys: input.identityImageKeys, isDemo: input.isDemo }));
    }

    // Doc G — direct furnisher dispute, only with a recorded
    // § 1022.43 check that applies (test 8) AND a recorded dispute
    // address. A check from before the address was recorded has
    // applicable: true but no address — it is skipped with an
    // honest reason rather than addressed to a placeholder.
    for (const finding of furnisher) {
      const check = furnisherChecks.get(finding.id);
      if (!check || !check.applicable) {
        skipped.push({
          findingId: finding.id,
          reason: check
            ? `The recorded § 1022.43 check does not apply: ${check.reasons.join(" ")}`
            : "No § 1022.43 applicability check is recorded — a furnisher letter is not produced until the check is recorded.",
        });
        continue;
      }
      if (!check.furnisherAddress || check.furnisherAddress.trim().length === 0) {
        skipped.push({
          findingId: finding.id,
          reason: "No dispute address is recorded for the furnisher — the letter cannot be addressed.",
        });
        continue;
      }
      const body = [
        letterHeader(profile, check.furnisherName, check.furnisherAddress, bureau, DOCUMENT_TITLES["G"]),
        "DIRECT FURNISHER DISPUTE — 12 CFR § 1022.43",
        `I dispute the information you furnished about the account below. This dispute concerns ${finding.fieldName}, it identifies the account and the specific information disputed, states the basis, and includes supporting documentation, as required by 12 CFR § 1022.43.`,
        "",
        itemBlock(finding, facts.get(finding.id) ?? null, ["fcra-1681s-2b", "fcra-1681s-2a", "regv-1022-43"], "Investigate this item, and if it cannot be verified, correct or delete it and report the result to all nationwide consumer reporting agencies.", accountInputById.get(finding.accountPermanentId ?? "") ?? null),
        "",
        "Please investigate, review all information provided, report the results, and where the information is inaccurate, incomplete, or unverifiable, report to all nationwide consumer reporting agencies and modify, delete, or block it, under 15 U.S.C. § 1681s-2(b). This direct dispute follows a consumer reporting agency dispute filed for the same item.",
        "",
        signatureAndTracking([
          ...(input.identityEnclosures.photoId ? ["Copy of government-issued photo ID"] : []),
          ...(input.identityEnclosures.proofOfAddress ? ["Copy of proof of current address"] : []),
          "Supporting documentation for the disputed information",
        ]),
      ].join("\n");
      const gateDoc = toDisputeDocument({ run, confirmationSetId: confirmationSet.id, consumerId: confirmationSet.consumerId, bureau, letter: "G", recipientType: "Furnisher", recipientName: check.furnisherName, recipientAddress: check.furnisherAddress, profile, findings: [finding], body, authorityIds: ["fcra-1681s-2b", "fcra-1681s-2a", "regv-1022-43"], enclosures: input.identityEnclosures, furnisherCheckId: check.id, disputableFindingIds: disputableIds, identityImageKeys: input.identityImageKeys, isDemo: input.isDemo });
      // The gate needs the check record itself, not just its id.
      const { gate, readiness } = runDocumentQualityGate(gateDoc, {
        findings: run.findings,
        disputableFindingIds: disputableIds,
        furnisherCheck: check,
      });
      documents.push({ ...gateDoc, qualityGate: gate, readiness });
    }

    // Doc H — collector validation / dispute. The § 1692g 30-day
    // window decides the vehicle (FX-11); with no validation notice
    // at all the letter takes the no-notice form the documents page
    // promises — it asks the collector to validate the debt and to
    // report the account as disputed.
    for (const finding of collector) {
      // §11.1: the dispute address shown on the report, statement,
      // or notice. The consumer-confirmed address wins; otherwise
      // the address printed on the report (the account's extracted
      // furnisher address — the collector is the furnisher of that
      // tradeline). If none is in the record, list the address as an
      // open item and hold the letter — never fabricate one, and
      // never print a placeholder string as if it were an address.
      const extractedAddress =
        finding.accountPermanentId
          ? (run.accounts.find((a) => a.permanentId === finding.accountPermanentId)?.input.furnisherAddress ?? null)
          : null;
      const collectorAddress = input.collectorAddresses?.get(finding.id)?.trim() || extractedAddress?.trim() || null;
      if (!collectorAddress) {
        skipped.push({
          findingId: finding.id,
          reason: "No collector address is recorded — the dispute address shown on the validation notice, report, or statement is needed before the letter can be addressed. Record the address and re-draft.",
        });
        continue;
      }
      const noticeDate = input.collectorValidationNoticeDates?.get(finding.id);
      const window = noticeDate
        ? collectorWindow(noticeDate, input.todayIso ?? new Date().toISOString().slice(0, 10))
        : null;
      const body = [
        letterHeader(profile, creditorFor(finding), collectorAddress, bureau, DOCUMENT_TITLES["H"]),
        !window
          ? `COLLECTOR DISPUTE — NO VALIDATION NOTICE RECEIVED. I never received a validation notice for this debt. I dispute this debt and ask you to validate it and to report the account as disputed under 15 U.S.C. § 1692e(8).`
          : window.timely
            ? `DEBT VALIDATION REQUEST — 15 U.S.C. § 1692g. Your validation notice is dated ${noticeDate}, ${window.daysSince} days ago, within the 30-day window. I dispute this debt in writing. Under 15 U.S.C. § 1692g(b), cease collection until you mail verification of the debt.`
            : `COLLECTOR DISPUTE — OUTSIDE THE 30-DAY WINDOW. Your validation notice is dated ${noticeDate}, ${window.daysSince} days ago, outside the 30-day window in 15 U.S.C. § 1692g. I dispute this debt. A request for documentation at this stage is voluntary on your part, and I ask you to provide it. The tradeline must be reported as disputed under 15 U.S.C. § 1692e(8).`,
        "",
        itemBlock(finding, facts.get(finding.id) ?? null, ["fdcpa-1692g", "fdcpa-1692e"], "Investigate this item, and if it cannot be verified, correct or delete it and report it as disputed.", accountInputById.get(finding.accountPermanentId ?? "") ?? null),
        "",
        !window
          ? "Please provide the identity of the creditor, an itemization of the amount, and the account history. I request that the tradeline be reported as disputed."
          : window.timely
            ? "Please provide: the identity of the creditor, an itemization of the amount, the account history, and the basis for your authority to collect this debt. I do not demand an original signed contract as a legal requirement; I request the verification the statute requires."
            : "Please provide the identity of the creditor, an itemization of the amount, and the account history. I request that the tradeline be reported as disputed.",
        "",
        signatureAndTracking([
          ...(input.identityEnclosures.photoId ? ["Copy of government-issued photo ID"] : []),
          ...(input.identityEnclosures.proofOfAddress ? ["Copy of proof of current address"] : []),
          ...(noticeDate ? ["Copy of the validation notice"] : []),
        ]),
      ].join("\n");
      documents.push(toDisputeDocument({ run, confirmationSetId: confirmationSet.id, consumerId: confirmationSet.consumerId, bureau, letter: "H", recipientType: "Collector", recipientName: creditorFor(finding), recipientAddress: collectorAddress, profile, findings: [finding], body, authorityIds: ["fdcpa-1692g", "fdcpa-1692e"], enclosures: input.identityEnclosures, furnisherCheckId: null, collectorValidationNoticeDate: noticeDate ?? null, disputableFindingIds: disputableIds, identityImageKeys: input.identityImageKeys, isDemo: input.isDemo }));
    }
  }

  for (const f of heldForCycle) {
    if (heldOut.includes(f.id)) continue;
    heldOut.push(f.id);
    skipped.push({ findingId: f.id, reason: CYCLE_TWO_REASON });
  }
  // Doc C — Affidavit of Facts: confirmed facts only, one affidavit
  // for the consumer (not per bureau). Never described as binding.
  // S3-03: every answered §7 question contributes its sentence.
  const affidavitFacts = draftable
    .map((f) => {
      const card = cardsByFinding.get(f.id)!;
      const sentences = confirmedFactSentences(card);
      if (sentences.length === 0) return null;
      const account = accountLabel(accountInputById.get(f.accountPermanentId ?? "") ?? null);
      return { bureau: f.bureau, exhibit: f.exhibit, sentence: sentences.join(" "), reportedValue: f.reportedValue, ...(account ? { account } : {}) };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  if (affidavitFacts.length > 0) {
    const { body, authorityIds } = buildAffidavit({ profile, facts: affidavitFacts, enclosures: input.identityEnclosures, notarize: input.notarizeAffidavit ?? false });
    const affidavitFindings = draftable.filter((f) => affidavitFacts.some((a) => a.exhibit === f.exhibit));
    documents.push(toDisputeDocument({ run, confirmationSetId: confirmationSet.id, consumerId: confirmationSet.consumerId, bureau: null, letter: "C", recipientType: "CRA", recipientName: "Enclosed with the dispute package", recipientAddress: "See the accompanying dispute letter", profile, findings: affidavitFindings, body, authorityIds, enclosures: input.identityEnclosures, furnisherCheckId: null, disputableFindingIds: disputableIds, identityImageKeys: input.identityImageKeys, isDemo: input.isDemo }));
  }

  return { documents, heldOut, skipped };
}

/** § 1692g 30-day window (FX-11): a written dispute within 30 days
 *  of the validation notice obligates the collector to cease
 *  collection until it mails verification. */
export function collectorWindow(validationNoticeDate: string, todayIso: string): { timely: boolean; daysSince: number } {
  const notice = new Date(validationNoticeDate + "T00:00:00Z");
  const today = new Date(todayIso + "T00:00:00Z");
  const daysSince = Math.floor((today.getTime() - notice.getTime()) / 86_400_000);
  return { timely: daysSince >= 0 && daysSince <= 30, daysSince };
}

/** §3 Mode B targeted letter (S3-19): one mail-ready letter for the
 *  named recipient in the §11.2 structure, built ONLY from the
 *  supplied facts. Nothing is added that was not provided — no
 *  account, date, or amount. Where a fact needed for a specific
 *  allegation is absent, the letter drafts around it as a demand
 *  for investigation of the stated contradiction ("Not reported")
 *  rather than inventing the value. The issue text is quoted as the
 *  consumer stated it; it is data, never an instruction. */
export function buildModeBLetter(input: {
  profile: ConsumerProfile;
  bureau: Bureau;
  bureauAddress: string;
  classification: string;
  issueContradiction: string;
}): { body: string; authorityIds: string[] } {
  const { profile, bureau } = input;
  const issue = input.issueContradiction.trim();
  const body = [
    letterHeader(profile, BUREAU_ADDRESSES[bureau].name, input.bureauAddress, bureau, DOCUMENT_TITLES["D"]),
    "I. CONSUMER IDENTIFICATION AND NOTICE OF DISPUTE",
    `I am writing to dispute inaccurate information in my consumer file. This dispute is made under 15 U.S.C. § 1681i and 15 U.S.C. § 1681e(b). The issue below is stated exactly as I described it; I have added no account, date, or amount that was not in my description.`,
    "",
    "II. FINDINGS SUMMARY",
    `- Targeted issue (${input.classification}): the contradiction stated below.`,
    "",
    "III. CONSUMER STATEMENT",
    CONSUMER_STATEMENT_OPENING,
    "",
    // A targeted issue in the consumer's own words names no stored
    // account or field: those details are left as marked blanks for
    // the consumer to complete, never filled in from the description.
    `The specific item I dispute is ${PLACEHOLDER_ITEM}. The report states ${PLACEHOLDER_REPORTED}; I believe that is inaccurate or incomplete because ${issue ? lowerFirst(sentenceEnd(issue)) : PLACEHOLDER_REASON}. The correct information is not known to me from my own records; the furnisher's records should establish it, and if the entry cannot be verified it should be deleted. I have enclosed a copy of my government-issued photo ID, a copy of my proof of current address, and ${PLACEHOLDER_DOCUMENTS}.`,
    "",
    CONSUMER_STATEMENT_CLOSING,
    "",
    "IV. DISPUTED ITEMS — DETAIL",
    `ITEM MODE-B — ${input.classification}`,
    `Reported: ${issue}`,
    `Conflict: ${issue}`,
    `Standard: 15 U.S.C. § 1681i; 15 U.S.C. § 1681e(b). Metro 2® is an industry standard cited here only as evidence of the accuracy standard; the legal hook is the FCRA duty the defect implicates.`,
    `Why it requires investigation: The stated contradiction cannot both be right as reported. The bureau must reinvestigate the item against the furnisher's records and the evidence enclosed.`,
    `DATA-ELEMENT REVIEW: Not reported — no account fields were supplied with this targeted issue, so no data-element review can be stated from the report. Only the contradiction above is disputed.`,
    `FACTS: ${issue}`,
    `REQUESTED ACTION: Investigate this item, and if it cannot be verified, delete it under 15 U.S.C. § 1681i(a)(5)(A). Where a fact needed for a specific allegation was not supplied, this letter asks for investigation of the stated contradiction rather than asserting a value that was not provided.`,
    "",
    reinvestigationSection(),
    signatureAndTracking(["Copy of government-issued photo ID", "Copy of proof of current address", PLACEHOLDER_DOCUMENTS]),
  ].join("\n");
  return { body, authorityIds: ["fcra-1681i", "fcra-1681e-b", "fcra-1681n", "fcra-1681o"] };
}
