/**
 * Diagnostic fix round, 2026-11-22 — hash-chain verification
 * failing after hydration for the onboarding log (live
 * /api/status 2026-11-22 ~04:02 CST: mirrorErrors 3, lastError
 * "Hash chain verification failed after hydration for the
 * onboarding log."; mirrorErrors was 0 on the previous walk).
 *
 * Two proven mechanisms, both in the typed-row path (the exact
 * snapshot entries normally mask them, so the failure only ever
 * shows after a deploy, when the snapshot is stale relative to
 * the typed rows):
 *
 * (B) created_at re-formatting. The entry hash covers createdAt
 * as the string `new Date().toISOString()` produces ("...Z"),
 * but PostgREST renders a timestamptz column with a numeric
 * offset ("...+00:00") — same instant, different string,
 * different hash. `activityLogEntryFromRow` now canonicalizes
 * created_at back through Date → ISO before the hash is
 * recomputed.
 *
 * (A) Unresolvable consumer. The hash covers the consumer APP
 * id, but the typed row stores only the consumer uuid, and
 * hydration resolves it through the onboarding-profile index.
 * When the profile row is missing (mirror queue lost at a
 * deploy cutover), the entry comes back with consumerId null
 * and its hash cannot reproduce. Phase D now verifies the
 * merged chain BEFORE loading: when it does not verify and an
 * exact snapshot exists, the snapshot alone is loaded and the
 * dropped typed rows are named in a diagnostic (they stay in
 * Postgres as queryable rows). Without a snapshot the typed
 * rows are the only source and stand, broken chain and all.
 *
 * No test here touches the live database; the fake adapter
 * returns the rows a hydration would read.
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { appendAuditEntry, verifyAuditChain, type AuditEntry } from "@/lib/foundation/audit";
import { activityLogEntryFromRow } from "@/lib/integrations/activity-log";
import { ensureHydrated, __resetHydrationForTests } from "@/lib/integrations/hydration";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  getRepositoryDiagnostics,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import { __clearStoreForTests } from "@/lib/onboarding/store";
import {
  __clearOnboardingActivityLogForTests,
  getOnboardingActivityLog,
  verifyOnboardingActivityLog,
} from "@/lib/onboarding/activity-log";
import { consumerUuid, uuidFor } from "@/lib/foundation/uuid";

const TS = "2026-11-22T03:15:00.000Z";

/** How PostgREST renders a timestamptz value: same instant as the
 *  ISO "Z" form, different string. */
function postgrestForm(iso: string): string {
  return iso.endsWith("Z") ? `${iso.slice(0, -1)}+00:00` : iso;
}

/** The activity_log row the mirror writes for an entry. */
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
  constructor(private tables: Record<string, Record<string, unknown>[]>) {}

  async upsert(): Promise<void> {}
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

function resetAll(): void {
  __resetRepositoryForTests();
  __resetHydrationForTests();
  __clearStoreForTests();
  __clearOnboardingActivityLogForTests();
}

describe("Diagnostic fix 2026-11-22 — hash chain after hydration", () => {
  beforeEach(() => {
    resetAll();
  });

  afterEach(() => {
    resetAll();
  });

  it("a PostgREST re-formatted created_at still verifies (live: every typed row failed)", () => {
    const log = buildLog();
    // Control: the ISO "Z" form as written verifies on any code.
    const zRows = log.map((e) => typedRow(e, e.createdAt));
    const zRebuilt = zRows.map((r) => activityLogEntryFromRow(r, () => "cons-A")!);
    expect(verifyAuditChain(zRebuilt)).toBe(true);
    // The live shape: the same rows as Postgres returns them.
    const pgRows = log.map((e) => typedRow(e, postgrestForm(e.createdAt)));
    const pgRebuilt = pgRows.map((r) => activityLogEntryFromRow(r, () => "cons-A")!);
    expect(pgRebuilt[0].createdAt).toBe(log[0].createdAt);
    expect(verifyAuditChain(pgRebuilt)).toBe(true);
  });

  it("an unparseable created_at is kept verbatim instead of dropped", () => {
    const log = buildLog();
    const row = typedRow(log[0], "not-a-date");
    const rebuilt = activityLogEntryFromRow(row, () => "cons-A")!;
    expect(rebuilt.createdAt).toBe("not-a-date");
  });

  it("a stale snapshot + unresolvable consumer loads the exact snapshot, names the dropped row", async () => {
    const log = buildLog();
    // A third entry for a consumer with NO profile row: its uuid
    // cannot resolve at hydration, so its hash cannot reproduce.
    const extended = appendAuditEntry(log, {
      consumerId: "cons-B",
      actor: "onboarding",
      action: "report_uploaded",
      sourceRecord: "upload:report-2",
      targetRecord: "session:sess-2",
      detail: "Report uploaded.",
    });
    const adapter = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [
        // Only cons-A has a profile row, so only cons-A resolves.
        { id: uuidFor("onboarding_profiles", "cons-A"), app_id: "cons-A", consumer_id: consumerUuid("cons-A"), created_at: TS },
      ],
      record_snapshots: [
        {
          aggregate: "activity_log",
          app_id: "onboarding",
          consumer_id: null,
          snapshot: { entries: log },
          updated_at: TS,
        },
      ],
      activity_log: extended.map((e) => typedRow(e, postgrestForm(e.createdAt))),
    });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();

    const loaded = getOnboardingActivityLog();
    expect(loaded).toHaveLength(2);
    expect(loaded.map((e) => e.id)).toEqual(log.map((e) => e.id));
    expect(verifyOnboardingActivityLog()).toBe(true);
    const messages = getRepositoryDiagnostics().map((d) => d.message).join("\n");
    expect(messages).toMatch(/Dropped 1 typed onboarding log row\(s\) written after the latest snapshot/);
    expect(messages).toMatch(/did not resolve/);
    expect(messages).not.toContain("Hash chain verification failed after hydration for the onboarding log.");
  });

  it("without a snapshot the broken entry is quarantined, not loaded broken", async () => {
    const log = buildLog();
    const extended = appendAuditEntry(log, {
      consumerId: "cons-B",
      actor: "onboarding",
      action: "report_uploaded",
      sourceRecord: "upload:report-2",
      targetRecord: "session:sess-2",
      detail: "Report uploaded.",
    });
    const adapter = new FakeAdapter({
      onboarding_sessions: [],
      onboarding_profiles: [
        { id: uuidFor("onboarding_profiles", "cons-A"), app_id: "cons-A", consumer_id: consumerUuid("cons-A"), created_at: TS },
      ],
      record_snapshots: [],
      activity_log: extended.map((e) => typedRow(e, postgrestForm(e.createdAt))),
    });
    __setRepositoryAdapterForTests(adapter);
    await ensureHydrated();

    // Fix round 4, 2026-11-22: the old behavior loaded all three
    // rows with a broken chain and reported the same hash-chain
    // error on every process start. The loader now quarantines
    // at the first unverifiable entry (audit-3, the cons-B entry
    // whose consumer cannot resolve), loads the verified prefix,
    // and heals the snapshot — the failure is still diagnosed
    // (named, with the reason), not hidden, but the live log is
    // whole again.
    expect(getOnboardingActivityLog()).toHaveLength(2);
    expect(getOnboardingActivityLog().map((e) => e.id)).toEqual(["audit-1", "audit-2"]);
    expect(verifyOnboardingActivityLog()).toBe(true);
    const messages = getRepositoryDiagnostics().map((d) => d.message).join("\n");
    expect(messages).toContain("Quarantined the onboarding log at audit-3");
    expect(messages).toContain("consumer uuid");
    expect(messages).toContain("does not resolve");
    expect(messages).not.toContain("Hash chain verification failed after hydration for the onboarding log");
  });
});
