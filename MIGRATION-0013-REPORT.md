# Migration 0013 — created_at on the three hydrated tables 0001/0004/0007 missed

Date: 2026-11-20. Code only — nothing applied to live Supabase, nothing pushed.
Commit: see `git log` (message: "Migration 0013: created_at on staff_assignments, document_signatures, document_response_audits").

## What was wrong

Live `/api/status` showed persistence mode **postgres** with **mirrorErrors 3**, last error:

```
Supabase select staff_assignments: column staff_assignments.created_at does not exist (42703)
```

Root cause — same class of defect as migration 0011: the hydration loader
(`lib/integrations/hydration.ts`) loads every table with
`selectAll(table, "created_at")`, which issues
`select * … order by created_at`. A table without that column fails **every**
hydration with Postgres 42703, and `/api/status` records a mirror error.
The error fires even when the table is empty — `ORDER BY` on a missing
column errors before any row is read — so all three missing tables below
were failing on every hydration, which matches the live mirrorErrors count
of 3.

## Audit — every table the repository layer hydrates with ORDER BY created_at

Source of truth: `loadTable(adapter, "<table>", "created_at", …)` calls in
`lib/integrations/hydration.ts` (44 tables). Each was checked against the
full migration chain 0001–0012 (CREATE TABLE column lists plus ALTER TABLE
ADD COLUMN statements). `selectAll`/`selectEq` in
`lib/integrations/supabase-client.ts` default to `orderBy = "created_at"`
and are only called from the hydration loader, so no other read path adds
tables to this list. Stores that read `row.created_at` (e.g.
`lib/staff/store.ts`, `lib/documents/store.ts`) read rows returned by that
same loader, so they are covered by the same audit.

### Missing created_at — fixed by 0013 (3 tables)

| Table | Created in | What it had instead | Live effect |
|---|---|---|---|
| `staff_assignments` | 0007 | `assigned_at` only | The live 42703 error quoted above |
| `document_signatures` | 0004 | `opened_at`, `signed_at` only | Hydration 42703 on every run |
| `document_response_audits` | 0004 | No timestamp column at all | Hydration 42703 on every run |

### Has created_at — no change needed (41 tables)

| Table | Created in |
|---|---|
| `account_bureau_values` | 0001 |
| `activity_log` | 0001 |
| `audit_account_cards` | 0003 |
| `audit_deliverables` | 0003 |
| `audit_runs` | 0003 |
| `case_manager_tasks` | 0002 |
| `confirmation_sets` | 0004 |
| `consumer_disclosures` | 0001 |
| `consumer_freeze_profiles` | 0001 |
| `credit_reports` | 0001 |
| `document_escalations` | 0004 |
| `document_mailing_authorizations` | 0004 |
| `document_packages` | 0004 |
| `document_tracking_logs` | 0004 |
| `finding_exhibits` | 0001 |
| `findings` | 0001 |
| `first_look_cards` | 0002 |
| `fraud_alerts` | 0005 |
| `freeze_complaints` | 0001 |
| `freeze_completion_reports` | 0005 |
| `freeze_confirmations` | 0001 |
| `freeze_followups` | 0001 |
| `freeze_legal_assessments` | 0001 |
| `freeze_lifts` | 0005 |
| `freeze_requests` | 0001 |
| `freeze_submissions` | 0001 |
| `identity_protection_modes` | 0005 |
| `mail_received_records` | 0006 |
| `notification_deliveries` | 0006 |
| `notification_preferences` | 0001 |
| `notifications` | 0001 |
| `onboarding_flags` | 0001 |
| `onboarding_profiles` | 0001 |
| `onboarding_responses` | 0001 |
| `onboarding_sessions` | 0001 |
| `report_items` | 0001 |
| `report_pages` | 0001 |
| `review_decisions` | 0001 |
| `review_queue` | 0001 |
| `staff_legal_review_outcomes` | 0007 |
| `staff_unmask_events` | 0007 |
| `staff_release_settings` | **0011** (see below) |

### Verified, not assumed — staff_release_settings is covered by 0011

Read `supabase/migrations/0011_staff_release_settings_created_at.sql`
directly: it contains
`alter table staff_release_settings add column if not exists created_at timestamptz not null default now();`
0013 does **not** re-add it, and the new regression test asserts 0011
covers it and 0013 does not touch it.

### Audited and deliberately excluded — record_snapshots

The loader orders `record_snapshots` by **`updated_at`**, not `created_at`
(`loadTable(adapter, "record_snapshots", "updated_at", …)`), and 0008 gave
it `updated_at timestamptz not null default now()`. No code anywhere reads
`record_snapshots.created_at`. It needs no column and 0013 does not add one;
the regression test asserts this exclusion.

## What changed (files)

- `supabase/migrations/0013_mirror_created_at_columns.sql` (new) — three
  guarded `ADD COLUMN IF NOT EXISTS` statements, using the exact column
  definition 0011 used:
  `created_at timestamptz not null default now()` on `staff_assignments`,
  `document_signatures`, `document_response_audits`. Additive only.
- `lib/foundation/migrations.ts` — registered version `0013`
  (`mirror_created_at_columns`); the migration log now holds 13.
- `tests/migration-0013.test.ts` (new, 8 tests) — derives the affected
  tables from `lib/integrations/hydration.ts` in the same pattern as the
  0012 test: 0013 adds exactly the three missing tables with the 0011
  definition; every table the loader orders by `created_at` now has the
  column in the migration chain; 0011's coverage of
  `staff_release_settings` is asserted; `record_snapshots` exclusion is
  asserted; the `staff_assignments` hydration query's column is asserted
  present in the chain; the three tables are asserted uncovered by
  0001/0004/0007.
- `tests/session1.test.ts`, `tests/session6.test.ts` — migration-count
  assertions updated 12 → 13 (version list extended with `0013`).

## Verification (all green, in-repo only)

- `npm test` — **full suite passes: 1106 tests, 53 files, 0 failures**
  (includes the 8 new migration-0013 tests).
- `npx tsc --noEmit` — passes, no errors.
- `npm run build` — passes.
- Secret scan of the diff — no credential patterns, no full SSN, no real
  user name/address. Only synthetic test data (Jordan Lee / Springfield IL
  style fixtures already in the repo); the migration touches schema only.

## Apply steps for live Supabase (do in this order)

Target project: the live Supabase project already connected to the Render
service (`wzdxomjbwkjivtcmbggg`, migrations 0001–0008 applied; 0011 and
0012 exist in the repo but are **not yet applied**). Apply in the
Supabase Dashboard → SQL Editor, one file at a time, in this exact order.
Every statement is guarded with `IF NOT EXISTS`, so re-running a file is
safe.

1. **0011** — paste the entire contents of
   `supabase/migrations/0011_staff_release_settings_created_at.sql` and
   run. Adds `created_at` to `staff_release_settings`.
2. **0012** — paste the entire contents of
   `supabase/migrations/0012_mirror_app_id_columns.sql` and run. Adds
   `app_id` to `freeze_activity_logs`, `freeze_completion_reports`,
   `freeze_credentials_vault`.
3. **0013** — paste the entire contents of
   `supabase/migrations/0013_mirror_created_at_columns.sql` and run.
   Adds `created_at` to `staff_assignments`, `document_signatures`,
   `document_response_audits`.

### Verify after applying

Run in the SQL Editor:

```sql
select table_name
from information_schema.columns
where column_name = 'created_at'
  and table_name in ('staff_assignments', 'document_signatures',
                     'document_response_audits', 'staff_release_settings');
-- Expect 4 rows.

select table_name
from information_schema.columns
where column_name = 'app_id'
  and table_name in ('freeze_activity_logs', 'freeze_completion_reports',
                     'freeze_credentials_vault');
-- Expect 3 rows.
```

Then check live `/api/status` on
`https://muse-ai-credit-enforcement-os.onrender.com/api/status`:
persistence mode should still be `postgres` and **mirrorErrors should be 0**
(the three 42703 hydration failures and the PGRST204 app_id failures are
the only mirror errors seen). Note the free Render instance may cold-start;
allow ~30s. No redeploy is needed — the schema change takes effect on the
next hydration run.

## Deliberately left out

- **No live apply.** Per the task, nothing was run against live Supabase;
  the steps above are for the owner/parent to run.
- **No push.** Commit is local only; the parent verifies and pushes.
- **`record_snapshots.created_at` not added** — ordered by `updated_at`,
  nothing reads its `created_at` (see audit above).
- **No backfill of meaningful timestamps.** Existing rows get `now()` as
  `created_at` (the 0011 precedent); their next mirror upsert rewrites the
  column with the real value. The three tables hold no user-facing
  ordering that depends on a historical created_at.
- **No change to the hydration loader.** Ordering by `created_at` is the
  intended behavior; the schema was the gap, not the query.
