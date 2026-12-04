/**
 * Migration 0013 — created_at on the three hydrated tables
 * 0001/0004/0007 missed (2026-11-20).
 *
 * Regression: every table the hydration loader orders by created_at
 * must have the column in the migrations. The loader
 * (lib/integrations/hydration.ts) calls `loadTable(adapter, table,
 * "created_at", …)` for 44 tables, which issues `select * … order by
 * created_at` — a table without the column fails every hydration
 * with Postgres 42703 "column does not exist" and /api/status
 * reports a mirror error. Live /api/status showed mirrorErrors 3
 * with the last error `Supabase select staff_assignments: column
 * staff_assignments.created_at does not exist (42703)`. The audit
 * found exactly three missing tables: staff_assignments (0007, has
 * assigned_at only), document_signatures (0004, has opened_at /
 * signed_at only), and document_response_audits (0004, has no
 * timestamp column at all). 0013 adds the column to exactly those
 * three, using the exact definition 0011 used for
 * staff_release_settings.
 *
 * Deliberately excluded: record_snapshots — the loader orders it by
 * updated_at (which 0008 gave it), and no code reads its created_at.
 */

import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { FORBIDDEN_MIGRATION_TOKENS, MIGRATIONS } from "@/lib/foundation/migrations";

const MIGRATIONS_DIR = path.resolve(__dirname, "../supabase/migrations");
const FILE_0013 = "0013_mirror_created_at_columns.sql";

/** The three hydrated tables the migration chain missed — the full missing set. */
const MISSING_TABLES = ["staff_assignments", "document_signatures", "document_response_audits"];

/** The column definition 0011 used; 0013 must match it exactly. */
const CREATED_AT_DEF = "created_at timestamptz not null default now()";

function sqlWithoutComments(sql: string): string {
  return sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
}

function allMigrationSql(): string {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf-8"))
    .join("\n");
}

/** Tables that have created_at in the migrations: an ADD COLUMN, or
 *  a CREATE TABLE whose column list already contains created_at. */
function tablesWithCreatedAt(sql: string): Set<string> {
  const out = new Set<string>();
  for (const m of sql.matchAll(/alter table (\w+)\s+add column if not exists created_at/gi)) out.add(m[1]);
  for (const m of sql.matchAll(/create table if not exists (\w+)\s*\(([\s\S]*?)\);/gi)) {
    if (/created_at/.test(m[2])) out.add(m[1]);
  }
  return out;
}

/** Tables the hydration loader orders by created_at, derived from
 *  lib/integrations/hydration.ts (the source of truth, not a
 *  hand-kept list). Two call shapes exist since the F-4
 *  parallelisation (2026-11-21): the literal Phase B/C calls
 *  `loadTable(adapter, "x", "created_at", …)` and the Phase A stage
 *  objects `{ table: "x", orderBy: "created_at", handler }`. */
function tablesOrderedByCreatedAt(): string[] {
  const hydration = fs.readFileSync(
    path.resolve(__dirname, "../lib/integrations/hydration.ts"),
    "utf-8",
  );
  const out: string[] = [];
  for (const m of hydration.matchAll(/loadTable\(adapter,\s*"([a-z_]+)",\s*"created_at"/g)) out.push(m[1]);
  for (const m of hydration.matchAll(/\{\s*table:\s*"([a-z_]+)",\s*orderBy:\s*"created_at"/g)) out.push(m[1]);
  return out;
}

describe("migration 0013 — created_at on the tables 0001/0004/0007 missed", () => {
  it("exists and adds created_at to exactly the three missing tables, using the 0011 definition", () => {
    const file = path.join(MIGRATIONS_DIR, FILE_0013);
    expect(fs.existsSync(file)).toBe(true);
    const sql = sqlWithoutComments(fs.readFileSync(file, "utf-8"));
    for (const table of MISSING_TABLES) {
      expect(sql).toMatch(
        new RegExp(`alter table ${table}\\s+add column if not exists ${CREATED_AT_DEF.replace(/\(\)/g, "\\(\\)")};`, "i"),
      );
    }
    const added = [...sql.matchAll(/alter table (\w+)\s+add column if not exists created_at/gi)].map((m) => m[1]);
    expect(added.sort()).toEqual([...MISSING_TABLES].sort());
  });

  it("is additive only (no destructive statement)", () => {
    const sql = sqlWithoutComments(fs.readFileSync(path.join(MIGRATIONS_DIR, FILE_0013), "utf-8")).toUpperCase();
    for (const token of FORBIDDEN_MIGRATION_TOKENS) {
      expect(sql).not.toContain(token);
    }
  });

  it("is registered in the migration log (log now 17 with 0019; 0014 added by P2-6 — see tests/p2-6-vault-durable-probe.test.ts; 0016 added by Forced Phase 1 (f); 0017 added by Forced Phase 2 (item 5))", () => {
    expect(MIGRATIONS.some((m) => m.version === "0013" && m.additive)).toBe(true);
    expect(MIGRATIONS.length).toBe(17); // + 0019 (Clarity Credit Pros: MyFreeScoreNow report pulls)
    expect(MIGRATIONS.map((m) => m.version)).toContain("0013");
  });

  it("every table the hydration loader orders by created_at has the column in the migrations", () => {
    const ordered = tablesOrderedByCreatedAt();
    expect(ordered.length).toBeGreaterThan(0);
    const covered = tablesWithCreatedAt(allMigrationSql());
    const uncovered = ordered.filter((t) => !covered.has(t));
    expect(uncovered).toEqual([]);
  });

  it("staff_release_settings is covered by 0011, not re-added here", () => {
    const sql0011 = fs.readFileSync(path.join(MIGRATIONS_DIR, "0011_staff_release_settings_created_at.sql"), "utf-8");
    expect(sql0011).toMatch(/alter table staff_release_settings\s+add column if not exists created_at timestamptz not null default now\(\)/i);
    const sql0013 = sqlWithoutComments(fs.readFileSync(path.join(MIGRATIONS_DIR, FILE_0013), "utf-8"));
    expect(sql0013).not.toContain("staff_release_settings");
  });

  it("record_snapshots is excluded: the loader orders it by updated_at, which 0008 gave it", () => {
    const hydration = fs.readFileSync(
      path.resolve(__dirname, "../lib/integrations/hydration.ts"),
      "utf-8",
    );
    expect(hydration).toMatch(
      /(loadTable\(adapter,\s*"record_snapshots",\s*"updated_at"|\{\s*table:\s*"record_snapshots",\s*orderBy:\s*"updated_at")/,
    );
    expect(hydration).not.toMatch(
      /(loadTable\(adapter,\s*"record_snapshots",\s*"created_at"|\{\s*table:\s*"record_snapshots",\s*orderBy:\s*"created_at")/,
    );
    const sql0013 = sqlWithoutComments(fs.readFileSync(path.join(MIGRATIONS_DIR, FILE_0013), "utf-8"));
    expect(sql0013).not.toContain("record_snapshots");
    const sql0008 = fs.readFileSync(path.join(MIGRATIONS_DIR, "0008_supabase_data_layer.sql"), "utf-8");
    expect(sql0008).toMatch(/create table if not exists record_snapshots[\s\S]*?updated_at timestamptz not null default now\(\)/i);
  });

  it("the staff_assignments hydration query's column now exists in the migration chain", () => {
    // The live error: `Supabase select staff_assignments: column
    // staff_assignments.created_at does not exist (42703)`. The
    // loader orders staff_assignments by created_at; 0013 adds it.
    const ordered = tablesOrderedByCreatedAt();
    expect(ordered).toContain("staff_assignments");
    const covered = tablesWithCreatedAt(allMigrationSql());
    expect(covered.has("staff_assignments")).toBe(true);
    const sql0013 = fs.readFileSync(path.join(MIGRATIONS_DIR, FILE_0013), "utf-8");
    expect(tablesWithCreatedAt(sql0013)).toContain("staff_assignments");
  });

  it("the three missing tables are the ones 0001/0004/0007 did not cover", () => {
    const files = fs.readdirSync(MIGRATIONS_DIR);
    const coveredEarlier = new Set<string>();
    for (const v of ["0001", "0004", "0007"]) {
      const f = files.find((name) => name.startsWith(`${v}_`)) as string;
      for (const t of tablesWithCreatedAt(fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf-8"))) {
        coveredEarlier.add(t);
      }
    }
    expect(coveredEarlier.size).toBeGreaterThan(0);
    for (const table of MISSING_TABLES) {
      expect(coveredEarlier.has(table)).toBe(false);
    }
    const sql0013 = fs.readFileSync(path.join(MIGRATIONS_DIR, FILE_0013), "utf-8");
    expect(tablesWithCreatedAt(sql0013)).toEqual(new Set(MISSING_TABLES));
  });
});
