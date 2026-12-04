/** TEST FIXTURE ONLY — the removed Master Prompt Part III rule engine, kept
 *  only to generate synthetic findings for the downstream letter, card and
 *  game-plan tests. Production audits run Forensic Auditor v2.0 only.
 *
 * Classification — Master Prompt Part III §6.9.
 *
 * Class: Confirmed inaccuracy · Confirmed inconsistency · Potential
 * inaccuracy requiring verification · Incomplete reporting ·
 * Unsupported allegation · No identifiable reporting issue.
 * Severity: Critical / High / Moderate / Low.
 * Confidence: High / Medium / Low, with the reason.
 * Remedy: Delete · Correct · Block · Mark disputed · Investigate/verify.
 * Request deletion only where the item is obsolete, not the
 * consumer's, blocked, or cannot be verified; otherwise request
 * correction.
 *
 * Hard rules (§2, test 4):
 * - A cross-bureau mismatch is an investigative lead, NEVER a
 *   confirmed violation. It does not show which bureau is wrong.
 * - A Metro 2 deviation is evidence of the accuracy standard, never
 *   by itself an FCRA violation.
 * - A known-clean account yields "No identifiable reporting issue"
 *   and no dispute (test 3).
 * - Knowledge-dependent leads stay "Potential inaccuracy requiring
 *   verification" — an UNCONFIRMED fact never becomes an allegation.
 */

import { createHash } from "crypto";
import { mapAuthorities } from "@/lib/audit/legal";
import { isCollectionAccountStatus } from "./checks";
import { NOT_REPORTED } from "@/lib/audit/types";
import type { AccountInput, AuditLead, ComparisonTable, ExtractedAccount, Finding, FindingClass, FindingConfidence, FindingRemedy, FindingSeverity } from "@/lib/audit/types";

function findingId(lead: AuditLead, index: number): string {
  return `F-${createHash("sha256").update(`${lead.itemPermanentId}:${lead.fieldName}:${index}`).digest("hex").slice(0, 8).toUpperCase()}`;
}

/** Options the caller supplies from outside the report itself
 *  (S2-15 / S2-18 / S2-19). Every one is consumer/record knowledge,
 *  never guessed from the report. */
export interface ClassifyOptions {
  /** §9 routing for §6.8 rows (2026-11-22): each bureau's own account
   *  permanent id, keyed by the comparison table's matchKey. A
   *  cross-bureau difference is disputed with each bureau it concerns,
   *  on that bureau's account — never filed under one bureau only. */
  accountIdsByMatchKey?: Record<string, Partial<Record<string, string>>>;
  /** §9 within-30-days row (S2-18): validation-notice dates keyed
   *  by account permanent id (one notice covers the debt, not one
   *  finding). A date is used only when it is recorded AND within
   *  30 days of `todayIso`; a missing, malformed, future, or
   *  outside-window date never takes the Collector-only route. */
  collectorNoticeDates?: Record<string, string>;
  /** "Today" for the §1692g window (ISO). Defaults to today. */
  todayIso?: string;
  /** §1681c-2 Block (S2-15): item permanent ids whose four §1681c-2
   *  elements are complete (proof of identity, identity theft
   *  report, identification of the information, consumer's
   *  statement) — the gate in lib/freeze/mode.ts. */
  blockReadyItemIds?: string[];
  /** §9 furnisher proof (S2-19): item permanent ids whose §7
   *  confirmation record shows documentary proof (documents
   *  available) for a furnisher-originated error. */
  documentaryProofItemIds?: string[];
  /** §6.9 Unsupported (S2-15): item permanent ids the §7 record
   *  shows the consumer could not support with evidence. */
  unsupportedItemIds?: string[];
}

/** True when a recorded validation-notice date is within the §1692g
 *  30-day window (S2-18). Malformed or future dates return false —
 *  the window cannot be established, so the Collector-only route
 *  never fires on them. */
export function isWithinValidationWindow(noticeDate: string | undefined, todayIso?: string): boolean {
  if (!noticeDate || !/^\d{4}-\d{2}-\d{2}$/.test(noticeDate)) return false;
  const notice = new Date(`${noticeDate}T00:00:00Z`);
  if (Number.isNaN(notice.getTime())) return false;
  const today = new Date(`${todayIso ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const daysSince = Math.floor((today.getTime() - notice.getTime()) / 86_400_000);
  return daysSince >= 0 && daysSince <= 30;
}

/** The corrected value for a "Correct" remedy, when the record
 *  itself establishes it (S2-15, §6.9 "Correct (state the corrected
 *  value)"). Returns null when the record does not establish a
 *  corrected value — a corrected value is never invented. */
export function deriveCorrectedValue(lead: AuditLead): string | null {
  // Re-aging: DOFD moved later across bureaus — the earliest DOFD
  // on the record is the corrected value.
  if (lead.section === "6.3" && lead.fieldName === "date_of_first_delinquency") {
    const dates = [...lead.reportedValue.matchAll(/\d{4}-\d{2}-\d{2}/g)].map((m) => m[0]).sort();
    if (dates.length >= 2) return dates[0];
  }
  // Wrong bankruptcy chapter: the consumer's actual chapter, as
  // stated in the lead detail.
  if (lead.fieldName === "bankruptcy_chapter") {
    const match = /consumer's bankruptcy is Chapter (\S+)/.exec(lead.detail);
    if (match) return `Chapter ${match[1].replace(/[.,]$/, "")}`;
  }
  // Cross-bureau incomplete field: the value another bureau reports
  // is the corrected value for the bureau missing it.
  if (lead.section === "6.8") {
    const parts = lead.reportedValue.split("; ").map((p) => p.split(": ").slice(1).join(": "));
    const present = parts.find((v) => v !== "Not reported" && v !== "");
    if (present && parts.some((v) => v === "Not reported")) return present;
  }
  return null;
}

/**
 * §9 primary-recipient routing (Master Prompt Part III §9), most
 * specific row first. `account` is the lead account's reported input
 * (null when the lead is not about an account); `isObsolete` is true
 * for a finding the report's own dates show is past its § 1681c
 * reporting period.
 *
 * - §6.1 personal identifiers, §6.5 inquiries, §6.6 public records
 *   go to the CRA — none of them is an account finding, and §9 routes
 *   identifiers and inquiries to the CRA.
 * - An obsolete item goes to the CRA alone (§9 "Obsolete item" row):
 *   only the bureau deletes under § 1681c; the collector has no
 *   reporting-period duty, so no collector letter is produced for it.
 *   The obsolete row takes precedence over the within-window row:
 *   a within-window obsolete item still goes to the CRA alone.
 * - A finding about a collection account's own reporting goes to
 *   "CRA+Collector" — the bureau that reports it and the collector
 *   furnishing it (§9 "Collection account, outside the window" row:
 *   CRA dispute + furnisher dispute). The bureau keeps its § 1681i
 *   duty on the same item, so the finding is never routed to the
 *   collector alone on the tradeline data.
 * - The one collector-conduct-specific lead in the §6 check set goes
 *   to "Collector": a collection account whose remarks mention a
 *   dispute but which carries no dispute notation. That is the
 *   collector failing to communicate that a disputed debt is
 *   disputed — § 1692e(8) (see fdcpa-1692e in the legal library).
 * - §9 "Collection account, within 30 days of validation notice"
 *   (S2-18): a collection-account finding whose account has a
 *   RECORDED validation-notice date within 30 days of today goes
 *   to "Collector" alone — the § 1692g written dispute and
 *   validation request. The date comes from the caller
 *   (options.collectorNoticeDates, keyed by account permanent id);
 *   it is consumer knowledge, not report data, so it is never
 *   guessed. NO recorded date, a malformed date, a future date, or
 *   a date outside the window means the window cannot be
 *   established, and the finding takes the outside-window
 *   CRA+Collector route. The Collector-only letter is then gated
 *   downstream by the §7 consumer-debt confirmation (a Collector
 *   card asks "Is this a consumer debt being collected by a debt
 *   collector?" and is never pre-marked ready) — no drafting-time
 *   re-route of CRA+Collector findings exists, because it would
 *   bypass that gate. The no-notice Doc H (Tier 0, S3-26) applies
 *   only to findings already routed Collector: with no notice date
 *   the letter asks the collector to validate and to report the
 *   account as disputed; it never moves a finding onto the
 *   Collector-only route.
 * - A furnisher-originated error on an ordinary (non-collection)
 *   creditor account with documentary proof (S2-19) goes to
 *   "CRA+Furnisher": CRA dispute first or concurrently, furnisher
 *   direct dispute where § 1022.43 applies. The signal is the
 *   lead's furnisherOriginated flag (account fields are
 *   furnisher-supplied) AND documentary proof from the §7
 *   confirmation record (options.documentaryProofItemIds, or the
 *   lead's own documentaryProof flag). Without proof the finding
 *   stays with the CRA alone — a direct furnisher dispute is never
 *   routed on the report alone.
 */
function recipientFor(
  section: string,
  _tag: string,
  fieldName: string,
  account: AccountInput | null,
  isObsolete: boolean,
  accountPermanentId: string | null,
  lead: AuditLead,
  options: ClassifyOptions,
): Finding["recipient"] {
  if (section === "6.1" || section === "6.5" || section === "6.6") return "CRA";
  if (isObsolete) return "CRA";
  if (account && isCollectionAccountStatus(account.status)) {
    if (fieldName === "dispute_notation") return "Collector";
    if (accountPermanentId && isWithinValidationWindow(options.collectorNoticeDates?.[accountPermanentId], options.todayIso)) return "Collector";
    return "CRA+Collector";
  }
  const hasProof =
    (lead.documentaryProof === true) ||
    (options.documentaryProofItemIds ?? []).includes(lead.itemPermanentId);
  if (account && lead.furnisherOriginated && hasProof) return "CRA+Furnisher";
  return "CRA";
}

function classifyLead(lead: AuditLead, index: number, accountById: Map<string, AccountInput>, options: ClassifyOptions): Finding {
  // Obsolete by the report's own dates (§ 1681c): deletion is the remedy.
  // §6.3 covers accounts (DOFD); §6.6 covers public records
  // (bankruptcy, judgment, lien) by filed date.
  const isObsolete =
    (lead.section === "6.3" || lead.section === "6.6") && /past its .* reporting period/i.test(lead.detail);
  let cls: FindingClass;
  let severity: FindingSeverity;
  let confidence: FindingConfidence;
  let confidenceReason: string;
  let remedy: FindingRemedy;
  // §6.9 "Correct (state the corrected value)": set only when the
  // record itself establishes the corrected value (S2-15).
  let correctedValue: string | null = deriveCorrectedValue(lead);

  // Unsupported allegation (§6.9, S2-15): the §7 record shows the
  // consumer could not support the allegation with evidence. It is
  // classed as unsupported, never as confirmed, and never alleged.
  const isUnsupported =
    lead.unsupported === true || (options.unsupportedItemIds ?? []).includes(lead.itemPermanentId);
  if (isUnsupported) {
    cls = "Unsupported allegation";
    severity = "Low";
    confidence = "Low";
    confidenceReason = "The §7 confirmation record shows the consumer could not support this allegation with evidence; it is recorded as unsupported, never alleged.";
    remedy = "Investigate/verify";
  } else if (lead.needsConfirmation) {
    // Knowledge-dependent: the report alone cannot confirm it (§7).
    cls = "Potential inaccuracy requiring verification";
    severity = "Moderate";
    confidence = "Low";
    confidenceReason = "The lead depends on consumer knowledge that has not been confirmed (§7 confirmation is Session 3).";
    remedy = "Investigate/verify";
  } else if (isObsolete) {
    // Obsolete by the report's own dates (§ 1681c): deletion is the remedy.
    // §6.3 covers accounts (DOFD); §6.6 covers public records
    // (bankruptcy, judgment, lien) by filed date.
    cls = "Confirmed inaccuracy";
    severity = "Critical";
    confidence = "High";
    confidenceReason = "The reporting period is computed from the report's own dates under § 1681c; no consumer knowledge is needed.";
    remedy = "Delete";
  } else if (
    lead.tag === "M2-STRUCT-MISSING" ||
    (lead.tag === "M2-STRUCT-DEPENDENCY" && lead.reportedValue === NOT_REPORTED)
  ) {
    // A missing field is incomplete reporting, never a confirmed
    // inconsistency (fix round 3, 2026-11-22): the second-pass
    // review flagged F-121D6A96 live — a missing-DOFD lead classed
    // "Confirmed inconsistency" though its own detail describes an
    // absent field ("without it the reporting period cannot be
    // checked"). Nothing is contradicted; a field is absent. The
    // review was right and the classifier was wrong: the
    // faceOfReport branch below used to claim these leads first.
    // Missing means the M2-STRUCT-MISSING tag, or a
    // M2-STRUCT-DEPENDENCY lead whose reported value is NOT
    // REPORTED. (A DEPENDENCY lead with a reported value — e.g.
    // the fraud-victim flag — is not a missing field and is
    // unaffected.) This branch sits before the §6.3 re-aging
    // branch and the faceOfReport branch, both of which would
    // otherwise misclassify a missing field as an inconsistency.
    cls = "Incomplete reporting";
    severity = "Moderate";
    confidence = "High";
    confidenceReason = "The element is absent from the report itself; the absence is directly observable.";
    remedy = "Correct";
  } else if (lead.section === "6.3") {
    // Re-aging: a moved DOFD is a face-of-report temporal conflict.
    cls = "Confirmed inconsistency";
    severity = "High";
    confidence = "High";
    confidenceReason = "The dates are on the reports themselves; the conflict is visible on the face of the record.";
    remedy = "Correct";
  } else if (lead.tag === "M2-STRUCT-CROSSBUREAU" && lead.section === "6.8") {
    // Cross-bureau difference: investigative lead, never confirmed.
    cls = "Potential inaccuracy requiring verification";
    severity = "High";
    confidence = "Medium";
    confidenceReason = "The bureaus disagree, but the difference does not show which bureau is wrong. The underlying record must establish the correct value.";
    remedy = "Investigate/verify";
  } else if (lead.faceOfReport) {
    cls = "Confirmed inconsistency";
    severity = lead.tag === "M2-STRUCT-LOGIC" ? "High" : "Moderate";
    confidence = "High";
    confidenceReason = "The contradiction is internal to the report — two reported values cannot both be right.";
    remedy = "Correct";
  } else {
    cls = "Potential inaccuracy requiring verification";
    severity = "Moderate";
    confidence = "Medium";
    confidenceReason = "The lead is supported by the report, but the correct value needs the underlying records.";
    remedy = "Investigate/verify";
  }

  // The lead's account, looked up by the §6.8 permanent id (the first
  // bureau's account id): null for identity/inquiry/public-record
  // leads, which are never about an account.
  const account = lead.accountPermanentId ? accountById.get(lead.accountPermanentId) ?? null : null;
  const recipient = recipientFor(lead.section, lead.tag, lead.fieldName, account, isObsolete, lead.accountPermanentId, lead, options);
  // S3-06: the TILA rule needs the account's type and original
  // creditor (a credit account with a creditor/assignee in dispute
  // is what Doc E is generated for).
  const authorityIds = mapAuthorities({ section: lead.section, tag: lead.tag, fieldName: lead.fieldName, recipient, accountType: account?.accountType ?? null, originalCreditor: account?.originalCreditor ?? null });

  // Remedy overrides (§6.9, S2-15):
  // - "Mark disputed": a dispute-notation finding (the collector /
  //   furnisher failing to note a dispute) asks for the dispute
  //   notation, not a correction of a value.
  // - "Block (§ 1681c-2)": an identity-theft item whose four
  //   § 1681c-2 elements are complete. The gate is the caller's
  //   blockReadyItemIds (the lib/freeze/mode.ts four-element gate);
  //   without it, identity-theft leads stay Investigate/verify.
  if (lead.fieldName === "dispute_notation") {
    remedy = "Mark disputed";
  }
  const isIdentityTheftItem =
    /identity/i.test(lead.fieldName) ||
    /identity-theft|not (theirs|mine)|fraud/i.test(lead.detail);
  if ((options.blockReadyItemIds ?? []).includes(lead.itemPermanentId) && isIdentityTheftItem) {
    remedy = "Block";
    cls = "Confirmed inaccuracy";
    severity = "Critical";
    confidence = "High";
    confidenceReason = "The four § 1681c-2 elements are complete (proof of identity, identity theft report, identification of the information, and the consumer's statement) — the identity-theft item is blocked under § 1681c-2.";
    if (!authorityIds.includes("fcra-1681c-2")) authorityIds.push("fcra-1681c-2");
  }

  return {
    id: findingId(lead, index),
    itemPermanentId: lead.itemPermanentId,
    accountPermanentId: lead.accountPermanentId,
    bureau: lead.bureau,
    section: lead.section,
    tag: lead.tag,
    fieldName: lead.fieldName,
    reportedValue: lead.reportedValue,
    detail: lead.detail,
    exhibit: lead.exhibit,
    class: cls,
    severity,
    confidence,
    confidenceReason,
    remedy,
    correctedValue,
    authorityIds,
    recipient,
    needsConfirmation: lead.needsConfirmation,
    faceOfReport: lead.faceOfReport,
    sourceLabel: "REPORT-SHOWN",
    confirmationState: "UNCONFIRMED",
    exhibitCitation: lead.exhibitCitation ?? lead.exhibit,
  };
}

/** Classify every lead. Cross-bureau comparison rows become leads here.
 *
 *  `accounts` is the run's extracted accounts (optional so existing
 *  callers that classify leads without account context keep working).
 *  Without it, every account lead falls back to recipient "CRA" —
 *  the collector routing in recipientFor needs the account's reported
 *  status, and no recipient is ever guessed from a name or an
 *  un-supplied field.
 */
export function classifyLeads(leads: AuditLead[], comparison: ComparisonTable[], accounts?: ExtractedAccount[], options: ClassifyOptions = {}): Finding[] {
  const accountById = new Map<string, AccountInput>();
  for (const account of accounts ?? []) {
    accountById.set(account.permanentId, account.input);
  }
  const findings: Finding[] = leads.map((lead, i) => classifyLead(lead, i, accountById, options));

  // §6.8 rows: material / compliance-concern differences become
  // investigative leads; incomplete fields become incomplete reporting;
  // permissible differences become nothing at all.
  let index = leads.length;
  for (const table of comparison) {
    const ids = (table.matchKey && options.accountIdsByMatchKey?.[table.matchKey]) || {};
    for (const row of table.rows) {
      if (row.verdict === "permissible_difference") continue;
      // §9: "That CRA only, listing only items that bureau reports."
      // A field missing on one bureau is that bureau's incomplete
      // reporting; a value that differs is disputed with every bureau
      // reporting the account, each on its own account and value.
      const missing = (b: string) => {
        const v = row.values[b as keyof typeof row.values];
        return v === undefined || v === null || v === "" || v === "Not reported";
      };
      const targets =
        row.verdict === "incomplete_field"
          ? table.bureausPresent.filter((b) => missing(b))
          : table.bureausPresent;
      for (const bureau of targets.length > 0 ? targets : [table.bureausPresent[0]]) {
        const accountId = ids[bureau] ?? table.accountPermanentId;
        const others = table.bureausPresent.filter((b) => b !== bureau);
        const lead: AuditLead = {
          section: "6.8",
          tag: "M2-STRUCT-CROSSBUREAU",
          itemPermanentId: accountId,
          accountPermanentId: accountId,
          bureau,
          fieldName: row.field,
          reportedValue: [bureau, ...others].map((b) => `${b}: ${row.values[b as keyof typeof row.values] ?? "Not reported"}`).join("; "),
          detail: row.note,
          exhibit: `${table.bureausPresent.join("/")} — ${accountId} — §6.8 comparison — ${row.field}`,
          needsConfirmation: false,
          faceOfReport: true,
        };
        const finding = classifyLead(lead, index, accountById, options);
        // §6.8 rows are cross-bureau differences: never confirmed.
        if (finding.class === "Confirmed inconsistency" || finding.class === "Confirmed inaccuracy") {
          finding.class = "Potential inaccuracy requiring verification";
          finding.confidence = "Medium";
          finding.confidenceReason =
            "The bureaus disagree, but the difference does not show which bureau is wrong. The underlying record must establish the correct value.";
          finding.remedy = "Investigate/verify";
        }
        if (row.verdict === "incomplete_field") {
          finding.class = "Incomplete reporting";
          finding.severity = "Moderate";
          // §6.9 "Correct (state the corrected value)": the value
          // another bureau reports is the corrected value.
          finding.correctedValue = deriveCorrectedValue(lead);
          if (finding.correctedValue) finding.remedy = "Correct";
        }
        if (row.verdict === "compliance_concern") {
          finding.severity = "High";
        }
        findings.push(finding);
        index += 1;
      }
    }
  }

  // One finding per bureau, account, field and defect: the same
  // lead reached twice (two checks, or a duplicate listing of one
  // account) is one finding, never repeated in a letter.
  const seen = new Set<string>();
  const unique: Finding[] = [];
  for (const f of findings) {
    const key = `${f.bureau}|${f.accountPermanentId ?? f.itemPermanentId}|${f.fieldName}|${f.detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(f);
  }
  findings.length = 0;
  findings.push(...unique);

  return findings;
}

/** Accounts with no findings at all: "No identifiable reporting issue". */
export function cleanAccountClasses(
  accountIds: string[],
  findings: Finding[],
): Map<string, FindingClass> {
  const byAccount = new Map<string, FindingClass>();
  for (const id of accountIds) {
    const accountFindings = findings.filter((f) => f.accountPermanentId === id);
    byAccount.set(id, accountFindings.length === 0 ? "No identifiable reporting issue" : accountFindings[0].class);
  }
  return byAccount;
}
