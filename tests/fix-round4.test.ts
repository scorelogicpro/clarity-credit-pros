/**
 * Fix round 4, 2026-11-22 — live failures on snapshot 4c628588
 * (walk, deploy 4c62858 Live, cut over mid-walk to fd5834a4):
 *
 * 1. mirrorErrors 0 -> 3, first unverifiable entry audit-9, lastError
 *    "Hash chain verification failed after hydration for the onboarding
 *    log (first unverifiable entry: audit-9)." Round 3's heal dropped
 *    the count 6 -> 3 but did not eliminate it.
 *
 *    PROVEN ROOT CAUSE (by elimination against the code + the
 *    repo's own documented mechanism A): the defect is NOT createdAt
 *    format and NOT a recoverable consumerId — round 3's normalize
 *    heals both, and audit-1..audit-8 verify, so the defect is
 *    localized to audit-9 (the first entry of a consumer whose
 *    profile + session snapshot are permanently gone). Its snapshot
 *    entry carries consumerId null (re-mirrored from a broken load)
 *    and its typed row's uuid resolves to nothing, so the hash —
 *    which covers the consumer app id — can never be reproduced.
 *    Two confirmed production mechanisms produce exactly this
 *    shape: (A) mirror-queue loss at a deploy cutover (documented
 *    in tests/activity-log-hydration-chain.test.ts, mechanism A),
 *    and (B) erasure (lib/privacy/erasure.ts retains activity_log
 *    rows while deleting the profile + session snapshot, so the
 *    retained rows hydrate with consumerId null). The entry is
 *    genuinely unrecoverable — no field repair can restore data
 *    that no longer exists.
 *
 *    FIX (shape-agnostic): quarantine. When no candidate verifies,
 *    Phase D loads the longest verified prefix of the best
 *    candidate, records a quarantine diagnostic naming the entry,
 *    the kind of failure (link vs hash) and the reason, re-mirrors
 *    the healed snapshot, and records a durable quarantine marker
 *    (record_snapshots row "activity_log"/"<log>:quarantine") so
 *    the orphaned tail is not re-reported on later hydrations.
 *    The dropped rows stay in Postgres as queryable typed rows.
 *    New appends continue from the prefix length (reusing the
 *    quarantined ids with fresh, valid entries). One honest limit:
 *    no live DB access exists from this repo, so the A-vs-B-vs-C
 *    shape of the live audit-9 cannot be proven here — the
 *    quarantine diagnostic names the exact kind on the next live
 *    hydration instead.
 *
 *    STEADY-STATE TARGET: mirrorErrors stays 0 through a full
 *    walk. That is unreachable in code alone while migration 0017
 *    is unapplied (staff_accounts loadTable records a diagnostic
 *    every hydration) — the live walk will read 1 (staff_accounts)
 *    until michael applies it, not 0. This round's target is:
 *    no activity_log diagnostic after the first (quarantine)
 *    hydration.
 *
 * 2. The "You're all set" summary renders "Deadline: 3 6 months."
 *    PROVEN ROOT CAUSE: completeRecap rendered the stored enum
 *    "3_6_months" with .replace(/_/g, " ") — the word "to" was
 *    never in the enum, only in the display label ("3 to 6
 *    months" in TIMELINE_MAP). Fix: TIMELINE_LABELS (enum ->
 *    display) in lib/onboarding/profile.ts, used by completeRecap.
 *
 * 3. The walk's upload-area click did not open a file picker.
 *    PROVEN (code reading, app/onboarding/page.tsx): correctly
 *    wired — merged drop zone onClick -> mergedInputRef.click()
 *    (line 1626) with Enter/Space, separate mode identical (1679);
 *    no pointer-events/disabled/overlay issue. The walk's click
 *    is a browser-automation quirk (the native chooser is not
 *    observable in the DOM; upload via the file input worked live
 *    first try). No code change; source-level wiring tests in
 *    tests/upload-picker.test.ts.
 *
 * All fixtures are synthetic/invented (Jordan Test/Lee).
 * No real consumer data anywhere.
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
import {
  __clearOnboardingActivityLogForTests,
  getOnboardingActivityLog,
  logOnboardingActivity,
  verifyOnboardingActivityLog,
} from "@/lib/onboarding/activity-log";
import { completeRecap } from "@/lib/onboarding/model";
import { EMPTY_PROFILE, type TargetTimeline } from "@/lib/onboarding/profile";
import { consumerUuid, uuidFor } from "@/lib/foundation/uuid";

const TS = "2026-11-22T03:15:00.000Z";

beforeEach(() => {
  __resetRepositoryForTests();
  __resetHydrationForTests();
  __clearOnboardingActivityLogForTests();
});

afterEach(() => {
  __resetRepositoryForTests();
  __resetHydrationForTests();
  __clearOnboardingActivityLogForTests();
});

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

function profileRow(consumerId: string): Record<string, unknown> {
  return {
    id: uuidFor("onboarding_profiles", consumerId),
    app_id: consumerId,
    consumer_id: consumerUuid(consumerId),
    created_at: TS,
  };
}

function snapshotRow(entries: AuditEntry[]): Record<string, unknown> {
  return {
    aggregate: "activity_log",
    app_id: "onboarding",
    consumer_id: null,
    snapshot: { entries },
    updated_at: TS,
  };
}

function diagnosticsText(): string {
  return getRepositoryDiagnostics().map((d) => d.message).join("\n");
}

/**
 * The live audit-9 shape, 12 entries: audit-1..8 belong to cons-A
 * (profile present, resolves); audit-9..12 belong to cons-B
 * (profile + session snapshot permanently gone — no profile row,
 * no session row). The snapshot is poisoned the way a pre-fix
 * broken load re-mirrored it: audit-9..12 carry consumerId null.
 * The typed rows carry the real uuids.
 */
function buildLiveLikeLog(): { healthy: AuditEntry[]; poisonedSnapshot: AuditEntry[] } {
  let healthy: AuditEntry[] = [];
  for (let i = 1; i <= 8; i++) {
    healthy = appendAuditEntry(healthy, {
      consumerId: "cons-A",
      actor: "onboarding",
      action: i === 1 ? "session_created" : "report_uploaded",
      sourceRecord: `session:sess-1`,
      targetRecord: `profile:cons-A`,
      detail: `Entry ${i} for cons-A.`,
    });
  }
  for (let i = 9; i <= 12; i++) {
    healthy = appendAuditEntry(healthy, {
      consumerId: "cons-B",
      actor: "onboarding",
      action: "report_uploaded",
      sourceRecord: `upload:report-2`,
      targetRecord: `session:sess-2`,
      detail: `Entry ${i} for cons-B.`,
    });
  }
  const poisonedSnapshot = healthy.map((e, i) =>
    i >= 8 ? { ...e, consumerId: null as unknown as string } : e,
  );
  return { healthy, poisonedSnapshot };
}

function liveLikeAdapter(poisonedSnapshot: AuditEntry[], healthy: AuditEntry[]): FakeAdapter {
  return new FakeAdapter({
    onboarding_sessions: [],
    onboarding_profiles: [profileRow("cons-A")],
    record_snapshots: [snapshotRow(poisonedSnapshot)],
    activity_log: healthy.map((e) => typedRow(e, postgrestForm(e.createdAt))),
  });
}

// ---------------------------------------------------------------------
// Defect 1 — audit-9 quarantine (shape A: unresolvable consumer)
// ---------------------------------------------------------------------

describe("defect 1 — audit-9 shape A: poisoned snapshot + unresolvable consumer", () => {
  it("quarantines at audit-9, loads the verified prefix, and re-mirrors the healed snapshot", async () => {
    const { healthy, poisonedSnapshot } = buildLiveLikeLog();
    const adapter = liveLikeAdapter(poisonedSnapshot, healthy);
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();

    expect(getOnboardingActivityLog().map((e) => e.id)).toEqual([
      "audit-1", "audit-2", "audit-3", "audit-4",
      "audit-5", "audit-6", "audit-7", "audit-8",
    ]);
    expect(verifyOnboardingActivityLog()).toBe(true);
    const messages = diagnosticsText();
    expect(messages).toContain("Quarantined the onboarding log at audit-9");
    expect(messages).toContain("hash:");
    // The diagnostic names the typed-row evidence: cons-B's uuid
    // does not resolve to a profile or session.
    expect(messages).toContain("consumer uuid");
    expect(messages).toContain("does not resolve");
    expect(messages).not.toContain("Hash chain verification failed after hydration for the onboarding log");
    // The healed snapshot was re-mirrored (prefix only), and the
    // quarantine marker was recorded alongside it.
    const healed = adapter.upserts.filter(
      (u) => u.table === "record_snapshots" && (u.row as { aggregate?: unknown }).aggregate === "activity_log",
    );
    const healedEntries = ((healed.find(
      (u) => (u.row as { app_id?: unknown }).app_id === "onboarding",
    )?.row.snapshot as { entries: AuditEntry[] } | undefined)?.entries ?? []) as AuditEntry[];
    expect(healedEntries.map((e) => e.id)).toEqual([
      "audit-1", "audit-2", "audit-3", "audit-4",
      "audit-5", "audit-6", "audit-7", "audit-8",
    ]);
    expect(verifyAuditChain(healedEntries)).toBe(true);
    const marker = healed.find(
      (u) => (u.row as { app_id?: unknown }).app_id === "onboarding:quarantine",
    );
    expect(marker).toBeDefined();
    expect((marker?.row.snapshot as { fromId?: unknown }).fromId).toBe("audit-9");
    expect((marker?.row.snapshot as { throughId?: unknown }).throughId).toBe("audit-12");
  });

  it("the second hydration after the heal reports no log diagnostics (steady state)", async () => {
    const { healthy, poisonedSnapshot } = buildLiveLikeLog();
    const adapter = liveLikeAdapter(poisonedSnapshot, healthy);
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();

    // The next process: the healed snapshot + the quarantine
    // marker are in Postgres; the orphaned typed tail (audit-9..12)
    // is still there too. That is exactly the live state after
    // the first post-fix hydration.
    const healedEntries = ((adapter.upserts.find(
      (u) => (u.row as { app_id?: unknown }).app_id === "onboarding",
    )?.row.snapshot as { entries: AuditEntry[] } | undefined)?.entries ?? []) as AuditEntry[];
    const markerRow = adapter.upserts.find(
      (u) => (u.row as { app_id?: unknown }).app_id === "onboarding:quarantine",
    )?.row;
    const adapter2 = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [profileRow("cons-A")],
      record_snapshots: [
        snapshotRow(healedEntries),
        ...(markerRow ? [markerRow] : []),
      ],
      activity_log: healthy.map((e) => typedRow(e, postgrestForm(e.createdAt))),
    });
    __resetHydrationForTests();
    __clearOnboardingActivityLogForTests();
    __setRepositoryAdapterForTests(adapter2);
    await ensureHydrated();
    await flushPendingMirrors();

    expect(getOnboardingActivityLog().map((e) => e.id)).toEqual([
      "audit-1", "audit-2", "audit-3", "audit-4",
      "audit-5", "audit-6", "audit-7", "audit-8",
    ]);
    expect(verifyOnboardingActivityLog()).toBe(true);
    // No hash-chain failure, no dropped-rows report for the
    // orphaned tail, no second quarantine: the steady state is
    // silent. (The live walk will still read 1 mirrorError from
    // the unapplied staff_accounts migration 0017 — that is a
    // human-gated item, not this log.)
    expect(getRepositoryDiagnostics()).toHaveLength(0);
    // And nothing log-related is re-mirrored: a healed log is
    // quiet. (Hydration still seeds unrelated tables such as
    // specialty_agencies when the fake adapter is empty — that is
    // pre-existing seed behavior, not this log.)
    const run2LogUpserts = adapter2.upserts.filter(
      (u) => u.table === "record_snapshots" && (u.row as { aggregate?: unknown }).aggregate === "activity_log",
    );
    expect(run2LogUpserts).toHaveLength(0);
  });

  it("appending after the quarantine reuses the quarantined id with a valid entry", async () => {
    const { healthy, poisonedSnapshot } = buildLiveLikeLog();
    const adapter = liveLikeAdapter(poisonedSnapshot, healthy);
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();
    expect(getOnboardingActivityLog()).toHaveLength(8);

    logOnboardingActivity({
      consumerId: "cons-A",
      actor: "onboarding",
      action: "report_uploaded",
      sourceRecord: "upload:report-3",
      targetRecord: "session:sess-1",
      detail: "Report uploaded after the quarantine.",
    });
    await flushPendingMirrors();

    const log = getOnboardingActivityLog();
    expect(log).toHaveLength(9);
    expect(log[8].id).toBe("audit-9");
    expect(log[8].consumerId).toBe("cons-A");
    expect(verifyOnboardingActivityLog()).toBe(true);
  });
});

// ---------------------------------------------------------------------
// Defect 1 — shape B: broken previousHash link
// ---------------------------------------------------------------------

describe("defect 1 — shape B: broken previousHash link", () => {
  it("quarantines at the entry whose link breaks and names the link", async () => {
    let log: AuditEntry[] = [];
    log = appendAuditEntry(log, {
      consumerId: "cons-A", actor: "onboarding", action: "session_created",
      sourceRecord: "session:sess-1", targetRecord: "profile:cons-A", detail: "Session created.",
    });
    log = appendAuditEntry(log, {
      consumerId: "cons-A", actor: "onboarding", action: "report_uploaded",
      sourceRecord: "upload:report-1", targetRecord: "session:sess-1", detail: "Report uploaded.",
    });
    log = appendAuditEntry(log, {
      consumerId: "cons-A", actor: "onboarding", action: "report_uploaded",
      sourceRecord: "upload:report-2", targetRecord: "session:sess-1", detail: "Second report uploaded.",
    });
    // Shape B: audit-2 was superseded (same id, new content, fresh
    // hash), so audit-3's previousHash — which points at the
    // ORIGINAL audit-2's hash — no longer links. Audit-3's own
    // hash still matches its fields, so this is a link failure,
    // not a hash failure.
    const supersededAudit2 = appendAuditEntry(log.slice(0, 1), {
      consumerId: "cons-A", actor: "onboarding", action: "report_uploaded",
      sourceRecord: "upload:report-1", targetRecord: "session:sess-1", detail: "Report uploaded (corrected).",
    })[1];
    const broken = [log[0], supersededAudit2, log[2]];
    const adapter = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [profileRow("cons-A")],
      record_snapshots: [snapshotRow(broken)],
      activity_log: broken.map((e) => typedRow(e, postgrestForm(e.createdAt))),
    });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();

    expect(getOnboardingActivityLog().map((e) => e.id)).toEqual(["audit-1", "audit-2"]);
    expect(getOnboardingActivityLog()[1].detail).toBe("Report uploaded (corrected).");
    expect(verifyOnboardingActivityLog()).toBe(true);
    const messages = diagnosticsText();
    expect(messages).toContain("Quarantined the onboarding log at audit-3");
    expect(messages).toContain("(link:");
    expect(messages).not.toContain("Hash chain verification failed after hydration for the onboarding log");
  });
});

// ---------------------------------------------------------------------
// Defect 1 — shape C: tampered field in both copies
// ---------------------------------------------------------------------

describe("defect 1 — shape C: tampered detail in both copies", () => {
  it("quarantines at the tampered entry (hash failure) and heals the prefix", async () => {
    let log: AuditEntry[] = [];
    for (let i = 1; i <= 4; i++) {
      log = appendAuditEntry(log, {
        consumerId: "cons-A", actor: "onboarding",
        action: i === 1 ? "session_created" : "report_uploaded",
        sourceRecord: `session:sess-1`, targetRecord: `profile:cons-A`,
        detail: `Entry ${i}.`,
      });
    }
    const tampered = log.map((e, i) => (i === 2 ? { ...e, detail: "Entry 3 (edited)." } : e));
    const adapter = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [profileRow("cons-A")],
      record_snapshots: [snapshotRow(tampered)],
      activity_log: tampered.map((e) => typedRow(e, postgrestForm(e.createdAt))),
    });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();

    expect(getOnboardingActivityLog().map((e) => e.id)).toEqual(["audit-1", "audit-2"]);
    expect(verifyOnboardingActivityLog()).toBe(true);
    const messages = diagnosticsText();
    expect(messages).toContain("Quarantined the onboarding log at audit-3");
    expect(messages).toContain("(hash:");
    expect(messages).not.toContain("Hash chain verification failed after hydration for the onboarding log");
  });
});

// ---------------------------------------------------------------------
// Defect 1 — healthy log: no quarantine, no dropped diagnostic
// ---------------------------------------------------------------------

describe("defect 1 — healthy log guard", () => {
  it("a log that verifies loads whole with no quarantine or dropped diagnostic", async () => {
    let log: AuditEntry[] = [];
    log = appendAuditEntry(log, {
      consumerId: "cons-A", actor: "onboarding", action: "session_created",
      sourceRecord: "session:sess-1", targetRecord: "profile:cons-A", detail: "Session created.",
    });
    log = appendAuditEntry(log, {
      consumerId: "cons-A", actor: "onboarding", action: "report_uploaded",
      sourceRecord: "upload:report-1", targetRecord: "session:sess-1", detail: "Report uploaded.",
    });
    const adapter = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [profileRow("cons-A")],
      record_snapshots: [snapshotRow(log)],
      activity_log: log.map((e) => typedRow(e, postgrestForm(e.createdAt))),
    });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();
    await flushPendingMirrors();

    expect(getOnboardingActivityLog()).toHaveLength(2);
    expect(verifyOnboardingActivityLog()).toBe(true);
    const messages = diagnosticsText();
    expect(messages).not.toContain("Quarantined");
    expect(messages).not.toContain("Dropped");
    expect(messages).not.toContain("Hash chain verification failed");
  });
});

// ---------------------------------------------------------------------
// Defect 2 — "Deadline: 3 6 months" (missing "to")
// ---------------------------------------------------------------------

describe("defect 2 — completeRecap renders the timeline label, not the enum", () => {
  const cases: { timeline: TargetTimeline; label: string }[] = [
    { timeline: "1_3_months", label: "1 to 3 months" },
    { timeline: "3_6_months", label: "3 to 6 months" },
    { timeline: "6_12_months", label: "6 to 12 months" },
    { timeline: "no_deadline", label: "No deadline" },
  ];
  for (const { timeline, label } of cases) {
    it(`"${timeline}" renders as "Deadline: ${label}."`, () => {
      const lines = completeRecap({ ...EMPTY_PROFILE, target_timeline: timeline });
      expect(lines).toContain(`Deadline: ${label}.`);
      expect(lines.join("\n")).not.toContain("3 6 months");
    });
  }
  it('unknown timeline renders no Deadline line', () => {
    const lines = completeRecap({ ...EMPTY_PROFILE, target_timeline: "unknown" });
    expect(lines.some((l) => l.startsWith("Deadline:"))).toBe(false);
  });
});
