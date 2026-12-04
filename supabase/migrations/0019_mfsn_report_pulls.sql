-- 0019 — MyFreeScoreNow report pulls (Clarity Credit Pros, 2026-12-04).
--
-- NOT APPLIED — live schema application needs the owner's go-ahead.
-- Apply in the Supabase SQL Editor after 0001–0018.
--
-- report_pull_authorizations and report_pull_jobs were created in 0001
-- for exactly this (a provider pull with the consumer's authorization)
-- but had only the bare columns. This adds what an MFSN pull records:
--   * the authorization: a salted member reference (never the email)
--     and the versions of the exact MFSN consent texts accepted
--     (FCRA § 1681b(a)(2) written instruction + report-access consent);
--   * each pull: why it ran, the outcome code, the bureaus and the
--     provider report ids (re-pull de-duplication, reconciliation).
-- app_id is the mirror's conflict key, so it gets a unique index.
--
-- ADDITIVE ONLY: ADD COLUMN IF NOT EXISTS and CREATE INDEX IF NOT
-- EXISTS. No table, column, row or status is dropped, renamed or deleted.

alter table report_pull_authorizations add column if not exists app_id text;
alter table report_pull_authorizations add column if not exists member_ref text;
alter table report_pull_authorizations add column if not exists consent_text_versions jsonb;
alter table report_pull_authorizations add column if not exists revoked_at timestamptz;
create unique index if not exists report_pull_authorizations_app_id_key on report_pull_authorizations (app_id);

alter table report_pull_jobs add column if not exists app_id text;
alter table report_pull_jobs add column if not exists provider text;
alter table report_pull_jobs add column if not exists reason text;
alter table report_pull_jobs add column if not exists error_code text;
alter table report_pull_jobs add column if not exists bureaus text[];
alter table report_pull_jobs add column if not exists provider_report_ids text[];
alter table report_pull_jobs add column if not exists finished_at timestamptz;
create unique index if not exists report_pull_jobs_app_id_key on report_pull_jobs (app_id);
create index if not exists report_pull_jobs_consumer_idx on report_pull_jobs (consumer_id, created_at desc);
