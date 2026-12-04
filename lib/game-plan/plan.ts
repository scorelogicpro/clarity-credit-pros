/**
 * Game plan — Master Prompt Part III §14 (deliverable F, dispute
 * strategy) presented as the consumer's sequenced plan.
 *
 * This module READS an AuditRun only. It never re-derives findings:
 * every item in the plan comes from a classified finding, a §6.8
 * comparison row, or an extracted item in the run. Nothing here is
 * synthetic, and nothing is presented as the consumer's unless it
 * came from their run.
 *
 * Sequencing (round 1):
 *  1. Identity errors first — name variations, wrong addresses, DOB /
 *     SSN mismatches (§6.1). A wrong identity section can mean a
 *     mixed file, so it is fixed before any account is disputed.
 *  2. Then the strongest account findings — Confirmed inaccuracy
 *     (Critical/High) first, then Confirmed inconsistency, then
 *     Incomplete reporting, then items that still need verification —
 *     grouped by bureau, because the drafting flow sends one letter
 *     per bureau per round.
 *
 * Recipient routing: the classifier (lib/audit/classification.ts::
 * recipientFor) now routes each finding per §9 — a collection
 * account's own reporting goes to "CRA+Collector", the one
 * collector-conduct-specific lead (missing dispute notation) goes to
 * "Collector", and obsolete items go to the CRA alone. The plan
 * shows that recipient and its vehicle on every item, so a
 * collection account is never presented as if the recipient were
 * unknown. Do not guess a recipient here — read it off the finding.
 */

import { cycleCap } from "@/lib/audit/forensic-v2/cycle";
import { buildV2ReportView, type V2ReportView } from "@/lib/audit/forensic-v2/report";
import { accountEndingLabel } from "@/lib/foundation/masking";
import type {
  AuditRun,
  Bureau,
  ExtractedItem,
  Finding,
  FindingClass,
  FindingConfidence,
  FindingRemedy,
  FindingSeverity,
} from "@/lib/audit/types";
import { isCollectionAccountStatus } from "@/lib/audit/report-facts";
import { strategyRecipientAndVehicle } from "@/lib/audit/deliverables";

export type PlanItemKind = "identity" | "account" | "inquiry" | "public-record";

export interface PlanItem {
  findingId: string;
  kind: PlanItemKind;
  /** Null for identity items (no account). */
  creditor: string | null;
  /** Null for identity items. */
  accountLastFour: string | null;
  /** "ending 4821" / "beginning 411111"; null for identity items or
   *  when no number is printed (2026-11-22). */
  accountNumberLabel: string | null;
  bureau: Bureau;
  /** The violation in plain words — the finding's own detail. */
  violation: string;
  remedy: FindingRemedy;
  class: FindingClass;
  severity: FindingSeverity;
  confidence: FindingConfidence;
  /** True when the item cannot be disputed until the consumer
   *  answers (confirmation cards on the documents page). */
  needsConfirmation: boolean;
  faceOfReport: boolean;
  /** True when the account behind this finding is a collection
   *  account (reported status contains "collection"). It flags the
   *  item for the recipient-specific note on the page; the recipient
   *  itself is named on `recipient`, never guessed from this flag. */
  collectorNote: boolean;
  /** The §9 primary recipient for this finding, as classified —
   *  "CRA", "Furnisher", "Collector", or "CRA+Collector". The plan
   *  reads it off the finding; it never guesses one. */
  recipient: Finding["recipient"];
  /** The furnisher/creditor mailing address as printed on the
   *  report for this account, if shown — the prefill for the
   *  § 1022.43 dispute address on the documents page. Null when
   *  the report shows none, or for items with no account. */
  furnisherAddress: string | null;
  /** The recipient in the same words deliverable F uses. */
  recipientDisplay: string;
  /** The dispute vehicle for that recipient, in the same words
   *  deliverable F uses (strategyRecipientAndVehicle). */
  vehicle: string;
  /** Statutory basis for the round-1 deadline (from deliverable F
   *  where it matches, else the § 1681i(a)(1) default). */
  deadlineBasis: string;
  /** v2.0 fields (forensic-auditor-v2 runs; null otherwise). */
  fastestPath: string | null;
  deletionProbability: string | null;
  evidenceTier: string | null;
  /** v2.0 DISPUTE SEQUENCE: 1 = this cycle's letter, 2 = next cycle
   *  (at most 6 items per letter per cycle). */
  cycle: 1 | 2;
}

export interface BureauGroup {
  bureau: Bureau;
  items: PlanItem[];
}

export interface InquiryAssessment {
  company: string;
  date: string;
  type: string;
  bureau: Bureau;
  disputable: boolean;
  /** True when the consumer has not said yet whether they
   *  authorized it — answer on the documents page first. */
  needsAnswer: boolean;
  /** Plain words: why it is or is not disputable. */
  reason: string;
  findingId: string | null;
}

export interface PublicRecordAssessment {
  kind: string;
  filedDate: string | null;
  status: string | null;
  bureau: Bureau;
  disputable: boolean;
  remedy: FindingRemedy | null;
  /** Plain words: why it is or is not disputable. */
  reason: string;
  findingId: string | null;
}

export type GamePlanStepId = "secondary-freeze" | "identity" | "round-1" | "round-2";

/** The order every plan runs in (2026-11-22, owner instruction):
 *  freeze the secondary bureaus first, then the original process —
 *  identity section, round 1 disputes, round 2 after the answers. */
export const GAME_PLAN_STEP_ORDER: GamePlanStepId[] = ["secondary-freeze", "identity", "round-1", "round-2"];

export interface GamePlan {
  /** Step order; always starts with the secondary-bureau freeze. */
  steps: GamePlanStepId[];
  auditRunId: string;
  auditLabel: "full" | "PARTIAL";
  bureausReceived: Bureau[];
  comparisonsNotRun: string[];
  summary: {
    accountsExamined: number;
    derogatoryAccounts: number;
    collectionAccounts: number;
    chargeOffAccounts: number;
    latePaymentAccounts: number;
    publicRecords: number;
    inquiries: number;
    recommendedDelete: number;
    recommendedCorrect: number;
    needsConfirmation: number;
  };
  round1: {
    /** Identity errors first, in finding order. */
    identity: PlanItem[];
    /** Account findings grouped by bureau, strongest first. */
    byBureau: BureauGroup[];
    total: number;
  };
  inquiries: InquiryAssessment[];
  publicRecords: PublicRecordAssessment[];
  needsConfirmationCount: number;
  /** Anything the plan could not read clearly, named honestly. */
  warnings: string[];
  /** The v2.0 risk score and dispute sequence (Tracks A–C, Phases
   *  1–6), null for runs without the v2.0 audit. */
  v2: { riskScore: number; riskArithmetic: string; sequence: V2ReportView["sequence"]; cycle1: number; cycle2: number } | null;
}

const BUREAU_ORDER: Bureau[] = ["Experian", "Equifax", "TransUnion"];

const CLASS_RANK: Record<FindingClass, number> = {
  "Confirmed inaccuracy": 0,
  "Confirmed inconsistency": 1,
  "Incomplete reporting": 2,
  "Potential inaccuracy requiring verification": 3,
  "Unsupported allegation": 4,
  "No identifiable reporting issue": 5,
};

const SEVERITY_RANK: Record<FindingSeverity, number> = {
  Critical: 0,
  High: 1,
  Moderate: 2,
  Low: 3,
};

const DEFAULT_DEADLINE_BASIS = "30 days from receipt (15 U.S.C. § 1681i(a)(1))";

function isCollectionAccount(run: AuditRun, accountPermanentId: string | null): boolean {
  if (!accountPermanentId) return false;
  const account = run.accounts.find((a) => a.permanentId === accountPermanentId);
  if (!account) return false;
  // The shared collector signal: the account's reported status
  // contains "collection". Ownership, portfolioType, and accountType
  // are NOT collection markers (they are free text), so they are not
  // consulted here.
  return isCollectionAccountStatus(account.input.status);
}

function creditorFor(run: AuditRun, finding: Finding): string | null {
  if (!finding.accountPermanentId) return null;
  const account = run.accounts.find((a) => a.permanentId === finding.accountPermanentId);
  if (account) return account.creditor;
  const record = run.forensicRecords.find((r) => r.accountPermanentId === finding.accountPermanentId);
  return record ? record.creditor : null;
}

function lastFourFor(run: AuditRun, finding: Finding): string | null {
  if (!finding.accountPermanentId) return null;
  const account = run.accounts.find((a) => a.permanentId === finding.accountPermanentId);
  if (account) return account.accountLastFour;
  const record = run.forensicRecords.find((r) => r.accountPermanentId === finding.accountPermanentId);
  return record ? record.accountLastFour : "••••";
}

function numberLabelFor(run: AuditRun, finding: Finding): string | null {
  if (!finding.accountPermanentId) return null;
  const account = run.accounts.find((a) => a.permanentId === finding.accountPermanentId);
  const lastFour = account?.accountLastFour ?? null;
  const prefix = account?.accountNumberPrefix ?? account?.input.accountNumberPrefix ?? null;
  if (!lastFour && !prefix) return null;
  return accountEndingLabel(lastFour, prefix);
}

function furnisherAddressFor(run: AuditRun, finding: Finding): string | null {
  if (!finding.accountPermanentId) return null;
  const account = run.accounts.find((a) => a.permanentId === finding.accountPermanentId);
  return account?.input.furnisherAddress ?? null;
}

function deadlineBasisFor(run: AuditRun, finding: Finding): string {
  if (finding.accountPermanentId) {
    const row = run.deliverables.disputeStrategy.find(
      (s) => s.accountPermanentId === finding.accountPermanentId && s.bureau === finding.bureau,
    );
    if (row) return row.deadline;
  }
  return DEFAULT_DEADLINE_BASIS;
}

function toPlanItem(run: AuditRun, finding: Finding, kind: PlanItemKind): PlanItem {
  const { recipient: recipientDisplay, vehicle } = strategyRecipientAndVehicle(finding.recipient, finding.bureau);
  return {
    findingId: finding.id,
    kind,
    creditor: creditorFor(run, finding),
    accountLastFour: lastFourFor(run, finding),
    accountNumberLabel: numberLabelFor(run, finding),
    bureau: finding.bureau,
    violation: finding.detail,
    remedy: finding.remedy,
    class: finding.class,
    severity: finding.severity,
    confidence: finding.confidence,
    needsConfirmation: finding.needsConfirmation,
    faceOfReport: finding.faceOfReport,
    collectorNote: isCollectionAccount(run, finding.accountPermanentId),
    recipient: finding.recipient,
    furnisherAddress: furnisherAddressFor(run, finding),
    recipientDisplay,
    vehicle,
    deadlineBasis: deadlineBasisFor(run, finding),
    fastestPath: finding.v2?.fastestPath ?? null,
    deletionProbability: finding.v2?.deletionProbability ?? null,
    evidenceTier: finding.v2?.evidenceTier ?? null,
    cycle: 1,
  };
}

function comparePlanItems(a: PlanItem, b: PlanItem): number {
  const classDiff = CLASS_RANK[a.class] - CLASS_RANK[b.class];
  if (classDiff !== 0) return classDiff;
  return SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
}

/**
 * Inquiries, grouped from the extracted items. Extraction
 * (lib/audit/extraction.ts) pushes each inquiry's items in
 * company / date / type order, so a company item opens a record and
 * the date and type items that follow attach to it. Anything that
 * does not follow that order is reported in `warnings`, never
 * silently assigned.
 */
function assessInquiries(run: AuditRun): { assessments: InquiryAssessment[]; warnings: string[] } {
  const warnings: string[] = [];
  type RawInquiry = { company: string; date: string | null; type: string | null; bureau: Bureau; itemId: string };
  const raw: RawInquiry[] = [];
  let current: RawInquiry | null = null;
  for (const item of run.items) {
    if (item.itemType !== "INQ") continue;
    if (item.fieldName === "inquiry_company") {
      current = { company: item.reportedValue, date: null, type: null, bureau: item.bureau, itemId: item.permanentId };
      raw.push(current);
    } else if (item.fieldName === "inquiry_date" && current && current.bureau === item.bureau) {
      current.date = item.reportedValue;
    } else if (item.fieldName === "inquiry_type" && current && current.bureau === item.bureau) {
      current.type = item.reportedValue;
    }
  }
  const findingsByItem = new Map<string, Finding>();
  for (const f of run.findings) {
    if (f.section === "6.5") findingsByItem.set(f.itemPermanentId, f);
  }
  // The §6.5 finding's item id is the inquiry's company-item id
  // (permanentId of company|date), so a finding maps to its inquiry
  // by that id directly.
  const assessments: InquiryAssessment[] = [];
  for (const inq of raw) {
    const date = inq.date ?? "date not shown";
    const type = (inq.type ?? "hard").toLowerCase();
    const finding = findingsByItem.get(inq.itemId);
    const soft = type === "soft" || type === "promotional" || type === "account_review";
    if (finding) {
      assessments.push({
        company: inq.company,
        date,
        type: inq.type ?? "hard",
        bureau: inq.bureau,
        disputable: true,
        needsAnswer: finding.needsConfirmation,
        reason:
          finding.tag === "M2-TEMPORAL"
            ? "This inquiry is dated after a fraud alert or security freeze was in place. The dispute asks the bureau to check the date against the freeze confirmation."
            : "You said this inquiry was not authorized or you do not recognize it. The dispute asks the bureau to investigate whether there was a permissible purpose (15 U.S.C. § 1681b). Non-recognition alone does not prove there was none.",
        findingId: finding.id,
      });
    } else if (soft) {
      assessments.push({
        company: inq.company,
        date,
        type: inq.type ?? "soft",
        bureau: inq.bureau,
        disputable: false,
        needsAnswer: false,
        reason:
          "Promotional and account-review inquiries are not applications for credit and are not shown to lenders as such. Disputing one does not change anything, so it is not part of this plan.",
        findingId: null,
      });
    } else {
      // Hard inquiry, no finding: either the consumer authorized it
      // (consumerBasis "authorized" produces no lead) or has not
      // answered yet (consumerBasis null produces no lead either).
      // The two look the same in the run, so the plan says so and
      // asks — it never assumes authorization.
      assessments.push({
        company: inq.company,
        date,
        type: inq.type ?? "hard",
        bureau: inq.bureau,
        disputable: false,
        needsAnswer: true,
        reason:
          "No dispute is filed for this inquiry yet. If you did not authorize it or do not recognize it, answer that on the documents page and it joins round 1. A legitimate hard inquiry stays on the report for two years and is not removed by disputing it.",
        findingId: null,
      });
    }
  }
  if (raw.some((r) => r.date === null || r.type === null)) {
    warnings.push("One or more inquiries were missing a date or a type on the report, so the plan shows what was printed.");
  }
  return { assessments, warnings };
}

/**
 * Public records, grouped from the extracted items. Extraction
 * pushes each record's items in kind / status / filed / discharged
 * order, so a kind item opens a record and the items that follow
 * attach to it.
 */
function assessPublicRecords(run: AuditRun): { assessments: PublicRecordAssessment[]; warnings: string[] } {
  const warnings: string[] = [];
  type RawRecord = { kind: string; status: string | null; filedDate: string | null; bureau: Bureau; itemId: string };
  const raw: RawRecord[] = [];
  let current: RawRecord | null = null;
  for (const item of run.items) {
    if (item.itemType !== "PR") continue;
    if (item.fieldName === "public_record_kind") {
      current = { kind: item.reportedValue, status: null, filedDate: null, bureau: item.bureau, itemId: item.permanentId };
      raw.push(current);
    } else if (item.fieldName === "public_record_status" && current && current.bureau === item.bureau) {
      current.status = item.reportedValue;
    } else if (item.fieldName === "filed_date" && current && current.bureau === item.bureau) {
      current.filedDate = item.reportedValue;
    }
  }
  const findingsByItem = new Map<string, Finding>();
  for (const f of run.findings) {
    if (f.section === "6.6") findingsByItem.set(f.itemPermanentId, f);
  }
  // The §6.6 finding's item id is the record's kind-item id.
  const assessments: PublicRecordAssessment[] = [];
  const consumed = new Set<string>();
  for (const rec of raw) {
    const finding = findingsByItem.get(rec.itemId);
    if (finding) consumed.add(finding.id);
    if (finding) {
      assessments.push({
        kind: rec.kind,
        filedDate: rec.filedDate,
        status: rec.status,
        bureau: rec.bureau,
        disputable: finding.remedy !== "Investigate/verify" || finding.class === "Confirmed inaccuracy",
        remedy: finding.remedy,
        reason: finding.detail,
        findingId: finding.id,
      });
    } else {
      assessments.push({
        kind: rec.kind,
        filedDate: rec.filedDate,
        status: rec.status,
        bureau: rec.bureau,
        disputable: false,
        remedy: null,
        reason:
          "This record is current and accurate on the report as shown — the audit found no reporting issue with it. Accurate items are never disputed as if inaccurate, so it is not part of this plan.",
        findingId: null,
      });
    }
  }
  // Fallback for a §6.6 finding whose item id does not match a
  // kind-item id (a record with no filed date is keyed by index in
  // extraction but by "unknown" in the check). A "not mine" finding
  // reports the record kind as its value, so it can be attached to
  // the same-kind record in the same bureau that has no finding yet.
  for (const finding of findingsByItem.values()) {
    if (consumed.has(finding.id)) continue;
    const target = assessments.find(
      (a) => a.bureau === finding.bureau && a.kind === finding.reportedValue && a.findingId === null,
    );
    if (!target) continue;
    consumed.add(finding.id);
    target.disputable = finding.remedy !== "Investigate/verify" || finding.class === "Confirmed inaccuracy";
    target.remedy = finding.remedy;
    target.reason = finding.detail;
    target.findingId = finding.id;
  }
  if (raw.some((r) => r.filedDate === null)) {
    warnings.push("One or more public records were missing a filed date on the report, so the plan shows what was printed.");
  }
  return { assessments, warnings };
}

/** Build the consumer's game plan from their audit run. Read-only. */
export function buildGamePlan(run: AuditRun): GamePlan {
  const itemTypeById = new Map<string, ExtractedItem["itemType"]>();
  for (const item of run.items) itemTypeById.set(item.permanentId, item.itemType);

  // Round 1: identity findings first, then account findings.
  // A finding is an identity finding when it is about a personal-
  // information or address item (§6.1) or has no account at all and
  // is not an inquiry or public-record finding.
  const identity: PlanItem[] = [];
  const accounts: PlanItem[] = [];
  for (const finding of run.findings) {
    if (finding.class === "No identifiable reporting issue") continue;
    const itemType = itemTypeById.get(finding.itemPermanentId);
    if (finding.section === "6.1" || itemType === "PI" || itemType === "AD") {
      identity.push(toPlanItem(run, finding, "identity"));
    } else if (finding.section === "6.5" || finding.section === "6.6") {
      // Inquiries and public records are presented in their own
      // sections below, not in the round-1 account list.
      continue;
    } else {
      accounts.push(toPlanItem(run, finding, "account"));
    }
  }
  // Identity keeps finding order (the audit already orders it);
  // accounts are strongest first, then grouped by bureau.
  accounts.sort(comparePlanItems);
  // v2.0: the same 6-items-per-letter cap the letters apply.
  const nextCycle = new Set<string>();
  const byId = new Map(run.findings.map((f) => [f.id, f]));
  for (const bureau of new Set(accounts.map((a) => a.bureau))) {
    const held: Finding[] = [];
    cycleCap(accounts.filter((a) => a.bureau === bureau).map((a) => byId.get(a.findingId)!), held);
    for (const f of held) nextCycle.add(f.id);
  }
  for (const a of accounts) if (nextCycle.has(a.findingId)) a.cycle = 2;
  const byBureau: BureauGroup[] = [];
  for (const bureau of BUREAU_ORDER) {
    const items = accounts.filter((i) => i.bureau === bureau);
    if (items.length > 0) byBureau.push({ bureau, items });
  }
  // A bureau outside the standard three still gets its group.
  for (const item of accounts) {
    if (!BUREAU_ORDER.includes(item.bureau) && !byBureau.some((g) => g.bureau === item.bureau)) {
      byBureau.push({ bureau: item.bureau, items: accounts.filter((i) => i.bureau === item.bureau) });
    }
  }

  const { assessments: inquiries, warnings: inqWarnings } = assessInquiries(run);
  const { assessments: publicRecords, warnings: prWarnings } = assessPublicRecords(run);

  const summary = run.deliverables.executiveSummary;
  const v2View = buildV2ReportView(run);
  return {
    steps: [...GAME_PLAN_STEP_ORDER],
    auditRunId: run.id,
    auditLabel: run.auditLabel,
    bureausReceived: run.bureausReceived,
    comparisonsNotRun: run.comparisonsNotRun,
    summary: {
      accountsExamined: summary.accountsExamined,
      derogatoryAccounts: summary.derogatoryAccounts,
      collectionAccounts: summary.collectionAccounts,
      chargeOffAccounts: summary.chargeOffAccounts,
      latePaymentAccounts: summary.latePaymentAccounts,
      publicRecords: summary.publicRecords,
      inquiries: summary.inquiries,
      recommendedDelete: summary.recommendedDelete,
      recommendedCorrect: summary.recommendedCorrect,
      needsConfirmation: summary.itemsNeedingDocumentation,
    },
    round1: { identity, byBureau, total: identity.length + accounts.length },
    inquiries,
    publicRecords,
    needsConfirmationCount: summary.itemsNeedingDocumentation,
    warnings: [...inqWarnings, ...prWarnings],
    v2: v2View
      ? { riskScore: v2View.riskScore, riskArithmetic: v2View.riskArithmetic, sequence: v2View.sequence, cycle1: accounts.filter((a) => a.cycle === 1).length, cycle2: accounts.filter((a) => a.cycle === 2).length }
      : null,
  };
}
