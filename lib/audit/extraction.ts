/**
 * Extraction — Master Prompt Part III §5.
 *
 * Read every page. Extract every item. Assign each a permanent ID used
 * in all later output. Never renumber, drop, or merge.
 *
 * Permanent IDs: PI (names/identifiers), AD (addresses), EM
 * (employers), AC (accounts), PR (public records), INQ (inquiries).
 * M2 (Metro 2 / data-integrity issues) and XB (cross-bureau
 * discrepancies) items are created by the audit itself, in checks.ts
 * and comparison.ts, keyed to the item they describe — see
 * lib/audit/issue-ids.ts, which mints the M2-## / XB-## permanent
 * IDs for them (S2-04).
 *
 * §4.2 mechanism (S2-02): there is no separate OCR step. Scanned
 * files are read by the Pass 1 model-vision pipeline
 * (lib/audit/extract-model.ts), which reads PDF/image bytes directly
 * and returns structured ReportDocuments — model-vision reading IS
 * the §4.2 reading mechanism, formally recorded here. That pipeline
 * knows the source document; per-item pages are carried through
 * wherever the pipeline names them (each input section carries an
 * optional `pageNumber`). When no page is named, the item is
 * attributed to the first readable page and `pageKnown` is false —
 * document-level attribution, honestly labelled, never invented.
 *
 * Values are extracted exactly as printed. A blank or absent field is
 * stored as NOT_REPORTED — never silently filled, never silently
 * corrected (test 1). Account numbers are masked to the last four
 * everywhere outside the vault (I.7); full account numbers are
 * refused at ingestion.
 */

import { accountIdKey } from "./account-number";
import { createHash } from "crypto";
import type { Bureau } from "@/lib/onboarding/first-look";
import { maskAccountNumber } from "@/lib/foundation/masking";
import type {
  AccountInput,
  ExtractedAccount,
  ExtractedItem,
  ItemType,
  ReportDocument,
} from "./types";
import { NOT_REPORTED } from "./types";

/** Stable permanent ID: bureau + type + key, hashed (§5, test 23 pattern). */
export function permanentId(bureau: Bureau, itemType: ItemType, key: string): string {
  const hash = createHash("sha256").update(`${bureau}:${itemType}:${key}`).digest("hex").slice(0, 8).toUpperCase();
  return `${itemType}-${hash}`;
}

function valueOrNotReported(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return NOT_REPORTED;
  return String(value);
}

function item(
  bureau: Bureau,
  pageNumber: number,
  pageKnown: boolean,
  itemType: ItemType,
  key: string,
  fieldName: string,
  reportedValue: string,
): ExtractedItem {
  return {
    permanentId: permanentId(bureau, itemType, key),
    itemType,
    bureau,
    pageNumber,
    pageKnown,
    fieldName,
    reportedValue,
    sourceLabel: "REPORT-SHOWN",
    confirmationState: "UNCONFIRMED",
  };
}

/** Position-independent address key (S2-04): the key is the
 *  address's own content — street, city, state, ZIP, current flag,
 *  reported dates, never-associated flag — never the array index.
 *  Inserting an address earlier renumbers no later AD ID. */
export function addressItemKey(address: {
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
  current?: boolean;
  reportedDates?: string;
  neverAssociated?: boolean;
}): string {
  return [
    address.street ?? "",
    address.city ?? "",
    address.state ?? "",
    address.zip ?? "",
    address.current === undefined ? "" : address.current ? "current" : "former",
    address.reportedDates ?? "",
    address.neverAssociated ? "never-associated" : "",
  ].join("|");
}

export interface ExtractionResult {
  items: ExtractedItem[];
  accounts: ExtractedAccount[];
}

/**
 * Extract every item from every readable report. Unreadable pages
 * contribute no items and are named by ingestion (§4) — they are never
 * filled in by inference.
 */
export function extractItems(documents: ReportDocument[]): ExtractionResult {
  const items: ExtractedItem[] = [];
  const accounts: ExtractedAccount[] = [];

  for (const doc of documents) {
    const readablePages = doc.pages.filter((p) => p.readable).map((p) => p.pageNumber);
    // Items are attributed to the page the input names for them when
    // one is named (§4.2, S2-02); otherwise to the first readable
    // page, with pageKnown false — document-level attribution,
    // honestly labelled. A single readable page is necessarily the
    // item's page, so pageKnown is true there.
    const page = readablePages.length > 0 ? readablePages[0] : 1;
    const pageFor = (named?: number): { page: number; known: boolean } => {
      if (named !== undefined && readablePages.includes(named)) return { page: named, known: true };
      return { page, known: readablePages.length === 1 };
    };
    const c = doc.content;

    if (c.personalInfo) {
      const pi = c.personalInfo;
      const { page: piPage, known: piKnown } = pageFor(pi.pageNumber);
      const key = pi.legalName ?? "unknown";
      items.push(item(doc.bureau, piPage, piKnown, "PI", `name:${key}`, "legal_name", valueOrNotReported(pi.legalName)));
      items.push(item(doc.bureau, piPage, piKnown, "PI", `dob:${pi.dateOfBirth ?? "unknown"}`, "date_of_birth", valueOrNotReported(pi.dateOfBirth)));
      if (pi.ssnLastFour) {
        items.push(item(doc.bureau, piPage, piKnown, "PI", `ssn:${pi.ssnLastFour}`, "ssn_last_four", `•••-••-${pi.ssnLastFour}`));
      }
      for (const variation of pi.nameVariations ?? []) {
        items.push(item(doc.bureau, piPage, piKnown, "PI", `variation:${variation}`, "name_variation", variation));
      }
      if (pi.deceased) items.push(item(doc.bureau, piPage, piKnown, "PI", "deceased", "deceased_flag", "Reported deceased"));
      if (pi.fraudVictimFlag) items.push(item(doc.bureau, piPage, piKnown, "PI", "fraud-victim", "fraud_victim_flag", "Flagged as fraud victim"));
      if (pi.identityTheftIndicator) {
        items.push(item(doc.bureau, piPage, piKnown, "PI", "identity-theft", "identity_theft_indicator", "Identity-theft indicator present"));
      }
    }

    for (const address of c.addresses ?? []) {
      const { page: adPage, known: adKnown } = pageFor(address.pageNumber);
      const key = addressItemKey(address);
      const shown = [address.street, address.city, address.state, address.zip].filter(Boolean).join(", ");
      items.push(item(doc.bureau, adPage, adKnown, "AD", key, "address", valueOrNotReported(shown || null)));
      items.push(
        item(doc.bureau, adPage, adKnown, "AD", `${key}:current`, "address_current", address.current === undefined ? NOT_REPORTED : address.current ? "Current address" : "Former address"),
      );
    }

    for (const employer of c.employers ?? []) {
      const { page: emPage, known: emKnown } = pageFor(employer.pageNumber);
      items.push(item(doc.bureau, emPage, emKnown, "EM", `employer:${employer.name ?? "unknown"}`, "employer", valueOrNotReported(employer.name)));
    }

    for (const account of c.accounts ?? []) {
      const { page: acPage, known: acKnown } = pageFor(account.pageNumber);
      // ID from whichever end of the number the bureau printed
      // (2026-11-22): TransUnion prints only the start, so a
      // last-four-only key gave two cards from one bank the same ID.
      const key = accountIdKey(account);
      const id = permanentId(doc.bureau, "AC", key);
      accounts.push({
        permanentId: id,
        bureau: doc.bureau,
        pageNumber: acPage,
        creditor: account.creditor,
        accountLastFour: account.accountLastFour,
        accountNumberPrefix: account.accountNumberPrefix ?? null,
        accountNumberTag: account.accountNumberTag ?? null,
        matchGroup: account.matchGroup,
        input: account,
      });
      const fields: [string, string | number | null | undefined][] = [
        ["creditor", account.creditor],
        ["original_creditor", account.originalCreditor],
        // Null when the report prints no account number — the
        // field reads NOT REPORTED, never a masked null.
        ["account_number", account.accountLastFour === null && !account.accountNumberPrefix ? null : account.accountLastFour !== null ? maskAccountNumber(account.accountLastFour) : `beginning ${account.accountNumberPrefix}`],
        ["account_type", account.accountType],
        ["portfolio_type", account.portfolioType],
        ["responsibility_ecoa", account.responsibility],
        ["status", account.status],
        ["payment_status", account.paymentStatus],
        ["payment_rating", account.paymentRating],
        ["balance", account.balance],
        ["original_balance", account.originalBalance],
        ["high_credit", account.highCredit],
        ["credit_limit", account.creditLimit],
        ["scheduled_payment", account.scheduledPayment],
        ["past_due", account.pastDue],
        ["charge_off_amount", account.chargeOffAmount],
        ["date_opened", account.dateOpened],
        ["date_closed", account.dateClosed],
        ["date_of_last_payment", account.dateOfLastPayment],
        // §5 per-account fields (S2-05): last activity and terms.
        ["date_of_last_activity", account.lastActivity],
        ["terms", account.terms],
        ["date_of_first_delinquency", account.dofd],
        ["charge_off_date", account.chargeOffDate],
        ["date_reported", account.dateReported],
        ["estimated_removal_date", account.estimatedRemovalDate],
        ["special_comment", account.specialComment],
        ["compliance_condition_code", account.complianceConditionCode],
        ["ownership", account.ownership],
        ["discharged_date", account.dischargedDate],
        ["placement_date", account.placementDate],
        ["transfer_date", account.transferDate],
      ];
      for (const [field, value] of fields) {
        items.push(item(doc.bureau, acPage, acKnown, "AC", `${key}:${field}`, field, valueOrNotReported(value)));
      }
      items.push(item(doc.bureau, acPage, acKnown, "AC", `${key}:remarks`, "remarks", valueOrNotReported(account.remarks)));
      items.push(item(doc.bureau, acPage, acKnown, "AC", `${key}:dispute_notation`, "dispute_notation", account.disputeNotation === undefined ? NOT_REPORTED : account.disputeNotation ? "Dispute notation present" : "No dispute notation"));
      for (const [month, mark] of Object.entries(account.paymentHistory ?? {})) {
        items.push(item(doc.bureau, acPage, acKnown, "AC", `${key}:grid:${month}`, `payment_history_${month}`, mark));
      }
    }

    for (const record of c.publicRecords ?? []) {
      const { page: prPage, known: prKnown } = pageFor(record.pageNumber);
      const key = `${record.kind}:${record.filedDate ?? "unknown"}`;
      items.push(item(doc.bureau, prPage, prKnown, "PR", key, "public_record_kind", record.kind));
      items.push(item(doc.bureau, prPage, prKnown, "PR", `${key}:status`, "public_record_status", valueOrNotReported(record.status)));
      items.push(item(doc.bureau, prPage, prKnown, "PR", `${key}:filed`, "filed_date", valueOrNotReported(record.filedDate)));
      items.push(item(doc.bureau, prPage, prKnown, "PR", `${key}:discharged`, "discharge_date", valueOrNotReported(record.dischargeDate)));
      // §6.6 wrong-chapter check (S2-13): the chapter is extracted
      // as an item — PublicRecordInput.chapter existed but was
      // dropped at extraction before this tier.
      items.push(item(doc.bureau, prPage, prKnown, "PR", `${key}:chapter`, "bankruptcy_chapter", valueOrNotReported(record.chapter)));
      items.push(item(doc.bureau, prPage, prKnown, "PR", `${key}:balance`, "public_record_balance", valueOrNotReported(record.balance)));
    }

    for (const inquiry of c.inquiries ?? []) {
      const { page: inqPage, known: inqKnown } = pageFor(inquiry.pageNumber);
      const key = `${inquiry.company}|${inquiry.date}`;
      items.push(item(doc.bureau, inqPage, inqKnown, "INQ", key, "inquiry_company", inquiry.company));
      items.push(item(doc.bureau, inqPage, inqKnown, "INQ", `${key}:date`, "inquiry_date", inquiry.date));
      items.push(item(doc.bureau, inqPage, inqKnown, "INQ", `${key}:type`, "inquiry_type", inquiry.type));
    }
  }

  return { items, accounts };
}

/** AccountInput for one account, or null when it is not on that bureau. */
export function accountOnBureau(accounts: ExtractedAccount[], creditor: string, accountLastFour: string, bureau: Bureau): AccountInput | null {
  const found = accounts.find(
    (a) => a.bureau === bureau && a.creditor.toLowerCase() === creditor.toLowerCase() && a.accountLastFour === accountLastFour,
  );
  return found ? found.input : null;
}
