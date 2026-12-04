/**
 * Audit store — Master Prompt I.6 (audit/dispute tables), I.5.
 *
 * Persistence is Postgres (Supabase) with an in-memory fallback.
 * saveAudit mirrors one AuditRun into its typed tables — audit_runs,
 * credit_reports, report_pages, report_items, account_bureau_values,
 * findings, finding_exhibits, audit_deliverables, audit_account_cards
 * — plus a whole-run snapshot row. When Supabase is not configured
 * the mirror is a no-op and this store behaves exactly as the
 * Session 2 in-memory store. Nothing here is presented as persisted
 * to a database unless the repository reports postgres mode.
 *
 * Typed-row notes:
 * - audit_runs / audit_deliverables / audit_account_cards use text
 *   ids (the app's `audit-…` run id), so typed rows alone can
 *   rebuild a run's structure.
 * - credit_reports has no report_number on the run (report numbers
 *   live in the onboarding upload records); report_number is null.
 * - report_pages rows are rebuilt from the run's page counts and
 *   unreadable-page lists (page text was never stored on the run).
 * - account_bureau_values holds one row per scalar AccountInput
 *   field (paymentHistory is a nested object and lives in the
 *   snapshot only); numbers and booleans are stringified and
 *   coerced back on hydration.
 * - findings rows hold 8 of the ~20 Finding fields; the rest
 *   (detail, confidence, remedy, corrected value, needs-confirmation)
 *   live in the snapshot, and are recovered from deliverable D
 *   (the discrepancy register) when the snapshot is missing.
 */

import type { AuditRun, ExtractedAccount, ExtractedItem, Finding } from "./types";
import { mirrorDelete, mirrorSnapshot, mirrorUpsert } from "@/lib/integrations/supabase-client";
import { consumerUuid, uuidFor } from "@/lib/foundation/uuid";

const audits = new Map<string, AuditRun>();

export function saveAudit(run: AuditRun): void {
  audits.set(run.id, run);
  mirrorAudit(run);
}

export function getAudit(id: string): AuditRun | undefined {
  return audits.get(id);
}

export function listAudits(): AuditRun[] {
  return [...audits.values()];
}

export function clearAudits(): void {
  audits.clear();
}

/**
 * Erasure (Forced Phase 1 (a)): delete every audit run for one
 * consumer, in memory and in Postgres. Returns the deleted runs
 * (the erasure flow needs their finding ids to scope the
 * dependent documents records). Mirror-column notes, from
 * mirrorAudit above: audit_runs carries consumer_id as the app
 * id; the per-report / per-item / per-finding tables carry it as
 * the consumer uuid; audit_deliverables and audit_account_cards
 * carry no consumer_id at all, so they are deleted per run id.
 * The whole-run snapshots carry consumer_id as the app id.
 */
export function deleteAuditsForConsumer(consumerId: string): AuditRun[] {
  const doomed = [...audits.values()].filter((r) => r.consumerId === consumerId);
  for (const run of doomed) audits.delete(run.id);
  if (doomed.length === 0) return [];
  const uuid = consumerUuid(consumerId);
  mirrorDelete("audit_runs", "consumer_id", consumerId);
  // consumerUuid is null only for an empty id; the uuid-keyed
  // tables hold no row for one, so skip them then.
  if (uuid !== null) {
    for (const table of [
      "credit_reports",
      "report_pages",
      "report_items",
      "account_bureau_values",
      "findings",
      "finding_exhibits",
    ]) {
      mirrorDelete(table, "consumer_id", uuid);
    }
  }
  for (const run of doomed) {
    mirrorDelete("audit_deliverables", "audit_run_id", run.id);
    mirrorDelete("audit_account_cards", "audit_run_id", run.id);
  }
  mirrorDelete("record_snapshots", "consumer_id", consumerId);
  return doomed;
}

// ---------------------------------------------------------------------------
// Mirror
// ---------------------------------------------------------------------------

const DELIVERABLE_KEYS = ["A", "B", "C", "D", "E", "F", "H", "J"] as const;
type DeliverableKey = (typeof DELIVERABLE_KEYS)[number];

function deliverableContent(run: AuditRun, key: DeliverableKey): unknown {
  switch (key) {
    case "A":
      return run.deliverables.executiveSummary;
    case "B":
      return run.deliverables.comparison;
    case "C":
      return run.deliverables.forensicRecords;
    case "D":
      return run.deliverables.discrepancyRegister;
    case "E":
      return run.deliverables.legalAnalysis;
    case "F":
      return run.deliverables.disputeStrategy;
    case "H":
      return run.deliverables.documentationChecklist;
    case "J":
      return run.deliverables.auditTrail;
  }
}

/** AccountInput scalar fields mirrored into account_bureau_values. */
const ACCOUNT_VALUE_FIELDS = [
  "creditor",
  "originalCreditor",
  "accountLastFour",
  "accountNumberPrefix",
  "accountNumberTag",
  "accountNumberDisplay",
  "matchGroup",
  "accountType",
  "portfolioType",
  "responsibility",
  "status",
  "paymentStatus",
  "paymentRating",
  "balance",
  "originalBalance",
  "highCredit",
  "creditLimit",
  "scheduledPayment",
  "pastDue",
  "chargeOffAmount",
  "dateOpened",
  "dateClosed",
  "dateOfLastPayment",
  "dofd",
  "chargeOffDate",
  "dateReported",
  "estimatedRemovalDate",
  "remarks",
  "specialComment",
  "complianceConditionCode",
  "disputeNotation",
  "ownership",
  "dischargedDate",
  "placementDate",
  "notes",
] as const;

function mirrorAudit(run: AuditRun): void {
  const consumer = consumerUuid(run.consumerId);
  // Run row first (deliverables / cards reference it).
  mirrorUpsert("audit_runs", {
    id: run.id,
    app_id: run.id,
    consumer_id: run.consumerId,
    created_at: run.createdAt,
    audit_label: run.auditLabel,
    bureaus_received: run.bureausReceived,
    comparisons_not_run: run.comparisonsNotRun,
    quality_gate_passed: run.qualityGate.passed,
    quality_gate_failures: run.qualityGate.failures,
    engine: run.engine,
    model_calls: run.modelCalls,
  });
  // Reports + pages (pages rebuilt from counts / unreadable lists).
  for (const report of run.reports) {
    const reportRowId = uuidFor("credit_reports", `${run.id}:${report.bureau}`);
    const readable = report.pageCount - report.unreadablePages.length;
    mirrorUpsert("credit_reports", {
      id: reportRowId,
      app_id: `${run.id}:${report.bureau}`,
      consumer_id: consumer,
      bureau: report.bureau,
      report_date: report.reportDate,
      report_number: null,
      page_count: report.pageCount,
      readability: readable >= report.pageCount ? "readable" : readable > 0 ? "partial" : "illegible",
    });
    for (let page = 1; page <= report.pageCount; page += 1) {
      mirrorUpsert("report_pages", {
        id: uuidFor("report_pages", `${run.id}:${report.bureau}:${page}`),
        app_id: `${run.id}:${report.bureau}:${page}`,
        report_id: reportRowId,
        consumer_id: consumer,
        page_number: page,
        readable: !report.unreadablePages.includes(page),
      });
    }
  }
  // Items.
  for (const item of run.items) {
    mirrorUpsert("report_items", {
      id: uuidFor("report_items", item.permanentId),
      app_id: item.permanentId,
      consumer_id: consumer,
      report_id: uuidFor("credit_reports", `${run.id}:${item.bureau}`),
      permanent_id: item.permanentId,
      item_type: item.itemType,
      bureau: item.bureau,
      page_number: item.pageNumber,
      field_name: item.fieldName,
      reported_value: item.reportedValue,
      source_label: item.sourceLabel,
      confirmation_state: item.confirmationState,
    });
  }
  // Per-bureau account values (scalar fields only).
  for (const account of run.accounts) {
    for (const field of ACCOUNT_VALUE_FIELDS) {
      const value = (account.input as unknown as Record<string, unknown>)[field];
      if (value === null || value === undefined) continue;
      mirrorUpsert("account_bureau_values", {
        id: uuidFor("account_bureau_values", `${account.permanentId}:${account.bureau}:${field}`),
        app_id: `${account.permanentId}:${account.bureau}:${field}`,
        consumer_id: consumer,
        account_permanent_id: account.permanentId,
        bureau: account.bureau,
        field_name: field,
        reported_value: String(value),
      });
    }
  }
  // Findings + exhibits.
  for (const finding of run.findings) {
    const findingRowId = uuidFor("findings", finding.id);
    mirrorUpsert("findings", {
      id: findingRowId,
      app_id: finding.id,
      consumer_id: consumer,
      item_permanent_id: finding.itemPermanentId,
      account_permanent_id: finding.accountPermanentId,
      field_name: finding.fieldName,
      reported_value: finding.reportedValue,
      classification: finding.class,
      severity: finding.severity,
      authority_id: finding.authorityIds[0] ?? null,
    });
    mirrorUpsert("finding_exhibits", {
      id: uuidFor("finding_exhibits", `${finding.id}:exhibit`),
      app_id: `${finding.id}:exhibit`,
      finding_id: findingRowId,
      consumer_id: consumer,
      exhibit_ref: finding.exhibit,
    });
  }
  // Deliverables + account cards.
  for (const key of DELIVERABLE_KEYS) {
    mirrorUpsert("audit_deliverables", {
      id: uuidFor("audit_deliverables", `${run.id}:${key}`),
      app_id: `${run.id}:${key}`,
      audit_run_id: run.id,
      deliverable: key,
      content: deliverableContent(run, key),
    });
  }
  for (const card of run.cards) {
    mirrorUpsert("audit_account_cards", {
      id: uuidFor("audit_account_cards", `${run.id}:${card.accountPermanentId}`),
      app_id: `${run.id}:${card.accountPermanentId}`,
      audit_run_id: run.id,
      account_permanent_id: card.accountPermanentId,
      forensic_record_id: card.forensicRecordId,
      card_group: card.group,
      creditor: card.creditor,
      account_type: card.accountType,
      account_last_four: card.accountLastFour,
      bureaus_reporting: card.bureausReporting,
      reported_line: card.reportedLine,
      does_not_line_up_line: card.doesNotLineUpLine,
      asking_for_line: card.askingForLine,
      why_it_matters_line: card.whyItMattersLine,
      status: card.status,
      your_move: card.yourMove,
    });
  }
  mirrorSnapshot("audit_runs", run.id, run.consumerId, run);
}

// ---------------------------------------------------------------------------
// Hydration. Snapshots (loaded last) replace the typed reconstruction
// with the whole run. The typed reconstruction below is the fallback
// when a snapshot is missing: it rebuilds the run's structure from
// the typed tables. Findings recover class / severity / confidence /
// remedy from deliverable D (the discrepancy register); fields the
// typed tables never held (finding detail beyond the D narrative,
// corrected values, needs-confirmation) fall back to neutral values
// and are documented in SUPABASE-DATA-LAYER-REPORT.md.
// ---------------------------------------------------------------------------

const NUMERIC_ACCOUNT_FIELDS = new Set([
  "balance",
  "originalBalance",
  "highCredit",
  "creditLimit",
  "scheduledPayment",
  "pastDue",
  "chargeOffAmount",
]);
const BOOLEAN_ACCOUNT_FIELDS = new Set(["disputeNotation"]);

function shellRun(id: string, consumerId: string, createdAt: string): AuditRun {
  return {
    id,
    consumerId,
    createdAt,
    auditLabel: "PARTIAL",
    bureausReceived: [],
    comparisonsNotRun: [],
    matches: [],
    reports: [],
    items: [],
    accounts: [],
    findings: [],
    comparison: [],
    forensicRecords: [],
    deliverables: {
      executiveSummary: {
        accountsExamined: 0,
        accountsPerBureau: {},
        derogatoryAccounts: 0,
        collectionAccounts: 0,
        chargeOffAccounts: 0,
        latePaymentAccounts: 0,
        publicRecords: 0,
        inquiries: 0,
        findingsByClass: {},
        findingsBySeverity: {},
        crossBureauDiscrepancies: 0,
        identityTheftConcerns: 0,
        itemsNeedingDocumentation: 0,
        findingsPerBureau: {},
        recommendedDelete: 0,
        recommendedCorrect: 0,
      },
      comparison: [],
      sectionComparisons: [],
      forensicRecords: [],
      discrepancyRegister: [],
      legalAnalysis: [],
      disputeStrategy: [],
      documentationChecklist: [],
      documentationChecklistByDocument: [],
      auditTrail: {
        sourcesRead: [],
        extractionLimits: [],
        assumptions: [],
        confirmedFacts: [],
        unconfirmedFacts: [],
        contradictedFacts: [],
        decisions: [],
        itemsNotDisputed: [],
      },
    },
    cards: [],
    findingCards: [],
    qualityGate: { passed: false, failures: [] },
    engine: "deterministic-rules",
    modelCalls: 0,
  };
}

/** Staged typed data, keyed by run id, while the tables load. */
const stagedReports = new Map<string, Map<string, { bureau: string; reportDate: string; pageCount: number; pages: Map<number, boolean> }>>();
const stagedItems = new Map<string, ExtractedItem[]>();
const stagedAccountValues = new Map<string, Map<string, Record<string, string>>>();
const stagedFindings = new Map<string, Map<string, Partial<Finding> & { id: string }>>();
const stagedExhibits = new Map<string, string>();
const stagedDeliverables = new Map<string, Partial<Record<DeliverableKey, unknown>>>();
const stagedCards = new Map<string, AuditRun["cards"]>();

function staged<T>(map: Map<string, T>, key: string, init: () => T): T {
  const existing = map.get(key);
  if (existing) return existing;
  const created = init();
  map.set(key, created);
  return created;
}

export function __hydrateFromRows(table: string, rows: Record<string, unknown>[]): void {
  switch (table) {
    case "audit_runs": {
      for (const row of rows) {
        const id = row.id as string | undefined;
        if (!id || audits.has(id)) continue;
        const run = shellRun(id, (row.consumer_id as string) ?? "", (row.created_at as string) ?? new Date().toISOString());
        run.auditLabel = (row.audit_label as AuditRun["auditLabel"]) ?? "PARTIAL";
        run.bureausReceived = Array.isArray(row.bureaus_received) ? (row.bureaus_received as AuditRun["bureausReceived"]) : [];
        run.comparisonsNotRun = Array.isArray(row.comparisons_not_run) ? (row.comparisons_not_run as string[]) : [];
        run.qualityGate = {
          passed: row.quality_gate_passed === true,
          failures: Array.isArray(row.quality_gate_failures) ? (row.quality_gate_failures as string[]) : [],
        };
        run.engine = (row.engine as AuditRun["engine"]) ?? "deterministic-rules";
        run.modelCalls = typeof row.model_calls === "number" ? (row.model_calls as 0) : 0;
        audits.set(id, run);
      }
      break;
    }
    case "credit_reports": {
      for (const row of rows) {
        const appId = row.app_id as string | undefined;
        if (!appId) continue;
        const [runId, bureau] = appId.split(":");
        const run = audits.get(runId);
        if (!run) continue;
        const reports = staged(stagedReports, runId, () => new Map());
        reports.set(bureau, {
          bureau,
          reportDate: (row.report_date as string) ?? "",
          pageCount: typeof row.page_count === "number" ? row.page_count : 0,
          pages: new Map(),
        });
      }
      break;
    }
    case "report_pages": {
      for (const row of rows) {
        const appId = row.app_id as string | undefined;
        if (!appId) continue;
        const parts = appId.split(":");
        const runId = parts[0];
        const bureau = parts[1];
        const pageNumber = typeof row.page_number === "number" ? row.page_number : 0;
        const reports = stagedReports.get(runId);
        const report = reports?.get(bureau);
        if (report) report.pages.set(pageNumber, row.readable === true);
      }
      break;
    }
    case "report_items": {
      for (const row of rows) {
        const item: ExtractedItem = {
          permanentId: (row.permanent_id as string) ?? "",
          itemType: (row.item_type as ExtractedItem["itemType"]) ?? "AC",
          bureau: (row.bureau as ExtractedItem["bureau"]) ?? "Experian",
          pageNumber: typeof row.page_number === "number" ? row.page_number : 0,
          // The items table carries no page-attribution column; a
          // hydrated item defaults to document-level attribution
          // (pageKnown false) — the full snapshot holds the real value.
          pageKnown: false,
          fieldName: (row.field_name as string) ?? "",
          reportedValue: (row.reported_value as string) ?? "",
          sourceLabel: (row.source_label as ExtractedItem["sourceLabel"]) ?? "REPORT-SHOWN",
          confirmationState: (row.confirmation_state as ExtractedItem["confirmationState"]) ?? "UNCONFIRMED",
        };
        // Attach by report: the report_id uuid is deterministic from
        // run id + bureau, so match it against staged reports.
        const reportRowId = row.report_id as string | undefined;
        if (!reportRowId) continue;
        for (const [runId, reports] of stagedReports) {
          for (const [bureau] of reports) {
            if (uuidFor("credit_reports", `${runId}:${bureau}`) === reportRowId) {
              const list = staged(stagedItems, runId, () => []);
              if (!list.some((i) => i.permanentId === item.permanentId && i.fieldName === item.fieldName)) {
                list.push(item);
              }
            }
          }
        }
      }
      break;
    }
    case "account_bureau_values": {
      for (const row of rows) {
        const accountPermanentId = row.account_permanent_id as string | undefined;
        const bureau = row.bureau as string | undefined;
        const field = row.field_name as string | undefined;
        const value = row.reported_value as string | undefined;
        if (!accountPermanentId || !bureau || !field || value === undefined) continue;
        // Value rows carry no run id, so they attach to every run of
        // the same consumer (matched by consumer uuid). A consumer
        // with two runs over the same account gets the same values in
        // both — the snapshot is the faithful copy when runs differ.
        for (const [runId, run] of audits) {
          if (consumerUuid(run.consumerId) !== row.consumer_id) continue;
          const byAccount = staged(stagedAccountValues, runId, () => new Map());
          const key = `${accountPermanentId}:${bureau}`;
          const record = byAccount.get(key) ?? {};
          record[field] = value;
          byAccount.set(key, record);
        }
      }
      break;
    }
    case "findings": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        if (!id) continue;
        // Join to a run through the item permanent id: find the run
        // whose staged items include this item.
        const itemPermanentId = row.item_permanent_id as string | undefined;
        if (!itemPermanentId) continue;
        for (const [runId, items] of stagedItems) {
          if (!items.some((i) => i.permanentId === itemPermanentId)) continue;
          const byId = staged(stagedFindings, runId, () => new Map());
          byId.set(id, {
            id,
            itemPermanentId,
            accountPermanentId: (row.account_permanent_id as string | null) ?? null,
            fieldName: (row.field_name as string) ?? "",
            reportedValue: (row.reported_value as string) ?? "",
            class: (row.classification as Finding["class"]) ?? "Potential inaccuracy requiring verification",
            severity: (row.severity as Finding["severity"]) ?? "Low",
            authorityIds: row.authority_id ? [row.authority_id as string] : [],
          });
        }
      }
      break;
    }
    case "finding_exhibits": {
      for (const row of rows) {
        const appId = row.app_id as string | undefined;
        if (!appId) continue;
        const findingId = appId.split(":")[0];
        stagedExhibits.set(findingId, (row.exhibit_ref as string) ?? "");
      }
      break;
    }
    case "audit_deliverables": {
      for (const row of rows) {
        const runId = row.audit_run_id as string | undefined;
        const key = row.deliverable as DeliverableKey | undefined;
        if (!runId || !key) continue;
        const byKey = staged(stagedDeliverables, runId, () => ({}) as Partial<Record<DeliverableKey, unknown>>);
        byKey[key] = row.content;
      }
      break;
    }
    case "audit_account_cards": {
      for (const row of rows) {
        const runId = row.audit_run_id as string | undefined;
        if (!runId) continue;
        const list = staged(stagedCards, runId, () => []);
        list.push({
          accountPermanentId: (row.account_permanent_id as string) ?? "",
          forensicRecordId: (row.forensic_record_id as string) ?? "",
          group: (row.card_group as AuditRun["cards"][number]["group"]) ?? "Looks accurate",
          creditor: (row.creditor as string) ?? "",
          accountType: (row.account_type as string) ?? "",
          accountLastFour: (row.account_last_four as string | null) ?? null,
          bureausReporting: Array.isArray(row.bureaus_reporting) ? (row.bureaus_reporting as AuditRun["cards"][number]["bureausReporting"]) : [],
          reportedLine: (row.reported_line as string) ?? "",
          doesNotLineUpLine: (row.does_not_line_up_line as string) ?? "",
          askingForLine: (row.asking_for_line as string) ?? "",
          whyItMattersLine: (row.why_it_matters_line as string | null) ?? null,
          status: "Not started",
          nextDate: null,
          statusLine: "Status: Not started",
          yourMove: (row.your_move as string) ?? "",
          details: undefined as unknown as AuditRun["cards"][number]["details"],
        });
      }
      break;
    }
    case "record_snapshots": {
      for (const row of rows) {
        if (row.aggregate !== "audit_runs") continue;
        const snapshot = row.snapshot as AuditRun | undefined;
        const appId = row.app_id as string | undefined;
        if (!snapshot || !appId) continue;
        audits.set(appId, snapshot);
      }
      break;
    }
    default:
      break;
  }
}

/**
 * Assemble the typed reconstruction for runs without a snapshot.
 * Called by the hydration orchestrator after all audit tables have
 * loaded. Runs that received a snapshot are untouched.
 */
export function __finalizeAuditHydration(snapshotRunIds: Set<string>): void {
  for (const [runId, run] of audits) {
    if (snapshotRunIds.has(runId)) continue;
    const reports = stagedReports.get(runId);
    if (reports) {
      run.reports = [...reports.values()].map((r) => {
        const unreadablePages = [...r.pages.entries()].filter(([, readable]) => !readable).map(([n]) => n);
        return {
          bureau: r.bureau as AuditRun["reports"][number]["bureau"],
          reportDate: r.reportDate,
          pageCount: r.pageCount,
          readablePages: r.pageCount - unreadablePages.length,
          unreadablePages,
        };
      });
    }
    run.items = stagedItems.get(runId) ?? [];
    // Accounts from per-bureau values, joined through the forensic
    // records (deliverable C) for creditor / last four when the value
    // rows lack them.
    const deliverables = stagedDeliverables.get(runId);
    if (deliverables) {
      if (deliverables.A) run.deliverables.executiveSummary = deliverables.A as AuditRun["deliverables"]["executiveSummary"];
      if (deliverables.B) {
        run.deliverables.comparison = deliverables.B as AuditRun["deliverables"]["comparison"];
        run.comparison = run.deliverables.comparison;
      }
      if (deliverables.C) {
        run.deliverables.forensicRecords = deliverables.C as AuditRun["deliverables"]["forensicRecords"];
        run.forensicRecords = run.deliverables.forensicRecords;
      }
      if (deliverables.D) run.deliverables.discrepancyRegister = deliverables.D as AuditRun["deliverables"]["discrepancyRegister"];
      if (deliverables.E) run.deliverables.legalAnalysis = deliverables.E as AuditRun["deliverables"]["legalAnalysis"];
      if (deliverables.F) run.deliverables.disputeStrategy = deliverables.F as AuditRun["deliverables"]["disputeStrategy"];
      if (deliverables.H) run.deliverables.documentationChecklist = deliverables.H as AuditRun["deliverables"]["documentationChecklist"];
      if (deliverables.J) run.deliverables.auditTrail = deliverables.J as AuditRun["deliverables"]["auditTrail"];
    }
    const discrepancyByFinding = new Map(
      run.deliverables.discrepancyRegister.map((d) => [d.findingId, d]),
    );
    const stagedFindingMap = stagedFindings.get(runId);
    if (stagedFindingMap) {
      run.findings = [...stagedFindingMap.values()].map((partial) => {
        const d = discrepancyByFinding.get(partial.id);
        const finding: Finding = {
          id: partial.id,
          itemPermanentId: partial.itemPermanentId ?? "",
          accountPermanentId: partial.accountPermanentId ?? null,
          bureau: d?.bureau ?? run.bureausReceived[0] ?? "Experian",
          section: "",
          tag: d?.tag ?? "M2-STRUCT-LOGIC",
          fieldName: partial.fieldName ?? "",
          reportedValue: partial.reportedValue ?? "",
          // The discrepancy narrative is the closest typed copy of the
          // finding's detail; the snapshot holds the verbatim detail.
          detail: d?.narrative ?? "",
          exhibit: stagedExhibits.get(partial.id) ?? "",
          class: d?.class ?? partial.class ?? "Potential inaccuracy requiring verification",
          severity: d?.severity ?? partial.severity ?? "Low",
          // Confidence / remedy are not stored in the findings table;
          // deliverable D is the typed source, otherwise the neutral
          // "not established" defaults.
          confidence: d?.confidence ?? "Low",
          confidenceReason: "",
          remedy: d?.remedy ?? "Investigate/verify",
          correctedValue: null,
          authorityIds: d?.authorityIds ?? partial.authorityIds ?? [],
          recipient: "CRA",
          needsConfirmation: false,
          faceOfReport: false,
          sourceLabel: "REPORT-SHOWN",
          confirmationState: "UNCONFIRMED",
        };
        return finding;
      });
    }
    // Accounts: group value rows by (account, bureau); creditor and
    // last four come from the value rows themselves; the page is the
    // first readable page of that bureau's report.
    const byAccount = stagedAccountValues.get(runId);
    if (byAccount) {
      const accounts: ExtractedAccount[] = [];
      for (const [key, fields] of byAccount) {
        const sep = key.lastIndexOf(":");
        const accountPermanentId = key.slice(0, sep);
        const bureau = key.slice(sep + 1);
        if (!accountPermanentId || !bureau) continue;
        const input: Record<string, unknown> = {};
        for (const [field, value] of Object.entries(fields)) {
          if (NUMERIC_ACCOUNT_FIELDS.has(field)) {
            const n = Number(value);
            input[field] = Number.isNaN(n) ? value : n;
          } else if (BOOLEAN_ACCOUNT_FIELDS.has(field)) {
            input[field] = value === "true";
          } else {
            input[field] = value;
          }
        }
        const report = reports?.get(bureau);
        const firstReadable = report
          ? [...report.pages.entries()].filter(([, readable]) => readable).map(([n]) => n).sort((a, b) => a - b)[0] ?? 1
          : 1;
        accounts.push({
          permanentId: accountPermanentId,
          bureau: bureau as ExtractedAccount["bureau"],
          pageNumber: firstReadable,
          creditor: (input.creditor as string) ?? "",
          accountLastFour: (input.accountLastFour as string | null) ?? null,
          accountNumberPrefix: (input.accountNumberPrefix as string | null) ?? null,
          accountNumberTag: (input.accountNumberTag as string | null) ?? null,
          matchGroup: (input.matchGroup as string | undefined) ?? undefined,
          input: input as unknown as ExtractedAccount["input"],
        });
      }
      run.accounts = accounts;
    }
    // Cards: attach the forensic record as details.
    const cards = stagedCards.get(runId);
    if (cards) {
      const forensicByAccount = new Map(run.forensicRecords.map((f) => [f.accountPermanentId, f]));
      run.cards = cards.map((card) => ({
        ...card,
        details: forensicByAccount.get(card.accountPermanentId) as AuditRun["cards"][number]["details"],
      }));
    }
  }
}
