/**
 * Real-report extraction — Pass 1, Wave 2.
 *
 * The audit engine (lib/audit) is real and deterministic, but until
 * now nothing ever read an uploaded file's content: the only
 * ReportDocuments in the system came from the FX-01 fixture. This
 * module is the one place a real report file is read: one model call
 * (Haiku, via getAnthropicModel) with the file bytes as a document
 * block (PDF) or image block (png / jpeg / webp), asking for strict
 * JSON matching the ReportContent shape in lib/audit/types.ts.
 *
 * All-or-nothing validation (mirrors the wizard's II.5): the JSON is
 * parsed, its shape and types are checked, every account needs a
 * creditor and an exactly-4-digit last four, and any full SSN
 * pattern in free-text fields rejects the whole extraction. On ANY
 * failure nothing is stored and a diagnostic is recorded via
 * recordAnthropicDiagnostic — a failed extraction never leaves
 * partial data behind. This module returns validated ReportDocuments
 * only; it does NOT call runAudit — the audit-run route does that.
 *
 * Text sources (P2-7): a .txt file decodes directly and a .docx file
 * resolves to plain text first (lib/audit/report-text.ts), then the
 * model prompt receives that text — chunked by lines, not pages.
 * Bureau attribution for text is prompt-only and weaker than the PDF
 * path (no page structure to split a merged file on); see the
 * text-source note in buildPrompt and the limits in report-text.ts.
 *
 * SSN digit-run rule (read carefully): ZIP codes (5 digits),
 * balances, and dates legitimately contain long digit runs, so a
 * 5+-digit run anywhere in the raw JSON is NOT a rejection. What is
 * rejected is a full-SSN pattern — the dashed XXX-XX-XXXX form,
 * scanned across every string value (it can never be a ZIP, balance,
 * or ISO date) — and a 9-consecutive-digit run, scanned only in
 * free-text string fields (remarks, specialComment, notes, names,
 * creditor/company names), where no legitimate 9-digit run exists.
 * The lastFour fields are validated structurally instead: exactly
 * four digits, nothing else.
 */

import { parsePrintedAccountNumber } from "./account-number";
import { PDFDocument } from "pdf-lib";
import { createHmac } from "crypto";
import {
  checkExtractedTextLength,
  chunkReportText,
  decodeReportText,
  DOCX_MIME_TYPE,
  extractDocxText,
  TEXT_MIME_TYPE,
  type TextChunk,
} from "./report-text";
import { callAnthropic, getAnthropicModel, isAnthropicConfigured, recordAnthropicDiagnostic, type AnthropicMessageContent } from "@/lib/integrations/anthropic-client";
import { looksLikeFullSsn } from "@/lib/foundation/masking";
import { accountIdentityKey } from "./ingestion";
import { creditorsCompatible } from "./account-linking";
import { maskReportNumber } from "@/lib/onboarding/upload";
import { BUREAUS, type Bureau } from "@/lib/onboarding/first-look";
import type {
  PaymentGrid,
  AccountInput,
  AddressInput,
  EmployerInput,
  InquiryInput,
  PersonalInfoInput,
  PublicRecordInput,
  ReportContent,
  ReportDocument,
} from "./types";

/** The user-facing reason shown when a model or validation failure
 *  means the report could not be read. Plain words, no model prose,
 *  no key, no file content. */
export const EXTRACTION_UNREADABLE_REASON =
  "We couldn't read this report yet — check the file is a readable PDF, clear photo, text file, or Word document and try again";

/** The user-facing reason when the model is not connected. */
export const EXTRACTION_NOT_CONNECTED_REASON = "The report reader is not connected yet — try again later.";

export type ExtractBureau = Bureau | "merged";

export interface ExtractReportInput {
  bureau: ExtractBureau;
  fileName: string;
  fileType: string;
  bytes: Buffer;
  /** Called as pages finish reading (live progress bar, 2026-11-22). */
  onProgress?: (pagesRead: number, pagesTotal: number) => void;
}

export interface ExtractReportCounts {
  accounts: number;
  inquiries: number;
  publicRecords: number;
}

export type ExtractReportResult =
  | {
      ok: true;
      documents: ReportDocument[];
      /** Items the model could not attribute to a bureau — reported,
       *  never silently assigned. */
      unattributed: unknown[];
      counts: ExtractReportCounts;
      /** Chunks that failed even after a repair retry. Their pages
       *  are NOT in the documents above; the rest of the report
       *  stands (PARTIAL) and the caller must say which part failed.
       *  Absent (undefined) when nothing failed. */
      partial?: ChunkFailure[];
    }
  | { ok: false; reason: string; userReason?: string };

/** One page-range chunk that could not be read, even after a repair
 *  retry. `reason` is the structural validation reason; the caller
 *  maps it to plain words with userReasonForExtractionFailure.
 *  `label` is the plain-words span for a non-paged source: for a
 *  text chunk it reads "lines X–Y" and startPage/endPage hold the
 *  line numbers. The UI shows the label when present, so a text
 *  failure is never mislabelled as pages. */
export interface ChunkFailure {
  startPage: number;
  endPage: number;
  reason: string;
  label?: string;
}

const MAX_TOKENS = 16_384;
const TIMEOUT_MS = 120_000;

/**
 * Pages per model call. Token budget, not a guess: a dense report
 * page holds at most ~8 accounts; one account's JSON is ~120–200
 * output tokens, so a 5-page chunk tops out near 8,000 output
 * tokens — about half the 16,384 cap, leaving ~2x headroom for
 * personal info, inquiries, public records, and payment-history
 * grids. Input is ~1,000–2,000 tokens per page for Haiku's native
 * PDF reading, so a chunk is ~5,000–10,000 input tokens. A 31-page
 * report becomes 7 chunks; a 22-page report becomes 5.
 */
export const CHUNK_PAGES = 5;

/**
 * Max chunk model calls in flight while reading a long report
 * (F-3). Chunks are independent — the merge dedupes afterwards —
 * so they run in parallel, but unbounded parallelism would spike
 * Anthropic concurrency and token spend on one upload, so the pool
 * stays small. A 31-page report is 7 chunks: 7 sequential waves of
 * ~10–20s become 3 waves (ceil(7/3)), ~30–60s wall clock.
 */
export const EXTRACTION_CONCURRENCY = 3;

/**
 * Run async tasks with at most `limit` in flight, collecting
 * results in task order (not completion order) so the caller sees
 * exactly the ordering a sequential loop would produce — the
 * merge, the partial-failure list, and the "first failure wins"
 * reason are all order-sensitive. No new dependency: a few lines
 * of workers pulling from a shared index.
 */
async function runWithConcurrencyLimit<T>(tasks: (() => Promise<T>)[], limit: number): Promise<T[]> {
  const results: T[] = new Array<T>(tasks.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < tasks.length) {
      const index = next;
      next += 1;
      results[index] = await tasks[index]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, () => worker()));
  return results;
}

/**
 * Plain-words version of a structural extraction failure, for the
 * consumer-facing banner. The structural reason stays in the
 * diagnostic (and in `reason`); this is what the session stores as
 * the failure reason. Never contains model prose, keys, or file
 * content.
 */
export function userReasonForExtractionFailure(reason: string): string {
  if (/not valid JSON/i.test(reason)) {
    return "We couldn't read this report yet — the reader returned a result we couldn't use. Upload the file again to try again.";
  }
  if (/Social Security/i.test(reason)) {
    return "The model output contains a full Social Security number. Only the last four may be stored.";
  }
  if (/took too long|exceeded .*ms/i.test(reason)) {
    return "We couldn't read this report yet — the reader took too long to answer. Upload the file again to try again.";
  }
  if (/not connected/i.test(reason)) {
    return EXTRACTION_NOT_CONNECTED_REASON;
  }
  if (/No file bytes/i.test(reason) || /not a PDF/i.test(reason)) {
    return reason;
  }
  return "We couldn't read this report yet — some details came back in an unexpected format. Upload the file again to try again.";
}

const INQUIRY_TYPES = ["hard", "soft", "promotional", "account_review", "collection", "unknown"] as const;
const PUBLIC_RECORD_KINDS = ["bankruptcy", "judgment", "lien", "other"] as const;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * Month-only date (YYYY-MM): real reports often print inquiries
 * with month and year only. Accepted as printed — never invent a
 * day (chain fix round 2). Age-dependent checks skip month-precision
 * dates (see isFullIsoDate in lib/audit/dates.ts); display formats
 * them as "August 2026".
 */
const MONTH_DATE = /^\d{4}-\d{2}$/;
/** The dashed full-SSN form. It can never be a ZIP code, a balance,
 *  or an ISO date, so it is safe to scan across every string value. */
const DASHED_SSN = /\d{3}-\d{2}-\d{4}/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIsoDateOrNull(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || (typeof value === "string" && ISO_DATE.test(value));
}

function isNumberOrNull(value: unknown): value is number | null | undefined {
  return value === undefined || value === null || typeof value === "number";
}

function isStringOrNull(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || typeof value === "string";
}

/**
 * Lenient boolean coercion (extraction fix, 2026-11-19): the model
 * often answers a boolean field with "Yes"/"No", "true"/"false", or
 * 1/0 instead of a JSON boolean. Those are unambiguous, so they are
 * accepted. Returns the boolean, null when the field is absent, or
 * "invalid" when the value is genuinely uninterpretable — which then
 * fails the chunk (with a repair retry), never the whole report.
 * Only the representations listed here are accepted; anything else
 * ("maybe", 2, an object) is invalid, never guessed.
 */
function coerceBoolean(value: unknown): boolean | null | "invalid" {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (value === 1) return true;
    if (value === 0) return false;
    return "invalid";
  }
  if (typeof value === "string") {
    const t = value.trim().toLowerCase();
    if (t === "true" || t === "yes") return true;
    if (t === "false" || t === "no") return false;
    return "invalid";
  }
  return "invalid";
}

/**
 * A last-four may arrive as a JSON number (1234) when the model
 * drops the quotes — but only when it is exactly four digits.
 * A shorter number (123) is not a last four, and a longer one is
 * not either; both stay rejections, exactly as before.
 *
 * A masked form ("....1234", "•••• 1234", "****1234") is also
 * accepted: real reports print the number masked, and the model
 * may echo the mask. Only a leading run of mask characters is
 * stripped — the digits themselves must be exactly four, so a full
 * account number (16 digits, or digits with internal separators)
 * never coerces into a last four; it stays a rejection.
 */
function coerceLastFour(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d{4}$/.test(trimmed)) return trimmed;
    const masked = trimmed.match(/^[•*.\-xX\s]{1,12}(\d{4})$/);
    if (masked) return masked[1];
    return null;
  }
  if (typeof value === "number" && Number.isInteger(value) && value >= 1000 && value <= 9999) {
    return String(value);
  }
  return null;
}

function asStringArray(value: unknown): string[] | null | undefined {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) return undefined;
  return value as string[];
}

/**
 * Collect every string value in a parsed value (for the dashed-SSN
 * scan) and every free-text string (for the 9-digit scan). Free-text
 * fields are the ones a human could type an SSN into — remarks,
 * special comments, notes, names, creditor / company names, street
 * addresses — never a numeric, date, or code field.
 */
function collectStrings(value: unknown, freeTextKeys: Set<string>, out: { all: string[]; freeText: string[] }, key = ""): void {
  if (typeof value === "string") {
    out.all.push(value);
    if (freeTextKeys.has(key)) out.freeText.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, freeTextKeys, out, key);
    return;
  }
  if (isRecord(value)) {
    for (const [k, v] of Object.entries(value)) collectStrings(v, freeTextKeys, out, k);
  }
}

const FREE_TEXT_KEYS = new Set([
  "legalName",
  "nameVariations",
  "street",
  "creditor",
  "originalCreditor",
  "remarks",
  "specialComment",
  "notes",
  "company",
  "status",
  "furnisherAddress",
]);

/**
 * Validate one account exactly: creditor must be a non-empty string.
 * Every other known field is type-checked; a wrong type rejects the
 * account (all-or-nothing). Unknown fields are dropped, never carried
 * into the document. Returns the cleaned AccountInput, or a reason
 * string on failure.
 *
 * accountLastFour (chain fix round 2): ABSENT or null means the
 * report prints no account number for this account — the account is
 * KEPT with accountLastFour null, counted as examined, and flagged
 * downstream as missing the identifier ("account number not printed
 * on the report"). A PRESENT but malformed value (too few digits, a
 * full number, a non-numeric string) still rejects the account:
 * findings validation is not weakened — the lock-in test in
 * tests/extraction-legal-name-empty-chunk.test.ts pins the "12"
 * case as a chunk failure. Never invent digits.
 */
export function validateAccount(raw: unknown, bureau: Bureau): AccountInput | string {
  if (!isRecord(raw)) return `An account on the ${bureau} report is not an object.`;
  const creditor = raw.creditor;
  if (typeof creditor !== "string" || creditor.trim().length === 0) {
    return `An account on the ${bureau} report has no creditor name.`;
  }
  // Account number (2026-11-22): read the number AS PRINTED — Equifax
  // shows the end ("*4821", "*KQWP"), TransUnion and Experian show the
  // start ("411111222233****", "000987XXXXX") or the whole number.
  // Only a safe truncation is kept (first 6 / last 4). An unreadable
  // value never drops the account — it is kept and flagged.
  const printed = parsePrintedAccountNumber(raw.accountNumber ?? null);
  const legacy = raw.accountLastFour !== undefined && raw.accountLastFour !== null ? parsePrintedAccountNumber(String(raw.accountLastFour)) : null;
  const lastFour = printed.lastFour ?? legacy?.lastFour ?? coerceLastFour(raw.accountLastFour) ?? null;
  const prefix = printed.prefix ?? legacy?.prefix ?? null;
  const tag = accountNumberTag(raw.accountNumber ?? raw.accountLastFour ?? null);
  const account: AccountInput = {
    creditor: creditor.trim(),
    accountLastFour: lastFour,
    accountNumberPrefix: prefix,
    ...(tag ? { accountNumberTag: tag } : {}),
    accountNumberDisplay: printed.display ?? legacy?.display ?? (lastFour ? `ending ${lastFour}` : null),
  };
  const stringFields = [
    "originalCreditor",
    "accountType",
    "portfolioType",
    "responsibility",
    "status",
    "paymentStatus",
    "paymentRating",
    "remarks",
    "specialComment",
    "complianceConditionCode",
    "ownership",
    // §5 per-account field (S2-05): terms as printed on the report.
    "terms",
  ] as const;
  for (const field of stringFields) {
    if (!isStringOrNull(raw[field])) return `Account "${creditor}" on the ${bureau} report has a non-string ${field}.`;
    if (typeof raw[field] === "string") account[field] = raw[field] as string;
  }
  const numberFields = [
    "balance",
    "originalBalance",
    "highCredit",
    "creditLimit",
    "scheduledPayment",
    "pastDue",
    "chargeOffAmount",
  ] as const;
  for (const field of numberFields) {
    if (!isNumberOrNull(raw[field])) return `Account "${creditor}" on the ${bureau} report has a non-numeric ${field}.`;
    if (typeof raw[field] === "number") account[field] = raw[field] as number;
  }
  const dateFields = [
    "dateOpened",
    "dateClosed",
    "dateOfLastPayment",
    // §5 per-account field (S2-05): last activity, when supplied.
    "lastActivity",
    "dofd",
    "chargeOffDate",
    "dateReported",
    "estimatedRemovalDate",
    "dischargedDate",
    "placementDate",
    "transferDate",
  ] as const;
  for (const field of dateFields) {
    if (!isIsoDateOrNull(raw[field])) return `Account "${creditor}" on the ${bureau} report has a non-ISO ${field}.`;
    if (typeof raw[field] === "string") account[field] = raw[field] as string;
  }
  if (raw.disputeNotation !== undefined) {
    const coerced = coerceBoolean(raw.disputeNotation);
    if (coerced === "invalid") return `Account "${creditor}" on the ${bureau} report has a non-boolean disputeNotation.`;
    if (typeof coerced === "boolean") account.disputeNotation = coerced;
  }
  // Furnisher address, as printed on the report for this account
  // (§5: "furnisher address if shown"). A non-string rejects the
  // account (all-or-nothing, like every other field); an empty or
  // whitespace-only value means the report shows no address, so
  // nothing is stored — absent means absent, never invented.
  if (raw.furnisherAddress !== undefined && raw.furnisherAddress !== null) {
    if (typeof raw.furnisherAddress !== "string") return `Account "${creditor}" on the ${bureau} report has a non-string furnisher address.`;
    const trimmed = raw.furnisherAddress.trim();
    if (trimmed.length > 0) account.furnisherAddress = trimmed;
  }
  if (raw.paymentHistory !== undefined && raw.paymentHistory !== null) {
    if (!isRecord(raw.paymentHistory)) return `Account "${creditor}" on the ${bureau} report has a malformed payment history.`;
    const grid: Record<string, string> = {};
    for (const [month, mark] of Object.entries(raw.paymentHistory)) {
      // A mark written as a number (30 for "30") is the same mark;
      // an empty month is skipped. One odd mark never costs the page.
      if (mark === null || mark === undefined || mark === "") continue;
      if (typeof mark === "number" && Number.isFinite(mark)) {
        grid[month] = String(mark);
        continue;
      }
      if (typeof mark !== "string") return `Account "${creditor}" on the ${bureau} report has a non-string payment mark.`;
      grid[month] = mark;
    }
    account.paymentHistory = grid;
  }
  if (raw.notes !== undefined) {
    if (typeof raw.notes !== "string") return `Account "${creditor}" on the ${bureau} report has a non-string notes field.`;
    account.notes = raw.notes;
  }
  // §4.2 per-item page (S2-02): the report page this account was
  // read from, when the model can see it. A non-integer or negative
  // page rejects the account; absence means document-level
  // attribution (pageKnown false), never an invented page.
  if (raw.pageNumber !== undefined && raw.pageNumber !== null) {
    if (typeof raw.pageNumber !== "number" || !Number.isInteger(raw.pageNumber) || raw.pageNumber < 1) {
      return `Account "${creditor}" on the ${bureau} report has a non-integer page number.`;
    }
    account.pageNumber = raw.pageNumber;
  }
  if (raw.continuedFromPreviousPage === true) CONTINUATION.add(account);
  if (typeof raw.accountNumber === "string" && raw.accountNumber.trim().length > 0) NUMBER_PRINTED.add(account);
  return account;
}

/** Accounts the model marked as the rest of an account whose block
 *  began before its chunk (2026-11-22). Transient — never stored. */
const CONTINUATION = new WeakSet<AccountInput>();
/** Accounts that print an account number, even one masked so fully
 *  nothing is readable (Experian "XX"): a real account, never a
 *  spill-over fragment. Transient. */
const NUMBER_PRINTED = new WeakSet<AccountInput>();

const NUMBER_FIELDS = ["accountLastFour", "accountNumberPrefix", "accountNumberTag", "accountNumberDisplay"] as const;

function hasNumber(a: AccountInput): boolean {
  return Boolean(a.accountLastFour || a.accountNumberPrefix);
}

/**
 * Chunk-boundary stitching (2026-11-22). A report is read in 5-page
 * chunks; an account whose block runs across a chunk boundary came
 * back as two rows — the head (with the name, sometimes no number)
 * and the tail (the rest, read as a separate "account" with no
 * number). Live on a real TransUnion report this produced three
 * phantom accounts. The tail is folded into the head: the head keeps
 * its identity, every field the tail printed fills or replaces the
 * head's (a field printed on the next page can only have been
 * guessed by the head's chunk), payment months are combined.
 * Returns the merged account, or null when the two are not one
 * account (both carry account numbers, or the names and printed
 * dates disagree without the model's continuation mark).
 */
const TRADELINE_FIELDS = [
  "balance", "status", "paymentStatus", "accountType", "dateOpened", "dateReported", "dateClosed",
  "dateOfLastPayment", "highCredit", "creditLimit", "originalBalance", "pastDue", "chargeOffAmount",
  "scheduledPayment", "remarks", "terms", "dofd",
] as const;

export function hasTradelineData(a: AccountInput): boolean {
  if (hasNumber(a) || NUMBER_PRINTED.has(a)) return true;
  if (a.paymentHistory && Object.keys(a.paymentHistory).length > 0) return true;
  const rec = a as unknown as Record<string, unknown>;
  return TRADELINE_FIELDS.some((f) => rec[f] !== undefined && rec[f] !== null && rec[f] !== "");
}

/** A creditor name with the model's own annotations removed
 *  ("CAPITAL ONE BANK USA NA - Closed (heading only; …)"). */
function bareCreditor(name: string): string {
  return name.replace(/\(.*?\)/g, " ").replace(/\s+-\s+(open|closed|paid|charge ?off).*$/i, " ").trim();
}

/**
 * Order-independent fragment pass (2026-11-22), run after all chunks
 * merge, only for a report that prints a number on nearly every
 * account. A row with no account number printed at all is folded into
 * the one same-creditor numbered account on the same page or the page
 * before (a tail that spilled over) or the page after (a heading that
 * printed above a block on the next page). A fragment with no such
 * neighbour, or with two, stays — it may be a real account.
 */
export function absorbFragments(accounts: AccountInput[]): AccountInput[] {
  const out = [...accounts];
  for (let i = out.length - 1; i >= 0; i--) {
    const f = out[i];
    if (hasNumber(f) || NUMBER_PRINTED.has(f) || f.pageNumber == null) continue;
    const name = bareCreditor(f.creditor);
    // A tail never repeats the header's balance; a bare heading has
    // neither balance nor open date. A row with its own balance and
    // open date is a real account whose number was not read.
    const tailLike = CONTINUATION.has(f) || f.balance == null;
    const headingLike = f.balance == null && f.dateOpened == null;
    const near = out.filter((a) => {
      if (a === f || !hasNumber(a) || a.pageNumber == null) return false;
      if (!creditorsCompatible(bareCreditor(a.creditor), name)) return false;
      const gap = f.pageNumber! - a.pageNumber;
      return ((tailLike || sameAccountReread(a, f)) && gap >= 0 && gap <= 2) || (headingLike && gap === -1);
    });
    let target: AccountInput | undefined = near.length === 1 ? near[0] : undefined;
    // A name the model made up for a block with no heading on its
    // page ("Unidentified … (creditor heading not printed on page 11)")
    // is no name at all: such a tail belongs to the numbered account
    // listed right before it, on its page or the one before.
    if (!target && near.length === 0 && tailLike && isPlaceholderCreditor(f.creditor)) {
      for (let j = i - 1; j >= 0; j--) {
        const a = out[j];
        if (!hasNumber(a) || a.pageNumber == null) continue;
        const gap = f.pageNumber! - a.pageNumber;
        if (gap >= 0 && gap <= 1) target = a;
        break;
      }
    }
    if (!target) continue;
    // A tail carries the values printed with it; a heading above the
    // block only fills gaps.
    const isTail = f.pageNumber! >= target.pageNumber!;
    const merged = isTail ? stitchBoundaryAccounts(target, f, true) : fillGaps(target, f);
    if (!merged) continue;
    out[out.indexOf(target)] = merged;
    out.splice(i, 1);
  }
  return out;
}

/** A numberless row that repeats a numbered account's key amounts
 *  and dates (at least two of them, all equal) is that account read
 *  a second time (live: a TransUnion summary row re-read as a block). */
function sameAccountReread(a: AccountInput, f: AccountInput): boolean {
  const keys = ["balance", "dateOpened", "originalBalance", "highCredit", "creditLimit", "pastDue"] as const;
  let overlap = 0;
  for (const k of keys) {
    if (a[k] == null || f[k] == null) continue;
    if (a[k] !== f[k]) return false;
    overlap += 1;
  }
  return overlap >= 2;
}

function isPlaceholderCreditor(name: string): boolean {
  return /\b(unidentified|unknown|not printed|no creditor|unnamed|heading)\b/i.test(name);
}

function fillGaps(target: AccountInput, extra: AccountInput): AccountInput {
  const out: AccountInput = { ...target };
  const rec = out as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(extra)) {
    if (k === "creditor" || k === "pageNumber" || v === undefined || v === null || v === "") continue;
    if (rec[k] == null) rec[k] = v;
  }
  return out;
}

export function stitchBoundaryAccounts(head: AccountInput, tail: AccountInput, marked: boolean): AccountInput | null {
  if (hasNumber(head) && hasNumber(tail)) {
    const same =
      (head.accountLastFour ?? null) === (tail.accountLastFour ?? null) &&
      (head.accountNumberPrefix ?? null) === (tail.accountNumberPrefix ?? null) &&
      (head.accountNumberTag ?? null) === (tail.accountNumberTag ?? null);
    if (!same) return null;
  }
  if (!marked) {
    if (!creditorsCompatible(head.creditor, tail.creditor)) return null;
    for (const f of ["dateOpened", "creditLimit", "highCredit", "originalBalance"] as const) {
      if (head[f] != null && tail[f] != null && head[f] !== tail[f]) return null;
    }
  }
  const out: AccountInput = { ...head };
  const rec = out as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(tail)) {
    if (v === undefined || v === null || v === "") continue;
    if (k === "creditor" || k === "pageNumber") continue;
    if ((NUMBER_FIELDS as readonly string[]).includes(k)) {
      if (rec[k] == null) rec[k] = v;
      continue;
    }
    if (k === "paymentHistory" && typeof v === "object") {
      out.paymentHistory = { ...(head.paymentHistory ?? {}), ...(v as PaymentGrid) };
      continue;
    }
    rec[k] = v;
  }
  if (head.pageNumber == null && tail.pageNumber != null) out.pageNumber = tail.pageNumber;
  return out;
}

/**
 * Normalize a legal name the model returned in a shape other than
 * the plain string the prompt asks for (extraction fix,
 * 2026-11-21). A real Experian report's later chunks failed the
 * whole chunk with "non-string legal name" — and the prompt's own
 * shape says "string or null", so a null is the model following the
 * prompt, while a name printed in parts comes back as an object
 * ({ first, last }) or a list. The name is identification metadata,
 * not a finding: a malformed name must never void the accounts,
 * inquiries, and findings in the same chunk. Normalize what can be
 * joined into one plain string; anything else means "no name on
 * this chunk" — never a failure, never an invented name.
 */
function normalizeLegalName(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (Array.isArray(value)) {
    const parts = value
      .filter((v): v is string => typeof v === "string")
      .map((v) => v.trim())
      .filter((v) => v.length > 0);
    return parts.length > 0 ? parts.join(" ") : null;
  }
  if (isRecord(value)) {
    // A whole-name key first, then the parts in reading order.
    for (const key of ["legalName", "fullName", "name"] as const) {
      const v = value[key];
      if (typeof v === "string" && v.trim().length > 0) return v.trim();
    }
    const parts: string[] = [];
    for (const key of ["prefix", "first", "firstName", "middle", "middleName", "last", "lastName", "suffix"] as const) {
      const v = value[key];
      if (typeof v === "string" && v.trim().length > 0) parts.push(v.trim());
    }
    return parts.length > 0 ? parts.join(" ") : null;
  }
  return null;
}

function validatePersonalInfo(raw: unknown, bureau: Bureau): PersonalInfoInput | string {
  if (raw === undefined || raw === null) return {};
  if (!isRecord(raw)) return `The ${bureau} report has a malformed personal-information section.`;
  const info: PersonalInfoInput = {};
  if (raw.legalName !== undefined) {
    const normalized = normalizeLegalName(raw.legalName);
    if (normalized !== null) info.legalName = normalized;
  }
  if (raw.nameVariations !== undefined) {
    const variations = asStringArray(raw.nameVariations);
    if (variations === undefined) return `The ${bureau} report has a malformed name-variations list.`;
    if (variations) info.nameVariations = variations;
  }
  if (raw.dateOfBirth !== undefined) {
    if (!isIsoDateOrNull(raw.dateOfBirth)) return `The ${bureau} report has a non-ISO date of birth.`;
    if (typeof raw.dateOfBirth === "string") info.dateOfBirth = raw.dateOfBirth;
  }
  if (raw.ssnLastFour !== undefined && raw.ssnLastFour !== null) {
    const coerced = coerceLastFour(raw.ssnLastFour);
    if (coerced === null) {
      return `The ${bureau} report has an SSN last-four that is not exactly 4 digits.`;
    }
    info.ssnLastFour = coerced;
  }
  for (const flag of ["deceased", "fraudVictimFlag", "identityTheftIndicator"] as const) {
    const coerced = coerceBoolean(raw[flag]);
    if (coerced === "invalid") return `The ${bureau} report has a non-boolean ${flag}.`;
    if (typeof coerced === "boolean") info[flag] = coerced;
  }
  return info;
}

function validateAddresses(raw: unknown, bureau: Bureau): AddressInput[] | string {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return `The ${bureau} report has a malformed addresses section.`;
  const out: AddressInput[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) return `The ${bureau} report has a malformed address.`;
    const address: AddressInput = {};
    for (const field of ["street", "city", "state", "zip", "reportedDates"] as const) {
      if (!isStringOrNull(entry[field])) return `The ${bureau} report has a non-string address ${field}.`;
      if (typeof entry[field] === "string") address[field] = entry[field] as string;
    }
    const current = coerceBoolean(entry.current);
    if (current === "invalid") return `The ${bureau} report has a non-boolean address current flag.`;
    if (typeof current === "boolean") address.current = current;
    const neverAssociated = coerceBoolean(entry.neverAssociated);
    if (neverAssociated === "invalid") return `The ${bureau} report has a non-boolean address neverAssociated flag.`;
    if (typeof neverAssociated === "boolean") address.neverAssociated = neverAssociated;
    out.push(address);
  }
  return out;
}

function validateEmployers(raw: unknown, bureau: Bureau): EmployerInput[] | string {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return `The ${bureau} report has a malformed employers section.`;
  const out: EmployerInput[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) return `The ${bureau} report has a malformed employer.`;
    if (!isStringOrNull(entry.name)) return `The ${bureau} report has a non-string employer name.`;
    const current = coerceBoolean(entry.current);
    if (current === "invalid") return `The ${bureau} report has a non-boolean employer current flag.`;
    const employer: EmployerInput = {};
    if (typeof entry.name === "string") employer.name = entry.name;
    if (typeof current === "boolean") employer.current = current;
    out.push(employer);
  }
  return out;
}

function validatePublicRecords(raw: unknown, bureau: Bureau): PublicRecordInput[] | string {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return `The ${bureau} report has a malformed public-records section.`;
  const out: PublicRecordInput[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) return `The ${bureau} report has a malformed public record.`;
    const kind = entry.kind;
    if (typeof kind !== "string" || !(PUBLIC_RECORD_KINDS as readonly string[]).includes(kind)) {
      return `The ${bureau} report has a public record with an unknown kind.`;
    }
    const record: PublicRecordInput = { kind: kind as PublicRecordInput["kind"] };
    if (entry.chapter !== undefined) {
      if (typeof entry.chapter !== "string") return `The ${bureau} report has a non-string bankruptcy chapter.`;
      record.chapter = entry.chapter;
    }
    for (const field of ["filedDate", "dischargeDate"] as const) {
      if (!isIsoDateOrNull(entry[field])) return `The ${bureau} report has a non-ISO public-record ${field}.`;
      if (typeof entry[field] === "string") record[field] = entry[field] as string;
    }
    if (entry.status !== undefined) {
      if (typeof entry.status !== "string") return `The ${bureau} report has a non-string public-record status.`;
      record.status = entry.status;
    }
    if (!isNumberOrNull(entry.balance)) return `The ${bureau} report has a non-numeric public-record balance.`;
    if (typeof entry.balance === "number") record.balance = entry.balance;
    for (const flag of ["vacated", "paid", "notMine"] as const) {
      const coerced = coerceBoolean(entry[flag]);
      if (coerced === "invalid") return `The ${bureau} report has a non-boolean public-record ${flag}.`;
      if (typeof coerced === "boolean") record[flag] = coerced;
    }
    // §4.2 per-item page (S2-02).
    if (entry.pageNumber !== undefined && entry.pageNumber !== null) {
      if (typeof entry.pageNumber !== "number" || !Number.isInteger(entry.pageNumber) || entry.pageNumber < 1) {
        return `The ${bureau} report has a public record with a non-integer page number.`;
      }
      record.pageNumber = entry.pageNumber;
    }
    out.push(record);
  }
  return out;
}

function validateInquiries(raw: unknown, bureau: Bureau): InquiryInput[] | string {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return `The ${bureau} report has a malformed inquiries section.`;
  const out: InquiryInput[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) return `The ${bureau} report has a malformed inquiry.`;
    if (typeof entry.company !== "string" || entry.company.trim().length === 0) {
      return `The ${bureau} report has an inquiry with no company name.`;
    }
    if (typeof entry.date !== "string" || (!ISO_DATE.test(entry.date) && !MONTH_DATE.test(entry.date))) {
      return `Inquiry "${entry.company}" on the ${bureau} report has no ISO date.`;
    }
    // An unrecognized type must NEVER fail the whole read (fix
    // round 3, 2026-11-22): live, the model called the synthetic
    // fixture's "QuickCash Online" inquiry an unknown type on the
    // first upload and the entire extraction failed; the same file
    // passed on retry. The type is the model's guess about the
    // inquiry's kind, not a fact the read depends on — normalize
    // it (case-insensitive), and map anything unrecognized,
    // missing, or non-string to "unknown" instead of inventing
    // hard/soft. Downstream treats only "hard" as disputable
    // (checks.ts, comparison.ts); an "unknown" inquiry still
    // counts, still shows for the consumer to answer, and the
    // consumer's own basis (recognized / not recognized) decides
    // what happens to it.
    const type =
      typeof entry.type === "string" && (INQUIRY_TYPES as readonly string[]).includes(entry.type.trim().toLowerCase())
        ? entry.type.trim().toLowerCase()
        : "unknown";
    const inquiry: InquiryInput = { company: entry.company.trim(), date: entry.date, type };
    if (entry.consumerBasis !== undefined && entry.consumerBasis !== null) {
      if (!["authorized", "not_authorized", "not_recognized"].includes(entry.consumerBasis as string)) {
        return `Inquiry "${entry.company}" on the ${bureau} report has an unknown consumerBasis.`;
      }
      inquiry.consumerBasis = entry.consumerBasis as InquiryInput["consumerBasis"];
    }
    if (entry.freezeOrAlertInPlace !== undefined) {
      const coerced = coerceBoolean(entry.freezeOrAlertInPlace);
      if (coerced === "invalid") {
        return `Inquiry "${entry.company}" on the ${bureau} report has a non-boolean freezeOrAlertInPlace.`;
      }
      if (typeof coerced === "boolean") inquiry.freezeOrAlertInPlace = coerced;
    }
    // §4.2 per-item page (S2-02).
    if (entry.pageNumber !== undefined && entry.pageNumber !== null) {
      if (typeof entry.pageNumber !== "number" || !Number.isInteger(entry.pageNumber) || entry.pageNumber < 1) {
        return `Inquiry "${entry.company}" on the ${bureau} report has a non-integer page number.`;
      }
      inquiry.pageNumber = entry.pageNumber;
    }
    out.push(inquiry);
  }
  return out;
}

function validateContent(raw: unknown, bureau: Bureau): ReportContent | string {
  if (raw === undefined || raw === null) return {};
  if (!isRecord(raw)) return `The ${bureau} report has a malformed content section.`;
  const personalInfo = validatePersonalInfo(raw.personalInfo, bureau);
  if (typeof personalInfo === "string") return personalInfo;
  const addresses = validateAddresses(raw.addresses, bureau);
  if (typeof addresses === "string") return addresses;
  const employers = validateEmployers(raw.employers, bureau);
  if (typeof employers === "string") return employers;
  if (raw.accounts !== undefined && raw.accounts !== null && !Array.isArray(raw.accounts)) {
    return `The ${bureau} report has a malformed accounts section.`;
  }
  const accounts: AccountInput[] = [];
  for (const entry of (raw.accounts as unknown[] | undefined) ?? []) {
    const account = validateAccount(entry, bureau);
    if (typeof account === "string") return account;
    accounts.push(account);
  }
  const publicRecords = validatePublicRecords(raw.publicRecords, bureau);
  if (typeof publicRecords === "string") return publicRecords;
  const inquiries = validateInquiries(raw.inquiries, bureau);
  if (typeof inquiries === "string") return inquiries;
  const content: ReportContent = {};
  if (Object.keys(personalInfo).length > 0) content.personalInfo = personalInfo;
  if (addresses.length > 0) content.addresses = addresses;
  if (employers.length > 0) content.employers = employers;
  if (accounts.length > 0) content.accounts = accounts;
  if (publicRecords.length > 0) content.publicRecords = publicRecords;
  if (inquiries.length > 0) content.inquiries = inquiries;
  return content;
}

/**
 * Validate the model's whole reply. Returns the cleaned per-bureau
 * contents plus the unattributed list, or a short structural reason.
 * Nothing here trusts the model: every field is checked before any
 * of it reaches a ReportDocument.
 *
 * NO_PER_BUREAU_REPORTS is also the signal extractChunkOnce
 * matches on: a chunked call whose pages hold no bureau content
 * (a disclosure/summary page) degrades to an empty chunk instead
 * of failing — see there. A whole-file call with no reports still
 * fails here, exactly as before.
 */
const NO_PER_BUREAU_REPORTS = "The model returned no per-bureau reports.";

function validateModelOutput(
  parsed: unknown,
  bureau: ExtractBureau,
): { contents: { bureau: Bureau; content: ReportContent; bureauDisputeAddress: string | null }[]; unattributed: unknown[]; reportDate: string | null; reportNumberLastFour: string | null } | string {
  if (!isRecord(parsed)) return "The model did not return a JSON object.";
  if (parsed.reports === undefined || !Array.isArray(parsed.reports) || parsed.reports.length === 0) {
    return NO_PER_BUREAU_REPORTS;
  }
  // SSN scan: dashed form across every string value; 9-digit runs
  // only in free-text fields (see the module header — ZIP codes,
  // balances, and dates legitimately contain long digit runs).
  const collected = { all: [] as string[], freeText: [] as string[] };
  collectStrings(parsed, FREE_TEXT_KEYS, collected);
  if (collected.all.some((s) => DASHED_SSN.test(s))) {
    return "The model output contains a full Social Security number. Only the last four may be stored.";
  }
  if (collected.freeText.some((s) => looksLikeFullSsn(s))) {
    return "The model output contains a full Social Security number in a free-text field. Only the last four may be stored.";
  }
  if (parsed.reportDate !== undefined && parsed.reportDate !== null && !ISO_DATE.test(String(parsed.reportDate))) {
    return "The model returned a report date that is not an ISO date.";
  }
  let reportNumberLastFour: string | null = null;
  if (parsed.reportNumberLastFour !== undefined && parsed.reportNumberLastFour !== null) {
    const coerced = coerceLastFour(parsed.reportNumberLastFour);
    if (coerced === null) {
      return "The model returned a report number that is not masked to its last four digits.";
    }
    reportNumberLastFour = coerced;
  }
  const unattributed = parsed.unattributed === undefined ? [] : parsed.unattributed;
  if (!Array.isArray(unattributed)) return "The model returned a malformed unattributed list.";
  const seen = new Set<Bureau>();
  const contents: { bureau: Bureau; content: ReportContent; bureauDisputeAddress: string | null }[] = [];
  for (const entry of parsed.reports as unknown[]) {
    if (!isRecord(entry)) return "The model returned a per-bureau report that is not an object.";
    const entryBureau = entry.bureau;
    if (typeof entryBureau !== "string" || !(BUREAUS as readonly string[]).includes(entryBureau)) {
      return "The model returned a report for an unknown bureau.";
    }
    const bureauValue = entryBureau as Bureau;
    if (seen.has(bureauValue)) return `The model returned two reports for ${bureauValue}.`;
    seen.add(bureauValue);
    if (bureau !== "merged" && bureauValue !== bureau) {
      return `The model attributed this report to ${bureauValue}, but it was uploaded as ${bureau}.`;
    }
    const content = validateContent(entry.content, bureauValue);
    if (typeof content === "string") return content;
    // §11.1 (S3-04): the bureau's dispute address as printed on
    // this report, when one appears. A non-string rejects the
    // report; an empty value means the report shows none — absent,
    // never invented.
    let bureauDisputeAddress: string | null = null;
    if (entry.bureauDisputeAddress !== undefined && entry.bureauDisputeAddress !== null) {
      if (typeof entry.bureauDisputeAddress !== "string") return `The model returned a non-string dispute address for ${bureauValue}.`;
      const trimmed = entry.bureauDisputeAddress.trim();
      if (trimmed.length > 0) bureauDisputeAddress = trimmed;
    }
    contents.push({ bureau: bureauValue, content, bureauDisputeAddress });
  }
  return {
    contents,
    unattributed,
    reportDate: typeof parsed.reportDate === "string" ? parsed.reportDate : null,
    reportNumberLastFour,
  };
}

/** Strip a ```json fence when the model wraps its JSON in one. */
function stripJsonFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return match ? match[1].trim() : trimmed;
}

/** Which span of the report one model call covers: PDF page ranges
 *  or plain-text line ranges. Text has no pages, so a text chunk is
 *  named by lines — the prompt, the partial-failure label, and the
 *  `pageNumber` values the model returns all follow the chunk kind. */
export type ChunkRef =
  | { kind: "pages"; startPage: number; endPage: number; totalPages: number }
  | { kind: "lines"; startLine: number; endLine: number; totalLines: number };

/** Keyed one-way tag of the printed unmasked characters (see
 *  AccountInput.accountNumberTag). Null when fewer than 3 are printed. */
export function accountNumberTag(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const visible = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/X{2,}/g, "");
  if (visible.length < 3) return null;
  const key = process.env.VAULT_ENCRYPTION_KEY || "muse-account-number-tag-v1";
  return createHmac("sha256", key).update(`acct:${visible}`).digest("hex").slice(0, 12);
}

function buildPrompt(bureau: ExtractBureau, chunk?: ChunkRef, textSource = false): string {
  const scope =
    bureau === "merged"
      ? "This file is a merged report holding all three bureaus — Experian, Equifax, and TransUnion. Split it by bureau section and attribute EVERY item to the bureau it appears under. A merged file may also lay the bureaus out as side-by-side columns (for example TransUnion | Experian | Equifax): read each column as that column's bureau only — a value in the TransUnion column belongs to TransUnion even when the same row shows a different value under Experian, and the three columns are never read as one column. An item that appears under no bureau section and in no bureau column, or that you cannot attribute confidently, goes in the `unattributed` list — never guess a bureau for it."
      : `This file is the ${bureau} report. Every item in it belongs to ${bureau}, even on pages that never print the name ${bureau} (Equifax pages, for example, show only "Credit Report" and a confirmation number). Always return the items under one report with bureau "${bureau}".`;
  const chunkLine = chunk
    ? chunk.kind === "pages"
      ? `This file holds pages ${chunk.startPage}–${chunk.endPage} of a ${chunk.totalPages}-page report. Extract ONLY what appears on these pages — never repeat an item from another part of the report. Page numbers in \`pageNumber\` are the full-report page numbers (${chunk.startPage}–${chunk.endPage}), not the page numbers inside this file.`
      : `This text holds lines ${chunk.startLine}–${chunk.endLine} of a ${chunk.totalLines}-line text report. Extract ONLY what appears on these lines — never repeat an item from another part of the report. There are no page numbers in a text report: leave \`pageNumber\` null.`
    : null;
  // Text-source note (P2-7): a .txt / .docx report has no page
  // structure to split a merged file on, so bureau attribution is
  // prompt-only and weaker than the PDF path. The instruction below
  // is the whole of the separation: attribute only on a named bureau
  // section, and when in doubt leave the item unattributed rather
  // than assigning it to the wrong bureau. Never claim PDF-grade
  // separation for these formats.
  const textNote = textSource
    ? "This report arrived as plain text (a .txt file, or text extracted from a Word document), so there are no page breaks and no page numbers. Attribute an item to a bureau ONLY when the surrounding text names that bureau's section (for example an 'Experian' heading). A file may also lay the bureaus out as side-by-side columns separated by | or tabs — read each column as its own bureau, never across columns as one bureau's values. An item under no bureau heading and in no bureau column goes in `unattributed` — never guess a bureau for it. One exception: if the file names exactly one bureau at the top (for example 'Bureau: Equifax'), that bureau is the section for the whole file — attribute every item in the file to it. A file naming two or three bureaus is still split by section, never lumped under one."
    : null;
  return [
    "You are reading a consumer credit report file so its contents can be audited. Extract exactly what is printed — nothing more, nothing less.",
    scope,
    ...(chunkLine ? [chunkLine] : []),
    ...(textNote ? [textNote] : []),
    "RULES — follow all of them:",
    "1. Extract exactly as printed. A blank or absent field is null — never invent a value, a date, a balance, or an account.",
    "2. Account numbers: copy each account number into `accountNumber` EXACTLY as the report prints it, keeping the bureau's masking characters — for example \"*4821\", \"*KQWP\", \"411111222233****\", \"000987XXXXX\", \"QXZRTA****\". Bureaus mask different ends of the number: some show only the last characters, some only the first; copy whichever part is printed. If the report prints the COMPLETE number with no masking at all, output ONLY its first 6 and last 4 characters with **** between them (for example \"371234****0011\") — never output a complete account number. When no account number is printed for an account, output `accountNumber: null` and keep the account — never invent characters, and never drop the account because the number is missing or unusual.",
    "3. Social Security number: the last 4 digits ONLY, in `ssnLastFour`. Never output a full SSN, in any field, in any form.",
    "4. Dates are ISO YYYY-MM-DD. A date printed in another form is converted to ISO; a date you cannot read is null. One exception: an inquiry dated only by month and year is `YYYY-MM` (for example \"2026-08\") — never invent a day for it.",
    "5. Money is a plain number (dollars, no commas, no $ sign), or null when not shown.",
    "6. Return ONLY a JSON object, no prose, no markdown, matching this shape exactly:",
    JSON.stringify({
      reportDate: "YYYY-MM-DD or null — the date printed on the report itself",
      reportNumberLastFour: "last 4 digits of the report/confirmation number, or null",
      accountBlocksCounted:
        "integer — before writing the accounts, count every separate account/tradeline block (each with its own creditor heading) that starts or continues on these pages, including closed, paid, collection and self-reported accounts; this number is checked against the accounts you return",
      reports: [
        {
          bureau: "Experian | Equifax | TransUnion",
          bureauDisputeAddress:
            "string or null — the bureau's dispute address as printed on this report, when one appears (the 'dispute' / 'contact us to dispute' address); null when the report shows none. Never guess it, never use a furnisher or collector address.",
          content: {
            personalInfo: {
              legalName: "plain string or null — the full name as printed, one string, never an object or a list of name parts",
              nameVariations: ["strings"],
              dateOfBirth: "YYYY-MM-DD or null",
              ssnLastFour: "exactly 4 digits or null",
              deceased: false,
              fraudVictimFlag: false,
            },
            addresses: [{ street: "string", city: "string", state: "string", zip: "string", current: true }],
            employers: [{ name: "string", current: true }],
            accounts: [
              {
                creditor: "string (required)",
                originalCreditor: "string or null",
                accountNumber: "the account number exactly as printed, masking included (\"*4821\", \"411111222233****\", \"000987XXXXX\"); a fully printed number as first 6 + **** + last 4; null when none is printed — never drop the account",
                accountType: "string or null",
                portfolioType: "string or null",
                responsibility: "individual | joint | authorized_user | other or null",
                status: "string or null",
                paymentStatus: "string or null",
                paymentRating: "string or null",
                balance: "number or null",
                originalBalance: "number or null",
                highCredit: "number or null",
                creditLimit: "number or null",
                scheduledPayment: "number or null",
                pastDue: "number or null",
                chargeOffAmount: "number or null",
                dateOpened: "YYYY-MM-DD or null",
                dateClosed: "YYYY-MM-DD or null",
                dateOfLastPayment: "YYYY-MM-DD or null",
                lastActivity: "YYYY-MM-DD or null — date of last activity, when the report supplies it",
                terms: "string or null — account terms as printed, e.g. \"48 months, $312/mo\"",
                dofd: "YYYY-MM-DD or null",
                chargeOffDate: "YYYY-MM-DD or null",
                dateReported: "YYYY-MM-DD or null",
                estimatedRemovalDate: "YYYY-MM-DD or null",
                paymentHistory: { "YYYY-MM": "OK | 30 | 60 | 90 | 120+ | CO | —" },
                remarks: "string or null",
                specialComment: "string or null",
                complianceConditionCode: "string or null",
                disputeNotation: "boolean or null",
                ownership: "string or null",
                furnisherAddress:
                  "string or null — the creditor/furnisher mailing address as printed on the report for this account, if shown; null when not shown. Never guess it from the creditor name, never use a bureau address.",
                dischargedDate: "YYYY-MM-DD or null",
                placementDate: "YYYY-MM-DD or null",
                transferDate: "YYYY-MM-DD or null",
                pageNumber: "integer or null — the report page this account appears on, when you can see it; null when you cannot tell",
                continuedFromPreviousPage:
                  "true ONLY when this is the rest of an account whose block began before the first page in this file (the top of the first page continues an account — its name/heading is not printed above these lines); otherwise false",
                notes: "string or null",
              },
            ],
            publicRecords: [
              {
                kind: "bankruptcy | judgment | lien | other",
                chapter: "string or null",
                filedDate: "YYYY-MM-DD or null",
                dischargeDate: "YYYY-MM-DD or null",
                status: "string or null",
                balance: "number or null",
                vacated: false,
                paid: false,
                notMine: false,
              },
            ],
            inquiries: [
              {
                company: "string (required)",
                date: "YYYY-MM-DD, or YYYY-MM when the report prints month and year only — never invent a day (required)",
                type: "hard | soft | promotional | account_review | collection | unknown — use unknown when the report does not say",
              },
            ],
          },
        },
      ],
      unattributed: [{ description: "what the item is, as printed", reason: "why it could not be attributed to a bureau" }],
    }),
    "7. A merged file holds all three bureaus: `reports` has one entry per bureau found (up to three). A single-bureau file has exactly one entry, for that bureau.",
    "8. Items that cannot be attributed to a bureau go in `unattributed` with a reason. Never assign an unattributed item to a bureau by guessing.",
    "9. A furnisher/creditor address is captured only as printed on the report for that account. Never guess it from the creditor name, never use a bureau address, never invent one.",
    "10. Every value belongs to the account block it is printed in. Never take a date, limit, balance or status from a neighbouring account. When an account's block runs past the last page of this file, extract only what is printed here and leave the rest null. When the first lines of the first page continue an account from an earlier page, return those lines as one account with `continuedFromPreviousPage: true`, using the creditor name printed nearest above them if any (otherwise the name the block shows), and never as a new account of its own.",
  ].join("\n");
}

/** One validated chunk result, ready to merge. `pages` are the
 *  full-report page numbers this chunk covered, so the merged
 *  documents can say which pages were actually read. */
interface ValidatedChunk {
  contents: { bureau: Bureau; content: ReportContent; bureauDisputeAddress: string | null }[];
  unattributed: unknown[];
  reportDate: string | null;
  reportNumberLastFour: string | null;
  pages: number[];
  /** The model's own count of account blocks on these pages (2026-11-22 completeness check). */
  accountBlocksCounted?: number | null;
}

/** Split a PDF into page-range chunks with pdf-lib. Returns null
 *  when pdf-lib cannot load the file (encrypted, corrupt, or not
 *  really a PDF) — the caller then falls back to a single model
 *  call on the whole file, which is the more lenient reader. */
async function splitPdfIntoChunks(
  bytes: Buffer,
): Promise<{ bytes: Buffer; startPage: number; endPage: number; totalPages: number }[] | null> {
  try {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const totalPages = src.getPageCount();
    if (totalPages <= 0) return null;
    const chunks: { bytes: Buffer; startPage: number; endPage: number; totalPages: number }[] = [];
    for (let start = 0; start < totalPages; start += CHUNK_PAGES) {
      const end = Math.min(start + CHUNK_PAGES, totalPages);
      const doc = await PDFDocument.create();
      const pages = await doc.copyPages(
        src,
        Array.from({ length: end - start }, (_, i) => start + i),
      );
      for (const page of pages) doc.addPage(page);
      chunks.push({
        bytes: Buffer.from(await doc.save()),
        startPage: start + 1,
        endPage: end,
        totalPages,
      });
    }
    return chunks;
  } catch {
    // pdf-lib cannot parse this file (encrypted, corrupt, or not
    // really a PDF): the caller falls back to a single model call
    // on the whole file, which is the more lenient reader.
    return null;
  }
}

/** One single-page PDF per page of a failed chunk (page numbers stay
 *  the full-report numbers). Null when pdf-lib cannot split it. */
async function splitChunkIntoPages(chunk: {
  bytes: Buffer;
  startPage: number;
  endPage: number;
  totalPages: number;
}): Promise<{ bytes: Buffer; startPage: number; endPage: number; totalPages: number }[] | null> {
  try {
    const src = await PDFDocument.load(chunk.bytes, { ignoreEncryption: true });
    const out: { bytes: Buffer; startPage: number; endPage: number; totalPages: number }[] = [];
    for (let i = 0; i < src.getPageCount(); i++) {
      const doc = await PDFDocument.create();
      const [page] = await doc.copyPages(src, [i]);
      doc.addPage(page);
      const n = chunk.startPage + i;
      out.push({ bytes: Buffer.from(await doc.save()), startPage: n, endPage: n, totalPages: chunk.totalPages });
    }
    return out;
  } catch {
    return null;
  }
}

type ChunkCallResult =
  | { ok: true; validated: ValidatedChunk }
  | { ok: false; reason: string };

/**
 * One model call for one chunk (or one whole file), then parse +
 * validate. `repairNote` is the previous attempt's failure reason,
 * fed back so the model can fix exactly what went wrong. A call
 * failure (timeout, no text, HTTP) returns the plain-words
 * unreadable reason — the chunk is retried once by the caller, and
 * the structural detail is already in the diagnostic the client
 * recorded.
 */
async function extractChunkOnce(
  bureau: ExtractBureau,
  fileName: string,
  fileType: string,
  bytes: Buffer,
  chunk: ChunkRef | null,
  repairNote: string | null,
  /** Plain-text chunk content (.txt / .docx path). When present the
   *  model receives the text itself — no document/image block — and
   *  `bytes`/`fileType` are unused for the call. */
  textContent?: string | null,
): Promise<ChunkCallResult> {
  const data = bytes.toString("base64");
  const isPdf = fileType === "application/pdf";
  const isText = textContent !== null && textContent !== undefined;
  const messages: { role: "user"; content: AnthropicMessageContent }[] = [
    {
      role: "user",
      content: [
        { type: "text", text: buildPrompt(bureau, chunk ?? undefined, isText) },
        ...(repairNote
          ? [
              {
                type: "text" as const,
                text: `Your previous output could not be used: ${repairNote} Return ONLY valid JSON matching the shape above, with that problem fixed. Do not add prose. Boolean fields are JSON booleans (true/false).`,
              },
            ]
          : []),
        isText
          ? { type: "text" as const, text: textContent }
          : isPdf
            ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
            : { type: "image", source: { type: "base64", media_type: fileType as "image/png" | "image/jpeg" | "image/webp", data } },
      ],
    },
  ];
  const result = await callAnthropic({
    system:
      "You extract structured data from consumer credit report files. " +
      "You return JSON only, exactly as printed, never inventing a value. " +
      "You never output a full Social Security number or a full account number.",
    messages,
    maxTokens: MAX_TOKENS,
    model: getAnthropicModel(),
    timeoutMs: TIMEOUT_MS,
    disableThinking: true,
  });
  if (!result.ok) {
    if (result.reason === "not_configured") {
      return { ok: false, reason: EXTRACTION_NOT_CONNECTED_REASON };
    }
    if (result.reason === "timeout") {
      return { ok: false, reason: `The model call took too long to answer (over ${TIMEOUT_MS / 1000}s).` };
    }
    return { ok: false, reason: EXTRACTION_UNREADABLE_REASON };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonFence(result.text));
  } catch {
    return { ok: false, reason: "The model output was not valid JSON." };
  }
  const validated = validateModelOutput(parsed, bureau);
  if (typeof validated === "string") {
    // A chunk whose pages hold no bureau content at all (the last
    // page of a real Experian report is a disclosure/summary page)
    // is an empty chunk, not a failed one: it contributes nothing
    // to the merge and is never a partial failure — the accounts,
    // inquiries, and findings in the other chunks still stand.
    // It is recorded here as an explicitly empty success (its page
    // range is carried in `pages`), never as a diagnostic: an empty
    // page is normal, and a diagnostic would count as a failure in
    // /api/status. A whole-file call (chunk === null) with no
    // reports still fails, exactly as before — nothing was read.
    if (validated === NO_PER_BUREAU_REPORTS && chunk !== null) {
      const unattributed = isRecord(parsed) && Array.isArray(parsed.unattributed) ? parsed.unattributed : [];
      return {
        ok: true,
        validated: {
          contents: [],
          unattributed,
          reportDate: null,
          reportNumberLastFour: null,
          pages:
            chunk.kind === "pages"
              ? Array.from({ length: chunk.endPage - chunk.startPage + 1 }, (_, i) => chunk.startPage + i)
              : [1],
        },
      };
    }
    return { ok: false, reason: validated };
  }
  const counted = isRecord(parsed) && typeof parsed.accountBlocksCounted === "number" && Number.isInteger(parsed.accountBlocksCounted) && parsed.accountBlocksCounted >= 0 ? parsed.accountBlocksCounted : null;
  return {
    ok: true,
    validated: {
      ...validated,
      accountBlocksCounted: counted,
      // A text chunk has no pages: like a single image it reads as
      // one unit, so the document carries the single pseudo-page 1
      // (the same convention the image path already uses).
      pages:
        chunk && chunk.kind === "pages"
          ? Array.from({ length: chunk.endPage - chunk.startPage + 1 }, (_, i) => chunk.startPage + i)
          : [1],
    },
  };
}

/**
 * One chunk with one repair retry: on a validation or JSON failure
 * the exact error is fed back to the model and the chunk is tried
 * once more. A second failure is final for that chunk — the caller
 * records it and keeps the other chunks.
 */
function accountsIn(v: ValidatedChunk): number {
  return v.contents.reduce((n, c) => n + (c.content.accounts?.length ?? 0), 0);
}

const EMPTY_CHUNK_SECOND_LOOK = (bureau: string) =>
  `you returned no report for these pages. These pages come from the ${bureau} report the consumer uploaded; the bureau's name does not have to appear on a page for its contents to belong to ${bureau}. Read every page again: every account (open, closed, paid, charged off, collection), every inquiry, every public record and every personal-information entry on these pages belongs in reports[0] with bureau "${bureau}". Return an empty reports list ONLY if these pages hold nothing but general explanations, disclosures or legal notices.`;

async function extractChunkWithRetry(
  bureau: ExtractBureau,
  fileName: string,
  fileType: string,
  bytes: Buffer,
  chunk: ChunkRef | null,
  textContent?: string | null,
): Promise<ChunkCallResult> {
  const first = await extractChunkOnce(bureau, fileName, fileType, bytes, chunk, null, textContent);
  if (first.ok) {
    // Second look (2026-11-22): on a single-bureau upload the bureau
    // is known, so pages that came back with no report at all are
    // read once more before they are accepted as empty. Live, every
    // Equifax chunk came back "no per-bureau reports" because the
    // Equifax pages do not print the word "Equifax" — the whole
    // bureau dropped out of the audit. A page that is truly a
    // disclosure page comes back empty again and stays empty.
    if (bureau !== "merged" && first.validated.contents.length === 0) {
      const second = await extractChunkOnce(bureau, fileName, fileType, bytes, chunk, EMPTY_CHUNK_SECOND_LOOK(bureau), textContent);
      if (second.ok && second.validated.contents.length > 0) return second;
      return first;
    }
    // Completeness check (2026-11-22): the model counts the account
    // blocks on its pages before listing them. Live, one Equifax run
    // listed 12 of 13 accounts. A shortfall is read once more and the
    // fuller answer is kept.
    const returned = accountsIn(first.validated);
    const counted = first.validated.accountBlocksCounted ?? null;
    if (counted !== null && counted > returned) {
      const second = await extractChunkOnce(
        bureau, fileName, fileType, bytes, chunk,
        `you counted ${counted} account blocks on these pages but returned ${returned} accounts. Read every page again and return EVERY account block — each one exactly once — with its own values.`,
        textContent,
      );
      if (second.ok && accountsIn(second.validated) > returned) return second;
    }
    return first;
  }
  if (first.reason === EXTRACTION_NOT_CONNECTED_REASON) return first;
  return extractChunkOnce(bureau, fileName, fileType, bytes, chunk, first.reason, textContent);
}

/** Merge per-chunk validated contents into one report. Bureau
 *  sections split across chunks are combined, never duplicated:
 *  accounts dedupe on the identity key (creditor + last four, plus
 *  the printed distinguishing fields when no number is printed),
 *  inquiries on company + date + type, public records on kind +
 *  filed date + status, addresses/employers on their full value,
 *  personal-info scalars take the first non-empty value. An account
 *  row split across a page boundary can be extracted twice by
 *  adjacent chunks; the dedupe is what stops it from counting twice. */
function mergeChunkResults(results: ValidatedChunk[]): {
  contents: { bureau: Bureau; content: ReportContent; bureauDisputeAddress: string | null }[];
  unattributed: unknown[];
  reportDate: string | null;
  reportNumberLastFour: string | null;
  pagesByBureau: Map<Bureau, number[]>;
} {
  const byBureau = new Map<Bureau, { content: ReportContent; bureauDisputeAddress: string | null; pages: Set<number> }>();
  const unattributed: unknown[] = [];
  let reportDate: string | null = null;
  let reportNumberLastFour: string | null = null;
  const ordered = [...results].sort((a, b) => Math.min(...a.pages) - Math.min(...b.pages));
  // Last account read from the previous chunk, per bureau, and that
  // chunk's last page — the boundary the next chunk's first account
  // may continue across.
  const tails = new Map<Bureau, { account: AccountInput; endPage: number }>();
  // How consistently each bureau prints account numbers in this
  // report. When (nearly) every account carries one, a numberless
  // row at the very top of a chunk is the spill-over of the account
  // before it — TransUnion closes each block with a "Creditor
  // Information" line that can fall onto the next page.
  const numbered = new Map<Bureau, { withNumber: number; total: number }>();
  for (const r of ordered) {
    for (const { bureau: b, content: c } of r.contents) {
      const t = numbered.get(b) ?? { withNumber: 0, total: 0 };
      for (const a of c.accounts ?? []) {
        t.total += 1;
        if (hasNumber(a)) t.withNumber += 1;
      }
      numbered.set(b, t);
    }
  }
  const printsNumbers = (b: Bureau) => {
    const t = numbered.get(b);
    return Boolean(t && t.total >= 5 && t.withNumber / t.total >= 0.6);
  };
  for (const result of ordered) {
    if (reportDate === null && result.reportDate !== null) reportDate = result.reportDate;
    if (reportNumberLastFour === null && result.reportNumberLastFour !== null) {
      reportNumberLastFour = result.reportNumberLastFour;
    }
    unattributed.push(...result.unattributed);
    for (const { bureau, content, bureauDisputeAddress } of result.contents) {
      let merged = byBureau.get(bureau);
      if (!merged) {
        merged = { content: {}, bureauDisputeAddress: null, pages: new Set<number>() };
        byBureau.set(bureau, merged);
      }
      for (const page of result.pages) merged.pages.add(page);
      if (merged.bureauDisputeAddress === null && bureauDisputeAddress !== null) {
        merged.bureauDisputeAddress = bureauDisputeAddress;
      }
      if (content.personalInfo) {
        merged.content.personalInfo = {
          ...(merged.content.personalInfo ?? {}),
          ...Object.fromEntries(
            Object.entries(content.personalInfo).filter(([, v]) => v !== undefined && v !== null && v !== ""),
          ),
        };
      }
      const union = <T>(existing: T[] | undefined, incoming: T[] | undefined, key: (v: T) => string): T[] => {
        const seen = new Set((existing ?? []).map(key));
        const out = [...(existing ?? [])];
        for (const item of incoming ?? []) {
          const k = key(item);
          if (!seen.has(k)) {
            seen.add(k);
            out.push(item);
          }
        }
        return out;
      };
      merged.content.addresses = union(
        merged.content.addresses,
        content.addresses,
        (a) => JSON.stringify(a),
      );
      merged.content.employers = union(
        merged.content.employers,
        content.employers,
        (e) => JSON.stringify(e),
      );
      let incoming = content.accounts ?? [];
      const tail = tails.get(bureau);
      const startPage = Math.min(...result.pages);
      if (tail && incoming.length > 0 && startPage === tail.endPage + 1 && merged.content.accounts) {
        const first = incoming[0];
        const marked = CONTINUATION.has(first);
        // Marked by the model: the tail continues the head. Unmarked:
        // only a head with no number whose number is printed at the
        // top of the next page (the block was split mid-header) —
        // a numberless account at the top of a page may be its own.
        const spillOver =
          !hasNumber(first) && !NUMBER_PRINTED.has(first) && hasNumber(tail.account) && printsNumbers(bureau) &&
          first.balance == null &&
          creditorsCompatible(bareCreditor(tail.account.creditor), bareCreditor(first.creditor)) &&
          (first.pageNumber == null || first.pageNumber === startPage);
        const eligible = marked || spillOver || (!hasNumber(tail.account) && hasNumber(first));
        // A spill-over is treated like a marked continuation: the
        // values printed on the next page belong to this account.
        const stitched = eligible ? stitchBoundaryAccounts(tail.account, first, marked || spillOver) : null;
        if (stitched) {
          const at = merged.content.accounts.indexOf(tail.account);
          if (at >= 0) merged.content.accounts[at] = stitched;
          incoming = incoming.slice(1);
          if (incoming.length === 0) tails.set(bureau, { account: stitched, endPage: Math.max(...result.pages) });
        }
      }
      if (incoming.length > 0) {
        tails.set(bureau, { account: incoming[incoming.length - 1], endPage: Math.max(...result.pages) });
      } else if (tail) {
        tails.set(bureau, { account: tails.get(bureau)!.account, endPage: Math.max(...result.pages) });
      }
      merged.content.accounts = union(
        merged.content.accounts,
        incoming,
        // Identity key, not creditor + last four alone: two accounts
        // from the same creditor with no printed number must not
        // dedupe into one (chain fix round 2).
        (a) => accountIdentityKey(a),
      );
      merged.content.inquiries = union(
        merged.content.inquiries,
        content.inquiries,
        (i) => `${i.company.trim().toLowerCase()}|${i.date}|${i.type}`,
      );
      merged.content.publicRecords = union(
        merged.content.publicRecords,
        content.publicRecords,
        (r) => `${r.kind}|${r.filedDate ?? ""}|${r.status ?? ""}`,
      );
    }
  }
  for (const [bureau, merged] of byBureau) {
    if (merged.content.accounts && printsNumbers(bureau)) {
      merged.content.accounts = absorbFragments(merged.content.accounts);
    }
    // A row with nothing but a name (live: an inquiry company the
    // model also listed as an "account", noting itself that it was an
    // inquiry) carries no tradeline to audit and is not an account.
    if (merged.content.accounts) merged.content.accounts = merged.content.accounts.filter(hasTradelineData);
  }
  const contents = [...byBureau.entries()].map(([bureau, merged]) => ({
    bureau,
    content: merged.content,
    bureauDisputeAddress: merged.bureauDisputeAddress,
  }));
  const pagesByBureau = new Map<Bureau, number[]>(
    [...byBureau.entries()].map(([bureau, merged]) => [
      bureau,
      [...merged.pages].sort((a, b) => a - b),
    ]),
  );
  return { contents, unattributed, reportDate, reportNumberLastFour, pagesByBureau };
}

/**
 * Read one uploaded report file with model calls and return
 * validated ReportDocuments — one per bureau found (a merged file
 * produces three, which is what makes the §6.8 three-bureau
 * comparison work on merged uploads). On ANY failure returns
 * { ok: false } with a short structural reason plus the plain-words
 * `userReason` for the banner, and records a diagnostic; nothing is
 * stored by this function, ever.
 *
 * Chunked extraction (2026-11-19 fix): a PDF longer than
 * CHUNK_PAGES pages is split server-side and read one page-range
 * chunk at a time — a whole 22–31-page report no longer has to fit
 * in one 16k-token model reply, which is what truncated the JSON
 * and failed every real report. Chunks run in parallel under a
 * concurrency cap of 3 (F-3, 2026-11-21) — they are independent
 * and the merge dedupes afterwards. A chunk that fails validation or
 * returns invalid JSON is retried once with the exact error fed
 * back; a chunk that still fails is recorded in `partial` and the
 * rest of the report still stands — the failure is per-chunk, never
 * whole-report. Images (one page) and short PDFs take the single
 * call path, unchanged.
 *
 * Text sources (P2-7): a .txt file decodes to text and a .docx file
 * resolves to its extracted text first (lib/audit/report-text.ts —
 * UTF-8/binary check for TXT, ZIP-container check for DOCX, and a
 * cap on extracted text length), then the text is chunked by lines
 * and read the same way: parallel calls under the same concurrency
 * cap, same per-chunk validation + repair retry, same merge/dedupe,
 * same partial-failure bookkeeping (a failed text chunk is labelled
 * "lines X–Y", never mislabelled as pages). Bureau attribution for
 * text is prompt-only — see buildPrompt's text-source note.
 */
/**
 * Read already-resolved report text (.txt decode / .docx extraction)
 * with model calls and return validated ReportDocuments. Mirrors the
 * PDF chunked path exactly: the text is split into line-range chunks
 * (lib/audit/report-text.ts), chunks run in parallel under the same
 * concurrency cap, each chunk gets the same 120s timeout, 16,384-token
 * cap, strict validation, and one repair retry, and the merge dedupes
 * afterwards. A chunk that still fails is recorded in `partial` with
 * a "lines X–Y" label and the rest of the report still stands — the
 * failure is per-chunk, never whole-report. A single-chunk text takes
 * the single-call path. `fail` is the caller's failure builder (same
 * diagnostic + userReason contract as the PDF path).
 */
async function extractFromText(
  bureau: ExtractBureau,
  fileName: string,
  fileType: string,
  bytes: Buffer,
  text: string,
  fail: (reason: string) => ExtractReportResult,
): Promise<ExtractReportResult> {
  const chunks: TextChunk[] = chunkReportText(text);
  if (chunks.length > 1) {
    const chunkResults = await runWithConcurrencyLimit(
      chunks.map((chunk) => () =>
        extractChunkWithRetry(bureau, fileName, fileType, bytes, {
          kind: "lines",
          startLine: chunk.startLine,
          endLine: chunk.endLine,
          totalLines: chunk.totalLines,
        }, chunk.text),
      ),
      EXTRACTION_CONCURRENCY,
    );
    const successes: ValidatedChunk[] = [];
    const failures: ChunkFailure[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const result = chunkResults[i];
      if (result.ok) {
        successes.push(result.validated);
      } else if (result.reason === EXTRACTION_NOT_CONNECTED_REASON) {
        return { ok: false, reason: EXTRACTION_NOT_CONNECTED_REASON, userReason: EXTRACTION_NOT_CONNECTED_REASON };
      } else {
        recordAnthropicDiagnostic(
          "invalid_response",
          `Report extraction failed for lines ${chunk.startLine}–${chunk.endLine}: ${result.reason}`,
        );
        failures.push({
          startPage: chunk.startLine,
          endPage: chunk.endLine,
          reason: result.reason,
          label: `lines ${chunk.startLine}–${chunk.endLine}`,
        });
      }
    }
    if (successes.length === 0) {
      const first = failures[0];
      const reason = first ? first.reason : EXTRACTION_UNREADABLE_REASON;
      return { ok: false, reason, userReason: userReasonForExtractionFailure(reason) };
    }
    const merged = mergeChunkResults(successes);
    if (merged.contents.length === 0 && merged.unattributed.length === 0) {
      // Every chunk that "succeeded" was empty (no bureau content,
      // nothing unattributed either) and the rest failed: nothing
      // was actually read. The first real failure's reason wins
      // when there is one; otherwise the read found no bureau
      // report at all.
      const first = failures[0];
      const reason = first ? first.reason : NO_PER_BUREAU_REPORTS;
      return { ok: false, reason, userReason: userReasonForExtractionFailure(reason) };
    }
    // Contents empty but the model DID return items it could not
    // attribute: the read succeeds with empty documents and the
    // items — they reach the audit's review list instead of
    // vanishing with a failure.
    const documents = documentsFromMerged(bureau, merged);
    const counts = countDocuments(documents);
    return {
      ok: true,
      documents,
      unattributed: merged.unattributed,
      counts,
      ...(failures.length > 0 ? { partial: failures } : {}),
    };
  }

  // Single-call path (short text): one call, one repair retry.
  const single = await extractChunkWithRetry(
    bureau,
    fileName,
    fileType,
    bytes,
    { kind: "lines", startLine: chunks[0].startLine, endLine: chunks[0].endLine, totalLines: chunks[0].totalLines },
    chunks[0].text,
  );
  if (!single.ok) {
    if (single.reason === EXTRACTION_NOT_CONNECTED_REASON) {
      return { ok: false, reason: EXTRACTION_NOT_CONNECTED_REASON, userReason: EXTRACTION_NOT_CONNECTED_REASON };
    }
    if (single.reason === EXTRACTION_UNREADABLE_REASON) {
      return { ok: false, reason: EXTRACTION_UNREADABLE_REASON, userReason: EXTRACTION_UNREADABLE_REASON };
    }
    return fail(single.reason);
  }
  const merged = mergeChunkResults([single.validated]);
  // No bureau content and nothing unattributed: nothing was read.
  // Unattributed items alone still count as a read — they reach
  // the audit's review list with empty documents.
  if (merged.contents.length === 0 && merged.unattributed.length === 0) return fail(NO_PER_BUREAU_REPORTS);
  const documents = documentsFromMerged(bureau, merged);
  return { ok: true, documents, unattributed: merged.unattributed, counts: countDocuments(documents) };
}

export async function extractReportFromBytes(input: ExtractReportInput): Promise<ExtractReportResult> {
  const fail = (reason: string): ExtractReportResult => {
    recordAnthropicDiagnostic("invalid_response", `Report extraction failed: ${reason}`);
    return { ok: false, reason, userReason: userReasonForExtractionFailure(reason) };
  };
  if (!isAnthropicConfigured()) {
    return { ok: false, reason: EXTRACTION_NOT_CONNECTED_REASON, userReason: EXTRACTION_NOT_CONNECTED_REASON };
  }
  const { bureau, fileName, fileType, bytes } = input;
  if (!bytes || bytes.length === 0) {
    return { ok: false, reason: "No file bytes were received — upload the file again.", userReason: "No file bytes were received — upload the file again." };
  }
  const isPdf = fileType === "application/pdf";
  const isImage =
    fileType === "image/png" || fileType === "image/jpeg" || fileType === "image/webp";
  const isText = fileType === TEXT_MIME_TYPE;
  const isDocx = fileType === DOCX_MIME_TYPE;
  if (!isPdf && !isImage && !isText && !isDocx) {
    return { ok: false, reason: `The file "${fileName}" is not a PDF, a supported image, a text file, or a Word document.`, userReason: `The file "${fileName}" is not a PDF, a supported image, a text file, or a Word document.` };
  }

  // Text path (.txt / .docx): resolve to plain text first — the
  // bytes are re-validated here, never trusted on the declared type
  // (the upload route checks them too, but the extractor is the
  // gate that stands between bytes and the model). Then the text is
  // chunked by lines and read like the PDF path, below.
  if (isText || isDocx) {
    let text: string;
    if (isText) {
      const decoded = decodeReportText(bytes);
      if (!decoded.ok) return fail(decoded.reason);
      text = decoded.text;
    } else {
      const extracted = await extractDocxText(bytes);
      if (!extracted.ok) return fail(extracted.reason);
      text = extracted.text;
    }
    const capped = checkExtractedTextLength(text, fileName);
    if (!capped.ok) return fail(capped.reason);
    return extractFromText(bureau, fileName, fileType, bytes, text, fail);
  }

  // Chunked path for long PDFs; single call otherwise.
  let chunks: { bytes: Buffer; startPage: number; endPage: number; totalPages: number }[] | null = null;
  if (isPdf) chunks = await splitPdfIntoChunks(bytes);
  if (chunks !== null && chunks.length > 1) {
    // Chunks run in parallel under the concurrency cap (F-3); the
    // results come back in chunk order, so the partition below —
    // successes, failures, diagnostics — reads exactly as the old
    // sequential loop did. The all-or-nothing-per-chunk contract is
    // unchanged: each chunk still gets its 120s timeout, 16384-token
    // cap, strict validation, and one repair retry inside
    // extractChunkWithRetry; a failed chunk is still a recorded
    // partial, never a whole-report failure.
    const totalPages = chunks[0].totalPages;
    let pagesDone = 0;
    input.onProgress?.(0, totalPages);
    const chunkResults = await runWithConcurrencyLimit(
      chunks.map((chunk) => () =>
        extractChunkWithRetry(bureau, fileName, fileType, chunk.bytes, {
          kind: "pages",
          startPage: chunk.startPage,
          endPage: chunk.endPage,
          totalPages: chunk.totalPages,
        }).then((r) => {
          pagesDone += chunk.endPage - chunk.startPage + 1;
          // A failed chunk is re-read page by page below; it counts
          // one page short until that finishes, so the bar never
          // reads 100% before the last page is in.
          input.onProgress?.(r.ok ? pagesDone : Math.max(0, pagesDone - 1), totalPages);
          return r;
        }),
      ),
      EXTRACTION_CONCURRENCY,
    );
    const successes: ValidatedChunk[] = [];
    const failures: ChunkFailure[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const result = chunkResults[i];
      if (result.ok) {
        successes.push(result.validated);
      } else if (result.reason === EXTRACTION_NOT_CONNECTED_REASON) {
        return { ok: false, reason: EXTRACTION_NOT_CONNECTED_REASON, userReason: EXTRACTION_NOT_CONNECTED_REASON };
      } else {
        // Page-by-page fallback (2026-11-22): a dense chunk (an Equifax
        // report with 100+ inquiries) can overrun the output cap and
        // come back as cut-off JSON twice. Before any page is left
        // out of the audit, the chunk is re-read one page at a time;
        // only a single page that still fails is recorded as partial.
        const single = chunk.endPage > chunk.startPage ? await splitChunkIntoPages(chunk) : null;
        if (single && single.length > 1) {
          const pageResults = await runWithConcurrencyLimit(
            single.map((page) => () =>
              extractChunkWithRetry(bureau, fileName, fileType, page.bytes, {
                kind: "pages",
                startPage: page.startPage,
                endPage: page.endPage,
                totalPages: page.totalPages,
              }),
            ),
            EXTRACTION_CONCURRENCY,
          );
          if (pageResults.some((r) => !r.ok && r.reason === EXTRACTION_NOT_CONNECTED_REASON)) {
            return { ok: false, reason: EXTRACTION_NOT_CONNECTED_REASON, userReason: EXTRACTION_NOT_CONNECTED_REASON };
          }
          if (pageResults.every((r) => !r.ok)) {
            // Nothing on any page read: the chunk stays one failed range.
            recordAnthropicDiagnostic(
              "invalid_response",
              `Report extraction failed for pages ${chunk.startPage}–${chunk.endPage}: ${result.reason}`,
            );
            failures.push({ startPage: chunk.startPage, endPage: chunk.endPage, reason: result.reason });
          } else {
            for (let j = 0; j < single.length; j++) {
              const pageResult = pageResults[j];
              if (pageResult.ok) {
                successes.push(pageResult.validated);
              } else {
                recordAnthropicDiagnostic(
                  "invalid_response",
                  `Report extraction failed for page ${single[j].startPage} (after the pages ${chunk.startPage}–${chunk.endPage} chunk failed): ${pageResult.reason}`,
                );
                failures.push({ startPage: single[j].startPage, endPage: single[j].endPage, reason: pageResult.reason });
              }
            }
          }
        } else {
          recordAnthropicDiagnostic(
            "invalid_response",
            `Report extraction failed for pages ${chunk.startPage}–${chunk.endPage}: ${result.reason}`,
          );
          failures.push({ startPage: chunk.startPage, endPage: chunk.endPage, reason: result.reason });
        }
      }
    }
    if (successes.length === 0) {
      const first = failures[0];
      const reason = first ? first.reason : EXTRACTION_UNREADABLE_REASON;
      return { ok: false, reason, userReason: userReasonForExtractionFailure(reason) };
    }
    const merged = mergeChunkResults(successes);
    if (merged.contents.length === 0 && merged.unattributed.length === 0) {
      // Every chunk that "succeeded" was empty (no bureau content,
      // nothing unattributed either) and the rest failed: nothing
      // was actually read. The first real failure's reason wins
      // when there is one; otherwise the read found no bureau
      // report at all.
      const first = failures[0];
      const reason = first ? first.reason : NO_PER_BUREAU_REPORTS;
      return { ok: false, reason, userReason: userReasonForExtractionFailure(reason) };
    }
    // Contents empty but the model DID return items it could not
    // attribute: the read succeeds with empty documents and the
    // items — they reach the audit's review list instead of
    // vanishing with a failure.
    const documents = documentsFromMerged(bureau, merged);
    const counts = countDocuments(documents);
    return {
      ok: true,
      documents,
      unattributed: merged.unattributed,
      counts,
      ...(failures.length > 0 ? { partial: failures } : {}),
    };
  }

  // Single-call path (images, short PDFs, and PDFs pdf-lib cannot
  // split): one call, one repair retry on validation/JSON failure.
  const single = await extractChunkWithRetry(bureau, fileName, fileType, bytes, null);
  if (!single.ok) {
    if (single.reason === EXTRACTION_NOT_CONNECTED_REASON) {
      return { ok: false, reason: EXTRACTION_NOT_CONNECTED_REASON, userReason: EXTRACTION_NOT_CONNECTED_REASON };
    }
    if (single.reason === EXTRACTION_UNREADABLE_REASON) {
      return { ok: false, reason: EXTRACTION_UNREADABLE_REASON, userReason: EXTRACTION_UNREADABLE_REASON };
    }
    return fail(single.reason);
  }
  const merged = mergeChunkResults([single.validated]);
  const documents = documentsFromMerged(bureau, merged);
  return { ok: true, documents, unattributed: merged.unattributed, counts: countDocuments(documents) };
}

function documentsFromMerged(
  bureau: ExtractBureau,
  merged: ReturnType<typeof mergeChunkResults>,
): ReportDocument[] {
  // The report's own date when the model returns one; otherwise
  // today's date, stated as the extraction date — never invented.
  const extractionDate = new Date().toISOString().slice(0, 10);
  const reportDate = merged.reportDate ?? extractionDate;
  return merged.contents.map(({ bureau: docBureau, content, bureauDisputeAddress }) => ({
    bureau: docBureau,
    reportDate,
    ...(merged.reportNumberLastFour
      ? { reportNumber: maskReportNumber(merged.reportNumberLastFour) }
      : {}),
    ...(bureauDisputeAddress ? { bureauDisputeAddress } : {}),
    // Structured content, not OCR text: one readable page per page
    // actually read for this bureau's section; text omitted.
    pages: (merged.pagesByBureau.get(docBureau) ?? [1]).map((pageNumber) => ({ pageNumber, readable: true })),
    content,
  }));
}

function countDocuments(documents: ReportDocument[]): ExtractReportCounts {
  const counts: ExtractReportCounts = { accounts: 0, inquiries: 0, publicRecords: 0 };
  for (const doc of documents) {
    counts.accounts += doc.content.accounts?.length ?? 0;
    counts.inquiries += doc.content.inquiries?.length ?? 0;
    counts.publicRecords += doc.content.publicRecords?.length ?? 0;
  }
  return counts;
}
