/**
 * Cross-bureau account linking (Master Prompt §4.4, 2026-11-22).
 *
 * The old key — exact creditor name + last four — failed on real
 * reports: TransUnion and Experian print the START of the account
 * number and Equifax the END, and each bureau abbreviates creditor
 * names its own way ("JPMCB CARD" / "JPMCB CARD SERVICES",
 * "AMEX" / "AMERICAN EXPRESS"). The same account then looked like
 * three single-bureau accounts and the §6.8 comparison never ran.
 *
 * linkAccountsAcrossBureaus scores every cross-bureau pair on:
 *   - creditor name (normalized, with known abbreviations)
 *   - account number: the SAME visible end agreeing (or disagreeing —
 *     a conflict on the same end is never linked)
 *   - date opened (exact or within a month)
 *   - high credit / original amount / credit limit agreeing
 * and links the best pairs, at most one account per bureau per group.
 * Every account gets `matchGroup`; accountMatchKey uses it, so every
 * comparison and check downstream sees one account across bureaus.
 */

import type { Bureau } from "@/lib/onboarding/first-look";
import type { AccountInput } from "./types";

/** Abbreviations the bureaus use for the same company. */
const ALIASES: Array<[RegExp, string]> = [
  [/\bAMEX\b|\bAMERICAN EXPRESS\b/, "AMERICANEXPRESS"],
  [/\bJPMCB\b|\bJP ?MORGAN CHASE\b|\bCHASE CARD\b|\bCHASE BANK\b/, "JPMCB"],
  [/\bCAP(ITAL)? ?ONE\b|\bCAPONE\b/, "CAPITALONE"],
  [/\bSYNCB\b|\bSYNCHRONY\b/, "SYNCHRONY"],
  [/\bCBNA\b|\bCITIBANK\b|\bCITI\b/, "CITI"],
  [/\bWELLS ?FARGO\b|\bWFBNA\b|\bWF ?CRD\b/, "WELLSFARGO"],
  [/\bBK OF AMER\b|\bBANK OF AMERICA\b|\bBOFA\b/, "BANKOFAMERICA"],
  [/\bDISCOVER\b|\bDISCOVERBANK\b|\bDFS\b/, "DISCOVER"],
  [/\bNAVY ?FCU\b|\bNAVY FEDERAL\b/, "NAVYFEDERAL"],
  [/\bCARMAX\b|\bCAF\b/, "CARMAX"],
  [/\bAMERICAN CREDIT ACCEPTANCE\b|\bAMERICAN CREDIT ACCEPT\b|\bAMCREDITACC\b/, "AMERICANCREDITACCEPTANCE"],
  [/\bCREDIT ?ONE\b|\bCREDITONEBNK\b/, "CREDITONE"],
  [/\bVERIZON\b|\bVZW\b/, "VERIZON"],
  [/\bFINGERHUT\b|\bWEBBANK ?\/? ?FINGERHUT\b/, "FINGERHUT"],
  [/\bRENT ?REPORTERS\b|^ RR RESIDE/, "RENTREPORTERS"],
  [/\bKIKOFF\b/, "KIKOFF"],
];

/** Words that carry no identity ("CARD SERVICES", "LLC", "BANK NA"). */
const NOISE = new Set([
  "THE", "INC", "LLC", "LLP", "LTD", "CO", "CORP", "CORPORATION", "COMPANY", "NA", "N", "A", "FSB", "NATL", "NATIONAL",
  "ASSOCIATION", "ASSN", "BANK", "BK", "BNK", "CARD", "CARDS", "CRD", "SERVICES", "SERVICE", "SVCS", "SVC", "SRVS", "FINANCIAL",
  "FIN", "FINANCE", "FINL", "CREDIT", "LENDING", "LOANS", "LOAN", "ACCOUNT", "ACCT", "USA", "US", "OF", "AND", "EXTRA",
]);

/** A comparable form of a creditor name. */
export function normalizeCreditor(name: string): string {
  let upper = ` ${name.toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").replace(/\s+/g, " ")} `;
  for (const [re, canonical] of ALIASES) {
    if (re.test(upper)) return canonical;
  }
  upper = upper.trim();
  const tokens = upper.split(" ").filter((t) => t && !NOISE.has(t));
  return tokens.join("") || upper.replace(/ /g, "");
}

/** True when two creditor names plausibly name the same company. */
export function creditorsCompatible(a: string, b: string): boolean {
  const na = normalizeCreditor(a);
  const nb = normalizeCreditor(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const [short, long] = na.length <= nb.length ? [na, nb] : [nb, na];
  // "PALMERSTOYO" vs "PALMERSTOYOTA", "GROWFINANFCU" vs "GROWFINANCIALFCU"
  if (short.length >= 5 && long.startsWith(short)) return true;
  if (short.length >= 6 && long.includes(short)) return true;
  return false;
}

export type NumberRelation = "agree" | "conflict" | "unknown";

/** Compare the parts of two printed account numbers that both bureaus show. */
export function accountNumbersRelation(
  a: Pick<AccountInput, "accountLastFour" | "accountNumberPrefix"> & { accountNumberTag?: string | null },
  b: Pick<AccountInput, "accountLastFour" | "accountNumberPrefix"> & { accountNumberTag?: string | null },
): NumberRelation {
  // The same printed characters (Experian "371234500011" and
  // TransUnion "371234500011****") are the same account.
  if (a.accountNumberTag && b.accountNumberTag && a.accountNumberTag === b.accountNumberTag) return "agree";
  const la = a.accountLastFour?.toUpperCase() ?? null;
  const lb = b.accountLastFour?.toUpperCase() ?? null;
  const pa = a.accountNumberPrefix?.toUpperCase() ?? null;
  const pb = b.accountNumberPrefix?.toUpperCase() ?? null;
  let agree = false;
  if (la && lb) {
    const n = Math.min(la.length, lb.length);
    if (la.slice(-n) !== lb.slice(-n)) return "conflict";
    agree = true;
  }
  if (pa && pb) {
    const n = Math.min(pa.length, pb.length);
    if (n >= 3) {
      if (pa.slice(0, n) !== pb.slice(0, n)) return "conflict";
      agree = true;
    }
  }
  return agree ? "agree" : "unknown";
}

function monthsApart(a: string | null | undefined, b: string | null | undefined): number | null {
  if (!a || !b) return null;
  const pa = /^(\d{4})-(\d{2})/.exec(a);
  const pb = /^(\d{4})-(\d{2})/.exec(b);
  if (!pa || !pb) return null;
  return Math.abs((Number(pa[1]) * 12 + Number(pa[2])) - (Number(pb[1]) * 12 + Number(pb[2])));
}

/** Score for "these two bureau rows are the same account"; null = never link. */
export function linkScore(a: AccountInput, b: AccountInput): number | null {
  const numbers = accountNumbersRelation(a, b);
  if (numbers === "conflict") return null;
  // Identical creditor name and no number on either side: the original
  // §4.4 rule (creditor + empty identifier) still links them.
  const noNumbers = !a.accountLastFour && !a.accountNumberPrefix && !b.accountLastFour && !b.accountNumberPrefix;
  if (noNumbers && a.creditor.trim().toLowerCase() === b.creditor.trim().toLowerCase()) return 2;
  const names = creditorsCompatible(a.creditor, b.creditor);
  const months = monthsApart(a.dateOpened, b.dateOpened);
  let score = 0;
  if (names) score += 3;
  if (numbers === "agree") score += 4;
  if (months === 0) score += 3;
  else if (months === 1) score += 2;
  else if (months !== null && months > 12) score -= 4;
  for (const field of ["highCredit", "originalBalance", "creditLimit"] as const) {
    const va = a[field];
    const vb = b[field];
    if (va != null && vb != null && va > 0 && va === vb) {
      score += 1;
      break;
    }
  }
  // Same company is required unless the account number AND the open
  // date both agree (a creditor renamed between bureaus).
  if (!names && !(numbers === "agree" && months !== null && months <= 1)) return null;
  // Name alone is not enough: the number or the open date must back it.
  if (names && numbers !== "agree" && (months === null || months > 1)) return null;
  return score;
}

export interface LinkableAccount {
  bureau: Bureau;
  account: AccountInput;
}

/**
 * Link every bureau's copy of each account. Sets `matchGroup` on every
 * account (the same string across bureaus for one account; unique for
 * an unlinked one). Two accounts from the same bureau are never linked.
 */
export function linkAccountsAcrossBureaus(items: LinkableAccount[]): void {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const bureausOf = items.map((it) => new Set<Bureau>([it.bureau]));

  const pairs: Array<{ i: number; j: number; score: number }> = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (items[i].bureau === items[j].bureau) continue;
      const score = linkScore(items[i].account, items[j].account);
      if (score !== null) pairs.push({ i, j, score });
    }
  }
  pairs.sort((x, y) => y.score - x.score || x.i - y.i || x.j - y.j);
  for (const { i, j } of pairs) {
    const ri = find(i);
    const rj = find(j);
    if (ri === rj) continue;
    const overlap = [...bureausOf[ri]].some((b) => bureausOf[rj].has(b));
    if (overlap) continue;
    // Every member must stay compatible with every other member.
    const members = (r: number) => items.map((_, k) => k).filter((k) => find(k) === r);
    const ok = members(ri).every((a) => members(rj).every((b) => linkScore(items[a].account, items[b].account) !== null));
    if (!ok) continue;
    parent[rj] = ri;
    for (const b of bureausOf[rj]) bureausOf[ri].add(b);
  }
  // Group key: the anchor's creditor + its identifier, stable per run.
  const keyFor = new Map<number, string>();
  items.forEach((it, i) => {
    const root = find(i);
    if (!keyFor.has(root)) {
      const anchor = items[root].account;
      keyFor.set(root, `${normalizeCreditor(anchor.creditor).toLowerCase()}|${anchor.accountLastFour ?? anchor.accountNumberPrefix ?? ""}|${root}`);
    }
    it.account.matchGroup = keyFor.get(root)!;
  });
}
