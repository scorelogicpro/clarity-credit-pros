-- 0013 — created_at on the three hydrated tables 0001/0004/0007 missed (2026-11-20).
--
-- Same class of defect as 0011 (staff_release_settings): the
-- hydration loader (lib/integrations/hydration.ts) loads every table
-- with `selectAll(table, "created_at")`, which issues
-- `select * ... order by created_at` — so a table without the column
-- fails every hydration with Postgres 42703 "column does not exist"
-- and /api/status reports a mirror error. Live /api/status showed
-- persistence mode postgres with mirrorErrors 3, last error:
-- `Supabase select staff_assignments: column
-- staff_assignments.created_at does not exist (42703)`.
--
-- Full audit of all 45 tables the hydration loader orders by
-- created_at (see MIGRATION-0013-REPORT.md) found exactly three
-- missing the column:
--
--   staff_assignments       (created 0007; has assigned_at only —
--                            the live 42703 error)
--   document_signatures     (created 0004; has opened_at/signed_at
--                            only)
--   document_response_audits (created 0004; has no timestamp column
--                            at all)
--
-- staff_release_settings is NOT listed here: 0011 already added
-- created_at to it (verified in 0011's file, not assumed).
-- record_snapshots is also excluded on purpose: the loader orders it
-- by updated_at, which 0008 gave it, and no code reads its
-- created_at — so it needs no column. tests/migration-0013.test.ts
-- derives the affected tables from lib/integrations/hydration.ts,
-- so a future hydrated table cannot silently miss created_at again.
--
-- ADDITIVE ONLY: three guarded ADD COLUMN statements using the exact
-- column definition 0011 used. No table, column, or status is
-- dropped, renamed, or repurposed, and no data is deleted. Existing
-- rows get now() as created_at until their next mirror upsert
-- rewrites them (the upsert carries created_at every time).

alter table staff_assignments add column if not exists created_at timestamptz not null default now();
alter table document_signatures add column if not exists created_at timestamptz not null default now();
alter table document_response_audits add column if not exists created_at timestamptz not null default now();
