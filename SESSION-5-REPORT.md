# Session 5 Report — Command Center and notifications

**Master Prompt:** MUSE AI — Unified Credit Enforcement Operating System, Part I first,
then Part VI.5 (Next Best Action) and VI.7 (Notifications), plus Part III §12–§13
(tracking/notification state). **Exit tests 28, 29, 30 — all PASS.**
Regressions for all prior exit tests (11–15, 5–10, 26, 27, 1–4, 24, 25, 16–18, 21–23,
19, 20) — all PASS. **158 tests total, 0 failures** (131 prior + 27 new).
`npx tsc --noEmit` exit 0. `npm run build` exit 0. Production smoke check on
`next start` (port 3104) passed — see Evidence below.

**Not pushed.** Local commit only; the parent verifies and pushes. Session 6 must
NOT start until michael confirms.

## What was built

### Command Center (`lib/command-center/`, `app/command-center/`)
- `lib/command-center/types.ts` — NextAction (VI.5 states 1–9), EnforcementSummary,
  ProtectionSummary, ActivityItem, DashboardSnapshot, NotificationEventKind (the 15
  VI.7 events), DeliveryStatus, NotificationRecord, NotificationPreferences,
  MailReceivedRecord. Quiet hours default 21:00–08:00, timezone America/Chicago.
- `lib/command-center/assemble.ts` — `assembleInput` reads the Session 0–4 stores
  and builds the dashboard input for one consumer; it never writes a dispute or
  freeze status (I.6 status isolation). The onboarding store has no list function,
  so session ids are registered per consumer (`registerSession` /
  `getRegisteredSession`). `buildFreezeRows` produces one AgencyDashboardRow per
  agency in ALL_AGENCIES (17: 3 bureaus + 14 specialty). `recordMailReceived` /
  `resolveMailReceived` add the consumer-recorded mail marker (see below).
- `lib/command-center/orchestrator.ts` — `selectNextAction` (VI.5 order 1–9),
  `buildEnforcementSummary`, `buildProtectionSummary` (reuses Session 4
  `computeFreezeDashboard`), `buildActivityFeed` (newest first, stored records
  only, max 10), `buildDashboard`, `nextComputedDate`, `openMailMarkers`.
- `lib/command-center/model.ts` — single server-side model-call site
  `attemptCommandCenterModelCall`, always returns NOT_CONFIGURED (same pattern as
  prior sessions). The orchestrator is deterministic rules in code.
- `lib/command-center/store.ts` — in-memory maps for notifications, preferences,
  mail-received markers; `findNotificationByEventKey` (dedupe); module activity log
  on the Session 0 hash chain.
- `lib/command-center/preferences.ts` — `defaultPreferences`,
  `getOrDefaultPreferences`, `updatePreferences` (future notifications only),
  `grantTextConsent`, `handleStopReply` (revokes immediately),
  `unsubscribeEmail`, `isQuietHours` (Intl timezone hour, overnight window).
- `lib/command-center/notifications.ts` — `validateNotificationContent`,
  `buildEventContent` (three-sentence builders for all 15 events, with a separate
  generic lock-screen preview per event — creditor/agency names never appear in a
  preview), `buildDeadlineReminder` (uses Session 3 `computeResponseDeadline`),
  `fireNotification` (dedupe by event key, content validation, per-channel
  delivery attempts with consent/STOP/quiet-hours/digest gates),
  `fireEventNotification` (loads the trigger record from the Session 0–4 stores
  and refuses when the stored evidence does not show the event happened).
- `lib/command-center/fixtures.ts` — synthetic end-to-end scenario (consumer
  `synthetic-consumer-1`) through the REAL engines: onboarding complete with 3
  reports, full FX-01 audit (4 findings, 3 accounts, 3 cards), confirmation set
  with the personal-information card still waiting, 3 Doc D letters drafted, 2
  mailed manually (tracking 9407110200000000000001/…0002, mail date 2026-11-10),
  delivery recorded 2026-11-14 (deadline 2026-12-14), one response recorded as
  corrected, Experian freeze confirmed by official written confirmation,
  ChexSystems with no verified procedure, initial fraud alert active, text consent
  recorded, 10 notifications fired. Stores are cleared first, so it is
  reproducible.
- `app/command-center/page.tsx` — next best action with its primary button,
  account cards grouped, the two track summaries, recent activity, notifications
  with delivery attempts, preferences form (channel, digest, quiet hours, text
  consent grant, STOP, email unsubscribe), "I got mail" button, demo-state seed
  button. Every button has a real onClick; every link is a real route.
- API routes under `app/api/command-center/`: `dashboard` (GET ?consumerId=),
  `notifications` (GET list; POST fire one event — 422 when the stored evidence
  does not show the event), `preferences` (GET/POST, incl. grant_text_consent /
  stop / unsubscribe_email actions), `mail-received` (GET open markers; POST
  record / resolve), `fixtures` (POST builds the scenario, returns dashboard).

### Migration 0006 — additive only
`supabase/migrations/0006_session5_command_center.sql`: creates
`notification_deliveries` and `mail_received_records`; extends the 0001
`notifications`, `notification_preferences`, and `next_actions` tables with
Session 5 columns only; indexes + RLS. No Session 0–4 table, column, or status is
altered or dropped. Registered in `lib/foundation/migrations.ts` (now 6 entries,
all additive).

### Named additive updates to prior work
- `lib/documents/store.ts` — added a `listResponseAudits()` export (Session 3's
  store had only `getResponseAudit`; ResponseAudit carries no consumer id, so
  callers scope via tracking logs). No other change to Session 3 code.
- `app/onboarding/page.tsx` — the disabled portal button labelled "Go to my
  portal — Command Center arrives in Session 5" is now a real Link to
  `/command-center`; the page header comment updated the same way.
- `tests/ui-buttons.test.ts` — `/command-center` added to `routeExists`; hrefs
  are stripped of `#` fragments before checking; the portal-button test now
  requires a real link to `/command-center` and forbids "arrives in Session 5"
  anywhere; the disabled-button allowance now looks for a later session
  (Session 6/7), not Session 5.
- `tests/session1.test.ts` — MIGRATIONS length 5→6, versions list + "0006".
- `app/page.tsx` — Command Center link added; copy updated to include Session 5.
- `README.md` — Session 5 section added; "Not built yet" now lists only
  Sessions 6 and 7.
- `lib/command-center/types.ts` — `EnforcementSummary.auditState` is plain
  language ("Not started" / "Partial audit" / "Full audit"), not bare codes.

## Design decisions (Session 5 scope)
- The Command Center shows ONLY real stored state; every number is computed in
  code from the stores. Empty sections say so plainly ("Not started", "No report
  uploaded yet — the audit has not run.").
- VI.5 state 2 ("response or letter received in the mail to upload") has no
  stored signal in Sessions 0–4, so Session 5 adds a consumer-recorded "mail
  received" marker: the consumer taps "I got mail" on the Command Center; the
  marker is open until a response is recorded afterwards (detected via a tracking
  progress note dated on/after the marker mentioning a response) or the consumer
  resolves it. This is additive Session 5 scope.
- State 5 vs state 8 follow VI.5 verbatim (Tier 6, F-S5-10): state 5 = freeze
  MANUAL_ACTION_REQUIRED / follow-up due / freeze approval
  (AWAITING_CONSUMER_APPROVAL or REQUEST_DRAFTED — the "an approval" half of
  state 5); state 8 = non-freeze consents only (complaint drafts, Track B /
  disclosure offers, lifts awaiting agency confirmation). The earlier split
  (freeze approvals as state 8) was recorded here as a design decision
  without michael's approval; michael has since decided the spec governs,
  so the code and this report now match VI.5.
- State 9's next date is the earliest upcoming date across open tracking response
  deadlines, freeze follow-ups, and fraud-alert expiries; if none exists it says
  plainly that no dates are scheduled.
- "Total agencies" is the whole directory (Session 4's meaning): 17 (14 specialty
  + 3 bureaus); the 14-agency specialty set is `initialSupportedSet`.
- "Items examined" is the audit's extracted items (FX-01: 292), not the account
  count (3 accounts, 4 findings).
- A consumer who has not started at all gets state 7 (upload the reports), not
  state 9 — reports are genuinely required.
- Notification content validation (in code): exactly three sentences in the body;
  preview ≤ 20 words; no SSN pattern; no supplied forbidden identifier values; no
  creditor/agency names in the preview; banned phrases include outcome promises
  ("guarantee", "will be deleted", "will be removed", "score will", "you will be
  approved"), law-breaking claims ("broke the law", "violated the law",
  "illegal"), and noncompliance language ("noncompliant", "missed the deadline",
  "failed to respond in time"). Deadline dates are ISO dates, so the DOB check is
  value-based only (a date-pattern check would false-positive on deadline dates);
  tracking numbers are explicitly allowed in the Mailed body (VI.7 says so) but
  never in the preview.
- Text delivery additionally requires recorded express text consent (separate from
  the onboarding `update_preference` channel); STOP revokes it immediately. A
  digest preference holds individual text/email messages as `queued_digest`.
  Quiet hours default 21:00–08:00 in the consumer's time zone (default
  America/Chicago).
- `oneSentence` normalizes stored text (response next steps, case-team task
  reasons, freeze manual-action steps) to a single sentence so the three-sentence
  shape holds; the stored record is unchanged.

## Bugs found and fixed during this session (all in Session 5 code or tests)
- `item_corrected_or_deleted` was passing the finding id to `getResponseAudit` —
  corrected to parse the audit id from the row's progress note.
- The scenario fixture used the stale draft-time tracking log for the delivery
  update, which would have overwritten the stored "Dispute Sent" statuses back to
  "Not Started" — both the fixture and the test-30 setup now re-read the stored
  log with `getTrackingLog` after mailing.
- The fixture picked the unsigned document from the local draft objects, but
  `signAndSend` does not mutate them, so it picked an already-signed doc — it now
  re-reads stored documents via `getDocument`.
- The fixture never saved the fraud alert (`placeFraudAlert` constructs but does
  not store; the caller must `saveFraudAlert`, as the Session 4 API route does).
- `transitionFreezeStatus` takes a FreezeStatus, not a stage string; the state-5
  test now transitions SUBMITTED → MANUAL_ACTION_REQUIRED (allowed).
- A leftover destructuring artifact in `openMailMarkers` was cleaned up.

## What is connected / what requires connection or manual action
- **Nothing new is connected.** Anthropic, Supabase, LetterStream, and email/SMS
  providers remain NOT_CONFIGURED — no provider keys on file. No live provider
  was called; no send was simulated. Text/email attempts are recorded as
  `not_sent_provider_not_configured`, never as "sent". In-app delivery is
  evidenced by the stored record itself.
- All data is synthetic (FX-01 and the invented consumer Alex Morgan). Real
  redacted Part VIII fixtures are still Awaiting Integration from michael.
- Paid enrollment stays OFF (CR-01). No secrets committed.
- The logo PNG is in the local repo but still excluded from snapshot pushes
  (UTF-8 only), as in Sessions 0–4 — it needs a separate browser upload.

## Exit test results (with evidence)

### Test 28 — PASS
One primary action, chosen by the VI.5 priority order; completing it replaces it
with the next. `tests/session5.test.ts` covers each state 1–9 in isolation:
state 1 (open case-team task beats a missing report), state 2 (mail marker),
state 3 (unsigned MAIL-READY package), state 4 (confirmation card waiting),
state 5 (freeze MANUAL_ACTION_REQUIRED after a real SUBMITTED →
MANUAL_ACTION_REQUIRED transition; a freeze approval is also state 5 per
VI.5 — Tier 6, F-S5-10), state 6 (identity documents missing),
state 7 (report missing; also for a consumer who has not started at all),
state 8 (a non-freeze consent awaiting a decision — complaint draft, Track B /
disclosure offer, or lift awaiting agency confirmation; Tier 6, F-S5-12), state 9 (completed
session, nothing open — "You're up to date", no invented date; next date null
with "no dates are scheduled"). Combined test: package-ready (3) beats
confirmation-waiting (4); signing and mailing every document replaces the
primary action with state 4.

### Test 29 — PASS
Each notification fires once per event, contains no SSN, account number, or
outcome promise, and is sent by text only where text consent is recorded. A STOP
reply ends text messages immediately. Evidence in `tests/session5.test.ts`:
firing `audit_complete` twice returns the first record with
`deduplicated: true` and the count unchanged; firing an event with no stored
evidence is refused (422 in the API, `ok: false` in code); the validator rejects
a crafted SSN (`123-45-6789`), a supplied account number, and "guarantee your
account will be deleted"; text with no consent → `blocked_no_text_consent`, with
consent → `not_sent_provider_not_configured` (never "sent"), after STOP →
`blocked_stop`; every scenario notification preview contains no creditor name
(First Bank Card, Auto Finance Co, Old Store Card, Credit Union Visa, Store
Card), no bureau name, and ≤ 20 words; a channel the consumer did not choose
("portal") yields `blocked_channel_not_chosen` for text and email; in-app
delivery is recorded as `delivered_in_app`.

### Test 30 — PASS
A deadline reminder states the date computed from the recorded receipt date and
never states that a bureau or agency is noncompliant. Evidence:
`buildDeadlineReminder` — receipt 2026-11-14 → 30-day deadline 2026-12-14;
after a free annual report → 45-day deadline 2026-12-29; the validator rejects
"noncompliant … missed the deadline"; a live `response_window_passed`
notification for a row whose deadline (2026-10-01) passed states that date and
contains no noncompliance language.

### Dashboard counts — PASS (supporting evidence)
The synthetic scenario aggregates real stored state: 292 items examined, 4
findings (1 potential / 3 confirmed), 3 documents ready, 2 packages mailed, 1
response received, 1 corrected/deleted, no next deadline (the only dated row is
the corrected one), 17 total agencies / 14 specialty, 1 freeze confirmed, 1
request submitted, 1 active fraud alert, completion rate 1, next action state 3,
3 account cards (1 being disputed, 0 needs answer, 2 looks accurate), 10
activity items, 10 notifications. Empty state: zeros, audit "Not started",
next action state 7, plain-language empty notes. Status isolation: submitting a
second (Equifax) freeze request leaves the enforcement summary identical.
Preferences: changing the channel after notifications fired leaves the fired
records' deliveries unchanged. Migration 0006: no forbidden tokens, creates the
two new tables, extends the three 0001 tables, registered as additive.

## Verification (all run in this session)
- `npx tsc --noEmit` — exit 0.
- `npm test` — **158 passed, 0 failed** (session0 14, session1 43, session2 16,
  session3 13, session4 32, session5 27, ui-buttons 3, migrations 5, redaction 5).
- `npm run build` — exit 0; `/command-center` and `/api/command-center/*`
  routes present.
- Production smoke (`next start`, port 3104): `/api/health` 200,
  `/command-center` 200, empty dashboard 200; POST `/api/command-center/fixtures`
  → 10 notifications, next action state 3, counts as above; GET dashboard after
  seed returns the same state; GET notifications lists 10, all text attempts
  `not_sent_provider_not_configured`; POST an event with no stored evidence →
  422 refused; POST preferences `stop` → text consent revoked
  (`revokedAt` set); POST `mail-received` → marker recorded and the next action
  became state 2 ("You have mail to upload").

## Files changed (local only, not pushed)
- New: `lib/command-center/{types,model,store,preferences,notifications,orchestrator,assemble,fixtures}.ts`,
  `app/command-center/page.tsx`, `app/api/command-center/{dashboard,notifications,preferences,mail-received,fixtures}/route.ts`,
  `supabase/migrations/0006_session5_command_center.sql`, `tests/session5.test.ts`,
  `SESSION-5-REPORT.md`.
- Modified: `lib/documents/store.ts` (added `listResponseAudits()` export),
  `lib/foundation/migrations.ts` (0006 entry), `app/onboarding/page.tsx` (portal
  button is now a real link to /command-center), `app/page.tsx`, `README.md`,
  `tests/session1.test.ts`, `tests/ui-buttons.test.ts`.

## Session 6 must NOT start
Staff console (tests 31, 32) awaits michael's confirmation, per I.15.
