/**
 * FCRA dispute dates from the day a bureau received a dispute
 * (15 U.S.C. § 1681i). Pure date arithmetic on YYYY-MM-DD strings in
 * UTC, so the result never shifts with the viewer's time zone.
 * Business days skip Saturdays and Sundays only; federal holidays are
 * not removed, so a business-day date can fall a day or two earlier
 * than the real one around a holiday.
 */
export type DisputeWindow = 30 | 45;

export interface DisputeDates {
  received: string;
  furnisherNotice: string;
  frivolousNotice: string;
  investigationDue: string;
  extendedDue: string | null;
  resultsDue: string;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseIsoDate(iso: string): Date | null {
  const m = ISO.exec(iso);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === iso ? d : null;
}

const toIso = (d: Date) => d.toISOString().slice(0, 10);

export function addCalendarDays(iso: string, days: number): string {
  const d = parseIsoDate(iso);
  if (!d) throw new Error(`Bad date: ${iso}`);
  d.setUTCDate(d.getUTCDate() + days);
  return toIso(d);
}

export function addBusinessDays(iso: string, days: number): string {
  const d = parseIsoDate(iso);
  if (!d) throw new Error(`Bad date: ${iso}`);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return toIso(d);
}

/**
 * 30 days is the standard period (§ 1681i(a)(1)(A)); 45 applies to a
 * dispute made after receiving the free annual disclosure (§ 1681j(a)(3)).
 * On the 30-day path, sending more relevant information during the
 * period can extend it by up to 15 days (§ 1681i(a)(1)(B)).
 */
export function disputeDates(received: string, window: DisputeWindow): DisputeDates {
  const investigationDue = addCalendarDays(received, window);
  const extendedDue = window === 30 ? addCalendarDays(received, 45) : null;
  return {
    received,
    furnisherNotice: addBusinessDays(received, 5),
    frivolousNotice: addBusinessDays(received, 5),
    investigationDue,
    extendedDue,
    resultsDue: addBusinessDays(investigationDue, 5),
  };
}

export function formatLongDate(iso: string): string {
  const d = parseIsoDate(iso);
  if (!d) return iso;
  return d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}
