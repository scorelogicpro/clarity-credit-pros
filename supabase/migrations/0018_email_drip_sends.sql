-- 0018 — "45 Days of Clarity Credit Pros" drip ledger (2026-11-23).
--
-- NOT APPLIED — live schema application needs the owner's go-ahead.
-- Apply in the Supabase SQL Editor, then verify with:
--   select count(*) from email_drip_sends;
--
-- One row per (consumer, campaign, day) email actually accepted by
-- SMTP. The daily cron reads it on hydration so a cron retry, a
-- manual flush, or a restart never sends the same day twice.
-- Until applied, the mirror disables itself for the table and the
-- ledger is in-memory only (one send per process per day still).

create table if not exists email_drip_sends (
  id uuid primary key default gen_random_uuid(),
  app_id text not null unique,           -- "<consumerId>:<campaign>:<day>"
  consumer_id uuid,
  campaign text not null,
  day integer not null check (day between 1 and 365),
  sent_on date not null,                 -- America/Chicago calendar date
  created_at timestamptz not null default now()
);

create index if not exists email_drip_sends_consumer_idx
  on email_drip_sends (consumer_id, campaign);

alter table email_drip_sends enable row level security;
