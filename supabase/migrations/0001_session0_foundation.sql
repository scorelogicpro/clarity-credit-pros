-- MUSE AI — Credit Enforcement OS
-- Migration 0001 — Session 0 Foundation
-- ADDITIVE ONLY (Master Prompt I.5, test 19).
-- This is a fresh repo: there is no existing Score Logic Pro schema in
-- this codebase, so nothing existing is altered or repurposed.
-- Every statement below is CREATE TABLE / CREATE INDEX / ALTER TABLE ...
-- ENABLE ROW LEVEL SECURITY / CREATE POLICY. No destructive statement
-- appears in this file. The test suite enforces that.
--
-- Status isolation (I.6): dispute statuses and freeze statuses live in
-- separate columns on separate tables. Updating one never modifies the
-- other.
--
-- Roles (I.7): consumer, case_manager, administrator, compliance_reviewer,
-- ai_agent. Enforced with Row Level Security. The AI agent role holds the
-- minimum scope each task needs and never holds vault decrypt rights
-- outside a document-render or submission job.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Shared: consumer identity is the relationship key for every table.
-- consumer_id is a uuid (auth.users id in Supabase Auth). Never create a
-- duplicate consumer record.
-- ---------------------------------------------------------------------------

-- Engine 1 — Onboarding
create table if not exists onboarding_sessions (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  current_step text not null default 'welcome',
  minutes_remaining integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists onboarding_responses (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references onboarding_sessions(id),
  consumer_id uuid not null,
  step_id text not null,
  answer jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists onboarding_profiles (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null unique,
  goal_category text,
  goal_summary text,
  target_timeline text,
  documents_ready boolean not null default false,
  problem_types text[] not null default '{}',
  update_preference text,
  experience_level text,
  sentiment text,
  notes_for_team text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists onboarding_flags (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  flag text not null check (flag in ('identity_theft','active_lawsuit','bankruptcy','time_sensitive_deadline','needs_human')),
  detail text,
  created_at timestamptz not null default now()
);

-- Engine 2 — Audit and dispute
create table if not exists credit_reports (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  bureau text not null check (bureau in ('Experian','Equifax','TransUnion')),
  report_date date,
  report_number text,
  page_count integer,
  readability text check (readability in ('readable','partial','illegible')),
  created_at timestamptz not null default now()
);

create table if not exists report_pages (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references credit_reports(id),
  consumer_id uuid not null,
  page_number integer not null,
  readable boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists report_items (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  report_id uuid not null references credit_reports(id),
  -- Permanent IDs: PI / AD / EM / AC / PR / INQ / M2 / XB (§5)
  permanent_id text not null unique,
  item_type text not null check (item_type in ('PI','AD','EM','AC','PR','INQ','M2','XB')),
  bureau text not null,
  page_number integer,
  field_name text,
  reported_value text,
  source_label text not null default 'REPORT-SHOWN',
  confirmation_state text not null default 'UNCONFIRMED',
  created_at timestamptz not null default now()
);

create table if not exists account_bureau_values (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  account_permanent_id text not null,
  bureau text not null,
  field_name text not null,
  reported_value text,
  created_at timestamptz not null default now()
);

create table if not exists findings (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  item_permanent_id text not null,
  account_permanent_id text,
  field_name text,
  reported_value text,
  classification text,
  severity text,
  authority_id text,
  created_at timestamptz not null default now()
);

create table if not exists finding_exhibits (
  id uuid primary key default gen_random_uuid(),
  finding_id uuid not null references findings(id),
  consumer_id uuid not null,
  exhibit_ref text not null,
  created_at timestamptz not null default now()
);

create table if not exists consumer_fact_confirmations (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  item_permanent_id text not null,
  answer text check (answer in ('confirmed','not_mine','not_sure','inaccurate')),
  created_at timestamptz not null default now()
);

create table if not exists dispute_documents (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  kind text not null,
  version integer not null default 1,
  item_ids text[] not null default '{}',
  has_identity_enclosures boolean not null default false,
  mail_readiness text,
  created_at timestamptz not null default now()
);

create table if not exists dispute_mailings (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  document_id uuid references dispute_documents(id),
  destination text not null,
  tracking_number text,
  mailed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists dispute_tracking_log (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  dispute_status text not null default 'Not Started'
    check (dispute_status in ('Not Started','Dispute Sent','Response Received','Corrected-Deleted','Still Pending')),
  response_deadline date,
  receipt_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists dispute_progress_notes (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  tracking_log_id uuid references dispute_tracking_log(id),
  note text not null,
  created_at timestamptz not null default now()
);

create table if not exists dispute_responses (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  tracking_log_id uuid references dispute_tracking_log(id),
  response_type text,
  received_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists response_audits (
  id uuid primary key default gen_random_uuid(),
  response_id uuid references dispute_responses(id),
  consumer_id uuid not null,
  audit_result text,
  created_at timestamptz not null default now()
);

create table if not exists dispute_escalations (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  tracking_log_id uuid references dispute_tracking_log(id),
  escalation_type text,
  consumer_approved boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists legal_authorities (
  id text primary key,
  kind text not null check (kind in ('statute','regulation','case')),
  citation text not null,
  substance text not null,
  binds text not null,
  verified boolean not null default false,
  verification_date date,
  source text,
  note text
);

create table if not exists knowledge_sources (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid,
  title text not null,
  source_url text,
  verified boolean not null default false,
  created_at timestamptz not null default now()
);

-- Engine 3 — Freeze and identity protection (dedicated tables, Module 14)
create table if not exists specialty_agencies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  verified_procedure boolean not null default false,
  coverage_status text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists agency_relationships (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references specialty_agencies(id),
  related_agency_id uuid references specialty_agencies(id),
  relationship text,
  created_at timestamptz not null default now()
);

create table if not exists agency_verification_history (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references specialty_agencies(id),
  verified_at timestamptz,
  result text,
  created_at timestamptz not null default now()
);

create table if not exists consumer_freeze_profiles (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  agency_id uuid not null references specialty_agencies(id),
  freeze_status text not null default 'NOT_STARTED',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Single consent ledger for all three engines (I.6, I.10)
create table if not exists consumer_authorizations (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  scope text not null,
  granted boolean not null default false,
  granted_at timestamptz,
  revoked_at timestamptz,
  destination text,
  document_ids text[] not null default '{}'
);

create table if not exists consumer_disclosures (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  agency_id uuid references specialty_agencies(id),
  received_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists freeze_requests (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  agency_id uuid not null references specialty_agencies(id),
  request_text text,
  created_at timestamptz not null default now()
);

create table if not exists freeze_request_documents (
  id uuid primary key default gen_random_uuid(),
  freeze_request_id uuid not null references freeze_requests(id),
  consumer_id uuid not null,
  document_ref text not null,
  created_at timestamptz not null default now()
);

create table if not exists freeze_submissions (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  freeze_request_id uuid references freeze_requests(id),
  channel text,
  receipt_ref text,
  submitted_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists freeze_confirmations (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  agency_id uuid not null references specialty_agencies(id),
  effective_date date,
  evidence_ref text,
  source text,
  created_at timestamptz not null default now()
);

create table if not exists freeze_followups (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  agency_id uuid references specialty_agencies(id),
  next_action text,
  due_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists freeze_legal_assessments (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  agency_id uuid references specialty_agencies(id),
  assessment text,
  created_at timestamptz not null default now()
);

create table if not exists freeze_complaints (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  agency_id uuid references specialty_agencies(id),
  complaint_ref text,
  consumer_approved boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists freeze_activity_logs (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  agency_id uuid references specialty_agencies(id),
  action text not null,
  created_at timestamptz not null default now()
);

create table if not exists freeze_credentials_vault (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  agency_id uuid references specialty_agencies(id),
  -- Vault reference only. The credential itself is never stored here.
  vault_ref text not null,
  created_at timestamptz not null default now()
);

-- Shared
create table if not exists consumer_signatures (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  document_id uuid,
  signed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  event text not null,
  channel text check (channel in ('text','email','in_app')),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists notification_preferences (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null unique,
  text_consent boolean not null default false,
  email_consent boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists next_actions (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  action text not null,
  priority integer not null default 1,
  created_at timestamptz not null default now()
);

create table if not exists review_queue (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid,
  item_type text not null,
  item_ref text not null,
  reason text,
  created_at timestamptz not null default now()
);

create table if not exists review_decisions (
  id uuid primary key default gen_random_uuid(),
  review_queue_id uuid not null references review_queue(id),
  reviewer_id uuid,
  decision text check (decision in ('released','rejected')),
  reason text,
  created_at timestamptz not null default now()
);

create table if not exists report_pull_authorizations (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  provider text not null,
  granted_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists report_pull_jobs (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  authorization_id uuid references report_pull_authorizations(id),
  status text,
  created_at timestamptz not null default now()
);

create table if not exists regulatory_complaints (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  company text not null,
  matter text not null,
  consumer_approved boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists test_fixtures (
  id text primary key,
  kind text not null check (kind in ('SYNTHETIC_PLACEHOLDER','REAL_REDACTED')),
  real boolean not null default false,
  description text,
  created_at timestamptz not null default now()
);

create table if not exists test_runs (
  id uuid primary key default gen_random_uuid(),
  fixture_id text references test_fixtures(id),
  result text,
  created_at timestamptz not null default now()
);

-- Append-only audit log. No UPDATE / DELETE policy is created for it,
-- so under RLS rows can be inserted and read, never altered.
create table if not exists activity_log (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid,
  actor text not null,
  action text not null,
  source_record text,
  target_record text,
  detail text,
  previous_hash text not null default 'GENESIS',
  hash text not null,
  created_at timestamptz not null default now()
);

-- Indexes
create index if not exists idx_report_items_consumer on report_items(consumer_id);
create index if not exists idx_findings_consumer on findings(consumer_id);
create index if not exists idx_activity_log_consumer on activity_log(consumer_id);
create index if not exists idx_consumer_authorizations_consumer on consumer_authorizations(consumer_id);
create index if not exists idx_freeze_profiles_consumer on consumer_freeze_profiles(consumer_id);

-- Row Level Security: enable on every table that holds consumer data.
alter table onboarding_sessions enable row level security;
alter table onboarding_responses enable row level security;
alter table onboarding_profiles enable row level security;
alter table onboarding_flags enable row level security;
alter table credit_reports enable row level security;
alter table report_pages enable row level security;
alter table report_items enable row level security;
alter table account_bureau_values enable row level security;
alter table findings enable row level security;
alter table finding_exhibits enable row level security;
alter table consumer_fact_confirmations enable row level security;
alter table dispute_documents enable row level security;
alter table dispute_mailings enable row level security;
alter table dispute_tracking_log enable row level security;
alter table dispute_progress_notes enable row level security;
alter table dispute_responses enable row level security;
alter table response_audits enable row level security;
alter table dispute_escalations enable row level security;
alter table legal_authorities enable row level security;
alter table knowledge_sources enable row level security;
alter table specialty_agencies enable row level security;
alter table agency_relationships enable row level security;
alter table agency_verification_history enable row level security;
alter table consumer_freeze_profiles enable row level security;
alter table consumer_authorizations enable row level security;
alter table consumer_disclosures enable row level security;
alter table freeze_requests enable row level security;
alter table freeze_request_documents enable row level security;
alter table freeze_submissions enable row level security;
alter table freeze_confirmations enable row level security;
alter table freeze_followups enable row level security;
alter table freeze_legal_assessments enable row level security;
alter table freeze_complaints enable row level security;
alter table freeze_activity_logs enable row level security;
alter table freeze_credentials_vault enable row level security;
alter table consumer_signatures enable row level security;
alter table notifications enable row level security;
alter table notification_preferences enable row level security;
alter table next_actions enable row level security;
alter table review_queue enable row level security;
alter table review_decisions enable row level security;
alter table report_pull_authorizations enable row level security;
alter table report_pull_jobs enable row level security;
alter table regulatory_complaints enable row level security;
alter table test_fixtures enable row level security;
alter table test_runs enable row level security;
alter table activity_log enable row level security;

-- Consumer self-access: a consumer reads their own rows only.
-- Staff / AI-agent policies are added in later sessions when those roles
-- are provisioned; Session 0 records the design in lib/foundation/permissions.ts.
-- Example policy (one per consumer table is created in Session 1+ with the
-- service role; the pattern is shown here for activity_log only, as the
-- append-only log is the Session 0 deliverable):
create policy activity_log_consumer_select on activity_log
  for select using (auth.uid() = consumer_id);
create policy activity_log_insert on activity_log
  for insert with check (auth.uid() = consumer_id or consumer_id is null);
-- No update / delete policy on activity_log: append-only by design.
