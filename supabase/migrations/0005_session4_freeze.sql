-- Session 4 — Freeze and identity protection (Master Prompt Part IV, I.6).
--
-- ADDITIVE ONLY. Creates the Session 4 tables that migration 0001 did
-- not already create for Engine 3. No existing table, column, or
-- status is dropped, renamed, or repurposed. Freeze statuses live in
-- their own columns, separate from the Part III §12 dispute statuses
-- (I.6 status isolation).
--
-- Supabase is NOT_CONFIGURED, so this is schema only.

create table if not exists fraud_alerts (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  bureau_id text not null,
  alert_type text not null check (alert_type in ('initial', 'extended')),
  placed_at timestamptz not null,
  expires_at timestamptz not null,
  confirmation_number text not null,
  source text not null,
  identity_theft_report_on_file boolean not null default false,
  status text not null default 'active' check (status in ('active', 'expired', 'removed')),
  created_at timestamptz not null default now()
);

create table if not exists identity_protection_modes (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  opened_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'closed')),
  opened_from_flag text not null default 'identity_theft',
  ftc_identity_theft_report boolean not null default false,
  police_report boolean not null default false,
  fraudulent_account_documentation boolean not null default false,
  unauthorized_inquiry_documentation boolean not null default false,
  identity_verification_correspondence boolean not null default false,
  element_proof_of_identity boolean not null default false,
  element_identity_theft_report boolean not null default false,
  element_identification_of_information boolean not null default false,
  element_consumer_statement boolean not null default false,
  block_request_eligible boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists freeze_lifts (
  id uuid primary key default gen_random_uuid(),
  freeze_request_id uuid not null references freeze_requests(id),
  consumer_id uuid not null,
  agency_id text not null,
  kind text not null check (kind in ('temporary', 'permanent')),
  lift_start timestamptz,
  lift_end timestamptz,
  consequences_acknowledged boolean not null default false,
  approved_at timestamptz not null,
  confirmation_number text,
  status text not null default 'requested' check (status in ('requested', 'active', 'expired', 'removed')),
  created_at timestamptz not null default now()
);

create table if not exists freeze_completion_reports (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  generated_at timestamptz not null default now(),
  total_agencies integer not null,
  eligible_agencies integer not null,
  confirmed_count integer not null,
  submitted_count integer not null,
  awaiting_response_count integer not null,
  manual_action_count integer not null,
  completion_rate numeric,
  all_eligible_confirmed boolean not null default false,
  report_text text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_fraud_alerts_consumer on fraud_alerts(consumer_id);
create index if not exists idx_identity_modes_consumer on identity_protection_modes(consumer_id);
create index if not exists idx_freeze_lifts_request on freeze_lifts(freeze_request_id);
create index if not exists idx_freeze_reports_consumer on freeze_completion_reports(consumer_id);

alter table fraud_alerts enable row level security;
alter table identity_protection_modes enable row level security;
alter table freeze_lifts enable row level security;
alter table freeze_completion_reports enable row level security;
