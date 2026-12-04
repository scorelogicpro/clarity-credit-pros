/**
 * Account numbers as the bureaus actually print them (2026-11-22).
 *
 * The three bureaus truncate account numbers differently:
 *   Equifax     "*4821", "*KQWP"            — trailing characters visible
 *   TransUnion  "411111222233****"          — leading characters visible
 *   Experian    "000987XXXXX", "7TQMB2XXX…" — leading visible, or the
 *               full number with no masking at all ("371234500011")
 *
 * Reading only "the last 4 digits" left every TransUnion account and
 * most Experian accounts looking as if no account number was printed.
 * This module reads any printed form and keeps only a safe truncation
 * — the first 6 and/or the last 4 characters, the PCI-standard
 * truncation — never a full account number:
 *
 *   lastFour  last 4 visible characters, when the end is visible
 *             (letters allowed: Equifax prints "*KQWP")
 *   prefix    first 6 visible characters, when the start is visible
 *   display   how the account is cited: "ending 4821",
 *             "beginning 411111", or "371234…0011" style when both
 */

/** Characters bureaus use to mask digits. X counts only in a masked run (2+). */
const MASK_CHAR = /[*•#·\u2022\u2217]/;
const MASK_OR_X = /[*•#·\u2022\u2217xX]/;

export interface ParsedAccountNumber {
  lastFour: string | null;
  prefix: string | null;
  /** What the report printed, reduced to the safe truncation. */
  display: string | null;
  /** "full" (start and end visible), "trailing" (end visible), "leading" (start visible), "none". */
  shape: "full" | "trailing" | "leading" | "none";
}

const NONE: ParsedAccountNumber = { lastFour: null, prefix: null, display: null, shape: "none" };

function result(prefixRaw: string, lastRaw: string): ParsedAccountNumber {
  const prefix = prefixRaw.length >= 2 ? prefixRaw.slice(0, 6).toUpperCase() : null;
  const lastFour = lastRaw.length >= 2 ? lastRaw.slice(-4).toUpperCase() : null;
  if (prefix && lastFour) return { lastFour, prefix, display: `${prefix}…${lastFour}`, shape: "full" };
  if (lastFour) return { lastFour, prefix: null, display: `ending ${lastFour}`, shape: "trailing" };
  if (prefix) return { lastFour: null, prefix, display: `beginning ${prefix}`, shape: "leading" };
  return NONE;
}

/** Read one printed account number. Never keeps more than 6 leading + 4 trailing characters. */
export function parsePrintedAccountNumber(raw: unknown): ParsedAccountNumber {
  if (raw === null || raw === undefined) return NONE;
  let text = typeof raw === "number" && Number.isFinite(raw) ? String(Math.trunc(raw)) : typeof raw === "string" ? raw : "";
  text = text.replace(/^\s*(acct|account)\s*(no\.?|number|#)?\s*[:#]?\s*/i, "").replace(/[\s\-]/g, "");
  if (!text || /^(n\/?a|none|notreported|null|unknown)$/i.test(text)) return NONE;
  const chars = [...text].filter((c) => /[A-Za-z0-9]/.test(c) || MASK_OR_X.test(c));
  if (chars.length === 0) return NONE;
  const s = chars.join("");

  // A run of mask characters at the end ("…****", "…XXXXX"): the start is visible.
  const tailMask = /[*•#·\u2022\u2217xX]{2,}$|[*•#·\u2022\u2217]+$/.exec(s);
  // A run of mask characters at the start ("*4821", "XXXX1234"): the end is visible.
  const headMask = /^[*•#·\u2022\u2217xX]{2,}|^[*•#·\u2022\u2217]+/.exec(s);
  if (tailMask && !headMask) {
    return result(s.slice(0, tailMask.index).replace(/[*•#·\u2022\u2217]/g, ""), "");
  }
  if (headMask && !tailMask) {
    return result("", s.slice(headMask[0].length).replace(/[*•#·\u2022\u2217]/g, ""));
  }
  if (headMask && tailMask) return NONE; // fully masked
  // A masked run in the middle ("371234****0011"): both ends visible.
  const mid = /[*•#·\u2022\u2217]+|[xX]{3,}/.exec(s);
  if (mid) return result(s.slice(0, mid.index), s.slice(mid.index + mid[0].length));
  // No masking at all — the full number is printed (Experian does this).
  if (s.length < 4) return NONE;
  return result(s.length >= 10 ? s : "", s);
}

/** How a letter or screen cites the account: "Acct ending 4821" / "Acct beginning 411111". */
export function accountNumberPhrase(account: { accountLastFour: string | null; accountNumberPrefix?: string | null }): string | null {
  if (account.accountLastFour && account.accountNumberPrefix) return `Acct ${account.accountNumberPrefix}…${account.accountLastFour}`;
  if (account.accountLastFour) return `Acct ending ${account.accountLastFour}`;
  if (account.accountNumberPrefix) return `Acct beginning ${account.accountNumberPrefix}`;
  return null;
}

/** True when the bureau printed some part of the account number. */
export function hasAccountIdentifier(account: { accountLastFour: string | null; accountNumberPrefix?: string | null }): boolean {
  return Boolean(account.accountLastFour || account.accountNumberPrefix);
}

/** The key an account's permanent ID is minted from — ONE definition,
 *  used by extraction and every check (2026-11-22: the checks minted
 *  IDs from creditor + last four only, so an account whose number
 *  prints only its start got an ID that matched no account, and its
 *  letter item lost the creditor name). */
export function accountIdKey(account: {
  creditor: string;
  accountLastFour: string | null;
  accountNumberPrefix?: string | null;
  accountNumberTag?: string | null;
}): string {
  return account.accountLastFour !== null || !account.accountNumberPrefix
    ? `${account.creditor}|${account.accountLastFour}`
    : `${account.creditor}|^${account.accountNumberPrefix}${account.accountNumberTag ? `#${account.accountNumberTag}` : ""}`;
}
