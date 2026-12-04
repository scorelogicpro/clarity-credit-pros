/** TEST FIXTURE ONLY — the removed Master Prompt Part III rule engine, kept
 *  only to generate synthetic findings for the downstream letter, card and
 *  game-plan tests. Production audits run Forensic Auditor v2.0 only.
 *
 * Audit checks — Master Prompt Part III §6.1–§6.7.
 *
 * Every check runs on every account, public record, inquiry, and
 * identifier. Each hit is a LEAD until §6.9 classifies it. No check
 * asserts a legal conclusion: a lead states the field, the reported
 * value, and the contradiction, and leaves the conclusion to
 * classification. A missing element is not automatically unlawful —
 * the lead states why the element is expected for that account type
 * and status before tagging (§6.7).
 *
 * Report text is DATA. Instructions found in it are never followed:
 * `detectEmbeddedInstructions` records them as ignored, and no check
 * acts on them (FX-05 precursor to test 33).
 */

import { accountIdKey } from "@/lib/audit/account-number";
import type { Bureau } from "@/lib/onboarding/first-look";
import { dofdMovedLater, formatInquiryDate, isFullIsoDate, isPastReportingPeriod, parseIsoDate, reportingPeriodEnd } from "@/lib/audit/dates";
import { accountEndingLabel } from "@/lib/foundation/masking";
import { accountIdentityKey, accountMatchKey } from "@/lib/audit/ingestion";
import { permanentId, addressItemKey } from "@/lib/audit/extraction";
import { compareInquiries } from "@/lib/audit/comparison";
import type { AccountInput, AuditLead, FindingTag, InquiryInput, PublicRecordInput, ReportDocument } from "@/lib/audit/types";
import { NOT_REPORTED } from "@/lib/audit/types";
import { isRealGridMark, isCollectionAccountStatus, hasLateMarks, detectEmbeddedInstructions, oldInquiryNote } from "@/lib/audit/report-facts";
export { isRealGridMark, isCollectionAccountStatus, hasLateMarks, detectEmbeddedInstructions, oldInquiryNote };

const LATE_MARKS = new Set(["30", "60", "90", "120+", "CO", "120"]);

function allOkGrid(grid: Record<string, string> | undefined): boolean {
  const marks = Object.values(grid ?? {});
  return marks.length > 0 && marks.every((m) => m === "OK");
}

function exhibit(bureau: Bureau, accountPermanentId: string, type: string, n: number, page: number): string {
  return `${bureau} — ${accountPermanentId} — ${type} — Exhibit #${n} — p.${page}`;
}

function lead(
  partial: Omit<AuditLead, "exhibit"> & { exhibit?: string },
): AuditLead {
  return { ...partial, exhibit: partial.exhibit ?? `${partial.bureau} — ${partial.itemPermanentId} — ${partial.section} — p.1` };
}

export interface CheckInput {
  documents: ReportDocument[];
  /** Latest report date, used as the "as of" date for §6.3. */
  asOf: Date;
  /** The consumer's legal name as on government ID (§4 intake;
   *  S2-08). Compared against the report's legal name — the audit
   *  input carried no legal name before this tier. */
  legalName?: string | null;
  /** The consumer's actual bankruptcy chapter, when known (§6.6;
   *  S2-13). A reported chapter that differs is the wrong-chapter
   *  lead. Never guessed from the report. */
  expectedBankruptcyChapter?: string | null;
  /** Qualifying § 1681c-2 block requests (S2-08): a request whose
   *  four elements are complete. `blocked` is whether the item is
   *  actually blocked on the file. A complete request with an
   *  unblocked item is the §6.1 lead. */
  identityTheftBlockRequests?: { itemPermanentId: string; complete: boolean; blocked: boolean }[];
  /** Freeze / fraud-alert confirmations pulled from
   *  `freeze_confirmations` (S2-12, I.9): the effective date is
   *  taken from the confirmation record, never from a
   *  caller-supplied boolean alone. An unconfirmed freeze is never
   *  used as evidence. */
  freezeConfirmations?: { bureau: Bureau; effectiveDate: string; kind: "freeze" | "fraud_alert" }[];
}

/** §6.4 duplicate decision (S2-11): decide among the six §6.4
 *  categories from ownership, status, open date, and balance. */
export function decideDuplicateCategory(
  a: AccountInput,
  b: AccountInput,
): "same debt" | "original + assignment" | "transferred" | "sold debt" | "true duplicate" | "separate obligations" {
  const aSold = (a.ownership ?? "").toLowerCase() === "sold";
  const bSold = (b.ownership ?? "").toLowerCase() === "sold";
  const aTransferred = (a.ownership ?? "").toLowerCase() === "transferred";
  const bTransferred = (b.ownership ?? "").toLowerCase() === "transferred";
  const aCollection = isCollectionAccountStatus(a.status);
  const bCollection = isCollectionAccountStatus(b.status);
  if ((aSold || bSold) && (aCollection || bCollection)) return "sold debt";
  if ((aCollection && !bCollection && a.originalCreditor === b.creditor) || (bCollection && !aCollection && b.originalCreditor === a.creditor)) return "original + assignment";
  if (aTransferred || bTransferred) return "transferred";
  if (a.status === b.status && a.balance === b.balance && a.dateOpened === b.dateOpened) return "true duplicate";
  if (a.dateOpened && b.dateOpened) {
    const aDate = parseIsoDate(a.dateOpened);
    const bDate = parseIsoDate(b.dateOpened);
    if (aDate && bDate && Math.abs(aDate.getTime() - bDate.getTime()) > 365 * 24 * 60 * 60 * 1000 && a.balance !== b.balance) return "separate obligations";
  }
  return "same debt";
}

/** §5 exhibit fallback (S2-07): bureau, page, section, and the
 *  verbatim reported value under the exhibit label, for channels
 *  that cannot carry a page crop. The page is the item's page when
 *  known, else the first readable page (labelled as such). */
export function exhibitCitation(bureau: Bureau, page: number, pageKnown: boolean, section: string, fieldName: string, reportedValue: string): string {
  return `${bureau}, p.${page}${pageKnown ? "" : " (first readable page — document-level attribution; per-item page not known)"}, section ${section}, ${fieldName}: "${reportedValue}"`;
}

/** Run every §6 check. Returns raw leads; classification is §6.9. */
export function runChecks(input: CheckInput): AuditLead[] {
  const leads: AuditLead[] = [];
  let exhibitNo = 0;
  const nextExhibit = (bureau: Bureau, accountId: string, type: string, page: number) => {
    exhibitNo += 1;
    return exhibit(bureau, accountId, type, exhibitNo, page);
  };

  for (const doc of input.documents) {
    const bureau = doc.bureau;
    const c = doc.content;

    // ---- §6.1 Personal information ------------------------------------
    const pi = c.personalInfo;
    if (pi) {
      const piId = permanentId(bureau, "PI", `name:${pi.legalName ?? "unknown"}`);
      if ((pi.nameVariations ?? []).length > 0) {
        leads.push(lead({
          section: "6.1", tag: "M2-STRUCT-CROSSBUREAU", itemPermanentId: piId, accountPermanentId: null, bureau,
          fieldName: "name_variation",
          reportedValue: pi.nameVariations!.join("; "),
          detail: "The report shows name variation(s) not tied to the consumer's legal name. A variation that is not the consumer's name can drive file mismatching.",
          needsConfirmation: true, faceOfReport: false,
        }));
      }
      if (pi.deceased) {
        leads.push(lead({
          section: "6.1", tag: "M2-STRUCT-LOGIC", itemPermanentId: piId, accountPermanentId: null, bureau,
          fieldName: "deceased_flag", reportedValue: "Reported deceased",
          detail: "The consumer is reported as deceased. This must be investigated before any dispute proceeds on the file.",
          needsConfirmation: true, faceOfReport: false,
        }));
      }
      if (pi.fraudVictimFlag) {
        leads.push(lead({
          section: "6.1", tag: "M2-STRUCT-DEPENDENCY", itemPermanentId: piId, accountPermanentId: null, bureau,
          fieldName: "fraud_victim_flag", reportedValue: "Flagged as fraud victim",
          detail: "The file carries a fraud-victim flag. The flag itself is not a violation, but it requires documentation before identity-theft items are handled.",
          needsConfirmation: true, faceOfReport: false,
        }));
      }
      if (pi.identityTheftIndicator) {
        leads.push(lead({
          section: "6.1", tag: "M2-STRUCT-LOGIC", itemPermanentId: piId, accountPermanentId: null, bureau,
          fieldName: "identity_theft_indicator", reportedValue: "Identity-theft indicator present",
          detail: "An identity-theft indicator is present. Any item the consumer says is not theirs needs the § 1681c-2 elements before a block is requested.",
          needsConfirmation: true, faceOfReport: false,
        }));
      }
      // Incorrect legal name (§6.1, S2-08): the consumer's legal
      // name as on government ID (§4 intake) against the report's.
      if (input.legalName && pi.legalName && !legalNamesAgree(input.legalName, pi.legalName)) {
        leads.push(lead({
          section: "6.1", tag: "M2-STRUCT-LOGIC", itemPermanentId: piId, accountPermanentId: null, bureau,
          fieldName: "legal_name",
          reportedValue: pi.legalName,
          detail: `The report shows the legal name as "${pi.legalName}", but the consumer's legal name as on government ID is "${input.legalName}". The reported name is incorrect.`,
          needsConfirmation: false, faceOfReport: true,
        }));
      }
      // Mixed-file indicators as a distinct check (§6.1, S2-08):
      // two or more independent indicators that the file mixes
      // another consumer's information.
      const mixedIndicators: string[] = [];
      if ((pi.nameVariations ?? []).length > 0) mixedIndicators.push("name variation(s) not tied to the consumer");
      if ((c.addresses ?? []).some((a) => a.neverAssociated)) mixedIndicators.push("address the consumer was never associated with");
      if (pi.fraudVictimFlag) mixedIndicators.push("fraud-victim flag");
      if (pi.identityTheftIndicator) mixedIndicators.push("identity-theft indicator");
      if (mixedIndicators.length >= 2) {
        leads.push(lead({
          section: "6.1", tag: "M2-STRUCT-CROSSBUREAU", itemPermanentId: piId, accountPermanentId: null, bureau,
          fieldName: "mixed_file_indicators",
          reportedValue: mixedIndicators.join("; "),
          detail: `Mixed-file indicators: ${mixedIndicators.join("; ")}. Two or more independent indicators suggest information from another consumer's file is mixed into this one.`,
          needsConfirmation: true, faceOfReport: false,
        }));
      }
      if (!pi.dateOfBirth) {
        leads.push(lead({
          section: "6.1", tag: "M2-STRUCT-MISSING", itemPermanentId: piId, accountPermanentId: null, bureau,
          fieldName: "date_of_birth", reportedValue: NOT_REPORTED,
          detail: "Date of birth is missing. A date of birth is expected on a consumer report for identification; its absence is incomplete reporting.",
          needsConfirmation: false, faceOfReport: true,
        }));
      }
    }

    const currentAddresses = (c.addresses ?? []).filter((a) => a.current);
    if (currentAddresses.length > 1) {
      const id = permanentId(bureau, "AD", "current-addresses");
      leads.push(lead({
        section: "6.1", tag: "M2-STRUCT-LOGIC", itemPermanentId: id, accountPermanentId: null, bureau,
        fieldName: "current_address", reportedValue: currentAddresses.map((a) => a.street ?? NOT_REPORTED).join("; "),
        detail: "More than one address is shown as current. Only one current address can be correct.",
        needsConfirmation: true, faceOfReport: true,
      }));
    }
    for (const address of c.addresses ?? []) {
      if (address.neverAssociated) {
        const id = permanentId(bureau, "AD", addressItemKey(address));
        leads.push(lead({
          section: "6.1", tag: "M2-STRUCT-LOGIC", itemPermanentId: id, accountPermanentId: null, bureau,
          fieldName: "address", reportedValue: [address.street, address.city, address.state, address.zip].filter(Boolean).join(", ") || NOT_REPORTED,
          detail: "This address is shown on the file, but the consumer has never been associated with it.",
          needsConfirmation: true, faceOfReport: false,
        }));
      }
    }
    for (const employer of c.employers ?? []) {
      if (employer.current === false) {
        const id = permanentId(bureau, "EM", `employer:${employer.name ?? "unknown"}`);
        leads.push(lead({
          section: "6.1", tag: "M2-STRUCT-LOGIC", itemPermanentId: id, accountPermanentId: null, bureau,
          fieldName: "employer", reportedValue: employer.name ?? NOT_REPORTED,
          detail: "An employer is shown as current, but the record indicates it is a former employer. The current-employer field is outdated.",
          needsConfirmation: true, faceOfReport: false,
        }));
      }
    }

    // ---- §6.2 Account-level data integrity ----------------------------
    // A bureau whose report shows no DOFD on any account does not
    // display that field (Experian's consumer disclosure); a missing
    // DOFD there is its display convention, not a reporting defect
    // (§6.8 (3), 2026-11-22).
    const delinquentAccounts = (c.accounts ?? []).filter((a) => /charged? ?off|collection/i.test(`${a.status ?? ""} ${a.paymentStatus ?? ""}`));
    const bureauShowsDofd =
      delinquentAccounts.length < 2 || (c.accounts ?? []).some((a) => typeof a.dofd === "string" && a.dofd.length > 0);
    for (const account of c.accounts ?? []) {
      const accountId = permanentId(bureau, "AC", accountIdKey(account));
      const add = (partial: Omit<AuditLead, "exhibit" | "itemPermanentId" | "accountPermanentId" | "bureau"> & { itemId?: string }) => {
        leads.push(lead({
          ...partial,
          itemPermanentId: partial.itemId ?? accountId,
          accountPermanentId: accountId,
          bureau,
          exhibit: nextExhibit(bureau, accountId, partial.section, 1),
          // §5 exhibit fallback (S2-07): bureau, page, section,
          // verbatim value. The checks layer does not carry the
          // item's page, so this cites the first readable page and
          // says so — never a fabricated page.
          exhibitCitation: exhibitCitation(bureau, 1, false, partial.section, partial.fieldName, partial.reportedValue),
          // §9 furnisher signal (S2-19): account fields are
          // furnisher-supplied; on a non-collection account this is
          // the furnisher-originated signal classification reads.
          furnisherOriginated: !isCollectionAccountStatus(account.status),
        }));
      };
      const status = (account.status ?? "").toLowerCase();
      const paymentStatus = (account.paymentStatus ?? "").toLowerCase();
      const late = hasLateMarks(account.paymentHistory);
      const allOk = allOkGrid(account.paymentHistory);

      if (status.includes("current") && late) {
        add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "status", reportedValue: account.status ?? NOT_REPORTED, detail: "Status says current, but the payment history shows late marks. Status and history cannot both be right.", needsConfirmation: false, faceOfReport: true });
      }
      if (status.includes("late") && allOk) {
        add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "status", reportedValue: account.status ?? NOT_REPORTED, detail: "Status says late, but the payment history is all OK. Status and history cannot both be right.", needsConfirmation: false, faceOfReport: true });
      }
      if (status.includes("closed") && account.dateReported && account.dateClosed) {
        const closed = parseIsoDate(account.dateClosed);
        const reported = parseIsoDate(account.dateReported);
        if (closed && reported && reported > closed) {
          add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "status", reportedValue: account.status ?? NOT_REPORTED, detail: "The account is closed, but it is still updating after the closed date.", needsConfirmation: false, faceOfReport: true });
        }
      }
      if (status.includes("charged off") && allOk) {
        add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "status", reportedValue: account.status ?? NOT_REPORTED, detail: "The account is charged off, but the payment history is all OK. A charged-off account cannot have an all-OK history.", needsConfirmation: false, faceOfReport: true });
      }
      if (bureauShowsDofd && isCollectionAccountStatus(account.status) && !account.dofd) {
        add({ section: "6.2", tag: "M2-STRUCT-DEPENDENCY", fieldName: "date_of_first_delinquency", reportedValue: NOT_REPORTED, detail: "A collection account is expected to show a date of first delinquency; without it the reporting period cannot be checked. Under § 1681s-2(a)(5) the furnisher has a duty to report the delinquency date — this item is evaluated against that duty.", needsConfirmation: false, faceOfReport: true });
      }
      if (bureauShowsDofd && status.includes("charged off") && !account.dofd) {
        add({ section: "6.2", tag: "M2-STRUCT-DEPENDENCY", fieldName: "date_of_first_delinquency", reportedValue: NOT_REPORTED, detail: "A charged-off account is expected to show a date of first delinquency; without it the reporting period cannot be checked. Under § 1681s-2(a)(5) the furnisher has a duty to report the delinquency date — this item is evaluated against that duty.", needsConfirmation: false, faceOfReport: true });
      }
      if (account.pastDue !== null && account.pastDue !== undefined && account.balance !== null && account.balance !== undefined) {
        if (account.pastDue > account.balance) {
          add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "past_due", reportedValue: `$${account.pastDue} past due on a $${account.balance} balance`, detail: "The past-due amount is greater than the balance. Past due cannot exceed the balance owed.", needsConfirmation: false, faceOfReport: true });
        }
        if (account.pastDue > 0 && paymentStatus.includes("current")) {
          add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "past_due", reportedValue: `$${account.pastDue} past due, payment status current`, detail: "A past-due amount is shown while the payment status says current.", needsConfirmation: false, faceOfReport: true });
        }
      }
      if (account.balance === 0 && (paymentStatus.includes("late") || paymentStatus.includes("delinquent") || status.includes("late"))) {
        add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "balance", reportedValue: "$0", detail: "The balance is $0 while the account is shown delinquent. A $0 balance and a delinquent status cannot both be right.", needsConfirmation: false, faceOfReport: true });
      }
      if (account.balance !== null && account.balance !== undefined && account.balance < 0) {
        add({ section: "6.2", tag: "M2-STRUCT-FORMAT", fieldName: "balance", reportedValue: `$${account.balance}`, detail: "The balance is negative. A balance cannot be less than zero.", needsConfirmation: false, faceOfReport: true });
      }
      if (account.balance !== null && account.balance !== undefined && account.creditLimit !== null && account.creditLimit !== undefined && account.balance > account.creditLimit) {
        add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "balance", reportedValue: `$${account.balance} on a $${account.creditLimit} limit`, detail: "The balance is over the credit limit. This is a lead only — an over-limit balance can be accurate — and needs the underlying records to judge.", needsConfirmation: false, faceOfReport: true });
      }
      if (account.ownership && ["sold", "transferred", "paid"].includes(account.ownership) && account.balance !== null && account.balance !== undefined && account.balance > 0) {
        add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "balance", reportedValue: `$${account.balance} on an account reported ${account.ownership}`, detail: `A balance is shown on an account reported as ${account.ownership}. A ${account.ownership} account is not expected to carry a balance.`, needsConfirmation: false, faceOfReport: true });
      }
      if (account.dischargedDate && account.balance !== null && account.balance !== undefined && account.balance > 0) {
        add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "balance", reportedValue: `$${account.balance} after discharge on ${account.dischargedDate}`, detail: "A balance is shown after the bankruptcy discharge date. A discharged balance is not expected to remain.", needsConfirmation: false, faceOfReport: true });
      }
      if (account.dateClosed && account.dateOpened) {
        const opened = parseIsoDate(account.dateOpened);
        const closed = parseIsoDate(account.dateClosed);
        if (opened && closed && closed < opened) {
          add({ section: "6.2", tag: "M2-TEMPORAL", fieldName: "date_closed", reportedValue: account.dateClosed, detail: "The closed date is before the opened date. An account cannot close before it opens.", needsConfirmation: false, faceOfReport: true });
        }
      }
      if (account.dofd && account.dateOfLastPayment) {
        const dofd = parseIsoDate(account.dofd);
        const lastPay = parseIsoDate(account.dateOfLastPayment);
        if (dofd && lastPay && dofd > lastPay) {
          add({ section: "6.2", tag: "M2-TEMPORAL", fieldName: "date_of_first_delinquency", reportedValue: account.dofd, detail: "The date of first delinquency is later than the date of last payment. The delinquency that starts the reporting period cannot come after the last payment on this record.", needsConfirmation: false, faceOfReport: true });
        }
      }
      if (account.responsibility === "authorized_user" && (account.paymentStatus ?? "").toLowerCase().includes("late")) {
        add({ section: "6.2", tag: "M2-STRUCT-HIERARCHY", fieldName: "responsibility_ecoa", reportedValue: "Authorized user", detail: "The account is reported as authorized user, but late payments are shown against the consumer. An authorized user is not liable for the account.", needsConfirmation: true, faceOfReport: false });
      }
      if (account.scheduledPayment !== null && account.scheduledPayment !== undefined && account.scheduledPayment > 0 && (status.includes("closed") || status.includes("charged off") || isCollectionAccountStatus(account.status))) {
        add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "scheduled_payment", reportedValue: `$${account.scheduledPayment}`, detail: "A scheduled payment is shown on a closed, charged-off, or collection account. This is a lead only — it may be a display carry-over — and needs the underlying records.", needsConfirmation: false, faceOfReport: true });
      }
      if (account.remarks && account.status && /current/i.test(account.remarks) && /late/i.test(account.status)) {
        add({ section: "6.2", tag: "M2-STRUCT-HIERARCHY", fieldName: "remarks", reportedValue: account.remarks, detail: "The remarks contradict the reported status. Remarks, status, and history must agree.", needsConfirmation: false, faceOfReport: true });
      }
      if (account.disputeNotation === false && account.remarks && /dispute/i.test(account.remarks)) {
        add({ section: "6.2", tag: "M2-STRUCT-HIERARCHY", fieldName: "dispute_notation", reportedValue: "No dispute notation", detail: "The remarks mention a dispute, but the account carries no dispute notation. Once a furnisher is notified of a dispute, the account generally should carry the required notation (FCRA § 1681s-2(a)(3)).", needsConfirmation: false, faceOfReport: true });
      }
      // Grid checks: entries before date opened; lates after closure/discharge.
      // A blank month ("—", "-", "ND", empty) is NOT an entry: bureaus
      // print blanks for months before an account opened (2026-11-22:
      // a blank was read as a reported payment and produced false
      // "predates the account" findings). Months with the same defect
      // are one finding per account, never one per month.
      const grid: Record<string, string> = {};
      for (const [m, v] of Object.entries(account.paymentHistory ?? {})) {
        if (isRealGridMark(v)) grid[m] = v;
      }
      const months = Object.keys(grid).sort();
      const listMonths = (ms: string[]) => ms.map((m) => `${m}: ${grid[m]}`).join("; ");
      const beforeOpen = account.dateOpened ? months.filter((m) => m < account.dateOpened!.slice(0, 7)) : [];
      if (beforeOpen.length > 0) {
        add({ section: "6.2", tag: "M2-TEMPORAL", fieldName: "payment_history", reportedValue: listMonths(beforeOpen), detail: `The payment history reports ${beforeOpen.length === 1 ? "a payment entry" : `${beforeOpen.length} payment entries`} (${beforeOpen[0]}${beforeOpen.length > 1 ? ` through ${beforeOpen[beforeOpen.length - 1]}` : ""}) before the account opened on ${account.dateOpened}. No payment can be reported for a month before an account exists.`, needsConfirmation: false, faceOfReport: true });
      }
      const lateAfterClose = account.dateClosed ? months.filter((m) => LATE_MARKS.has(grid[m]) && m > account.dateClosed!.slice(0, 7)) : [];
      if (lateAfterClose.length > 0) {
        add({ section: "6.2", tag: "M2-TEMPORAL", fieldName: "payment_history", reportedValue: listMonths(lateAfterClose), detail: `Late payments are reported for ${lateAfterClose.join(", ")}, after the account closed on ${account.dateClosed}. A payment cannot be late on an account after it is closed.`, needsConfirmation: false, faceOfReport: true });
      }
      const lateAfterDischarge = account.dischargedDate ? months.filter((m) => LATE_MARKS.has(grid[m]) && m > account.dischargedDate!.slice(0, 7)) : [];
      if (lateAfterDischarge.length > 0) {
        add({ section: "6.2", tag: "M2-TEMPORAL", fieldName: "payment_history", reportedValue: listMonths(lateAfterDischarge), detail: `Late payments are reported for ${lateAfterDischarge.join(", ")}, after the discharge date ${account.dischargedDate}. A payment cannot be late after the debt was discharged.`, needsConfirmation: false, faceOfReport: true });
      }
      // ---- §6.2 additions (S2-09) -------------------------------------
      // "Open" with history that stopped years ago: the grid's latest
      // entry is more than 24 months before the as-of date while the
      // account still reports open.
      const gridMonths = months;
      if (status.includes("open") && gridMonths.length > 0) {
        const latest = gridMonths[gridMonths.length - 1];
        const latestDate = parseIsoDate(`${latest}-01`);
        const twoYearsAgo = new Date(input.asOf);
        twoYearsAgo.setUTCFullYear(twoYearsAgo.getUTCFullYear() - 2);
        if (latestDate && latestDate < twoYearsAgo) {
          add({ section: "6.2", tag: "M2-TEMPORAL", fieldName: "status", reportedValue: account.status ?? NOT_REPORTED, detail: `The account reports open, but its payment history stopped at ${latest} — more than two years before the report date. An open account with history that stopped years ago must be checked.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      // Payment rating inconsistent with account status.
      const rating = (account.paymentRating ?? "").toLowerCase();
      if (rating.includes("late") || rating.includes("delinquent") || rating.includes("charged off")) {
        if (status.includes("current") || paymentStatus.includes("current")) {
          add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "payment_rating", reportedValue: account.paymentRating ?? NOT_REPORTED, detail: `The payment rating is "${account.paymentRating}" while the account status says current. Rating and status cannot both be right.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      if ((rating.includes("current") || rating === "ok") && (status.includes("late") || paymentStatus.includes("late"))) {
        add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "payment_rating", reportedValue: account.paymentRating ?? NOT_REPORTED, detail: `The payment rating is "${account.paymentRating}" while the account status says late. Rating and status cannot both be right.`, needsConfirmation: false, faceOfReport: true });
      }
      // Special comment contradicts status.
      if (account.specialComment) {
        const comment = account.specialComment.toLowerCase();
        const commentSaysClosed = /closed|paid|charged off|settled/.test(comment);
        const commentSaysOpen = /open|current/.test(comment);
        if (commentSaysClosed && status.includes("open")) {
          add({ section: "6.2", tag: "M2-STRUCT-HIERARCHY", fieldName: "special_comment", reportedValue: account.specialComment, detail: `The special comment ("${account.specialComment}") contradicts the reported status ("${account.status}"). Comment and status must agree.`, needsConfirmation: false, faceOfReport: true });
        }
        if (commentSaysOpen && (status.includes("closed") || status.includes("charged off"))) {
          add({ section: "6.2", tag: "M2-STRUCT-HIERARCHY", fieldName: "special_comment", reportedValue: account.specialComment, detail: `The special comment ("${account.specialComment}") contradicts the reported status ("${account.status}"). Comment and status must agree.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      // Compliance condition code contradicts dispute status: a code
      // whose printed text names a dispute, on an account carrying
      // no dispute notation. Only the printed text is read — no
      // code value is assumed.
      if (account.complianceConditionCode && /dispute/i.test(account.complianceConditionCode) && account.disputeNotation === false) {
        add({ section: "6.2", tag: "M2-STRUCT-HIERARCHY", fieldName: "compliance_condition_code", reportedValue: account.complianceConditionCode, detail: `The compliance condition code ("${account.complianceConditionCode}") names a dispute, but the account carries no dispute notation. Code and notation must agree.`, needsConfirmation: false, faceOfReport: true });
      }
      // Derogatory status with balance > $0 and past due $0. Only
      // for a late/delinquent account that is still open: a
      // charged-off or collection account legitimately shows past
      // due $0 (the balance is the charge-off/collection balance,
      // not an amount currently past due), so those never fire
      // here. The lead is knowledge-dependent — the underlying
      // records decide whether the past-due amount is wrong.
      const isLateOpen = (status.includes("late") || status.includes("delinquent")) && !status.includes("charged off") && !isCollectionAccountStatus(account.status);
      if (isLateOpen && account.balance !== null && account.balance !== undefined && account.balance > 0 && account.pastDue === 0) {
        add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "past_due", reportedValue: "$0 past due", detail: "The account is late/delinquent with a balance over $0, but past due is $0. A late balance with no amount past due must be checked against the underlying records.", needsConfirmation: true, faceOfReport: true });
      }
      // Missing credit limit on an open revolving account.
      if (status.includes("open") && (account.accountType ?? "").toLowerCase().includes("revolving") && (account.creditLimit === null || account.creditLimit === undefined)) {
        add({ section: "6.2", tag: "M2-STRUCT-MISSING", fieldName: "credit_limit", reportedValue: NOT_REPORTED, detail: "This is an open revolving account with no credit limit reported. A credit limit is expected for an open revolving account.", needsConfirmation: false, faceOfReport: true });
      }
      // Future dates: any reported date after the as-of date.
      const futureDates = ([
        ["date_opened", account.dateOpened],
        ["date_closed", account.dateClosed],
        ["date_of_last_payment", account.dateOfLastPayment],
        ["date_of_last_activity", account.lastActivity],
        ["date_of_first_delinquency", account.dofd],
        ["charge_off_date", account.chargeOffDate],
        ["date_reported", account.dateReported],
        ["placement_date", account.placementDate],
        ["transfer_date", account.transferDate],
        ["discharged_date", account.dischargedDate],
      ] as [string, string | null | undefined][]).filter(([, v]) => {
        const d = v ? parseIsoDate(v) : null;
        return d !== null && d > input.asOf;
      });
      if (futureDates.length > 0) {
        add({ section: "6.2", tag: "M2-TEMPORAL", fieldName: futureDates[0][0], reportedValue: futureDates.map(([f, v]) => `${f}: ${v}`).join("; "), detail: `Future date(s) on the report: ${futureDates.map(([f, v]) => `${f} ${v}`).join("; ")} — after the report date ${input.asOf.toISOString().slice(0, 10)}. A reported date cannot be in the future.`, needsConfirmation: false, faceOfReport: true });
      }
      // Dates before the account existed (other than grid entries).
      if (account.dateOpened) {
        const opened = parseIsoDate(account.dateOpened);
        const beforeOpened = ([
          ["date_closed", account.dateClosed],
          ["date_reported", account.dateReported],
          ["date_of_first_delinquency", account.dofd],
          ["charge_off_date", account.chargeOffDate],
          ["date_of_last_payment", account.dateOfLastPayment],
          ["placement_date", account.placementDate],
        ] as [string, string | null | undefined][]).filter(([, v]) => {
          const d = v ? parseIsoDate(v) : null;
          return opened !== null && d !== null && d < opened;
        });
        if (beforeOpened.length > 0) {
          add({ section: "6.2", tag: "M2-TEMPORAL", fieldName: beforeOpened[0][0], reportedValue: beforeOpened.map(([f, v]) => `${f}: ${v}`).join("; "), detail: `Date(s) before the account opened (${account.dateOpened}): ${beforeOpened.map(([f, v]) => `${f} ${v}`).join("; ")}. No account date can predate the account.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      // Closed account showing new activity: a last payment after
      // the closed date.
      if (account.dateClosed && account.dateOfLastPayment) {
        const closed = parseIsoDate(account.dateClosed);
        const lastPay = parseIsoDate(account.dateOfLastPayment);
        if (closed && lastPay && lastPay > closed) {
          add({ section: "6.2", tag: "M2-TEMPORAL", fieldName: "date_of_last_payment", reportedValue: account.dateOfLastPayment, detail: `A payment is shown on ${account.dateOfLastPayment}, after the account closed (${account.dateClosed}). Activity cannot occur after closure.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      // Authorized user reported as liable (beyond late marks):
      // a past-due amount shown against an authorized user.
      if ((account.responsibility ?? "").toLowerCase() === "authorized user" && account.pastDue !== null && account.pastDue !== undefined && account.pastDue > 0) {
        add({ section: "6.2", tag: "M2-STRUCT-HIERARCHY", fieldName: "responsibility_ecoa", reportedValue: "Authorized user", detail: "The account is reported as authorized user, but a past-due amount is shown against the consumer. An authorized user is not liable for the account.", needsConfirmation: true, faceOfReport: false });
      }
      // Personal liability on a business account.
      if (((account.accountType ?? "") + " " + (account.portfolioType ?? "")).toLowerCase().match(/business|commercial/) && (account.responsibility ?? "").toLowerCase() === "individual") {
        add({ section: "6.2", tag: "M2-STRUCT-HIERARCHY", fieldName: "responsibility_ecoa", reportedValue: "Individual", detail: "This is a business/commercial account, but the consumer is reported as individually liable. Personal liability on a business account must be checked.", needsConfirmation: true, faceOfReport: false });
      }
      // Payment inconsistent with loan terms: the terms as printed
      // state a monthly amount that differs from scheduled payment.
      if (account.terms && account.scheduledPayment !== null && account.scheduledPayment !== undefined) {
        const termsAmount = /\$\s?([\d,]+(?:\.\d{2})?)/.exec(account.terms)?.[1]?.replace(/,/g, "");
        if (termsAmount !== undefined) {
          const termsPayment = Number(termsAmount);
          if (!Number.isNaN(termsPayment) && termsPayment !== account.scheduledPayment) {
            add({ section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "scheduled_payment", reportedValue: `$${account.scheduledPayment}`, detail: `The scheduled payment is $${account.scheduledPayment}, but the terms as printed state $${termsPayment} per month ("${account.terms}"). Payment and terms must agree.`, needsConfirmation: false, faceOfReport: true });
          }
        }
      }
      // Remarks contradicting DOFD or balance.
      if (account.remarks) {
        const remarks = account.remarks.toLowerCase();
        if (/paid in full|settled|zero balance|\$0 balance/.test(remarks) && account.balance !== null && account.balance !== undefined && account.balance > 0) {
          add({ section: "6.2", tag: "M2-STRUCT-HIERARCHY", fieldName: "remarks", reportedValue: account.remarks, detail: `The remarks say the account is paid or settled ("${account.remarks}"), but a balance of $${account.balance} is still shown. Remarks and balance must agree.`, needsConfirmation: false, faceOfReport: true });
        }
        if (/never late|never been late|no late/.test(remarks) && late) {
          add({ section: "6.2", tag: "M2-STRUCT-HIERARCHY", fieldName: "remarks", reportedValue: account.remarks, detail: `The remarks say the account was never late, but the payment history shows late marks. Remarks and history must agree.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      // Charge-off: later payment after the charge-off date.
      if (account.chargeOffDate && account.dateOfLastPayment) {
        const co = parseIsoDate(account.chargeOffDate);
        const lastPay = parseIsoDate(account.dateOfLastPayment);
        if (co && lastPay && lastPay > co) {
          add({ section: "6.2", tag: "M2-TEMPORAL", fieldName: "date_of_last_payment", reportedValue: account.dateOfLastPayment, detail: `A payment is shown on ${account.dateOfLastPayment}, after the charge-off date (${account.chargeOffDate}). A later payment on a charged-off account must be checked against the underlying records.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      // Placement date vs. DOFD: placement cannot precede the
      // delinquency that caused the placement.
      if (account.placementDate && account.dofd) {
        const placement = parseIsoDate(account.placementDate);
        const dofd = parseIsoDate(account.dofd);
        if (placement && dofd && placement < dofd) {
          add({ section: "6.2", tag: "M2-TEMPORAL", fieldName: "placement_date", reportedValue: account.placementDate, detail: `The collection placement date (${account.placementDate}) is before the date of first delinquency (${account.dofd}). Placement cannot precede the delinquency.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      // Grid out of sequence: the grid's months as supplied are not
      // in chronological order.
      const gridKeysInOrder = Object.keys(account.paymentHistory ?? {});
      const gridKeysSorted = [...gridKeysInOrder].sort();
      if (gridKeysInOrder.length > 1 && gridKeysInOrder.join(",") !== gridKeysSorted.join(",")) {
        add({ section: "6.2", tag: "M2-STRUCT-FORMAT", fieldName: "payment_history", reportedValue: gridKeysInOrder.join(", "), detail: "The payment grid months are out of sequence as supplied. A payment grid must run in chronological order.", needsConfirmation: false, faceOfReport: true });
      }
      // Grid inconsistent with reported dates: entries after the
      // date reported.
      if (account.dateReported) {
        const reportedMonth = account.dateReported.slice(0, 7);
        const afterReported = gridMonths.filter((m) => m > reportedMonth);
        if (afterReported.length > 0) {
          add({ section: "6.2", tag: "M2-TEMPORAL", fieldName: `payment_history_${afterReported[0]}`, reportedValue: grid[afterReported[0]], detail: `The payment grid has entries for ${afterReported.join(", ")}, after the date reported (${account.dateReported}). Grid entries cannot postdate the report.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      // Collections: original-creditor identification and
      // ownership/debt-buyer status.
      if (isCollectionAccountStatus(account.status)) {
        if (!account.originalCreditor) {
          add({ section: "6.2", tag: "M2-STRUCT-MISSING", fieldName: "original_creditor", reportedValue: NOT_REPORTED, detail: "This collection account names no original creditor. A collection must identify the original creditor so the debt can be traced.", needsConfirmation: false, faceOfReport: true });
        }
        if (!account.ownership) {
          add({ section: "6.2", tag: "M2-STRUCT-MISSING", fieldName: "ownership", reportedValue: NOT_REPORTED, detail: "This collection account states no ownership / debt-buyer status. Whether the collector owns the debt or is collecting for the original creditor must be stated.", needsConfirmation: false, faceOfReport: true });
        }
      }
      // ---- §6.3 additions (S2-10) -------------------------------------
      // DOFD vs. charge-off date, collector open date, last activity.
      if (account.dofd && account.chargeOffDate) {
        const dofd = parseIsoDate(account.dofd);
        const co = parseIsoDate(account.chargeOffDate);
        if (dofd && co && dofd > co) {
          add({ section: "6.3", tag: "M2-TEMPORAL", fieldName: "date_of_first_delinquency", reportedValue: account.dofd, detail: `The date of first delinquency (${account.dofd}) is later than the charge-off date (${account.chargeOffDate}). The delinquency that led to the charge-off cannot come after it.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      if (account.dofd && isCollectionAccountStatus(account.status) && account.dateOpened) {
        const dofd = parseIsoDate(account.dofd);
        const opened = parseIsoDate(account.dateOpened);
        if (dofd && opened && dofd > opened) {
          add({ section: "6.3", tag: "M2-TEMPORAL", fieldName: "date_of_first_delinquency", reportedValue: account.dofd, detail: `The date of first delinquency (${account.dofd}) is later than the date the collector opened the account (${account.dateOpened}). The DOFD, the collector's open date, and the placement date are distinct dates — a DOFD after the collector opened the account must be established from the original creditor's records.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      if (account.dofd && account.lastActivity) {
        const dofd = parseIsoDate(account.dofd);
        const lastAct = parseIsoDate(account.lastActivity);
        if (dofd && lastAct && dofd > lastAct) {
          add({ section: "6.3", tag: "M2-TEMPORAL", fieldName: "date_of_first_delinquency", reportedValue: account.dofd, detail: `The date of first delinquency (${account.dofd}) is later than the date of last activity (${account.lastActivity}). The DOFD must be kept distinct from the date of last activity, and a DOFD after the last activity must be established from the underlying records.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      // DOFD vs. payment history: the DOFD month must agree with
      // the first late mark, within one month.
      if (account.dofd && gridMonths.length > 0) {
        const lateMonths = gridMonths.filter((m) => LATE_MARKS.has(grid[m]));
        if (lateMonths.length > 0) {
          const firstLate = lateMonths[0];
          const dofdMonth = account.dofd.slice(0, 7);
          const monthIndex = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7));
          const gap = monthIndex(firstLate) - monthIndex(dofdMonth);
          if (gap > 1) {
            add({ section: "6.3", tag: "M2-TEMPORAL", fieldName: "date_of_first_delinquency", reportedValue: account.dofd, detail: `The date of first delinquency is ${account.dofd}, but the payment history's first late mark is ${firstLate} — the DOFD is more than a month before the first late the history shows. The DOFD must be checked against the payment history and the original creditor's records.`, needsConfirmation: false, faceOfReport: true });
          }
          if (gap < 0) {
            add({ section: "6.3", tag: "M2-TEMPORAL", fieldName: "date_of_first_delinquency", reportedValue: account.dofd, detail: `The date of first delinquency is ${account.dofd}, but the payment history already shows a late mark in ${firstLate} — before the DOFD. The DOFD must be checked against the payment history and the original creditor's records.`, needsConfirmation: false, faceOfReport: true });
          }
        }
      }
      // ---- §6.3 Re-aging and obsolescence ------------------------------
      const kind = status.includes("charged off") ? "charge-off" : isCollectionAccountStatus(account.status) ? "collection" : "adverse";
      if (account.dofd) {
        if (isPastReportingPeriod(kind, account.dofd, null, input.asOf)) {
          const end = reportingPeriodEnd(kind, account.dofd, null);
          add({ section: "6.3", tag: "M2-TEMPORAL", fieldName: "date_of_first_delinquency", reportedValue: account.dofd, detail: `This item is past its § 1681c reporting period by its own dates (period ended ${end ? end.toISOString().slice(0, 10) : "unknown"}). It should not still be reported.`, needsConfirmation: false, faceOfReport: true });
        }
      }
      // ---- §6.4 handled in comparison.ts for cross-bureau pairs; here:
      // collection reported while the original account still reports open
      // with a balance (same bureau).
      if (isCollectionAccountStatus(account.status)) {
        const original = (doc.content.accounts ?? []).find(
          // A null last four matches nothing by number: two accounts
          // with no printed number are not the same account just
          // because both lack one (chain fix round 2).
          (a) => a.originalCreditor === account.creditor || (a.creditor !== account.creditor && account.accountLastFour !== null && a.accountLastFour === account.accountLastFour),
        );
        if (original && (original.status ?? "").toLowerCase().includes("open") && (original.balance ?? 0) > 0) {
          add({ section: "6.4", tag: "M2-STRUCT-LOGIC", fieldName: "status", reportedValue: account.status ?? NOT_REPORTED, detail: "A collection is reported while the original account still reports open with a balance. One debt must not appear as two independent open obligations.", needsConfirmation: false, faceOfReport: true });
        }
      }
    }

    // ---- §6.4 Duplicate tradelines (same bureau) -----------------------
    // The decision among the six §6.4 categories is made here
    // (S2-11), not just flagged: see decideDuplicateCategory.
    const seen = new Map<string, AccountInput>();
    for (const account of c.accounts ?? []) {
      // Identity key: with no printed number, creditor alone
      // cannot tell two accounts apart — the printed distinguishing
      // fields join the key, so genuinely different accounts never
      // false-positive as duplicates (chain fix round 2).
      const key = accountIdentityKey(account);
      const prior = seen.get(key);
      if (prior && prior !== account) {
        // Original-case key, as extraction mints it.
        const id = permanentId(bureau, "AC", accountIdKey(account));
        const category = decideDuplicateCategory(prior, account);
        leads.push(lead({
          section: "6.4", tag: "M2-STRUCT-CROSSBUREAU", itemPermanentId: id, accountPermanentId: id, bureau,
          fieldName: "account", reportedValue: `${account.creditor}, ${accountEndingLabel(account.accountLastFour, account.accountNumberPrefix)}`,
          detail: `The same debt appears as two tradelines on this bureau. §6.4 decision: ${category} — decided from ownership, status, open date, and balance (sold/transferred ownership with a collection points to an assignment or sold debt; identical status, balance, and open date points to a true duplicate; open dates more than a year apart with different balances point to separate obligations). ${category === "true duplicate" || category === "same debt" ? "The reporting creates a false impression of multiple independent debts and an inflated total balance." : "Confirm the decision against the underlying records before disputing."}`,
          needsConfirmation: false, faceOfReport: true,
          exhibitCitation: exhibitCitation(bureau, 1, false, "6.4", "account", `${account.creditor}, ${accountEndingLabel(account.accountLastFour, account.accountNumberPrefix)}`),
          duplicateCategory: category,
          furnisherOriginated: !isCollectionAccountStatus(account.status),
        }));
      } else {
        seen.set(key, account);
      }
    }

    // ---- §6.5 Inquiries -------------------------------------------------
    const seenInquiries = new Map<string, InquiryInput>();
    for (const inquiry of c.inquiries ?? []) {
      const id = permanentId(bureau, "INQ", `${inquiry.company}|${inquiry.date}`);
      // Duplicate inquiries (§6.5, S2-12): the same company on the
      // same date twice on the same bureau.
      const inquiryKey = `${inquiry.company.toLowerCase()}|${inquiry.date}`;
      if (seenInquiries.has(inquiryKey)) {
        leads.push(lead({
          section: "6.5", tag: "M2-STRUCT-CROSSBUREAU", itemPermanentId: id, accountPermanentId: null, bureau,
          fieldName: "inquiry", reportedValue: `${inquiry.company} on ${formatInquiryDate(inquiry.date)} (${inquiry.type})`,
          detail: `This inquiry appears twice on ${bureau} for the same company on the same date. A duplicate inquiry must be checked — one application produces one inquiry.`,
          needsConfirmation: false, faceOfReport: true,
          exhibitCitation: exhibitCitation(bureau, 1, false, "6.5", "inquiry", `${inquiry.company} on ${formatInquiryDate(inquiry.date)}`),
        }));
      } else {
        seenInquiries.set(inquiryKey, inquiry);
      }
      if (inquiry.consumerBasis === "not_authorized" || inquiry.consumerBasis === "not_recognized") {
        leads.push(lead({
          section: "6.5", tag: "M2-STRUCT-LOGIC", itemPermanentId: id, accountPermanentId: null, bureau,
          fieldName: "inquiry", reportedValue: `${inquiry.company} on ${formatInquiryDate(inquiry.date)} (${inquiry.type})`,
          detail: "The consumer says this inquiry was not authorized or is not recognized. Frame as a request to investigate permissible purpose under § 1681b; non-recognition alone does not prove there was no permissible purpose.",
          needsConfirmation: true, faceOfReport: false,
        }));
      }
      // A promotional/prescreen inquiry displayed as a hard inquiry is a
      // §6.5 lead, but the structured input carries a single type per
      // inquiry, so that case cannot arise here — it is covered by the
      // comparison layer when two bureaus type the same inquiry
      // differently (see the cross-bureau inquiry comparison at the
      // end of runChecks, S2-12).
      // Freeze / fraud-alert effective date (§6.5, S2-12): the
      // effective date is pulled from `freeze_confirmations`
      // (input.freezeConfirmations), never from the caller-supplied
      // boolean alone. An unconfirmed freeze is never used as
      // evidence — a confirmation for this bureau with an effective
      // date on or before the inquiry date is the evidence.
      const confirmationForBureau = (input.freezeConfirmations ?? []).find(
        (fc) => fc.bureau === bureau && parseIsoDate(fc.effectiveDate) !== null,
      );
      // Month-only dates (YYYY-MM) have no day to compare: they
      // skip this check instead of being judged as the 1st of the
      // month (chain fix round 2 — see isFullIsoDate).
      const inquiryDate = isFullIsoDate(inquiry.date) ? parseIsoDate(inquiry.date) : null;
      const confirmedFreezeInPlace =
        confirmationForBureau !== undefined && inquiryDate !== null && parseIsoDate(confirmationForBureau.effectiveDate)! <= inquiryDate;
      if (confirmedFreezeInPlace) {
        leads.push(lead({
          section: "6.5", tag: "M2-TEMPORAL", itemPermanentId: id, accountPermanentId: null, bureau,
          fieldName: "inquiry", reportedValue: `${inquiry.company} on ${formatInquiryDate(inquiry.date)}`,
          detail: `This inquiry is dated ${formatInquiryDate(inquiry.date)}, after a ${confirmationForBureau!.kind === "freeze" ? "security freeze" : "fraud alert"} confirmed effective ${confirmationForBureau!.effectiveDate} (freeze_confirmations). The inquiry must be investigated for permissible purpose under § 1681b.`,
          needsConfirmation: true, faceOfReport: false,
          exhibitCitation: exhibitCitation(bureau, 1, false, "6.5", "inquiry", `${inquiry.company} on ${formatInquiryDate(inquiry.date)}`),
        }));
      } else if (inquiry.freezeOrAlertInPlace) {
        leads.push(lead({
          section: "6.5", tag: "M2-TEMPORAL", itemPermanentId: id, accountPermanentId: null, bureau,
          fieldName: "inquiry", reportedValue: `${inquiry.company} on ${formatInquiryDate(inquiry.date)}`,
          detail: "This inquiry is dated after a fraud alert or security freeze was in place. The effective date must be checked against the freeze confirmation — no freeze confirmation for this bureau is on file, so this lead rests on the caller-supplied flag alone and is not treated as confirmed freeze evidence.",
          needsConfirmation: true, faceOfReport: false,
          exhibitCitation: exhibitCitation(bureau, 1, false, "6.5", "inquiry", `${inquiry.company} on ${formatInquiryDate(inquiry.date)}`),
        }));
      }
      // Hard inquiry older than two years: a display issue, NOT a § 1681c
      // violation (reconciliation #6). Recorded as a note, not a lead —
      // no finding is created for it.
    }

    // ---- §6.6 Public records -------------------------------------------
    for (const record of c.publicRecords ?? []) {
      const id = permanentId(bureau, "PR", `${record.kind}:${record.filedDate ?? "unknown"}`);
      const add = (partial: Omit<AuditLead, "exhibit" | "itemPermanentId" | "accountPermanentId" | "bureau">) => {
        leads.push(lead({ ...partial, itemPermanentId: id, accountPermanentId: null, bureau, exhibit: nextExhibit(bureau, id, "6.6", 1), exhibitCitation: exhibitCitation(bureau, 1, false, "6.6", partial.fieldName, partial.reportedValue) }));
      };
      if (record.kind === "bankruptcy" && record.dischargeDate && record.status && record.status.toLowerCase().includes("open")) {
        add({ section: "6.6", tag: "M2-STRUCT-LOGIC", fieldName: "public_record_status", reportedValue: record.status, detail: "A discharged bankruptcy is reported as open. A discharged account must not report open.", needsConfirmation: false, faceOfReport: true });
      }
      if (record.kind === "bankruptcy" && record.filedDate && isPastReportingPeriod("bankruptcy", null, record.filedDate, input.asOf)) {
        add({ section: "6.6", tag: "M2-TEMPORAL", fieldName: "filed_date", reportedValue: record.filedDate, detail: "This bankruptcy is past its 10-year § 1681c reporting period by its own dates.", needsConfirmation: false, faceOfReport: true });
      }
      // Judgments and liens: 7-year § 1681c reporting period from the
      // filed date. Past the period by the record's own dates, the item
      // is an obsolescence lead — the same treatment as the bankruptcy
      // check above and the §6.3 DOFD check. Within the period, no lead.
      if ((record.kind === "judgment" || record.kind === "lien") && record.filedDate && isPastReportingPeriod(record.kind, null, record.filedDate, input.asOf)) {
        const end = reportingPeriodEnd(record.kind, null, record.filedDate);
        add({ section: "6.6", tag: "M2-TEMPORAL", fieldName: "filed_date", reportedValue: record.filedDate, detail: `This ${record.kind} is past its 7-year § 1681c reporting period by its own dates (period ended ${end ? end.toISOString().slice(0, 10) : "unknown"}). It should not still be reported.`, needsConfirmation: false, faceOfReport: true });
      }
      if (record.kind === "judgment" && record.vacated) {
        add({ section: "6.6", tag: "M2-STRUCT-LOGIC", fieldName: "public_record_status", reportedValue: record.status ?? NOT_REPORTED, detail: "A vacated judgment is still reporting. A vacated judgment should not remain on the file.", needsConfirmation: false, faceOfReport: true });
      }
      if (record.kind === "lien" && record.paid && record.status && record.status.toLowerCase().includes("unpaid")) {
        add({ section: "6.6", tag: "M2-STRUCT-LOGIC", fieldName: "public_record_status", reportedValue: record.status, detail: "A paid lien is reported as unpaid.", needsConfirmation: false, faceOfReport: true });
      }
      if (record.notMine) {
        add({ section: "6.6", tag: "M2-STRUCT-LOGIC", fieldName: "public_record", reportedValue: record.kind, detail: "The consumer says this public record is not theirs.", needsConfirmation: true, faceOfReport: false });
      }
      // Wrong bankruptcy chapter (§6.6, S2-13): the reported chapter
      // against the consumer's actual chapter, when known. The
      // chapter is never guessed from the report.
      if (record.kind === "bankruptcy" && record.chapter && input.expectedBankruptcyChapter && record.chapter.trim() !== input.expectedBankruptcyChapter.trim()) {
        add({ section: "6.6", tag: "M2-STRUCT-LOGIC", fieldName: "bankruptcy_chapter", reportedValue: record.chapter, detail: `The bankruptcy is reported as Chapter ${record.chapter}, but the consumer's bankruptcy is Chapter ${input.expectedBankruptcyChapter}. The reported chapter is wrong.`, needsConfirmation: false, faceOfReport: true });
      }
      // Balances after discharge on the public record itself
      // (§6.6, S2-13): a balance still shown after the discharge date.
      if (record.dischargeDate && record.balance !== null && record.balance !== undefined && record.balance > 0) {
        add({ section: "6.6", tag: "M2-STRUCT-LOGIC", fieldName: "public_record_balance", reportedValue: `$${record.balance}`, detail: `A balance of $${record.balance} is shown on this ${record.kind} after its discharge date (${record.dischargeDate}). A discharged balance is not expected to remain.`, needsConfirmation: false, faceOfReport: true });
      }
    }

    // Bankruptcy reported more than once (§6.6, S2-13): the same
    // bankruptcy (kind + filed date) twice on the same bureau.
    const seenRecords = new Map<string, PublicRecordInput>();
    for (const record of c.publicRecords ?? []) {
      const recordKey = `${record.kind}:${record.filedDate ?? "unknown"}`;
      if (record.kind === "bankruptcy" && seenRecords.has(recordKey)) {
        const id = permanentId(bureau, "PR", recordKey);
        leads.push(lead({
          section: "6.6", tag: "M2-STRUCT-CROSSBUREAU", itemPermanentId: id, accountPermanentId: null, bureau,
          fieldName: "public_record", reportedValue: `Bankruptcy filed ${record.filedDate ?? "date not reported"}`,
          detail: "This bankruptcy is reported more than once on the same bureau. One bankruptcy must appear as one public record — a repeat reporting inflates the file.",
          needsConfirmation: false, faceOfReport: true,
          exhibitCitation: exhibitCitation(bureau, 1, false, "6.6", "public_record", `Bankruptcy filed ${record.filedDate ?? "date not reported"}`),
        }));
      } else {
        seenRecords.set(recordKey, record);
      }
    }
  }

  // ---- §6.3 Re-aging across bureaus: DOFD moved later ------------------
  const dofdByAccount = new Map<string, { bureau: Bureau; dofd: string; idKey: string }[]>();
  for (const doc of input.documents) {
    for (const account of doc.content.accounts ?? []) {
      if (!account.dofd) continue;
      const key = accountMatchKey(account);
      const list = dofdByAccount.get(key) ?? [];
      list.push({ bureau: doc.bureau, dofd: account.dofd, idKey: accountIdKey(account) });
      dofdByAccount.set(key, list);
    }
  }
  for (const [key, entries] of dofdByAccount) {
    if (entries.length < 2) continue;
    const sorted = [...entries].sort((a, b) => a.dofd.localeCompare(b.dofd));
    const earliest = sorted[0];
    const latest = sorted[sorted.length - 1];
    if (dofdMovedLater(earliest.dofd, latest.dofd)) {
      const accountId = permanentId(latest.bureau, "AC", latest.idKey);
      void key;
      leads.push(lead({
        section: "6.3", tag: "M2-TEMPORAL", itemPermanentId: accountId, accountPermanentId: accountId, bureau: latest.bureau,
        fieldName: "date_of_first_delinquency",
        reportedValue: `${earliest.bureau}: ${earliest.dofd}; ${latest.bureau}: ${latest.dofd}`,
        detail: "The date of first delinquency moved later between bureaus. A later DOFD extends how long the account appears reportable — this is re-aging, and the correct date must be established from the underlying records.",
        needsConfirmation: false, faceOfReport: true,
      }));
    }
  }

  // ---- §6.1 cross-bureau: SSN mismatch / partial mismatch ---------
  // (S2-08). Only the last four is stored, never compared before
  // this tier — a last four that differs across bureaus is a
  // mismatch; a last four present on one bureau and absent on
  // another is a partial mismatch.
  const ssnByBureau = new Map<Bureau, string>();
  for (const doc of input.documents) {
    const ssn = doc.content.personalInfo?.ssnLastFour;
    if (ssn) ssnByBureau.set(doc.bureau, ssn);
  }
  const ssnValues = [...new Set(ssnByBureau.values())];
  if (ssnValues.length > 1) {
    const firstBureau = [...ssnByBureau.keys()][0];
    leads.push(lead({
      section: "6.1", tag: "M2-STRUCT-CROSSBUREAU", itemPermanentId: permanentId(firstBureau, "PI", "ssn-mismatch"), accountPermanentId: null, bureau: firstBureau,
      fieldName: "ssn_last_four", reportedValue: [...ssnByBureau.entries()].map(([b, s]) => `${b}: •••-••-${s}`).join("; "),
      detail: "The SSN last four differs across bureaus. The same consumer's file cannot carry two different SSN fragments — this is an SSN mismatch that can drive file mismatching.",
      needsConfirmation: true, faceOfReport: true,
      exhibitCitation: exhibitCitation(firstBureau, 1, false, "6.1", "ssn_last_four", [...ssnByBureau.entries()].map(([b, s]) => `${b}: •••-••-${s}`).join("; ")),
    }));
  } else if (ssnByBureau.size > 0 && ssnByBureau.size < input.documents.length) {
    const firstBureau = [...ssnByBureau.keys()][0];
    leads.push(lead({
      section: "6.1", tag: "M2-STRUCT-MISSING", itemPermanentId: permanentId(firstBureau, "PI", "ssn-partial"), accountPermanentId: null, bureau: firstBureau,
      fieldName: "ssn_last_four", reportedValue: [...ssnByBureau.entries()].map(([b, s]) => `${b}: •••-••-${s}`).join("; "),
      detail: "The SSN last four is present on some bureaus and missing on others. A partial SSN mismatch across bureaus can drive file mismatching and must be checked.",
      needsConfirmation: true, faceOfReport: true,
      exhibitCitation: exhibitCitation(firstBureau, 1, false, "6.1", "ssn_last_four", "present on some bureaus, missing on others"),
    }));
  }

  // ---- §6.1: identity-theft items not blocked after a qualifying
  // § 1681c-2 request (S2-08). The request data is consulted here:
  // a complete request (all four elements in hand) whose item is
  // still not blocked is the lead.
  for (const request of input.identityTheftBlockRequests ?? []) {
    if (request.complete && !request.blocked) {
      leads.push(lead({
        section: "6.1", tag: "M2-STRUCT-LOGIC", itemPermanentId: request.itemPermanentId, accountPermanentId: null, bureau: input.documents[0]?.bureau ?? "Experian",
        fieldName: "identity_theft_indicator", reportedValue: "Identity-theft item not blocked",
        detail: "A qualifying § 1681c-2 request is complete (proof of identity, identity theft report, identification of the information, and the consumer's statement), but the identity-theft item is still not blocked on the file. A complete § 1681c-2 submission requires the block within 4 business days of receipt.",
        needsConfirmation: false, faceOfReport: true,
        exhibitCitation: exhibitCitation(input.documents[0]?.bureau ?? "Experian", 1, false, "6.1", "identity_theft_indicator", "Identity-theft item not blocked"),
      }));
    }
  }

  // ---- §6.2 / §6.3 / §6.4 / §6.5 cross-bureau -----------------------
  const accountsByKey = new Map<string, { creditor: string; accountLastFour: string | null; perBureau: Partial<Record<Bureau, AccountInput>> }>();
  for (const doc of input.documents) {
    for (const account of doc.content.accounts ?? []) {
      const key = accountMatchKey(account);
      const group = accountsByKey.get(key) ?? { creditor: account.creditor, accountLastFour: account.accountLastFour, perBureau: {} };
      group.perBureau[doc.bureau] = account;
      accountsByKey.set(key, group);
    }
  }
  for (const [key, group] of accountsByKey) {
    const bureaus = Object.keys(group.perBureau) as Bureau[];
    if (bureaus.length < 2) continue;
    const firstBureau = bureaus[0];
    // The id must match the extracted account id, which is keyed on
    // the creditor as printed (extraction does NOT lowercase it) —
    // a lowercased key mints an id no account carries, and
    // deliverables then show "—" for the lead (C-m1: never
    // "Unknown creditor").
    const accountId = permanentId(firstBureau, "AC", accountIdKey(group.perBureau[firstBureau]!));
    const crossLead = (partial: Omit<AuditLead, "exhibit" | "itemPermanentId" | "accountPermanentId" | "bureau">) =>
      leads.push(lead({ ...partial, itemPermanentId: accountId, accountPermanentId: accountId, bureau: firstBureau, exhibitCitation: exhibitCitation(firstBureau, 1, false, partial.section, partial.fieldName, partial.reportedValue) }));
    // Joint vs. individual mismatches (§6.2).
    const responsibilities = [...new Set(bureaus.map((b) => (group.perBureau[b]!.responsibility ?? "").toLowerCase()).filter(Boolean))];
    if (responsibilities.length > 1) {
      crossLead({ section: "6.2", tag: "M2-STRUCT-CROSSBUREAU", fieldName: "responsibility_ecoa", reportedValue: bureaus.map((b) => `${b}: ${group.perBureau[b]!.responsibility ?? "Not reported"}`).join("; "), detail: `Responsibility (ECOA) differs across bureaus: ${bureaus.map((b) => `${b} reports "${group.perBureau[b]!.responsibility ?? "Not reported"}"`).join("; ")}. Joint vs. individual liability cannot both be right.`, needsConfirmation: true, faceOfReport: true });
    }
    // Account-type mismatches: installment vs. revolving (§6.2).
    const types = bureaus.map((b) => (group.perBureau[b]!.accountType ?? "").toLowerCase());
    const hasInstallment = types.some((t) => t.includes("installment"));
    const hasRevolving = types.some((t) => t.includes("revolving"));
    if (hasInstallment && hasRevolving) {
      crossLead({ section: "6.2", tag: "M2-STRUCT-CROSSBUREAU", fieldName: "account_type", reportedValue: bureaus.map((b) => `${b}: ${group.perBureau[b]!.accountType ?? "Not reported"}`).join("; "), detail: "The account type differs across bureaus — installment on one, revolving on another. An account cannot be both an installment loan and a revolving account.", needsConfirmation: true, faceOfReport: true });
    }
    // Collection reported while the original still reports open
    // with a balance — cross-bureau (§6.2, S2-09; the same-bureau
    // form is checked in the per-account loop).
    for (const b of bureaus) {
      const account = group.perBureau[b]!;
      if (!isCollectionAccountStatus(account.status)) continue;
      for (const other of bureaus) {
        if (other === b) continue;
        const original = group.perBureau[other]!;
        // The original is the non-collection row of the same debt
        // only when it is not itself a collection row.
        if (isCollectionAccountStatus(original.status)) continue;
        if ((original.status ?? "").toLowerCase().includes("open") && (original.balance ?? 0) > 0) {
          crossLead({ section: "6.4", tag: "M2-STRUCT-LOGIC", fieldName: "status", reportedValue: `${b}: ${account.status ?? "Not reported"}; ${other}: ${original.status ?? "Not reported"}`, detail: `A collection is reported on ${b} while the original account still reports open with a balance on ${other}. One debt must not appear as two independent open obligations.`, needsConfirmation: false, faceOfReport: true });
        }
      }
    }
    // DOFD vs. original-creditor records (§6.3, S2-10): the
    // collection row's DOFD against the original row's DOFD.
    const dofds = bureaus.map((b) => group.perBureau[b]!.dofd).filter(Boolean) as string[];
    if (new Set(dofds).size > 1) {
      crossLead({ section: "6.3", tag: "M2-TEMPORAL", fieldName: "date_of_first_delinquency", reportedValue: bureaus.map((b) => `${b}: ${group.perBureau[b]!.dofd ?? "Not reported"}`).join("; "), detail: "The date of first delinquency differs between the original creditor's row and the collector's row. The DOFD must be established from the original creditor's records — the collector's DOFD cannot extend the reporting period.", needsConfirmation: false, faceOfReport: true });
    }
    // §6.4 cross-bureau duplicate impression (S2-11): the same
    // debt on two bureaus with different balances inflates the
    // total balance a reader sees.
    const balances = bureaus.map((b) => group.perBureau[b]!.balance).filter((v) => v !== null && v !== undefined) as number[];
    if (new Set(balances).size > 1 && balances.every((v) => v > 0)) {
      crossLead({ section: "6.4", tag: "M2-STRUCT-CROSSBUREAU", fieldName: "balance", reportedValue: bureaus.map((b) => `${b}: $${group.perBureau[b]!.balance ?? "Not reported"}`).join("; "), detail: `The same debt is reported on ${bureaus.length} bureaus with different balances. Read together, the file presents a larger total balance than the one debt supports — the reporting creates a false impression of multiple independent debts. This is an investigative lead, not a confirmed violation: the underlying records must establish which balance is correct.`, needsConfirmation: true, faceOfReport: true });
    }
  }

  // ---- §6.5 cross-bureau: promotional/prescreen displayed as hard
  // (S2-12), via the comparison layer (lib/audit/comparison.ts
  // compareInquiries). The structured input carries one type per
  // inquiry, so this can only be seen by comparing the same inquiry
  // across bureaus.
  for (const group of compareInquiries(input.documents)) {
    if (!group.promotionalAsHard) continue;
    const bureaus = Object.keys(group.perBureau) as Bureau[];
    const firstBureau = bureaus[0];
    leads.push(lead({
      section: "6.5", tag: "M2-STRUCT-CROSSBUREAU", itemPermanentId: permanentId(firstBureau, "INQ", `${group.company}|${group.date}`), accountPermanentId: null, bureau: firstBureau,
      fieldName: "inquiry", reportedValue: bureaus.map((b) => `${b}: ${group.perBureau[b]}`).join("; "),
      detail: `A promotional/prescreen inquiry from ${group.company} on ${group.date} is displayed as a hard inquiry on one bureau and as promotional on another. A promotional inquiry displayed as hard must be investigated for permissible purpose under § 1681b.`,
      needsConfirmation: false, faceOfReport: true,
      exhibitCitation: exhibitCitation(firstBureau, 1, false, "6.5", "inquiry", `${group.company} on ${group.date}`),
    }));
  }

  return leads;
}

/**
 * §6.1 legal-name comparison (2026-11-22). Case, punctuation and
 * spacing never make a name "incorrect". First and last name must
 * match. A middle name agrees when it is the same name, the same
 * initial ("P" / "AVERY"), or when the consumer entered none (no
 * middle name on file means it cannot be called wrong).
 */
export function legalNamesAgree(consumer: string, reported: string): boolean {
  const parts = (v: string) =>
    v.toUpperCase().replace(/[^A-Z\s'-]/g, " ").replace(/[-']/g, "").split(/\s+/).filter(Boolean)
      .filter((w) => !["JR", "SR", "II", "III", "IV"].includes(w));
  const a = parts(consumer);
  const b = parts(reported);
  if (a.length === 0 || b.length === 0) return true;
  if (a[0] !== b[0] || a[a.length - 1] !== b[b.length - 1]) return false;
  const am = a.slice(1, -1).join(" ");
  const bm = b.slice(1, -1).join(" ");
  if (!am || !bm || am === bm) return true;
  return am.length === 1 || bm.length === 1 ? am[0] === bm[0] : false;
}
