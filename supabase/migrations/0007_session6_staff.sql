-- Migration 0007 — Session 6: Staff console.
-- Additive only. The review_queue and review_decisions tables were
-- created in 0001; this migration adds the staff-side tables and
-- extends review_decisions with the reviewer and version columns the
-- console records. No Session 0–5 column is altered or dropped.
-- Master Prompt I.6, VII. Staff members are synthetic identities in
-- the local-only console until staff auth is provisioned.

-- Staff members (synthetic identities until staff auth is connected).
create table if not exists staff_members (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  role text not null check (role in ('case_manager', 'compliance_reviewer', 'administrator')),
  synthetic boolean not null default true,
  created_at timestamptz not null default now()
);

-- Assignments of queue items to reviewers.
create table if not exists staff_assignments (
  id uuid primary key default gen_random_uuid(),
  item_key text not null,
  staff_member_id uuid not null references staff_members(id),
  assigned_at timestamptz not null default now()
);
create index if not exists staff_assignments_item_key_idx
  on staff_assignments (item_key);

-- Unmask events (VII.6): logged, role-restricted. The local store
-- holds last-four values only; full identifiers are vault-only.
create table if not exists staff_unmask_events (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid,
  staff_member_id uuid not null references staff_members(id),
  reason text not null,
  created_at timestamptz not null default now()
);

-- Consumer-input requests created by staff (VII.2): each creates a
-- confirmation card for the consumer to answer.
create table if not exists staff_input_requests (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid,
  finding_id text not null,
  question text not null,
  disputes_if text not null check (disputes_if in ('yes', 'no')),
  requested_by uuid not null references staff_members(id),
  confirmation_card_id text,
  created_at timestamptz not null default now()
);

-- ADDITIONAL LEGAL REVIEW REQUIRED outcomes (test 31).
create table if not exists staff_legal_review_outcomes (
  id uuid primary key default gen_random_uuid(),
  item_key text not null,
  consumer_id uuid,
  recorded_by uuid not null references staff_members(id),
  reason text not null,
  cleared_by_decision_id uuid references review_decisions(id),
  created_at timestamptz not null default now()
);
create index if not exists staff_legal_review_outcomes_item_key_idx
  on staff_legal_review_outcomes (item_key);

-- Two-person release setting (VII.6), administrator-controlled.
create table if not exists staff_release_settings (
  id uuid primary key default gen_random_uuid(),
  two_person_release_enabled boolean not null default false,
  stuck_interval_days integer not null default 7,
  updated_by uuid references staff_members(id),
  updated_at timestamptz not null default now()
);

-- Extend the 0001 review_decisions table with the console's columns.
alter table review_decisions
  add column if not exists reviewer_name text,
  add column if not exists document_version integer,
  add column if not exists item_type text;

-- Row level security: staff tables are staff-only. Consumer
-- self-access policies do not apply here; staff access is granted
-- through the service role with the I.7 role matrix enforced in code.
alter table staff_members enable row level security;
alter table staff_assignments enable row level security;
alter table staff_unmask_events enable row level security;
alter table staff_input_requests enable row level security;
alter table staff_legal_review_outcomes enable row level security;
alter table staff_release_settings enable row level security;
