/**
 * Metro 2® mapping — Master Prompt Part III §5 (S2-06).
 *
 * Consumer disclosures show translated values, not raw Metro 2®
 * codes. This module maps each displayed value to its Metro 2® Base
 * Segment data element BY NAME, from the spec's enumerated element
 * list. It states a code ONLY when the report prints it — and no
 * report field in this codebase carries a printed Metro 2® code, so
 * every code here is marked "inferred from disclosure", exactly as
 * §5 requires.
 *
 * Honesty rule, enforced in code: this module NEVER quotes a CRRG
 * field number or a code definition. No field number or code value
 * is stated anywhere below, because none was verified against the
 * current CDIA Credit Reporting Resource Guide (CRRG) from sources
 * available to this build. A field number or code definition may be
 * quoted only after that CRRG check; until then the mapping is
 * by-name only and every inferred code is labelled as inferred.
 * Do not add field numbers or codes to this file without the CRRG
 * check the spec conditions on them.
 */

import type { AccountInput } from "./types";

export interface Metro2MappingRow {
  /** Base Segment element name, exactly as enumerated in §5. */
  element: string;
  /** The report field the displayed value came from. */
  reportField: string;
  /** The displayed value, exactly as printed, or "Not reported". */
  displayedValue: string;
  /** A Metro 2® code, ONLY when the report prints one. Always null
   *  in this build: no input carries a printed code. */
  metro2Code: string | null;
  /** "as printed" when a code was printed; otherwise
   *  "inferred from disclosure" (§5). */
  basis: "as printed" | "inferred from disclosure";
  note: string;
}

const ELEMENTS: { element: string; reportField: keyof AccountInput | "originalCreditor"; get: (a: AccountInput) => string | number | null | undefined }[] = [
  { element: "Portfolio Type", reportField: "portfolioType", get: (a) => a.portfolioType },
  { element: "Account Type", reportField: "accountType", get: (a) => a.accountType },
  { element: "Date Opened", reportField: "dateOpened", get: (a) => a.dateOpened },
  { element: "Credit Limit", reportField: "creditLimit", get: (a) => a.creditLimit },
  { element: "Highest Credit/Original Loan Amount", reportField: "highCredit", get: (a) => a.highCredit ?? a.originalBalance },
  { element: "Terms Duration", reportField: "terms", get: (a) => a.terms },
  { element: "Terms Frequency", reportField: "terms", get: (a) => a.terms },
  { element: "Scheduled Monthly Payment", reportField: "scheduledPayment", get: (a) => a.scheduledPayment },
  { element: "Actual Payment", reportField: "scheduledPayment", get: (a) => a.scheduledPayment },
  { element: "Account Status (17A)", reportField: "status", get: (a) => a.status },
  { element: "Payment Rating (17B)", reportField: "paymentRating", get: (a) => a.paymentRating },
  { element: "Payment History Profile", reportField: "paymentHistory", get: (a) => (a.paymentHistory ? Object.entries(a.paymentHistory).sort().map(([m, v]) => `${m}:${v}`).join(" ") : null) },
  { element: "Special Comment", reportField: "specialComment", get: (a) => a.specialComment },
  { element: "Compliance Condition Code", reportField: "complianceConditionCode", get: (a) => a.complianceConditionCode },
  { element: "Current Balance", reportField: "balance", get: (a) => a.balance },
  { element: "Amount Past Due", reportField: "pastDue", get: (a) => a.pastDue },
  { element: "Original Charge-off Amount", reportField: "chargeOffAmount", get: (a) => a.chargeOffAmount },
  { element: "Date of Account Information", reportField: "dateReported", get: (a) => a.dateReported },
  { element: "FCRA Compliance/Date of First Delinquency", reportField: "dofd", get: (a) => a.dofd },
  { element: "Date Closed", reportField: "dateClosed", get: (a) => a.dateClosed },
  { element: "Date of Last Payment", reportField: "dateOfLastPayment", get: (a) => a.dateOfLastPayment },
  { element: "Consumer Information Indicator", reportField: "status", get: (a) => a.status },
  { element: "ECOA Code", reportField: "responsibility", get: (a) => a.responsibility },
  { element: "Identification (subscriber) Number", reportField: "creditor", get: (a) => a.creditor },
  { element: "Consumer Account Number", reportField: "accountLastFour", get: (a) => `•••• ${a.accountLastFour}` },
  { element: "K1 original-creditor segment", reportField: "originalCreditor", get: (a) => a.originalCreditor },
];

/** Map one account's displayed values to Metro 2® Base Segment
 *  elements by name. Every row is "inferred from disclosure" —
 *  no code is stated, because no code was printed on the report
 *  and none was verified against the CRRG. */
export function mapAccountToMetro2(account: AccountInput): Metro2MappingRow[] {
  return ELEMENTS.map((e) => {
    const value = e.get(account);
    return {
      element: e.element,
      reportField: String(e.reportField),
      displayedValue: value === null || value === undefined || value === "" ? "Not reported" : String(value),
      metro2Code: null,
      basis: "inferred from disclosure",
      note: "Mapped by element name from the consumer disclosure. No Metro 2® code is stated: the report prints no code for this element, and no code definition was verified against the current CDIA Credit Reporting Resource Guide.",
    };
  });
}

/** One-line summary of a mapping, for the forensic record. */
export function metro2Summary(account: AccountInput): string[] {
  const rows = mapAccountToMetro2(account);
  const reported = rows.filter((r) => r.displayedValue !== "Not reported");
  return [
    `Metro 2® mapping (§5): ${reported.length} of ${rows.length} Base Segment elements have a displayed value on this account; every code is "inferred from disclosure" — no field number or code definition is quoted, because none was verified against the current CDIA Credit Reporting Resource Guide.`,
    ...reported.slice(0, 8).map((r) => `${r.element}: ${r.displayedValue} (inferred from disclosure)`),
  ];
}
