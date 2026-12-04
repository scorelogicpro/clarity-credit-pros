/**
 * Ingestion — Master Prompt Part III §4, §3 Mode A.
 *
 * Report checks before any audit work:
 * 1. Identify which file belongs to which bureau; state each report's
 *    date and report/confirmation number.
 * 2. Confirm every page is readable. Never assume extracted text is
 *    the full report.
 * 3. If a report is missing, truncated, or unreadable, name the
 *    problem. Audit what is readable, label the audit PARTIAL, and
 *    state exactly which comparisons could not be run. Never present
 *    a partial set as a full three-bureau audit.
 * 4. Match each account across bureaus by creditor name, account-number
 *    fragment, open date, and balance. Record every match and every
 *    account present on only one or two reports.
 *
 * A full SSN anywhere in a submitted report is refused at ingestion
 * (I.7): only the last four may be supplied.
 */

import { linkAccountsAcrossBureaus } from "./account-linking";
import { maskReportNumber } from "@/lib/onboarding/upload";
import { looksLikeFullSsn } from "@/lib/foundation/masking";
import type { Bureau } from "@/lib/onboarding/first-look";
import { BUREAUS } from "@/lib/onboarding/first-look";
import type { AccountInput, ReportDocument } from "./types";

export interface IngestedReport {
  bureau: Bureau;
  reportDate: string;
  reportNumberLastFour: string | null;
  pageCount: number;
  readablePages: number;
  unreadablePages: number[];
  missingPages: number[];
  /** "readable" | "partial" | "illegible" per §4. */
  readability: "readable" | "partial" | "illegible";
  problems: string[];
}

export interface AccountMatch {
  creditor: string;
  accountLastFour: string | null;
  bureausPresent: Bureau[];
  bureausMissing: Bureau[];
  /** Same debt on more than one bureau. */
  matched: boolean;
  /** §4.4 corroborating evidence (S2-03): the open dates and
   *  balances reported on each bureau, and whether they agree.
   *  A match is keyed on creditor + last four (see accountMatchKey);
   *  open date and balance are recorded as evidence, not as part of
   *  the strict key — a balance or open-date difference across
   *  bureaus is itself a §6.8 discrepancy to compare, so making it
   *  part of the key would split the account and hide the difference.
   *  When open dates or balances disagree, `note` says so and the
   *  match must be confirmed from the underlying records. */
  openDates: Partial<Record<Bureau, string>>;
  balances: Partial<Record<Bureau, number | null>>;
  openDateAgrees: boolean;
  balanceAgrees: boolean;
  note: string;
}

export interface IngestionResult {
  reports: IngestedReport[];
  bureausReceived: Bureau[];
  bureausMissing: Bureau[];
  auditLabel: "full" | "PARTIAL";
  /** Comparisons that could not be run, named (§4, test 2). */
  comparisonsNotRun: string[];
  problems: string[];
  matches: AccountMatch[];
}

const SSN_PATTERN = /\b\d{3}-\d{2}-\d{4}\b|\b\d{9}\b/;

function scanForFullSsn(doc: ReportDocument): string | null {
  const haystack = JSON.stringify(doc.content ?? {});
  if (SSN_PATTERN.test(haystack) || looksLikeFullSsn(haystack)) {
    return `Report for ${doc.bureau} contains a full Social Security number. Only the last four may be supplied; remove the full number and upload again.`;
  }
  return null;
}

export function ingestReports(documents: ReportDocument[]): IngestionResult {
  const problems: string[] = [];
  const reports: IngestedReport[] = [];

  for (const doc of documents) {
    const ssnProblem = scanForFullSsn(doc);
    if (ssnProblem) {
      problems.push(ssnProblem);
      continue;
    }
    const readablePages = doc.pages.filter((p) => p.readable).length;
    const unreadablePages = doc.pages.filter((p) => !p.readable).map((p) => p.pageNumber);
    const maxPage = doc.pages.reduce((m, p) => Math.max(m, p.pageNumber), 0);
    const seen = new Set(doc.pages.map((p) => p.pageNumber));
    const missingPages: number[] = [];
    for (let n = 1; n <= maxPage; n++) if (!seen.has(n)) missingPages.push(n);
    const docProblems: string[] = [];
    if (unreadablePages.length > 0) {
      docProblems.push(
        `${doc.bureau}: page(s) ${unreadablePages.join(", ")} unreadable — a retake is needed for ${unreadablePages.length === 1 ? "that page" : "those pages"}.`,
      );
    }
    if (missingPages.length > 0) {
      docProblems.push(`${doc.bureau}: page(s) ${missingPages.join(", ")} missing from the report.`);
    }
    const readability = readablePages === 0 ? "illegible" : unreadablePages.length > 0 || missingPages.length > 0 ? "partial" : "readable";
    reports.push({
      bureau: doc.bureau,
      reportDate: doc.reportDate,
      reportNumberLastFour: doc.reportNumber ? maskReportNumber(doc.reportNumber) : null,
      pageCount: doc.pages.length,
      readablePages,
      unreadablePages,
      missingPages,
      readability,
      problems: docProblems,
    });
    problems.push(...docProblems);
  }

  const bureausReceived = BUREAUS.filter((b) => reports.some((r) => r.bureau === b));
  const bureausMissing = BUREAUS.filter((b) => !bureausReceived.includes(b));

  const comparisonsNotRun: string[] = [];
  for (const b of bureausMissing) {
    comparisonsNotRun.push(`Three-bureau comparison against ${b}: no ${b} report was received.`);
  }
  for (const r of reports) {
    if (r.unreadablePages.length > 0 || r.missingPages.length > 0) {
      comparisonsNotRun.push(
        `${r.bureau}: comparisons for items on page(s) ${[...r.unreadablePages, ...r.missingPages].sort((a, b) => a - b).join(", ")} could not be run — those pages were not readable.`,
      );
    }
  }

  const auditLabel: "full" | "PARTIAL" =
    bureausMissing.length === 0 && reports.every((r) => r.readability === "readable") ? "full" : "PARTIAL";

  // §4.4 — match accounts across bureaus by creditor, last four,
  // open date, and balance. The grouping key is creditor + last four
  // (see accountMatchKey); open date and balance are recorded per
  // bureau as the corroborating evidence §4.4 requires, with an
  // explicit agreement flag and a note when they disagree.
  const byKey = new Map<
    string,
    {
      creditor: string;
      accountLastFour: string | null;
      bureaus: Set<Bureau>;
      openDates: Partial<Record<Bureau, string>>;
      balances: Partial<Record<Bureau, number | null>>;
    }
  >();
  // §4.4 — link each account across bureaus first (creditor name with
  // abbreviations, the visible end of the account number, open date,
  // amounts), so every comparison downstream sees one account.
  linkAccountsAcrossBureaus(
    documents.flatMap((doc) => (doc.content.accounts ?? []).map((account) => ({ bureau: doc.bureau, account }))),
  );
  for (const doc of documents) {
    for (const account of doc.content.accounts ?? []) {
      const key = accountMatchKey(account);
      const entry =
        byKey.get(key) ??
        { creditor: account.creditor, accountLastFour: account.accountLastFour, bureaus: new Set<Bureau>(), openDates: {}, balances: {} };
      entry.bureaus.add(doc.bureau);
      if (account.dateOpened) entry.openDates[doc.bureau] = account.dateOpened;
      entry.balances[doc.bureau] = account.balance ?? null;
      byKey.set(key, entry);
    }
  }
  const matches: AccountMatch[] = [...byKey.values()].map((e) => {
    const openDateValues = [...new Set(Object.values(e.openDates))];
    const balanceValues = [...new Set(Object.values(e.balances).filter((b) => b !== null && b !== undefined))];
    const openDateAgrees = openDateValues.length <= 1;
    const balanceAgrees = balanceValues.length <= 1;
    const present = BUREAUS.filter((b) => e.bureaus.has(b));
    const note =
      present.length === 1
        ? `Present on ${present[0]} only — single-bureau account (not matched across bureaus).`
        : !openDateAgrees && !balanceAgrees
          ? "Matched across bureaus, but the open date and the balance differ across bureaus — confirm the same debt from the underlying records; the differences are §6.8 discrepancies."
          : !openDateAgrees
            ? "Matched across bureaus, but the open date differs across bureaus — confirm the same debt from the underlying records; the difference is a §6.8 discrepancy."
            : !balanceAgrees
              ? "Matched across bureaus, but the balance differs across bureaus — confirm the same debt from the underlying records; the difference is a §6.8 discrepancy."
              : `Matched across bureaus (creditor, account number, open date); open date (${openDateValues[0] ?? "not reported"}) and balance agree across bureaus.`;
    return {
      creditor: e.creditor,
      accountLastFour: e.accountLastFour,
      bureausPresent: present,
      bureausMissing: BUREAUS.filter((b) => !e.bureaus.has(b)),
      matched: e.bureaus.size > 1,
      openDates: e.openDates,
      balances: e.balances,
      openDateAgrees,
      balanceAgrees,
      note,
    };
  });

  return { reports, bureausReceived, bureausMissing, auditLabel, comparisonsNotRun, problems, matches };
}

/** Match key for one account, used by comparison (§6.8).
 *
 *  Creditor + last four only — deliberately NOT open date or balance.
 *  A balance or open-date difference across bureaus is a §6.8
 *  discrepancy to compare, not a reason to treat the rows as different
 *  accounts; including either in the key would split one account into
 *  two tables and hide the difference. Open date and balance are
 *  consulted as corroborating evidence instead: see AccountMatch
 *  (openDateAgrees / balanceAgrees / note) in ingestReports, and
 *  §6.8 compares both fields. The residual risk the audit named —
 *  two different accounts sharing creditor + last four — is real and
 *  is not decidable from these fields alone: when the open dates
 *  disagree, the match note flags it for confirmation from the
 *  underlying records. A null last four (the report prints no account
 *  number — chain fix round 2) keys as creditor + empty, so the same
 *  account still matches across bureaus; the same residual applies,
 *  one step more likely, and the note's "confirm the same debt"
 *  language covers it. */
export function accountMatchKey(account: AccountInput): string {
  // Cross-bureau link (2026-11-22): once linkAccountsAcrossBureaus has
  // run, every bureau's copy of one account shares matchGroup.
  if (account.matchGroup) return account.matchGroup;
  return sameBureauKey(account);
}

/** Creditor + printed identifier — the within-one-bureau key. */
function sameBureauKey(account: AccountInput): string {
  // A start-only number keeps just its first 6, which several cards
  // from one issuer share (TransUnion: three AMEX "371234…"): the
  // printed-number tag tells them apart (2026-11-22).
  const prefixOnly = account.accountLastFour === null && account.accountNumberPrefix;
  const tag = prefixOnly && account.accountNumberTag ? `#${account.accountNumberTag}` : "";
  return `${account.creditor.toLowerCase()}|${account.accountLastFour ?? account.accountNumberPrefix ?? ""}${tag}`;
}

/**
 * Identity key for one account WITHIN one bureau — the key that
 * decides whether two rows are the same account read twice (a chunk
 * split across a page boundary) or two different accounts. When a
 * last four is printed it is creditor + last four, exactly like
 * accountMatchKey. When the report prints no account number, creditor
 * alone cannot distinguish two accounts from the same creditor, so
 * the printed distinguishing fields join the key: two rows that
 * agree on all of them are the same account read twice; genuinely
 * different accounts no longer collide into a false duplicate
 * finding or a silently dropped row. Deliberately NOT used for
 * cross-bureau grouping — there, status/balance differences are
 * discrepancies to compare, and accountMatchKey is the key.
 */
export function accountIdentityKey(account: AccountInput): string {
  // Within ONE bureau: never the cross-bureau group, or a duplicate
  // listing of the same account (§6.4) could never be detected.
  const base = sameBureauKey(account);
  if (account.accountLastFour !== null || account.accountNumberPrefix) return base;
  return [
    base,
    account.accountType ?? "",
    account.status ?? "",
    account.dateOpened ?? "",
    account.balance ?? "",
  ].join("|");
}
