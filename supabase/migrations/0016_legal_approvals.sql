-- 0016_legal_approvals — Forced Phase 1 (f), CR-01 counsel gate.
--
-- The paid-enrollment gate (lib/billing/enrollment-gate.ts) allows
-- paid enrollment (the 3-day trial start, which converts to
-- $49/month) ONLY when BOTH hold: the PAID_ENROLLMENT_ENABLED
-- feature flag is on, AND a legal_approvals row exists with the
-- counsel approval's name, firm, and date all populated. This
-- table is that record. The approver name, firm, and date are
-- supplied by the owner from counsel's actual approval — never
-- invented, never seeded here. No seed row is inserted by this
-- migration: an empty table means "not approved", which is the
-- fail-closed default.
--
-- OWNER GO-AHEAD REQUIRED: do NOT apply this migration to live
-- Supabase without the owner's explicit yes (standing rule: no
-- live schema application from an agent run). It is additive
-- only: one guarded CREATE TABLE plus RLS enable.
--
-- Numbering: 0015 is reserved for the two-person-release SQL
-- alignment (see 0014's note), so this is 0016.
--
-- CROA, 15 U.S.C. § 1679b(b): no fee is charged before the
-- services are fully performed. The gate enforces that no paid
-- enrollment can start until counsel has approved the exact
-- arrangement (3-day free trial + $49/month, no setup fee) and
-- the approval is recorded here.

create table if not exists legal_approvals (
  id uuid primary key default gen_random_uuid(),
  -- Scope of the approval, e.g. "billing:dispute-plan:monthly".
  -- The gate reads the latest row for this scope.
  scope text not null default 'billing:dispute-plan:monthly',
  -- Counsel approver's name, as supplied by the owner.
  name text not null,
  -- Counsel's firm, as supplied by the owner.
  firm text not null,
  -- Date counsel approved, as supplied by the owner.
  approved_date date not null,
  created_at timestamptz not null default now()
);

alter table legal_approvals enable row level security;
