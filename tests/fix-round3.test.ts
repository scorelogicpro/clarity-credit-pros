/**
 * Fix round 3, 2026-11-22 — four live failures on snapshot 0166f719
 * (walk 10:25–10:29 UTC, fresh baseline 0/0/0):
 *
 * 1. Wizard steps 5–7 truncate at the 4096-token cap (portal,
 *    timeline, complete — "output 4096 tokens, max 4096", invalid
 *    JSON). Two rounds of prompt tightening did not move it.
 *    Mechanism (proven by the diagnostic round on the review
 *    call): on Claude 5.x thinking consumes output tokens and
 *    cannot be switched off — the review spent its whole
 *    1024-token budget thinking and returned no text. The wizard
 *    prompt demands silent STEP 0 reasoning over ~7k input
 *    tokens, then a ~500-token JSON, inside a 4096 budget: the
 *    thinking starves the text on the context-heaviest steps.
 *    Fix: 4096 -> 8192 (the validator still bounds the TEXT at
 *    170 words, so a bigger budget cannot produce a longer
 *    message), one compact-prompt retry on truncation, and the
 *    diagnostic now names stop_reason + block types.
 * 2. Extraction rejects an unrecognized inquiry type and the whole
 *    read fails (live: QuickCash Online, first upload failed,
 *    retry of the same file passed — model variance). The
 *    validator now maps an unknown type to "unknown" instead of
 *    failing the read; downstream treats non-hard conservatively.
 * 3. mirrorErrors 0 -> 6, same hash-chain error — the diagnostic
 *    round's hydration fix did not hold live. Its snapshot
 *    fallback loads the snapshot VERBATIM, but a snapshot written
 *    from a pre-fix broken load carries "+00:00" createdAt
 *    strings (or null consumerIds) that can never verify — the
 *    poison survives every later hydration, and every append
 *    re-mirrors it. Fix: normalize snapshot entries at load
 *    (canonicalize createdAt, recover a null consumerId from the
 *    typed row) and re-mirror the healed snapshot.
 * 4. /audit quality gate failed: second-pass review flagged
 *    F-121D6A96 — a missing-DOFD lead classed "Confirmed
 *    inconsistency" though its detail describes an absent field.
 *    The classifier's faceOfReport branch fires before the
 *    missing-field branch for M2-STRUCT-DEPENDENCY leads. The
 *    review was right; the classifier was wrong.
 *
 * All fixtures are synthetic/invented (Jordan Test/Lee).
 * No real consumer data anywhere; the fake Anthropic key is the
 * repo-standard leak-check marker.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
  getAnthropicDiagnostics,
  type AnthropicCallResult,
} from "@/lib/integrations/anthropic-client";
import {
  attemptModelCall,
  buildSystemPrompt,
  type StepRenderInput,
} from "@/lib/onboarding/model";
import { EMPTY_PROFILE } from "@/lib/onboarding/profile";
import { runExtractionForSession } from "@/lib/audit/extraction-pipeline";
import { runAudit } from "@/lib/audit/engine";
import { classifyLeads } from "@/tests/support/legacy-rules/classification";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { clearAudits } from "@/lib/audit/store";
import { appendAuditEntry, verifyAuditChain, type AuditEntry } from "@/lib/foundation/audit";
import { ensureHydrated, __resetHydrationForTests } from "@/lib/integrations/hydration";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  flushPendingMirrors,
  getRepositoryDiagnostics,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import { __clearOnboardingActivityLogForTests, getOnboardingActivityLog, verifyOnboardingActivityLog } from "@/lib/onboarding/activity-log";
import { consumerUuid, uuidFor } from "@/lib/foundation/uuid";
import type { ReportDocument, AuditLead } from "@/lib/audit/types";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";
const TS = "2026-11-22T03:15:00.000Z";

let savedKey: string | undefined;
let savedModel: string | undefined;

beforeEach(() => {
  savedKey = process.env.ANTHROPIC_API_KEY;
  savedModel = process.env.ANTHROPIC_MODEL;
  process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  delete process.env.ANTHROPIC_MODEL;
  __resetAnthropicForTests();
  __clearStoreForTests();
  clearAudits();
  __resetRepositoryForTests();
  __resetHydrationForTests();
  __clearOnboardingActivityLogForTests();
});

afterEach(() => {
  __resetAnthropicForTests();
  __clearStoreForTests();
  clearAudits();
  __resetRepositoryForTests();
  __resetHydrationForTests();
  __clearOnboardingActivityLogForTests();
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
  if (savedModel === undefined) delete process.env.ANTHROPIC_MODEL;
  else process.env.ANTHROPIC_MODEL = savedModel;
});

// ---------------------------------------------------------------------
// Defect 1 — wizard truncation (thinking eats the output budget)
// ---------------------------------------------------------------------

function anthropicResponse(opts: {
  text: string;
  stopReason?: string;
  blocks?: { type: string; text?: string; thinking?: string }[];
  inputTokens?: number;
  outputTokens?: number;
}) {
  const content =
    opts.blocks ??
    [{ type: "text", text: opts.text }];
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content,
        stop_reason: opts.stopReason ?? "end_turn",
        usage: { input_tokens: opts.inputTokens ?? 6800, output_tokens: opts.outputTokens ?? 400 },
      }),
  };
}

function words(n: number, word = "plain"): string {
  return Array.from({ length: n }, () => word).join(" ");
}

function messageOf(totalWords: number, paragraphs = 2): string {
  const per = Math.floor(totalWords / paragraphs);
  const parts: string[] = [];
  let remaining = totalWords;
  for (let i = 0; i < paragraphs; i += 1) {
    const n = i === paragraphs - 1 ? remaining : per;
    parts.push(words(n));
    remaining -= n;
  }
  return parts.join("\n\n");
}

function validTimelineJson(): Record<string, unknown> {
  return {
    headline: "Your credit, enforced the right way",
    message: messageOf(140, 2),
    avatar_script:
      "Every item on your credit report must be accurate, complete, and verifiable, and federal law gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you.",
    key_points: [
      "Every item must be accurate and verifiable",
      "You have the right to dispute what is not",
      "Setup takes about four minutes",
    ],
    next_question: "Anything else we should know before we start?",
    input_type: "text",
    quick_replies: ["Nothing else", "I am being sued", "Identity theft", "Lender deadline"],
    input_placeholder: "Lawsuits, identity theft, a closing date.",
    action_items: [],
    first_look_line: "",
    encouragement: "You are starting with the facts on your side.",
    cta_label: "Finish setup",
    minutes_remaining: 1,
    captured_profile: {
      goal_category: "unknown",
      goal_summary: "",
      target_timeline: "unknown",
      documents_ready: [],
      problem_types: [],
      update_preference: "unknown",
      experience_level: "unknown",
      sentiment: "neutral",
      notes_for_team: "",
    },
    flags: {
      needs_human: false,
      identity_theft: false,
      active_lawsuit: false,
      bankruptcy: false,
      time_sensitive_deadline: false,
    },
  };
}

function timelineInput(): StepRenderInput {
  return {
    stepId: "timeline",
    previousResponses: {
      welcome: { quickReplies: ["Fix errors"], text: "Fix errors" },
      goals: { quickReplies: ["1 to 3 months"], text: "1 to 3 months" },
      documents: { quickReplies: [], text: "" },
      process: { quickReplies: ["Late payments"], text: "Late payments" },
      portal: { quickReplies: ["Email me"], text: "Email me" },
    },
    latestInput: "Nothing else",
    quickReplies: [],
    firstLook: {
      reports_received: ["Equifax"],
      reports_missing: ["Experian", "TransUnion"],
      accounts_found: 4,
      negative_items_found: 2,
      items_to_investigate: 4,
      cross_bureau_compared: false,
      report_dates: { Equifax: "2026-11-21" },
      examples: [{ account: "Capital One ending 1234", plain: "status current but late marks" }],
      inquiries_found: 2,
      public_records_found: 0,
    },
    clientName: "Jordan",
  };
}

describe("defect 1 — wizard truncation at the output cap", () => {
  it("the first call sends max_tokens 8192, not 4096 (thinking + JSON must both fit)", async () => {
    let captured: Record<string, unknown> = {};
    __setAnthropicFetchForTests(async (_url, init) => {
      captured = JSON.parse(String((init as { body?: unknown }).body ?? "{}")) as Record<string, unknown>;
      return anthropicResponse({ text: JSON.stringify(validTimelineJson()) });
    });
    const out = await attemptModelCall(timelineInput(), EMPTY_PROFILE);
    expect(out).not.toBeNull();
    expect(out?.source).toBe("model");
    expect(captured.max_tokens).toBe(8192);
  });

  it("a truncation at the cap retries once with a compact prompt and returns the valid JSON", async () => {
    const truncated = JSON.stringify(validTimelineJson()).slice(0, 120);
    const bodies: Record<string, unknown>[] = [];
    let calls = 0;
    __setAnthropicFetchForTests(async (_url, init) => {
      calls += 1;
      bodies.push(JSON.parse(String((init as { body?: unknown }).body ?? "{}")) as Record<string, unknown>);
      if (calls === 1) {
        // Live shape: thinking consumed the budget, the text is a
        // truncated JSON prefix, stop_reason max_tokens. The new
        // first-call cap is 8192, so a truncation at the cap reads
        // output 8192.
        return anthropicResponse({
          text: truncated,
          stopReason: "max_tokens",
          blocks: [
            { type: "thinking", thinking: "Reasoning about the client before writing." },
            { type: "text", text: truncated },
          ],
          outputTokens: 8192,
        });
      }
      return anthropicResponse({ text: JSON.stringify(validTimelineJson()), outputTokens: 420 });
    });
    const out = await attemptModelCall(timelineInput(), EMPTY_PROFILE);
    expect(calls).toBe(2);
    expect(out).not.toBeNull();
    expect(out?.source).toBe("model");
    // The retry is compact: no Part I charter, a fraction of the
    // full prompt, but it still carries the step playbook + schema.
    const retrySystem = String(bodies[1]?.system ?? "");
    const fullSystem = buildSystemPrompt(timelineInput(), EMPTY_PROFILE);
    expect(retrySystem).not.toContain("PART I — SYSTEM CHARTER");
    expect(retrySystem.length).toBeLessThan(fullSystem.length / 2);
    expect(retrySystem).toContain("## timeline");
    expect(retrySystem).toContain('"message"');
    expect(bodies[1]?.max_tokens).toBe(4096);
  });

  it("a truncation diagnostic names stop_reason and block types, not just token counts", async () => {
    const truncated = JSON.stringify(validTimelineJson()).slice(0, 120);
    __setAnthropicFetchForTests(async () =>
      anthropicResponse({
        text: truncated,
        stopReason: "max_tokens",
        blocks: [
          { type: "thinking", thinking: "Reasoning." },
          { type: "text", text: truncated },
        ],
        outputTokens: 8192,
      }),
    );
    const out = await attemptModelCall(timelineInput(), EMPTY_PROFILE);
    expect(out).toBeNull();
    const diags = getAnthropicDiagnostics();
    expect(diags.length).toBeGreaterThan(0);
    const last = diags[diags.length - 1].message;
    expect(last).toContain("max_tokens");
    expect(last).toContain("thinking");
  });

  it("a small non-JSON prose reply does NOT retry (only truncation retries)", async () => {
    let calls = 0;
    __setAnthropicFetchForTests(async () => {
      calls += 1;
      return anthropicResponse({ text: "I cannot help with that.", outputTokens: 12 });
    });
    const out = await attemptModelCall(timelineInput(), EMPTY_PROFILE);
    expect(out).toBeNull();
    expect(calls).toBe(1);
  });
});

// ---------------------------------------------------------------------
// Defect 2 — unknown inquiry type fails the whole read
// ---------------------------------------------------------------------

function modelResponse(body: string) {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        content: [{ type: "text", text: body }],
        model: "claude-haiku-5-5",
        usage: { input_tokens: 1200, output_tokens: 400 },
      }),
  };
}

const SYNTHETIC_TXT = [
  "Bureau: Equifax",
  "Jordan Test",
  "Account: Capital One Visa, ending 1234, Revolving, Current, balance $1240, opened 2018-06-01",
  "Late payment: Capital One, 30 days late, 2025-02",
  "Account: Chase Freedom, ending 5678, Revolving, Current, balance $0",
  "Account: Synchrony Bank, ending 9012, Revolving, Current, balance $860",
  "Collection: Midland Credit Management, $412, opened 2024-08-01",
  "Inquiry: Capital One, 2026-08-14",
  "Inquiry: QuickCash Online, 2026-10-02",
].join("\n");

function extractionReply(inquiryType: unknown): Record<string, unknown> {
  return {
    reportDate: "2026-11-21",
    reportNumberLastFour: null,
    reports: [
      {
        bureau: "Equifax",
        content: {
          personalInfo: { legalName: "Jordan Test", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
          addresses: [],
          accounts: [
            {
              creditor: "Capital One",
              accountLastFour: "1234",
              accountType: "Revolving",
              status: "Current",
              paymentStatus: "Current",
              balance: 1240,
              dateOpened: "2018-06-01",
              paymentHistory: { "2025-02": "30" },
            },
            {
              creditor: "Chase",
              accountLastFour: "5678",
              accountType: "Revolving",
              status: "Current",
              paymentStatus: "Current",
              balance: 0,
            },
            {
              creditor: "Synchrony Bank",
              accountLastFour: "9012",
              accountType: "Revolving",
              status: "Current",
              paymentStatus: "Current",
              balance: 860,
            },
            {
              creditor: "Midland Credit Management",
              accountLastFour: "3456",
              accountType: "Collection",
              status: "Collection",
              paymentStatus: "Collection",
              balance: 412,
              dateOpened: "2024-09-01",
              originalCreditor: "Verizon Wireless",
            },
          ],
          inquiries: [
            { company: "Capital One", date: "2026-08-14", type: "hard" },
            { company: "QuickCash Online", date: "2026-10-02", type: inquiryType },
          ],
          publicRecords: [],
        },
      },
    ],
    unattributed: [],
  };
}

describe("defect 2 — unknown inquiry type must not fail the read", () => {
  it.each([
    ["unknown", "unknown"],
    ["online", "unknown"],
    [undefined, "unknown"],
    ["Hard", "hard"],
  ])("inquiry type %p reads as %p and the read succeeds", async (modelType, storedType) => {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(extractionReply(modelType))));
    const session = createSession("jordan-consumer");
    await runExtractionForSession(session, {
      bureau: "merged",
      fileName: "report.txt",
      fileType: "text/plain",
      bytes: Buffer.from(SYNTHETIC_TXT, "utf8"),
    });
    const stored = session;
    expect(stored.extractionStatus).toBe("ready");
    const doc = stored.reportDocuments[0];
    expect(doc).toBeDefined();
    const quickCash = doc!.content.inquiries?.find((i) => i.company === "QuickCash Online");
    expect(quickCash).toBeDefined();
    expect(quickCash!.type).toBe(storedType);
  });

  it("the same file reads identically on repeat (no model-variance flake)", async () => {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(extractionReply("unknown"))));
    const first = createSession("jordan-consumer");
    await runExtractionForSession(first, {
      bureau: "merged",
      fileName: "report.txt",
      fileType: "text/plain",
      bytes: Buffer.from(SYNTHETIC_TXT, "utf8"),
    });
    const second = createSession("jordan-consumer");
    await runExtractionForSession(second, {
      bureau: "merged",
      fileName: "report.txt",
      fileType: "text/plain",
      bytes: Buffer.from(SYNTHETIC_TXT, "utf8"),
    });
    expect(first.extractionStatus).toBe("ready");
    expect(second.extractionStatus).toBe("ready");
    expect(first.reportDocuments[0]?.content.inquiries?.length).toBe(2);
    expect(second.reportDocuments[0]?.content.inquiries?.length).toBe(2);
  });
});

// ---------------------------------------------------------------------
// Defect 3 — poisoned snapshot survives hydration
// ---------------------------------------------------------------------

/** How PostgREST renders a timestamptz value. */
function postgrestForm(iso: string): string {
  return iso.endsWith("Z") ? `${iso.slice(0, -1)}+00:00` : iso;
}

function typedRow(entry: AuditEntry, createdAt: string): Record<string, unknown> {
  return {
    id: uuidFor("activity_log", `onboarding:${entry.id}`),
    app_id: `onboarding:${entry.id}`,
    consumer_id: consumerUuid(entry.consumerId),
    actor: entry.actor,
    action: entry.action,
    source_record: entry.sourceRecord,
    target_record: entry.targetRecord,
    detail: entry.detail,
    previous_hash: entry.previousHash,
    hash: entry.hash,
    created_at: createdAt,
  };
}

function buildLog(): AuditEntry[] {
  let log: AuditEntry[] = [];
  log = appendAuditEntry(log, {
    consumerId: "cons-A",
    actor: "onboarding",
    action: "session_created",
    sourceRecord: "session:sess-1",
    targetRecord: "profile:cons-A",
    detail: "Session created.",
  });
  log = appendAuditEntry(log, {
    consumerId: "cons-A",
    actor: "onboarding",
    action: "report_uploaded",
    sourceRecord: "upload:report-1",
    targetRecord: "session:sess-1",
    detail: "Report uploaded.",
  });
  return log;
}

class FakeAdapter implements RepositoryAdapter {
  public upserts: { table: string; row: Record<string, unknown> }[] = [];
  constructor(private tables: Record<string, Record<string, unknown>[]>) {}
  async upsert(table: string, row: Record<string, unknown>): Promise<void> {
    this.upserts.push({ table, row });
  }
  async deleteEq(): Promise<void> {}
  async selectAll(table: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    const rows = [...(this.tables[table] ?? [])].map((r) => ({ ...r }));
    rows.sort((a, b) => String(a[orderBy] ?? "").localeCompare(String(b[orderBy] ?? "")));
    return rows;
  }
  async selectEq(table: string, column: string, value: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    return (await this.selectAll(table, orderBy)).filter((r) => String(r[column]) === value);
  }
}

function profileRow(consumerId: string): Record<string, unknown> {
  return {
    id: uuidFor("onboarding_profiles", consumerId),
    app_id: consumerId,
    consumer_id: consumerUuid(consumerId),
    created_at: TS,
  };
}

describe("defect 3 — a snapshot poisoned by a pre-fix broken load heals", () => {
  it("snapshot entries with PostgREST-form createdAt verify after hydration (no hash-chain error)", async () => {
    const log = buildLog();
    // The live poison: a snapshot written from a load that ran
    // BEFORE the created_at canonicalization existed, so its
    // entries carry "+00:00" createdAt strings. The typed rows
    // are the same instants in PostgREST form.
    const poisonedSnapshot = log.map((e) => ({ ...e, createdAt: postgrestForm(e.createdAt) }));
    const adapter = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [profileRow("cons-A")],
      record_snapshots: [
        {
          aggregate: "activity_log",
          app_id: "onboarding",
          consumer_id: null,
          snapshot: { entries: poisonedSnapshot },
          updated_at: TS,
        },
      ],
      activity_log: log.map((e) => typedRow(e, postgrestForm(e.createdAt))),
    });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();

    expect(getOnboardingActivityLog()).toHaveLength(2);
    expect(verifyOnboardingActivityLog()).toBe(true);
    const messages = getRepositoryDiagnostics().map((d) => d.message).join("\n");
    expect(messages).not.toContain("Hash chain verification failed after hydration for the onboarding log.");
    // The healed snapshot was re-mirrored, so the next process
    // loads exact entries instead of re-poisoning itself.
    const healed = adapter.upserts.filter(
      (u) => u.table === "record_snapshots" && (u.row as { aggregate?: unknown }).aggregate === "activity_log",
    );
    expect(healed.length).toBeGreaterThan(0);
    const healedEntries = ((healed[healed.length - 1].row.snapshot as { entries: AuditEntry[] }).entries ?? []) as AuditEntry[];
    expect(healedEntries.length).toBe(2);
    expect(healedEntries.every((e) => e.createdAt.endsWith("Z"))).toBe(true);
    expect(verifyAuditChain(healedEntries)).toBe(true);
  });

  it("a snapshot entry with a null consumerId is recovered from its typed row", async () => {
    const log = buildLog();
    // Same poison, plus the consumerId lost: the snapshot entry
    // has consumerId null, but the typed row carries the uuid and
    // the profile row resolves it.
    const poisonedSnapshot = log.map((e) => ({ ...e, consumerId: null as string | null }));
    const adapter = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [profileRow("cons-A")],
      record_snapshots: [
        {
          aggregate: "activity_log",
          app_id: "onboarding",
          consumer_id: null,
          snapshot: { entries: poisonedSnapshot },
          updated_at: TS,
        },
      ],
      activity_log: log.map((e) => typedRow(e, postgrestForm(e.createdAt))),
    });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();

    expect(getOnboardingActivityLog()).toHaveLength(2);
    expect(verifyOnboardingActivityLog()).toBe(true);
    expect(getOnboardingActivityLog()[0].consumerId).toBe("cons-A");
    const messages = getRepositoryDiagnostics().map((d) => d.message).join("\n");
    expect(messages).not.toContain("Hash chain verification failed after hydration for the onboarding log.");
  });

  it("a tampered snapshot is set aside for typed rows that verify, and the failure names the broken entry", async () => {
    const log = buildLog();
    // Tampered snapshot, GOOD typed rows: the snapshot's audit-2
    // detail was edited, so its hash cannot reproduce — but the
    // typed rows verify end to end. The snapshot must never be
    // trusted over typed rows that verify; the loader sets it
    // aside, loads the typed rows, and names the broken entry.
    const tampered = log.map((e, i) => (i === 1 ? { ...e, detail: "Report uploaded (edited)." } : e));
    const adapter = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [profileRow("cons-A")],
      record_snapshots: [
        {
          aggregate: "activity_log",
          app_id: "onboarding",
          consumer_id: null,
          snapshot: { entries: tampered },
          updated_at: TS,
        },
      ],
      activity_log: log.map((e) => typedRow(e, postgrestForm(e.createdAt))),
    });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();

    expect(getOnboardingActivityLog()).toHaveLength(2);
    expect(verifyOnboardingActivityLog()).toBe(true);
    const messages = getRepositoryDiagnostics().map((d) => d.message).join("\n");
    expect(messages).toContain("snapshot failed chain verification");
    expect(messages).toContain("audit-2");
    expect(messages).not.toContain("Hash chain verification failed after hydration for the onboarding log.");
    // The verified typed reconstruction re-mirrored as the
    // snapshot, so the tamper does not survive the next start.
    const healed = adapter.upserts.filter(
      (u) => u.table === "record_snapshots" && (u.row as { aggregate?: unknown }).aggregate === "activity_log",
    );
    expect(healed.length).toBeGreaterThan(0);
    const healedEntries = ((healed[healed.length - 1].row.snapshot as { entries: AuditEntry[] }).entries ?? []) as AuditEntry[];
    expect(healedEntries[1].detail).toBe("Report uploaded.");
  });

  it("when neither snapshot nor typed rows can verify, the broken entry is quarantined and the log heals", async () => {
    const log = buildLog();
    // Tampered snapshot AND tampered typed rows: the detail is
    // corrupted in both copies, so no repair can restore the
    // hash. Fix round 4, 2026-11-22: the loader no longer loads
    // the broken chain and fails every process forever — it
    // quarantines at the first unverifiable entry, loads the
    // verified prefix, and re-mirrors the healed snapshot. The
    // tampered entry stays in Postgres as a typed row; the live
    // log is whole again from the prefix on.
    const tampered = log.map((e, i) => (i === 1 ? { ...e, detail: "Report uploaded (edited)." } : e));
    const adapter = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [profileRow("cons-A")],
      record_snapshots: [
        {
          aggregate: "activity_log",
          app_id: "onboarding",
          consumer_id: null,
          snapshot: { entries: tampered },
          updated_at: TS,
        },
      ],
      activity_log: tampered.map((e) => typedRow(e, postgrestForm(e.createdAt))),
    });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();

    expect(getOnboardingActivityLog()).toHaveLength(1);
    expect(getOnboardingActivityLog()[0].id).toBe("audit-1");
    expect(verifyOnboardingActivityLog()).toBe(true);
    const messages = getRepositoryDiagnostics().map((d) => d.message).join("\n");
    expect(messages).toContain("Quarantined the onboarding log at audit-2");
    expect(messages).toContain("hash:");
    expect(messages).not.toContain("Hash chain verification failed after hydration for the onboarding log");
    // The healed snapshot was re-mirrored (prefix only), so the
    // next process loads the healed log instead of the tamper.
    const healed = adapter.upserts.filter(
      (u) => u.table === "record_snapshots" && (u.row as { aggregate?: unknown }).aggregate === "activity_log",
    );
    expect(healed.length).toBeGreaterThan(0);
    const healedEntries = ((healed[healed.length - 1].row.snapshot as { entries: AuditEntry[] }).entries ?? []) as AuditEntry[];
    expect(healedEntries.map((e) => e.id)).toEqual(["audit-1"]);
    expect(verifyAuditChain(healedEntries)).toBe(true);
  });
});

// ---------------------------------------------------------------------
// Defect 4 — missing-field lead classed "Confirmed inconsistency"
// ---------------------------------------------------------------------

/** The live Midland lead: a collection account with no DOFD. */
function missingDofdLead(): AuditLead {
  return {
    section: "6.2",
    tag: "M2-STRUCT-DEPENDENCY",
    itemPermanentId: "Equifax:AC:Midland Credit Management|3456",
    accountPermanentId: "Equifax:AC:Midland Credit Management|3456",
    bureau: "Equifax",
    fieldName: "date_of_first_delinquency",
    reportedValue: "Not reported",
    detail:
      "A collection account is expected to show a date of first delinquency; without it the reporting period cannot be checked. Under § 1681s-2(a)(5) the furnisher has a duty to report the delinquency date — this item is evaluated against that duty.",
    exhibit: "Equifax — Midland Credit Management — §6.2 — date_of_first_delinquency",
    needsConfirmation: false,
    faceOfReport: true,
  };
}

describe("defect 4 — a missing field is incomplete reporting, never a confirmed inconsistency", () => {
  it("a missing-DOFD lead classifies as Incomplete reporting", () => {
    const findings = classifyLeads([missingDofdLead()], [], []);
    expect(findings).toHaveLength(1);
    expect(findings[0].class).toBe("Incomplete reporting");
    expect(findings[0].severity).toBe("Moderate");
  });

  it("the live-like audit classes the Midland missing-DOFD finding as Incomplete reporting and the gate passes", () => {
    // Live extraction, as the model produced it: month-only dates
    // came back null, and the Midland DOFD was not captured.
    const doc: ReportDocument = {
      bureau: "Equifax",
      reportDate: "2026-11-21",
      pages: [{ pageNumber: 1, readable: true }],
      content: {
        personalInfo: { legalName: "Jordan Test", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
        addresses: [],
        accounts: [
          {
            creditor: "Capital One",
            accountLastFour: "1234",
            accountType: "Revolving",
            status: "Current",
            paymentStatus: "Current",
            balance: 1240,
            dateOpened: null,
            paymentHistory: { "2025-02": "30" },
          },
          {
            creditor: "Chase",
            accountLastFour: "5678",
            accountType: "Revolving",
            status: "Current",
            paymentStatus: "Current",
            balance: 0,
            dateOpened: null,
          },
          {
            creditor: "Synchrony Bank",
            accountLastFour: "9012",
            accountType: "Revolving",
            status: "Current",
            paymentStatus: "Current",
            balance: 860,
            dateOpened: null,
          },
          {
            creditor: "Midland Credit Management",
            accountLastFour: "3456",
            accountType: "Collection",
            status: "Collection",
            paymentStatus: "Collection",
            balance: 412,
            dateOpened: null,
            originalCreditor: "Verizon Wireless",
            dofd: null,
          },
        ],
        inquiries: [
          { company: "Capital One", date: "2026-08-14", type: "hard" },
          { company: "QuickCash Online", date: "2026-10-02", type: "unknown" },
        ],
        publicRecords: [],
      },
    };
    const run = runAudit({ consumerId: "jordan-consumer", reports: [doc] });
    const dofd = run.findings.find((f) => f.fieldName === "date_of_first_delinquency");
    expect(dofd).toBeDefined();
    expect(dofd!.class).toBe("Incomplete reporting");
    expect(run.findings.filter((f) => f.class === "Confirmed inconsistency").length).toBe(1);
    expect(run.qualityGate.passed).toBe(true);
    expect(run.qualityGate.failures).toEqual([]);
  });
});
