/**
 * Vault probe — concurrent-probe race (live failure 2026-11-21 17:43 CST).
 *
 * Round 1 fixed the "stale probe row survives the upsert" symptom by
 * deleting the probe row first, and the live probe then named the
 * failure precisely: "Probe row was not overwritten by the upsert
 * (stale payload read back)." But the live dashboard inspection
 * (2026-11-21 17:46 CST) ruled the table clean: exactly ONE row
 * with vault_ref 'vault_probe_live', the UNIQUE constraint on
 * vault_ref present, that single row created at the deploy moment
 * with the expected 89-char probe payload. So the read-back could
 * not have hit a stale row in the table.
 *
 * The remaining mechanism is a second concurrent probe run. The
 * probe is single-flight inside one process (probePromise in
 * lib/integrations/status.ts) and the adapter is a direct
 * pass-through to PostgREST (no cache, no split store), so a second
 * writer can only come from a second process — the deploy cutover,
 * where the old and the new instance briefly coexist and both serve
 * /api/status. Two probes sharing the ONE stable row interleave
 * fatally: A deletes, B deletes, A upserts P_A, B upserts P_B, A
 * reads back P_B (mismatch), A retries and B retries, and whichever
 * probe's retry-select lands after the other's retry-upsert fails —
 * while the table ends up holding exactly one fresh row, exactly as
 * observed live.
 *
 * The fix (in lib/foundation/vault.ts runVaultProbe): each probe
 * run mints its OWN unique reference (`vault_probe_live_<random>`),
 * so no other probe run — in this process or any other — can ever
 * touch this run's row. The run deletes its row when done
 * (best effort), so the table stays clean. A store that genuinely
 * cannot persist a write is still diagnosed specifically.
 *
 * Secrets discipline: no key, ciphertext, or plaintext appears in
 * any assertion below — probe plaintexts are fresh random values
 * per run and are asserted on only by equality inside the probe
 * itself.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import {
  __clearVaultForTests,
  hasSecret,
  hydrateVaultSecrets,
  runVaultProbe,
  VAULT_PROBE_REF,
} from "@/lib/foundation/vault";

const TEST_KEY = "0123456789abcdef".repeat(4);

/** Minimal in-memory stand-in for Supabase (same shape as the
 *  supabase-data-layer fake adapter). Upsert overwrites the row
 *  keyed by the onConflict column, as a correct PostgREST upsert
 *  does. Every await yields to the microtask queue, so two probes
 *  started together interleave exactly the way two processes'
 *  probes interleave over the network. */
class FakeAdapter implements RepositoryAdapter {
  tables = new Map<string, Map<string, Record<string, unknown>>>();

  private table(name: string): Map<string, Record<string, unknown>> {
    const existing = this.tables.get(name);
    if (existing) return existing;
    const created = new Map<string, Record<string, unknown>>();
    this.tables.set(name, created);
    return created;
  }

  async upsert(table: string, row: Record<string, unknown>, onConflict = "id"): Promise<void> {
    const key =
      onConflict === "aggregate,app_id"
        ? `${String(row.aggregate)}:${String(row.app_id)}`
        : String(row[onConflict] ?? row.id);
    this.table(table).set(key, { ...row });
  }

  async deleteEq(table: string, column: string, value: string): Promise<void> {
    for (const [key, row] of this.table(table)) {
      if (String(row[column]) === value) this.table(table).delete(key);
    }
  }

  async selectAll(table: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    const rows = [...this.table(table).values()].map((r) => ({ ...r }));
    rows.sort((a, b) => String(a[orderBy] ?? "").localeCompare(String(b[orderBy] ?? "")));
    return rows;
  }

  async selectEq(
    table: string,
    column: string,
    value: string,
    orderBy = "created_at",
  ): Promise<Record<string, unknown>[]> {
    const rows = [...this.table(table).values()]
      .filter((r) => String(r[column]) === value)
      .map((r) => ({ ...r }));
    rows.sort((a, b) => String(a[orderBy] ?? "").localeCompare(String(b[orderBy] ?? "")));
    return rows;
  }

  rows(table: string): Record<string, unknown>[] {
    return [...this.table(table).values()];
  }
}

/** Deletes silently do nothing — models a store whose cleanup
 *  cannot run, so a probe row left behind stays behind. */
class NoDeleteAdapter extends FakeAdapter {
  override async deleteEq(): Promise<void> {
    return;
  }
}

/** Upserts silently do nothing — models a store that cannot
 *  persist a write at all. */
class NeverPersistsAdapter extends FakeAdapter {
  override async upsert(): Promise<void> {
    return;
  }
}

/**
 * Models the second process during a deploy cutover: every time a
 * probe writes its row, the competing process immediately
 * overwrites the SHARED stable reference with its own payload.
 * The competing write goes straight to the table (not through
 * upsert) so it cannot re-trigger itself. Under the old design —
 * one stable row per probe — the victim probe's read-back is the
 * competitor's payload on both attempts, so it fails with exactly
 * the live reason. Under per-run references the competitor's write
 * lands on a different row and cannot touch the victim's read-back.
 */
class CompetingWriterAdapter extends FakeAdapter {
  private static readonly COMPETITOR_PAYLOAD = "v1.Y29tcGV0aXRvci5wYXlsb2Fk";

  override async upsert(
    table: string,
    row: Record<string, unknown>,
    onConflict = "id",
  ): Promise<void> {
    await super.upsert(table, row, onConflict);
    if (table === "vault_secrets" && String(row.vault_ref).startsWith(VAULT_PROBE_REF)) {
      this.tables.get(table)?.set(VAULT_PROBE_REF, {
        id: "00000000-0000-0000-0000-000000000099",
        app_id: VAULT_PROBE_REF,
        consumer_id: "00000000-0000-0000-0000-000000000098",
        vault_ref: VAULT_PROBE_REF,
        kind: "provider_token",
        payload: CompetingWriterAdapter.COMPETITOR_PAYLOAD,
        created_at: new Date().toISOString(),
      });
    }
  }
}

describe("Vault probe — concurrent probes (live 2026-11-21)", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.VAULT_ENCRYPTION_KEY;
    process.env.VAULT_ENCRYPTION_KEY = TEST_KEY;
    __clearVaultForTests();
    __resetRepositoryForTests();
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.VAULT_ENCRYPTION_KEY;
    else process.env.VAULT_ENCRYPTION_KEY = savedKey;
    __clearVaultForTests();
    __resetRepositoryForTests();
  });

  it("a concurrent writer on the shared stable row cannot break the probe", async () => {
    const fake = new CompetingWriterAdapter();
    // Unfixed code (one shared stable row): the competitor
    // overwrites the victim's row after each upsert, so both
    // read-backs see the competitor's payload and the probe fails
    // with "Probe row was not overwritten by the upsert (stale
    // payload read back)." — the exact live failure. Fixed code:
    // the run owns its row, so the competitor's write lands on a
    // different row and the probe passes.
    expect(await runVaultProbe(fake)).toEqual({ ok: true, reason: null });
  });

  it("two concurrent probes against one shared store both pass", async () => {
    const fake = new FakeAdapter();
    const [a, b] = await Promise.all([runVaultProbe(fake), runVaultProbe(fake)]);
    expect(a).toEqual({ ok: true, reason: null });
    expect(b).toEqual({ ok: true, reason: null });
  });

  it("a stale row under the old stable reference cannot affect the probe", async () => {
    const fake = new FakeAdapter();
    // A row left by an earlier (pre-fix) probe run, under the old
    // stable reference, with an arbitrary older payload.
    await fake.upsert(
      "vault_secrets",
      {
        id: "00000000-0000-0000-0000-000000000001",
        app_id: VAULT_PROBE_REF,
        consumer_id: "00000000-0000-0000-0000-000000000002",
        vault_ref: VAULT_PROBE_REF,
        kind: "provider_token",
        payload: "v1.c3RhbGU.aGVsbG8.d29ybGQ",
        created_at: new Date().toISOString(),
      },
      "vault_ref",
    );
    expect(await runVaultProbe(fake)).toEqual({ ok: true, reason: null });
    // The stale row is untouched — the probe never reads or deletes
    // the old stable reference anymore.
    const survivors = fake.rows("vault_secrets").filter((r) => r.vault_ref === VAULT_PROBE_REF);
    expect(survivors.length).toBe(1);
    expect(survivors[0].payload).toBe("v1.c3RhbGU.aGVsbG8.d29ybGQ");
  });

  it("the probe deletes its own row when done, so no probe rows accumulate", async () => {
    const fake = new FakeAdapter();
    expect(await runVaultProbe(fake)).toEqual({ ok: true, reason: null });
    expect(await runVaultProbe(fake)).toEqual({ ok: true, reason: null });
    const probeRows = fake
      .rows("vault_secrets")
      .filter((r) => String(r.vault_ref).startsWith(VAULT_PROBE_REF));
    expect(probeRows.length).toBe(0);
  });

  it("a store that never persists the write is still diagnosed specifically", async () => {
    const fake = new NeverPersistsAdapter();
    const result = await runVaultProbe(fake);
    expect(result.ok).toBe(false);
    expect(result.reason ?? "").toMatch(/not readable|not overwritten|stale/i);
    expect(result.reason ?? "").not.toMatch(/decrypt mismatch/);
  });

  it("hydration skips a leftover per-run probe row instead of loading it as a secret", async () => {
    const fake = new NoDeleteAdapter();
    expect(await runVaultProbe(fake)).toEqual({ ok: true, reason: null });
    // The probe row is still there (delete was a no-op), under a
    // per-run reference.
    const leftovers = fake
      .rows("vault_secrets")
      .filter((r) => String(r.vault_ref).startsWith(VAULT_PROBE_REF));
    expect(leftovers.length).toBe(1);
    const probeRef = String(leftovers[0].vault_ref);
    expect(probeRef.startsWith(`${VAULT_PROBE_REF}_`)).toBe(true);
    __setRepositoryAdapterForTests(fake);
    const hydrated = await hydrateVaultSecrets();
    expect(hydrated.loaded).toBe(0);
    expect(hydrated.skipped).toBe(1);
    expect(hasSecret(probeRef)).toBe(false);
  });
});
