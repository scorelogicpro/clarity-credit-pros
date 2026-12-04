-- MUSE AI — Credit Enforcement OS
-- Migration 0002 — Session 1 Onboarding
-- ADDITIVE ONLY (Master Prompt I.5, test 19).
-- Adds two new tables and one new column. Nothing existing is altered,
-- renamed, repurposed, or deleted. The Session 0 tables
-- (onboarding_sessions, onboarding_responses, onboarding_profiles,
-- onboarding_flags) are untouched except for one added column below.
--
-- first_look_cards: one stored First Look result per report read (VI.1).
--   The payload is the {FIRST_LOOK} object passed to the onboarding
--   prompt. Status "pending" means no extraction rows exist yet — the
--   card is never shown with placeholder counts.
-- case_manager_tasks: tasks raised immediately when an onboarding flag
--   sets needs_human (II.6). One row per flag event, never overwritten.
-- onboarding_profiles.documents_ready_items: the II.5 documents_ready
--   array (photo_id | proof_of_address | credit_reports | letters).
--   Session 0 created documents_ready as a single boolean ("any
--   documents ready"); that column is kept as-is and is NOT repurposed
--   — the array is a new, separate column.

create table if not exists first_look_cards (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references onboarding_sessions(id),
  consumer_id uuid not null,
  report_id uuid references credit_reports(id),
  status text not null check (status in ('pending', 'ready')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists case_manager_tasks (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references onboarding_sessions(id),
  consumer_id uuid not null,
  reason text not null,
  raised_at_step text not null,
  detail text,
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default now()
);

alter table onboarding_profiles add column if not exists documents_ready_items text[] not null default '{}';

create index if not exists first_look_cards_session_id_idx on first_look_cards (session_id);
create index if not exists case_manager_tasks_session_id_idx on case_manager_tasks (session_id);

alter table first_look_cards enable row level security;
alter table case_manager_tasks enable row level security;

create policy "consumer read own first look cards" on first_look_cards for select using (auth.uid() = consumer_id);
create policy "consumer read own case manager tasks" on case_manager_tasks for select using (auth.uid() = consumer_id);
create policy "case manager read case manager tasks" on case_manager_tasks for select using (auth.jwt() ->> 'role' = 'case_manager');
