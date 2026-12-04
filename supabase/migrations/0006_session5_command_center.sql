-- Migration 0006 — Session 5: Command Center and notifications.
-- Additive only. The notifications, notification_preferences, and
-- next_actions tables were created in 0001; this migration extends
-- them and adds the mail-received marker table. No Session 0–4
-- column is altered or dropped. Master Prompt I.11, VI.5, VI.7.
--
-- CORRECTION (2026-11-18, before first successful apply): the original
-- file declared `consumer_id ... references consumers(id)` on the two
-- tables below. No `consumers` table exists — not in the I.6 table list
-- (47 tables), not in migration 0001, nowhere in the repo. Identity in
-- this system is a bare `consumer_id` uuid (auth.uid()), the same
-- pattern every other table uses. The FKs were removed so the migration
-- applies; nothing was ever created from the original text (its first
-- run failed on that FK in Supabase with 42P01), so no live database
-- needs a repair migration.

-- Notification deliveries (one row per channel attempt per message).
-- delivery_status is recorded as the provider's own status:
-- providers are NOT_CONFIGURED, so text/email attempts are recorded
-- as "not_sent_provider_not_configured", never as "sent".
create table if not exists notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  notification_id uuid not null references notifications(id) on delete cascade,
  channel text not null check (channel in ('text', 'email', 'portal')),
  status text not null,
  reason text,
  created_at timestamptz not null default now()
);
create index if not exists notification_deliveries_notification_id_idx
  on notification_deliveries (notification_id);

-- Extend the 0001 notifications table with the stored content.
alter table notifications
  add column if not exists event_key text,
  add column if not exists body text,
  add column if not exists preview text,
  add column if not exists link text,
  add column if not exists trigger_record text,
  add column if not exists digest boolean not null default false;
create unique index if not exists notifications_event_key_idx
  on notifications (consumer_id, event_key) where event_key is not null;

-- Extend the 0001 notification_preferences table.
alter table notification_preferences
  add column if not exists channel text not null default 'unknown'
    check (channel in ('text', 'email', 'both', 'portal', 'unknown')),
  add column if not exists digest boolean not null default false,
  add column if not exists quiet_hours_start text not null default '21:00',
  add column if not exists quiet_hours_end text not null default '08:00',
  add column if not exists timezone text not null default 'America/Chicago',
  add column if not exists text_consent_revoked_at timestamptz,
  add column if not exists email_unsubscribed_at timestamptz;

-- Extend the 0001 next_actions table (the single next best action).
alter table next_actions
  add column if not exists state integer,
  add column if not exists reason text,
  add column if not exists link text,
  add column if not exists estimated_minutes integer,
  add column if not exists resolved_at timestamptz;

-- Mail-received markers (VI.5 state 2): the consumer records that a
-- response or letter arrived in the mail; the marker resolves when a
-- response is recorded afterwards or the consumer marks it uploaded.
create table if not exists mail_received_records (
  id uuid primary key default gen_random_uuid(),
  consumer_id uuid not null,
  bureau text,
  description text,
  received_at timestamptz not null default now(),
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists mail_received_records_consumer_idx
  on mail_received_records (consumer_id, resolved_at);

-- Row level security: a consumer reads only their own rows.
alter table notification_deliveries enable row level security;
alter table mail_received_records enable row level security;

-- E-08 (P2): existence guards, so a re-run of this migration does
-- not fail on the two policies below. Same pattern as 0009, which
-- drops the policies it replaces first (`drop policy if exists` is
-- not a forbidden migration token — see FORBIDDEN_MIGRATION_TOKENS).
drop policy if exists "Consumers read their own notification deliveries"
  on notification_deliveries;

create policy "Consumers read their own notification deliveries"
  on notification_deliveries for select
  using (consumer_id = (auth.uid()::uuid));

drop policy if exists "Consumers read their own mail received records"
  on mail_received_records;

create policy "Consumers read their own mail received records"
  on mail_received_records for select
  using (consumer_id = (auth.uid()::uuid));
