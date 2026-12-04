/**
 * First Look scanner — Master Prompt VI.1, Part III §5–§6 (face-of-report
 * checks only), I.4.
 *
 * A fast pass over the first uploaded report, from STORED EXTRACTION
 * rows only. Every count is a query result over those rows. It uses only
 * the face-of-report checks in §6.1–§6.3 and §6.6 that need no consumer
 * knowledge and no second bureau: internal contradictions inside one
 * account, missing expected dates, items past their § 1681c reporting
 * period by the report's own dates.
 *
 * Cross-bureau comparison (§6.8) runs here now: the Session 2
 * comparison engine (`lib/audit/comparison.ts`) runs over the
 * stored rows and `cross_bureau_compared` is true only when at
 * least one account key (creditor + last four) exists in two or
 * more bureaus — i.e. the comparison actually had something to
 * compare. Two bureaus merely holding different accounts is not a
 * comparison, and the flag is false then. The First Look rows carry
 * only creditor, last four, account type, and status, so the
 * comparison here runs over those fields; the full §6.8 tables (all
 * 26 fields) are the audit's deliverable, and the payload carries
 * only the compared flag.
 *
 * Language rules (VI.1): items are "things to investigate" — never
 * "violation", "error" as a conclusion, "illegal", "will be removed",
 * "we can delete", a score estimate, or a count of items "we will fix".
 * Zero is a valid, displayed result. Never show a placeholder result:
 * when no extraction rows exist for a report, the scan is PENDING, not
 * a zero result.
 */

import type { FirstLookPayload } from "./model";
import { compareAcrossBureaus } from "@/lib/audit/comparison";
import { ACCOUNT_NUMBER_NOT_PRINTED, accountEndingLabel } from "@/lib/foundation/masking";
import { linkAccountsAcrossBureaus } from "@/lib/audit/account-linking";
import type { AccountInput } from "@/lib/audit/types";

export type Bureau = "Experian" | "Equifax" | "TransUnion";
export const BUREAUS: Bureau[] = ["Experian", "Equifax", "TransUnion"];

/** One stored extraction row (Part III §5). Source label REPORT-SHOWN. */
export interface ExtractionRow {
  permanentId: string;
  bureau: Bureau;
  accountName: string;
  /**
   * Last four only, everywhere outside the vault (I.7). Null when
   * the report prints no account number for the account (chain fix
   * round 2): the row still counts as examined, and displays use
   * accountEndingLabel so it reads "account number not printed on
   * the report" — never "ending null".
   */
  accountLastFour: string | null;
  /** First 6 printed characters when the bureau shows the start of the
   *  number (TransUnion / Experian), 2026-11-22. */
  accountNumberPrefix?: string | null;
  /** Printed-number tag (lib/audit/types AccountInput.accountNumberTag). */
  accountNumberTag?: string | null;
  accountType: string;
  status: string;
  /** e.g. "collection", "charge-off", "late", "current", "positive" */
  category: "collection" | "charge-off" | "late" | "current" | "positive" | "other";
  /** Payment history shows late marks while status says current. */
  statusCurrentWithLateMarks?: boolean;
  /** Past-due amount greater than the balance. */
  pastDueGreaterThanBalance?: boolean;
  /** Closed account still updating. */
  closedStillUpdating?: boolean;
  /** Charge-off with no date of first delinquency. */
  chargeOffMissingDofd?: boolean;
  /** Item past its § 1681c reporting period by the report's own dates. */
  pastReportingPeriod?: boolean;
  /** Expected date (e.g. date opened) missing. */
  missingExpectedDate?: string;
  sourceLabel: "REPORT-SHOWN";
}

export type FirstLookResult =
  | { status: "pending"; reason: string }
  | { status: "ready"; payload: FirstLookPayload };

/** Context a completed read carries that the stored rows alone do
 *  not: the read finished (so zero rows is a result, not a wait),
 *  the items that could not be attributed to a bureau, and the
 *  inquiry / public-record counts (First Look rows come only from
 *  accounts, so a report holding only inquiries would otherwise
 *  read as empty). */
export interface FirstLookScanContext {
  /** True once a read has completed for this session. */
  readCompleted?: boolean;
  /** Items the read could not attribute to a bureau, as listed for
   *  review in the audit. */
  unattributedItems?: { description: string; reason: string }[];
  /** Inquiries / public records the read found, even when no
   *  account rows exist. */
  inquiriesFound?: number;
  publicRecordsFound?: number;
}

/** Distinct-account key for one First Look row — the same grouping
 *  scanFirstLook counts by (defect 2, 2026-11-21): bureau + name +
 *  last four, with type + status joining the key when the report
 *  prints no number, so two accounts from the same creditor do not
 *  collapse into one. Shared with accountsByBureau so the
 *  notification breakdown sums to accounts_found. */
export function firstLookAccountKey(
  row: Pick<ExtractionRow, "bureau" | "accountName" | "accountLastFour" | "accountType" | "status"> & { accountNumberPrefix?: string | null; accountNumberTag?: string | null },
): string {
  const id = row.accountLastFour ?? (row.accountNumberPrefix ? `${row.accountNumberPrefix}${row.accountNumberTag ? `#${row.accountNumberTag}` : ""}` : null);
  return `${row.bureau}:${row.accountName}:${id ?? ""}` + (id === null ? `:${row.accountType}:${row.status}` : "");
}

/** Distinct accounts per bureau, from the stored rows — the
 *  per-bureau breakdown the first_look_ready notification counts
 *  from at send time (defect 2, 2026-11-21). Only bureaus with at
 *  least one account appear; a bureau read with zero accounts (an
 *  inquiries-only report) contributes no entry. */
export function accountsByBureau(rows: ExtractionRow[]): Partial<Record<Bureau, number>> {
  const seen = new Map<string, Bureau>();
  for (const row of rows) seen.set(firstLookAccountKey(row), row.bureau);
  const counts: Partial<Record<Bureau, number>> = {};
  for (const bureau of seen.values()) counts[bureau] = (counts[bureau] ?? 0) + 1;
  return counts;
}

/** Display label for one row's account: "Creditor, ending 1234",
 *  or the not-printed flag when the report shows no number. */
export function accountRowLabel(row: Pick<ExtractionRow, "accountName" | "accountLastFour"> & { accountNumberPrefix?: string | null }): string {
  return row.accountLastFour || row.accountNumberPrefix
    ? `${row.accountName}, ${accountEndingLabel(row.accountLastFour, row.accountNumberPrefix)}`
    : `${row.accountName} (${ACCOUNT_NUMBER_NOT_PRINTED})`;
}

const LEAD_CHECKS: {
  key: keyof Pick<
    ExtractionRow,
    | "statusCurrentWithLateMarks"
    | "pastDueGreaterThanBalance"
    | "closedStillUpdating"
    | "chargeOffMissingDofd"
    | "pastReportingPeriod"
  >;
  plain: (row: ExtractionRow) => string;
}[] = [
  {
    key: "statusCurrentWithLateMarks",
    plain: () => "Status says current, but the payment history shows late marks.",
  },
  {
    key: "pastDueGreaterThanBalance",
    plain: () => "The past-due amount is greater than the balance shown.",
  },
  {
    key: "closedStillUpdating",
    plain: () => "The account is closed, but it is still updating.",
  },
  {
    key: "chargeOffMissingDofd",
    plain: () => "This charge-off has no date of first delinquency shown.",
  },
  {
    key: "pastReportingPeriod",
    plain: () => "This item is past its reporting period by the report's own dates.",
  },
];

/**
 * Run the First Look scan over stored extraction rows.
 * `reportsReceived` lists the bureaus whose reports are in the store.
 * `reportDates` maps each received bureau to its report date (ISO),
 * from the extraction result when detected, else the upload record.
 *
 * Pending vs ready (chain fix round 2): with no rows AND no completed
 * read, the scan is PENDING — no placeholder result is shown. With a
 * completed read, the scan is READY even when zero rows exist: a
 * report holding only inquiries, or only items under review, was
 * still read, and the card must say so instead of "being prepared"
 * forever. The payload then carries the read's real counts
 * (inquiries / public records / items under review); only a completed
 * read that genuinely found nothing renders all zeros.
 */
export function scanFirstLook(
  rows: ExtractionRow[],
  reportsReceived: Bureau[],
  reportDates: Partial<Record<Bureau, string>> = {},
  context: FirstLookScanContext = {},
): FirstLookResult {
  const underReview = (context.unattributedItems ?? []).slice(0, 3);
  const itemsUnderReview = context.unattributedItems?.length ?? 0;
  const inquiriesFound = context.inquiriesFound ?? 0;
  const publicRecordsFound = context.publicRecordsFound ?? 0;
  if (rows.length === 0) {
    if (!context.readCompleted) {
      return {
        status: "pending",
        reason:
          "No extraction rows are stored for this report yet. The First Look card appears when the report has been read; no placeholder result is shown.",
      };
    }
    const reports_missing = BUREAUS.filter((b) => !reportsReceived.includes(b));
    return {
      status: "ready",
      payload: {
        reports_received: [...reportsReceived],
        reports_missing,
        accounts_found: 0,
        negative_items_found: 0,
        items_to_investigate: 0,
        cross_bureau_compared: false,
        report_dates: Object.fromEntries(
          reportsReceived.filter((b) => reportDates[b]).map((b) => [b, reportDates[b] as string]),
        ),
        examples: [],
        inquiries_found: inquiriesFound,
        public_records_found: publicRecordsFound,
        items_under_review: itemsUnderReview,
        accounts_missing_identifier: 0,
        under_review_examples: underReview,
      },
    };
  }
  const accounts = new Map<string, ExtractionRow[]>();
  for (const row of rows) {
    // Group by bureau + name + last four; when the report prints no
    // number, type + status join the key so two accounts from the
    // same creditor do not collapse into one.
    const key = firstLookAccountKey(row);
    const list = accounts.get(key) ?? [];
    list.push(row);
    accounts.set(key, list);
  }
  // Negative ITEMS, not accounts: one row is one item on one bureau.
  const negative = rows.filter((r) => r.category === "collection" || r.category === "charge-off" || r.category === "late");

  // Examples are lead-check hits, capped at 3 lines — but
  // items_to_investigate counts DISTINCT items with a hit: one
  // account failing two checks is one item to investigate, not two.
  const examples: FirstLookPayload["examples"] = [];
  const investigated = new Set<string>();
  for (const row of rows) {
    const itemKey = firstLookAccountKey(row);
    for (const check of LEAD_CHECKS) {
      if (row[check.key]) {
        investigated.add(itemKey);
        if (examples.length < 3) {
          examples.push({
            account: accountRowLabel(row),
            plain: check.plain(row),
          });
        }
      }
    }
    if (row.missingExpectedDate) {
      investigated.add(itemKey);
      if (examples.length < 3) {
        examples.push({
          account: accountRowLabel(row),
          plain: `The ${row.missingExpectedDate} is missing from this account.`,
        });
      }
    }
  }

  const reports_missing = BUREAUS.filter((b) => !reportsReceived.includes(b));
  return {
    status: "ready",
    payload: {
      reports_received: [...reportsReceived],
      reports_missing,
      accounts_found: accounts.size,
      negative_items_found: negative.length,
      items_to_investigate: investigated.size,
      cross_bureau_compared: runFirstLookComparison(rows, reportsReceived),
      report_dates: Object.fromEntries(
        reportsReceived.filter((b) => reportDates[b]).map((b) => [b, reportDates[b] as string]),
      ),
      examples,
      inquiries_found: inquiriesFound,
      public_records_found: publicRecordsFound,
      items_under_review: itemsUnderReview,
      // Only accounts with NO part of the number printed (2026-11-22):
      // TransUnion / Experian print the start, Equifax the end.
      accounts_missing_identifier: rows.filter((r) => r.accountLastFour === null && !r.accountNumberPrefix).length,
      under_review_examples: underReview,
    },
  };
}

/**
 * Run the §6.8 cross-bureau comparison over the stored First Look
 * rows. True only when at least one account key (creditor + last
 * four — the `accountMatchKey` of `lib/audit/comparison.ts`) exists
 * in two or more bureaus, i.e. the comparison actually had
 * something to compare. Two bureaus merely holding different
 * accounts is not a comparison: the flag is false then and the
 * comparison tables are empty. The comparison tables themselves are
 * not carried on the payload — the payload's job is the compared
 * flag (VI.1); the tables live in the audit run.
 */
export function runFirstLookComparison(rows: ExtractionRow[], reportsReceived: Bureau[]): boolean {
  const bureausInRows = new Set(rows.map((r) => r.bureau));
  if (bureausInRows.size < 2 || reportsReceived.length < 2) return false;
  // Link each account across bureaus (2026-11-22): names are
  // abbreviated differently and bureaus mask different ends of the
  // number, so an exact creditor + last-four key misses real matches.
  const items = rows.map((row) => ({
    bureau: row.bureau,
    account: {
      creditor: row.accountName,
      accountLastFour: row.accountLastFour,
      accountNumberPrefix: row.accountNumberPrefix ?? null,
      accountNumberTag: row.accountNumberTag ?? null,
      accountType: row.accountType,
      status: row.status,
      paymentStatus: row.status,
    } as AccountInput,
  }));
  linkAccountsAcrossBureaus(items);
  const grouped = new Map<string, Partial<Record<Bureau, AccountInput>>>();
  for (const { bureau, account } of items) {
    const key = account.matchGroup ?? `${account.creditor.toLowerCase()}|${account.accountLastFour ?? ""}`;
    const entry = grouped.get(key) ?? {};
    entry[bureau] = account;
    grouped.set(key, entry);
  }
  // The flag is the comparison's own result, not "it ran": the §6.8
  // engine returns one table per account matched in two or more
  // bureaus, so a non-empty result is exactly "at least one account
  // key exists in ≥2 bureaus". (Previously the result was computed
  // and discarded with `void`, and the flag was true whenever two
  // bureaus merely had rows — B-M-8.)
  return compareAcrossBureaus([...grouped.values()]).length > 0;
}

/**
 * Report dates for the First Look payload: the extraction result's
 * date wins (detected from the file); the upload record's date is
 * the fallback for metadata-only uploads. Bureaus with no date
 * anywhere are left out — never invented.
 */
export function buildReportDates(input: {
  uploadSlots: { bureau: Bureau; reportDate: string | null }[];
  reportDocuments: { bureau: Bureau; reportDate: string }[];
}): Partial<Record<Bureau, string>> {
  const dates: Partial<Record<Bureau, string>> = {};
  for (const slot of input.uploadSlots) {
    if (slot.reportDate) dates[slot.bureau] = slot.reportDate;
  }
  for (const doc of input.reportDocuments) {
    if (doc.reportDate) dates[doc.bureau] = doc.reportDate;
  }
  return dates;
}

/** Banned as conclusions in any First Look text (VI.1). */
export const FIRST_LOOK_BANNED = [
  /violation/i,
  /illegal/i,
  /will be removed/i,
  /we can delete/i,
  /score/i,
  /we will fix/i,
];

export function firstLookTextIsClean(text: string): boolean {
  return FIRST_LOOK_BANNED.every((re) => !re.test(text));
}
