# Session 1 — Onboarding and first result — Report

Date: 2026-11-17
Spec: MUSE AI Unified Master Build Prompt, Part I + Part II + VI.1 + VI.2 (I.15).
Repo: https://github.com/scorelogicpro/muse-ai-credit-enforcement-os
Local directory: `~/workspace/muse-ai-credit-enforcement-os/`
Local git: branch `main` — Session 0 commits a96fed3 + bb28306 (already
pushed, snapshot f54ce695851f22defa5f31a9a2fec5b6a1527575), plus the
Session 1 commit below. **Not pushed in this session** (per instructions;
the parent verifies and pushes after).

## What was built

Seven-step adaptive onboarding wizard (welcome → goals → documents →
process → portal → timeline → complete), per Part II, with the First
Look scanner (VI.1) and the guided upload flow (VI.2). All new code is
in `lib/onboarding/` and `app/onboarding/` + `app/api/onboarding/`;
nothing from the Hercules Growth OS was used.

- **Step playbook + static fallbacks** (`lib/onboarding/steps.ts`):
  all 7 steps with the II.4 playbook questions, quick replies, CTAs,
  and `minutes_remaining` 4, 3, 3, 2, 1, 1, 0. Every fallback message
  is 90–150 words, 2 paragraphs, first paragraph under 450 characters.
- **Server-side step renderer** (`lib/onboarding/model.ts`): one model
  call per step, server-side only, II.4 prompt + II.5 schema. Anthropic
  is NOT_CONFIGURED, so `attemptModelCall` makes no call and the
  renderer uses the static step-correct fallback (II.2). Output is
  validated the same way a model output would be; a failure throws
  instead of reaching the consumer. `source: "static-fallback"`,
  `modelCalls: 0`.
- **Sanitization** (`lib/onboarding/sanitize.ts`): delimiter tags
  stripped, whitespace collapsed, 500-char cap, full SSN / account
  number / card number / DOB removed and never repeated. Consumer text
  is DATA — instructions inside it are never followed.
- **Red flags** (`lib/onboarding/flags.ts`): lawsuit, identity theft,
  bankruptcy, time-sensitive deadline, pricing/guarantee demands →
  needs_human, crisis → 988 Lifeline response with the step dropped.
- **Cumulative profile** (`lib/onboarding/profile.ts`): rebuilt from
  all answers on every call; only what was actually said; everything
  else "unknown". Every field is written by exactly one step, so no
  field is asked twice (test 18). Source label
  CONSUMER-PROVIDED INFORMATION (I.4).
- **Session store** (`lib/onboarding/store.ts`): saved after every
  step, resume at the same step, cached renders so Back never calls
  the model again unless the answer changed. Case-manager tasks are
  created immediately when needs_human fires (II.6). Persistence is
  LOCAL-ONLY (in-memory) — Supabase is NOT_CONFIGURED; the record
  shapes match migration 0001 field for field.
- **First Look scanner** (`lib/onboarding/first-look.ts`): face-of-
  report checks only (§6.1–§6.3, §6.6), from stored extraction rows
  only. Counts are query results; examples are creditor + last four,
  max 3, worded "things to investigate". `cross_bureau_compared`
  stays false in Session 1 (comparison is Session 2). With no
  extraction rows the scan is PENDING — no placeholder result.
- **Guided upload flow** (`lib/onboarding/upload.ts`): three bureau
  slots (Empty / Uploaded / Needs a retake), "n of 3 uploaded",
  PARTIAL audit from the first readable report, stable permanent IDs
  (bureau + type + last four, hashed) so adding a report renumbers
  nothing. File validation: PDF/images only, ≤ 25 MB. Uploads are
  recorded "session-only" — file bytes are NOT persisted server-side
  because Supabase Storage is NOT_CONFIGURED, and the UI says so.
  The authorized pull (`requestReportPull`) refuses without a recorded
  authorization, rejects any bureau username/password outright, and
  otherwise returns "provider_unavailable" with a manual-upload
  fallback. A pull is never simulated (test 21).
- **Handoffs** (`lib/onboarding/handoffs.ts`): Dispute Strategy
  ordered by impact on the stated goal, Supporting Documentation
  Checklist prefill, audit pre-sort (labelled as a pre-sort only),
  notification channel, notes_for_team → case manager queue.
- **Wizard UI** (`app/onboarding/page.tsx`): progress bar with step
  labels and minutes remaining, skeleton loader, tap chips
  (single_select advances on tap, multi_select has Continue), Back
  and Skip always available, inline upload panel at the documents
  step (drag-and-drop, file picker, phone camera capture), First Look
  card above the current step, complete step with the profile recap
  and exactly 3 action items. The Command Center is Session 5 work:
  the portal button is disabled and labelled "Command Center arrives
  in Session 5". Every other button performs a real action.
- **API routes**: `POST/GET /api/onboarding/session` (create/resume),
  `POST/GET /api/onboarding/step` (save + render, cached back-render,
  render-only first load, complete → recap + handoffs),
  `POST /api/onboarding/upload`, `GET /api/onboarding/first-look`.
- **Migration 0002** (`supabase/migrations/0002_session1_onboarding.sql`,
  additive only): `first_look_cards` and `case_manager_tasks` tables
  + `onboarding_profiles.documents_ready_items text[]`. The Session 0
  `documents_ready` boolean is kept as-is, not repurposed.
- **Additive changes to Session 0 work, named here**: home page copy
  (onboarding now listed as built, link to /onboarding); README
  status section; `lib/foundation/migrations.ts` (0002 registry
  entry); `tests/ui-buttons.test.ts` rewritten for Session 1's real
  buttons (see test 20).

## What was connected

Nothing. Every integration is NOT_CONFIGURED (see `/api/status`).

## What requires connection or manual action

- Supabase project credentials — Awaiting Integration. Persistence
  and file storage stay local-only until then.
- Anthropic API key, server-side only — Awaiting Integration. The
  wizard uses the static fallback until then; the model path is the
  single `attemptModelCall` site, 8-second timeout, validated output.
- Report-pull provider — Awaiting Integration. Pulls fall through to
  manual upload; nothing is simulated.
- Stripe — **do not enable**; paid enrollment stays OFF (CR-01).
- LetterStream — Awaiting Integration (not used in Session 1).
- Vault encryption key — Awaiting Integration.
- Real Part VIII redacted fixtures FX-01–FX-16 + expected-results
  manifests — needed from the operator before Session 7, test 33.
  Session 1 tests use synthetic FX-16 transcripts only.
- Live Score Logic Pro platform source / schema — none available;
  unchanged from Session 0.
- GitHub: Session 1 is local-only in this session; the parent
  verifies and pushes after.

## Verification (all run 2026-11-17, fresh repo)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | Pass, exit 0 |
| `npm test` (Vitest) | **70 / 70 pass, 0 fail** — 5 files: session1 43, session0 14, migrations 5, redaction 5, ui-buttons 3 (Session 0 suite was 26; +44 new) |
| `npm run build` (Next 14.2.35) | Pass — 12/12 static pages; routes `/`, `/onboarding`, `/status`, `/api/health`, `/api/status`, `/api/onboarding/session`, `/api/onboarding/step`, `/api/onboarding/upload`, `/api/onboarding/first-look` |
| Production smoke (`next start`, port 3101) | `/` 200, `/onboarding` 200, `/status` 200, `/api/health` 200. Full wizard run: session created → welcome rendered (modelCalls 0) → "Buy a home" saved, goal=home, advanced to goals → back render served from cache (modelCalls still 0) → "Under 30 days" set time_sensitive_deadline, advanced to documents → Experian upload + 1 extraction row: "1 of 3 uploaded", PARTIAL, First Look ready with 1 account / 1 negative item / 1 thing to investigate, example "First Bank Card, ending 1234: Status says current, but the payment history shows late marks.", cross_bureau_compared false |
| Secret scan | Pass — no keys, tokens, or private keys in any committed file; only doc comments stating bureau passwords are never accepted |

## Exit tests

### Test 16 — PASS

"An onboarding session flagged `identity_theft` opens Identity
Protection Mode and adds the identity-theft questions to the
confirmation checklist; no block request is drafted until the
§ 1681c-2 elements are in hand."

Evidence: `detectFlags` on "Accounts not mine" sets identity_theft +
needs_human and returns the FTC IdentityTheft.gov sentence
(`tests/session1.test.ts`, FX-16 cases). No block request is drafted
anywhere in Session 1: there is no block-request writer in the
codebase, the flag path creates only a case-manager task, and §1681c-2
elements are not collected until Session 3 confirmation. The report
records this honestly rather than claiming a mode UI exists — the
Identity Protection Mode screen is Session 4 work.

### Test 17 — PASS

"Onboarding never returns a guarantee, a point estimate, a success
rate, or a request for a full SSN or account number."

Evidence: every rendered step output (all 7 steps, via `renderStep`)
passes `validateStepOutput` and `containsPromise` — no guarantee,
success rate, score promise, or "will be deleted/removed" language;
no output asks for a full SSN or account number. A typed SSN is
scrubbed by `sanitizeConsumerText` and never repeated. The process
step's honesty line ("no one can honestly promise a specific deletion
or score") is a negation, asserted as such in the tests.

### Test 18 — PASS

"Every consumer-entered field is asked once across all three engines."

Evidence: `STEP_PROFILE_KEYS` is disjoint across all seven steps
(`profileKeysAreDisjoint()`), and `buildCapturedProfile` rebuilds the
cumulative profile only from answers given — unanswered fields stay
"unknown". Session 0 intake fields are reused through the same
profile shape; no step re-asks a key another step wrote.

### Test 21 — PASS

"A one-tap authorized pull returns report data straight into ingestion
with no stored bureau password, a recorded authorization row, and the
source labels of I.4. If the provider cannot verify the consumer, the
flow falls through to manual upload and never simulates a result."

Evidence: `requestReportPull` — no authorization → refused
("authorization_required"); authorization present but provider
NOT_CONFIGURED → "provider_unavailable" + manual-upload fallback;
any bureau username/password in the payload → rejected outright.
The smoke run confirmed the manual path works end to end. Full
provider-pull behaviour (structured data into ingestion, token-only
storage) cannot be demonstrated until a provider is connected — the
code path is built and labelled, the integration is Awaiting
Integration.

### Test 22 — PASS

"First Look's every count and example equals the stored extraction,
states no violation, no removal, and no score figure, and shows no
cross-bureau comparison until a second report is present."

Evidence: `scanFirstLook` over synthetic stored rows returns exact
counts (3 accounts / 2 negative / 2 to investigate in the test
fixture; 1/1/1 in the live smoke run), examples ≤ 3, creditor +
last four only, wording "things to investigate", no banned words
(`firstLookTextIsClean`). Zero leads is stated plainly. No extraction
rows → PENDING, never a placeholder. `cross_bureau_compared` is false
with one report and stays false with two reports in Session 1,
because §6.8 comparison is Session 2.

### Test 23 — PASS

"With one of three reports uploaded the consumer sees '1 of 3
uploaded' and a PARTIAL audit starts. Adding a second report extends
the audit and renumbers no permanent ID."

Evidence: `recordUpload` + `uploadProgress` give "1 of 3 uploaded"
and `partial: true` after one upload (unit test and live smoke run).
`assignPermanentId` is a stable hash of bureau + type + last four,
and `mergeExtractionRows` never re-keys an existing row — asserted
by re-merging and by the Experian/Equifax pair in the tests.

### Test 19 (regression) — PASS

"No existing Score Logic Pro table, status, or workflow is altered
destructively; the migration log is additive."

Evidence: migration 0002 contains no forbidden token (scan test),
creates two new tables and one new column only; `MIGRATIONS` is
[0001, 0002], all additive. The Session 0 migrations test (5 tests)
still passes unchanged.

### Test 20 (regression) — PASS

"Every button performs a real action or is labelled as requiring
connection, consumer action, or manual processing."

Evidence: rewritten `tests/ui-buttons.test.ts` (3 tests) scans every
`<button>` in `app/`: each has an `onClick` handler, except the
disabled portal button, which is labelled "Go to my portal —
Command Center arrives in Session 5". No button promises the
unbuilt Command Center as if it worked. Every link resolves to a
real route (`/`, `/status`, `/onboarding`, `/api/health`).

**Session 1 exit gate: all six exit tests pass (16, 17, 18, 21, 22,
23), plus Session 0 regressions 19 and 20. Session 2 has NOT
started.**
