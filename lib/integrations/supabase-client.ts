/**
 * Supabase data-layer client — server-side only.
 *
 * The single place that knows about @supabase/supabase-js. Every
 * other module talks to Postgres through the small `RepositoryAdapter`
 * interface below (upsert / select), never through the raw client.
 * That keeps the repository layer testable with a fake adapter and
 * keeps the service-role key out of every other module.
 *
 * Rules (Master Prompt I.5, I.10):
 * - The service-role key is read from the server environment only
 *   (`SUPABASE_SERVICE_ROLE_KEY`) and is never returned, logged, or
 *   sent to the browser. When the env vars are absent the adapter is
 *   null and every store keeps its in-memory behaviour.
 * - The client is created lazily, only on the server
 *   (`typeof window === "undefined"` guard), and only when both
 *   `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are
 *   present. Server-side access uses the service role (RLS is
 *   bypassed by design for the server); the anon key is never used
 *   here.
 * - Mirrors are fire-and-forget: store functions stay synchronous.
 *   Every mirror goes through ONE serialized queue (in enqueue
 *   order, so a parent row is always written before its children —
 *   e.g. a session before its responses, a request before its
 *   submission), with a per-operation timeout so a hung request
 *   cannot stall later mirrors. A failed mirror never throws into
 *   the store: it is recorded in the diagnostics list and the
 *   in-memory record stays authoritative.
 * - A table that does not exist (Postgrest 42P01 / "Could not find
 *   the table") is disabled for the rest of the process after one
 *   diagnostic — this is how the layer degrades gracefully when
 *   migration 0008 (`record_snapshots`) has not been applied yet.
 * - Fixture builders (synthetic demo/test data) suspend the mirror
 *   while they seed, so synthetic data never reaches Postgres.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** The only Postgres operations the repository layer uses. */
export interface RepositoryAdapter {
  upsert(table: string, row: Record<string, unknown>, onConflict?: string): Promise<void>;
  deleteEq(table: string, column: string, value: string): Promise<void>;
  selectAll(table: string, orderBy?: string): Promise<Record<string, unknown>[]>;
  selectEq(table: string, column: string, value: string, orderBy?: string): Promise<Record<string, unknown>[]>;
}

export interface RepositoryDiagnostic {
  at: string;
  table: string;
  operation: string;
  message: string;
}

const MIRROR_TIMEOUT_MS = 15_000;
const MAX_DIAGNOSTICS = 50;

let testAdapter: RepositoryAdapter | null = null;
let realAdapter: RepositoryAdapter | null = null;
let clientInitFailed = false;
let mirrorQueue: Promise<void> = Promise.resolve();
let mirrorSuspended = false;
const disabledTables = new Set<string>();
/** Tables whose `app_id` column does not exist yet (migration 0008
 *  not applied). Rows for these tables are mirrored without app_id;
 *  the column is added to the set on first failure and remembered
 *  for the rest of the process. */
const tablesWithoutAppId = new Set<string>();
let diagnostics: RepositoryDiagnostic[] = [];

export function recordRepositoryDiagnostic(table: string, operation: string, message: string): void {
  diagnostics.push({ at: new Date().toISOString(), table, operation, message });
  if (diagnostics.length > MAX_DIAGNOSTICS) diagnostics = diagnostics.slice(-MAX_DIAGNOSTICS);
}

export function getRepositoryDiagnostics(): RepositoryDiagnostic[] {
  return [...diagnostics];
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export const SELECT_PAGE_SIZE = 1000;

/** Immutable primary-key columns to page on. Paging on a column that
 *  changes (updated_at) lets rows move between pages while the reader
 *  walks them, so a row can be skipped — live, a session snapshot was
 *  skipped and the session came back without its reports. */
const PAGE_KEYS: Record<string, string[]> = {
  record_snapshots: ["aggregate", "app_id"],
};

/** Page sizes for tables whose rows are large JSON documents. */
const PAGE_SIZES: Record<string, number> = {
  record_snapshots: 50,
};

async function selectPaged(
  client: SupabaseClient,
  table: string,
  orderBy: string,
  eq: { column: string; value: unknown } | null,
): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  let keys = PAGE_KEYS[table] ?? ["id"];
  // Large-row tables (whole-aggregate snapshots) page small: a
  // 1,000-row page of snapshots exceeded the database statement
  // timeout (57014) live, the load failed, and every session fell
  // back to its typed rows without its reports. On a timeout the page
  // size halves and the same page is retried.
  let size = PAGE_SIZES[table] ?? SELECT_PAGE_SIZE;
  let from = 0;
  for (;;) {
    let query = client.from(table).select("*");
    if (eq) query = query.eq(eq.column, eq.value as never);
    for (const k of keys) query = query.order(k, { ascending: true });
    const { data, error } = await query.range(from, from + size - 1);
    if (error) {
      const text = `${error.message} ${error.code ?? ""}`;
      // No id column: page on the requested order column instead.
      if (from === 0 && keys[0] === "id" && /column .*id.* does not exist|42703/i.test(text)) {
        keys = [orderBy];
        continue;
      }
      if (/statement timeout|57014|timed? ?out/i.test(text) && size > 5) {
        size = Math.max(5, Math.floor(size / 2));
        continue;
      }
      throw new Error(`Supabase select ${table}: ${error.message} (${error.code ?? "no-code"})`);
    }
    const rows = (data ?? []) as Record<string, unknown>[];
    out.push(...rows);
    if (rows.length < size) break;
    from += size;
  }
  // Hydration applies rows in the requested order (later rows win):
  // sort in memory, stable, by the order column.
  if (!(keys.length === 1 && keys[0] === orderBy)) {
    out.sort((a, b) => {
      const x = a[orderBy];
      const y = b[orderBy];
      if (x === y || x === undefined || y === undefined || x === null || y === null) return 0;
      return String(x) < String(y) ? -1 : 1;
    });
  }
  return out;
}

function wrapRealClient(client: SupabaseClient): RepositoryAdapter {
  return {
    async upsert(table, row, onConflict = "id") {
      const { error } = await client.from(table).upsert(row, { onConflict });
      if (error) {
        throw new Error(`Supabase upsert ${table}: ${error.message} (${error.code ?? "no-code"})`);
      }
    },
    async deleteEq(table, column, value) {
      const { error } = await client.from(table).delete().eq(column, value);
      if (error) {
        throw new Error(`Supabase delete ${table}: ${error.message} (${error.code ?? "no-code"})`);
      }
    },
    // Every read pages through the whole table (2026-11-22). The API
    // returns at most 1,000 rows per request; an unpaged select
    // silently dropped every row past the first 1,000 — oldest first,
    // so after a restart the NEWEST sessions, letters and signatures
    // were missing from memory ("No document doc-…", "Session not
    // found"). Pages are ordered by the column, then id, so a tie on
    // the timestamp can never skip or repeat a row between pages.
    async selectAll(table, orderBy = "created_at") {
      return selectPaged(client, table, orderBy, null);
    },
    async selectEq(table, column, value, orderBy = "created_at") {
      return selectPaged(client, table, orderBy, { column, value });
    },
  };
}

/** The configured adapter, or null when Supabase is not configured
 *  (no credentials locally, or running in the browser). Never throws
 *  and never exposes a key. */
export function getRepositoryAdapter(): RepositoryAdapter | null {
  if (typeof window !== "undefined") return null;
  if (testAdapter) return testAdapter;
  if (realAdapter) return realAdapter;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  try {
    realAdapter = wrapRealClient(
      createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }),
    );
  } catch (err) {
    if (!clientInitFailed) {
      clientInitFailed = true;
      recordRepositoryDiagnostic("supabase", "init", err instanceof Error ? err.message : String(err));
    }
    return null;
  }
  return realAdapter;
}

/** True when a repository adapter is available (env configured or a
 *  test adapter injected). */
export function isRepositoryConfigured(): boolean {
  return getRepositoryAdapter() !== null;
}

/** "postgres" when the repository can write to Supabase, otherwise
 *  "memory" (the in-memory fallback). */
export function getPersistenceMode(): "postgres" | "memory" {
  return isRepositoryConfigured() ? "postgres" : "memory";
}

function isMissingTableError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return (
    message.includes("42P01") ||
    /relation .* does not exist/i.test(message) ||
    /could not find the table/i.test(message)
  );
}

function isMissingAppIdColumnError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /column "app_id" (of relation .* )?does not exist/i.test(message) || message.includes("42703");
}

function handleMirrorError(table: string, operation: string, err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  if (isMissingTableError(err)) {
    // Degrade gracefully: stop trying this table for the rest of the
    // process (e.g. record_snapshots before migration 0008 is applied).
    if (!disabledTables.has(table)) {
      disabledTables.add(table);
      recordRepositoryDiagnostic(table, operation, `Table unavailable, mirror disabled for this process: ${message}`);
    }
    return;
  }
  recordRepositoryDiagnostic(table, operation, message);
}

/** Run an async mirror step on the serialized queue. The queue never
 *  rejects: failures are recorded as diagnostics and the chain
 *  continues, so one failed mirror cannot block later ones. */
function enqueue(table: string, operation: string, op: () => Promise<void>): void {
  const run = async () => {
    try {
      await op();
    } catch (err) {
      handleMirrorError(table, operation, err);
    }
  };
  mirrorQueue = mirrorQueue.then(run, run);
}

/**
 * Mirror one row to Postgres (upsert by the given conflict target).
 * Fire-and-forget: safe to call from synchronous store functions.
 * No-op when Supabase is unconfigured, the mirror is suspended
 * (fixture seeding), or the table is disabled for this process.
 *
 * Every row carries `app_id` (the in-app record id) so typed rows
 * can be joined back to app records on hydration. Migration 0008
 * adds that column; when it has not been applied yet, the first
 * upsert fails with "column app_id does not exist", the column is
 * stripped for that table, and the row is retried once without it —
 * so the typed mirror keeps working and only the app-id link is
 * lost until 0008 is applied.
 */
export function mirrorUpsert(table: string, row: Record<string, unknown>, onConflict = "id"): void {
  if (mirrorSuspended || disabledTables.has(table)) return;
  const adapter = getRepositoryAdapter();
  if (!adapter) return;
  const payload = tablesWithoutAppId.has(table) ? stripAppId(row) : row;
  enqueue(table, "upsert", async () => {
    try {
      await withTimeout(adapter.upsert(table, payload, onConflict), MIRROR_TIMEOUT_MS, `mirror upsert ${table}`);
    } catch (err) {
      if (!tablesWithoutAppId.has(table) && isMissingAppIdColumnError(err)) {
        tablesWithoutAppId.add(table);
        recordRepositoryDiagnostic(
          table,
          "upsert",
          "app_id column missing (migration 0008 not applied) — mirroring without app_id; hydration cannot rejoin these rows until 0008 is applied.",
        );
        await withTimeout(
          adapter.upsert(table, stripAppId(row), onConflict),
          MIRROR_TIMEOUT_MS,
          `mirror upsert ${table}`,
        );
        return;
      }
      throw err;
    }
  });
}

function stripAppId(row: Record<string, unknown>): Record<string, unknown> {
  const { app_id: _appId, ...rest } = row;
  return rest;
}

/**
 * Mirror a delete to Postgres (one row, by column value).
 * Fire-and-forget, same no-op rules as mirrorUpsert. Used for rows
 * that disappear when a value turns off — e.g. an onboarding flag
 * row when that flag is no longer set.
 */
export function mirrorDelete(table: string, column: string, value: string): void {
  if (mirrorSuspended || disabledTables.has(table)) return;
  const adapter = getRepositoryAdapter();
  if (!adapter) return;
  enqueue(table, "delete", () =>
    withTimeout(adapter.deleteEq(table, column, value), MIRROR_TIMEOUT_MS, `mirror delete ${table}`),
  );
}

/**
 * Mirror one whole aggregate as a JSON snapshot into
 * `record_snapshots` (migration 0008). The snapshot is the complete
 * fidelity copy: fields with no typed column home live here, and
 * hydration rebuilds the aggregate from the snapshot when one
 * exists. If migration 0008 has not been applied yet, the upsert
 * fails once, the table is disabled for the process, and the typed
 * rows are still written — the snapshot fields are lost until 0008
 * is applied, and the diagnostic says so.
 */
export function mirrorSnapshot(
  aggregate: string,
  appId: string,
  consumerId: string | null,
  snapshot: unknown,
): void {
  mirrorUpsert(
    "record_snapshots",
    {
      aggregate,
      app_id: appId,
      consumer_id: consumerId,
      snapshot,
      updated_at: new Date().toISOString(),
    },
    "aggregate,app_id",
  );
}

/** Await the mirror queue (tests). Resolves when every mirror
 *  enqueued so far has finished (or failed and been diagnosed). */
export async function flushPendingMirrors(): Promise<void> {
  await mirrorQueue;
}

/** Suspend mirroring (fixture builders: synthetic data must never
 *  reach Postgres). */
export function suspendMirror(): void {
  mirrorSuspended = true;
}

/** Resume mirroring after fixture seeding. */
export function resumeMirror(): void {
  mirrorSuspended = false;
}

export function isMirrorSuspended(): boolean {
  return mirrorSuspended;
}

/** Test support: inject a fake adapter (backed by in-memory maps).
 *  Resets the queue, diagnostics, and disabled-table set so tests
 *  are isolated. */
export function __setRepositoryAdapterForTests(adapter: RepositoryAdapter | null): void {
  testAdapter = adapter;
  mirrorQueue = Promise.resolve();
  diagnostics = [];
  disabledTables.clear();
  tablesWithoutAppId.clear();
}

/** Test support: clear the injected adapter and all mirror state. */
export function __resetRepositoryForTests(): void {
  __setRepositoryAdapterForTests(null);
  mirrorSuspended = false;
}

/** Test hook: the paged reader against a fake client. */
export const __selectPagedForTests = (
  client: unknown,
  table: string,
  orderBy: string,
  eq: { column: string; value: unknown } | null,
) => selectPaged(client as SupabaseClient, table, orderBy, eq);
