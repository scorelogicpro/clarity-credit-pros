import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { FORBIDDEN_MIGRATION_TOKENS, MIGRATIONS } from "@/lib/foundation/migrations";

/** I.6 tables, grouped by engine. Every one must exist as "new — create". */
const EXPECTED_TABLES = [
  // Engine 1
  "onboarding_sessions", "onboarding_responses", "onboarding_profiles", "onboarding_flags",
  // Engine 2
  "credit_reports", "report_pages", "report_items", "account_bureau_values", "findings",
  "finding_exhibits", "consumer_fact_confirmations", "dispute_documents", "dispute_mailings",
  "dispute_tracking_log", "dispute_progress_notes", "dispute_responses", "response_audits",
  "dispute_escalations", "legal_authorities", "knowledge_sources",
  // Engine 3
  "specialty_agencies", "agency_relationships", "agency_verification_history",
  "consumer_freeze_profiles", "consumer_authorizations", "consumer_disclosures",
  "freeze_requests", "freeze_request_documents", "freeze_submissions", "freeze_confirmations",
  "freeze_followups", "freeze_legal_assessments", "freeze_complaints", "freeze_activity_logs",
  "freeze_credentials_vault",
  // Shared
  "consumer_signatures", "notifications", "notification_preferences", "next_actions",
  "review_queue", "review_decisions", "report_pull_authorizations", "report_pull_jobs",
  "regulatory_complaints", "test_fixtures", "test_runs", "activity_log",
];

function migrationSql(): string {
  const dir = path.resolve(__dirname, "../supabase/migrations");
  return fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => fs.readFileSync(path.join(dir, f), "utf-8")).join("\n");
}

describe("Migration log — test 19 (additive only)", () => {
  it("every migration in the log is marked additive", () => {
    expect(MIGRATIONS.length).toBeGreaterThan(0);
    expect(MIGRATIONS.every((m) => m.additive)).toBe(true);
  });
  it("no migration file contains a destructive statement (comments stripped)", () => {
    const sql = migrationSql()
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n")
      .toUpperCase();
    for (const token of FORBIDDEN_MIGRATION_TOKENS) {
      expect(sql).not.toContain(token);
    }
  });
  it("every I.6 table is created in the migration", () => {
    const sql = migrationSql();
    for (const table of EXPECTED_TABLES) {
      expect(sql).toContain(`create table if not exists ${table}`);
    }
    expect(EXPECTED_TABLES.length).toBe(47);
  });
  it("Row Level Security is enabled on the consumer tables", () => {
    const sql = migrationSql();
    expect(sql).toContain("alter table activity_log enable row level security");
    expect(sql).toContain("alter table consumer_authorizations enable row level security");
  });
  it("activity_log has no update/delete policy (append-only)", () => {
    const sql = migrationSql();
    expect(sql).not.toMatch(/create policy .* on activity_log\s+for (update|delete)/i);
  });
  it("every foreign-key target is a table the migrations create (no phantom parent)", () => {
    // Regression: 0006 originally referenced a `consumers` table that no
    // migration ever created, so it failed in Supabase with 42P01.
    // Comments are stripped first: the 0006 header documents the fix and
    // names the old reference in prose.
    const sql = migrationSql()
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    const created = new Set(
      [...sql.matchAll(/create table if not exists (\w+)/g)].map((m) => m[1]),
    );
    const targets = [...sql.matchAll(/references (\w+)\s*\(/g)].map((m) => m[1]);
    expect(targets.length).toBeGreaterThan(0);
    for (const target of targets) {
      expect(created.has(target)).toBe(true);
    }
  });
  it("migration 0011 gives staff_release_settings the created_at the hydration loader orders by", () => {
    // Regression (extraction fix, 2026-11-19): the 0007 table has
    // updated_at only, while lib/integrations/hydration.ts orders
    // staff_release_settings rows by created_at — every hydration
    // failed with Postgres 42703 and /api/status reported a mirror
    // error. 0011 adds the column (additive, default now()).
    const sql = migrationSql();
    expect(sql).toMatch(/alter table staff_release_settings\s+add column if not exists created_at timestamptz not null default now\(\)/i);
    expect(MIGRATIONS.some((m) => m.version === "0011" && m.additive)).toBe(true);
    expect(MIGRATIONS.map((m) => m.version)).toContain("0011");
  });
});
