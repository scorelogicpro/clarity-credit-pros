-- 0017 — real staff accounts (Phase 2, item 5, 2026-11-21).
--
-- NOT APPLIED — live schema application needs the owner's
-- go-ahead. Apply in the Supabase SQL Editor, then verify with:
--   select count(*) from staff_accounts;
-- (0 rows until the owner provisions the first account with
-- scripts/provision-staff.mjs.)
--
-- NOTE: renumbered 0017 at merge — the file was written as 0016,
-- but 0016 was taken by the legal_approvals migration (Forced
-- Phase 1 (f)). 0015 stays reserved for the two-person-release
-- alignment migration. Numbers stay unique and ordered.
--
--   staff_accounts
--     id             uuid primary key — the staff member id the
--                    console logs under; the app generates the
--                    same uuid, so the app and the table agree.
--     email          unique, lowercase — the sign-in name. One
--                    account per staff member; no shared logins.
--     name           display name.
--     role           case_manager | compliance_reviewer |
--                    administrator (the same three staff roles as
--                    staff_members).
--     password_hash  scrypt:<salt-hex>:<hash-hex> — scrypt
--                    N=16384, r=8, p=1, 64-byte key, the same
--                    format lib/staff/accounts.ts writes and
--                    verifies. The plaintext password is NEVER
--                    stored anywhere.
--     app_id         text — the account id again, so typed rows
--                    join back to app records on hydration (the
--                    0008 convention).
--     created_at     timestamptz, so the hydration loader's
--                    selectAll ordering works (the 0011/0013
--                    defect class).
--
-- Sessions are NOT a table: staff sessions live in memory for 12
-- hours (staff_session cookie, HttpOnly) — a server restart signs
-- everyone out, which is the safe failure. The four synthetic
-- test identities in staff_members stay as they are; they are not
-- accounts and can never sign in.
--
-- RLS is enabled with no policies: only the service-role key
-- (which the provision script uses) can read or write this table.
-- The anon key sees nothing — staff sign-in runs server-side only.

create table if not exists staff_accounts (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  role text not null check (role in ('case_manager', 'compliance_reviewer', 'administrator')),
  password_hash text not null,
  app_id text,
  created_at timestamptz not null default now()
);

create index if not exists staff_accounts_email_idx
  on staff_accounts (email);

alter table staff_accounts enable row level security;
