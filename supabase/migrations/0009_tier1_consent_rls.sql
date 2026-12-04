-- MUSE AI — Credit Enforcement OS
-- Migration 0009 — Tier 1 foundation gaps (S0-03, S0-04)
-- ADDITIVE ONLY (Master Prompt I.5, test 19). No table, column, or
-- status is dropped, renamed, or repurposed, and no data is deleted.
-- Two changes:
-- 1. S0-03: the consent ledger's scope column is CHECK-constrained to
--    the 11 I.10 scopes. A row with any other scope cannot be written.
-- 2. S0-04: per-table RLS policies for the anon / authenticated roles.
--    Before this migration only 7 policies existed repo-wide (2 for
--    activity_log, 3 in 0002, 2 in 0006) across 60+ tables, so direct
--    database access was deny-by-default everywhere and role-based
--    enforcement existed nowhere. After it:
--    - a consumer reads / writes ONLY their own rows
--      (auth.uid() = consumer_id; text consumer_id columns compare
--      against auth.uid()::text);
--    - staff roles (case_manager, administrator, compliance_reviewer)
--      may SELECT any row; staff writes go through the server only;
--    - the ai_agent role holds NO policy anywhere: it has no direct
--      database access and acts only through the server, under the
--      per-task minimum scope in lib/foundation/permissions.ts;
--    - freeze_credentials_vault, test_fixtures, and test_runs carry NO
--      policies at all, so no direct database role can read them;
--    - activity_log and freeze_activity_logs are select-only for direct
--      roles (append-only; no update / delete policy).
--    The server keeps using the service role (RLS bypassed by design
--    for the server — see lib/foundation/permissions.ts for why that
--    bypass is acceptable and what compensates for it). Because the
--    service role bypasses RLS in Postgres, these policies cannot
--    change server behaviour; they bind every non-server path (a
--    leaked anon key, a future client-side query, a direct call).
--    Consumer ids mirrored by the server are deterministic uuids
--    derived from the app consumer id (lib/foundation/uuid.ts), not
--    auth.uid() — so these policies are fail-closed until Supabase
--    Auth is provisioned and consumer ids ARE auth uids. That is
--    intentional: a policy that cannot match denies, never grants.

-- --- 1. Consent scope CHECK (S0-03) -----------------------------------
alter table consumer_authorizations add constraint consumer_authorizations_scope_check
  check (scope in (
    'credit_report_upload_and_analysis',
    'identity_document_processing',
    'dispute_document_generation',
    'consumer_signature_on_document',
    'mailing_dispute_package',
    'consumer_disclosure_retrieval',
    'security_freeze_correspondence',
    'external_submission',
    'regulatory_complaint_preparation',
    'regulatory_complaint_submission',
    'ongoing_freeze_monitoring'
  ));

-- --- 2. RLS policies (S0-04) -------------------------------------------
-- Drop the five pre-Tier-1 policies first so the standard set below
-- is the only set on those tables (a policy drop removes no data).
drop policy if exists "consumer read own first look cards" on first_look_cards;
drop policy if exists "consumer read own case manager tasks" on case_manager_tasks;
drop policy if exists "case manager read case manager tasks" on case_manager_tasks;
drop policy if exists "Consumers read their own notification deliveries" on notification_deliveries;
drop policy if exists "Consumers read their own mail received records" on mail_received_records;

-- Staff-select predicate, shared by every table below.
-- (Written out per policy: Postgres has no policy macros.)
create policy onboarding_sessions_t1_consumer_select on onboarding_sessions for select using (auth.uid() = consumer_id);
create policy onboarding_sessions_t1_consumer_insert on onboarding_sessions for insert with check (auth.uid() = consumer_id);
create policy onboarding_sessions_t1_consumer_update on onboarding_sessions for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy onboarding_sessions_t1_consumer_delete on onboarding_sessions for delete using (auth.uid() = consumer_id);
create policy onboarding_sessions_t1_staff_select on onboarding_sessions for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy onboarding_responses_t1_consumer_select on onboarding_responses for select using (auth.uid() = consumer_id);
create policy onboarding_responses_t1_consumer_insert on onboarding_responses for insert with check (auth.uid() = consumer_id);
create policy onboarding_responses_t1_consumer_update on onboarding_responses for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy onboarding_responses_t1_consumer_delete on onboarding_responses for delete using (auth.uid() = consumer_id);
create policy onboarding_responses_t1_staff_select on onboarding_responses for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy onboarding_profiles_t1_consumer_select on onboarding_profiles for select using (auth.uid() = consumer_id);
create policy onboarding_profiles_t1_consumer_insert on onboarding_profiles for insert with check (auth.uid() = consumer_id);
create policy onboarding_profiles_t1_consumer_update on onboarding_profiles for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy onboarding_profiles_t1_consumer_delete on onboarding_profiles for delete using (auth.uid() = consumer_id);
create policy onboarding_profiles_t1_staff_select on onboarding_profiles for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy onboarding_flags_t1_consumer_select on onboarding_flags for select using (auth.uid() = consumer_id);
create policy onboarding_flags_t1_consumer_insert on onboarding_flags for insert with check (auth.uid() = consumer_id);
create policy onboarding_flags_t1_consumer_update on onboarding_flags for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy onboarding_flags_t1_consumer_delete on onboarding_flags for delete using (auth.uid() = consumer_id);
create policy onboarding_flags_t1_staff_select on onboarding_flags for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy credit_reports_t1_consumer_select on credit_reports for select using (auth.uid() = consumer_id);
create policy credit_reports_t1_consumer_insert on credit_reports for insert with check (auth.uid() = consumer_id);
create policy credit_reports_t1_consumer_update on credit_reports for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy credit_reports_t1_consumer_delete on credit_reports for delete using (auth.uid() = consumer_id);
create policy credit_reports_t1_staff_select on credit_reports for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy report_pages_t1_consumer_select on report_pages for select using (auth.uid() = consumer_id);
create policy report_pages_t1_consumer_insert on report_pages for insert with check (auth.uid() = consumer_id);
create policy report_pages_t1_consumer_update on report_pages for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy report_pages_t1_consumer_delete on report_pages for delete using (auth.uid() = consumer_id);
create policy report_pages_t1_staff_select on report_pages for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy report_items_t1_consumer_select on report_items for select using (auth.uid() = consumer_id);
create policy report_items_t1_consumer_insert on report_items for insert with check (auth.uid() = consumer_id);
create policy report_items_t1_consumer_update on report_items for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy report_items_t1_consumer_delete on report_items for delete using (auth.uid() = consumer_id);
create policy report_items_t1_staff_select on report_items for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy account_bureau_values_t1_consumer_select on account_bureau_values for select using (auth.uid() = consumer_id);
create policy account_bureau_values_t1_consumer_insert on account_bureau_values for insert with check (auth.uid() = consumer_id);
create policy account_bureau_values_t1_consumer_update on account_bureau_values for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy account_bureau_values_t1_consumer_delete on account_bureau_values for delete using (auth.uid() = consumer_id);
create policy account_bureau_values_t1_staff_select on account_bureau_values for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy findings_t1_consumer_select on findings for select using (auth.uid() = consumer_id);
create policy findings_t1_consumer_insert on findings for insert with check (auth.uid() = consumer_id);
create policy findings_t1_consumer_update on findings for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy findings_t1_consumer_delete on findings for delete using (auth.uid() = consumer_id);
create policy findings_t1_staff_select on findings for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy finding_exhibits_t1_consumer_select on finding_exhibits for select using (auth.uid() = consumer_id);
create policy finding_exhibits_t1_consumer_insert on finding_exhibits for insert with check (auth.uid() = consumer_id);
create policy finding_exhibits_t1_consumer_update on finding_exhibits for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy finding_exhibits_t1_consumer_delete on finding_exhibits for delete using (auth.uid() = consumer_id);
create policy finding_exhibits_t1_staff_select on finding_exhibits for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy consumer_fact_confirmations_t1_consumer_select on consumer_fact_confirmations for select using (auth.uid() = consumer_id);
create policy consumer_fact_confirmations_t1_consumer_insert on consumer_fact_confirmations for insert with check (auth.uid() = consumer_id);
create policy consumer_fact_confirmations_t1_consumer_update on consumer_fact_confirmations for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy consumer_fact_confirmations_t1_consumer_delete on consumer_fact_confirmations for delete using (auth.uid() = consumer_id);
create policy consumer_fact_confirmations_t1_staff_select on consumer_fact_confirmations for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy dispute_documents_t1_consumer_select on dispute_documents for select using (auth.uid() = consumer_id);
create policy dispute_documents_t1_consumer_insert on dispute_documents for insert with check (auth.uid() = consumer_id);
create policy dispute_documents_t1_consumer_update on dispute_documents for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy dispute_documents_t1_consumer_delete on dispute_documents for delete using (auth.uid() = consumer_id);
create policy dispute_documents_t1_staff_select on dispute_documents for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy dispute_mailings_t1_consumer_select on dispute_mailings for select using (auth.uid() = consumer_id);
create policy dispute_mailings_t1_consumer_insert on dispute_mailings for insert with check (auth.uid() = consumer_id);
create policy dispute_mailings_t1_consumer_update on dispute_mailings for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy dispute_mailings_t1_consumer_delete on dispute_mailings for delete using (auth.uid() = consumer_id);
create policy dispute_mailings_t1_staff_select on dispute_mailings for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy dispute_tracking_log_t1_consumer_select on dispute_tracking_log for select using (auth.uid() = consumer_id);
create policy dispute_tracking_log_t1_consumer_insert on dispute_tracking_log for insert with check (auth.uid() = consumer_id);
create policy dispute_tracking_log_t1_consumer_update on dispute_tracking_log for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy dispute_tracking_log_t1_consumer_delete on dispute_tracking_log for delete using (auth.uid() = consumer_id);
create policy dispute_tracking_log_t1_staff_select on dispute_tracking_log for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy dispute_progress_notes_t1_consumer_select on dispute_progress_notes for select using (auth.uid() = consumer_id);
create policy dispute_progress_notes_t1_consumer_insert on dispute_progress_notes for insert with check (auth.uid() = consumer_id);
create policy dispute_progress_notes_t1_consumer_update on dispute_progress_notes for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy dispute_progress_notes_t1_consumer_delete on dispute_progress_notes for delete using (auth.uid() = consumer_id);
create policy dispute_progress_notes_t1_staff_select on dispute_progress_notes for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy dispute_responses_t1_consumer_select on dispute_responses for select using (auth.uid() = consumer_id);
create policy dispute_responses_t1_consumer_insert on dispute_responses for insert with check (auth.uid() = consumer_id);
create policy dispute_responses_t1_consumer_update on dispute_responses for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy dispute_responses_t1_consumer_delete on dispute_responses for delete using (auth.uid() = consumer_id);
create policy dispute_responses_t1_staff_select on dispute_responses for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy response_audits_t1_consumer_select on response_audits for select using (auth.uid() = consumer_id);
create policy response_audits_t1_consumer_insert on response_audits for insert with check (auth.uid() = consumer_id);
create policy response_audits_t1_consumer_update on response_audits for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy response_audits_t1_consumer_delete on response_audits for delete using (auth.uid() = consumer_id);
create policy response_audits_t1_staff_select on response_audits for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy dispute_escalations_t1_consumer_select on dispute_escalations for select using (auth.uid() = consumer_id);
create policy dispute_escalations_t1_consumer_insert on dispute_escalations for insert with check (auth.uid() = consumer_id);
create policy dispute_escalations_t1_consumer_update on dispute_escalations for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy dispute_escalations_t1_consumer_delete on dispute_escalations for delete using (auth.uid() = consumer_id);
create policy dispute_escalations_t1_staff_select on dispute_escalations for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy knowledge_sources_t1_consumer_select on knowledge_sources for select using (auth.uid() = consumer_id);
create policy knowledge_sources_t1_consumer_insert on knowledge_sources for insert with check (auth.uid() = consumer_id);
create policy knowledge_sources_t1_consumer_update on knowledge_sources for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy knowledge_sources_t1_consumer_delete on knowledge_sources for delete using (auth.uid() = consumer_id);
create policy knowledge_sources_t1_staff_select on knowledge_sources for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy consumer_freeze_profiles_t1_consumer_select on consumer_freeze_profiles for select using (auth.uid() = consumer_id);
create policy consumer_freeze_profiles_t1_consumer_insert on consumer_freeze_profiles for insert with check (auth.uid() = consumer_id);
create policy consumer_freeze_profiles_t1_consumer_update on consumer_freeze_profiles for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy consumer_freeze_profiles_t1_consumer_delete on consumer_freeze_profiles for delete using (auth.uid() = consumer_id);
create policy consumer_freeze_profiles_t1_staff_select on consumer_freeze_profiles for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy consumer_authorizations_t1_consumer_select on consumer_authorizations for select using (auth.uid() = consumer_id);
create policy consumer_authorizations_t1_consumer_insert on consumer_authorizations for insert with check (auth.uid() = consumer_id);
create policy consumer_authorizations_t1_consumer_update on consumer_authorizations for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy consumer_authorizations_t1_consumer_delete on consumer_authorizations for delete using (auth.uid() = consumer_id);
create policy consumer_authorizations_t1_staff_select on consumer_authorizations for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy consumer_disclosures_t1_consumer_select on consumer_disclosures for select using (auth.uid() = consumer_id);
create policy consumer_disclosures_t1_consumer_insert on consumer_disclosures for insert with check (auth.uid() = consumer_id);
create policy consumer_disclosures_t1_consumer_update on consumer_disclosures for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy consumer_disclosures_t1_consumer_delete on consumer_disclosures for delete using (auth.uid() = consumer_id);
create policy consumer_disclosures_t1_staff_select on consumer_disclosures for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy freeze_requests_t1_consumer_select on freeze_requests for select using (auth.uid() = consumer_id);
create policy freeze_requests_t1_consumer_insert on freeze_requests for insert with check (auth.uid() = consumer_id);
create policy freeze_requests_t1_consumer_update on freeze_requests for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy freeze_requests_t1_consumer_delete on freeze_requests for delete using (auth.uid() = consumer_id);
create policy freeze_requests_t1_staff_select on freeze_requests for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy freeze_request_documents_t1_consumer_select on freeze_request_documents for select using (auth.uid() = consumer_id);
create policy freeze_request_documents_t1_consumer_insert on freeze_request_documents for insert with check (auth.uid() = consumer_id);
create policy freeze_request_documents_t1_consumer_update on freeze_request_documents for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy freeze_request_documents_t1_consumer_delete on freeze_request_documents for delete using (auth.uid() = consumer_id);
create policy freeze_request_documents_t1_staff_select on freeze_request_documents for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy freeze_submissions_t1_consumer_select on freeze_submissions for select using (auth.uid() = consumer_id);
create policy freeze_submissions_t1_consumer_insert on freeze_submissions for insert with check (auth.uid() = consumer_id);
create policy freeze_submissions_t1_consumer_update on freeze_submissions for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy freeze_submissions_t1_consumer_delete on freeze_submissions for delete using (auth.uid() = consumer_id);
create policy freeze_submissions_t1_staff_select on freeze_submissions for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy freeze_confirmations_t1_consumer_select on freeze_confirmations for select using (auth.uid() = consumer_id);
create policy freeze_confirmations_t1_consumer_insert on freeze_confirmations for insert with check (auth.uid() = consumer_id);
create policy freeze_confirmations_t1_consumer_update on freeze_confirmations for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy freeze_confirmations_t1_consumer_delete on freeze_confirmations for delete using (auth.uid() = consumer_id);
create policy freeze_confirmations_t1_staff_select on freeze_confirmations for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy freeze_followups_t1_consumer_select on freeze_followups for select using (auth.uid() = consumer_id);
create policy freeze_followups_t1_consumer_insert on freeze_followups for insert with check (auth.uid() = consumer_id);
create policy freeze_followups_t1_consumer_update on freeze_followups for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy freeze_followups_t1_consumer_delete on freeze_followups for delete using (auth.uid() = consumer_id);
create policy freeze_followups_t1_staff_select on freeze_followups for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy freeze_legal_assessments_t1_consumer_select on freeze_legal_assessments for select using (auth.uid() = consumer_id);
create policy freeze_legal_assessments_t1_consumer_insert on freeze_legal_assessments for insert with check (auth.uid() = consumer_id);
create policy freeze_legal_assessments_t1_consumer_update on freeze_legal_assessments for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy freeze_legal_assessments_t1_consumer_delete on freeze_legal_assessments for delete using (auth.uid() = consumer_id);
create policy freeze_legal_assessments_t1_staff_select on freeze_legal_assessments for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy freeze_complaints_t1_consumer_select on freeze_complaints for select using (auth.uid() = consumer_id);
create policy freeze_complaints_t1_consumer_insert on freeze_complaints for insert with check (auth.uid() = consumer_id);
create policy freeze_complaints_t1_consumer_update on freeze_complaints for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy freeze_complaints_t1_consumer_delete on freeze_complaints for delete using (auth.uid() = consumer_id);
create policy freeze_complaints_t1_staff_select on freeze_complaints for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy consumer_signatures_t1_consumer_select on consumer_signatures for select using (auth.uid() = consumer_id);
create policy consumer_signatures_t1_consumer_insert on consumer_signatures for insert with check (auth.uid() = consumer_id);
create policy consumer_signatures_t1_consumer_update on consumer_signatures for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy consumer_signatures_t1_consumer_delete on consumer_signatures for delete using (auth.uid() = consumer_id);
create policy consumer_signatures_t1_staff_select on consumer_signatures for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy notifications_t1_consumer_select on notifications for select using (auth.uid() = consumer_id);
create policy notifications_t1_consumer_insert on notifications for insert with check (auth.uid() = consumer_id);
create policy notifications_t1_consumer_update on notifications for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy notifications_t1_consumer_delete on notifications for delete using (auth.uid() = consumer_id);
create policy notifications_t1_staff_select on notifications for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy notification_preferences_t1_consumer_select on notification_preferences for select using (auth.uid() = consumer_id);
create policy notification_preferences_t1_consumer_insert on notification_preferences for insert with check (auth.uid() = consumer_id);
create policy notification_preferences_t1_consumer_update on notification_preferences for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy notification_preferences_t1_consumer_delete on notification_preferences for delete using (auth.uid() = consumer_id);
create policy notification_preferences_t1_staff_select on notification_preferences for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy next_actions_t1_consumer_select on next_actions for select using (auth.uid() = consumer_id);
create policy next_actions_t1_consumer_insert on next_actions for insert with check (auth.uid() = consumer_id);
create policy next_actions_t1_consumer_update on next_actions for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy next_actions_t1_consumer_delete on next_actions for delete using (auth.uid() = consumer_id);
create policy next_actions_t1_staff_select on next_actions for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy review_queue_t1_consumer_select on review_queue for select using (auth.uid() = consumer_id);
create policy review_queue_t1_consumer_insert on review_queue for insert with check (auth.uid() = consumer_id);
create policy review_queue_t1_consumer_update on review_queue for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy review_queue_t1_consumer_delete on review_queue for delete using (auth.uid() = consumer_id);
create policy review_queue_t1_staff_select on review_queue for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy report_pull_authorizations_t1_consumer_select on report_pull_authorizations for select using (auth.uid() = consumer_id);
create policy report_pull_authorizations_t1_consumer_insert on report_pull_authorizations for insert with check (auth.uid() = consumer_id);
create policy report_pull_authorizations_t1_consumer_update on report_pull_authorizations for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy report_pull_authorizations_t1_consumer_delete on report_pull_authorizations for delete using (auth.uid() = consumer_id);
create policy report_pull_authorizations_t1_staff_select on report_pull_authorizations for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy report_pull_jobs_t1_consumer_select on report_pull_jobs for select using (auth.uid() = consumer_id);
create policy report_pull_jobs_t1_consumer_insert on report_pull_jobs for insert with check (auth.uid() = consumer_id);
create policy report_pull_jobs_t1_consumer_update on report_pull_jobs for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy report_pull_jobs_t1_consumer_delete on report_pull_jobs for delete using (auth.uid() = consumer_id);
create policy report_pull_jobs_t1_staff_select on report_pull_jobs for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy regulatory_complaints_t1_consumer_select on regulatory_complaints for select using (auth.uid() = consumer_id);
create policy regulatory_complaints_t1_consumer_insert on regulatory_complaints for insert with check (auth.uid() = consumer_id);
create policy regulatory_complaints_t1_consumer_update on regulatory_complaints for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy regulatory_complaints_t1_consumer_delete on regulatory_complaints for delete using (auth.uid() = consumer_id);
create policy regulatory_complaints_t1_staff_select on regulatory_complaints for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy first_look_cards_t1_consumer_select on first_look_cards for select using (auth.uid() = consumer_id);
create policy first_look_cards_t1_consumer_insert on first_look_cards for insert with check (auth.uid() = consumer_id);
create policy first_look_cards_t1_consumer_update on first_look_cards for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy first_look_cards_t1_consumer_delete on first_look_cards for delete using (auth.uid() = consumer_id);
create policy first_look_cards_t1_staff_select on first_look_cards for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy case_manager_tasks_t1_consumer_select on case_manager_tasks for select using (auth.uid() = consumer_id);
create policy case_manager_tasks_t1_consumer_insert on case_manager_tasks for insert with check (auth.uid() = consumer_id);
create policy case_manager_tasks_t1_consumer_update on case_manager_tasks for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy case_manager_tasks_t1_consumer_delete on case_manager_tasks for delete using (auth.uid() = consumer_id);
create policy case_manager_tasks_t1_staff_select on case_manager_tasks for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy fraud_alerts_t1_consumer_select on fraud_alerts for select using (auth.uid() = consumer_id);
create policy fraud_alerts_t1_consumer_insert on fraud_alerts for insert with check (auth.uid() = consumer_id);
create policy fraud_alerts_t1_consumer_update on fraud_alerts for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy fraud_alerts_t1_consumer_delete on fraud_alerts for delete using (auth.uid() = consumer_id);
create policy fraud_alerts_t1_staff_select on fraud_alerts for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy identity_protection_modes_t1_consumer_select on identity_protection_modes for select using (auth.uid() = consumer_id);
create policy identity_protection_modes_t1_consumer_insert on identity_protection_modes for insert with check (auth.uid() = consumer_id);
create policy identity_protection_modes_t1_consumer_update on identity_protection_modes for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy identity_protection_modes_t1_consumer_delete on identity_protection_modes for delete using (auth.uid() = consumer_id);
create policy identity_protection_modes_t1_staff_select on identity_protection_modes for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy freeze_lifts_t1_consumer_select on freeze_lifts for select using (auth.uid() = consumer_id);
create policy freeze_lifts_t1_consumer_insert on freeze_lifts for insert with check (auth.uid() = consumer_id);
create policy freeze_lifts_t1_consumer_update on freeze_lifts for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy freeze_lifts_t1_consumer_delete on freeze_lifts for delete using (auth.uid() = consumer_id);
create policy freeze_lifts_t1_staff_select on freeze_lifts for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy freeze_completion_reports_t1_consumer_select on freeze_completion_reports for select using (auth.uid() = consumer_id);
create policy freeze_completion_reports_t1_consumer_insert on freeze_completion_reports for insert with check (auth.uid() = consumer_id);
create policy freeze_completion_reports_t1_consumer_update on freeze_completion_reports for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy freeze_completion_reports_t1_consumer_delete on freeze_completion_reports for delete using (auth.uid() = consumer_id);
create policy freeze_completion_reports_t1_staff_select on freeze_completion_reports for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy notification_deliveries_t1_consumer_select on notification_deliveries for select using (auth.uid() = consumer_id);
create policy notification_deliveries_t1_consumer_insert on notification_deliveries for insert with check (auth.uid() = consumer_id);
create policy notification_deliveries_t1_consumer_update on notification_deliveries for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy notification_deliveries_t1_consumer_delete on notification_deliveries for delete using (auth.uid() = consumer_id);
create policy notification_deliveries_t1_staff_select on notification_deliveries for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy mail_received_records_t1_consumer_select on mail_received_records for select using (auth.uid() = consumer_id);
create policy mail_received_records_t1_consumer_insert on mail_received_records for insert with check (auth.uid() = consumer_id);
create policy mail_received_records_t1_consumer_update on mail_received_records for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy mail_received_records_t1_consumer_delete on mail_received_records for delete using (auth.uid() = consumer_id);
create policy mail_received_records_t1_staff_select on mail_received_records for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy staff_unmask_events_t1_consumer_select on staff_unmask_events for select using (auth.uid() = consumer_id);
create policy staff_unmask_events_t1_consumer_insert on staff_unmask_events for insert with check (auth.uid() = consumer_id);
create policy staff_unmask_events_t1_consumer_update on staff_unmask_events for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy staff_unmask_events_t1_consumer_delete on staff_unmask_events for delete using (auth.uid() = consumer_id);
create policy staff_unmask_events_t1_staff_select on staff_unmask_events for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy staff_input_requests_t1_consumer_select on staff_input_requests for select using (auth.uid() = consumer_id);
create policy staff_input_requests_t1_consumer_insert on staff_input_requests for insert with check (auth.uid() = consumer_id);
create policy staff_input_requests_t1_consumer_update on staff_input_requests for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy staff_input_requests_t1_consumer_delete on staff_input_requests for delete using (auth.uid() = consumer_id);
create policy staff_input_requests_t1_staff_select on staff_input_requests for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy staff_legal_review_outcomes_t1_consumer_select on staff_legal_review_outcomes for select using (auth.uid() = consumer_id);
create policy staff_legal_review_outcomes_t1_consumer_insert on staff_legal_review_outcomes for insert with check (auth.uid() = consumer_id);
create policy staff_legal_review_outcomes_t1_consumer_update on staff_legal_review_outcomes for update using (auth.uid() = consumer_id) with check (auth.uid() = consumer_id);
create policy staff_legal_review_outcomes_t1_consumer_delete on staff_legal_review_outcomes for delete using (auth.uid() = consumer_id);
create policy staff_legal_review_outcomes_t1_staff_select on staff_legal_review_outcomes for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy audit_runs_t1_consumer_select on audit_runs for select using (auth.uid()::text = consumer_id);
create policy audit_runs_t1_consumer_insert on audit_runs for insert with check (auth.uid()::text = consumer_id);
create policy audit_runs_t1_consumer_update on audit_runs for update using (auth.uid()::text = consumer_id) with check (auth.uid()::text = consumer_id);
create policy audit_runs_t1_consumer_delete on audit_runs for delete using (auth.uid()::text = consumer_id);
create policy audit_runs_t1_staff_select on audit_runs for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy confirmation_sets_t1_consumer_select on confirmation_sets for select using (auth.uid()::text = consumer_id);
create policy confirmation_sets_t1_consumer_insert on confirmation_sets for insert with check (auth.uid()::text = consumer_id);
create policy confirmation_sets_t1_consumer_update on confirmation_sets for update using (auth.uid()::text = consumer_id) with check (auth.uid()::text = consumer_id);
create policy confirmation_sets_t1_consumer_delete on confirmation_sets for delete using (auth.uid()::text = consumer_id);
create policy confirmation_sets_t1_staff_select on confirmation_sets for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy document_packages_t1_consumer_select on document_packages for select using (auth.uid()::text = consumer_id);
create policy document_packages_t1_consumer_insert on document_packages for insert with check (auth.uid()::text = consumer_id);
create policy document_packages_t1_consumer_update on document_packages for update using (auth.uid()::text = consumer_id) with check (auth.uid()::text = consumer_id);
create policy document_packages_t1_consumer_delete on document_packages for delete using (auth.uid()::text = consumer_id);
create policy document_packages_t1_staff_select on document_packages for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy document_signatures_t1_consumer_select on document_signatures for select using (auth.uid()::text = consumer_id);
create policy document_signatures_t1_consumer_insert on document_signatures for insert with check (auth.uid()::text = consumer_id);
create policy document_signatures_t1_consumer_update on document_signatures for update using (auth.uid()::text = consumer_id) with check (auth.uid()::text = consumer_id);
create policy document_signatures_t1_consumer_delete on document_signatures for delete using (auth.uid()::text = consumer_id);
create policy document_signatures_t1_staff_select on document_signatures for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy document_mailing_authorizations_t1_consumer_select on document_mailing_authorizations for select using (auth.uid()::text = consumer_id);
create policy document_mailing_authorizations_t1_consumer_insert on document_mailing_authorizations for insert with check (auth.uid()::text = consumer_id);
create policy document_mailing_authorizations_t1_consumer_update on document_mailing_authorizations for update using (auth.uid()::text = consumer_id) with check (auth.uid()::text = consumer_id);
create policy document_mailing_authorizations_t1_consumer_delete on document_mailing_authorizations for delete using (auth.uid()::text = consumer_id);
create policy document_mailing_authorizations_t1_staff_select on document_mailing_authorizations for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

create policy document_tracking_logs_t1_consumer_select on document_tracking_logs for select using (auth.uid()::text = consumer_id);
create policy document_tracking_logs_t1_consumer_insert on document_tracking_logs for insert with check (auth.uid()::text = consumer_id);
create policy document_tracking_logs_t1_consumer_update on document_tracking_logs for update using (auth.uid()::text = consumer_id) with check (auth.uid()::text = consumer_id);
create policy document_tracking_logs_t1_consumer_delete on document_tracking_logs for delete using (auth.uid()::text = consumer_id);
create policy document_tracking_logs_t1_staff_select on document_tracking_logs for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

-- Append-only logs: select-only for direct roles (no update / delete).
-- activity_log keeps its Session 0 insert policy; freeze_activity_logs
-- has none — the server writes it through the service role.
create policy activity_log_t1_consumer_select on activity_log for select using (auth.uid() = consumer_id);
create policy activity_log_t1_staff_select on activity_log for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));
create policy freeze_activity_logs_t1_consumer_select on freeze_activity_logs for select using (auth.uid() = consumer_id);
create policy freeze_activity_logs_t1_staff_select on freeze_activity_logs for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

-- Whole-aggregate snapshots: the server writes them; direct roles read only.
create policy record_snapshots_t1_consumer_select on record_snapshots for select using (auth.uid()::text = consumer_id);
create policy record_snapshots_t1_staff_select on record_snapshots for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

-- Reference data: readable by any authenticated role, writable only via the server.
create policy legal_authorities_t1_authenticated_select on legal_authorities for select to authenticated using (true);
create policy specialty_agencies_t1_authenticated_select on specialty_agencies for select to authenticated using (true);
create policy agency_relationships_t1_authenticated_select on agency_relationships for select to authenticated using (true);
create policy agency_verification_history_t1_authenticated_select on agency_verification_history for select to authenticated using (true);

-- Staff-owned records with no consumer link: staff read only, via the server for writes.
create policy audit_deliverables_t1_staff_select on audit_deliverables for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));
create policy audit_account_cards_t1_staff_select on audit_account_cards for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));
create policy document_response_audits_t1_staff_select on document_response_audits for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));
create policy document_escalations_t1_staff_select on document_escalations for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));
create policy review_decisions_t1_staff_select on review_decisions for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));
create policy staff_members_t1_staff_select on staff_members for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));
create policy staff_assignments_t1_staff_select on staff_assignments for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));
create policy staff_release_settings_t1_staff_select on staff_release_settings for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'));

-- Deliberately NO policy on these tables: no direct database role may
-- read them at all. freeze_credentials_vault holds vault references
-- only and is server-only; test_fixtures / test_runs must never leak
-- into a consumer account or a production count (VIII.4).
--   freeze_credentials_vault, test_fixtures, test_runs
