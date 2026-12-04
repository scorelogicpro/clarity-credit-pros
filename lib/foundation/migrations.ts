/**
 * Migration log — Master Prompt I.5, test 19.
 *
 * All migrations in this repo are ADDITIVE only: CREATE TABLE, CREATE
 * INDEX, ALTER TABLE … ADD COLUMN. No migration drops, renames, or
 * repurposes an existing column or status, and no migration deletes data.
 * The test suite enforces this by scanning every file in
 * supabase/migrations/ for forbidden statements.
 */

export interface MigrationRecord {
  version: string;
  name: string;
  additive: true;
  description: string;
}

export const MIGRATIONS: MigrationRecord[] = [
  {
    version: "0001",
    name: "session0_foundation",
    additive: true,
    description:
      "Create all I.6 tables (onboarding, audit/dispute, freeze, shared), enable RLS, create append-only activity_log. No existing table is altered because this is a fresh repo — there is no existing Score Logic Pro schema in this codebase.",
  },
  {
    version: "0002",
    name: "session1_onboarding",
    additive: true,
    description:
      "Session 1 only: create first_look_cards and case_manager_tasks tables, and add documents_ready_items (text[]) to onboarding_profiles. The Session 0 documents_ready boolean is kept as-is and is not repurposed. No table, column, or status is dropped, renamed, or deleted.",
  },
  {
    version: "0003",
    name: "session2_audit",
    additive: true,
    description:
      "Session 2 only: create audit_runs, audit_deliverables (A–F, H, J — no G or I, which are Session 3), and audit_account_cards tables. No existing table, column, or status is dropped, renamed, or deleted. Supabase is NOT_CONFIGURED, so this is schema only.",
  },
  {
    version: "0004",
    name: "session3_documents",
    additive: true,
    description:
      "Session 3 only: create confirmation_sets, document_packages, document_signatures, document_mailing_authorizations, document_tracking_logs, document_response_audits, and document_escalations tables. No existing table, column, or status is dropped, renamed, or deleted. Supabase is NOT_CONFIGURED, so this is schema only.",
  },
  {
    version: "0005",
    name: "session4_freeze",
    additive: true,
    description:
      "Session 4 only: create fraud_alerts, identity_protection_modes, freeze_lifts, and freeze_completion_reports tables. The Engine 3 tables from migration 0001 are untouched. No existing table, column, or status is dropped, renamed, or deleted. Supabase is NOT_CONFIGURED, so this is schema only.",
  },
  {
    version: "0006",
    name: "session5_command_center",
    additive: true,
    description:
      "Session 5 only: create notification_deliveries and mail_received_records tables, and extend the 0001 notifications, notification_preferences, and next_actions tables with Session 5 columns only. No existing table, column, or status is dropped, renamed, or deleted. Supabase is NOT_CONFIGURED, so this is schema only.",
  },
  {
    version: "0007",
    name: "session6_staff",
    additive: true,
    description:
      "Session 6 only: create staff_members, staff_assignments, staff_unmask_events, staff_input_requests, staff_legal_review_outcomes, and staff_release_settings tables, and extend the 0001 review_decisions table with reviewer_name, document_version, and item_type columns only. No existing table, column, or status is dropped, renamed, or deleted. Supabase is NOT_CONFIGURED, so this is schema only.",
  },
  {
    version: "0008",
    name: "supabase_data_layer",
    additive: true,
    description:
      "Data-layer swap only: create record_snapshots (whole-aggregate JSON copy, primary key (aggregate, app_id)) and add a nullable app_id text column to every table the repository writes, so typed rows join back to app records on hydration. No existing table, column, or status is dropped, renamed, or deleted.",
  },
  {
    version: "0009",
    name: "tier1_consent_rls",
    additive: true,
    description:
      "Tier 1 (S0-03, S0-04): CHECK-constrain consumer_authorizations.scope to the 11 I.10 scopes, and add per-table RLS policies for the anon / authenticated roles (consumer own-rows, staff select; no policy for the ai_agent role, and none at all for freeze_credentials_vault, test_fixtures, or test_runs). The five pre-Tier-1 policies on first_look_cards, case_manager_tasks, notification_deliveries, and mail_received_records are replaced by the standard set (a policy replacement, not a data change). No table, column, or status is dropped, renamed, or deleted.",
  },
  {
    version: "0010",
    name: "tier1_legal_seed",
    additive: true,
    description:
      "Tier 1 (S0-05): add the nullable source_url column to legal_authorities and seed all 41 rows from lib/legal/authorities.ts (the TS file remains the source of truth; the migration is generated from it and tests assert they match). ON CONFLICT DO UPDATE, so re-running updates changed rows and never deletes one.",
  },
  {
    version: "0011",
    name: "staff_release_settings_created_at",
    additive: true,
    description:
      "Extraction fix (2026-11-19): add created_at to staff_release_settings — the 0007 table has updated_at only, while the hydration loader orders its rows by created_at, so every hydration failed with Postgres 42703 and /api/status reported a mirror error. ADD COLUMN IF NOT EXISTS with a now() default fills existing rows. No table, column, or status is dropped, renamed, or deleted.",
  },
  {
    version: "0012",
    name: "mirror_app_id_columns",
    additive: true,
    description:
      "Page-audit fix B (2026-11-19): add the nullable app_id text column to the three repository-written tables migration 0008 missed — freeze_activity_logs, freeze_completion_reports, and freeze_credentials_vault — so mirrorUpsert no longer fails with Postgres PGRST204 (column missing from the schema cache) and /api/status stops reporting a rotating mirror error. ADD COLUMN IF NOT EXISTS; no table, column, or status is dropped, renamed, or deleted.",
  },
  {
    version: "0013",
    name: "mirror_created_at_columns",
    additive: true,
    description:
      "Mirror-error class fix (2026-11-20): add created_at (timestamptz not null default now(), the exact 0011 definition) to the three tables the hydration loader orders by created_at that 0001/0004/0007 never gave the column — staff_assignments (live 42703), document_signatures, and document_response_audits — so hydration no longer fails and /api/status stops reporting mirror errors. ADD COLUMN IF NOT EXISTS; no table, column, or status is dropped, renamed, or deleted.",
  },
  {
    version: "0014",
    name: "vault_ciphertext_durable",
    additive: true,
    description:
      "P2-6 / audit E-04 (2026-11-21): create vault_secrets — the durable Postgres home for vault ciphertext (vault_ref unique, kind CHECK-constrained to the five VaultItemKind values, payload holding the AES-256-GCM v1.… ciphertext, created_at for the hydration loader's ordering). Until now only the opaque reference was mirrored to freeze_credentials_vault and every secret died on a process restart. The encryption key is never stored here. Numbering note: the P1 report earmarked a future 0014 for aligning the two-person-release SQL default in 0007 with the code default ON; the vault table takes 0014 instead, so that alignment becomes migration 0015. ADDITIVE ONLY: one guarded CREATE TABLE plus RLS enable; no table, column, or status is dropped, renamed, or deleted.",
  },
  {
    version: "0016",
    name: "legal_approvals",
    additive: true,
    description:
      "Forced Phase 1 (f), CR-01 counsel gate (2026-11-21): create legal_approvals — the record of counsel's approval of the paid-enrollment arrangement (scope, approver name, firm, approved date). The paid-enrollment gate allows a trial start only when the PAID_ENROLLMENT_ENABLED flag is on AND a row exists with name, firm, and date all populated; no seed row is inserted, so an empty table means not approved (fail-closed). OWNER GO-AHEAD REQUIRED before applying to live Supabase. 0015 stays reserved for the two-person-release alignment. ADDITIVE ONLY: one guarded CREATE TABLE plus RLS enable; no table, column, or status is dropped, renamed, or deleted.",
  },
  {
    version: "0017",
    name: "staff_accounts",
    additive: true,
    description:
      "Forced Phase 2 (item 5, 2026-11-21): create staff_accounts — the real staff sign-in accounts (uuid id, unique lowercase email, name, role CHECK-constrained to case_manager / compliance_reviewer / administrator, scrypt password_hash, app_id, created_at for the hydration loader's ordering). One account per staff member; no shared logins; the plaintext password is never stored. Staff sign-in refuses everyone until an account exists (NO_ACCOUNTS); provisioning is scripts/provision-staff.mjs after applying. Sessions live in memory for 12 hours (HttpOnly cookie) — a restart signs everyone out. RLS enabled with no policies: only the service-role key can read or write. Renumbered 0017 at merge — the file was written as 0016, but 0016 was taken by legal_approvals (Forced Phase 1 (f)); 0015 stays reserved for the two-person-release alignment. OWNER GO-AHEAD REQUIRED before applying to live Supabase. ADDITIVE ONLY: one guarded CREATE TABLE plus an email index plus RLS enable; no table, column, or status is dropped, renamed, or deleted.",
  },
  {
    version: "0019",
    name: "mfsn_report_pulls",
    additive: true,
    description:
      "Clarity Credit Pros (2026-12-04): MyFreeScoreNow report pulls. Adds to the 0001 tables report_pull_authorizations (app_id, member_ref — a salted hash, never the email — consent_text_versions jsonb, revoked_at) and report_pull_jobs (app_id, provider, reason, error_code, bureaus text[], provider_report_ids text[], finished_at), plus unique app_id indexes for the mirror's upserts and a consumer/created_at index on jobs. OWNER GO-AHEAD REQUIRED before applying to live Supabase. ADDITIVE ONLY: ADD COLUMN IF NOT EXISTS and CREATE INDEX IF NOT EXISTS; no table, column, or status is dropped, renamed, or deleted.",
  },
];

export const FORBIDDEN_MIGRATION_TOKENS = [
  "DROP TABLE",
  "DROP COLUMN",
  "DROP DATABASE",
  "TRUNCATE",
  "DELETE FROM",
  "RENAME COLUMN",
  "RENAME TABLE",
  "ALTER TABLE DROP",
] as const;
