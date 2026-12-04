-- Session 2 — Audit (Master Prompt Part III §3–§6, §8–§9, §14; I.6).
--
-- ADDITIVE ONLY: creates three new tables for audit runs, deliverables,
-- and account cards. No existing table, column, or status is dropped,
-- renamed, or repurposed. The Session 0 tables (credit_reports,
-- report_pages, report_items, account_bureau_values, findings,
-- finding_exhibits, consumer_fact_confirmations, dispute_documents)
-- already hold the per-item audit data; these tables hold the run-level
-- record that groups them.
--
-- Supabase is NOT_CONFIGURED in Session 2, so this migration is schema
-- only until a Supabase project is connected. The in-memory store
-- (lib/audit/store.ts) mirrors these tables field for field.

create table if not exists audit_runs (
  id text primary key,
  consumer_id text not null,
  created_at timestamptz not null default now(),
  audit_label text not null check (audit_label in ('full', 'PARTIAL')),
  bureaus_received text[] not null default '{}',
  comparisons_not_run text[] not null default '{}',
  quality_gate_passed boolean not null default false,
  quality_gate_failures text[] not null default '{}',
  engine text not null default 'deterministic-rules',
  model_calls integer not null default 0
);

create table if not exists audit_deliverables (
  id uuid primary key default gen_random_uuid(),
  audit_run_id text not null references audit_runs (id),
  deliverable text not null check (deliverable in ('A', 'B', 'C', 'D', 'E', 'F', 'H', 'J')),
  content jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists audit_deliverables_run_idx on audit_deliverables (audit_run_id);

create table if not exists audit_account_cards (
  id uuid primary key default gen_random_uuid(),
  audit_run_id text not null references audit_runs (id),
  account_permanent_id text not null,
  forensic_record_id text not null,
  card_group text not null check (card_group in ('Being disputed', 'Needs your answer', 'Looks accurate')),
  creditor text not null,
  account_type text not null,
  account_last_four text not null,
  bureaus_reporting text[] not null default '{}',
  reported_line text not null,
  does_not_line_up_line text not null,
  asking_for_line text not null,
  why_it_matters_line text,
  status text not null default 'Not started',
  your_move text not null,
  created_at timestamptz not null default now()
);

create index if not exists audit_account_cards_run_idx on audit_account_cards (audit_run_id);

-- RLS: same pattern as Session 0 — enabled, no policies yet; policies
-- are added when Supabase auth is connected (Session 0, §I.6).
alter table audit_runs enable row level security;
alter table audit_deliverables enable row level security;
alter table audit_account_cards enable row level security;
