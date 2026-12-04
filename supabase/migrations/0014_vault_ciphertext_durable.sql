-- 0014 — durable vault ciphertext in Postgres (P2-6 / audit E-04, 2026-11-21).
--
-- Until this migration the vault kept ciphertext in the in-memory map
-- only (lib/foundation/vault.ts): only the opaque reference was
-- mirrored to `freeze_credentials_vault`, so every secret died on a
-- process restart and the first document-render / submission job
-- needing a stored secret after a restart would fail with
-- "No vault secret for reference …". This table is the durable home
-- for the ciphertext.
--
--   vault_secrets
--     id           deterministic uuid (uuidFor("vault_secrets", ref))
--     app_id       the opaque vault reference (join key, as on every
--                  repository-written table since 0008)
--     consumer_id  uuid (consumerUuid of the app-level consumer id)
--     vault_ref    the opaque reference, UNIQUE — the live probe
--                  upserts one stable probe row against it, and a
--                  re-store of the same reference overwrites rather
--                  than appending
--     kind         one of the five VaultItemKind values (CHECK)
--     payload      the AES-256-GCM ciphertext in the vault's `v1.…`
--                  form (iv + auth tag + ciphertext, base64). The
--                  encryption key is NEVER stored here, in any other
--                  table, or in the repo — it comes from the
--                  VAULT_ENCRYPTION_KEY server environment variable
--                  only, exactly as before.
--     created_at   timestamptz, so the hydration loader's
--                  `selectAll(table, "created_at")` ordering works
--                  (the 0011/0013 defect class).
--
-- The `freeze_credentials_vault` mirror is unchanged: it keeps
-- holding the reference only, and its rows stay valid. No RLS
-- policies are added for this table, by design — the same as
-- `freeze_credentials_vault` (see 0009): the server reaches it only
-- through the service-role client, and no anon / authenticated /
-- ai_agent role may read ciphertext at all.
--
-- NOTE — migration numbering: the P1 repair report earmarked "a
-- future migration (0014)" for aligning the two-person-release SQL
-- default in 0007 (`two_person_release_enabled … default false`)
-- with the code default ON. This vault table takes 0014 instead, so
-- that alignment becomes migration 0015.
--
-- ADDITIVE ONLY: one guarded CREATE TABLE and one guarded RLS
-- enable. No table, column, or status is dropped, renamed, or
-- repurposed, and no data is deleted. Not applied to live Supabase
-- in this round — it ships in the repo like 0011–0013.

create table if not exists vault_secrets (
  id uuid primary key default gen_random_uuid(),
  app_id text,
  consumer_id uuid not null,
  vault_ref text not null unique,
  kind text not null check (kind in ('ssn', 'identity_document', 'agency_pin', 'portal_credential', 'provider_token')),
  payload text not null,
  created_at timestamptz not null default now()
);

alter table vault_secrets enable row level security;
