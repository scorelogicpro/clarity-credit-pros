/**
 * Three-bureau comparison — Master Prompt Part III §6.8.
 *
 * For every account on two or more bureaus, compare every extracted
 * field side by side. For each difference decide:
 * (1) potentially material inaccuracy; (2) incomplete field;
 * (3) difference that may be permissible (reporting-cycle timing,
 * bureau display conventions, furnisher not reporting to all three);
 * (4) needs documentation; (5) demonstrable compliance concern.
 * Name the underlying record that would establish which value is
 * correct.
 *
 * A difference is NEVER, on its own, a confirmed violation: a
 * cross-bureau mismatch is an investigative lead (retired claim, §2;
 * test 4). Classification (§6.9) decides what it becomes.
 */

import { isRealGridMark } from "./report-facts";
import type { Bureau } from "@/lib/onboarding/first-look";
import { BUREAUS } from "@/lib/onboarding/first-look";
import type { AccountInput, ComparisonRow, ComparisonTable, ComparisonVerdict } from "./types";
import { NOT_REPORTED } from "./types";
import { accountMatchKey } from "./ingestion";
import { accountNumbersRelation, creditorsCompatible } from "./account-linking";
import { ACCOUNT_NUMBER_NOT_PRINTED, accountEndingLabel } from "@/lib/foundation/masking";
import { permanentId } from "./extraction";

export interface ComparisonField {
  field: string;
  get: (a: AccountInput) => string;
  /** A difference in this field that is usually timing/display. */
  permissibleWhen?: string;
}

const FIELDS: ComparisonField[] = [
  { field: "creditor", get: (a) => a.creditor ?? NOT_REPORTED },
  { field: "original_creditor", get: (a) => a.originalCreditor ?? NOT_REPORTED },
  // Null when the report prints no account number — the value
  // reads as not printed, never "•••• null" (chain fix round 2).
  // Each bureau masks a different end of the number, so "ending 4821"
  // on Equifax vs "beginning 411111" on TransUnion is NOT a
  // discrepancy — the account number is compared only where two
  // bureaus print the same end and those characters differ.
  { field: "account_number", get: (a) => (a.accountLastFour === null && !a.accountNumberPrefix ? ACCOUNT_NUMBER_NOT_PRINTED : accountEndingLabel(a.accountLastFour, a.accountNumberPrefix)) },
  { field: "responsibility", get: (a) => a.responsibility ?? NOT_REPORTED },
  { field: "account_type", get: (a) => a.accountType ?? NOT_REPORTED },
  { field: "portfolio_type", get: (a) => a.portfolioType ?? NOT_REPORTED },
  { field: "status", get: (a) => a.status ?? NOT_REPORTED },
  { field: "payment_status", get: (a) => a.paymentStatus ?? NOT_REPORTED },
  { field: "payment_rating", get: (a) => a.paymentRating ?? NOT_REPORTED },
  { field: "balance", get: (a) => a.balance === null || a.balance === undefined ? NOT_REPORTED : `$${a.balance}` },
  { field: "high_credit", get: (a) => a.highCredit === null || a.highCredit === undefined ? NOT_REPORTED : `$${a.highCredit}` },
  { field: "original_amount", get: (a) => a.originalBalance === null || a.originalBalance === undefined ? NOT_REPORTED : `$${a.originalBalance}` },
  { field: "credit_limit", get: (a) => a.creditLimit === null || a.creditLimit === undefined ? NOT_REPORTED : `$${a.creditLimit}` },
  { field: "past_due", get: (a) => a.pastDue === null || a.pastDue === undefined ? NOT_REPORTED : `$${a.pastDue}` },
  { field: "monthly_payment", get: (a) => a.scheduledPayment === null || a.scheduledPayment === undefined ? NOT_REPORTED : `$${a.scheduledPayment}` },
  { field: "date_opened", get: (a) => a.dateOpened ?? NOT_REPORTED },
  { field: "date_closed", get: (a) => a.dateClosed ?? NOT_REPORTED },
  { field: "date_of_last_payment", get: (a) => a.dateOfLastPayment ?? NOT_REPORTED },
  { field: "date_of_first_delinquency", get: (a) => a.dofd ?? NOT_REPORTED },
  { field: "date_reported", get: (a) => a.dateReported ?? NOT_REPORTED, permissibleWhen: "Reporting-cycle timing: bureaus update on different cycles, so a date_reported difference of days is usually permissible." },
  { field: "payment_history", get: (a) => (a.paymentHistory ? Object.entries(a.paymentHistory).sort().map(([m, v]) => `${m}:${v}`).join(" ") : NOT_REPORTED) },
  { field: "special_comment", get: (a) => a.specialComment ?? NOT_REPORTED },
  { field: "remarks", get: (a) => a.remarks ?? NOT_REPORTED },
  { field: "dispute_notation", get: (a) => a.disputeNotation === undefined ? NOT_REPORTED : a.disputeNotation ? "Present" : "Absent" },
  { field: "estimated_removal_date", get: (a) => a.estimatedRemovalDate ?? NOT_REPORTED },
  // 26th minimum row (§6.8, S2-14): the compliance condition code
  // is extracted but was never compared before this tier.
  { field: "compliance_condition_code", get: (a) => a.complianceConditionCode ?? NOT_REPORTED },
];

/** §6.8 "bureau display conventions": case, punctuation, spacing and
 *  underscores never make two values different. */
export function normalizeComparedValue(v: string): string {
  return v.toLowerCase().replace(/[_]/g, " ").replace(/[^a-z0-9$.\s-]/g, " ").replace(/\.(?=\s|$)/g, "").replace(/\s+/g, " ").trim();
}

/** Which fields each bureau's report shows on at least one account —
 *  a field a bureau never prints is its display convention (§6.8). */
export function fieldsShownByBureau(accounts: { bureau: string; input: AccountInput }[]): Record<string, Set<string>> {
  const out: Record<string, Set<string>> = {};
  for (const { bureau, input } of accounts) {
    out[bureau] = out[bureau] ?? new Set<string>();
    for (const f of FIELDS) if (f.get(input) !== NOT_REPORTED && f.get(input) !== ACCOUNT_NUMBER_NOT_PRINTED) out[bureau].add(f.field);
  }
  return out;
}

/** Payment history: blank months are not entries, and grids that
 *  cover different months are a display convention. Only a month both
 *  bureaus report with different marks is a difference. */
function paymentHistoryVerdict(accounts: AccountInput[]): { verdict: ComparisonVerdict; note: string; establishingRecord: string } {
  const real = (a: AccountInput) =>
    Object.fromEntries(Object.entries(a.paymentHistory ?? {}).filter(([, v]) => isRealGridMark(v)).map(([m, v]) => [m, String(v).trim().toUpperCase()]));
  const grids = accounts.map(real);
  const conflicts: string[] = [];
  for (let i = 0; i < grids.length; i++) {
    for (let j = i + 1; j < grids.length; j++) {
      for (const m of Object.keys(grids[i])) {
        if (grids[j][m] !== undefined && grids[j][m] !== grids[i][m] && !conflicts.includes(m)) conflicts.push(m);
      }
    }
  }
  if (conflicts.length === 0) {
    return {
      verdict: "permissible_difference",
      note: "Every month reported by more than one bureau carries the same mark; the bureaus display different spans of months.",
      establishingRecord: "No record needed — the reported months agree.",
    };
  }
  conflicts.sort();
  return {
    verdict: "material_inaccuracy",
    note: `The bureaus report different payment marks for the same month (${conflicts.join(", ")}). At most one mark for a month can be accurate.`,
    establishingRecord: "The furnisher's payment records for those months.",
  };
}

function verdictFor(field: ComparisonField, values: string[]): { verdict: ComparisonVerdict; note: string; establishingRecord: string } {
  const distinct = new Set(values.map((v) => (v === NOT_REPORTED ? v : normalizeComparedValue(v))));
  if (distinct.size <= 1) {
    return { verdict: "permissible_difference", note: "Reported the same on every bureau.", establishingRecord: "No record needed — the bureaus agree." };
  }
  if (values.includes(NOT_REPORTED)) {
    return {
      verdict: "incomplete_field",
      note: "The field is reported on one bureau and missing on another. Incomplete reporting: the missing value must be supplied or explained.",
      establishingRecord: "The furnisher's account records for this field.",
    };
  }
  if (field.permissibleWhen && field.field === "date_reported") {
    return { verdict: "permissible_difference", note: field.permissibleWhen, establishingRecord: "The furnisher's reporting-cycle records, if the gap is larger than a normal cycle." };
  }
  if (field.field === "balance") {
    return {
      verdict: "needs_documentation",
      note: "Balances differ across bureaus. This is an investigative lead, not a confirmed violation: it does not show which bureau is wrong, and a difference can be explained by reporting dates. The underlying records must establish the correct balance.",
      establishingRecord: "The furnisher's ledger / statements for the balance date on each report.",
    };
  }
  if (field.field === "date_of_first_delinquency") {
    return {
      verdict: "compliance_concern",
      note: "The date of first delinquency differs across bureaus. The DOFD anchors the § 1681c reporting period, so a different DOFD changes how long the item appears reportable.",
      establishingRecord: "The original creditor's delinquency records showing the first missed payment.",
    };
  }
  if (field.field === "status" || field.field === "payment_status" || field.field === "payment_rating") {
    return {
      verdict: "material_inaccuracy",
      note: "The status differs across bureaus. At most one status can be accurate; the difference is potentially material.",
      establishingRecord: "The furnisher's account status records for the reporting period.",
    };
  }
  return {
    verdict: "needs_documentation",
    note: "The same field is reported differently across bureaus. The difference needs documentation to decide which value is correct.",
    establishingRecord: "The furnisher's records for this field.",
  };
}

/**
 * The creditor name and account number rows (2026-11-22): bureaus
 * abbreviate names differently and mask different ends of the
 * account number, so those differences are not discrepancies. Only a
 * real conflict is: two different companies, or the same visible end
 * of the number disagreeing. Null = use the ordinary verdict.
 */
function identityVerdict(field: string, accounts: AccountInput[]): { verdict: ComparisonVerdict; note: string; establishingRecord: string } | null {
  if (field === "creditor") {
    const allCompatible = accounts.every((a) => accounts.every((b) => creditorsCompatible(a.creditor, b.creditor)));
    const distinct = new Set(accounts.map((a) => a.creditor.trim().toUpperCase()));
    if (distinct.size > 1 && allCompatible) {
      return {
        verdict: "permissible_difference",
        note: "The bureaus abbreviate the creditor name differently; it is the same company.",
        establishingRecord: "No record needed — the names identify the same company.",
      };
    }
    return null;
  }
  if (field === "account_number") {
    const printed = accounts.filter((a) => a.accountLastFour || a.accountNumberPrefix);
    if (printed.length < 2) return null;
    const conflict = printed.some((a) => printed.some((b) => accountNumbersRelation(a, b) === "conflict"));
    if (conflict) {
      return {
        verdict: "material_inaccuracy",
        note: "The bureaus print the same part of the account number with different characters — the account is identified inconsistently across bureaus.",
        establishingRecord: "The furnisher's account records showing the correct account number.",
      };
    }
    return {
      verdict: "permissible_difference",
      note: "Each bureau masks a different part of the account number; the parts that are printed agree.",
      establishingRecord: "No record needed — the printed parts of the number agree.",
    };
  }
  return null;
}

/** Build one §6.8 comparison table per matched account. */
export function compareAcrossBureaus(
  accountsByBureau: Partial<Record<Bureau, AccountInput>>[],
  options: { fieldsShown?: Record<string, Set<string>>; accountCounts?: Record<string, number> } = {},
): ComparisonTable[] {
  // Group by match key (creditor + last four).
  const groups = new Map<string, { key: string; creditor: string; accountLastFour: string | null; perBureau: Partial<Record<Bureau, AccountInput>> }>();
  for (const perBureau of accountsByBureau) {
    for (const bureau of BUREAUS) {
      const account = perBureau[bureau];
      if (!account) continue;
      const key = accountMatchKey(account);
      const group = groups.get(key) ?? { key, creditor: account.creditor, accountLastFour: account.accountLastFour, perBureau: {} };
      group.perBureau[bureau] = account;
      groups.set(key, group);
    }
  }

  const tables: ComparisonTable[] = [];
  for (const group of groups.values()) {
    const bureausPresent = BUREAUS.filter((b) => group.perBureau[b]);
    if (bureausPresent.length < 2) continue;
    const rows: ComparisonRow[] = [];
    for (const field of FIELDS) {
      const values: Partial<Record<Bureau, string>> = {};
      for (const b of bureausPresent) values[b] = field.get(group.perBureau[b]!);
      const present = bureausPresent.map((b) => values[b]!);
      const accounts = bureausPresent.map((b) => group.perBureau[b]!);
      let { verdict, note, establishingRecord } =
        identityVerdict(field.field, accounts) ??
        (field.field === "payment_history" && accounts.filter((a) => a.paymentHistory).length >= 2
          ? paymentHistoryVerdict(accounts)
          : verdictFor(field, present));
      // §6.8 (3): a field missing only on bureaus that never print it
      // on any account is that bureau's display convention.
      if (verdict === "incomplete_field" && options.fieldsShown) {
        const missingOn = bureausPresent.filter((b) => values[b] === NOT_REPORTED);
        if (missingOn.length > 0 && missingOn.every((b) => options.fieldsShown![b] !== undefined && !options.fieldsShown![b].has(field.field) && (options.accountCounts?.[b] ?? 0) >= 3)) {
          verdict = "permissible_difference";
          note = `${missingOn.join(" and ")} does not display this field on any account in its report — a bureau display convention, not missing data.`;
          establishingRecord = "No record needed — the bureau's report format does not include this field.";
        }
      }
      rows.push({ field: field.field, values, verdict, establishingRecord, note });
    }
    tables.push({
      accountPermanentId: permanentId(bureausPresent[0], "AC", `${group.creditor}|${group.accountLastFour}`),
      creditor: group.creditor,
      accountLastFour: group.accountLastFour,
      matchKey: group.key,
      bureausPresent,
      rows,
    });
  }
  return tables;
}

/** §6.5 inquiry comparison (S2-12): the comparison layer for
 *  inquiries. The structured input carries one type per inquiry, so
 *  a promotional/prescreen inquiry displayed as hard can only be
 *  seen by comparing the same inquiry (company + date) across
 *  bureaus. Returns the groups whose bureaus type the same inquiry
 *  differently, with `promotionalAsHard` true when one bureau says
 *  promotional and another says hard. */
export interface InquiryComparisonGroup {
  company: string;
  date: string;
  perBureau: Partial<Record<Bureau, string>>;
  promotionalAsHard: boolean;
}

export function compareInquiries(
  documents: { bureau: Bureau; content: { inquiries?: { company: string; date: string; type: string }[] } }[],
): InquiryComparisonGroup[] {
  const groups = new Map<string, InquiryComparisonGroup>();
  for (const doc of documents) {
    for (const inquiry of doc.content.inquiries ?? []) {
      const key = `${inquiry.company.toLowerCase()}|${inquiry.date}`;
      const group = groups.get(key) ?? { company: inquiry.company, date: inquiry.date, perBureau: {}, promotionalAsHard: false };
      group.perBureau[doc.bureau] = inquiry.type;
      groups.set(key, group);
    }
  }
  const out: InquiryComparisonGroup[] = [];
  for (const group of groups.values()) {
    const bureaus = Object.keys(group.perBureau) as Bureau[];
    if (bureaus.length < 2) continue;
    const types = [...new Set(Object.values(group.perBureau))];
    if (types.length <= 1) continue;
    out.push({ ...group, promotionalAsHard: types.includes("hard") && types.includes("promotional") });
  }
  return out;
}

/** §14 B non-account section tables (S2-21): Personal Information,
 *  Addresses, Employment, Public Records, and Inquiries, each with
 *  a count per section, built from the extracted items (which carry
 *  bureau + field + reported value). */
export function buildSectionComparisons(
  items: import("./types").ExtractedItem[],
): import("./types").SectionComparison[] {
  const sections: { section: import("./types").SectionComparison["section"]; types: import("./types").ItemType[] }[] = [
    { section: "Personal Information", types: ["PI"] },
    { section: "Addresses", types: ["AD"] },
    { section: "Employment", types: ["EM"] },
    { section: "Public Records", types: ["PR"] },
    { section: "Inquiries", types: ["INQ"] },
  ];
  return sections.map(({ section, types }) => {
    const sectionItems = items.filter((i) => types.includes(i.itemType));
    const byField = new Map<string, { values: Partial<Record<Bureau, string>>; seen: Set<string> }>();
    for (const item of sectionItems) {
      const entry = byField.get(item.fieldName) ?? { values: {}, seen: new Set<string>() };
      entry.values[item.bureau] = item.reportedValue;
      entry.seen.add(item.permanentId);
      byField.set(item.fieldName, entry);
    }
    const rows = [...byField.entries()].map(([field, entry]) => {
      const distinct = new Set(Object.values(entry.values));
      return {
        field,
        values: entry.values,
        note:
          distinct.size <= 1
            ? "Reported the same on every bureau that shows it."
            : "Reported differently across bureaus — the difference needs documentation to decide which value is correct.",
      };
    });
    // Count: distinct items in the section (by permanent id).
    const count = new Set(sectionItems.map((i) => i.permanentId)).size;
    return { section, count, rows };
  });
}
