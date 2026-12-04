# P0 Repair Report — Phase 1 Master Audit (§12)

**Scope:** the 10 P0 items in `MASTER-AUDIT-REPORT.md` §12. Two were
already done and live before this round (the Supabase Storage 400
bucket-missing fix; the wizard report-upload restore — snapshot
`e9460246`, browser-verified 2026-11-20 23:41 CST). The remaining
eight were built in three waves, all local-only (no push in this
round; the parent verifies, pushes, and live-checks).

**Base:** `643ebf1` (master audit report committed; HEAD at round
start). **Wave 1:** `41e8bb8`. **Wave 2:** `bf957d2`. **Wave 3:**
this commit (see git log). All three waves: full suite green,
`npx tsc --noEmit` clean, `npm run build` clean, secret scan clean
(0 credential patterns, 0 full SSN, 0 "Inlow" in the diff — the
single "Inlow" hit seen in earlier rounds was the report file's own
prose and does not recur here).

**Test counts:** wave 1 — 1209/1209 (1172 baseline + 37 new).
Wave 2 — 1267/1267 (1261 + 6 new demo-allowance tests). Wave 3 —
**1279/1279 (1267 + 12 new)**, 65 files.

---

## P0-1 (D-S1) — Staff/consumer READ endpoints unauthenticated — DONE

**Wave 1** locked the staff reads and the consumer routes that a
real session needs:

- All 8 `/api/staff/*` GETs call `requireAuthenticatedStaffSession()`
  first — before hydration, validation, or any data access — and
  answer 403 with the exact established wording ("Staff actions are
  disabled — real staff sign-in has not been built yet, so nobody is
  signed in as a staff member."). The queues guard sits before
  `sweepPastDeadlineEscalations()`, so a denied request creates no
  escalations.
- Consumer routes `/api/messages` (GET+POST) and
  `/api/command-center/preferences` (GET+POST) are locked by session
  ownership: the session's consumerId must equal the requested
  consumer; missing/unknown/other-consumer session → 403 with the
  shared `CONSUMER_SESSION_REQUIRED_MESSAGE`
  (`lib/command-center/session.ts`).
- UI: the staff page disables all 7 load buttons with the staff
  message as title and says reads "is disabled too"; the messages
  page sends sessionId, loads nothing without a session, and shows
  the plain-words refusal; command-center + consents-settings send
  sessionId and surface a 403 via banner.
- Tests: new `tests/staff-read-lockdown.test.ts` (17 tests).

**Wave 2 (P0-1b)** locked the remainder found by grepping every
`app/api/**/route.ts` for a `consumerId` without a session check —
**15 route files (16 handlers)** via one shared guard,
`lib/command-center/session-guard.ts` (`ownsConsumerSession` /
`getOwnedSession` / `sessionRefusedResponse`, built on wave 1's
mechanism). Check order: 400 for a missing selector first, then
session validity, then record existence, then ownership. Locked:
command-center dashboard GET; notifications GET+POST; consents
GET+POST; mail-received GET+POST (resolve checks the stored
marker's consumer); documents/tracking GET (consumerId and
auditRunId forms) + POST; regulatory/complaints GET;
documents/confirmations GET (by set id) + POST;
documents/saved-signature GET+POST+DELETE; documents/sign-send POST
(session must own the body consumerId AND the stored document,
checked before `signAndSend` runs). Id-keyed endpoints
(audit/[id], audit/cards, documents/[id], documents/open,
documents/regenerate, documents/confirmations/answer) load the
record first, then check ownership. Pages got the same treatment
wave 1 gave the messages page: command-center, consents-settings,
tracking, regulatory, game-plan (sessionId threaded into audit +
tracking loads).
- Tests: new `tests/consumer-read-lockdown.test.ts` (30 tests).

**Wave 2 integration fix — demo allowance.** The P0-1b guard 403'd
the demo path, which has no session (`synthetic-consumer`). Fix:
exact-match allowance for `DEMO_CONSUMER_ID`
("synthetic-consumer", from `lib/documents/mode.ts`, zero imports —
no cycle) in `lib/command-center/session-guard.ts`:
`isDemoConsumerId()`; `ownsConsumerSession` returns true for the
demo id; new `sessionOwnsRecord(sessionId, recordConsumerId)`
returns true when the record's consumer is the demo id OR the
session owns it. Nine id-keyed routes were restructured
load-first + `sessionOwnsRecord`. The documents page's
saved-signature fetch now sends sessionId when present (the one
fetch that was missing it). **Deliberate behavior change:** a
missing session + unknown id now answers 404 instead of 403 on the
restructured routes (no test pins it; UUID ids make the existence
signal negligible).
- Tests: new `tests/demo-guard-allowance.test.ts` (6 tests, incl.
  `synthetic-consumer-1` NOT allowed; demo sign-send without a
  session → 400 with `DEMO_SIGN_SEND_REFUSAL`, nothing recorded).

**Could NOT lock (with reasons, carried as residuals):** all freeze
routes (`app/api/freeze/*`) — freeze intake mints its own per-visit
random-UUID consumer id and no onboarding session exists in that
flow; locking by onboarding session would break freeze intake
outright — needs a product decision to bind freeze intake to an
onboarding session first. `POST /api/audit/run` persisted
`{consumerId, reports}` path (write path used by tests/fixtures;
the session path exists and is what real flows use).
`POST /api/command-center/notifications/flush` (system/scheduler
endpoint; response is counts only). Audit-run/set-keyed writes with
no consumerId param — documents/draft, documents/respond,
documents/escalate, documents/mode-b (mode-b takes a
caller-supplied profile with no stored owner at all),
audit/reevaluate, audit/ingest.

Session id is still the only ownership check; real customer sign-in
remains the open owner decision (S6-43).

## P0-2 (A-MA1) — Demo path can sign/send letters — DONE

**Wave 1.** New demo helpers in `lib/documents/mode.ts`
(`DEMO_CONSUMER_ID = "synthetic-consumer"`,
`DEMO_SAMPLE_STAMP = "SAMPLE — NOT FOR MAILING"`,
`DEMO_SIGN_SEND_REFUSAL`, `isDemoDocument` — true on an explicit
`isDemo` flag OR consumer id `synthetic-consumer`; deliberately
does NOT match the Alex Morgan profile or `synthetic-consumer-1`).
`DisputeDocument.isDemo?: boolean` (`lib/documents/types.ts`);
drafting stamps the rendered body (stamp + "It can never be signed
or mailed." as first lines, idempotent) and sets `isDemo` on all 8
letter paths (A/B/D/E/I/G/H/C). `signAndSend` refuses demo first,
before the release gate and before recording anything;
`assertCanLeaveDocument` refuses demo too; `regenerateDocument`
passes `isDemo` through. UI (documents page, demo only): demo
intro states demo letters can never be signed/mailed; SAMPLE
banner; statement checkbox, signature controls, mail-class radios,
tracking/date inputs, provider button, "Record my mailing" all
disabled in demo with the plain-words reason as `title`. The
explicit demo button stays.
- Tests: new `tests/documents-demo-sign-send-gate.test.ts` (9 tests).
- Residual: Mode B targeted letters build a non-persisted document
  not via `toDisputeDocument` and cannot reach `signAndSend` (no
  demo handling added); demo downloads remain blocked as before; UI
  disabling verified by code review + tsc + engine tests only —
  live-browser check still owed.

## P0-3 (C-M3) — signAndSend persists before the send outcome — DONE

**Wave 1** (`lib/documents/engine.ts`). Reordered: demo gate →
release gate → LetterStream-unconfigured throw (Fix A preserved,
still before any persistence) → signature validated in memory only
(`signDocument` pure) → authorization built in memory only →
provider attempt OR manual validation against the in-memory
signed+authorized doc → **only on a successful send outcome** are
signature, saved signature (if requested), authorization, and
mailed document persisted; S3 archiving also after the outcome. A
refused send throws with the provider/validation message plus
"Nothing was signed and nothing was mailed." and leaves no
signature, authorization, saved-signature, or mailing record; the
letter stays unsigned so the manual path still works.
- Tests: `tests/documents-demo-sign-send-gate.test.ts` (9 tests,
  incl. provider-success persistence-after-outcome and
  provider-refused records-nothing, both with a mocked provider
  fetch).

## P0-4 (E-03/E-11) — Privacy page false about storage/erasure — DONE

**Wave 1** (`app/privacy/page.tsx`, layout/classes untouched).
Storage now states files ARE kept in the private Supabase bucket
`credit-enforcement-documents`, never shared through public links,
opened only through a 15-minute signed link issued after a
session-ownership check; only extracted info + metadata kept
alongside; records retrieved by session, not a signed-in user.
Fallback scoped to report files only (identity-image uploads fail
honestly rather than falling back when storage is unconfigured).
Erasure: "There is no self-service deletion in the app. If you want
your information removed, email info@creditenforcement.app and
ask." + copy-request line; no procedure/timeline/guarantee invented;
no deletion path implemented. "Account" language → "Your details" /
"actions in your session" / "the emails you enable"; Retention
reads "We keep your information for as long as needed to provide
the service, except records we must keep by law." Remaining
"account" hits are only credit "account numbers" (last-4 masked)
and a header comment. "Last updated" bumped to November 20, 2026.
- Tests: `tests/page-audit-fix.test.ts` 31/31 (30 pre-existing + 1
  new P0-4 test).
- **Follow-up recorded (not built in this round): erasure.**
  Neither storage client has a DELETE method; implementing erasure
  means a delete path in both clients + a session/record purge +
  the privacy page procedure. The page now promises nothing it
  cannot do.

## P0-5 — Silent-failure handlers + safe-json + JSON-only wrappers — DONE

**Wave 2 (documents-page slice).** All raw `.json()` calls removed
from `app/documents/page.tsx` (verified zero remain) — every fetch
through `readJsonResponse`/`postJson` from `lib/http/safe-json.ts`;
the demo loader is wrapped in try/catch with "The demo audit could
not be loaded. Try again." + a visible retry button; card answers
have an in-flight guard and apply to local state only after the
server confirms; a failed POST leaves the card unchanged with "Your
answer could not be saved. Try again."

**Wave 3 (G-E3, G-E4, G-E5, B-M-4)** — the rest of the app:

- **G-E4 — 40 raw `.json()` call sites converted** across 13 files:
  audit page (5: fixture list, sample-list fetch, run-audit POST +
  cards fallback, re-evaluate POST — the two POSTs now use safe-json's `postJson`,
  which throws the server's plain-words error message), freeze page
  (5: agencies, profile save, eligibility assess, letter generate,
  print-letter), identity-protection page (4: session load, mode
  restore, openMode, patchMode), command-center page (4: local
  `postJson` + dashboard/notifications/preferences loads),
  staff page (2: local `postJson`/`getJson`, previously
  `.catch(() => ({}))` — a non-JSON answer now reads as an empty
  object, never a parser throw), game-plan page (7: run load,
  tracking load, audit re-run POST, session load, staleness check,
  extraction load, extraction poll), tracking page (1), regulatory
  page (1), consents-settings page (3: local `postJson` +
  consents/preferences loads), messages page (2: local `postJson` +
  thread load), `lib/documents/mailing.ts` (1: the server-side
  LetterStream provider call — a non-JSON 200 no longer throws a
  parser error into the mailing result; it returns a refused
  `PROVIDER_NO_TRACKING` with "LetterStream accepted the job but
  returned an answer that could not be read. Nothing was mailed —
  try again."), `lib/command-center/session.ts` (1: session
  resolution — `.json().catch(() => null)` replaced by
  `readJsonResponse`), `lib/marketing/report-upload.tsx` (4:
  createSession, uploadOne error + success paths, case-message
  send). Verified: **zero raw `.json()` call sites remain in
  `app/` + `lib/`** (the only remaining `.json()` strings are prose
  in comments and the `request.json()` server-side body reads,
  which are the established safe pattern). The wizard and documents
  page were already converted and were not redone.
- **G-E3 — freeze print letter.** `printLetter`
  (`app/freeze/page.tsx`) had NO try/catch at all (its only error
  handling was the `window.open`-blocked case); a non-JSON answer
  or a network failure was an unhandled rejection with no message.
  It is now wrapped: `readJsonResponse` + null → "The printable
  letter could not be loaded. Try again.", and a catch with the
  same message. `makeLetters` likewise had only `finally` and no
  catch — a throw inside (e.g. a failed profile save returning
  no body) showed nothing; it now catches with "Your letters could
  not be made. Check your connection and try again." The two
  identity-protection handlers with the same shape (`openMode`
  try/finally without catch; `patchMode` with no error handling at
  all) got the same treatment.
- **G-E5 — shared JSON-only wrapper.** New
  `lib/http/json-handler.ts`: `withJsonErrors(handler)` — try/catch
  → `console.error` + JSON 500 `{ error: "Something went wrong on
  our side. Try again." }`, the exact message the step route's
  wrapper uses. A scripted AST transform (TypeScript compiler API,
  `/tmp/wrap-routes.mjs`, one-off, not a repo artifact) wrapped
  **102 handlers in 75 route files**: `export async function GET(`
  → `export const GET = withJsonErrors(async function GET(` (and
  the two sync handlers, health + status, as `withJsonErrors
  (function GET(`). Skipped, deliberately:
  `app/api/onboarding/step/route.ts` entirely — its POST is already
  wrapped and its GET is deliberately unwrapped per the parent
  brief. Verified after the transform: no `export async function`
  handler remains outside the step route; `npm run build` passes
  (Next.js accepts `export const` function values as route
  handlers).
- **B-M-4 — home-page upload type pre-check.** `checkFile` in
  `lib/marketing/report-upload.tsx` validated size only (25 MB);
  `uploadOne` base64-encoded the whole file before any type check.
  New exported `isAcceptedReportFile(file)` (PDF or PNG/JPG/WebP,
  by MIME type OR extension — some browsers report an empty type)
  is called in `checkFile` before a session is created or a byte
  is sent, with "That file type is not accepted. Upload a PDF or
  an image (PNG, JPG, or WebP)." The server re-validates on
  receipt; this is only the client pre-check.
- Tests: new `tests/audit-p0-wave3.test.ts` (12 tests:
  `withJsonErrors` unit behavior incl. sync handlers; every route
  file wrapped except the step route; zero raw `.json()` in all 13
  converted files; print-letter wrap; type pre-check accept/reject
  cases).
- **Wave-3 verification repairs (not new scope):** the transform
  changed handler declarations, so three pre-existing tests that
  sliced route source by `indexOf("export async function GET/POST")`
  were updated to `indexOf("async function GET/POST")` (their
  intent — guard before hydration — is unchanged):
  `tests/staff-read-lockdown.test.ts`,
  `tests/staff-interim-auth.test.ts`. Two pre-existing test mocks
  returned fake fetch objects without `.clone()`; `readJsonResponse`
  clones the response, so the fakes were replaced with real
  `Response` objects: `tests/ops-pages-session.test.ts`
  (`fakeFetch` + one inline fake) and
  `tests/documents-demo-sign-send-gate.test.ts` (provider 500 +
  provider success mocks). One tsc error from the tightening
  (`res.json()` returned `any`; `readJsonResponse` returns
  `Record<string, any> | null`): `app/command-center/page.tsx`
  `setDashboard(dash)` → `setDashboard(dash as Dashboard)`.

## P0-6 (C-M1) — §1692g 30-day Collector-only route unreachable — DONE

**Wave 2.** Chose the **re-run-before-cards path** (the safer of
the two audit-suggested paths): after the first audit run, the
documents page reads the run, finds collection accounts (recipient
`CRA+Collector`), asks for each account's validation-notice date
BEFORE any confirmation card is built, then re-runs the audit with
`collectorNoticeDates` keyed by account permanent id and builds
cards from that second run — no card is ever built on the wrong
recipient. Within-30-days → Collector-only with the consumer-debt
gate question. The §1692g rule itself is untouched (spec verbatim,
owner-decided). Review-stage notice-date inputs remain (they feed
Doc H window language at draft time). A `POST {auditRunId, ...}`
re-classification branch also exists in the audit route (can move a
stored run onto the Collector-only route without minting a new run
id), but the page uses the fresh re-run for C-M1.
- Tests: new `tests/audit-reclassify-documents.test.ts` (22 tests).
- Residual: re-classify refreshes findings, discrepancy register,
  summary counts, forensic overall class, and cards, but does NOT
  rebuild deliverable F strategy rows or the §14 J trail, and does
  not re-run the second-pass model review (documented in code; a
  re-classified run needing a fresh strategy should be re-run, not
  re-classified).

## P0-7 (C-M2/C-M4) — Session audit path drops RunAuditInput fields — DONE

**Wave 2.** C-M2: the session audit path now passes `legalName`
(session contact mailing first + last name),
`freezeConfirmations` (freeze store: bureau freezes by agency slug
+ fraud alerts, effective date required), and body-supplied
`blockReadyItemIds` / `documentaryProofItemIds` /
`unsupportedItemIds` (validated as string arrays, 400 on
malformed); page and persisted paths accept the same lists. New
`reclassifyAuditRun` (engine, from leads now stored on
`AuditRun.leads`) re-runs §6.9 from stored leads — finding ids
unchanged — refreshes findings, discrepancy register, summary
counts, forensic overall class, and cards.
`deriveAuditInputsFromSet` (confirmation.ts) translates §7
answers: "Documents available?" = no → unsupported, = yes →
documentary proof, complete four-element identity-theft branch →
block-ready. `prepareLetters` calls
`POST /api/audit/run {auditRunId, setId}` before drafting and
aborts (no stale-classification draft) if it fails. C-M4:
`cardIsDisputable(card, findingClass?)` returns false for
`Unsupported allegation`; `reviewSet` passes the class when it has
the run; drafting passes the class and holds unsupported items out
with an explicit reason; the quality gate fails any document citing
an Unsupported finding; `buildConfirmationCards` no longer
pre-marks an Unsupported finding ready.
- Tests: new `tests/audit-reclassify-documents.test.ts` (22 tests,
  shared with P0-6).
- Residual: `expectedBankruptcyChapter` and
  `identityTheftBlockRequests` remain body-accepted only via the
  engine, not the route.

## P0-8 (C-M5) — Stale game plan served from an older extraction — DONE

**Wave 1.** Automatic rebuild (preferred). Recon finding: no
timestamp existed to compare — the session recorded no
extraction-completion time, only `extractionStatus` /
`extractionCounts`. Fix: new `lib/game-plan/freshness.ts`
(`isGamePlanStale()` — stale only when status `ready` AND both
timestamps are valid ISO dates AND `extractionCompletedAt` is
strictly after `auditRunCreatedAt`; equal = current; missing/invalid
timestamps or status `reading`/`failed`/`idle` = NOT stale);
`OnboardingSession.extractionCompletedAt: string | null` (new field
in `lib/onboarding/store.ts`, null in `shellSession` /
`createSession`, defaults null for pre-stamp snapshots in
`__hydrateFromRows` — persists via whole-aggregate snapshot, no
migration); `lib/audit/extraction-pipeline.ts` sets it on the
success path only (a failed re-upload keeps the old stamp and
documents); the extraction route returns `completedAt` (null before
any successful read); the game-plan page checks staleness before
rendering a stored run — stale → `rebuilding` state + auto
`runAuditAndBuild()` (now returns boolean; never re-runs model
extraction); rebuild failure → `stale` state with "Your reports
changed since this plan was made" + a working "Rebuild my game
plan" button, old plan never rendered; if the extraction check
itself fails, the stored run is served.
- Tests: `tests/game-plan.test.ts` 24/24 (9 new) +
  `tests/real-report-extraction.test.ts` 39/39.
- **Residual (deliberate blind window):** sessions whose last
  extraction completed BEFORE this fix have
  `extractionCompletedAt: null`, so a pre-fix re-upload can't be
  proven stale and the stored plan is served as-is; self-heals on
  the next successful extraction or any audit re-run.
  Live-browser verification of the `rebuilding`/`stale` rendering
  still owed.

---

## Skipped — none

All eight remaining P0 items are done. The two already-done items
(400 fix, report-upload restore) were not redone.

## Residuals carried forward (whole round)

1. **Live-browser verification owed** (parent's job, after push):
   demo sign/send refusal + demo UI disabling; privacy page copy;
   game-plan `rebuilding`/`stale` rendering; staff GETs 403 live;
   wizard step timing after the keep-alive change; the G-E5
   wrapper's live behavior (a forced throw answering JSON 500).
2. **Freeze routes unlocked** (P0-1): needs a product decision to
   bind freeze intake to an onboarding session before they can be
   locked by session ownership.
3. **Unlocked write paths** (P0-1): `POST /api/audit/run`
   persisted path; notifications/flush; audit-run/set-keyed writes
   (draft/respond/escalate/mode-b/reevaluate/ingest) — see P0-1
   for the per-route reason.
4. **Re-classify limits** (P0-6/P0-7): no deliverable F/J rebuild,
   no second-pass review on re-classify;
   `expectedBankruptcyChapter` / `identityTheftBlockRequests` not
   threaded through the route.
5. **Game-plan blind window** (P0-8): pre-fix sessions without
   `extractionCompletedAt` are treated as current until their next
   successful extraction or audit re-run.
6. **Erasure follow-up** (P0-4): no deletion path exists; the
   privacy page now promises none.
7. **Mode B letters** (P0-2): no demo handling; they cannot reach
   `signAndSend`.
8. **`GET /api/onboarding/step` deliberately unwrapped** (P0-5):
   its callers already guard; only the POST is wrapped, per the
   parent brief.
9. **Real sign-in still open** (S6-43): the interim read-only
   staff control — now extended to reads — is the live posture
   until real staff sign-in is built; session id is still the only
   consumer ownership check.

## Files changed (whole round, vs 643ebf1)

- Wave 1 (`41e8bb8`): 35 files, +1802/−234.
- Wave 2 (`bf957d2`): 35 files, +3048/−263.
- Wave 3 (this commit): 92 tracked files changed (+486/−333) by the
  G-E5 transform and the G-E4 conversions, plus 3 new files:
  `lib/http/json-handler.ts`, `tests/audit-p0-wave3.test.ts` (12
  tests), and this report. The transform script itself
  (`/tmp/wrap-routes.mjs`) is a one-off and is not a repo artifact.

## Follow-up — live-verification fixes (2026-11-21, on top of 38f26f5)

Two small bugs found in the parent's live browser verification of the
P0 round. Both were wording/UI bugs on /documents; neither was a gate
failure — the demo sign/send gate held, and the pick requirement was
enforced server-side. Both are fixed here with tests.

### F1 — Demo letter banner contradicted the disabled sign controls

Evidence: opening a demo (FX-01) letter showed "Letter opened. You
can sign it now." while every sign/send control was correctly
disabled with "Demo letters can never be signed".

Fix (`app/documents/page.tsx`, `openLetter`): the banner now reads
"Letter opened. This is a sample — signing and sending are disabled
for demo letters." when the letter is opened in the demo, and keeps
"Letter opened. You can sign it now." for real letters. The choice
uses `demoActive` — the same flag the sign controls use — so the
banner and the controls can never disagree again.

### F2 — Personal-information card "Yes" with no pick control

Evidence: answering Yes on a personal-information confirmation card
showed "A personal-information card needs the consumer's pick of the
correct value." with no pick control visible; answering No advanced
normally.

Root cause (not the error text): `POST /api/documents/confirmations`
built `pickOptions` on every personal-information card but its
`cardsDetail` payload never sent them to the page. The page therefore
rendered the generic Yes/No buttons; Yes reached `answerCard` with no
`pickedValue` and the server refused it. The pick buttons existed in
the page code but could never render.

Fix, three parts:
1. `app/api/documents/confirmations/route.ts`: `cardsDetail` now
   includes `pickOptions: c.pickOptions`. The server still requires a
   pick for a "yes" (`answerCard` unchanged) — the page now shows the
   control the answer needs.
2. `app/documents/page.tsx`: the pick branch renders only when
   `pickOptions` is a non-empty list, and the Yes/No branch renders
   only when there is no usable pick list — an empty list can no
   longer produce a card with no buttons at all.
3. A "Not sure" button now sits beside the picks: a consumer who does
   not know the correct value is never stuck on the card (Not sure
   holds the item out of every letter, per VI.4). "No" is deliberately
   not offered on a pick card — it has no meaning for the question
   "Which is the correct value?".

Tests (`tests/documents-followup.test.ts`, 5 tests): cardsDetail
carries non-empty pickOptions for the demo personal-information card;
Yes-with-pick using the pickOptions the route itself sent saves and
makes the item ready (4 ready, 0 held); Yes-without-pick is still
refused server-side (400, pick error) while the control is in the
payload; the pick branch is guarded on a non-empty list with a Not
sure escape; the demo banner is chosen by `demoActive`.

Verification: full suite 1284/1284 (66 files), `npx tsc --noEmit`
clean, `npm run build` clean, secret scan of the diff clean (0
credential patterns, 0 full SSN, 0 "Inlow").
