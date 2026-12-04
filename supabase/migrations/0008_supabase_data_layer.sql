-- Supabase data layer — record snapshots + app_id columns.
--
-- ADDITIVE ONLY: creates one new table and adds one new nullable
-- column to the tables the repository writes. No existing table,
-- column, or status is dropped, renamed, or repurposed, and no data
-- is deleted.
--
-- record_snapshots: the whole-aggregate JSON copy. The app's
-- in-memory ids are not uuids, and several fields have no typed
-- column home (session upload records, document consumer profiles,
-- freeze letter text, notification consent source, ...). The snapshot
-- is the complete-fidelity copy hydration rebuilds from; the typed
-- rows are the queryable mirror. Primary key (aggregate, app_id):
-- one snapshot per app record.
--
-- app_id: the in-app record id (e.g. `sess_…`, `freq-00000001`,
-- `pkg-…`, `consumer_…`) stored beside the deterministic uuid id, so
-- typed rows can be joined back to app records on hydration. The
-- repository writes app_id on every upsert; when this migration has
-- not been applied yet, the upsert fails once per table, the column
-- is stripped for the rest of the process, and the typed row is still
-- written (the mirror degrades gracefully — see
-- SUPABASE-DATA-LAYER-REPORT.md). Apply this migration BEFORE
-- deploying the data-layer code for full hydration.
--
-- RLS is enabled on record_snapshots with no policy (service-role
-- access only), the same pattern as the other repository tables.

create table if not exists record_snapshots (
  aggregate text not null,
  app_id text not null,
  consumer_id text,
  snapshot jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (aggregate, app_id)
);

create index if not exists record_snapshots_consumer_idx on record_snapshots (consumer_id);
create index if not exists record_snapshots_aggregate_idx on record_snapshots (aggregate);

alter table record_snapshots enable row level security;

-- app_id on every table the repository writes (uuid PKs and text PKs
-- alike, so every row is joinable to its app record).
alter table onboarding_sessions add column if not exists app_id text;
alter table onboarding_profiles add column if not exists app_id text;
alter table onboarding_flags add column if not exists app_id text;
alter table case_manager_tasks add column if not exists app_id text;
alter table onboarding_responses add column if not exists app_id text;
alter table first_look_cards add column if not exists app_id text;
alter table audit_runs add column if not exists app_id text;
alter table credit_reports add column if not exists app_id text;
alter table report_pages add column if not exists app_id text;
alter table report_items add column if not exists app_id text;
alter table account_bureau_values add column if not exists app_id text;
alter table findings add column if not exists app_id text;
alter table finding_exhibits add column if not exists app_id text;
alter table audit_deliverables add column if not exists app_id text;
alter table audit_account_cards add column if not exists app_id text;
alter table confirmation_sets add column if not exists app_id text;
alter table document_packages add column if not exists app_id text;
alter table document_signatures add column if not exists app_id text;
alter table document_mailing_authorizations add column if not exists app_id text;
alter table document_tracking_logs add column if not exists app_id text;
alter table document_response_audits add column if not exists app_id text;
alter table document_escalations add column if not exists app_id text;
alter table consumer_freeze_profiles add column if not exists app_id text;
alter table freeze_legal_assessments add column if not exists app_id text;
alter table freeze_requests add column if not exists app_id text;
alter table freeze_request_documents add column if not exists app_id text;
alter table freeze_submissions add column if not exists app_id text;
alter table freeze_confirmations add column if not exists app_id text;
alter table fraud_alerts add column if not exists app_id text;
alter table identity_protection_modes add column if not exists app_id text;
alter table freeze_lifts add column if not exists app_id text;
alter table freeze_followups add column if not exists app_id text;
alter table consumer_disclosures add column if not exists app_id text;
alter table consumer_authorizations add column if not exists app_id text;
alter table freeze_complaints add column if not exists app_id text;
alter table specialty_agencies add column if not exists app_id text;
alter table agency_relationships add column if not exists app_id text;
alter table staff_members add column if not exists app_id text;
alter table notifications add column if not exists app_id text;
alter table notification_deliveries add column if not exists app_id text;
alter table notification_preferences add column if not exists app_id text;
alter table mail_received_records add column if not exists app_id text;
alter table review_queue add column if not exists app_id text;
alter table review_decisions add column if not exists app_id text;
alter table staff_legal_review_outcomes add column if not exists app_id text;
alter table staff_assignments add column if not exists app_id text;
alter table staff_unmask_events add column if not exists app_id text;
alter table staff_release_settings add column if not exists app_id text;
alter table activity_log add column if not exists app_id text;
