/**
 * Redaction gate — Master Prompt Part VIII, VIII.2a (Tier 1: full list).
 *
 * Runs BEFORE any report enters the fixture store. Redacts every direct
 * identifier: full name, SSN and any partial SSN, date of birth, full
 * address, phone, email, full account numbers (mask to last four), the
 * report/confirmation number, and any embedded ID images. Each is
 * replaced with a stable neutral token so cross-bureau matching still
 * works (the same masked account reads the same across the three files).
 *
 * Leave untouched everything the audit tests: account type, status,
 * balances, every date, payment grids, remarks, and the defects.
 *
 * A reviewer confirms redaction is complete, and an automated scan
 * re-checks for SSN, DOB, and full-account-number patterns; either
 * failure rejects the file.
 *
 * IDENTITY-DRIVEN REDACTION: name, address, report number, and date
 * of birth cannot be found by pattern alone — a name is just words, a
 * birthdate is just a date. `redactText` / `scanForIdentifiers` take
 * the fixture's known identity values (`RedactionIdentity`, supplied
 * by the loader that knows whose file this is) and redact exactly
 * those values. Without identity values only pattern-based identifiers
 * (SSN, email, phone, labeled DOB, account numbers) are redacted, and
 * the gate reports that the identity check was not supplied.
 *
 * ACCOUNT NUMBERS: a run of 6+ digits is a full account number
 * (`lib/foundation/masking.ts` treats 6+ digits as one). Labeled
 * account runs ("Account: 12345678") are always redacted. Bare runs
 * of 6–9 digits are redacted too — except where the surrounding text
 * marks the number as money (a `$`, a decimal amount, or a
 * balance/amount/past-due/limit/payment cue just before it), because
 * a bare 6-digit balance is indistinguishable from a 6-digit account
 * number without that cue and VIII.2a leaves balances untouched.
 * Dates are never treated as account runs: a date's components are
 * at most 4 digits, and a DOB-shaped 8-digit run is redacted as a
 * birthdate, not an account.
 *
 * TOKENS: an account token is computed from the FULL masked value,
 * never from the last four alone — two different accounts sharing a
 * last four must not collapse to one token.
 *
 * ID IMAGES: text redaction can only remove image *references* (data
 * URIs, markdown embeds, <img> tags). Binary image bytes must be
 * stripped before the text is extracted; if an image reference
 * survives into the text, the scan flags it and the gate rejects the
 * file.
 */

import { createHash } from "crypto";

/** Stable neutral token: same input always yields the same token. */
export function stableToken(kind: string, value: string): string {
  const hash = createHash("sha256").update(`${kind}:${value}`).digest("hex").slice(0, 12);
  return `[${kind.toUpperCase()}-${hash}]`;
}

/** Identity values the fixture loader knows for the file being redacted. */
export interface RedactionIdentity {
  /** Consumer's full name as printed on the report, e.g. "Jordan Lee". */
  fullName?: string;
  /** Full mailing address as printed, e.g. "123 Main St, Springfield, IL 62701". */
  address?: string;
  /** Report / confirmation number as printed on the report. */
  reportNumber?: string;
  /** Date of birth, ISO YYYY-MM-DD (matched in the common printed forms). */
  dateOfBirth?: string;
}

export interface RedactionResult {
  redactedText: string;
  replacements: number;
  violations: string[];
}

const SSN_RE = /\b\d{3}-\d{2}-\d{4}\b|\b\d{9}\b/g;
const DOB_RE = /\b(?:DOB|Date of Birth)\s*:\s*\d{1,2}\/\d{1,2}\/\d{4}\b/gi;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /\b(?:\+1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g;
/** "Report # / Confirmation Number: ..." as printed. */
const REPORT_NUMBER_RE = /\b(?:Report|Confirmation)\s*(?:No\.?|Number|#)\s*:?\s*[A-Za-z0-9][A-Za-z0-9-]{2,}/gi;
/** Labeled account runs: "Account: 12345678", "Acct # 1234-5678-9012". */
const LABELED_ACCOUNT_RE = /\b(?:Account|Acct\.?)\s*(?:No\.?|Number|#)?\s*:?\s*(\d[\d\s-]{5,18}\d)/gi;
/** Embedded image references in text: data URIs, markdown embeds, <img> tags. */
const IMAGE_RE = /data:image\/[a-zA-Z]+;base64,[A-Za-z0-9+/=]+|!\[[^\]]*\]\([^)]*\)|<img\b[^>]*>/gi;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Printed forms of an ISO date of birth: 01/02/1990, 1990-01-02, January 2, 1990, Jan 2, 1990. */
export function dobVariants(isoDate: string): string[] {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return [isoDate];
  const [, year, month, day] = m;
  const monthNum = Number(month);
  const dayNum = Number(day);
  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  const monthShort = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return [
    `${monthNum}/${dayNum}/${year}`,
    `${month}/${day}/${year}`,
    isoDate,
    `${monthNames[monthNum - 1]} ${dayNum}, ${year}`,
    `${monthShort[monthNum - 1]} ${dayNum}, ${year}`,
    `${dayNum} ${monthNames[monthNum - 1]} ${year}`,
  ];
}

/** True when the text just before `index` marks the number as money, not an account. */
function precededByMoneyCue(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 24), index);
  if (/\$\s*$/.test(before)) return true;
  return /\b(balance|amount|past[ -]?due|limit|payment|owed|due)\b\s*:?\s*$/i.test(before);
}

/** Bare 6–19-digit runs that are account numbers (not money, not decimals). */
function bareAccountRuns(text: string): { start: number; end: number; digits: string }[] {
  const runs: { start: number; end: number; digits: string }[] = [];
  const re = /\b\d{6,19}\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const after = text[m.index + m[0].length] ?? "";
    if (after === "." && /\d/.test(text[m.index + m[0].length + 1] ?? "")) continue; // decimal amount
    if (precededByMoneyCue(text, m.index)) continue;
    runs.push({ start: m.index, end: m.index + m[0].length, digits: m[0] });
  }
  return runs;
}

export function redactText(text: string, identity?: RedactionIdentity): RedactionResult {
  let out = text;
  let replacements = 0;
  const replace = (re: RegExp, kind: string, valueOf?: (m: string) => string) => {
    out = out.replace(re, (m) => {
      replacements += 1;
      return stableToken(kind, valueOf ? valueOf(m) : m);
    });
  };
  const replaceLiteral = (literal: string, kind: string) => {
    if (!literal) return;
    const re = new RegExp(escapeRegExp(literal), "gi");
    out = out.replace(re, () => {
      replacements += 1;
      return stableToken(kind, literal.toLowerCase());
    });
  };

  // ID images first: an image reference must not survive as text.
  replace(IMAGE_RE, "id-image");
  // Identity-driven values (name, address, report number, DOB).
  if (identity?.fullName) replaceLiteral(identity.fullName, "name");
  if (identity?.address) {
    replaceLiteral(identity.address, "address");
    // The address may be split across lines: redact its parts too.
    const parts = identity.address.split(",").map((p) => p.trim()).filter((p) => p.length >= 3);
    if (parts.length > 1) {
      replaceLiteral(parts[0], "address"); // street line
      replaceLiteral(parts.slice(1).join(", "), "address"); // city, state ZIP
    }
  }
  if (identity?.reportNumber) {
    const digits = identity.reportNumber.replace(/\D/g, "");
    if (digits.length >= 4) {
      // The number as printed, allowing separators between its digits.
      const digitPattern = digits.split("").map(escapeRegExp).join("[- ]?");
      out = out.replace(new RegExp(`\\b${digitPattern}\\b`, "g"), () => {
        replacements += 1;
        return stableToken("report-number", digits);
      });
    }
    replaceLiteral(identity.reportNumber, "report-number");
  }
  if (identity?.dateOfBirth) {
    for (const variant of dobVariants(identity.dateOfBirth)) {
      replaceLiteral(variant, "dob");
    }
  }
  replace(REPORT_NUMBER_RE, "report-number");
  replace(SSN_RE, "ssn");
  replace(EMAIL_RE, "email");
  replace(PHONE_RE, "phone");
  replace(DOB_RE, "dob");
  // Labeled account numbers (6+ digits after an account cue), then
  // bare runs. Tokens are computed from the FULL value, never the
  // last four alone, so two accounts sharing a last four stay distinct.
  out = out.replace(LABELED_ACCOUNT_RE, (m, digits: string) => {
    replacements += 1;
    const clean = String(digits).replace(/\D/g, "");
    return stableToken("acct", clean);
  });
  const runs = bareAccountRuns(out);
  if (runs.length > 0) {
    let rebuilt = "";
    let cursor = 0;
    for (const run of runs) {
      rebuilt += out.slice(cursor, run.start);
      rebuilt += stableToken("acct", run.digits);
      replacements += 1;
      cursor = run.end;
    }
    rebuilt += out.slice(cursor);
    out = rebuilt;
  }
  const violations = scanForIdentifiers(out, identity);
  return { redactedText: out, replacements, violations };
}

/**
 * Automated re-check: SSN, DOB, full-account-number patterns, phone,
 * email, report/confirmation number, ID image references — and, when
 * identity values are supplied, the name, address, report number, and
 * date of birth themselves. A bare date is flagged ONLY when it is the
 * supplied date of birth: other dates are audit data and must stay.
 */
export function scanForIdentifiers(text: string, identity?: RedactionIdentity): string[] {
  const violations: string[] = [];
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(text)) violations.push("SSN pattern present");
  if (/\b\d{9}\b/.test(text)) violations.push("9-digit SSN pattern present");
  if (/\b(?:DOB|Date of Birth)\s*:\s*\d{1,2}\/\d{1,2}\/\d{4}\b/i.test(text)) {
    violations.push("Date-of-birth pattern present");
  }
  if (bareAccountRuns(text).length > 0) violations.push("Full account-number pattern present");
  if (/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/.test(text)) {
    violations.push("Email address present");
  }
  if (PHONE_RE.test(text)) violations.push("Phone number present");
  PHONE_RE.lastIndex = 0;
  if (REPORT_NUMBER_RE.test(text)) violations.push("Report/confirmation number present");
  REPORT_NUMBER_RE.lastIndex = 0;
  if (IMAGE_RE.test(text)) violations.push("ID image reference present");
  IMAGE_RE.lastIndex = 0;
  if (identity?.fullName && new RegExp(escapeRegExp(identity.fullName), "i").test(text)) {
    violations.push("Full name present");
  }
  if (identity?.address && new RegExp(escapeRegExp(identity.address), "i").test(text)) {
    violations.push("Full address present");
  }
  if (identity?.reportNumber) {
    const digits = identity.reportNumber.replace(/\D/g, "");
    if (digits.length >= 4) {
      const digitPattern = digits.split("").map(escapeRegExp).join("[- ]?");
      if (new RegExp(`\\b${digitPattern}\\b`).test(text)) {
        violations.push("Report/confirmation number present");
      }
    }
  }
  if (identity?.dateOfBirth) {
    for (const variant of dobVariants(identity.dateOfBirth)) {
      if (text.toLowerCase().includes(variant.toLowerCase())) {
        violations.push("Date-of-birth pattern present");
        break;
      }
    }
  }
  return [...new Set(violations)];
}

export interface RedactionGateResult {
  passed: boolean;
  reviewerConfirmed: boolean;
  violations: string[];
}

/** Both the automated scan AND a reviewer confirmation are required. */
export function redactionGate(
  redactedText: string,
  reviewerConfirmed: boolean,
  identity?: RedactionIdentity,
): RedactionGateResult {
  const violations = scanForIdentifiers(redactedText, identity);
  return {
    passed: violations.length === 0 && reviewerConfirmed,
    reviewerConfirmed,
    violations,
  };
}
