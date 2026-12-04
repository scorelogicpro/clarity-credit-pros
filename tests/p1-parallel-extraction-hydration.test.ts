/**
 * P1 parallelisation tests — F-3 (extraction chunks) + F-4 (hydration).
 *
 * Synthetic data only (repo convention: Jordan Lee / 123 Main St /
 * Springfield IL 62701 / jordan@example.com). No real consumer data,
 * no real report content, no full SSN, no full account number
 * anywhere in this file. The "model" is a fake fetch returning canned
 * JSON with controllable per-chunk delays; no real API call is ever
 * made. The "database" is a fake in-memory adapter with a
 * controllable per-select delay; no live database is ever touched.
 *
 * Covers:
 * - F-3: the chunk concurrency cap (max 3 in flight), the wall-clock
 *   shape of a 31-page report (3 waves, not 7), merge/dedupe output
 *   identical to the sequential-era expectations, a failing chunk
 *   still yielding a partial result with the rest intact, partial
 *   failures listed in page order even when a later chunk fails
 *   first, and an all-chunks-failing read failing with the first
 *   chunk's reason.
 * - F-4: hydration loads completing with the same end state as the
 *   sequential era (every join that depends on load order is
 *   asserted: audit report→pages→items→findings, freeze
 *   request→submission/confirmation/lift/followup, notification→
 *   delivery, review_queue→decision→legal-review-outcome), and the
 *   loads actually running in parallel (max 8 in flight, wall clock
 *   far below the 46-sequential-load floor).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";
import {
  extractReportFromBytes,
  CHUNK_PAGES,
  EXTRACTION_CONCURRENCY,
} from "@/lib/audit/extract-model";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import { ensureHydrated, __resetHydrationForTests } from "@/lib/integrations/hydration";
import { uuidFor, consumerUuid, agencyUuid, staffUuid } from "@/lib/foundation/uuid";
import { __clearStoreForTests, getSession } from "@/lib/onboarding/store";
import { clearAudits, getAudit } from "@/lib/audit/store";
import { clearDocumentsStore, getConfirmationSet, getDocument } from "@/lib/documents/store";
import {
  clearFreezeStore,
  getFreezeProfile,
  listEligibilityAssessments,
  getFreezeRequest,
  listFreezeSubmissions,
  listFreezeConfirmations,
  listFreezeLifts,
  listFreezeFollowups,
  listFraudAlerts,
  listIdentityProtectionModes,
  listDisclosureRequests,
  listFreezeComplaints,
  listFreezeCompletionReports,
} from "@/lib/freeze/store";
import {
  clearCommandCenterStore,
  getNotification,
  getPreferences,
  listMailReceived,
} from "@/lib/command-center/store";
import {
  clearStaffStore,
  listReviewDecisions,
  getLegalReviewOutcome,
  getAssignment,
  getStaffSettings,
} from "@/lib/staff/store";
import { __loadActivityLog as loadDocumentsLog } from "@/lib/documents/engine";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function modelResponse(text: string) {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text }],
        usage: { input_tokens: 4000, output_tokens: 900 },
      }),
  };
}

/* ------------------------------------------------------------------ */
/* F-3 — extraction chunks in parallel                                */
/* ------------------------------------------------------------------ */

describe("F-3 parallel chunk extraction", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    __resetAnthropicForTests();
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
  });

  async function nPagePdf(pages: number): Promise<Buffer> {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < pages; i++) pdf.addPage([612, 792]);
    return Buffer.from(await pdf.save());
  }

  /** A fake model that answers per chunk (keyed by the page range
   *  in the prompt, so replies stay attached to their chunk under
   *  parallel execution), with a per-chunk delay and in-flight
   *  tracking. Each chunk's replies are consumed in attempt order. */
  function chunkModel(plan: Record<string, { delayMs: number; replies: unknown[] }>) {
    const tracker = { calls: 0, inFlight: 0, maxInFlight: 0 };
    __setAnthropicFetchForTests(async (_url, init) => {
      const body = JSON.parse(init.body as string) as {
        messages: { content: { type: string; text?: string }[] }[];
      };
      const prompt = body.messages[0].content.map((b) => b.text ?? "").join("\n");
      const match = /pages (\d+)–(\d+) of a (\d+)-page report/.exec(prompt);
      if (!match) throw new Error(`fake model got a prompt with no page range: ${prompt.slice(0, 120)}`);
      const key = `${match[1]}-${match[2]}`;
      const entry = plan[key];
      if (!entry) throw new Error(`fake model has no reply planned for chunk ${key}`);
      tracker.calls += 1;
      tracker.inFlight += 1;
      tracker.maxInFlight = Math.max(tracker.maxInFlight, tracker.inFlight);
      try {
        await sleep(entry.delayMs);
      } finally {
        tracker.inFlight -= 1;
      }
      const next = entry.replies.shift();
      if (next === undefined) throw new Error(`fake model ran out of replies for chunk ${key}`);
      return modelResponse(typeof next === "string" ? next : JSON.stringify(next));
    });
    return tracker;
  }

  function experianChunk(accounts: unknown[], extra: Record<string, unknown> = {}) {
    return {
      reportDate: "2026-11-10",
      reportNumberLastFour: "4321",
      reports: [
        {
          bureau: "Experian",
          content: {
            personalInfo: { legalName: "Jordan Lee", ssnLastFour: "1234" },
            accounts,
            inquiries: [],
            publicRecords: [],
            ...extra,
          },
        },
      ],
      unattributed: [],
    };
  }

  const BANK = { creditor: "First Bank Card", accountLastFour: "1234", status: "Charged off", balance: 1000 };
  const AUTO = { creditor: "Auto Finance Co", accountLastFour: "9876", status: "Open", balance: 8400 };

  it("respects the concurrency cap of 3 on a 31-page report", async () => {
    expect(EXTRACTION_CONCURRENCY).toBe(3);
    expect(CHUNK_PAGES).toBe(5);
    // 31 pages = 7 chunks; one distinct account per chunk.
    const plan: Record<string, { delayMs: number; replies: unknown[] }> = {};
    const ranges: [number, number][] = [[1, 5], [6, 10], [11, 15], [16, 20], [21, 25], [26, 30], [31, 31]];
    ranges.forEach(([start, end], i) => {
      plan[`${start}-${end}`] = {
        delayMs: 50,
        replies: [
          experianChunk([
            { creditor: `Bank ${String.fromCharCode(65 + i)}`, accountLastFour: `100${i}`, status: "Open", balance: 100 },
          ]),
        ],
      };
    });
    const tracker = chunkModel(plan);
    const bytes = await nPagePdf(31);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(tracker.calls).toBe(7);
    // The cap is a hard ceiling: never more than 3 model calls in
    // flight — and exactly 3 proves the chunks really overlapped
    // (sequential execution would peak at 1). That is the
    // parallelism proof; no wall-clock bound is asserted here
    // because one is load-sensitive on a shared VM (a 373ms
    // parallel run was observed under batch load, above the 350ms
    // sequential floor, while maxInFlight stayed exactly 3).
    expect(tracker.maxInFlight).toBe(3);
    expect(result.counts).toEqual({ accounts: 7, inquiries: 0, publicRecords: 0 });
    expect(result.documents[0].pages.map((p) => p.pageNumber)).toEqual(
      Array.from({ length: 31 }, (_, i) => i + 1),
    );
  });

  it("merge/dedupe output is identical to the sequential-era expectations on a 12-page report", async () => {
    const tracker = chunkModel({
      "1-5": { delayMs: 40, replies: [experianChunk([BANK])] },
      // The same account printed at the chunk boundary is counted once.
      "6-10": { delayMs: 10, replies: [experianChunk([BANK, AUTO])] },
      "11-12": {
        delayMs: 25,
        replies: [experianChunk([], { inquiries: [{ company: "Car Dealer", date: "2024-12-01", type: "hard" }] })],
      },
    });
    const bytes = await nPagePdf(12);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(tracker.calls).toBe(3);
    expect(tracker.maxInFlight).toBeGreaterThan(1);
    expect(result.documents).toHaveLength(1);
    expect(result.documents[0].content.accounts).toHaveLength(2);
    expect(result.counts).toEqual({ accounts: 2, inquiries: 1, publicRecords: 0 });
    expect(result.partial).toBeUndefined();
    expect(result.documents[0].pages.map((p) => p.pageNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it("the same input extracts deterministically across runs (no completion-order dependence)", async () => {
    const makePlan = () => ({
      "1-5": { delayMs: 30, replies: [experianChunk([BANK])] },
      "6-10": { delayMs: 5, replies: [experianChunk([BANK, AUTO])] },
      "11-12": { delayMs: 20, replies: [experianChunk([AUTO])] },
    });
    const bytes = await nPagePdf(12);
    chunkModel(makePlan());
    const first = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes,
    });
    chunkModel(makePlan());
    const second = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes,
    });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it("a failing chunk still yields a partial result with the rest intact", async () => {
    const tracker = chunkModel({
      "1-5": { delayMs: 10, replies: [experianChunk([BANK])] },
      "6-10": { delayMs: 10, replies: ["not json", "still not json"] },
      "11-12": { delayMs: 10, replies: [experianChunk([AUTO])] },
    });
    const bytes = await nPagePdf(12);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(tracker.calls).toBe(4);
    expect(result.counts).toEqual({ accounts: 2, inquiries: 0, publicRecords: 0 });
    expect(result.partial).toEqual([
      { startPage: 6, endPage: 10, reason: "The model output was not valid JSON." },
    ]);
    expect(result.documents[0].pages.map((p) => p.pageNumber)).toEqual([1, 2, 3, 4, 5, 11, 12]);
  });

  it("partial failures are listed in page order even when a later chunk fails first", async () => {
    const tracker = chunkModel({
      "1-5": { delayMs: 10, replies: [experianChunk([BANK])] },
      // Chunk 2 is slow to fail; chunk 3 fails fast. The partial
      // list must still read 6–10 before 11–12.
      "6-10": { delayMs: 80, replies: ["not json", "not json"] },
      "11-12": { delayMs: 5, replies: ["not json", "not json"] },
    });
    const bytes = await nPagePdf(12);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(tracker.calls).toBe(5);
    expect(result.partial).toEqual([
      { startPage: 6, endPage: 10, reason: "The model output was not valid JSON." },
      { startPage: 11, endPage: 12, reason: "The model output was not valid JSON." },
    ]);
    expect(result.counts).toEqual({ accounts: 1, inquiries: 0, publicRecords: 0 });
  });

  it("all chunks failing still fails the read with the first chunk's reason", async () => {
    const tracker = chunkModel({
      "1-5": { delayMs: 10, replies: ["not json", "not json"] },
      "6-10": { delayMs: 10, replies: ["not json", "not json"] },
      "11-12": { delayMs: 10, replies: ["not json", "not json"] },
    });
    const bytes = await nPagePdf(12);
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes,
    });
    expect(result.ok).toBe(false);
    expect(tracker.calls).toBe(6);
    if (!result.ok) {
      expect(result.reason).toBe("The model output was not valid JSON.");
      expect(result.userReason).toMatch(/couldn't read/i);
    }
  });
});

/* ------------------------------------------------------------------ */
/* F-4 — hydration loads in parallel, same end state                  */
/* ------------------------------------------------------------------ */

/** Fake adapter with a controllable per-select delay and in-flight
 *  tracking, so the test can prove the loads overlap and measure
 *  the wall-clock shape. Upserts are immediate (the seed is
 *  sequential by design and not what F-4 parallelises). */
class DelayedFakeAdapter implements RepositoryAdapter {
  tables = new Map<string, Record<string, unknown>[]>();
  selects = 0;
  inFlight = 0;
  maxInFlight = 0;

  constructor(
    private delayMs: number,
    seed: Record<string, Record<string, unknown>[]>,
  ) {
    for (const [table, rows] of Object.entries(seed)) this.tables.set(table, [...rows]);
  }

  async upsert(table: string, row: Record<string, unknown>, onConflict = "id"): Promise<void> {
    const rows = this.tables.get(table) ?? [];
    const key = String(row[onConflict] ?? row.id);
    const at = rows.findIndex((r) => String(r[onConflict] ?? r.id) === key);
    if (at >= 0) rows[at] = { ...row };
    else rows.push({ ...row });
    this.tables.set(table, rows);
  }

  async deleteEq(table: string, column: string, value: string): Promise<void> {
    const rows = this.tables.get(table) ?? [];
    this.tables.set(
      table,
      rows.filter((r) => String(r[column]) !== value),
    );
  }

  async selectAll(table: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    this.selects += 1;
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      await sleep(this.delayMs);
    } finally {
      this.inFlight -= 1;
    }
    const rows = [...(this.tables.get(table) ?? [])].map((r) => ({ ...r }));
    rows.sort((a, b) => String(a[orderBy] ?? "").localeCompare(String(b[orderBy] ?? "")));
    return rows;
  }

  async selectEq(table: string, column: string, value: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    return (await this.selectAll(table, orderBy)).filter((r) => String(r[column]) === value);
  }
}

describe("F-4 parallel hydration", () => {
  const CONSUMER = "jordan-consumer";
  const CONSUMER_UUID = consumerUuid(CONSUMER);
  const SESSION_ID = "sess_test";
  const SESSION_UUID = uuidFor("onboarding_sessions", SESSION_ID);
  const REQUEST_UUID = uuidFor("freeze_requests", "freq-00000001");
  const NOTIF_UUID = uuidFor("notifications", "notif-1");
  const QUEUE_UUID = uuidFor("review_queue", "queue-1");
  const DECISION_UUID = uuidFor("review_decisions", "dec-1");
  const TS = "2026-11-10T00:00:00.000Z";

  /** One row per typed table, wired so every order-sensitive join
   *  in the hydrate handlers has something to join to. */
  function seedRows(): Record<string, Record<string, unknown>[]> {
    return {
      onboarding_sessions: [
        { id: SESSION_UUID, app_id: SESSION_ID, consumer_id: CONSUMER_UUID, current_step: "welcome", created_at: TS, updated_at: TS },
      ],
      onboarding_profiles: [
        {
          id: uuidFor("onboarding_profiles", CONSUMER),
          app_id: CONSUMER,
          consumer_id: CONSUMER_UUID,
          goal_category: "fix_errors",
          goal_summary: "Fix errors on my reports",
          target_timeline: "unknown",
          documents_ready_items: [],
          problem_types: ["inaccurate_info"],
          update_preference: "email",
          experience_level: "first_time",
          sentiment: "neutral",
          notes_for_team: "",
          created_at: TS,
        },
      ],
      onboarding_flags: [
        { id: uuidFor("onboarding_flags", "needs_human"), flag: "needs_human", consumer_id: CONSUMER_UUID, created_at: TS },
      ],
      case_manager_tasks: [
        {
          id: uuidFor("case_manager_tasks", "task-1"),
          session_id: SESSION_UUID,
          app_id: "task-1",
          reason: "Needs review",
          raised_at_step: "welcome",
          detail: "Flagged at intake",
          created_at: TS,
          status: "open",
        },
      ],
      onboarding_responses: [
        {
          id: uuidFor("onboarding_responses", "welcome"),
          session_id: SESSION_UUID,
          step_id: "welcome",
          answer: { selected: "fix_errors" },
          created_at: TS,
        },
      ],
      first_look_cards: [
        {
          id: uuidFor("first_look_cards", "fl-1"),
          session_id: SESSION_UUID,
          status: "ready",
          payload: { status: "ready", payload: { accounts_found: 2, negative_items_found: 1, accounts: [] } },
          created_at: TS,
        },
      ],
      audit_runs: [
        {
          id: "run-1",
          consumer_id: CONSUMER_UUID,
          created_at: TS,
          audit_label: "PARTIAL",
          bureaus_received: ["Experian"],
          comparisons_not_run: [],
          quality_gate_passed: true,
          quality_gate_failures: [],
          engine: "deterministic-rules",
          model_calls: 0,
        },
      ],
      credit_reports: [
        {
          id: uuidFor("credit_reports", "run-1:Experian"),
          app_id: "run-1:Experian",
          report_date: "2026-11-10",
          page_count: 2,
          created_at: TS,
        },
      ],
      report_pages: [
        { id: uuidFor("report_pages", "run-1:Experian:1"), app_id: "run-1:Experian:1", page_number: 1, readable: true, created_at: TS },
        { id: uuidFor("report_pages", "run-1:Experian:2"), app_id: "run-1:Experian:2", page_number: 2, readable: false, created_at: TS },
      ],
      report_items: [
        {
          id: uuidFor("report_items", "item-1"),
          permanent_id: "item-1",
          item_type: "AC",
          bureau: "Experian",
          page_number: 1,
          field_name: "status",
          reported_value: "Charged off",
          source_label: "REPORT-SHOWN",
          confirmation_state: "UNCONFIRMED",
          report_id: uuidFor("credit_reports", "run-1:Experian"),
          created_at: TS,
        },
      ],
      account_bureau_values: [
        {
          id: uuidFor("account_bureau_values", "item-1:Experian:status"),
          account_permanent_id: "item-1",
          bureau: "Experian",
          field_name: "status",
          reported_value: "Charged off",
          consumer_id: CONSUMER_UUID,
          created_at: TS,
        },
      ],
      findings: [
        {
          id: uuidFor("findings", "finding-1"),
          app_id: "finding-1",
          item_permanent_id: "item-1",
          account_permanent_id: "item-1",
          field_name: "status",
          reported_value: "Charged off",
          classification: "Potential inaccuracy requiring verification",
          severity: "High",
          authority_id: "auth-1",
          created_at: TS,
        },
      ],
      finding_exhibits: [
        { id: uuidFor("finding_exhibits", "finding-1"), app_id: "finding-1:exhibit", exhibit_ref: "ex-1", created_at: TS },
      ],
      audit_deliverables: [
        {
          id: uuidFor("audit_deliverables", "run-1:A"),
          audit_run_id: "run-1",
          deliverable: "A",
          content: { summary: "Jordan Lee — 1 finding" },
          created_at: TS,
        },
      ],
      audit_account_cards: [
        {
          id: uuidFor("audit_account_cards", "run-1:item-1"),
          audit_run_id: "run-1",
          account_permanent_id: "item-1",
          forensic_record_id: "fr-1",
          card_group: "Looks accurate",
          creditor: "First Bank Card",
          account_type: "Revolving",
          account_last_four: "1234",
          bureaus_reporting: ["Experian"],
          reported_line: "Charged off $1,000",
          does_not_line_up_line: "Balance differs",
          asking_for_line: "Correct the balance",
          why_it_matters_line: null,
          your_move: "Dispute it",
          created_at: TS,
        },
      ],
      confirmation_sets: [
        { id: "cs-1", audit_run_id: "run-1", consumer_id: CONSUMER_UUID, cards: [], created_at: TS, updated_at: TS },
      ],
      document_packages: [
        {
          id: "doc-1",
          audit_run_id: "run-1",
          confirmation_set_id: "cs-1",
          consumer_id: CONSUMER_UUID,
          bureau: "Experian",
          letter: "D",
          title: "Dispute — Experian",
          recipient_type: "CRA",
          recipient_name: "Experian",
          recipient_address: "PO Box 4500, Allen, TX 75013",
          finding_ids: ["finding-1"],
          item_ids: ["item-1"],
          authority_ids: [],
          body: "Dear Experian,",
          version: 1,
          quality_gate_passed: true,
          quality_gate_failures: [],
          readiness: "ready",
          has_identity_enclosures: false,
          missing_enclosures: [],
          furnisher_check_id: null,
          tracking_number: null,
          mail_date: null,
          created_at: TS,
        },
      ],
      consumer_freeze_profiles: [
        { id: uuidFor("consumer_freeze_profiles", CONSUMER), consumer_id: CONSUMER_UUID, agency_id: agencyUuid("experian"), freeze_status: "NOT STARTED", created_at: TS },
      ],
      freeze_legal_assessments: [
        {
          id: uuidFor("freeze_legal_assessments", "elig-00000001"),
          app_id: "elig-00000001",
          consumer_id: CONSUMER_UUID,
          agency_id: agencyUuid("experian"),
          assessment: "Eligible",
          created_at: TS,
        },
      ],
      freeze_requests: [
        {
          id: REQUEST_UUID,
          app_id: "freq-00000001",
          consumer_id: CONSUMER_UUID,
          agency_id: agencyUuid("experian"),
          request_text: "Please place a security freeze.",
          created_at: TS,
        },
      ],
      freeze_submissions: [
        {
          id: uuidFor("freeze_submissions", "fsub-00000001"),
          app_id: "fsub-00000001",
          consumer_id: CONSUMER_UUID,
          freeze_request_id: REQUEST_UUID,
          channel: "mail",
          submitted_at: TS,
          receipt_ref: "rc-1",
          created_at: TS,
        },
      ],
      freeze_confirmations: [
        {
          id: uuidFor("freeze_confirmations", "fconf-00000001"),
          app_id: "fconf-00000001",
          consumer_id: CONSUMER_UUID,
          agency_id: agencyUuid("experian"),
          effective_date: "2026-11-01",
          evidence_ref: "CONF-1",
          source: "letter",
          created_at: TS,
        },
      ],
      fraud_alerts: [
        {
          id: uuidFor("fraud_alerts", "falert-00000001"),
          app_id: "falert-00000001",
          consumer_id: CONSUMER_UUID,
          bureau_id: "experian",
          alert_type: "initial",
          placed_at: TS,
          expires_at: "2027-11-10",
          confirmation_number: "FA-1",
          source: "consumer",
          identity_theft_report_on_file: false,
          status: "active",
          created_at: TS,
        },
      ],
      identity_protection_modes: [
        {
          id: uuidFor("identity_protection_modes", "ipm-00000001"),
          app_id: "ipm-00000001",
          consumer_id: CONSUMER_UUID,
          opened_at: TS,
          status: "open",
          ftc_identity_theft_report: true,
          police_report: false,
          fraudulent_account_documentation: false,
          unauthorized_inquiry_documentation: false,
          identity_verification_correspondence: false,
          element_proof_of_identity: true,
          element_identity_theft_report: true,
          element_identification_of_information: false,
          element_consumer_statement: false,
          block_request_eligible: false,
          created_at: TS,
        },
      ],
      freeze_lifts: [
        {
          id: uuidFor("freeze_lifts", "flift-00000001"),
          app_id: "flift-00000001",
          consumer_id: CONSUMER_UUID,
          agency_id: agencyUuid("experian"),
          freeze_request_id: REQUEST_UUID,
          kind: "temporary",
          lift_start: "2026-12-01",
          lift_end: "2026-12-08",
          consequences_acknowledged: true,
          approved_at: TS,
          confirmation_number: "LIFT-1",
          status: "requested",
          created_at: TS,
        },
      ],
      freeze_followups: [
        {
          id: uuidFor("freeze_followups", "ffup-freq-00000001-5"),
          app_id: "ffup-freq-00000001-5",
          consumer_id: CONSUMER_UUID,
          agency_id: agencyUuid("experian"),
          due_at: "2026-11-20",
          next_action: "Call Experian",
          created_at: TS,
        },
      ],
      consumer_disclosures: [
        {
          id: uuidFor("consumer_disclosures", "disc-00000001"),
          app_id: "disc-00000001",
          consumer_id: CONSUMER_UUID,
          agency_id: agencyUuid("experian"),
          received_at: null,
          created_at: TS,
        },
      ],
      freeze_complaints: [
        {
          id: uuidFor("freeze_complaints", "fcomp-00000001"),
          app_id: "fcomp-00000001",
          consumer_id: CONSUMER_UUID,
          agency_id: agencyUuid("experian"),
          consumer_approved: false,
          created_at: TS,
        },
      ],
      freeze_completion_reports: [
        {
          id: uuidFor("freeze_completion_reports", "fcrep-00000001"),
          app_id: "fcrep-00000001",
          consumer_id: CONSUMER_UUID,
          generated_at: TS,
          total_agencies: 17,
          eligible_agencies: 3,
          confirmed_count: 1,
          submitted_count: 2,
          awaiting_response_count: 0,
          manual_action_count: 0,
          completion_rate: 0.33,
          all_eligible_confirmed: false,
          report_text: "Progress report",
          created_at: TS,
        },
      ],
      notifications: [
        {
          id: NOTIF_UUID,
          app_id: "notif-1",
          consumer_id: CONSUMER_UUID,
          event: "case_team_message",
          event_key: "k1",
          body: "Hello Jordan",
          preview: "Hello",
          link: "",
          trigger_record: "",
          digest: false,
          created_at: TS,
        },
      ],
      notification_deliveries: [
        { id: uuidFor("notification_deliveries", "notif-1:in_app"), notification_id: NOTIF_UUID, channel: "in_app", status: "delivered", reason: "", created_at: TS },
      ],
      notification_preferences: [
        {
          id: uuidFor("notification_preferences", CONSUMER),
          app_id: CONSUMER,
          channel: "email",
          text_consent: true,
          text_consent_revoked_at: null,
          digest: false,
          quiet_hours_start: "21:00",
          quiet_hours_end: "08:00",
          timezone: "America/Chicago",
          created_at: TS,
        },
      ],
      mail_received_records: [
        { id: uuidFor("mail_received_records", "mail-1"), app_id: "mail-1", consumer_id: CONSUMER_UUID, bureau: "Experian", description: "Letter received", created_at: TS, resolved_at: null },
      ],
      review_queue: [
        { id: QUEUE_UUID, app_id: "queue-1", consumer_id: CONSUMER_UUID, item_type: "finding", created_at: TS },
      ],
      review_decisions: [
        {
          id: DECISION_UUID,
          app_id: "dec-1",
          review_queue_id: QUEUE_UUID,
          item_type: "finding",
          decision: "released",
          reviewer_id: staffUuid("staff-cr-1"),
          reviewer_name: "Compliance Reviewer One",
          reason: "Verified",
          document_version: 1,
          created_at: TS,
        },
      ],
      staff_legal_review_outcomes: [
        {
          id: uuidFor("staff_legal_review_outcomes", "outcome-1"),
          app_id: "outcome-1",
          consumer_id: CONSUMER_UUID,
          recorded_by: staffUuid("staff-cr-1"),
          reason: "Needs legal review",
          created_at: TS,
          cleared_by_decision_id: DECISION_UUID,
        },
      ],
      staff_assignments: [
        { id: uuidFor("staff_assignments", "assign-1"), app_id: "assign-1", staff_member_id: staffUuid("staff-cm-1"), created_at: TS },
      ],
      staff_unmask_events: [
        { id: uuidFor("staff_unmask_events", "unmask-1"), consumer_id: CONSUMER_UUID, staff_member_id: staffUuid("staff-cm-1"), reason: "Case review", created_at: TS },
      ],
      staff_release_settings: [
        { id: uuidFor("staff_release_settings", "settings"), two_person_release_enabled: true, stuck_interval_days: 7, updated_by: staffUuid("staff-adm-1"), created_at: TS },
      ],
      record_snapshots: [],
      activity_log: [],
    };
  }

  function resetAll(): void {
    __resetRepositoryForTests();
    __resetHydrationForTests();
    __clearStoreForTests();
    clearAudits();
    clearDocumentsStore();
    clearFreezeStore();
    clearCommandCenterStore();
    clearStaffStore();
    loadDocumentsLog([]);
  }

  beforeEach(() => {
    resetAll();
  });

  afterEach(() => {
    resetAll();
  });

  it("loads complete with the same end state as the sequential era, in parallel", async () => {
    // 30ms per select: 48 sequential loads would take >= 1440ms.
    // Five dependency stages under a cap of 8 take ~7 waves.
    const adapter = new DelayedFakeAdapter(30, seedRows());
    __setRepositoryAdapterForTests(adapter);
    const started = Date.now();
    await ensureHydrated();
    const elapsedMs = Date.now() - started;

    // Every typed table was selected exactly once, plus the
    // snapshot + activity-log loads, plus the vault_secrets load
    // (P2-6: ensureHydrated warms the vault so a stored secret
    // survives a restart before any job needs it), plus the
    // staff_accounts load (Phase 2, item 5: provisioned staff
    // accounts hydrate at startup), +1 for the email_drip_sends
    // ledger (migration 0018, credit-facts drip dedupe).
    expect(adapter.selects).toBe(49);
    // The loads really overlapped (sequential would peak at 1) and
    // never exceeded the cap of 8.
    expect(adapter.maxInFlight).toBeGreaterThan(1);
    expect(adapter.maxInFlight).toBeLessThanOrEqual(8);
    // Wall-clock shape from mocked timing: far below the 1380ms
    // sequential floor.
    expect(elapsedMs).toBeLessThan(900);

    // Onboarding: session resolved through the profiles pass, flag
    // applied, task / response / First Look attached.
    const session = getSession(SESSION_ID);
    expect(session?.consumerId).toBe(CONSUMER);
    expect(session?.profile.goal_category).toBe("fix_errors");
    expect(session?.flags.needs_human).toBe(true);
    expect(session?.caseManagerTasks).toHaveLength(1);
    expect(session?.responses["welcome"]).toBeDefined();
    expect(session?.firstLook?.status).toBe("ready");
    if (session?.firstLook?.status === "ready") {
      expect(session.firstLook.payload.accounts_found).toBe(2);
    }

    // Audit: run → report → pages → items → findings all joined,
    // deliverable + card staged and finalized.
    const run = getAudit("run-1");
    expect(run?.bureausReceived).toEqual(["Experian"]);
    expect(run?.reports).toHaveLength(1);
    expect(run?.reports[0].readablePages).toBe(1);
    expect(run?.reports[0].unreadablePages).toEqual([2]);
    expect(run?.items).toHaveLength(1);
    expect(run?.findings).toHaveLength(1);
    expect(run?.findings[0].id).toBe("finding-1");
    expect(run?.findings[0].exhibit).toBe("ex-1");
    expect(run?.deliverables.executiveSummary).toEqual({ summary: "Jordan Lee — 1 finding" });
    expect(run?.cards).toHaveLength(1);
    expect(run?.cards[0].creditor).toBe("First Bank Card");

    // Documents: set + package hydrated.
    expect(getConfirmationSet("cs-1")?.auditRunId).toBe("run-1");
    expect(getDocument("doc-1")?.bureau).toBe("Experian");
    expect(getDocument("doc-1")?.recipientName).toBe("Experian");

    // Freeze: profile → request → submission / confirmation /
    // lift / followup all joined to the same request.
    expect(getFreezeProfile(CONSUMER)?.selectedAgencyIds).toContain("experian");
    expect(listEligibilityAssessments()).toHaveLength(1);
    const request = getFreezeRequest("freq-00000001");
    expect(request?.consumerId).toBe(CONSUMER);
    expect(request?.agencyId).toBe("experian");
    expect(listFreezeSubmissions()).toHaveLength(1);
    expect(listFreezeSubmissions()[0].requestId).toBe("freq-00000001");
    expect(listFreezeConfirmations()).toHaveLength(1);
    expect(listFreezeConfirmations()[0].requestId).toBe("freq-00000001");
    expect(listFreezeLifts()).toHaveLength(1);
    expect(listFreezeLifts()[0].requestId).toBe("freq-00000001");
    expect(listFreezeFollowups()).toHaveLength(1);
    expect(listFreezeFollowups()[0].requestId).toBe("freq-00000001");
    expect(listFreezeFollowups()[0].day).toBe(5);
    expect(listFraudAlerts()).toHaveLength(1);
    expect(listIdentityProtectionModes()).toHaveLength(1);
    expect(listDisclosureRequests()).toHaveLength(1);
    expect(listFreezeComplaints()).toHaveLength(1);
    expect(listFreezeCompletionReports()).toHaveLength(1);

    // Command Center: notification carries its delivery; the
    // preferences + mail rows landed.
    const notification = getNotification("notif-1");
    expect(notification?.deliveries).toHaveLength(1);
    expect(notification?.deliveries[0].channel).toBe("in_app");
    expect(getPreferences(CONSUMER)?.channel).toBe("email");
    expect(listMailReceived()).toHaveLength(1);

    // Staff: queue → decision → legal-review outcome joined
    // (the outcome's cleared-by id proves the decision loaded
    // before the outcome did), plus assignment + settings.
    expect(listReviewDecisions()).toHaveLength(1);
    expect(listReviewDecisions()[0].id).toBe("dec-1");
    expect(listReviewDecisions()[0].reviewerId).toBe("staff-cr-1");
    expect(getLegalReviewOutcome("outcome-1")?.clearedByDecisionId).toBe("dec-1");
    expect(getAssignment("assign-1")).toBe("staff-cm-1");
    expect(getStaffSettings().twoPersonReleaseEnabled).toBe(true);
  });

  it("a second ensureHydrated call does no further selects", async () => {
    const adapter = new DelayedFakeAdapter(5, seedRows());
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    const selectsAfterFirst = adapter.selects;
    await ensureHydrated();
    expect(adapter.selects).toBe(selectsAfterFirst);
  });
});
