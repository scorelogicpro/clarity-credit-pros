# Page-audit fix B — ops / staff / identity pages

**Date:** 2026-11-19 ~21:35–21:55 CST · **Repo:** `~/workspace/muse-ai-credit-enforcement-os/`
**Source audit:** `PAGE-AUDIT-REPORT.md` (19 pages, 71 findings). This pass covers every
finding on the ops/staff/identity pages: command-center, tracking, regulatory,
consents-settings, messages, status, staff, audit, identity-protection — plus the live
persistence mirror errors. All other audit findings (homepage, pricing, FAQ,
cancellation, terms, privacy, onboarding, documents, game-plan) belong to a parallel
fix build in the same tree and are NOT in this commit.

**Verification (combined tree, after all three sub-builds landed):**
`npm test` **1009/1009 pass** (baseline 872 at start; +104 new tests in this pass, the
rest from the parallel build). `npx tsc --noEmit`: **zero errors in this pass's files** —
2 errors remain, both in the parallel build's in-flight documents work
(`lib/documents/mailing.ts:333` mail-class `via` type; `lib/staff/cases.ts:131`, a
downstream effect of the same type change). `npm run build` therefore **fails in the
combined tree on that same mailing.ts error** — not on any file in this commit. Secret
scan of this pass's diff: clean (no credential patterns, no real names; the only
"Alex Morgan" hit is a test asserting the name is absent from the page).

## Blockers — all fixed

### 1. Staff console has no auth — INTERIM READ-ONLY CONTROL (most serious)
Real staff auth is still outstanding (needs real staff accounts — none invented).
Until it exists the console is read-only:
- New `lib/staff/auth.ts`: `requireAuthenticatedStaffSession()` — always throws until
  real sign-in is built. Single wiring point: real auth replaces this function and
  the `staffSignedIn` flag in `app/staff/page.tsx`.
- Server-side: every mutating `/api/staff/*` endpoint returns **403 before any
  validation or mutation** — POST decisions, messages, admin, compliance (CROA
  recording and export), and unmask (blocked because it exposes unmasked PII).
  Read-only GETs (queues, case, consumers, review, compliance, admin,
  consumer-screen, messages) still return 200.
- UI: picker relabeled **"Test identities — real staff sign-in not yet built"**;
  every mutating action disabled (assign / release finding / release document /
  reject / resolve / hold / request-input / send reply / record correction /
  re-draft / export), with the note below the picker.
- Exact interim-control wording (identical in UI, API 403s, and code comments):
  > "Staff actions are disabled — real staff sign-in has not been built yet, so
  > nobody is signed in as a staff member. The names in the picker are test
  > identities, not logins."
- Residual: the control is enforced at the API boundary and the UI. Direct
  in-process calls to `lib/staff/*` functions (used by existing session/tier tests)
  still work — intentional so existing tests pass, but the control is only as
  strong as the route boundary.

### 2. Identity Protection ran on hardcoded synthetic "Alex Morgan"
- The `SYNTHETIC_PROFILE` and `synthetic-consumer-1` are gone from
  `app/identity-protection/page.tsx` (0 matches). The page takes `?session=`,
  loads the profile via `GET /api/onboarding/session`, shows the consumer's name,
  and opens the mode from that session's contact/goal (same mapping as the
  server-side auto-open in `lib/onboarding/identity-mode.ts`). With no session it
  shows "Open this from your onboarding session — no profile is loaded here" and
  the Open button is disabled; with a session whose `identity_theft` flag is false,
  Open is disabled with an explanation. Session wiring proved feasible, so no
  test-page label was needed. Note: the page sends `ssnLastFour: null` because the
  session endpoint returns it masked (`•••-••-1234`); the mode open doesn't need it.

### 3. Audit page stored real audits under shared fake id "ui-consumer"
- The page now sends `{ reports, persist: false }` (no consumerId) and says on the
  page: "This audit is not saved — run it from your onboarding session to keep it."
- The route (`app/api/audit/run/route.ts`): `persist: false` runs the same engine
  under a per-run ephemeral id (`page-run-<uuid>`), opens **no tracking log**,
  records nothing on a session, returns `persisted: false` plus the grouped cards
  inline. The literal `consumerId: "ui-consumer"` is refused with 400 on the
  persisted path. The `{sessionId}` path and the consumerId path are unchanged in
  behavior and response shape; the documents demo path
  (`consumerId: "synthetic-consumer"`) is unaffected.
- `app/api/staff/consumers/route.ts` now filters `page-run-…` ids so unsaved page
  runs never appear as "Unknown consumer" in the staff console.
- Residual: page-run audits are "in-memory only", not zero-storage. The engine
  (`lib/audit/engine.ts`, outside this pass's scope) calls `saveAudit(run)`
  unconditionally, so a page run still lands in the engine's in-memory map and in
  the Supabase mirror when configured. What the route split guarantees: no shared
  fake id, no tracking log, no session record, no consumer-list entry. Full
  non-persistence needs a `persist` flag threaded through `lib/audit/engine.ts`.

### 4. § 1681c-2 eligibility was four bare checkboxes with no evidence
- Full evidence requirement (no fallback): the model did not support evidence, so
  a minimal field was added — `elementEvidence: Record<key, string | null>` on
  `IdentityProtectionMode` (`lib/freeze/types.ts`, one optional field + type).
  `canDraftBlockRequest` / `updateIdentityTheftElements` now require checkbox
  **and** non-empty evidence per element; a tick without evidence is refused
  server-side (element stays false, response `note` names it); clearing evidence
  unchecks the element; whitespace-only evidence doesn't count.
- The page labels each box "I confirm I have: …", has an evidence input per
  element (checkbox disabled until evidence is typed), and warns "Ticking a box
  without the document is a false record."
- The free pre-tick is gone: `openModeForFlag` now starts all four elements false
  regardless of `ftcIdentityTheftReport`, and `openIdentityProtectionMode`
  normalizes any true-without-evidence element to false.
- Residual: the typed-row hydration rebuild of `identity_protection_modes`
  (`lib/freeze/store.ts`, out of scope) constructs modes without `elementEvidence`;
  `mode.ts` treats a missing field as no evidence and the snapshot path restores
  it — safe direction (nothing counts as in hand).

### 5. Staff "Export audit trail" discarded the export
- `exportAuditTrail()` renders the export in a `<pre>` **and** triggers a Blob
  download named `audit-trail-<consumerId>.txt`. The button stays **disabled**
  while unauthenticated (comment in code: it enables when staff auth lands; the
  server also 403s the export until then).

### 6. Command Center showed one hardcoded synthetic consumer's records as "yours"
- New shared helper `lib/command-center/session.ts`: `resolveSessionConsumer()`
  reads `?session=` (the same mechanism `/onboarding` and `/game-plan` use:
  `GET /api/onboarding/session?id=` returns the session's `consumerId` plus
  contact phone/email); returns null when there is no session, the fetch fails,
  or there is no consumerId.
- Command-center, tracking, regulatory, consents-settings, and messages now
  resolve the consumer from `?session=` on mount; with no resolvable session they
  keep the demo consumer **and show the mandatory banner**: "Demo consumer —
  sign-in is not built yet; these are not your records". No page contains
  `const CONSUMER_ID = "synthetic-consumer-1"` anymore.

## Confusing + cosmetic — all fixed

- **Digest toggle (command-center + consents-settings):** no scheduler exists in
  this repo (no `vercel.json`, no cron in `render.yaml`, no job calls the flush
  endpoint; the flush route itself states "no automatic schedule exists"). Fixed
  with copy, not wiring: "Digest is on — held until a digest is sent (no
  automatic digest is scheduled yet)". Wiring a real flush cadence is a separate
  deployment/scheduling decision.
- **Quiet hours / timezone (both pages):** real inputs — two `type="time"` inputs
  + timezone text input + "Save quiet hours" button, wired to the existing PATCH
  fields (`quietHoursStart` / `quietHoursEnd` / `timezone`).
- **Channel / phone (both pages):** "Channel: not set yet" instead of "unknown";
  "No phone number on file — texts can't be sent yet" when text/both is selected
  with no phone on file (phone comes from the resolved session's contact).
- **Load states (command-center, tracking, regulatory):** auto-load on mount with
  distinct loading / "Couldn't load your records — try Refresh" error /
  genuinely-empty states.
- **"I got mail":** success now links to `/documents` ("Open your documents to
  upload it").
- **Tracking:** rows render "Sent: {dateSent} · {deliveryMethod}" and
  "Dispute round: {n}"; tracking numbers link to the USPS carrier URL.
- **Regulatory:** dispute complaints show status + approval derived from readiness
  via `disputeComplaintDisplay()`; freeze rows show the agency's legal name
  (`findAgency(id)?.legalName`) instead of the raw `agencyId`. Residual: the
  approval flag is **derived, not read** — `app/api/regulatory/complaints/route.ts`
  (outside this pass's file scope) returns only `readiness` for dispute documents;
  MAIL-READY is rendered "ready to mail", never claimed as "approved by you"
  (readiness means gate passed + enclosures present; approval is recorded at
  signing/mailing authorization). A true "approved by you" state needs that API to
  return `signature` / `mailingAuthorization`.
- **Unsubscribe copy:** command-center now uses the accurate consents-settings
  wording on both pages ("…Deadline reminders still arrive." + the footnote that
  deadline/response-window and mailing/delivery notices still arrive).
- **Messages:** auto-loads on mount with "Loading messages…"; sets "Message
  sent." on success; Send is disabled when `body.trim()` is empty and posts the
  trimmed body.
- **Staff reject reason:** "Reject to drafting" is disabled until the reason field
  is non-empty; the silent `"Returned to drafting for correction."` fallback is
  removed.
- **Staff raw JSON:** case, consumer screen, compliance, and admin render
  formatted summaries (consumer/goal/stages, account cards + findings, documents,
  tracking rows, freezes, gate failures, §1022.43 outcomes, CROA
  recorded/not-recorded, consent defects, authorities, agencies, walkthrough,
  roles) with the JSON behind a "Show raw record" toggle. All load buttons share
  a `busy` state — disabled with a "Loading…" label while fetching.
- **Audit summary:** parenthetical is data-driven —
  `modelCalls > 0 ? "(second-pass model review ran)" : "(model not connected —
  deterministic rules only)"` — and a "Second-pass model review: ran / not
  configured / failed (+ N issue(s))" line is shown from
  `summary.secondPassReview`.
- **Identity-protection refresh/idempotency:** on mount the page GETs
  `/api/freeze/mode?consumerId=…` and restores the open mode; "Open" is
  idempotent in the engine (`openModeForFlag` returns the existing open mode,
  elements/evidence preserved, §7 questions not re-appended); the Open button is
  disabled while the request is in flight ("Opening…").
- **Status page:** heading renamed "Foundation status — Session 0" → "System
  status"; renders live persistence health from `getPersistenceStatus()` (same
  data `/api/status` returns): mode, mirror-error count, last error. The
  "Migrations: N" line is derived from the migrations log, so it now reads 12.

## Migration / mirror errors

**Root cause (verified from repo code):** migration 0008 added `app_id` to 49
tables, but the repository writes `app_id` on three more typed tables, so every
upsert into them fails live with PGRST204 ("Could not find the 'app_id' column …
in the schema cache") and `/api/status` reports a rotating mirror error (most
recently `freeze_activity_logs`; the failing table rotates as different writes
fire first). The mirror client strips `app_id` and retries once, so the typed row
still lands — but the retry is recorded as a mirror diagnostic and hydration
cannot rejoin those rows to their app records until the column exists.

**Tables missing `app_id` (full list — 3):** `freeze_activity_logs` (0001; every
freeze-engine activity-log entry), `freeze_completion_reports` (0005),
`freeze_credentials_vault` (0001; every stored credential reference). The other
10 tables in the mirror diff are snapshot-only aggregates (written only via
`mirrorSnapshot` into `record_snapshots`, which has `app_id` in its own
`CREATE TABLE` in 0008) and correctly get no column.
**0011 verified complete and correct** for the `staff_release_settings.created_at`
error — it is still unapplied live and is *not* fixed by 0012.

**New migration — `supabase/migrations/0012_mirror_app_id_columns.sql`** (additive
only, every statement `IF NOT EXISTS`):
```sql
alter table freeze_activity_logs add column if not exists app_id text;
alter table freeze_completion_reports add column if not exists app_id text;
alter table freeze_credentials_vault add column if not exists app_id text;
```
Registered in `lib/foundation/migrations.ts` (0012 entry) and in
`tests/session1.test.ts` / `tests/session6.test.ts` (count 11 → 12).
`tests/migration-0012.test.ts` derives every `mirrorUpsert` / `adapter.upsert`
table from `lib/` and asserts `app_id` coverage across all migrations, so a
future mirror-written table cannot silently miss `app_id` again.

**To apply (NOT done in this pass — no credentials exist in the repo, nothing was
applied to live Supabase):** from the repo root with the Supabase CLI linked,
`supabase db push` (applies 0011 and 0012 in order); or paste the 0011 SQL and the
three statements above into the Supabase dashboard SQL editor and run. **Clears
live:** the current PGRST204 on `freeze_activity_logs`, and the same PGRST204
that would fire on `freeze_completion_reports` and `freeze_credentials_vault`.
It does **not** clear the `staff_release_settings.created_at` error — apply 0011
for that. After applying, re-read `/api/status`: `mirrorErrors` should stop
growing and `lastError` should clear on the next process start.
**Live-schema check query** (expect 3 rows after applying; the live schema could
not be verified from the repo alone):
```sql
select table_name from information_schema.columns
where table_schema = 'public'
  and table_name in ('freeze_activity_logs','freeze_completion_reports','freeze_credentials_vault')
  and column_name = 'app_id';
```

## Files changed (this commit only — the parallel build's files were not staged)

- `app/command-center/page.tsx`, `app/tracking/page.tsx`,
  `app/regulatory/page.tsx`, `app/consents-settings/page.tsx`,
  `app/messages/page.tsx`, `app/status/page.tsx`
- `app/staff/page.tsx`, `app/audit/page.tsx`, `app/identity-protection/page.tsx`
- `app/api/staff/{admin,compliance,consumers,decisions,messages,unmask}/route.ts`,
  `app/api/audit/run/route.ts`, `app/api/freeze/mode/route.ts`
- `lib/command-center/session.ts` (new), `lib/staff/auth.ts` (new)
- `lib/freeze/{mode,engine,types}.ts` (identity-protection paths only)
- `lib/foundation/migrations.ts` (0012 log entry)
- `supabase/migrations/0012_mirror_app_id_columns.sql` (new)
- `tests/staff-interim-auth.test.ts` (new, 16), `tests/audit-page-run.test.ts`
  (new, 10), `tests/ops-pages-session.test.ts` (new),
  `tests/ops-pages-audit-fixes.test.ts` (new), `tests/identity-protection-evidence.test.ts`
  (new, 9), `tests/identity-protection-mode.test.ts` (new, 11),
  `tests/identity-protection-page.test.ts` (new, 10),
  `tests/migration-0012.test.ts` (new, 5), `tests/session1.test.ts`,
  `tests/session4.test.ts` (test 16 rewritten — it asserted the old bare-tick
  eligibility), `tests/session6.test.ts` (migration count 11 → 12)

## Residuals

1. **Build blocked by the parallel build's file:** `npm run build` fails in the
   combined tree on `lib/documents/mailing.ts:333` (mail-class `via` type) with a
   downstream error in `lib/staff/cases.ts:131`. Both are the parallel fix build's
   in-flight documents work; no file in this commit is implicated, and `tsc`
   reports zero errors in this pass's files. Do not push this commit's tree state
   as a green build until that is resolved by the owning build.
2. Dispute-complaint "approved by you" is derived from readiness, not read —
   needs `app/api/regulatory/complaints/route.ts` to return
   `signature`/`mailingAuthorization`.
3. Digest still has no scheduler — copy now says so honestly.
4. Page-run audits still land in the engine's in-memory map + mirror (see
   Blocker 3 residual); full non-persistence needs a `persist` flag in
   `lib/audit/engine.ts`.
5. The staff interim control is API-boundary + UI only (see Blocker 1 residual).
6. Migrations 0011 + 0012 are unapplied live; mirror-error clearance is only
   verifiable after applying and re-reading `/api/status`.
7. `identity_protection_modes` typed-row hydration rebuild does not carry
   `elementEvidence` (safe direction — nothing counts as in hand).
