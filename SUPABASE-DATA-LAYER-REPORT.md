# Supabase Data-Layer Swap — Report

**Date:** 2026-11-18 (evening)
**Scope:** Post-spec go-live work. The Master Build Prompt's 8 sessions are complete; this step makes the live app persist data in Postgres (Supabase project `wzdxomjbwkjivtcmbggg`) instead of memory only.
**Status:** Built, verified locally (214/214 tests, tsc clean, build 56/56), and **pushed** — snapshot `9b3b75a60ca10e1540467be628ac5084662308fe`, 210 text files. Migration 0008 applied to the live Supabase project before the push. (Correction: this report originally said "Not pushed"; that was true at build time and was corrected after the push.)
**Local commit:** `c373579` ("Supabase data-layer swap: persist all stores to Postgres with in-memory fallback; migration 0008 (record_snapshots + app_id); state-aware status notes").

## What was swapped

Every in-memory store now mirrors to Postgres and hydrates from it on first use. The in-memory store stays the live, authoritative copy in the process; Postgres is the durable copy. Same interfaces, same behaviour when Supabase is unavailable.

| Store | Typed tables mirrored | Snapshot aggregate |
|---|---|---|
| Onboarding | onboarding_sessions, onboarding_profiles, onboarding_flags, case_manager_tasks, onboarding_responses, first_look_cards | onboarding_sessions |
| Audit | audit_runs, credit_reports, report_pages, report_items, account_bureau_values, findings, finding_exhibits, audit_deliverables, audit_account_cards | audit_runs |
| Documents | confirmation_sets, document_packages, document_signatures, document_mailing_authorizations, document_tracking_logs, document_response_audits, document_escalations | document_packages |
| Freeze | consumer_freeze_profiles, freeze_legal_assessments, freeze_requests, freeze_request_documents, freeze_submissions, freeze_confirmations, fraud_alerts, identity_protection_modes, freeze_lifts, freeze_followups, consumer_disclosures, consumer_authorizations, freeze_complaints | freeze_requests (+ submissions/confirmations) |
| Command Center | notifications, notification_deliveries, notification_preferences, mail_received_records | notifications |
| Staff | review_queue, review_decisions, staff_legal_review_outcomes, staff_assignments, staff_unmask_events, staff_release_settings | (typed only) |
| Activity logs (all four) | activity_log (append-only: writes only, never update/delete) | activity_log (whole-log snapshot per log name) |

**New modules**

- `lib/integrations/supabase-client.ts` — server-only client (service-role key, created only when `NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` are present and `typeof window === "undefined"`). Serialized fire-and-forget mirror queue (parent rows write before children), 15 s per-operation timeout, failures recorded as diagnostics (capped at 50) and never thrown into stores. Missing-table (42P01 / "Could not find the table") disables that table for the process after one diagnostic. `mirrorUpsert`, `mirrorDelete`, `mirrorSnapshot`, `flushPendingMirrors`, `suspendMirror`/`resumeMirror` (fixture seeding), `getPersistenceMode()` (`"postgres" | "memory"`), `getRepositoryDiagnostics()`, test seams `__setRepositoryAdapterForTests` / `__resetRepositoryForTests`.
- `lib/foundation/uuid.ts` — deterministic UUID v5 (stdlib crypto only), namespace `7e37ede7-7a08-47db-94f3-24168b1288e1`. `uuidFor(table, appId)` maps non-uuid app ids (`sess_…`, `freq-00000001`, `staff-cm-1`, agency slugs) to uuid PK columns.
- `lib/integrations/activity-log.ts` — shared activity-log mirror. Row id = uuidv5 of `"<log>:<entry id>"`; `app_id` stores the same string so hydration can route each row to its log. Also mirrors the whole log as a `record_snapshots` row (see "Defect found" below).
- `lib/integrations/hydration.ts` — `ensureHydrated()` (once per process, 60 s retry cooldown on failure, **never rejects**). Phases: seed directory → typed rows in dependency order → `record_snapshots` last → finalize audit/documents → activity_log routing + chain verification → freeze counter reseed. Per-table load failures record a diagnostic and continue.
- `lib/integrations/status.ts` — **fixed (in scope):** notes were static strings that still read "Awaiting Integration — no Supabase project credentials on file" when the state was CONFIGURED_UNVERIFIED. Each note now reflects the actual state. `/api/status` also returns a `persistence` block (`{mode, mirrorErrors, lastError}`).

**Wiring**

- `await ensureHydrated();` is the first statement of 59 async handlers across 44 files under `app/api/`. `/api/health` (sync) and `/api/status` (sync, must stay fast and dependency-free) are deliberately excluded.
- Routes that mutate sessions directly now call `saveSession`: `app/api/onboarding/step/route.ts`, `app/api/onboarding/upload/route.ts`, `app/api/onboarding/first-look/route.ts`.
- `buildScenario()` (command-center fixtures) wraps its seeding in `suspendMirror()` / `resumeMirror()` so synthetic data never reaches Postgres.
- Freeze counter reseed: `__advanceCounterForHydration(minimum)` added to 9 files — counter-based ids (`freq-…`, `fsub-…`, `fconf-…`, `falert-…`, `disc-…`, `fcomp-…`, `flift-…`, `ipm-…`, `elig-…`) would otherwise collide with hydrated records after a restart.

**Migration 0008** — `supabase/migrations/0008_supabase_data_layer.sql` (additive only; `MIGRATIONS` log entry added; the two tests that hardcoded "7 migrations" now expect 8). Creates `record_snapshots` (`aggregate`, `app_id`, `consumer_id`, `snapshot jsonb`, `updated_at`, PK `(aggregate, app_id)`, RLS on) and adds a nullable `app_id text` column to all 49 tables the repository writes.

## Why snapshots exist

The app's ids are not uuids, and several fields have no typed column home (session upload records, document consumer profiles, freeze letter text, notification consent source, …). The snapshot is the complete-fidelity copy hydration rebuilds from; typed rows are the queryable mirror and the fallback. Typed rows written before 0008 lack `app_id` and cannot be rejoined for uuid-PK tables; text-PK tables (audit_runs, confirmation_sets, document_packages, …) can still rebuild from typed rows because their id IS the app id.

## What still falls back to memory, and when

- **Supabase unconfigured (no env vars):** the client module reports unavailable; the app runs exactly as before — in-memory only. `getPersistenceMode()` returns `"memory"`.
- **Supabase configured but unreachable / erroring:** every mirror failure is caught, recorded as a diagnostic, and swallowed — the in-memory store stays authoritative and the request succeeds. `ensureHydrated()` never rejects; a Supabase outage leaves the app working in memory.
- **Migration 0008 not yet applied:** the first upsert per table fails with "column app_id does not exist"; the column is stripped for that table and the row is retried once without it. Typed rows still write; snapshots fail once per table with a diagnostic and that table's snapshots are disabled for the process. Hydration recovers only what typed rows can rebuild (see above). **This is the degraded state the live service will be in until 0008 is applied.**
- **Missing table (42P01):** that table is disabled for the process after one diagnostic; the rest of the mirror continues.

## What this does NOT yet do

- **Supabase Storage is unused** — uploaded report file bytes stay session-only (in-memory extraction), same as before.
- **Supabase Auth is unused** — no Supabase Auth users; the app's own session/consent model is unchanged.
- **The vault is still LOCAL-ONLY** — `VAULT_ENCRYPTION_KEY` is set on Render and `/api/status` reports the vault CONFIGURED_UNVERIFIED, but no live encryption has run and no vault-backed data is written to Postgres. `freeze_credentials_vault` is never written.
- **No providers changed** — Stripe, LetterStream, Anthropic, email/SMS remain NOT_CONFIGURED. Paid enrollment stays OFF (CR-01).
- **Tables deliberately never written** (no app writer exists): `consumer_fact_confirmations` (card answers don't map onto its enum without interpretation; answers live in `confirmation_sets.cards` jsonb), the Session 0 `dispute_*` tables (superseded by the Session 3 run-level tables), `freeze_activity_logs` (the engine log goes to the shared `activity_log`), `freeze_completion_reports` (generated on read), `staff_input_requests` (an input request creates a confirmation card + a staff log entry; no record exists in the app), `legal_authorities`, `knowledge_sources`, `report_pull_authorizations`, `report_pull_jobs`, `regulatory_complaints`, `test_fixtures`, `test_runs`, `next_actions` (computed on read from stored records — the single source of truth).

## Defects found and fixed during this build

1. **Route hydration script broke `app/api/command-center/preferences/route.ts`:** the `ensureHydrated` import was inserted inside a multi-line import block (syntax error, tsc failed). Fixed by moving the import after the complete import block. The other 43 route files were verified fine.
2. **Activity-log chain broke on hydration when the consumer had no profile row** (found by the new tests): the entry hash covers the consumer APP id, but the typed row stores only the consumer uuid, and hydration resolves it back through the onboarding-profile index. An entry whose consumer has no profile row came back with `consumerId null` and failed chain verification. Fix: each log is now also mirrored as a whole-log `record_snapshots` row (aggregate `activity_log`, app_id = the log name) holding the exact entries; hydration applies the snapshot over the typed reconstruction, appending any typed rows the snapshot doesn't cover (e.g. a snapshot write failed once) so nothing is lost either way. Typed rows remain the fallback when no snapshot exists (tested).

## Verification (all local, no credentials, no live database)

- `npx tsc --noEmit` — clean.
- `npm test` — **214/214 pass** (194 prior + 20 new in `tests/supabase-data-layer.test.ts`: uuidv5 determinism/version/variant; client null when unconfigured; status notes state-aware; onboarding/audit/freeze mirror + hydration round-trips; freeze counter reseed — a new request after hydration never reuses `freq-00000001`; activity-log snapshot + typed fallback + chain verification; failing adapter never breaks the store; `ensureHydrated` never rejects on outage; missing-`app_id` strip-and-retry; fixture suspension keeps synthetic data out of Postgres). The fake adapter is an in-memory Map-backed `RepositoryAdapter` injected via `__setRepositoryAdapterForTests`.
- `npm run build` — compiled successfully, **56/56 pages**.
- No secrets in the diff (scanned; the service-role key and Supabase URL are never hardcoded, printed, or committed — the client reads them from env only).

## What must still happen on the live service after deploy

1. **Apply migration 0008 FIRST** (`supabase/migrations/0008_supabase_data_layer.sql`, in the Supabase SQL Editor, same as 0006/0007). Until it is applied, the deployed code runs in the degraded state above: typed rows write, snapshots fail once per table, and hydration recovers only what typed rows can rebuild. Applying it after deploy is safe (additive only) but data written before it is applied will lack `app_id` on uuid-PK rows and will not be rejoined on hydration — apply it before the redeploy.
2. **Nothing to change in env** — `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `VAULT_ENCRYPTION_KEY` are already set on Render. Just redeploy.
3. **Verify after deploy:** `/api/health` 200; `/api/status` shows Supabase CONFIGURED_UNVERIFIED and a `persistence` block with mode `"postgres"`; the Supabase dashboard shows rows appearing in `onboarding_sessions` / `record_snapshots` after a real signup/onboarding run; a restart followed by a repeat visit still shows the same session data (hydration working).

## Files changed (74)

- New: `lib/foundation/uuid.ts`, `lib/integrations/supabase-client.ts`, `lib/integrations/activity-log.ts`, `lib/integrations/hydration.ts`, `supabase/migrations/0008_supabase_data_layer.sql`, `tests/supabase-data-layer.test.ts`, this report.
- Modified: 6 stores (`lib/onboarding/store.ts`, `lib/audit/store.ts`, `lib/documents/store.ts`, `lib/freeze/store.ts`, `lib/command-center/store.ts`, `lib/staff/store.ts`), 2 engines (`lib/documents/engine.ts`, `lib/freeze/engine.ts`), `lib/integrations/status.ts`, `lib/foundation/migrations.ts`, `app/api/status/route.ts`, 44 route files (hydration call), `lib/command-center/fixtures.ts`, 9 freeze engine files (counter reseed), `tests/session1.test.ts`, `tests/session6.test.ts` (migration count 7 → 8).
