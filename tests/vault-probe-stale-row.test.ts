/**
 * Vault probe — stale probe row (live failure 2026-11-21 17:28 CST).
 *
 * After migration 0014 was applied and the Render service restarted,
 * a fresh process reported /api/status persistence liveVerified false
 * with reason "Probe decrypt mismatch." — while postgresRoundTrip was
 * true. The probe's decrypt SUCCEEDED but the value differed from the
 * fresh random probe value. With AES-256-GCM that is only possible
 * when the payload read back was encrypted for an EARLIER probe run:
 * a stale probe row survived the upsert and was read back instead of
 * this run's fresh payload. (A tampered payload or a wrong key fails
 * GCM authentication and reports "did not decrypt", never a
 * mismatch.)
 *
 * The fix (round 1, in lib/foundation/vault.ts runVaultProbe):
 * delete any existing probe row first so the upsert is always a
 * clean insert, then verify the read-back payload is byte-identical
 * to the payload just written before decrypting — and name a stale
 * write specifically instead of the misleading "decrypt mismatch".
 *
 * Round 2 (live 2026-11-21 17:43 CST) superseded the shared row:
 * the probe still failed with the precise stale-write reason while
 * the dashboard proved the table clean (one row, UNIQUE constraint
 * present), so the writer was a second concurrent probe during a
 * deploy cutover. Each run now mints its own reference
 * (`vault_probe_live_<random>`) and deletes it when done, so the
 * probe no longer depends on overwriting anything — a
 * non-overwriting store cannot serve it a stale payload at all.
 * These tests now assert that round-2 behavior; the concurrent
 * writer that reproduces the live failure is covered in
 * tests/vault-probe-concurrency.test.ts.
 *
 * Secrets discipline: no key, ciphertext, or plaintext appears in
 * any assertion below — the probe plaintext is a fresh random value
 * per run and is asserted on only by equality inside the probe
 * itself. The stale payloads here are produced by the probe itself
 * against the fake, never hand-written.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import {
  __clearVaultForTests,
  runVaultProbe,
} from "@/lib/foundation/vault";

const TEST_KEY = "0123456789abcdef".repeat(4);

/** Minimal in-memory stand-in for Supabase (same shape as the
 *  supabase-data-layer fake adapter). Upsert overwrites the row
 *  keyed by the onConflict column, as a correct PostgREST upsert
 *  does. */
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

/**
 * Models the live failure: the upsert silently does NOT overwrite
 * an existing row keyed by the onConflict column (no error thrown),
 * so a probe row written by an earlier run survives and is read
 * back instead of this run's fresh payload.
 */
class NonOverwritingAdapter extends FakeAdapter {
  override async upsert(
    table: string,
    row: Record<string, unknown>,
    onConflict = "id",
  ): Promise<void> {
    const key =
      onConflict === "aggregate,app_id"
        ? `${String(row.aggregate)}:${String(row.app_id)}`
        : String(row[onConflict] ?? row.id);
    const existing = this.tables.get(table);
    if (existing?.has(key)) return; // stale row survives, silently
    await super.upsert(table, row, onConflict);
  }
}

/**
 * Models a store that cannot be healed even by delete-and-recreate:
 * deletes are no-ops and upserts never overwrite. The probe must
 * then name the stale write specifically.
 */
class StubbornAdapter extends NonOverwritingAdapter {
  override async deleteEq(): Promise<void> {
    return; // delete silently does nothing
  }
}

describe("Vault probe — stale probe row (live 2026-11-21)", () => {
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

  it("a non-overwriting store cannot break the probe: each run uses a fresh reference", async () => {
    const fake = new NonOverwritingAdapter();
    // Round-2 behavior: the probe no longer depends on the upsert
    // overwriting anything — each run mints its own reference, so
    // a store that silently keeps the existing row cannot serve a
    // stale payload to a later run. (Round 1 proved the stale-row
    // symptom here with the exact live "Probe decrypt mismatch.";
    // round 2 removes the shared row the symptom needed.)
    expect(await runVaultProbe(fake)).toEqual({ ok: true, reason: null });
    expect(await runVaultProbe(fake)).toEqual({ ok: true, reason: null });
    expect(fake.rows("vault_secrets").length).toBe(0);
  });

  it("a store that cannot be overwritten or deleted leaves only harmless orphan rows", async () => {
    const fake = new StubbornAdapter();
    // Each run still passes: it writes under its own fresh
    // reference, reads that row back, and decrypts it. The only
    // trace of the stubborn store is one orphan row per run (the
    // cleanup delete is a no-op) — each under its own reference,
    // so no later run can ever read one back.
    expect(await runVaultProbe(fake)).toEqual({ ok: true, reason: null });
    expect(await runVaultProbe(fake)).toEqual({ ok: true, reason: null });
    const rows = fake.rows("vault_secrets");
    expect(rows.length).toBe(2);
    expect(new Set(rows.map((r) => r.vault_ref)).size).toBe(2);
  });

  it("the probe still passes twice against a correct store and leaves no rows behind", async () => {
    const fake = new FakeAdapter();
    expect(await runVaultProbe(fake)).toEqual({ ok: true, reason: null });
    expect(await runVaultProbe(fake)).toEqual({ ok: true, reason: null });
    expect(fake.rows("vault_secrets").length).toBe(0);
  });
});
