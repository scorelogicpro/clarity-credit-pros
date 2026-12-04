/**
 * P2-6 — vault durable persistence + live Postgres probe (audit
 * E-04, E-02).
 *
 * E-04: vault ciphertext lived in the in-memory map only; only the
 * opaque reference was mirrored to Postgres, so every secret died
 * on a process restart. Migration 0014 creates `vault_secrets` and
 * storeSecret now mirrors the ciphertext there (never the plaintext,
 * never the key); hydrateVaultSecrets() reloads the durable rows
 * merge-only after a restart.
 *
 * E-02: `persistence.mode: "postgres"` proved configuration presence
 * only. /api/status now runs a one-shot live probe (cached per
 * process): a real Postgres SELECT plus a vault encrypt → persist →
 * read-back → decrypt round-trip against one stable upserted probe
 * row, and the payload labels the mode live-verified only when both
 * round-trips actually succeeded.
 *
 * Secrets discipline: no key, ciphertext, or plaintext appears in
 * any status payload, diagnostic, or test assertion below — the
 * probe plaintext is a fresh random value per run and is asserted
 * on only by equality inside the probe itself.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  flushPendingMirrors,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import {
  __clearVaultForTests,
  decryptForJob,
  hasSecret,
  hydrateVaultSecrets,
  runVaultProbe,
  storeSecret,
  VAULT_PROBE_REF,
} from "@/lib/foundation/vault";
import {
  __resetPersistenceProbeForTests,
  getPersistenceStatus,
  getPersistenceStatusAsync,
} from "@/lib/integrations/status";
import {
  __resetHydrationForTests,
  ensureHydrated,
} from "@/lib/integrations/hydration";
import { FORBIDDEN_MIGRATION_TOKENS, MIGRATIONS } from "@/lib/foundation/migrations";

const MIGRATIONS_DIR = path.resolve(__dirname, "../supabase/migrations");
const FILE_0014 = "0014_vault_ciphertext_durable.sql";
const TEST_KEY = "0123456789abcdef".repeat(4);
const CONSUMER = "synthetic-consumer-1";
const SECRET_VALUE = "synthetic-credential-value";

/** Minimal in-memory stand-in for Supabase (same shape as the
 *  supabase-data-layer fake adapter). */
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

/** Adapter that fails every read as if migration 0014 were not
 *  applied yet (Postgrest 42P01 / "Could not find the table"). */
class MissingTableAdapter extends FakeAdapter {
  override async selectAll(): Promise<Record<string, unknown>[]> {
    throw new Error('Could not find the table "public.vault_secrets" in the schema cache (42P01)');
  }

  override async selectEq(): Promise<Record<string, unknown>[]> {
    throw new Error('Could not find the table "public.vault_secrets" in the schema cache (42P01)');
  }
}

function sqlWithoutComments(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
}

describe("P2-6 E-04 — migration 0014 vault_secrets", () => {
  it("exists, is guarded, and creates the durable ciphertext table", () => {
    const file = path.join(MIGRATIONS_DIR, FILE_0014);
    expect(fs.existsSync(file)).toBe(true);
    const sql = sqlWithoutComments(fs.readFileSync(file, "utf-8"));
    expect(sql).toMatch(/create table if not exists vault_secrets\s*\(/i);
    expect(sql).toMatch(/vault_ref text not null unique/i);
    expect(sql).toMatch(/kind text not null check/i);
    expect(sql).toMatch(/payload text not null/i);
    expect(sql).toMatch(/consumer_id uuid not null/i);
    expect(sql).toMatch(/created_at timestamptz not null default now\(\)/i);
    expect(sql).toMatch(/alter table vault_secrets enable row level security/i);
  });

  it("is additive only (no destructive statement)", () => {
    const sql = sqlWithoutComments(fs.readFileSync(path.join(MIGRATIONS_DIR, FILE_0014), "utf-8")).toUpperCase();
    for (const token of FORBIDDEN_MIGRATION_TOKENS) {
      expect(sql).not.toContain(token);
    }
  });

  it("is registered in the migration log (log now 17 with 0019; 0016 added by Forced Phase 1 (f); 0017 added by Forced Phase 2 (item 5)) and records the 0015 renumbering", () => {
    expect(MIGRATIONS.some((m) => m.version === "0014" && m.additive)).toBe(true);
    expect(MIGRATIONS.length).toBe(17); // + 0019 (Clarity Credit Pros: MyFreeScoreNow report pulls)
    const entry = MIGRATIONS.find((m) => m.version === "0014");
    expect(entry?.description).toMatch(/0015/);
    expect(entry?.description).toMatch(/two-person-release/);
  });
});

describe("P2-6 E-04 — durable vault ciphertext", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.VAULT_ENCRYPTION_KEY;
    process.env.VAULT_ENCRYPTION_KEY = TEST_KEY;
    __clearVaultForTests();
    __resetRepositoryForTests();
    __resetPersistenceProbeForTests();
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.VAULT_ENCRYPTION_KEY;
    else process.env.VAULT_ENCRYPTION_KEY = savedKey;
    __clearVaultForTests();
    __resetRepositoryForTests();
    __resetPersistenceProbeForTests();
  });

  it("storeSecret mirrors the ciphertext to vault_secrets — never the plaintext", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const ref = storeSecret("portal_credential", CONSUMER, SECRET_VALUE);
    await flushPendingMirrors();
    const rows = fake.rows("vault_secrets");
    expect(rows.length).toBe(1);
    expect(rows[0].vault_ref).toBe(ref.ref);
    expect(rows[0].kind).toBe("portal_credential");
    expect(typeof rows[0].payload).toBe("string");
    expect(String(rows[0].payload)).toMatch(/^v1\./);
    expect(JSON.stringify(rows)).not.toContain(SECRET_VALUE);
    // The reference-only mirror is unchanged.
    const refRows = fake.rows("freeze_credentials_vault");
    expect(refRows.length).toBe(1);
    expect(JSON.stringify(refRows)).not.toContain(SECRET_VALUE);
    expect(JSON.stringify(refRows)).not.toContain("v1.");
  });

  it("a secret survives a simulated restart: clear memory, hydrate, decrypt", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const ref = storeSecret("ssn", CONSUMER, SECRET_VALUE);
    await flushPendingMirrors();
    // Simulate a process restart: the in-memory map is empty.
    __clearVaultForTests();
    expect(() => decryptForJob(ref.ref, "submission")).toThrow(/No vault secret/);
    const hydrated = await hydrateVaultSecrets();
    expect(hydrated.loaded).toBe(1);
    expect(hydrated.skipped).toBe(0);
    expect(decryptForJob(ref.ref, "submission")).toBe(SECRET_VALUE);
  });

  it("hydration is merge-only: a second hydrate loads nothing new", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const ref = storeSecret("portal_credential", CONSUMER, SECRET_VALUE);
    await flushPendingMirrors();
    __clearVaultForTests();
    expect((await hydrateVaultSecrets()).loaded).toBe(1);
    expect((await hydrateVaultSecrets()).loaded).toBe(0);
    expect(decryptForJob(ref.ref, "document_render")).toBe(SECRET_VALUE);
  });

  it("hydration skips malformed rows and the probe row, never throws", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    await fake.upsert("vault_secrets", {
      id: "bad-row",
      app_id: "bad-row",
      consumer_id: "00000000-0000-0000-0000-000000000000",
      vault_ref: "vault_ssn_not-a-real-ref",
      kind: "not_a_kind",
      payload: "not-ciphertext",
      created_at: new Date().toISOString(),
    });
    const result = await hydrateVaultSecrets();
    expect(result.loaded).toBe(0);
    expect(result.skipped).toBe(1);
  });

  it("hydrate is a no-op when Supabase is unconfigured", async () => {
    __resetRepositoryForTests();
    expect(await hydrateVaultSecrets()).toEqual({ loaded: 0, skipped: 0 });
  });
});

describe("P2-6 E-02 — live vault probe", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.VAULT_ENCRYPTION_KEY;
    process.env.VAULT_ENCRYPTION_KEY = TEST_KEY;
    __clearVaultForTests();
    __resetRepositoryForTests();
    __resetPersistenceProbeForTests();
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.VAULT_ENCRYPTION_KEY;
    else process.env.VAULT_ENCRYPTION_KEY = savedKey;
    __clearVaultForTests();
    __resetRepositoryForTests();
    __resetPersistenceProbeForTests();
  });

  it("runVaultProbe encrypts, persists, reads back, and decrypts — one unique row per run, deleted when done", async () => {
    const fake = new FakeAdapter();
    const first = await runVaultProbe(fake);
    expect(first).toEqual({ ok: true, reason: null });
    const second = await runVaultProbe(fake);
    expect(second).toEqual({ ok: true, reason: null });
    // Round 2 (live 2026-11-21): each run mints its own reference
    // and deletes it when done, so no probe rows remain — two
    // instances probing concurrently during a deploy cutover can
    // never overwrite each other's row.
    expect(fake.rows("vault_secrets").length).toBe(0);
  });

  it("runVaultProbe refuses honestly when the vault is not configured and writes nothing", async () => {
    delete process.env.VAULT_ENCRYPTION_KEY;
    const fake = new FakeAdapter();
    const result = await runVaultProbe(fake);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/not configured/);
    expect(fake.rows("vault_secrets").length).toBe(0);
  });

  it("a leftover per-run probe row is not hydrated as a stored secret", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    // A probe row left behind (e.g. its cleanup delete failed),
    // under a per-run reference with a well-formed payload.
    await fake.upsert(
      "vault_secrets",
      {
        id: "00000000-0000-0000-0000-000000000001",
        app_id: `${VAULT_PROBE_REF}_0123456789abcdef`,
        consumer_id: "00000000-0000-0000-0000-000000000002",
        vault_ref: `${VAULT_PROBE_REF}_0123456789abcdef`,
        kind: "provider_token",
        payload: "v1.AAAAAAAAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        created_at: new Date().toISOString(),
      },
      "vault_ref",
    );
    const hydrated = await hydrateVaultSecrets();
    expect(hydrated.loaded).toBe(0);
    expect(hydrated.skipped).toBe(1);
    expect(hasSecret(`${VAULT_PROBE_REF}_0123456789abcdef`)).toBe(false);
  });
});

describe("P2-6 E-02 — /api/status live-verified labelling", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.VAULT_ENCRYPTION_KEY;
    process.env.VAULT_ENCRYPTION_KEY = TEST_KEY;
    __clearVaultForTests();
    __resetRepositoryForTests();
    __resetPersistenceProbeForTests();
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.VAULT_ENCRYPTION_KEY;
    else process.env.VAULT_ENCRYPTION_KEY = savedKey;
    __clearVaultForTests();
    __resetRepositoryForTests();
    __resetPersistenceProbeForTests();
  });

  it("sync status is config-derived before any probe runs — never claims a live round-trip", () => {
    __setRepositoryAdapterForTests(new FakeAdapter());
    const status = getPersistenceStatus();
    expect(status.mode).toBe("postgres");
    expect(status.verification).toBe("config-derived");
    expect(status.liveVerified).toBe(false);
    expect(status.probe).toEqual({
      ran: false,
      postgresRoundTrip: false,
      vaultRoundTrip: false,
      reason: null,
    });
  });

  it("async status runs the probe once and reports live-verified", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const status = await getPersistenceStatusAsync();
    expect(status.mode).toBe("postgres");
    expect(status.verification).toBe("live-verified");
    expect(status.liveVerified).toBe(true);
    expect(status.probe.ran).toBe(true);
    expect(status.probe.postgresRoundTrip).toBe(true);
    expect(status.probe.vaultRoundTrip).toBe(true);
    expect(status.probe.reason).toBeNull();
    // Cached: the sync getter now reflects the probe, and a second
    // async call does not run the probe again — no probe rows are
    // left behind either way (each run deletes its own row).
    expect(getPersistenceStatus().verification).toBe("live-verified");
    await getPersistenceStatusAsync();
    expect(fake.rows("vault_secrets").length).toBe(0);
  });

  it("the /api/status route response carries the live-verified payload", async () => {
    __setRepositoryAdapterForTests(new FakeAdapter());
    const route = await import("@/app/api/status/route");
    // Full diagnostics are staff-only (2026-11-25): authorize with the owner token.
    const prevToken = process.env.STAFF_RELEASE_TOKEN;
    process.env.STAFF_RELEASE_TOKEN = "test-staff-token";
    const res = await route.GET(new Request("http://localhost/api/status", { headers: { "x-staff-token": "test-staff-token" } }));
    if (prevToken === undefined) delete process.env.STAFF_RELEASE_TOKEN;
    else process.env.STAFF_RELEASE_TOKEN = prevToken;
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      persistence: {
        mode: string;
        verification: string;
        liveVerified: boolean;
        probe: { postgresRoundTrip: boolean; vaultRoundTrip: boolean };
      };
    };
    expect(body.persistence.mode).toBe("postgres");
    expect(body.persistence.verification).toBe("live-verified");
    expect(body.persistence.liveVerified).toBe(true);
    // Secrets discipline: no ciphertext shape anywhere in the payload.
    expect(JSON.stringify(body)).not.toContain("v1.");
    expect(JSON.stringify(body)).not.toContain(SECRET_VALUE);
  });

  it("unconfigured Supabase stays config-derived, probe never runs", async () => {
    __resetRepositoryForTests();
    const status = await getPersistenceStatusAsync();
    expect(status.mode).toBe("memory");
    expect(status.verification).toBe("config-derived");
    expect(status.liveVerified).toBe(false);
    expect(status.probe.ran).toBe(false);
    expect(status.probe.reason).toMatch(/not configured/);
  });

  it("a missing vault_secrets table (0014 unapplied) reports probe-failed and names the migration", async () => {
    __setRepositoryAdapterForTests(new MissingTableAdapter());
    const status = await getPersistenceStatusAsync();
    expect(status.mode).toBe("postgres");
    expect(status.verification).toBe("probe-failed");
    expect(status.liveVerified).toBe(false);
    expect(status.probe.ran).toBe(true);
    expect(status.probe.postgresRoundTrip).toBe(false);
    expect(status.probe.reason).toMatch(/migration 0014/);
    expect(status.lastError).toMatch(/migration 0014/);
  });

  it("Postgres live but vault unconfigured reports postgres-live, not live-verified", async () => {
    delete process.env.VAULT_ENCRYPTION_KEY;
    __setRepositoryAdapterForTests(new FakeAdapter());
    const status = await getPersistenceStatusAsync();
    expect(status.mode).toBe("postgres");
    expect(status.verification).toBe("postgres-live");
    expect(status.liveVerified).toBe(false);
    expect(status.probe.postgresRoundTrip).toBe(true);
    expect(status.probe.vaultRoundTrip).toBe(false);
    expect(status.probe.reason).toMatch(/Vault is not configured/);
  });
});

describe("P2-6 E-04 — hydration wiring (coordinator follow-up)", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.VAULT_ENCRYPTION_KEY;
    process.env.VAULT_ENCRYPTION_KEY = TEST_KEY;
    __clearVaultForTests();
    __resetRepositoryForTests();
    __resetHydrationForTests();
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.VAULT_ENCRYPTION_KEY;
    else process.env.VAULT_ENCRYPTION_KEY = savedKey;
    __clearVaultForTests();
    __resetRepositoryForTests();
    __resetHydrationForTests();
  });

  it("ensureHydrated warms the vault: a stored secret decrypts after a simulated restart without touching /api/status", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const ref = storeSecret("ssn", CONSUMER, SECRET_VALUE);
    await flushPendingMirrors();
    // Simulate a process restart: the in-memory map is empty.
    __clearVaultForTests();
    expect(() => decryptForJob(ref.ref, "submission")).toThrow(/No vault secret/);
    await ensureHydrated();
    expect(decryptForJob(ref.ref, "submission")).toBe(SECRET_VALUE);
  });
});
