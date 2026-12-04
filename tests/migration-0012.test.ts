/**
 * Migration 0012 — app_id on the three mirror-written tables 0008
 * missed (page-audit "Live persistence mirror is failing",
 * 2026-11-19).
 *
 * Regression: every table the repository writes with app_id must
 * have the column in the migrations. 0008 added app_id to 49 tables
 * but missed freeze_activity_logs, freeze_completion_reports, and
 * freeze_credentials_vault — each one fails live with PGRST204
 * "Could not find the 'app_id' column … in the schema cache" and
 * /api/status reports a mirror error. 0012 adds the column to
 * exactly those three. The ten snapshot-only aggregates are
 * deliberately excluded: they are written only via mirrorSnapshot
 * into record_snapshots (which has app_id in its own CREATE TABLE
 * in 0008) and have no typed table.
 */

import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { FORBIDDEN_MIGRATION_TOKENS } from "@/lib/foundation/migrations";

const MIGRATIONS_DIR = path.resolve(__dirname, "../supabase/migrations");
const FILE_0012 = "0012_mirror_app_id_columns.sql";

/** The three typed tables 0008 missed — the full missing set. */
const MISSING_TABLES = ["freeze_activity_logs", "freeze_completion_reports", "freeze_credentials_vault"];

/** Snapshot-only aggregates: no typed table, so no app_id column. */
const SNAPSHOT_ONLY_AGGREGATES = [
  "communication_history",
  "correction_authors",
  "document_reviews",
  "freeze_correspondence",
  "freeze_followup_correspondence",
  "freeze_identity_checklists",
  "freeze_relationship_reports",
  "freeze_track_b_offers",
  "furnisher_checks",
  "saved_signatures",
];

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

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) filesUnder(full, out);
    else if (full.endsWith(".ts")) out.push(full);
  }
  return out;
}

/** Tables that gain app_id in the migrations: an ADD COLUMN, or a
 *  CREATE TABLE whose column list already contains app_id
 *  (record_snapshots, created by 0008). */
function tablesWithAppId(sql: string): Set<string> {
  const out = new Set<string>();
  for (const m of sql.matchAll(/alter table (\w+) add column if not exists app_id/gi)) out.add(m[1]);
  for (const m of sql.matchAll(/create table if not exists (\w+)\s*\(([\s\S]*?)\);/gi)) {
    if (/app_id/.test(m[2])) out.add(m[1]);
  }
  return out;
}

describe("migration 0012 — app_id on the tables 0008 missed", () => {
  it("exists and adds app_id to exactly the three missing tables", () => {
    const file = path.join(MIGRATIONS_DIR, FILE_0012);
    expect(fs.existsSync(file)).toBe(true);
    const sql = sqlWithoutComments(fs.readFileSync(file, "utf-8"));
    for (const table of MISSING_TABLES) {
      expect(sql).toMatch(new RegExp(`alter table ${table} add column if not exists app_id text;`, "i"));
    }
    const added = [...sql.matchAll(/alter table (\w+) add column if not exists app_id/gi)].map((m) => m[1]);
    expect(added.sort()).toEqual([...MISSING_TABLES].sort());
  });

  it("adds no app_id column for the snapshot-only aggregates (they have no typed table)", () => {
    const sql = sqlWithoutComments(fs.readFileSync(path.join(MIGRATIONS_DIR, FILE_0012), "utf-8"));
    for (const aggregate of SNAPSHOT_ONLY_AGGREGATES) {
      expect(sql).not.toContain(`alter table ${aggregate}`);
    }
  });

  it("is additive only (no destructive statement)", () => {
    const sql = sqlWithoutComments(fs.readFileSync(path.join(MIGRATIONS_DIR, FILE_0012), "utf-8")).toUpperCase();
    for (const token of FORBIDDEN_MIGRATION_TOKENS) {
      expect(sql).not.toContain(token);
    }
  });

  it("every table the repository writes with app_id has the column in the migrations", () => {
    // Typed rows: mirrorUpsert("table", { …, app_id, … }) in lib/.
    const libDir = path.resolve(__dirname, "../lib");
    const written = new Set<string>();
    for (const file of filesUnder(libDir)) {
      const src = fs.readFileSync(file, "utf-8");
      for (const m of src.matchAll(/mirrorUpsert\(\s*"([a-z_]+)"/g)) written.add(m[1]);
    }
    // Seed writes: adapter.upsert("table", { …, app_id, … }) in hydration.
    const hydration = fs.readFileSync(path.join(libDir, "integrations/hydration.ts"), "utf-8");
    for (const m of hydration.matchAll(/adapter\.upsert\(\s*"([a-z_]+)"/g)) written.add(m[1]);

    expect(written.size).toBeGreaterThan(0);
    const covered = tablesWithAppId(allMigrationSql());
    const uncovered = [...written].filter((t) => !covered.has(t));
    expect(uncovered).toEqual([]);
  });

  it("the three missing tables are the ones 0008 did not cover", () => {
    const sql0008 = fs.readFileSync(path.join(MIGRATIONS_DIR, "0008_supabase_data_layer.sql"), "utf-8");
    const covered0008 = tablesWithAppId(sql0008);
    for (const table of MISSING_TABLES) {
      expect(covered0008.has(table)).toBe(false);
    }
    const sql0012 = fs.readFileSync(path.join(MIGRATIONS_DIR, FILE_0012), "utf-8");
    expect(tablesWithAppId(sql0012)).toEqual(new Set(MISSING_TABLES));
  });
});
