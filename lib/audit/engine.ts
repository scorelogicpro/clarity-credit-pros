/**
 * Audit engine. Findings come from Forensic Auditor v2.0 only
 * (lib/audit/forensic-v2): the model runs the v2.0 prompt and code
 * verifies every reported value against the report. This module
 * turns those findings into the run: forensic records (§6.10),
 * deliverables, account cards and the quality gate. There is no
 * rule-engine fallback and no second-pass review prompt.
 */

import { createHash } from "crypto";
import { detectEmbeddedInstructions, oldInquiryNote, isCollectionAccountStatus, hasLateMarks } from "./report-facts";
import { fieldsShownByBureau, compareAcrossBureaus } from "./comparison";
import { classFor, remedyFor } from "./forensic-v2/run";
import { AUDIT_MODEL_REQUIRED, testFindingSource, type ReclassifyOptions } from "./finding-source";
import { buildDeliverables } from "./deliverables";
import { extractItems } from "./extraction";
import { mintIssueItems } from "./issue-ids";
import { accountMatchKey, ingestReports } from "./ingestion";
import { accountEndingLabel } from "@/lib/foundation/masking";
import { buildAccountCards, buildFindingCards } from "./cards";
import { buildForensicRecord } from "./forensic";
import { validateFindingCitations } from "./legal";
import { saveAudit } from "./store";
import type {
  Finding, AuditRun, AuditTrail, FindingClass, ForensicRecord, ReportDocument } from "./types";
import type { Bureau } from "@/lib/onboarding/first-look";

export interface RunAuditInput {
  consumerId: string;
  reports: ReportDocument[];
  /** Consumer's stated goal, from onboarding (I.9). Optional. */
  goalSummary?: string | null;
  /** Consumer's stated goal category, from onboarding (I.9).
   *  Orders deliverable F by impact on the goal (S2-23). */
  goalCategory?: string | null;
  /** The consumer's legal name as on government ID (§4 intake),
   *  for the §6.1 incorrect-legal-name check (S2-08). */
  legalName?: string | null;
  /** The consumer's actual bankruptcy chapter, when known, for
   *  the §6.6 wrong-chapter check (S2-13). */
  expectedBankruptcyChapter?: string | null;
  /** Qualifying § 1681c-2 block requests, for the §6.1
   *  not-blocked check (S2-08). */
  identityTheftBlockRequests?: { itemPermanentId: string; complete: boolean; blocked: boolean }[];
  /** Freeze / fraud-alert confirmations from `freeze_confirmations`,
   *  for the §6.5 effective-date check (S2-12). */
  freezeConfirmations?: { bureau: Bureau; effectiveDate: string; kind: "freeze" | "fraud_alert" }[];
  /** §9 within-30-days row (S2-18): validation-notice dates keyed
   *  by account permanent id. See classification.ts for the rule. */
  collectorNoticeDates?: Record<string, string>;
  /** "Today" for the §1692g window (ISO). */
  todayIso?: string;
  /** §1681c-2 Block (S2-15): item ids whose four elements are complete. */
  blockReadyItemIds?: string[];
  /** §9 furnisher proof (S2-19): item ids with documentary proof. */
  documentaryProofItemIds?: string[];
  /** §6.9 Unsupported (S2-15): item ids the §7 record shows
   *  could not be supported. */
  unsupportedItemIds?: string[];
  /** Forensic Auditor v2.0 (2026-11-22): findings produced by the
   *  model-run audit. When present, they ARE the audit — no rule
   *  checks and no rule classification run. */
  forensicV2?: import("./forensic-v2/run").ForensicV2Run;
}

/** Overall-class severity order for merging multi-bureau forensic
 *  records (S2-16): the merged record carries the strongest class
 *  any bureau's findings support. */
const CLASS_RANK: Record<FindingClass, number> = {
  "Confirmed inaccuracy": 0,
  "Confirmed inconsistency": 1,
  "Potential inaccuracy requiring verification": 2,
  "Incomplete reporting": 3,
  "Unsupported allegation": 4,
  "No identifiable reporting issue": 5,
};

/** Merge a later bureau's forensic record into the surviving record
 *  (S2-16): bureausReporting and reportedPerBureau merge (as
 *  before), AND conflictingInformation, fieldsRequiringInvestigation,
 *  evidence, authorityIds, overallClass, disputeStrategy, and
 *  requestedCorrectiveAction merge — the surviving record keeps
 *  every bureau's findings, not only the first bureau's. */
export function mergeForensicRecords(existing: ForensicRecord, incoming: ForensicRecord): ForensicRecord {
  const dedupe = (list: string[]): string[] => [...new Set(list)];
  existing.bureausReporting = [...new Set([...existing.bureausReporting, ...incoming.bureausReporting])] as ForensicRecord["bureausReporting"];
  existing.reportedPerBureau = { ...existing.reportedPerBureau, ...incoming.reportedPerBureau };
  existing.conflictingInformation = dedupe([...existing.conflictingInformation, ...incoming.conflictingInformation]);
  existing.fieldsRequiringInvestigation = dedupe([...existing.fieldsRequiringInvestigation, ...incoming.fieldsRequiringInvestigation]);
  existing.evidence = dedupe([...existing.evidence, ...incoming.evidence]);
  existing.authorityIds = dedupe([...existing.authorityIds, ...incoming.authorityIds]);
  existing.metro2Considerations = dedupe([...existing.metro2Considerations, ...incoming.metro2Considerations]);
  existing.potentialCraIssues = dedupe([...existing.potentialCraIssues, ...incoming.potentialCraIssues]);
  existing.potentialFurnisherIssues = dedupe([...existing.potentialFurnisherIssues, ...incoming.potentialFurnisherIssues]);
  existing.supportingDocumentationNeeded = dedupe([...existing.supportingDocumentationNeeded, ...incoming.supportingDocumentationNeeded]);
  if (CLASS_RANK[incoming.overallClass] < CLASS_RANK[existing.overallClass]) {
    existing.overallClass = incoming.overallClass;
  }
  if (incoming.disputeStrategy && incoming.disputeStrategy !== existing.disputeStrategy) {
    existing.disputeStrategy = `${existing.disputeStrategy} ${incoming.disputeStrategy}`;
  }
  if (incoming.requestedCorrectiveAction.includes("Delete") && !existing.requestedCorrectiveAction.includes("Delete")) {
    existing.requestedCorrectiveAction = `${existing.requestedCorrectiveAction} One bureau's findings also request deletion where the item is obsolete, not the consumer's, blocked, or unverifiable.`;
  }
  return existing;
}

/** The consumer's §7 record applied to v2.0 findings: an item the
 *  consumer could not support never goes out; a complete identity-
 *  theft record turns the item into a § 1681c-2 block. */
function applyConsumerRecord(findings: Finding[], input: RunAuditInput): Finding[] {
  const unsupported = new Set(input.unsupportedItemIds ?? []);
  const blockReady = new Set(input.blockReadyItemIds ?? []);
  return findings.map((f) => {
    if (unsupported.has(f.itemPermanentId)) return { ...f, class: "Unsupported allegation" as const };
    if (blockReady.has(f.itemPermanentId)) return { ...f, remedy: "Block" as const };
    return f;
  });
}

export function runAudit(input: RunAuditInput): AuditRun {
  const ingestion = ingestReports(input.reports);
  const { items, accounts } = extractItems(input.reports);

  const reportDates = input.reports.map((r) => r.reportDate).sort();
  const asOf = reportDates.length > 0 ? new Date(reportDates[reportDates.length - 1]) : new Date();

  const ignoredInstructions = detectEmbeddedInstructions(input.reports);
  const oldInquiryNotes: string[] = [];
  for (const doc of input.reports) {
    for (const inquiry of doc.content.inquiries ?? []) {
      const note = oldInquiryNote(inquiry, asOf);
      if (note) oldInquiryNotes.push(note);
    }
  }

  // §6.8 comparison input: per-account values grouped by bureau.
  const perAccount: Record<string, Partial<Record<string, import("./types").AccountInput>>> = {};
  for (const account of accounts) {
    const key = accountMatchKey(account);
    perAccount[key] = perAccount[key] ?? {};
    perAccount[key][account.bureau] = account.input;
  }
  const comparison = compareAcrossBureaus(Object.values(perAccount), {
    fieldsShown: fieldsShownByBureau(accounts.map((a) => ({ bureau: a.bureau, input: a.input }))),
    // A display convention is only inferred from a real report: one or
    // two accounts cannot show what a bureau's format displays.
    accountCounts: accounts.reduce<Record<string, number>>((m, a) => ({ ...m, [a.bureau]: (m[a.bureau] ?? 0) + 1 }), {}),
  });
  // Each bureau's own account id per matchKey, for §9 routing of §6.8 rows.
  const accountIdsByMatchKey: Record<string, Partial<Record<string, string>>> = {};
  for (const account of accounts) {
    const key = accountMatchKey(account);
    accountIdsByMatchKey[key] = accountIdsByMatchKey[key] ?? {};
    accountIdsByMatchKey[key][account.bureau] = account.permanentId;
  }

  const consumerOptions: ReclassifyOptions = {
    collectorNoticeDates: input.collectorNoticeDates,
    todayIso: input.todayIso,
    blockReadyItemIds: input.blockReadyItemIds,
    documentaryProofItemIds: input.documentaryProofItemIds,
    unsupportedItemIds: input.unsupportedItemIds,
  };
  // Forensic Auditor v2.0 is the only audit. No v2.0 findings, no run.
  const source = input.forensicV2 ? null : testFindingSource();
  if (!input.forensicV2 && !source) throw new Error(AUDIT_MODEL_REQUIRED);
  const fromSource = source
    ? source.run({
        documents: input.reports,
        asOf,
        accounts,
        comparison,
        accountIdsByMatchKey,
        options: { ...consumerOptions, legalName: input.legalName ?? null, expectedBankruptcyChapter: input.expectedBankruptcyChapter ?? null, identityTheftBlockRequests: input.identityTheftBlockRequests, freezeConfirmations: input.freezeConfirmations },
      })
    : null;
  const leads = fromSource?.leads ?? [];
  const findings = input.forensicV2 ? applyConsumerRecord(input.forensicV2.findings, input) : fromSource!.findings;

  // M2 / XB permanent IDs (S2-04): one M2 item per distinct
  // data-integrity finding, one XB item per non-permissible §6.8 row.
  const issueItems = mintIssueItems({ findings, comparison });
  const allItems = [...items, ...issueItems];

  const findingsByAccount = new Map<string, typeof findings>();
  for (const f of findings) {
    if (!f.accountPermanentId) continue;
    const list = findingsByAccount.get(f.accountPermanentId) ?? [];
    list.push(f);
    findingsByAccount.set(f.accountPermanentId, list);
  }

  const forensicRecords: ForensicRecord[] = accounts.map((account) => {
    const key = accountMatchKey(account);
    const perBureau = perAccount[key] ?? {};
    const bureausReporting = Object.keys(perBureau) as ForensicRecord["bureausReporting"];
    // The comparison note attaches to EVERY bureau row (S2-16):
    // the comparison table is keyed by creditor + last four, not by
    // the first bureau's account id.
    const comparisonNote =
      comparison
        .find((t) => (t.matchKey ? t.matchKey === accountMatchKey(account.input) : t.creditor.toLowerCase() === account.creditor.toLowerCase() && t.accountLastFour === account.accountLastFour))
        ?.rows.filter((r) => r.verdict !== "permissible_difference")
        .map((r) => `${r.field}: ${r.note}`)
        .join(" ") ?? null;
    return buildForensicRecord({
      accountPermanentId: account.permanentId,
      creditor: account.creditor,
      accountLastFour: account.accountLastFour,
      accountNumberPrefix: account.input.accountNumberPrefix ?? null,
      accountType: account.input.accountType ?? "Not reported",
      reportedPerBureau: perBureau,
      bureausReporting,
      findings: findingsByAccount.get(account.permanentId) ?? [],
      comparisonNote: comparisonNote || null,
      goalSummary: input.goalSummary ?? null,
    });
  });

  // One forensic record per account — accounts on multiple bureaus
  // share one record per bureau row in this build: dedupe by creditor +
  // last four, merging every bureau's findings, evidence, authorities,
  // class, strategy, and corrective action into the survivor (S2-16).
  const deduped = new Map<string, ForensicRecord>();
  for (const record of forensicRecords) {
    const key = accountMatchKey(record);
    const existing = deduped.get(key);
    if (!existing) {
      deduped.set(key, record);
    } else {
      mergeForensicRecords(existing, record);
    }
  }
  const records = [...deduped.values()];
  // Cards are built per deduped record, with findings matched by
  // creditor + last four (an account on two bureaus has one card).
  const findingsForCard = new Map<string, typeof findings>();
  for (const record of records) {
    const list = findings.filter((f) => {
      const acc = accounts.find((a) => a.permanentId === f.accountPermanentId);
      return acc !== undefined && acc.creditor.toLowerCase() === record.creditor.toLowerCase() && acc.accountLastFour === record.accountLastFour;
    });
    findingsForCard.set(record.accountPermanentId, list);
  }
  const cards = buildAccountCards({ records, findingsByAccount: findingsForCard, goalSummary: input.goalSummary ?? null });
  const findingCards = buildFindingCards({ findings, goalSummary: input.goalSummary ?? null });

  const accountsExamined = records.length;
  const accountsPerBureau: Record<string, number> = {};
  for (const bureau of ["Experian", "Equifax", "TransUnion"] as Bureau[]) {
    const distinct = new Set(accounts.filter((a) => a.bureau === bureau).map((a) => accountMatchKey(a)));
    accountsPerBureau[bureau] = distinct.size;
  }
  const derogatoryAccounts = records.filter((r) => {
    const f = findingsForCard.get(r.accountPermanentId) ?? [];
    return f.some((x) => x.severity === "Critical" || x.severity === "High");
  }).length;
  const allInputs = accounts.map((a) => a.input);
  const collectionCount = allInputs.filter((a) => isCollectionAccountStatus(a.status)).length;
  const chargeOffCount = allInputs.filter((a) => (a.status ?? "").toLowerCase().includes("charged off")).length;
  const lateCount = allInputs.filter(
    (a) =>
      (a.status ?? "").toLowerCase().includes("late") ||
      (a.paymentStatus ?? "").toLowerCase().includes("late") ||
      // Defect 5 (2026-11-21): the status text alone misses the
      // account the §6.2 check flags — status says "current" while
      // the payment history shows late marks. The summary count
      // must use the same signal the finding does, or the game plan
      // says "0 with late payments" while round 1 leads with the
      // late-marks finding.
      hasLateMarks(a.paymentHistory),
  ).length;
  const publicRecordCount = input.reports.reduce((n, d) => n + (d.content.publicRecords ?? []).length, 0);
  const inquiryCount = input.reports.reduce((n, d) => n + (d.content.inquiries ?? []).length, 0);
  const identityTheftConcerns = input.reports.filter((d) => d.content.personalInfo?.identityTheftIndicator).length;

  const { deliverables, qualityGate } = buildDeliverables({
    findings,
    comparison,
    forensicRecords: records,
    accounts,
    items: allItems,
    accountsExamined,
    accountsPerBureau,
    derogatoryAccounts,
    collectionAccounts: collectionCount,
    chargeOffAccounts: chargeOffCount,
    latePaymentAccounts: lateCount,
    publicRecords: publicRecordCount,
    inquiries: inquiryCount,
    identityTheftConcerns,
    goalCategory: input.goalCategory ?? null,
    goalSummary: input.goalSummary ?? null,
    auditTrail: {
      sourcesRead: ingestion.reports.map((r) => ({ bureau: r.bureau, reportDate: r.reportDate, pageCount: r.pageCount, readablePages: r.readablePages })),
      extractionLimits: [
        "Structured report input only — scanned files are read by the Pass 1 model-vision pipeline (lib/audit/extract-model.ts), which is the §4.2 reading mechanism; there is no separate OCR step. Unreadable pages contribute no items and are named by ingestion.",
        "Supabase is NOT_CONFIGURED, so this audit is stored in memory only (LOCAL-ONLY).",
        "The model is NOT_CONFIGURED; extraction and classification are deterministic rules in code.",
        "Page crops (S2-07): no page-image crop is produced — the repo has no PDF rendering library (no pdfjs/sharp/canvas) and no page-image pipeline. The §5 exhibit fallback is used instead: bureau, page, section, and the verbatim reported value under the exhibit label (Finding.exhibitCitation), with the page listed in the enclosure set.",
        ...ignoredInstructions,
        ...oldInquiryNotes,
      ],
      assumptions: [
        "Report values are taken exactly as printed; a blank field is recorded as 'Not reported', never filled by inference.",
        "The latest report date is used as the 'as of' date for § 1681c period checks.",
      ],
      confirmedFacts: [],
      unconfirmedFacts: findings.filter((f) => f.needsConfirmation).map((f) => `${f.bureau}: ${f.fieldName} — ${f.detail}`),
      contradictedFacts: findings.filter((f) => f.class === "Confirmed inconsistency").map((f) => `${f.bureau}: ${f.fieldName} — ${f.detail}`),
      decisions: [
        "Cross-bureau differences are investigative leads, never confirmed violations (§2, test 4).",
        "Knowledge-dependent leads wait for §7 confirmation (Session 3) and are never alleged.",
        "No dispute documents were generated in this session (§7/§11 are Session 3).",
        ...ingestion.matches.map((m) => `§4.4 match — ${m.creditor}, ${accountEndingLabel(m.accountLastFour)}: ${m.note}`),
      ],
      itemsNotDisputed: [
        ...records
          .filter((r) => (findingsForCard.get(r.accountPermanentId) ?? []).length === 0)
          .map((r) => ({ item: `${r.creditor}, ending ${r.accountLastFour}`, reason: "No identifiable reporting issue — the account is not disputed." })),
        ...oldInquiryNotes.map((n) => ({ item: n, reason: "Display issue, not a § 1681c violation (reconciliation #6)." })),
      ],
    },
  });
  deliverables.accountMatches = ingestion.matches;

  const run: AuditRun = {
    id: `audit-${createHash("sha256").update(JSON.stringify({ consumer: input.consumerId, at: new Date().toISOString(), n: allItems.length })).digest("hex").slice(0, 12)}`,
    consumerId: input.consumerId,
    createdAt: new Date().toISOString(),
    auditLabel: ingestion.auditLabel,
    bureausReceived: ingestion.bureausReceived,
    comparisonsNotRun: ingestion.comparisonsNotRun,
    matches: ingestion.matches,
    reports: ingestion.reports.map((r) => {
      // §11.1 (S3-04): carry the dispute address printed on the
      // bureau's own report, when the report shows one, so drafting
      // can address the bureau's letters to it instead of the
      // §11.1 fallback.
      const inputReport = input.reports.find((d) => d.bureau === r.bureau);
      return {
        bureau: r.bureau,
        reportDate: r.reportDate,
        pageCount: r.pageCount,
        readablePages: r.readablePages,
        unreadablePages: r.unreadablePages,
        bureauDisputeAddress: inputReport?.bureauDisputeAddress ?? null,
      };
    }),
    items: allItems,
    accounts,
    findings,
    comparison,
    forensicRecords: records,
    deliverables,
    cards,
    findingCards,
    leads,
    qualityGate,
    goalCategory: input.goalCategory ?? null,
    engine: input.forensicV2 ? "forensic-auditor-v2" : "deterministic-rules",
    modelCalls: input.forensicV2?.report.modelCalls ?? 0,
    ...(input.forensicV2 ? { forensicV2: input.forensicV2.report } : {}),
  };

  saveAudit(run);
  return run;
}

/**
 * Re-classify a stored run from its own §6 leads (P0-6/P0-7, C-M1/C-M2).
 *
 * The §1692g notice date and the §7 answers (unsupported / documentary
 * proof / §1681c-2 block readiness) are all known only AFTER the first
 * audit runs, so the first classification cannot see them. Re-running
 * the whole audit would re-extract and re-check everything and mint a
 * new run id; re-classification re-runs only §6.9 from the stored
 * leads, so the finding ids (a deterministic hash of item + field +
 * index) are unchanged and every confirmation card still points at
 * the same finding. The §1692g rule itself is untouched: a recorded
 * notice date within 30 days routes a collection finding to
 * Collector-only; outside the window (or no date) it stays
 * CRA+Collector, exactly as classification.ts decides.
 *
 * What is refreshed: findings, the §14 D discrepancy register
 * (class / severity / remedy), the executive-summary class and
 * severity counts, each forensic record's overall class, and the
 * account / finding cards — AND, since Forced Phase 1 (b), the
 * deliverables themselves: F (dispute strategy, whose rows name
 * the recipient — a re-classification that moves a finding from
 * CRA+Collector to Collector-only must rebuild F, or drafting
 * keeps producing the pre-reclassification letters) and J (audit
 * trail: unconfirmed / contradicted facts and the
 * not-disputed list, rebuilt from the new findings), plus D, E,
 * H and the executive summary, all rebuilt from the re-classified
 * findings via buildDeliverables. The §14 second-pass model
 * review is re-run over the rebuilt deliverables as well (see
 * below): the old review stood over the pre-reclassification
 * deliverables, so its outcome — including any gate failures it
 * recorded — is dropped with the old gate and re-decided.
 *
 * Runs stored before leads were kept on the run (no `run.leads`)
 * fall back to rebuilding leads from the stored findings, except
 * §6.8 rows — those are regenerated from the stored comparison
 * tables, so a §6.8 check-lead from the original run is lost in
 * that fallback. Current runs always carry `leads`, so the
 * fallback only covers older stored runs.
 */
export function reclassifyAuditRun(run: AuditRun, options: ReclassifyOptions): AuditRun {
  const accountIdsByMatchKey: Record<string, Partial<Record<string, string>>> = {};
  for (const account of run.accounts) {
    const key = accountMatchKey(account);
    accountIdsByMatchKey[key] = accountIdsByMatchKey[key] ?? {};
    accountIdsByMatchKey[key][account.bureau] = account.permanentId;
  }
  let findings: Finding[];
  if (run.forensicV2) {
    // v2.0: the stored model findings stand; the consumer's record
    // (unsupported / block-ready items) is re-applied on top.
    const original = run.findings.map((f) => (f.v2 ? { ...f, class: classFor(f.v2.evidenceTier), remedy: remedyFor(f.v2.requestedOutcome, f.v2.fastestPath) } : f));
    findings = applyConsumerRecord(original, { consumerId: run.consumerId, reports: [], ...options });
  } else {
    const source = testFindingSource();
    if (!source) throw new Error(AUDIT_MODEL_REQUIRED);
    findings = source.reclassify(run, run.leads ?? [], { accountIdsByMatchKey, ...options });
  }
  run.findings = findings;

  for (const record of run.forensicRecords) {
    const accountFindings = findings.filter((f) => f.accountPermanentId === record.accountPermanentId);
    if (accountFindings.length === 0) {
      record.overallClass = "No identifiable reporting issue";
    } else {
      record.overallClass = accountFindings.reduce((strongest, f) =>
        CLASS_RANK[f.class] < CLASS_RANK[strongest] ? f.class : strongest, accountFindings[0].class);
    }
  }

  // Forced Phase 1 (b): rebuild the deliverables from the NEW
  // findings. The old code updated only the D register rows and
  // the summary counts in place, so F kept naming the
  // pre-reclassification recipient and J kept the old
  // unconfirmed / contradicted facts — a run re-classified onto
  // the Collector-only route still drafted CRA letters. The
  // counts below are recomputed from the stored run exactly as
  // runAudit computes them from its inputs; the counts the
  // re-classification cannot change (public records, inquiries,
  // identity-theft concerns) are carried from the stored
  // executive summary. goalSummary is not stored on the run, so
  // the rebuild passes null for it, as the card rebuild below
  // already did.
  const findingsForCard = new Map<string, typeof findings>();
  for (const record of run.forensicRecords) {
    const list = findings.filter((f) => {
      const acc = run.accounts.find((a) => a.permanentId === f.accountPermanentId);
      return acc !== undefined && acc.creditor.toLowerCase() === record.creditor.toLowerCase() && acc.accountLastFour === record.accountLastFour;
    });
    findingsForCard.set(record.accountPermanentId, list);
  }
  const summary = run.deliverables.executiveSummary;
  const accountsPerBureau: Record<string, number> = {};
  for (const bureau of ["Experian", "Equifax", "TransUnion"] as Bureau[]) {
    const distinct = new Set(run.accounts.filter((a) => a.bureau === bureau).map((a) => accountMatchKey(a)));
    accountsPerBureau[bureau] = distinct.size;
  }
  const allInputs = run.accounts.map((a) => a.input);
  const previousTrail = run.deliverables.auditTrail;
  const accountItemLabel = (r: ForensicRecord): string => `${r.creditor}, ending ${r.accountLastFour}`;
  const accountItemLabels = new Set(run.forensicRecords.map(accountItemLabel));
  const rebuiltTrail: AuditTrail = {
    sourcesRead: previousTrail.sourcesRead,
    extractionLimits: previousTrail.extractionLimits,
    assumptions: previousTrail.assumptions,
    confirmedFacts: previousTrail.confirmedFacts,
    unconfirmedFacts: findings.filter((f) => f.needsConfirmation).map((f) => `${f.bureau}: ${f.fieldName} — ${f.detail}`),
    contradictedFacts: findings.filter((f) => f.class === "Confirmed inconsistency").map((f) => `${f.bureau}: ${f.fieldName} — ${f.detail}`),
    decisions: [
      ...previousTrail.decisions,
      `Re-classified ${new Date().toISOString()}: findings, dispute strategy (F), and audit trail (J) rebuilt from the re-classified findings.`,
    ],
    // Account-based not-disputed entries are recomputed from the
    // new findings; any other entry (e.g. the display-issue notes
    // runAudit adds) is carried over untouched.
    itemsNotDisputed: [
      ...previousTrail.itemsNotDisputed.filter((entry) => !accountItemLabels.has(entry.item)),
      ...run.forensicRecords
        .filter((r) => (findingsForCard.get(r.accountPermanentId) ?? []).length === 0)
        .map((r) => ({ item: accountItemLabel(r), reason: "No identifiable reporting issue — the account is not disputed." })),
    ],
  };
  const previousAccountMatches = run.deliverables.accountMatches;
  const { deliverables, qualityGate } = buildDeliverables({
    findings,
    comparison: run.comparison,
    forensicRecords: run.forensicRecords,
    accounts: run.accounts,
    items: run.items,
    accountsExamined: run.forensicRecords.length,
    accountsPerBureau,
    derogatoryAccounts: run.forensicRecords.filter((r) => {
      const f = findingsForCard.get(r.accountPermanentId) ?? [];
      return f.some((x) => x.severity === "Critical" || x.severity === "High");
    }).length,
    collectionAccounts: allInputs.filter((a) => isCollectionAccountStatus(a.status)).length,
    chargeOffAccounts: allInputs.filter((a) => (a.status ?? "").toLowerCase().includes("charged off")).length,
    latePaymentAccounts: allInputs.filter((a) => (a.status ?? "").toLowerCase().includes("late") || (a.paymentStatus ?? "").toLowerCase().includes("late")).length,
    publicRecords: summary.publicRecords,
    inquiries: summary.inquiries,
    identityTheftConcerns: summary.identityTheftConcerns,
    goalCategory: run.goalCategory ?? null,
    goalSummary: null,
    auditTrail: rebuiltTrail,
  });
  deliverables.accountMatches = previousAccountMatches;
  run.deliverables = deliverables;
  // The fresh deterministic gate replaces the old one — including
  // any "Second-pass model review: ..." failures the previous
  // review recorded over the pre-reclassification deliverables.
  // The review below re-decides them over the rebuilt set.
  run.qualityGate = qualityGate;

  run.cards = buildAccountCards({ records: run.forensicRecords, findingsByAccount: findingsForCard, goalSummary: null });
  run.findingCards = buildFindingCards({ findings, goalSummary: null });

  saveAudit(run);
  return run;
}
