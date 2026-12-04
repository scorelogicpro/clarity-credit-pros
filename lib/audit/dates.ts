/**
 * Reporting-period arithmetic — Master Prompt Part III §6.3, §8.
 *
 * Deterministic work runs in code (I.5): date arithmetic and
 * reporting-period computation. All periods are computed from the
 * report's own dates, never invented.
 *
 * 15 U.S.C. § 1681c:
 * - Most adverse items: 7 years.
 * - Charged-off and collection accounts: the 7-year period runs from
 *   180 days after the delinquency that immediately preceded the
 *   charge-off or collection (§ 1681c(c)(1)) — i.e. DOFD + 180 days,
 *   then + 7 years.
 * - Bankruptcies: 10 years.
 * - A hard inquiry older than two years is a display issue, not a
 *   § 1681c violation (reconciliation #6).
 */

export function parseIsoDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * True only for a full ISO calendar date (YYYY-MM-DD). A month-only
 * date (YYYY-MM, which real reports print for inquiries — chain fix
 * round 2) parses under `new Date` as the 1st of the month, which
 * would silently invent a day: the two-year age check and the
 * freeze-effective-date check must skip month-precision dates
 * rather than judge them as the 1st.
 */
export function isFullIsoDate(value: string | null | undefined): boolean {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Month-only date (YYYY-MM) as printed for an inquiry. */
export function isMonthOnlyDate(value: string | null | undefined): boolean {
  return typeof value === "string" && /^\d{4}-\d{2}$/.test(value);
}

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * Display an inquiry date exactly as printed, formatted for
 * reading: a full date stays as-is, a month-only date reads as
 * "August 2026" (the month and year printed — no day invented).
 */
export function formatInquiryDate(value: string): string {
  if (isMonthOnlyDate(value)) {
    const [year, month] = value.split("-");
    const name = MONTH_NAMES[Number(month) - 1];
    return name ? `${name} ${year}` : value;
  }
  return value;
}

export function addDays(date: Date, days: number): Date {
  const out = new Date(date);
  out.setUTCDate(out.getUTCDate() + days);
  return out;
}

export function addYears(date: Date, years: number): Date {
  const out = new Date(date);
  out.setUTCFullYear(out.getUTCFullYear() + years);
  return out;
}

export type ReportingKind = "adverse" | "charge-off" | "collection" | "bankruptcy" | "judgment" | "lien";

/**
 * End of the § 1681c reporting period for an item.
 * Returns null when the start date is missing — the period cannot be
 * computed, and the item is flagged as incomplete, never assumed.
 */
export function reportingPeriodEnd(
  kind: ReportingKind,
  dofd: string | null | undefined,
  filedDate: string | null | undefined,
): Date | null {
  if (kind === "bankruptcy") {
    const filed = parseIsoDate(filedDate);
    return filed ? addYears(filed, 10) : null;
  }
  if (kind === "judgment" || kind === "lien") {
    // § 1681c(a)(2): judgments and liens are adverse items with a
    // 7-year reporting period running from the filed date.
    const filed = parseIsoDate(filedDate);
    return filed ? addYears(filed, 7) : null;
  }
  const start = parseIsoDate(dofd);
  if (!start) return null;
  if (kind === "charge-off" || kind === "collection") {
    // § 1681c(c)(1): 7 years from 180 days after the delinquency that
    // immediately preceded the charge-off or collection.
    return addYears(addDays(start, 180), 7);
  }
  return addYears(start, 7);
}

export function isPastReportingPeriod(
  kind: ReportingKind,
  dofd: string | null | undefined,
  filedDate: string | null | undefined,
  asOf: Date,
): boolean {
  const end = reportingPeriodEnd(kind, dofd, filedDate);
  return end !== null && asOf > end;
}

/**
 * Re-aging (§6.3): a DOFD that moved later than a previously reported
 * DOFD extends how long the item appears reportable. Returns true when
 * the later DOFD is after the earlier one — the dates themselves are
 * the evidence; the audit never assumes which one is correct.
 */
export function dofdMovedLater(earlierDofd: string | null | undefined, laterDofd: string | null | undefined): boolean {
  const a = parseIsoDate(earlierDofd);
  const b = parseIsoDate(laterDofd);
  if (!a || !b) return false;
  return b.getTime() > a.getTime();
}

/** Whole days between two ISO dates; null when either is unparsable. */
export function daysBetween(a: string | null | undefined, b: string | null | undefined): number | null {
  const da = parseIsoDate(a);
  const db = parseIsoDate(b);
  if (!da || !db) return null;
  return Math.round((db.getTime() - da.getTime()) / 86_400_000);
}
