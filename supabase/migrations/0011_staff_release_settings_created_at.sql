-- 0011 — staff_release_settings created_at (extraction fix, 2026-11-19).
--
-- The 0007 table has updated_at but no created_at, while the
-- hydration loader (lib/integrations/hydration.ts) orders the
-- staff_release_settings rows by created_at — so every hydration
-- failed with Postgres 42703 "column does not exist" and /api/status
-- reported a mirror error. Add the column (additive only, default
-- now() fills existing rows).
alter table staff_release_settings
  add column if not exists created_at timestamptz not null default now();
