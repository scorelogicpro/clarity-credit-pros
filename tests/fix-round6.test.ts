/**
 * Fix round 6, 2026-11-22 — LAST fix round for the mirror subsystem.
 *
 * Live failure on snapshot d15c235b (clean walk, deploy d15c235b
 * Live, no cutover, fresh baseline 0/0/0; §14 gate PASSED, model
 * calls 0 -> 9 with 0 failures): end-of-walk mirrorErrors is 1,
 * but it is a NEW shape, not the predicted staff_accounts one.
 * The full persistence.diagnostics list (new in round 5) has
 * exactly one entry, timestamped 2026-11-22T12:08:16.193Z:
 *
 *   "Dropped 30 typed documents log row(s) written after the
 *    latest snapshot: their hashes do not reproduce from the
 *    typed rows. Loaded the exact snapshot (6 entries) instead;
 *    the dropped rows remain in Postgres. 19 older orphaned
 *    row(s) were not re-reported (already quarantined)."
 *
 * PROVEN ROOT CAUSE — the "dropped rows" path itself is the bug
 * (it should have appended, not dropped), in two parts:
 *
 * (1) The snapshot branch never loads the verified prefix of the
 *     merged chain. Phase D (lib/integrations/hydration.ts) tries
 *     candidates in trust order — merged, snapshot, typed — and
 *     when the merged chain fails but the exact snapshot verifies,
 *     it loads ONLY the snapshot and drops EVERY typed row past
 *     it. But a forked tail is not all bad: after a quarantine
 *     (round 4) the healed process appends new entries that reuse
 *     the orphaned ids and chain VALIDLY from the snapshot, while
 *     rows written earlier against the superseded chain (by a
 *     stale process during a deploy cutover, or by any process
 *     whose log started from the pre-quarantine chain) still sit
 *     in Postgres past them. The merged chain breaks at the first
 *     superseded entry — audit-37 below — but audit-7..36 are a
 *     perfectly valid continuation the loader threw away. The
 *     quarantine branch already knows how to load a verified
 *     prefix (verifiedPrefix, lib/foundation/audit.ts); the
 *     snapshot branch simply never used it.
 *
 * (2) The dropped tail is re-reported on EVERY hydration. The
 *     quarantine marker (round 4) only ever covered the ORIGINAL
 *     quarantine's id range, so a tail written after it — the 30
 *     fresh rows — is "new" on every process start and mirrorErrors
 *     can never reach zero. The marker must be EXTENDED over the
 *     dropped tail when the loader drops it, exactly as the
 *     quarantine branch records its own range: then the failure is
 *     diagnosed once (with the break named) and the steady state
 *     is quiet.
 *
 * FIX (lib/integrations/hydration.ts, Phase D snapshot branch):
 * load verifiedPrefix(mergedOrdered) instead of the bare snapshot,
 * re-mirror it as the healed snapshot, name the break with
 * firstChainBreak (kind + first failing entry id — the old message
 * claimed "their hashes do not reproduce" for every shape, even a
 * link break), and extend the quarantine marker over the dropped
 * tail. The shape below reproduces the live diagnostic EXACTLY on
 * unfixed code (30 fresh / 19 orphaned / 6-entry snapshot) and
 * passes with the fix; a second hydration (healed snapshot +
 * extended marker) records ZERO diagnostics.
 *
 * The same fix handles the second-genesis shape (a snapshot whose
 * first 6 entries belong to a different chain generation than the
 * typed rows — e.g. a process that appended before hydrating):
 * the verified prefix is then just the snapshot, the break is
 * named at audit-7, and the marker still extends — tested below.
 *
 * Also in this round (diagnosis only, no code change needed):
 * - staff_accounts NEVER fires live. The load IS on the path
 *   (Stage 0, hydration.ts:321) and any failure IS recorded
 *   (loadTable catch), yet the live walk's single hydration
 *   recorded no staff_accounts diagnostic — so the live select
 *   succeeded and the table exists in live Postgres. Round 4/5's
 *   claim that steady-state mirrorErrors = 1 (staff_accounts) is
 *   wrong; migration 0017 does NOT gate mirrorErrors 0. Pinned
 *   below: with the table present (empty), hydration records no
 *   staff_accounts diagnostic.
 * - Finding-ID "prefix change" is not a change at all. AC-… is
 *   the ACCOUNT permanent id (sha256 of bureau + creditor +
 *   last-four, lib/audit/extraction.ts) and F-… is the FINDING id
 *   (sha256 of item id + field + index, lib/audit/
 *   classification.ts) — the round-3/4 reports quoted finding
 *   ids, the round-5 report quoted the account ids on the same
 *   cards. AC-5A7376EA (Midland) is identical in the round-3 and
 *   round-5 walks; F-121D6A96/F-822E8034 are identical in the
 *   round-3 and round-4 walks. Both are deterministic content
 *   hashes. Pinned below: the same leads classify to identical
 *   ids twice.
 *
 * All fixtures are synthetic/invented (Jordan Test / cons-A). No
 * real consumer data anywhere.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  appendAuditEntry,
  verifyAuditChain,
  type AuditEntry,
} from "@/lib/foundation/audit";
import {
  ensureHydrated,
  __resetHydrationForTests,
} from "@/lib/integrations/hydration";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  flushPendingMirrors,
  getRepositoryDiagnostics,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import { getPersistenceStatus } from "@/lib/integrations/status";
import {
  __loadActivityLog as loadDocumentsLog,
  getActivityLog as getDocumentsLog,
  verifyActivityLog as verifyDocumentsLog,
} from "@/lib/documents/engine";
import { clearDocumentsStore } from "@/lib/documents/store";
import { __clearStoreForTests } from "@/lib/onboarding/store";
import {
  __clearOnboardingActivityLogForTests,
} from "@/lib/onboarding/activity-log";
import { consumerUuid, uuidFor } from "@/lib/foundation/uuid";
import { classifyLeads } from "@/tests/support/legacy-rules/classification";
import { permanentId } from "@/lib/audit/extraction";
import type { AuditLead } from "@/lib/audit/types";

const TS = "2026-11-22T03:15:00.000Z";

/** How PostgREST renders a timestamptz value. */
function postgrestForm(iso: string): string {
  return iso.endsWith("Z") ? `${iso.slice(0, -1)}+00:00` : iso;
}

const DOC_ACTIONS = [
  "confirmation_set_created",
  "confirmation_answered",
  "documents_drafted",
  "document_opened",
  "document_signed",
  "mailing_recorded",
];

/** One documents-log entry for cons-A. */
function docEntry(detail: string, action?: string): Omit<AuditEntry, "id" | "createdAt" | "previousHash" | "hash"> {
  return {
    consumerId: "cons-A",
    actor: "consumer",
    action: action ?? DOC_ACTIONS[0],
    sourceRecord: "run:run-1",
    targetRecord: "set:set-1",
    detail,
  };
}

function appendN(log: AuditEntry[], n: number, label: string): AuditEntry[] {
  let out = log;
  for (let i = 0; i < n; i++) {
    out = appendAuditEntry(out, docEntry(`${label} entry ${out.length + 1} for cons-A.`, DOC_ACTIONS[out.length % DOC_ACTIONS.length]));
  }
  return out;
}

/** The activity_log row the mirror writes for a documents entry. */
function typedRow(entry: AuditEntry): Record<string, unknown> {
  return {
    id: uuidFor("activity_log", `documents:${entry.id}`),
    app_id: `documents:${entry.id}`,
    consumer_id: consumerUuid(entry.consumerId),
    actor: entry.actor,
    action: entry.action,
    source_record: entry.sourceRecord,
    target_record: entry.targetRecord,
    detail: entry.detail,
    previous_hash: entry.previousHash,
    hash: entry.hash,
    created_at: postgrestForm(entry.createdAt),
  };
}

function profileRow(consumerId: string): Record<string, unknown> {
  return {
    id: uuidFor("onboarding_profiles", consumerId),
    app_id: consumerId,
    consumer_id: consumerUuid(consumerId),
    created_at: TS,
  };
}

function snapshotRow(logName: string, entries: AuditEntry[]): Record<string, unknown> {
  return {
    aggregate: "activity_log",
    app_id: logName,
    consumer_id: null,
    snapshot: { entries },
    updated_at: TS,
  };
}

function markerRow(logName: string, fromId: string, throughId: string): Record<string, unknown> {
  return {
    aggregate: "activity_log",
    app_id: `${logName}:quarantine`,
    consumer_id: null,
    snapshot: { fromId, throughId, kind: "link", detail: "quarantined", at: TS },
    updated_at: TS,
  };
}

/** Persisting fake adapter: records upserts (like round 5's) so a
 *  test can build the "next process" from what hydration wrote. */
class FakeAdapter implements RepositoryAdapter {
  public upserts: { table: string; row: Record<string, unknown> }[] = [];
  constructor(
    private tables: Record<string, Record<string, unknown>[]>,
    private errorTables: Set<string> = new Set(),
  ) {}
  async upsert(table: string, row: Record<string, unknown>): Promise<void> {
    this.upserts.push({ table, row });
  }
  async deleteEq(): Promise<void> {}
  async selectAll(table: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    if (this.errorTables.has(table)) {
      throw new Error(`relation "${table}" does not exist`);
    }
    const rows = [...(this.tables[table] ?? [])].map((r) => ({ ...r }));
    rows.sort((a, b) => String(a[orderBy] ?? "").localeCompare(String(b[orderBy] ?? "")));
    return rows;
  }
  async selectEq(table: string, column: string, value: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    return (await this.selectAll(table, orderBy)).filter((r) => String(r[column]) === value);
  }
}

/**
 * The live fork, shape H1 (id reuse after quarantine + a stale
 * process appending against the superseded chain):
 * - healed chain: 36 valid entries, audit-1..36.
 * - old chain: audit-1..35 identical to healed, audit-36 with a
 *   different detail (same id, same previousHash, different hash),
 *   audit-37..55 continuing from the OLD audit-36.
 * - snapshot: healed audit-1..6 (6 entries).
 * - typed rows: healed audit-1..36 + old audit-37..55 (55 rows).
 * - quarantine marker: [audit-7..audit-25] (19 ids, the original
 *   quarantine's range).
 * Unfixed code drops 49 rows (30 fresh + 19 orphaned) with the
 * exact live wording; the merged chain breaks at audit-37 (link).
 */
function buildForkShape(): {
  snapshot: AuditEntry[];
  typed: AuditEntry[];
  healed36: AuditEntry[];
} {
  const healed36 = appendN([], 36, "Healed");
  const oldPrefix = healed36.slice(0, 35);
  const old36 = appendAuditEntry(oldPrefix, docEntry("Old entry 36 for cons-A (superseded detail).", DOC_ACTIONS[35 % DOC_ACTIONS.length]))[35];
  let oldTail: AuditEntry[] = [...oldPrefix, old36];
  for (let i = 37; i <= 55; i++) {
    oldTail = appendAuditEntry(oldTail, docEntry(`Old entry ${i} for cons-A.`, DOC_ACTIONS[(i - 1) % DOC_ACTIONS.length]));
  }
  const typed = [...healed36, ...oldTail.slice(36)];
  return { snapshot: healed36.slice(0, 6), typed, healed36 };
}

/**
 * Shape H3 (second genesis): the snapshot's 6 entries belong to a
 * different chain generation than the typed rows — the typed
 * audit-7's previousHash points at the OLD audit-6's hash, not the
 * snapshot audit-6's. The verified prefix is just the snapshot.
 */
function buildSecondGenesisShape(): { snapshot: AuditEntry[]; typed: AuditEntry[] } {
  const gen1 = appendN([], 55, "Gen-1");
  const gen2 = appendN([], 6, "Gen-2");
  return { snapshot: gen2, typed: gen1 };
}

function forkAdapter(shape: { snapshot: AuditEntry[]; typed: AuditEntry[] }): FakeAdapter {
  return new FakeAdapter({
    onboarding_sessions: [],
    onboarding_profiles: [profileRow("cons-A")],
    staff_accounts: [],
    record_snapshots: [
      snapshotRow("documents", shape.snapshot),
      markerRow("documents", "audit-7", "audit-25"),
    ],
    activity_log: shape.typed.map(typedRow),
  });
}

function resetAll(): void {
  __resetRepositoryForTests();
  __resetHydrationForTests();
  __clearStoreForTests();
  __clearOnboardingActivityLogForTests();
  loadDocumentsLog([]);
  clearDocumentsStore();
}

describe("fix round 6 — the dropped-rows path drops valid continuations and re-reports forever", () => {
  beforeEach(() => {
    resetAll();
  });
  afterEach(() => {
    resetAll();
  });

  it("first hydration loads the verified prefix (audit-1..36), names the audit-37 link break, and extends the marker", async () => {
    const { snapshot, typed, healed36 } = buildForkShape();
    expect(snapshot).toHaveLength(6);
    expect(typed).toHaveLength(55);
    const adapter = forkAdapter({ snapshot, typed });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();

    // The valid continuation is recovered, not dropped.
    expect(getDocumentsLog().map((e) => e.id)).toEqual(healed36.map((e) => e.id));
    expect(verifyDocumentsLog()).toBe(true);
    expect(getPersistenceStatus().mirrorErrors).toBe(1);

    // Exactly one diagnostic, naming the break (link at audit-37),
    // the dropped count, and the healed snapshot.
    const diagnostics = getRepositoryDiagnostics();
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].table).toBe("activity_log");
    expect(diagnostics[0].message).toMatch(/Dropped 19 typed documents log row\(s\)/);
    expect(diagnostics[0].message).toMatch(/link at audit-37/);
    expect(diagnostics[0].message).toMatch(/predecessor was superseded/);
    expect(diagnostics[0].message).toMatch(/36 verified entr/);
    expect(diagnostics[0].message).toMatch(/re-mirrored/);
    // The old wording claimed a hash failure for every shape; a
    // link break must not be reported as one.
    expect(diagnostics[0].message).not.toMatch(/their hashes do not reproduce/);

    // The healed snapshot was re-mirrored (36 entries, verifying).
    const mirrored = adapter.upserts.find(
      (u) => u.table === "record_snapshots" && (u.row as { app_id?: unknown }).app_id === "documents",
    )?.row.snapshot as { entries: AuditEntry[] } | undefined;
    expect(mirrored).toBeDefined();
    expect(mirrored!.entries).toHaveLength(36);
    expect(verifyAuditChain(mirrored!.entries)).toBe(true);
    expect(mirrored!.entries.map((e) => e.id)).toEqual(healed36.map((e) => e.id));

    // The marker was extended over the dropped tail (audit-37..55),
    // unioned with the original [audit-7..audit-25] range.
    const marker = adapter.upserts.find(
      (u) => u.table === "record_snapshots" && (u.row as { app_id?: unknown }).app_id === "documents:quarantine",
    )?.row.snapshot as { fromId?: unknown; throughId?: unknown } | undefined;
    expect(marker).toBeDefined();
    expect(marker!.fromId).toBe("audit-7");
    expect(marker!.throughId).toBe("audit-55");
  });

  it("second hydration (healed snapshot + extended marker) records zero diagnostics — the steady state", async () => {
    const { snapshot, typed, healed36 } = buildForkShape();
    const adapter = forkAdapter({ snapshot, typed });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();
    expect(getRepositoryDiagnostics()).toHaveLength(1);

    // The next process: the healed 36-entry snapshot + the extended
    // marker are in Postgres; the superseded typed tail is still
    // there too. staff_accounts exists (empty) — no diagnostic.
    const healedEntries = ((adapter.upserts.find(
      (u) => u.table === "record_snapshots" && (u.row as { app_id?: unknown }).app_id === "documents",
    )?.row.snapshot as { entries: AuditEntry[] } | undefined)?.entries ?? []) as AuditEntry[];
    const marker = adapter.upserts.find(
      (u) => u.table === "record_snapshots" && (u.row as { app_id?: unknown }).app_id === "documents:quarantine",
    )?.row;
    expect(healedEntries).toHaveLength(36);
    expect(marker).toBeDefined();
    const adapter2 = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [profileRow("cons-A")],
      staff_accounts: [],
      record_snapshots: [snapshotRow("documents", healedEntries), ...(marker ? [marker] : [])],
      activity_log: typed.map(typedRow),
    });
    __resetHydrationForTests();
    loadDocumentsLog([]);
    __setRepositoryAdapterForTests(adapter2);
    await ensureHydrated();
    await flushPendingMirrors();

    expect(getDocumentsLog().map((e) => e.id)).toEqual(healed36.map((e) => e.id));
    expect(verifyDocumentsLog()).toBe(true);
    expect(getRepositoryDiagnostics()).toHaveLength(0);
    const status = getPersistenceStatus();
    expect(status.mirrorErrors).toBe(0);
    expect(status.lastError).toBeNull();
    expect(status.diagnostics).toHaveLength(0);
  });

  it("second-genesis shape: prefix is just the snapshot, the audit-7 link break is named, the marker still extends", async () => {
    const { snapshot, typed } = buildSecondGenesisShape();
    const adapter = forkAdapter({ snapshot, typed });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();

    expect(getDocumentsLog()).toHaveLength(6);
    expect(verifyDocumentsLog()).toBe(true);
    const diagnostics = getRepositoryDiagnostics();
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toMatch(/Dropped 30 typed documents log row\(s\)/);
    expect(diagnostics[0].message).toMatch(/link at audit-7/);
    expect(diagnostics[0].message).toMatch(/6 verified entr/);
    // Steady state after the marker extension: a second hydration
    // with the extended marker records nothing.
    const marker = adapter.upserts.find(
      (u) => u.table === "record_snapshots" && (u.row as { app_id?: unknown }).app_id === "documents:quarantine",
    )?.row;
    expect(marker).toBeDefined();
    expect((marker!.snapshot as { throughId?: unknown }).throughId).toBe("audit-55");
    const adapter2 = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [profileRow("cons-A")],
      staff_accounts: [],
      record_snapshots: [snapshotRow("documents", snapshot), ...(marker ? [marker] : [])],
      activity_log: typed.map(typedRow),
    });
    __resetHydrationForTests();
    loadDocumentsLog([]);
    __setRepositoryAdapterForTests(adapter2);
    await ensureHydrated();
    await flushPendingMirrors();
    expect(getRepositoryDiagnostics()).toHaveLength(0);
    expect(getPersistenceStatus().mirrorErrors).toBe(0);
  });
});

describe("fix round 6 — staff_accounts does not gate mirrorErrors 0", () => {
  beforeEach(() => {
    resetAll();
  });
  afterEach(() => {
    resetAll();
  });

  it("with the staff_accounts table present (empty), hydration records no staff_accounts diagnostic", async () => {
    const adapter = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [profileRow("cons-A")],
      staff_accounts: [],
      record_snapshots: [],
      activity_log: [],
    });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();
    const diagnostics = getRepositoryDiagnostics();
    expect(diagnostics.filter((d) => d.table === "staff_accounts")).toHaveLength(0);
    expect(getPersistenceStatus().mirrorErrors).toBe(0);
  });
});

describe("fix round 6 — finding ids: AC- vs F- is two different fields, both deterministic", () => {
  it("the same leads classify to identical F- ids twice, and AC- ids are pure content hashes", () => {
    const leads: AuditLead[] = [
      {
        itemPermanentId: permanentId("Equifax", "AC", "Midland Credit Management|3456"),
        accountPermanentId: permanentId("Equifax", "AC", "Midland Credit Management|3456"),
        bureau: "Equifax",
        section: "6.7",
        tag: "M2-STRUCT-MISSING",
        fieldName: "date_of_first_delinquency",
        reportedValue: "NOT REPORTED",
        detail: "The date of first delinquency is not reported.",
        exhibit: "Equifax — p.1",
        needsConfirmation: false,
        faceOfReport: true,
      },
      {
        itemPermanentId: permanentId("Equifax", "AC", "Capital One|1234"),
        accountPermanentId: permanentId("Equifax", "AC", "Capital One|1234"),
        bureau: "Equifax",
        section: "6.7",
        tag: "M2-STRUCT-DEPENDENCY",
        fieldName: "status",
        reportedValue: "Current",
        detail: "Status says current but late marks are present.",
        exhibit: "Equifax — p.1",
        needsConfirmation: false,
        faceOfReport: true,
      },
    ];
    const first = classifyLeads(leads, [], [], {});
    const second = classifyLeads(leads, [], [], {});
    expect(first.map((f) => f.id)).toEqual(second.map((f) => f.id));
    expect(first.every((f) => f.id.startsWith("F-"))).toBe(true);
    // AC-… is the account permanent id on the same finding, a
    // different field from the finding id.
    expect(first.every((f) => (f.accountPermanentId ?? "").startsWith("AC-"))).toBe(true);
    expect(first[0].id).not.toBe(first[0].accountPermanentId);
    // Pure content hash: same inputs, same AC- id, every call.
    expect(permanentId("Equifax", "AC", "Midland Credit Management|3456")).toBe(
      permanentId("Equifax", "AC", "Midland Credit Management|3456"),
    );
  });
});
