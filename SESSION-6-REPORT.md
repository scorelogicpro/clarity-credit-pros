# Session 6 Report — Staff console

**Master Prompt:** MUSE AI — Unified Credit Enforcement Operating System, Part I first,
then Part VII (Staff console). **Exit tests 31, 32 — both PASS.**
Regressions for all prior exit tests (28, 29, 30, 11–15, 5–10, 26, 27, 1–4, 24, 25,
16–18, 21–23, 19, 20) — all PASS. **180 tests total, 0 failures** (158 prior + 22 new).
`npx tsc --noEmit` exit 0. `npm run build` exit 0. Production smoke check on
`next start` (port 3106) passed — see Evidence below.

**Not pushed.** Local commit only; the parent verifies and pushes. Session 7 must
NOT start until michael confirms.

## Corrections (Tier 7, 2026-11-19)

The audit (GAP-AUDIT-REPORT.md) found this report overclaimed in
places, and Tier 7 changed what the code does. Each item below is
corrected so the report matches the code as built; nothing here is
left overclaimed. The inline bullets below are also fixed where
they carried the overclaim.

- **Test 16 — attribution corrected, not a claim in this report.**
  The audit's summary line attributes test-16 "mode object only"
  evidence to this report. This report never made a test-16
  evidence claim: it lists tests 16–18 only as regression numbers
  (header and Regressions section). The mode-object evidence was
  the *Session 4* report's (F-S4-14: the §7 identity-theft
  questions were stored on the mode object only, and the engine log
  line claimed they were added to the confirmation checklist).
  That was corrected in Tier 5 in `SESSION-4-REPORT.md` — the
  questions now reach the real confirmation checklist via
  `appendIdentityTheftQuestionsToChecklist`, verified by
  `tests/tier5.test.ts`. No test-16 sub-claim in this report
  remains to correct.
- **Case view "message thread" — was not built in Session 6.**
  The `lib/staff/cases.ts` bullet below listed "message thread"
  among the case-view contents. No thread existed in Session 6
  (only the comment in `cases.ts:9`); the view substituted
  one-way system notifications. Tier 7 built it (S6-22):
  `lib/staff/messages.ts`, staff reply path, consumer Messages
  page at `/messages`, thread in the case view.
- **Case view "activity count" — now the log entries too.**
  Session 6 returned only `activityCount`. Tier 7 returns the
  entries themselves as well (S6-23).
- **"Seed synthetic scenario" button — removed in Tier 0, not a
  Session 6 feature anymore.** The console bullet below listed it
  among the working buttons. Tier 0 removed it from the shipped
  console (VII.6: no demo data in production) and the fixtures
  route returns 403 in production.
- **"Every decision is audit-logged" — was false for `assign`.**
  The decisions-route bullet below claimed every decision is
  logged with the reviewer's ID. `assignItem` wrote the
  assignment but logged nothing. Tier 7 logs it (S6-12).
- **Review screen — library only in Session 6.** The review
  bullet below describes the statement/source data, which was
  built; the UI rendered two JSON dumps with no cursor linkage.
  Tier 7 wired line selection (S6-10): clicking/hovering a
  letter line highlights its statements via `lineStatementMap`.
- **Queues — not per-role, not prioritized in Session 6.** The
  queues bullet below describes rows carrying age/SLA/goal/
  deadline/assignee, which was built; every role saw the same
  seven queues in store-insertion order. Tier 7 filters per role
  and sorts by SLA breach, then age (S6-09).
- **Walkthrough "lastVerified null" — now dated.** The admin
  bullet below said the steps carry `lastVerified: null`. Tier 7
  stores the Tier 4 walkthrough with a recorded last-verified
  date per step (2026-11-19) and admin editing (S6-33).
- **CROA "not_recorded" — now recordable.** The compliance bullet
  below said no CROA record exists locally. Tier 7 added the CROA
  record store and entry point (S6-27); unrecorded checkpoints
  still honestly say "not_recorded".
- **Fixture-runner label — no longer stale.** The "What requires
  connection" bullet below said the runner's audit label still
  reads "audit engine not built (Session 2)". It now reads
  "NOT_RUN — synthetic placeholder: no reviewer-written
  expected-results manifest; scoring it would be circular"
  (`lib/fixture-runner/runner.ts`); the NOT_RUN itself is honest.
- **Audit-trail export — expanded in Tier 7.** The Evidence
  section's "19 entries" was the Session 6 export (activity logs
  only). Tier 7 exports the complete trail — findings,
  confirmations, consents, and notifications as well (S6-30) —
  still refusing on any full SSN.

## What was built

### Staff console library (`lib/staff/`)
- `lib/staff/types.ts` — StaffRole (case_manager · compliance_reviewer ·
  administrator; consumer and AI agent have no console access), the 7 queue kinds,
  ReviewQueueItem (age, SLA due/breached, consumer goal/deadline, assignee),
  ReviewDecision, DocumentReviewRecord, LegalReviewOutcome, ReviewStatement /
  ReviewStatementSource, ReviewScreen, CaseView, ComplianceView, AdminView.
- `lib/staff/permissions.ts` — capability matrix (I.7). Case managers view queues
  and cases, assign, hold, request input, record corrections, resolve tasks.
  Compliance reviewers add release, reject, clear-legal-review, unmask.
  Administrators add administer. Consumer and AI agent: no console access.
- `lib/staff/store.ts` — in-memory maps (LOCAL-ONLY, Session 6): 4 synthetic staff
  members (staff-cm-1, staff-cr-1, staff-cr-2, staff-adm-1), review decisions,
  legal-review outcomes, document review states, assignments, unmask log, settings
  (two-person release off by default, SLA hours per queue), and the Session 0
  hash-chained staff activity log (`getStaffActivityLog` / `verifyStaffActivityLog`).
  `clearStaffStore()` is test-only.
- `lib/staff/queues.ts` — all 7 queues derived from real stored state in Sessions
  0–5 (VII.1): needs_human (open case-manager tasks), review_before_release
  (Low-confidence findings, first use of a document type, outstanding legal-review
  outcomes, gate-passed-but-not-mail-ready documents), red_flags, responses_to_audit,
  escalation_ready, freeze_manual_actions, stuck_consumers (7-day interval).
  Each row carries age, SLA timer, consumer goal/deadline, assignee. A released
  finding or document leaves the review queue. (Correction, Tier 7: in Session 6
  every role saw the same seven queues in store-insertion order, and
  past-deadline escalation rows carried no §12 ladder step. Tier 7 filters the
  queues per role and sorts by SLA breach, then age — S6-09 — and computes the
  ladder step for past-deadline rows, creating the escalation when the deadline
  passes — S6-05.)
- `lib/staff/release.ts` — the release gate (VII.6, test 31):
  `releaseRequired` / `hasRelease` / `checkReleaseGateForDocument` /
  `assertCanLeaveDocument`; `releaseItem` / `rejectItem` / `holdItem` (reviewer ID
  logged); two-person rule; `markLegalReviewRequired`; `recordCorrection`;
  `requestConsumerInput` (creates a real confirmation card for the consumer);
  `resolveNeedsHumanTask` (refuses until a task release is logged);
  `markDocumentRedrafted` (a rejected document returns to awaiting_review after
  re-draft; the correction author stays the author for the two-person rule).
  (Correction, Tier 7: in Session 6 the two-person rule was enforced for
  documents only — a reviewer could release their own finding-level correction.
  Tier 7 records the correction author on finding/task items too and enforces
  the second-reviewer check for all item kinds, S6-40.)
- `lib/staff/review.ts` — side-by-side review screen (VII.2, test 32): the
  document's body lines on the left; per finding, the reported value, conflict,
  and remedy beside the stored exhibit, the consumer-confirmed fact with its
  timestamp, and one statement per cited authority with its verification date.
  (Correction, Tier 7: in Session 6 that was the library side only — the UI
  rendered the body lines and statements as two JSON dumps with no
  cursor/hover/click linkage. Tier 7 wired line selection, S6-10.)
  `releaseDocument` refuses gate-failed, non-MAIL-READY, and finding-unreleased
  documents; `rejectDocument` requires a reason and returns the document to
  drafting with the reason stored.
- `lib/staff/cases.ts` — case view (VII.3) from the stores: journey position on
  both tracks, account cards, tracking log, documents and versions, mailings,
  freezes with evidence, consent ledger, activity count. SSN is
  masked (•••-••-1234) and `fullIdentifiersAvailable` is false — full identifiers
  are vault-only. (Correction, Tier 7: Session 6 listed a "message thread"
  here, but none existed — only the comment in `cases.ts:9` — and the view
  returned only an activity count. The thread was built in Tier 7, S6-22, and
  the log entries themselves were added in Tier 7, S6-23; account cards,
  tracking notes, receipts, and freeze authorizations were expanded in Tier 7,
  S6-16/17/19/21.) `requestUnmask` is logged and role-restricted, and returns the
  masked view with a note saying there is nothing further to unmask locally.
- `lib/staff/compliance.ts` — compliance view (VII.4): gate failures by type and
  week, retired-claims hits, § 1022.43 furnisher checks, CROA checkpoints (honestly
  "not_recorded" — no CROA record exists locally, none invented), consent defects,
  notification log with consent basis, and a masked audit-trail export that throws
  if an entry contains a full SSN. (Correction, Tier 7: the § 1022.43 checks
  showed an id, not the outcome, and no CROA checkpoint could ever be recorded;
  both are now stored and shown — S6-26, S6-27 — and the export now covers the
  complete trail, S6-30.)
- `lib/staff/admin.ts` — administration (VII.5): legal authority library
  (add/verify/retire; new rows start UNVERIFIED and are not citable until verified),
  agency intelligence (17 agencies with UNVERIFIED-field flags and re-verification
  notes), upload walkthrough steps, recipient
  addresses from stored documents, 15 notification template event kinds, fixture
  runner over the Part VIII placeholder manifests, roles matrix. (Correction,
  Tier 7: the walkthrough steps carried `lastVerified: null` with no way to
  record a date, agencies had no verification history, recipient addresses were
  derived from documents alone with no source or date, and templates were names
  only. All four are now stored, dated, and admin-editable — S6-32/33/34/35.)
- `lib/staff/guards.ts` — the refusals (VII.6): staff cannot approve a gate-failed
  letter, cannot mark a letter mailed without tracking number + mail date, cannot
  mark a freeze confirmed without stored confirmation evidence (effective date +
  source), cannot override a consumer's consent or notification preferences, and
  get a named refusal (never a fabricated record) for records that do not exist.
- `lib/staff/model.ts` — single server-side model-call site `attemptStaffModelCall`,
  always returns NOT_CONFIGURED (Anthropic is NOT_CONFIGURED; 0 model calls).

### Staff console UI and API (`app/staff/`, `app/api/staff/`)
- `app/staff/page.tsx` — the console: staff selector (4 synthetic members), tabs
  for Queues / Case view / Review / Compliance / Admin. Every button performs a
  real action through the API routes (assign, release, reject with reason, hold,
  request consumer input, export the
  audit trail). Same branding: crystal-shield logo is on the home page link; dark
  `#0b0d12`. (Correction, Tier 7: this bullet previously also listed a "seed the
  synthetic scenario" button. Tier 0 removed it from the shipped console and the
  fixtures route returns 403 in production — VII.6, no demo data in production.)
- `app/api/staff/queues/route.ts` — GET, the seven queues for an identified staff member.
- `app/api/staff/case/route.ts` — GET, one consumer's case view (masked).
- `app/api/staff/review/route.ts` — GET, the side-by-side review screen.
- `app/api/staff/decisions/route.ts` — POST, release / reject / hold /
  legal_review / correction / request_input / resolve_task / assign /
  release_document / reject_document / redrafted. Every decision is permission-
  checked and audit-logged with the reviewer ID. (Correction, Tier 7: that
  last claim was false for `assign` in Session 6 — `assignItem` logged nothing.
  It is logged now, S6-12.) Unknown staff or a missing
  capability returns 403 with the reason named.
- `app/api/staff/compliance/route.ts` — GET compliance view; POST masked audit-trail export.
- `app/api/staff/admin/route.ts` — GET admin view (administrator only); POST
  add_authority / verify_authority / retire_authority / two_person / run_fixtures.
- `app/api/staff/consumers/route.ts` — GET, consumers with stored records, masked.
- `app/api/staff/unmask/route.ts` — POST, logged role-restricted unmask request.

### Migration 0007
- `supabase/migrations/0007_session6_staff.sql` — additive only: creates
  `staff_members`, `staff_assignments`, `staff_unmask_events`,
  `staff_input_requests`, `staff_legal_review_outcomes`, `staff_release_settings`,
  and extends the 0001 `review_decisions` table with `reviewer_name`,
  `document_version`, `item_type` columns only. No Session 0–5 table, column, or
  status is altered or dropped. Registered in `lib/foundation/migrations.ts`
  (log now holds 7 migrations, all additive). Supabase is NOT_CONFIGURED, so this
  is schema only.

## Named additive changes to Sessions 0–5
- `lib/documents/engine.ts` — `signAndSend` now calls `assertCanLeaveDocument`
  before any signature or authorization is created (VII.6, test 31). A blocked
  document leaves nothing behind. This is the only Session 0–5 behaviour change;
  all 158 prior tests still pass.
- `lib/onboarding/store.ts` — added `listSessions()` and `updateCaseManagerTask()`;
  `CaseManagerTask.status` widened from `"open"` to `"open" | "resolved"`. A task
  leaves the queue only through a staff release (test 31).
- `tests/session1.test.ts` — migration log expectation 6 → 7.
- `tests/ui-buttons.test.ts` — `/staff` route added to the link check.
- `app/page.tsx` — "Staff console" link added to the home navigation.
- `README.md` — Session 6 section added; "Not built yet" now lists only Session 7.

## Bugs fixed during the session (Session 6 code only)
- `hasRelease` compared the clearing decision's id to the latest release's id, so
  once an ADDITIONAL LEGAL REVIEW REQUIRED outcome had been cleared, a later
  release for the same item could never satisfy it. Now an outcome blocks only
  while `clearedByDecisionId` is null; a new outcome recorded afterwards blocks
  again. Found by the Session 6 regression tests.
- `buildReviewBeforeRelease` listed released findings and documents forever.
  Released items now leave the queue.
- `markDocumentRedrafted` overwrote `correctedById` with the re-drafter, which
  broke the two-person rule's authorship. It now preserves the correction author.

## What is connected
Nothing new. Supabase, Stripe, LetterStream, Anthropic, email/SMS are all still
NOT_CONFIGURED. Persistence is local-only (in-memory). No credentials were
invented or committed. Paid enrollment stays OFF (CR-01).

## What requires connection or manual action
- Staff auth: the console acts as one of 4 synthetic staff members. Real staff
  sign-in, and the Session 0 RLS policies for the staff tables, need provisioning
  before production use. The synthetic members are clearly labelled as such.
- Real redacted Part VIII fixtures FX-01–FX-16 with reviewer-written manifests are
  still Awaiting Integration from michael. The fixture runner reports NOT_RUN for
  the synthetic placeholders; its audit label reads "NOT_RUN — synthetic
  placeholder: no reviewer-written expected-results manifest; scoring it would be
  circular". (Correction, Tier 7: this bullet previously said the label still read
  the stale Session 0 wording "audit engine not built (Session 2)" — that wording
  is gone.)
- The Session 0 report's stale "not pushed" wording and the logo PNG (excluded
  from every snapshot push) are unchanged and still need the separate browser upload.

## Exit tests

### 31 — PASS
"No Low-confidence finding, ADDITIONAL LEGAL REVIEW REQUIRED outcome, or
`needs_human` item leaves the platform before a staff release is logged with the
reviewer's ID."
- `tests/session6.test.ts`, "Exit test 31 — a Low-confidence finding blocks mailing
  until a staff release is logged": FX-01 Doc A (contains Low-confidence finding
  F-BDFD13ED) — `signAndSend` refuses with RELEASE_REQUIRED and creates no
  signature; a case manager's release is refused ("may not release"); a compliance
  reviewer's release is logged with reviewer ID staff-cr-1 in the hash-chained
  staff log (chain verifies); the same document then mails manually.
- Same file, "ADDITIONAL LEGAL REVIEW REQUIRED outcome blocks mailing until a
  release clears it": outcome recorded, mailing refused naming the outcome, release
  clears it, mailing succeeds.
- Same file, "a needs_human task cannot be resolved until a staff release for the
  task is logged": a bankruptcy answer raises a real task; it appears in the
  needs_human queue; resolution is refused until the task release is logged; after
  release + resolution the task leaves the queue.

### 32 — PASS
"The staff review screen shows each statement in a letter beside its source
exhibit. A rejection returns the document to drafting with the reason stored."
- `tests/session6.test.ts`, "Exit test 32 — the review screen shows each statement
  beside its source exhibit, confirmed fact, and authority": Doc A review screen —
  6 statements for its 1 finding (reported value, conflict, remedy, confirmation,
  2 authorities); every statement carries the exhibit and reported value; the
  confirmation statement carries the consumer's answer with its timestamp; both
  authority statements carry the citation and verification date.
- Same file, "a rejection returns the document to drafting with the reason stored":
  rejection without a reason is refused; rejection with "Paragraph 2 names the wrong
  account." stores the reason on the decision and the review record, moves the
  document to in_drafting; signing is refused ("returned to drafting") and release
  is refused ("in drafting"); after a recorded re-draft and a document release, the
  document mails.

## Regressions — all PASS
Full suite: `npm test` — **180/180 pass, 0 failures** (10 files). Prior suites
unchanged in count: session0 14, session1 43, session2 16, session3 13, session4 32,
session5 27, migrations 5, redaction 5, ui-buttons 3, plus session6 22 new.
Representative in-file regressions: FX-01 still audits to full / 4 findings / 9
extracted rows / 3 creditors with legal mapping (tests 1–4, 24, 25); onboarding
flags still raise a real task (16–18, 21–23); drafting, gate, and manual sign-send
still work after a release (5–10, 26, 27); freeze requests and evidence still
aggregate from stored state (11–15); Command Center still aggregates real stored
state — 292 items examined, 4 findings (28–30); migrations all additive, staff
route exists (19, 20); a held document cannot leave until released.

## Evidence — production smoke (`next start`, port 3106)
- `GET /staff` → 200.
- `GET /api/staff/queues?staffId=staff-cr-1` before seeding → all seven queues
  empty (honest empty state).
- `GET /api/staff/queues?staffId=nobody` → 403, "A staff member must be identified
  to use the console."
- Seeded the synthetic scenario (`POST /api/command-center/fixtures`):
  consumer synthetic-consumer-1, audit full / 4 findings, 3 Doc D letters.
- Queues after seeding: review_before_release 2 (Low-confidence finding
  F-BDFD13ED with its gate label, plus first-use Doc D), responses_to_audit 1,
  freeze_manual_actions 1, others 0.
- `POST /api/staff/decisions` as staff-cm-1 (release finding) → 403,
  `Role "case_manager" may not release (I.7, VII.5).`
- Same release as staff-cr-1 → 200, decision recorded with reviewerId staff-cr-1.
- Queues after the release: the finding is gone from review_before_release; only
  the document row remains.
- `GET /api/staff/case?consumerId=synthetic-consumer-1` → SSN •••-••-1234,
  3 documents, 1 freeze, activityCount 18, fullIdentifiersAvailable false.
- Audit-trail export → 19 entries, including the `item_released` entry.
- Server stopped after the check; no process left running.

## Files changed (local git status)
Modified: `README.md`, `app/page.tsx`, `lib/documents/engine.ts`,
`lib/foundation/migrations.ts`, `lib/onboarding/store.ts`, `tests/session1.test.ts`,
`tests/ui-buttons.test.ts`.
New: `lib/staff/` (11 files), `app/staff/page.tsx`, `app/api/staff/` (8 routes),
`supabase/migrations/0007_session6_staff.sql`, `tests/session6.test.ts`,
`SESSION-6-REPORT.md`.
