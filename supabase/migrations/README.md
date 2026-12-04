# Migrations

All migrations are **additive only** (Master Prompt I.5, test 19):
`CREATE TABLE`, `CREATE INDEX`, `ALTER TABLE … ENABLE ROW LEVEL
SECURITY`, `CREATE POLICY`. No migration drops, renames, or repurposes
an existing column or status, and no migration deletes data.

- `0001_session0_foundation.sql` — creates all 47 I.6 tables, enables
  Row Level Security, and creates the append-only `activity_log`
  (insert + select policies only; no update / delete policy).

This is a fresh repo, so there is no existing Score Logic Pro schema
in this codebase to alter. The migration log in
`lib/foundation/migrations.ts` records every migration as additive,
and the test suite scans every migration file for destructive
statements.
