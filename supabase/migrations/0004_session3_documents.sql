-- Session 3 — Documents, signing, mailing, tracking (Master Prompt Part III §7, §11, §12, §14; I.6).
--
-- ADDITIVE ONLY: creates seven new tables for confirmation cards,
-- dispute documents, signatures, mailing authorizations, tracking,
-- responses, and escalations. No existing table, column, or status is
-- dropped, renamed, or repurposed. The Session 0 tables
-- (consumer_fact_confirmations, dispute_documents, dispute_mailings,
-- dispute_tracking_log, dispute_progress_notes, dispute_responses,
-- response_audits, dispute_escalations, consumer_signatures,
-- consumer_authorizations) already hold the per-record data; these
-- tables hold the Session 3 run-level records that group them.
--
-- Supabase is NOT_CONFIGURED in Session 3, so this migration is schema
-- only until a Supabase project is connected. The in-memory store
-- (lib/documents/store.ts) mirrors these tables field for field.

create table if not exists confirmation_sets (
  id text primary key,
  audit_run_id text not null,
  consumer_id text not null,
  cards jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists document_packages (
  id text primary key,
  audit_run_id text not null,
  confirmation_set_id text not null,
  consumer_id text not null,
  bureau text,
  letter text not null check (letter in ('A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K')),
  title text not null,
  recipient_type text not null,
  recipient_name text not null,
  recipient_address text not null,
  finding_ids text[] not null default '{}',
  item_ids text[] not null default '{}',
  authority_ids text[] not null default '{}',
  body text not null,
  version integer not null default 1,
  quality_gate_passed boolean not null default false,
  quality_gate_failures text[] not null default '{}',
  readiness text not null,
  has_identity_enclosures boolean not null default false,
  missing_enclosures text[] not null default '{}',
  furnisher_check_id text,
  tracking_number text,
  mail_date date,
  created_at timestamptz not null default now()
);

create table if not exists document_signatures (
  id text primary key,
  document_id text not null references document_packages (id),
  document_version integer not null,
  consumer_id text not null,
  signature_text text not null,
  method text not null check (method in ('typed', 'drawn')),
  statement_checked boolean not null default true,
  opened_at timestamptz not null,
  signed_at timestamptz not null default now()
);

create table if not exists document_mailing_authorizations (
  id text primary key,
  document_id text not null references document_packages (id),
  approval boolean not null default true,
  date date not null,
  time time not null,
  destination text not null,
  document_list text[] not null default '{}',
  consumer_id text not null,
  created_at timestamptz not null default now()
);

create table if not exists document_tracking_logs (
  id text primary key,
  audit_run_id text not null,
  consumer_id text not null,
  rows jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists document_response_audits (
  id text primary key,
  response_id text not null,
  issues_addressed text[] not null default '{}',
  issues_unanswered text[] not null default '{}',
  evidence_compared text not null,
  newly_reported text[] not null default '{}',
  remaining_inaccuracies text[] not null default '{}',
  duties_satisfied jsonb not null default '{}',
  frivolous_claimed boolean not null default false,
  frivolous_notice_met boolean,
  reinsertion_detected boolean not null default false,
  attorney_referral_flag boolean not null default false,
  next_steps text[] not null default '{}',
  proposed_documents text[] not null default '{}'
);

create table if not exists document_escalations (
  id text primary key,
  finding_id text not null,
  step text not null check (step in ('cra_dispute', 'verification_procedure', 'follow_up_dispute', 'cfpb_complaint', 'attorney_general', 'attorney_referral')),
  reason text not null,
  created_at timestamptz not null default now()
);

create index if not exists document_packages_audit_idx on document_packages (audit_run_id);
create index if not exists document_signatures_doc_idx on document_signatures (document_id);
create index if not exists document_tracking_logs_audit_idx on document_tracking_logs (audit_run_id);

-- RLS: same pattern as Sessions 0–2 — enabled, no policies yet; policies
-- are added when Supabase auth is connected (Session 0, §I.6).
alter table confirmation_sets enable row level security;
alter table document_packages enable row level security;
alter table document_signatures enable row level security;
alter table document_mailing_authorizations enable row level security;
alter table document_tracking_logs enable row level security;
alter table document_response_audits enable row level security;
alter table document_escalations enable row level security;
