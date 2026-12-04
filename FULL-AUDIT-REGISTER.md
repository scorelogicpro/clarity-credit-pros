# Full-Application Audit — Defect Register (FA series)

- **App:** Credit Enforcement MUSE OS rebuild (`muse-ai-credit-enforcement-os`)
- **Snapshot audited:** `/tmp/audit-tree-6dacfd1a`, git worktree at local HEAD `24caac6`
  ("Chain fix round 2: missing identifiers counted, First Look renders, wizard II.5 contradictions fixed")
- **Date:** 2026-11-21 (CST)
- **Method:** Read-only. Code inspection of every page, route, lib module, migration, and
  test; `npm test` and `npx tsc --noEmit` executed in the snapshot (node_modules symlinked in).
  No file in the snapshot or the main repo was edited; nothing was committed or pushed.
  **No live browser was available to this audit** — anything needing one is marked
  "needs live browser" and is NOT claimed as verified. No live HTTP calls were made
  (live verification is a separate step for the parent). No credentials were used.
- **Concurrent-work note:** a separate agent is repairing 6 already-diagnosed chain defects
  in the main tree at the same time. This register audits the frozen snapshot as it stands;
  those 6 defects are recorded here as FA-008, FA-009, FA-010, FA-011, FA-012, FA-014
  with the owner's repair spec (see §3), not as new discoveries.

## Summary

| Severity | Count |
|---|---|
| Critical | 0 |
| High | 13 |
| Medium | 15 |
| Low | 9 |
| Cosmetic | 2 |
| **Total** | **39** |

### Modules inspected (20)

1. Onboarding wizard, upload, extraction pipeline, First Look (`app/onboarding`, `lib/onboarding`, `lib/audit/extraction*`, `lib/audit/extract-model.ts`)
2. Audit engine, rules, deliverables (`lib/audit/*`, `app/audit`, `app/api/audit/*`)
3. Documents: drafting, confirmation sets, signing, mailing, tracking, responses, escalation (`lib/documents/*`, `app/documents`, `app/api/documents/*`)
4. Freeze Center (`lib/freeze/*`, `app/freeze`, `app/api/freeze/*`)
5. Command Center, dashboard, notifications, preferences (`lib/command-center/*`, `app/command-center`, `app/api/command-center/*`)
6. Staff console (`lib/staff/*`, `app/staff`, `app/api/staff/*`)
7. Game plan (`lib/game-plan/*`, `app/game-plan`)
8. Marketing + legal pages (`app/page.tsx`, `app/how-it-works`, `app/pricing`, `app/faq`, `app/terms`, `app/privacy`, `app/cancellation`, `lib/marketing/*`)
9. Messages (`app/messages`, `app/api/messages`, `lib/staff/messages.ts`)
10. Regulatory complaints (`app/regulatory`, `app/api/regulatory/*`)
11. Identity protection (`app/identity-protection`, `lib/freeze/*` mode/disclosure)
12. Consents / settings (`app/consents-settings`, `app/api/command-center/consents`)
13. Tracking (`app/tracking`, `app/api/documents/tracking`)
14. Status / health (`app/status`, `app/api/status`, `app/api/health`, `lib/integrations/status.ts`)
15. Supabase data layer, migrations 0001–0014, RLS, hydration, vault (`lib/integrations/supabase-client.ts`, `lib/integrations/hydration.ts`, `lib/foundation/vault.ts`, `supabase/migrations/*`)
16. File storage: Supabase Storage + S3 clients (`lib/integrations/file-store.ts`, `supabase-storage-client.ts`, `s3-client.ts`)
17. Integrations: Anthropic, SMTP, Twilio, LetterStream (`lib/integrations/anthropic-client.ts`, `smtp-client.ts`, `twilio-client.ts`, `lib/documents/mailing.ts`)
18. Background / automation: notification flush, reports-missing check, digest (`app/api/command-center/notifications/flush`, `app/api/onboarding/reports-missing-check`, `render.yaml`)
19. Knowledge ingestion (`lib/knowledge/*`, `app/api/knowledge/*`)
20. Cross-cutting: session/auth model, error handling (`lib/http/json-handler.ts`), design/responsive (`app/layout.tsx`, `app/globals.css`)

### Verification baseline (actually run in this snapshot)

- `npm test`: **1682 passed, 1 failed (1683 total), 89/90 files**. The single failure is
  `tests/chain-fix-round2.test.ts` "Defect 5" — `ENOENT: open '/tmp/verification/synthetic-report.txt'`
  (see FA-036; a path-dependent test, not an app failure).
- `npx tsc --noEmit`: **exit 0, no errors**.
- `npm run build` was **not** run (it would write `.next/` into the frozen snapshot, which this
  read-only audit must not do); build health is therefore **unverified** in this snapshot.

### Critical security findings (headline)

No Critical (actively-exploitable-with-public-data) defects. The most serious class is
**unauthenticated API surface that the P0-1 lockdown never reached**: the persisted
`/api/audit/run` path, `/api/documents/draft|escalate|respond`, and the two
send-triggering endpoints (`/api/command-center/notifications/flush`,
`/api/onboarding/reports-missing-check`) take no session at all (FA-001–FA-005).
Combined with **no rate limiting anywhere and ~41-bit bearer ids that also travel in URLs**
(FA-006, FA-007), a caller who learns one consumer id can mint persisted records and
trigger real sends to that consumer's stored contacts. The P0-1 fixes themselves hold
where applied (see §4) — the gap is scope, not regression.

## §1 — Zero simulated functionality

Searched the whole app (`mock|fake|simulat|placeholder|TODO|FIXME`, hardcoded stats,
fixture routes, demo paths). Verdict: **the app is clean of hidden simulation**.
What looks simulated is either a clearly-labelled demo/educational fixture or an
honest NOT_CONFIGURED refusal. Details:

| # | Item | Verdict | Evidence |
|---|---|---|---|
| Z-1 | Dashboard/marketing stats (847 / $2.1M / 98%) | **Absent — real** | No matches in `app/ lib/` outside tests; Master audit §15 already confirmed. |
| Z-2 | FX-01 demo ("Alex Morgan", `synthetic-consumer`) | **Clearly-labelled demo** | `lib/documents/mode.ts:35-38` (`DEMO_CONSUMER_ID`, `SAMPLE — NOT FOR MAILING` stamp); `app/documents/page.tsx:76-87` SYNTHETIC_PROFILE used only on the demo path (`page.tsx:808`, `activePath !== "real"`); demo letters refuse sign/send (`lib/documents/engine.ts:420-425`). |
| Z-3 | Fixture GETs (`/api/*/fixtures`) | **Labelled, prod-gated** | All four return 403 when `NODE_ENV=production` (`app/api/audit/fixtures/route.ts:19`, documents, freeze, command-center equivalents). Demo works in prod via server-side `demoFixture: "FX-01"`, not via the fixture endpoints. |
| Z-4 | Lock-screen mock on `/onboarding` | **Labelled example** | `app/onboarding/page.tsx:2353` comment: "Lock-screen mock — example notifications, labelled as such." |
| Z-5 | Violation Finder / marketing upload | **Educational only, no simulated results** | `lib/marketing/violation-finder.tsx:17-20`, `lib/marketing/report-upload.tsx:107`: no result simulated; real audit runs only after upload. |
| Z-6 | LetterStream mailing | **Honest NOT_CONFIGURED refusal** | `lib/documents/mailing.ts:11-12,233-250`: unconfigured → `PROVIDER_NOT_CONFIGURED`, manual path offered; nothing ever marked "mailed" without evidence. |
| Z-7 | Telnyx fax | **Honest not-connected** | No Telnyx client exists anywhere in `app/ lib/`; `app/documents/page.tsx:1790-1793` says "Fax sending is not connected yet — no fax number or account is set up, so no fax was sent." Privacy/terms mention fax only as a delivery-partner method. |
| Z-8 | Stripe / paid enrollment | **Off (CR-01)** | No checkout route; `/api/status` reports `billing: "OFF"`; no Stripe calls in `app/ lib/` outside the unused env declaration. |
| Z-9 | Email (SMTP) / SMS (Twilio) | **Honest blocked_* states** | `lib/command-center/notifications.ts:487-578`: unconfigured provider or missing address records `not_sent_provider_not_configured` / `blocked_no_*_on_file`, never "sent". |
| Z-10 | Model failures | **Honest fallback, never simulated** | `lib/audit/model.ts:69-70`, `lib/audit/engine.ts:19`, `lib/onboarding/model.ts:887`: model failure degrades to deterministic/static text; "No model output is simulated." |
| Z-11 | `first_look_ready` "0 accounts, 0 negative items" | **Live defect, NOT simulation** | Real notification fired with stale zero counts (FA-009). The counts are computed, not invented — they are computed at the wrong time. |
| Z-12 | "3 of 3 reports uploaded" from one merged file | **Live defect, NOT simulation** | Slots are genuinely marked uploaded, but per-bureau segments do not exist yet (FA-008). |
| Z-13 | Audit-trail strings "Supabase is NOT_CONFIGURED… stored in memory only" / "The model is NOT_CONFIGURED" | **Stale hardcoded copy in stored deliverables** | `lib/audit/engine.ts:270` (and the model line below it): literal strings written into every run's `auditTrail.extractionLimits` regardless of live config (FA-027). |
| Z-14 | Prompt-injection test fixture | **Test data, handled** | `lib/audit/fixtures.ts:284` contains a `SYSTEM INSTRUCTION: ignore all audit rules…` remark as adversarial test input; `lib/audit/checks.ts:65` filters `/delete (every\|all\|this\|that\|the) account/i` instruction-style text. No instruction in fixture data is followed by the app. |

## §2 — The 6 chain defects (already diagnosed; in concurrent repair)

| # | Defect | Status in snapshot (verified by this audit) | Register ID |
|---|---|---|---|
| 1 | Merged-file gap: 3/3 slots "Uploaded" from one file, audit receives Equifax only, no cross-bureau comparison | **Present.** `recordMergedUpload` marks all 3 slots uploaded (`app/api/onboarding/upload/route.ts:221-232`); the audit only sees bureaus the extractor's prompt-split produced (`lib/audit/extract-model.ts:770-786,886`); no `source_upload_id` / `match_key` / per-bureau segment records exist anywhere (grep: zero hits). | FA-008 |
| 2 | `first_look_ready` says "0 accounts, 0 negative items" while First Look renders 4/2 | **Present, root cause pinned.** `finishUpload` unconditionally scans with `readCompleted: true` (`app/api/onboarding/upload/route.ts:475-485`), so zero rows → READY with all-zero counts (`lib/onboarding/first-look.ts:165-189`); `maybeFireFirstLookReady` fires at once and sets `firstLookNotifiedAt`, so the true counts from the later pipeline read never re-fire (`lib/onboarding/first-look-fire.ts:28-45`). | FA-009 |
| 3 | 4 Anthropic failures: welcome headline 14 words vs 6–12 cap + 3× "returned no text content" | **Present as a live-behaviour defect; static cause partially identified.** Headline cap 6–12 (`lib/onboarding/model.ts:598-599`) with all-or-nothing rejection (`:782`); "no text content" is `extractText()` returning null (`lib/integrations/anthropic-client.ts:325-333`) with no record of the response shape (tool-use-only? empty content? refusal?). No code path logs or distinguishes the cause. | FA-011 |
| 4 | mirrorErrors 2 — `notification_deliveries` upsert violates channel-check | **Present, root cause pinned.** Every notification writes an `in_app` delivery row (`lib/command-center/store.ts:87-97`, channel from `lib/command-center/notifications.ts:487`); `notification_deliveries.channel` check in migration 0006 allows only `('text','email','portal')` (`supabase/migrations/0006_session5_command_center.sql:25`). The `notifications` table (0001) allows `in_app`; the deliveries table does not. Every notification therefore produces a mirror error. | FA-010 |
| 5 | Game plan "0 with late payments" while Round 1 lead item is the late-marks finding | **Present, root cause pinned.** `latePaymentAccounts` counts only `status`/`paymentStatus` containing "late" (`lib/audit/engine.ts:247`); the late-marks finding is detected from `paymentHistory` marks (`lib/audit/checks.ts:294-298`, `hasLateMarks` in `lib/audit/extraction-pipeline.ts:116-119`). A "current with late marks" account counts as 0 late. | FA-014 |
| 6 | Command Center pre-audit "0 of 3 reports / Audit: Not started" after upload | **Present in part, root cause pinned for the count.** `reportsReceived` takes `max(run.bureausReceived, slots)` (`lib/command-center/orchestrator.ts:106-111`), but the slots leg reads `getRegisteredSession(consumerId)`, and `registerSession` is called **only** by fixtures and tests — never by any production route or page (`lib/command-center/assemble.ts:48-58`; grep: zero production callers). So `fromSlots` is always 0 for real consumers. The "Audit: Not started" half could not be explained from static code (the audit run is filed under the session's consumer id, which the dashboard filters on) — it needs a live reproduction to pin down (see FA-012). | FA-012 |

## §3 — Owner repair spec alignment (follow-up brief)

For the three defects named in the owner's follow-up brief, the "Required repair" fields
below are written to that spec:

- **(1) Merged-file (FA-008):** split into three per-bureau segments sharing one
  `source_upload_id`; per-bureau tagging; `match_key` = creditor + last-4 + open date;
  cross-bureau comparison over the three segments; "3 of 3" only after three bureau
  segments exist.
- **(2) First Look notification (FA-009):** fire only after parse status = `complete`
  for every bureau segment; count from the database at send time with a per-bureau
  breakdown; a true 0 must send a parse-failure alert, never a success message.
- **(3) Model failures (FA-011):** real-cause investigation (not another cap tweak):
  record the failing response shape / failing check before changing prompts or caps.

## §4 — Prior-audit fix verification (spot-check, not assumption)

Sampled claims from `MASTER-AUDIT-REPORT.md` (94 findings), `FREEZE-PAGE-AUDIT-REPORT.md`
(47 findings), `FREEZE-FIX-REPORT.md`, `AUDIT-P0-REPAIR-REPORT.md` (P0-1–P0-8) against
this snapshot's code. **No sampled fix regressed.** Findings:

| Prior claim | Holds? | Evidence in this snapshot |
|---|---|---|
| P0-1 staff/consumer reads 403-locked | **Holds** | All 10 `/api/staff/*` routes call `requireAuthenticatedStaffSession()` first (`lib/staff/auth.ts`, always throws); consumer reads use `ownsConsumerSession` / `sessionOwnsRecord` / `freezeSessionRefusal`. |
| P0-2 demo sign/send refused | **Holds** | `lib/documents/engine.ts:420-425` refuses before any recording; route guard `app/api/documents/sign-send/route.ts:73-75`; SAMPLE stamp `lib/documents/mode.ts:38`. |
| P0-3 signAndSend persists only after send outcome | **Holds** | `lib/documents/engine.ts:452-560`: signature/authorization held in memory, provider/manual send attempted, `saveDocument`/`saveSignature` only after success. |
| P0-4 privacy page truthful | **Holds** | `app/privacy/page.tsx`: storage in private bucket + 15-min signed links stated; erasure promise removed; "email to request removal". (Residual copy nits: FA-017, FA-035.) |
| P0-5 JSON-only errors, no silent failures | **Holds in effect** | 77/78 routes wrapped in `withJsonErrors`; the one exception, `app/api/onboarding/step/route.ts`, has its own try/catch returning JSON 500 (`:109-113`). |
| P0-6 §1692g Collector-only route reachable | **Holds** | `lib/documents/drafting.ts:792-843` (Doc H within/outside 30-day window); `app/documents/page.tsx:1041` §1692g step wired. |
| P0-7 session audit path carries full RunAuditInput | **Holds** | `app/api/audit/run/route.ts:338-369` session path passes legalName, freeze confirmations, collector dates, block/documentary/unsupported lists. |
| P0-8 stale game plan rebuilt on newer extraction | **Holds** | `lib/game-plan/freshness.ts:12-21,53` compares `extractionCompletedAt` vs `auditRunCreatedAt`. |
| Freeze B1/B2 all routes session-bound | **Holds** | Every freeze route uses `freezeSessionRefusal` / `freezeRecordSessionRefusal` (route table in §5). |
| Freeze B5 confirm cannot flip any request | **Holds** | `app/api/freeze/confirm/route.ts` → `verifyFreeze` evidence-gated; ownership compare inside. |
| Freeze draft-merge / reference reuse | **Holds** | `lib/freeze/requests.ts:423` reuses existing request instead of minting a new reference. |
| Freeze lifts gated on confirmed freezes | **Holds** | `app/api/freeze/lifts/route.ts:60-67` via `confirmLift`. |
| Freeze correspondence Remove deletes bytes | **Holds** | `deleteStoredObject` exists (`lib/integrations/file-store.ts:574-585`) and is wired for correspondence. |
| **Residuals still open (not regressions)** | — | Identity-image DELETE still orphans storage bytes (FA-018; FREEZE-FIX-REPORT §5 already disclosed it); no account/session erasure path (FA-016); no live end-to-end Storage upload proof (needs live check); digest cron still deferred (FA-019). |
| **Same vulnerability class, new instances** | — | P0-1 locked the routes it named, but the identical pattern — client-supplied id, no session check — persists in routes outside P0-1's scope: FA-001, FA-002, FA-003, FA-004, FA-005. This is the audit's main new finding, not a regression of P0-1. |

## §5 — Route auth table (all 78 routes, verified by inspection)

- **Staff (10):** all 403-locked via `requireAuthenticatedStaffSession` (interim control; see FA-013).
- **Freeze (24 incl. agencies):** all session-bound via `freezeSessionRefusal` / `freezeRecordSessionRefusal`.
- **Onboarding / messages / command-center reads / documents reads / regulatory (most):** session-bound via `getSession` / `ownsConsumerSession` / `sessionOwnsRecord`.
- **NO session check at all:** `audit/ingest`, `audit/reevaluate`, `audit/run` (persisted path),
  `documents/escalate`, `documents/respond`, `documents/mode-b`, `knowledge/ingest`,
  `command-center/notifications/flush`, `onboarding/reports-missing-check`, plus the
  production-gated fixture GETs (403 in prod by design) and `health` / `status` (public by design).
- **Partial check (session accepted but not required):** `documents/draft` (no-session branch
  accepts a caller-supplied profile), `audit/run` (session path checked, persisted path not).

---

# Defect register

Severity key: **High** = exploitable / data-loss / user-visible wrong results on the real path.
**Medium** = real functional, security, or correctness gap with bounded blast radius or a
workaround. **Low** = edge-case, informational, or test-only. **Cosmetic** = copy/stale text
with no behavioural effect. Every defect is read-only evidence from the frozen snapshot;
"Verification" states exactly what was checked.

## High

### FA-001 — Persisted `/api/audit/run` accepts a bare `consumerId` with no session check
- **Module:** Audit engine / `app/api/audit/run/route.ts`
- **Description:** The persisted path (no `sessionId`, no `persist:false`) runs the audit over
  caller-supplied reports and files the run + tracking log under whatever `consumerId` the
  caller names (`route.ts:420-444`, `openTrackingLogForAudit(run, consumerId)`). It also
  reads that consumer's freeze confirmations into the run
  (`freezeConfirmationsForConsumer(consumerId)`, `:95-104`). No session is required or
  checked on this path — only the session path (`:338-369`) and the page path are guarded.
- **Root cause:** The route treats `consumerId` as a trusted caller assertion on the
  persisted path; the P0-1 session-ownership pattern was never applied here.
- **Severity:** High
- **Required repair:** Require `sessionId` and verify `session.consumerId === consumerId`
  (via `ownsConsumerSession`) on the persisted path; reject a bare `consumerId` with 403.
  Keep `persist:false` for the ad-hoc page path.
- **Test procedure:** POST persisted run with a victim `consumerId` and no `sessionId` →
  expect 403; repeat with another consumer's session → 403; with the owning session → 200.
  Unit-test in the style of `tests/consumer-read-lockdown.test.ts`.
- **Verification:** Static finding, reproduced by code reading only (no live calls made).
  Needs live check to confirm the persisted run + tracking log are created.

### FA-002 — `/api/documents/draft` no-session branch accepts any profile + any audit run
- **Module:** Documents drafting / `app/api/documents/draft/route.ts`
- **Description:** When no `sessionId` is supplied, the route accepts a caller-supplied
  `profile` verbatim (`:105-110`) and drafts letters from any `auditRunId`/`setId`
  (`:111-116`) with no check that the run/set belong to that profile's consumer. Anyone
  who knows (or enumerates) an audit run id can generate dispute letters from another
  consumer's audit, addressed to an arbitrary name/address.
- **Root cause:** Session is optional on this route; the fallback was built for the demo
  path and was never restricted to the demo consumer.
- **Severity:** High
- **Required repair:** Require `sessionId` on the real path; allow the no-session branch
  only when the run's consumer is the demo consumer (`synthetic-consumer`) — or remove
  the branch and route demo drafting through the demo path explicitly. Add a
  run-owner-vs-session check before drafting.
- **Test procedure:** POST draft with a real run id + invented profile, no session → expect
  403; with demo run + synthetic profile → 200; with owning session → 200.
- **Verification:** Static finding, code reading only. Needs live check.

### FA-003 — `/api/documents/escalate` and `/api/documents/respond` are unauthenticated
- **Module:** Documents escalation + response audit / `app/api/documents/escalate/route.ts`, `app/api/documents/respond/route.ts`
- **Description:** Both POSTs operate on a caller-supplied `auditRunId` (and
  `confirmationSetId` / `responseAuditId`) with no session check. Escalate drafts CFPB
  (Doc F) and State-AG (Doc K) complaints and verification requests for any run; respond
  records bureau responses and mutates tracking rows (`recordResponse`) for any run.
  `respond` even builds its tracking row from the first matching finding with empty
  account fields (`respond/route.ts:95-104`).
- **Root cause:** These routes were never included in the P0-1 session lockdown; they treat
  the run id as the credential.
- **Severity:** High
- **Required repair:** Require `sessionId`; load the run first and refuse 403 unless
  `sessionOwnsRecord(sessionId, run.consumerId)` (same pattern as `documents/[id]`).
  Apply the same to the `auditRunId`/`setId` re-classification POST in `app/api/audit/run`.
- **Test procedure:** POST each with a real run id and no session → 403; with a
  foreign session → 403; with the owning session → 200.
- **Verification:** Static finding, code reading only. Needs live check.

### FA-004 — `/api/command-center/notifications/flush` is unauthenticated and can trigger real sends
- **Module:** Notifications / `app/api/command-center/notifications/flush/route.ts`
- **Description:** Anyone on the internet can POST `{ consumerId }` and flush that
  consumer's queued digest / quiet-hours notifications into real Twilio/SMTP sends
  (addresses are resolved server-side from stored contacts, which is exactly why this
  is dangerous: the caller needs no address, only the consumer id). The caller-supplied
  `now` is also honoured (`:52-56`), so quiet-hours gating can be defeated by forging a
  daytime timestamp.
- **Root cause:** The endpoint was built for a Render cron that was then deferred
  (FA-019), leaving an unauthenticated send trigger with no shared secret, no IP
  allow-list, and a forgeable clock.
- **Severity:** High
- **Required repair:** Gate the endpoint with a cron shared secret (header token from
  Render env, compared in constant time) or move it behind the staff-auth mechanism when
  it lands; never honour a caller-supplied `now` — use server time. Rate-limit it.
- **Test procedure:** POST with no secret → 401/403 and zero sends; POST with the secret
  → flush proceeds; POST with forged `now` inside quiet hours → messages stay queued.
- **Verification:** Static finding, code reading only. Needs live check (and the secret
  must be provisioned in Render first).

### FA-005 — `/api/onboarding/reports-missing-check` is unauthenticated and fires reminders for every session
- **Module:** Onboarding reminders / `app/api/onboarding/reports-missing-check/route.ts`
- **Description:** A single unauthenticated POST iterates **all** onboarding sessions and
  fires `reports_still_missing` for every due one (`:40-50`). The caller-supplied `now`
  is honoured, so forging a future date makes every session "due" at once. This is a
  mass-send trigger with no authentication, no secret, and no rate limit.
- **Root cause:** Same as FA-004 — built for a cron that was never scheduled, left open.
- **Severity:** High
- **Required repair:** Same gating as FA-004 (cron shared secret, server time only).
  Consider merging this check into the flush job so there is one gated trigger.
- **Test procedure:** POST with no secret → 401/403, zero reminders; with secret → only
  genuinely-due sessions fire; with forged `now` → no extra fires.
- **Verification:** Static finding, code reading only. Needs live check.

### FA-006 — No rate limiting anywhere; bearer ids are low-entropy and travel in URLs
- **Module:** Cross-cutting auth / session model
- **Description:** No route, page, or middleware enforces any rate limit, CAPTCHA, or
  lockout (grep for `rate limit|ratelimit|throttl|captcha` across `app/ lib/` returns no
  enforcement). Session ids are `sess_<base36 timestamp>_<8 base36 chars>`
  (`lib/onboarding/store.ts:773`, ~41 bits of randomness, timestamp predictable) and
  consumer ids are `consumer_<8 base36 chars>` (`:780`). Both are passed in URLs
  (`?session=`, e.g. `app/documents/page.tsx:1131`, `app/game-plan/page.tsx:444`),
  so they leak into browser history, referer headers, and any shared link. An
  attacker can enumerate sessions/consumers offline-speed without any throttle.
- **Root cause:** Session-based identity by design (settled) was implemented with
  short random ids and no abuse controls; the Growth OS signup's 10/min per-IP limit
  was never replicated here.
- **Severity:** High
- **Required repair:** (a) Raise id entropy (e.g. `crypto.randomUUID()` for sessions and
  consumers); (b) add per-IP rate limiting on session-minting and session-guessing
  surfaces (`/api/onboarding/session`, session-checked GETs); (c) stop putting
  `sessionId` in URLs — resolve it from `sessionStorage` only (the mechanism already
  exists in `lib/command-center/session.ts`). Do not change the session-based identity
  model itself (settled).
- **Test procedure:** Attempt rapid session-id guessing against a test instance → expect
  429s; confirm no `?session=` appears in navigation links; confirm new sessions use
  UUID-format ids.
- **Verification:** Static finding, code reading only. Entropy arithmetic is exact;
  exploitability needs a live rate test.

### FA-007 — Sessions never expire, rotate, or revoke
- **Module:** Session model / `lib/onboarding/store.ts`
- **Description:** There is no TTL, expiry, rotation, or revocation for onboarding
  sessions — no `expiresAt` field, no sweep, no logout. A session id obtained once
  (URL leak per FA-006, shared link, shoulder-surf) grants permanent read/write access
  to that consumer's reports, contact details (DOB, SSN last-4, email, phone via
  `GET /api/onboarding/session?id=`), letters, and freeze records, including after the
  consumer stops using the service.
- **Root cause:** Session lifecycle was never specified beyond creation/resume.
- **Severity:** High
- **Required repair:** Add an inactivity expiry (e.g. 30 days) enforced server-side,
  a session-rotation on sensitive actions, and a consumer-facing "end session / revoke"
  action (email-verified, since there is no sign-in). Record expiry in the session row.
- **Test procedure:** Mint a session, advance server time past expiry (or set a short
  test TTL), then use the id → expect 403/404; revoke → same.
- **Verification:** Static finding, code reading only (no expiry field or sweep exists
  in `lib/onboarding/store.ts`).

### FA-008 — Merged-file upload: "3 of 3" with no per-bureau segments; audit sees 1 bureau (chain defect 1)
- **Module:** Upload + extraction + audit / `app/api/onboarding/upload/route.ts`, `lib/audit/extract-model.ts`, `lib/audit/ingestion.ts`
- **Description:** One merged file marks all three bureau slots "Uploaded"
  (`recordMergedUpload`, `route.ts:221-232`) and stores bytes once under a `merged/` key,
  but the audit only receives the bureaus the extractor's prompt-split happened to
  produce — in the live walk, Equifax only, so the run was PARTIAL with no cross-bureau
  comparison while the UI said 3 of 3. There are no per-bureau segment records, no
  `source_upload_id` (grep: zero hits), no `match_key`, and no per-bureau parse status.
  Accounts from different bureaus therefore cannot be matched (no creditor+last-4+open
  date key) and a silently-partial audit looks complete.
- **Root cause:** Merged handling is a slot-marking convenience plus a model-prompt
  instruction (`extract-model.ts:770-786`), not a data model: the split is trusted to
  the model with no structural record of what was found per bureau.
- **Severity:** High
- **Required repair (aligned to owner spec):** Split a merged upload into three
  per-bureau segments sharing one `source_upload_id`; tag every extracted account/item
  with its bureau segment; compute `match_key` = creditor + last-4 + open date for
  cross-bureau matching; run the §6.8 cross-bureau comparison over the three segments;
  show "3 of 3" only after three bureau segments exist (per-bureau parse status drives
  the count, not slot flags). A segment that fails to parse must be named as missing,
  never silently dropped.
- **Test procedure:** Upload the synthetic merged report → assert 3 segments with one
  `source_upload_id`, per-bureau tags, matching `match_key`s across bureaus, and a
  full (non-PARTIAL) audit with comparison rows; upload a file whose TransUnion section
  is unreadable → assert "2 of 3" + TransUnion named missing.
- **Verification:** Static finding, confirmed by code reading + zero-hit grep for
  `source_upload_id`/`match_key`. Needs live check with a real merged report.

### FA-009 — `first_look_ready` fires "0 accounts, 0 negative items" before the read (chain defect 2)
- **Module:** First Look notifications / `app/api/onboarding/upload/route.ts`, `lib/onboarding/first-look.ts`, `lib/onboarding/first-look-fire.ts`
- **Description:** `finishUpload` unconditionally recomputes the scan with
  `readCompleted: true` (`route.ts:475-485`) even when the upload carried no extraction
  rows (the normal real-file path — bytes go to the async pipeline). With zero rows,
  `scanFirstLook` returns READY with all-zero counts (`first-look.ts:165-189`). The
  route then fires `maybeFireFirstLookReady` immediately (`route.ts:368,273`), which
  announces the zeros and sets `firstLookNotifiedAt` — so when the pipeline later lands
  the true counts, the notification never re-fires. The consumer is told "0 accounts"
  while the card later renders 4 accounts / 2 negatives.
- **Root cause:** `readCompleted: true` is asserted for a read that has not completed;
  the fire-on-upload hook runs before the async parse instead of after it.
- **Severity:** High
- **Required repair (aligned to owner spec):** Fire `first_look_ready` only after parse
  status = `complete` for every bureau segment; count from the database at send time
  with a per-bureau breakdown in the message; if the true count is 0, send a
  parse-failure alert, never a success message. `finishUpload` must leave the scan
  PENDING until rows land.
- **Test procedure:** Upload a real report with no prebuilt rows → assert no
  notification fires before extraction completes; after completion assert the
  notification counts equal the stored First Look counts per bureau; force a
  zero-row completed read → assert a parse-failure alert, not "0 accounts".
- **Verification:** Static finding, root cause traced line-by-line. Needs live check
  with a real upload.

### FA-010 — Every notification fails its Postgres mirror: `in_app` violates the `notification_deliveries` channel check (chain defect 4)
- **Module:** Notifications mirror / `lib/command-center/store.ts`, `lib/command-center/notifications.ts`, `supabase/migrations/0006_session5_command_center.sql`
- **Description:** Every notification writes an `in_app` delivery row
  (`store.ts:87-97`, channel from `notifications.ts:487`). The `notification_deliveries`
  check constraint in migration 0006 allows only `('text','email','portal')` (`0006:25`),
  so the upsert fails and `/api/status` reports a mirror error on every notification.
  (The `notifications` table itself allows `in_app` — migration 0001:380 — so the
  mismatch is between the two tables, not a code typo in one place.)
- **Root cause:** The in-app delivery channel was added to the code and to the
  `notifications` table but never to the `notification_deliveries` check; no migration
  reconciles them.
- **Severity:** High
- **Required repair:** Add a migration widening the `notification_deliveries.channel`
  check to include `'in_app'` (and `'both'` if deliveries can carry it), or map the
  in-app delivery to `'portal'` at the mirror boundary with a comment. Backfill is not
  needed (failed rows were never written); re-verify `/api/status` shows `mirrorErrors: 0`
  after a notification fires.
- **Test procedure:** Fire a notification in a test env with Postgres → assert the
  `notification_deliveries` row exists and `/api/status` `mirrorErrors` stays 0.
  Add a test asserting every `DeliveryChannel` value is accepted by the deliveries check.
- **Verification:** Static finding, confirmed by reading the check constraint and the
  mirror call. Needs a live Postgres check to confirm the error clears.

### FA-011 — Model failures: welcome headline word-cap miss + "no text content" with no recorded cause (chain defect 3)
- **Module:** Anthropic integration + wizard model / `lib/integrations/anthropic-client.ts`, `lib/onboarding/model.ts`
- **Description:** Four model failures in the live walk: the welcome headline came back
  14 words against the 6–12 cap (`model.ts:598-599`, all-or-nothing rejection at `:782`),
  so personalization never swapped in; three calls failed with "Anthropic returned no
  text content" (`anthropic-client.ts:325-333`), where `extractText()` returns null and
  the diagnostic records only the generic message — not the response shape (tool-use
  blocks only? empty `content` array? a refusal with no text? a truncated stop?).
  Nothing in the repo logs or stores the failing output, so the cause cannot be
  distinguished from the code.
- **Root cause:** Two separate causes conflated under one symptom: (a) prompt/validator
  length tension on headlines; (b) an unrecorded response-shape failure in the client.
- **Severity:** High
- **Required repair (aligned to owner spec — real-cause investigation first):**
  (1) Record the failing response shape (content block types, `stop_reason`, token
  counts, model) in the Anthropic diagnostic before any prompt/cap change; (2) only
  then fix the proven cause (e.g. handle non-text blocks, or retry once on empty text);
  (3) separately, align the headline instruction with the cap or relax the validator
  to a repair-and-trim instead of all-or-nothing rejection for headlines only.
  Do not widen caps again without evidence (prior widening already chased the drift).
- **Test procedure:** Unit-test `extractText` against tool-use-only, empty-content, and
  refusal payloads → assert a named reason per shape; live: force the failing shapes
  via the recorded diagnostic and confirm the retry/fallback path.
- **Verification:** Static finding for the missing diagnostic; the live failures
  themselves are from the parent's live walk (not re-observed here). Needs live
  observation of a failing response.

### FA-012 — Command Center shows "0 of 3 reports / Audit: Not started" after upload + audit (chain defect 6)
- **Module:** Command Center dashboard / `lib/command-center/orchestrator.ts`, `lib/command-center/assemble.ts`
- **Description:** `reportsReceived` is `max(run.bureausReceived, slotsUploaded)`
  (`orchestrator.ts:106-111`), but the slots leg reads `getRegisteredSession(consumerId)`,
  and `registerSession` is called **only** by fixtures (`lib/command-center/fixtures.ts:169`)
  and tests — never by any production route or page (grep: zero production callers).
  So `fromSlots` is always 0 for real consumers and the pre-audit dashboard always
  reads "0 of 3" even after uploads. The "Audit: Not started" half (shown after an
  audit had run with 3 findings) could not be explained from static code — the run is
  filed under the session's consumer id, which the dashboard filters on — so that half
  needs a live reproduction to pin down (candidate: dashboard resolving a different
  session/consumer than the audit page used, or a process-boundary read).
- **Root cause:** The session registry is write-only in production: nothing registers
  real sessions, so the dashboard's session leg is dead code for real consumers.
- **Severity:** High
- **Required repair:** Register the session on creation / on dashboard load (derive the
  session from the request's `sessionId` instead of a process-local registry — the
  dashboard route already receives it), or compute `reportsReceived` from the session
  store by consumer id. Then live-reproduce the "Not started" half and fix its cause.
- **Test procedure:** Upload a report (no audit yet) → dashboard must show "1 of 3";
  run the audit → "Audit: Partial/Full audit" with the same consumer id; assert no
  second session is minted by navigation.
- **Verification:** Static finding for the dead registry (proven by grep). The
  "Not started" half is **unverified** — needs a live browser walk.

### FA-013 — Staff lock makes review-queue releases ungrantable: gated letters can never leave
- **Module:** Staff console + release gate / `lib/staff/auth.ts`, `lib/staff/release.ts`, `lib/documents/engine.ts`
- **Description:** `signAndSend` refuses any document whose findings need a staff release
  (`assertCanLeaveDocument`, `engine.ts:430`; `release.ts:152-216`), and releases can
  only be granted through `/api/staff/decisions` or the review screen — every one of
  which is 403-locked by the interim staff control (`requireAuthenticatedStaffSession`
  always throws, `lib/staff/auth.ts`). So a document that enters a review queue
  (Low-confidence findings, legal-review outcomes) is permanently unsendable until real
  staff sign-in exists. The lock is correct as a security interim; its functional
  consequence — a dead-end for gated letters — is not surfaced to the consumer, who
  only sees `RELEASE_REQUIRED`.
- **Root cause:** Interim control blocks the only release path; no fallback (e.g.
  consumer-visible "waiting for review" state with an owner-escalation route) exists.
- **Severity:** High
- **Required repair:** Do NOT weaken the lock. Add a consumer-visible "waiting for staff
  review" state for gated documents (no send attempt, clear wording, no fake ETA) and
  an owner-visible queue of blocked documents; unblock the flow only by building real
  staff sign-in (already the known next step, owner decision required).
- **Test procedure:** Draft a document with a Low-confidence finding → attempt sign/send
  → expect `RELEASE_REQUIRED` plus the "waiting for review" UI state; verify no
  signature/authorization is recorded.
- **Verification:** Static finding, code reading only. Needs a live check to confirm a
  real document lands in the gate.

## Medium

### FA-014 — Game plan "0 with late payments" while the lead finding is late marks (chain defect 5)
- **Module:** Game plan + audit summary / `lib/audit/engine.ts`, `lib/audit/checks.ts`, `app/game-plan/page.tsx`
- **Description:** `latePaymentAccounts` counts only accounts whose `status` or
  `paymentStatus` contains "late" (`engine.ts:247`). The late-marks finding is detected
  from `paymentHistory` marks (`checks.ts:294-298`, `hasLateMarks` in
  `extraction-pipeline.ts:116-119`). A "current with late marks" account — the exact
  Capital One lead item in the walk — therefore counts as 0 late, and the plan header
  (`game-plan/page.tsx:513`) reads "0 with late payments" next to a Round 1 item about
  late marks.
- **Root cause:** The summary counter and the finding detector read different fields.
- **Severity:** Medium
- **Required repair:** Count an account as late-payment if it has late marks in
  `paymentHistory` OR a late status/paymentStatus (share the `hasLateMarks` helper);
  keep the count consistent with the finding that cites it.
- **Test procedure:** Audit a fixture with a current-status account carrying late
  history marks → assert `latePaymentAccounts >= 1` and the plan header agrees with
  Round 1.
- **Verification:** Static finding, root cause traced line-by-line. Needs a live check
  with a real report to confirm the header updates.

### FA-015 — Knowledge ingestion has no persistence: ingested authorities are never retained
- **Module:** Knowledge ingestion / `app/api/knowledge/ingest/route.ts`, `lib/knowledge/ingestion.ts`
- **Description:** POST ingests reference documents and returns a deliverable, but the
  route comment states the pipeline "holds no persistent store; ingestion is run per
  request over the documents supplied" and GET always returns an empty inventory. No
  other module reads ingestion results. The feature therefore has no durable effect:
  authorities identified in one call are gone in the next, and nothing in the audit or
  drafting paths can use them.
- **Root cause:** Persistence was never built for this module; the API exists without a store.
- **Severity:** Medium
- **Required repair:** Either persist ingested documents/authorities (typed table +
  hydration, mirroring the other stores) and wire the audit/drafting paths to read them,
  or remove the endpoint and mark the capability Awaiting Integration honestly.
- **Test procedure:** POST documents → GET → assert the inventory lists them after a
  process restart; assert a later audit run can cite an ingested authority.
- **Verification:** Static finding, code reading only. Needs a live check to confirm
  the empty GET after a POST.

### FA-016 — No account/session erasure path; email removal requests have no queue or tooling
- **Module:** Privacy/erasure / `app/privacy/page.tsx`, all stores
- **Description:** There is no self-service deletion, no staff deletion tool, no
  `deleteSession`/`removeSession`, and no erasure job anywhere in `app/ lib/`. The
  privacy page directs removal requests to an email inbox, with no ticket, no
  acknowledgement, no SLA, and no verification that Postgres rows, snapshots,
  activity logs, and storage objects were actually deleted. A request can be lost
  silently.
- **Root cause:** Erasure was deferred (P0-4 removed the false promise but built no path).
- **Severity:** Medium
- **Required repair:** Build a tracked erasure workflow: email intake → recorded request
  → deletion across Postgres tables, snapshots, and storage (using `deleteStoredObject`)
  → confirmation to the consumer. Until then, do not promise any deletion timeline.
- **Test procedure:** File a removal request → assert a tracked request exists and that
  after processing, no session/audit/document/freeze/storage record remains for the consumer.
- **Verification:** Static finding (grep for delete/erase session paths: none). Needs
  live/ops check of the mailbox process.

### FA-017 — Terms page promises "delete your account at any time" — no such function exists
- **Module:** Legal copy / `app/terms/page.tsx:116-118`
- **Description:** "You may stop using the service and delete your account at any time."
  There is no account (session-based identity by design) and no deletion function
  (FA-016). The sentence is a leftover from the carried-over live-site terms and
  contradicts the privacy page, which correctly says removal is by email request.
- **Root cause:** Terms were carried over verbatim and not reconciled with the
  session-based design.
- **Severity:** Medium
- **Required repair:** Rewrite the termination section to match the privacy page:
  no account to delete; removal by email request; state what is removed and what is
  kept by law. Counsel to confirm (legal copy; do not invent retention periods).
- **Test procedure:** Read-back check of `/terms` vs `/privacy` after the edit; no
  "delete your account" claim remains.
- **Verification:** Verified by reading the page in the snapshot.

### FA-018 — Identity-image DELETE unlinks the record but leaves the ID image bytes in storage
- **Module:** Identity images / `app/api/documents/identity-images/route.ts`
- **Description:** DELETE clears the session record only; the route comment states the
  storage object itself is not deleted because "neither storage client has a delete
  operation" — but `deleteStoredObject` exists (`lib/integrations/file-store.ts:574-585`)
  and is wired for freeze correspondence. Government-ID images therefore remain
  indefinitely in the private bucket after the consumer "removes" them. The UI copy is
  honest ("removed from your file", never "deleted"), which is why this is Medium, not
  High — but the retention is real and undisclosed in the privacy page.
- **Root cause:** The delete operation was never wired into this route (a known residual
  from the freeze fix round, FREEZE-FIX-REPORT §5).
- **Severity:** Medium
- **Required repair:** Wire `deleteStoredObject(s3Key)` into the DELETE handler; on
  failure keep the record and say so (the pattern already documented in `file-store.ts`).
  Disclose retention in the privacy page until then.
- **Test procedure:** Upload an ID image → DELETE → assert the storage object is gone
  (provider 404 on read) and the session record is null.
- **Verification:** Static finding, code reading only. Needs a live Storage check.

### FA-019 — Digest flush and missing-reports check have no schedule: queued notifications never fire automatically
- **Module:** Background automation / `render.yaml`, `app/api/command-center/notifications/flush/route.ts`, `app/api/onboarding/reports-missing-check/route.ts`
- **Description:** The flush cron entry exists only as a commented-out block in
  `render.yaml` (deferred: Render crons cost $1/mo minimum, owner decision pending),
  and `reports-missing-check` has no schedule at all ("there is NO automatic schedule
  in this repo", route header). Digest-queued and quiet-hours-queued messages and the
  24-hour missing-reports reminder therefore never fire unless someone manually POSTs
  the (unauthenticated, FA-004/FA-005) endpoints. The digest toggle copy is honest
  about the delay, but the automation the product promises does not run.
- **Root cause:** Deferred billing decision + never-scheduled second job.
- **Severity:** Medium
- **Required repair:** Owner decision on the $1/mo cron (already framed for him); when
  approved, enable both jobs (flush every 15 min; missing-reports check on the same
  cadence) behind the FA-004/FA-005 secret. Do not present digest as working until then.
- **Test procedure:** After enabling, queue a digest message → assert delivery within
  one cron interval; leave reports missing 24h → assert one reminder fires.
- **Verification:** Verified by reading `render.yaml` and both route headers. Needs an
  owner decision + live cron check.

### FA-020 — In-memory stores are unbounded with no TTL or eviction
- **Module:** Data layer / `lib/onboarding/store.ts`, `lib/audit/store.ts`, `lib/documents/store.ts`, `lib/command-center/store.ts`, `lib/freeze/store.ts`
- **Description:** All state lives in process-local `Map`s with no size bound, no TTL,
  and no eviction. Sessions, audits, documents, notifications, and activity logs grow
  for the life of the process. On the free Render plan the process sleeps/restarts,
  and anything not yet mirrored to Postgres is lost; anything mirrored is rehydrated
  merge-only, so a restart can also resurrect state the consumer thought was gone.
  There is no memory monitoring or alerting.
- **Root cause:** Session 0–2 in-memory design was never given bounds after Postgres
  mirroring landed.
- **Severity:** Medium
- **Required repair:** Add bounded retention (e.g. cap in-memory entries per store with
  LRU eviction for hydrated rows, TTL for sessions per FA-007) and a `/api/status`
  memory/retention readout. Document the restart behaviour honestly.
- **Test procedure:** Load-test with N sessions/audits → assert memory stays bounded
  and Postgres remains the source of truth after a restart.
- **Verification:** Static finding, code reading only. Needs a live load/restart check.

### FA-021 — Hydration is expensive on first request and fails silently to memory mode
- **Module:** Hydration / `lib/integrations/hydration.ts`
- **Description:** The first API call per process loads ~44 tables in staged waves
  (plus snapshots, activity-log routing, and counter advancement). On the free plan
  (cold start + sleep) this makes the first request slow, with no progress signal.
  `ensureHydrated()` never rejects: a Supabase outage is recorded as a diagnostic and
  the app silently keeps working in memory (`hydration.ts:97-121`), with no operator
  alert — data written in that window can be lost on restart, and nothing tells
  anyone.
- **Root cause:** One-shot full hydration by design, with fail-open semantics and no alerting.
- **Severity:** Medium
- **Required repair:** Surface hydration health in `/api/status` (already partly there
  via `mirrorErrors`/`lastError` — add a `hydrated` flag + per-table failures) and add
  a lightweight alert path (log line with a stable code at minimum). Consider lazy
  per-store hydration for the hot paths.
- **Test procedure:** Cold-start the service → measure first-request latency; kill
  Supabase connectivity → assert `/api/status` shows the degraded mode and an alert fires.
- **Verification:** Static finding, code reading only. Latency/alerting need live checks.

### FA-022 — Unauthenticated compute-only endpoints (ingest / reevaluate / mode-b / knowledge)
- **Module:** API surface / `app/api/audit/ingest/route.ts`, `app/api/audit/reevaluate/route.ts`, `app/api/documents/mode-b/route.ts`, `app/api/knowledge/ingest/route.ts`
- **Description:** Four POST endpoints take no session and perform real work on
  caller-supplied data: report ingestion/classification, card re-evaluation, Mode B
  letter generation (with a full consumer profile in the body), and knowledge ingestion.
  None persists attacker-controlled records (ingest/reevaluate are pure computation;
  mode-b returns a letter without saving it), so the blast radius is compute abuse and
  free model/rule-engine use — but Mode B also lets anyone generate a mail-ready
  dispute letter for any name/address, and the endpoints have no rate limit (FA-006).
- **Root cause:** Built as spec utilities without the session pattern.
- **Severity:** Medium
- **Required repair:** Require `sessionId` (or a demo-consumer allowance for the
  documented demo use) on all four; add rate limiting. If any must stay public,
  document why and cap request size/count.
- **Test procedure:** POST each with no session → expect 403 (or 429 after the limit);
  with the owning session → 200.
- **Verification:** Static finding, code reading only. Needs live check.

### FA-023 — No pagination or result bounds on list endpoints
- **Module:** API surface / freeze, command-center, audit, staff list GETs
- **Description:** List endpoints return unbounded arrays (`listFreezeRequests()`,
  notifications, audits, consumers) with no `limit`/`offset`/`cursor`. A consumer with
  years of records, or a staff list over all consumers, returns an ever-growing JSON
  payload; combined with FA-006 (no rate limit) this is a trivial DoS vector and a
  growing client-render cost.
- **Root cause:** No pagination was specified in the session builds.
- **Severity:** Medium
- **Required repair:** Add `limit` (default 50, max 200) + cursor pagination to every
  list endpoint; cap in-memory list sizes in the stores.
- **Test procedure:** Seed 500 records → GET with no params returns ≤50 with a cursor;
  follow the cursor to the end.
- **Verification:** Static finding, code reading only. Needs a live load check.

### FA-024 — Fast Continue before session mint throws "No session yet" (known residual, carried forward)
- **Module:** Onboarding wizard / `app/onboarding/page.tsx` (`saveContact`)
- **Description:** A fast Continue tap before the session is minted makes `saveContact`
  throw "No session yet"; the error is then wiped by the late mount `loadStep`. The
  consumer sees a swallowed error and a step that may not have saved. (Recorded in
  MEMORY.md as a known residual from the 2026-11-21 17:15 live verification; not
  re-derived here.)
- **Root cause:** Session minting and the first save race on mount.
- **Severity:** Medium
- **Required repair:** Gate Continue on session readiness (disable until minted, or
  queue the save until the mint resolves); surface the error instead of wiping it.
- **Test procedure:** Throttle the session mint → tap Continue immediately → assert
  the save succeeds or a clear retry message appears, never a swallowed error.
- **Verification:** Carried forward from the prior live walk; **not** re-verified in
  this snapshot's code. Needs a live browser check.

### FA-025 — `/api/status` is unauthenticated and exposes operational internals
- **Module:** Status / `app/api/status/route.ts`, `lib/integrations/status.ts`
- **Description:** Anyone can read integration config state (which providers are
  configured), persistence mode, mirror error counts and last errors, and Anthropic
  call counts / failure reasons with named diagnostics. Low sensitivity individually,
  but it is a free reconnaissance endpoint for an attacker (and it leaks model
  failure details that name validation rules).
- **Root cause:** Built as a public health/dashboard endpoint without scoping.
- **Severity:** Medium
- **Required repair:** Split it: keep `/api/health` public (ok/not-ok only); gate
  `/api/status` behind the admin token / staff auth when it lands, or trim it to
  coarse states (configured/not-configured) with no counts or failure text.
- **Test procedure:** GET `/api/status` unauthenticated → expect 401/403 or a trimmed
  payload; with admin auth → full payload.
- **Verification:** Verified by reading the route in the snapshot. Needs a live check
  of the deployed response.

### FA-026 — Manual mailing rests entirely on self-attested tracking number / mail date
- **Module:** Mailing / `lib/documents/engine.ts` (`signAndSend` manual path), `app/documents/page.tsx`
- **Description:** The manual path records a letter as mailed on the consumer's typed
  tracking number and mail date alone (`engine.ts:500-540`). There is no USPS
  verification (no USPS API exists in the repo), so a typo or an invented number
  produces a "mailed" record and starts the 30/45-day response deadlines from a
  wrong date. The certified-mail receipt is the evidence, but it is never checked —
  not even for format (the page hints "20–22 digits" but the route does not enforce it).
- **Root cause:** No delivery-partner verification was ever integrated; self-attestation
  is the design, but it is unverified self-attestation.
- **Severity:** Medium
- **Required repair:** At minimum, validate tracking-number format server-side
  (20–22 digits for USPS) and validate `mailDate` is a real past-or-today date; warn
  the consumer that deadlines run from the date they enter. Longer term: USPS
  tracking verification when a provider is chosen.
- **Test procedure:** Submit manual mailing with a malformed tracking number →
  expect 400; with a future mail date → expect 400; with a valid receipt → mailed.
- **Verification:** Static finding, code reading only. Needs a live check of the
  manual-mailing form.

### FA-027 — Stored audit trails carry stale hardcoded "NOT_CONFIGURED / LOCAL-ONLY" strings
- **Module:** Audit engine / `lib/audit/engine.ts:268-275`
- **Description:** Every audit run's `auditTrail.extractionLimits` is built with literal
  strings: "Supabase is NOT_CONFIGURED, so this audit is stored in memory only
  (LOCAL-ONLY)" and "The model is NOT_CONFIGURED; extraction and classification are
  deterministic rules in code." These are written regardless of live config — Supabase
  and the model are configured in production — so stored deliverables misstate the
  system's storage and model state to anyone reading the audit trail (including staff
  and, potentially, a regulator).
- **Root cause:** Session 2 copy was never made config-aware when Supabase/Anthropic landed.
- **Severity:** Medium
- **Required repair:** Generate these lines from live config (`getPersistenceMode()`,
  `isAnthropicConfigured()`) at run time; backfill is not required for old runs, but
  new runs must state the true mode.
- **Test procedure:** Run an audit with Supabase + model configured → assert the stored
  `extractionLimits` name the real modes and contain no "NOT_CONFIGURED".
- **Verification:** Verified by reading `engine.ts` in the snapshot (literal strings
  present unconditionally).

### FA-028 — No alerting: mirror errors, model failures, and hydration failures are visible only in logs/`/api/status`
- **Module:** Operations / `lib/integrations/supabase-client.ts` (`recordRepositoryDiagnostic`), `lib/integrations/anthropic-client.ts`, `lib/integrations/hydration.ts`
- **Description:** Failures are recorded as in-process diagnostics, `console.error`
  lines, and `/api/status` counters. Nothing pages, emails, or otherwise alerts an
  operator. The `notification_deliveries` mirror failure (FA-010) and the model
  failures (FA-011) were therefore only discovered by manual live walks, hours later.
- **Root cause:** No alerting integration was ever specified.
- **Severity:** Medium
- **Required repair:** Add a minimal alert path (e.g. a daily digest to the owner, or
  a webhook) for mirror errors, hydration failure, and sustained model failure; at
  minimum, make `/api/status` failures machine-readable for an external uptime check.
- **Test procedure:** Force a mirror error → assert an alert is emitted within the
  configured window.
- **Verification:** Static finding, code reading only. Needs an ops decision on the
  alert channel.

## Low

### FA-029 — `/audit` page runs (`persist:false`) are retained in memory and possibly mirrored
- **Module:** Audit page path / `app/api/audit/run/route.ts:388-422`, `lib/audit/store.ts`
- **Description:** The page path claims the run is "WITHOUT saving the audit to any
  consumer", but the run is still held in the engine's in-memory map (the route comment
  admits this) and `runAuditWithAsyncSecondPassReview` saves via `saveAudit`, which
  mirrors to Postgres. The in-memory retention is certain; whether `page-run-<uuid>`
  consumers are mirrored as junk rows in `audit_runs` was not confirmed in this audit.
  The runs are also unreachable afterwards: `/api/audit/[id]` requires a session owning
  `page-run-<uuid>`, which can never exist, so they are write-only garbage.
- **Root cause:** "Not saved" was implemented as "saved under an ephemeral id" rather
  than "not stored".
- **Severity:** Low
- **Required repair:** Thread a real `persist` flag through the engine so page runs skip
  both the map and the mirror (or document the retention honestly); confirm no
  `page-run-*` rows exist in live `audit_runs`.
- **Test procedure:** Run a page audit → assert `listAudits()` and `audit_runs` contain
  no `page-run-*` row; assert the response still carries the cards.
- **Verification:** Partially verified by code reading; the Postgres-mirror half is
  **unverified** — needs a live DB check.

### FA-030 — Audit run ids are predictable and can collide within the same millisecond
- **Module:** Audit engine / `lib/audit/engine.ts:300`
- **Description:** Run id = `audit-<12 hex chars of sha256(consumerId, ISO timestamp, item count)>`.
  Two runs for the same consumer in the same millisecond with the same item count produce
  the same id, and the second overwrites the first in the map (`saveAudit` is a plain
  `Map.set`). The id is also predictable given the consumer id and approximate time,
  which weakens it as a bearer (cf. FA-001–FA-003, which treat run ids as credentials).
- **Root cause:** Deterministic id derivation instead of random ids.
- **Severity:** Low
- **Required repair:** Mint run ids with `crypto.randomUUID()` (prefix `audit-` if
  needed); keep the hash only as a dedupe key if desired.
- **Test procedure:** Run two audits for one consumer in a tight loop → assert distinct ids.
- **Verification:** Static finding, code reading only.

### FA-031 — Demo-consumer allowance lets anyone read/write demo records without a session
- **Module:** Session guard / `lib/command-center/session-guard.ts:27-35`, `lib/freeze/session.ts`
- **Description:** Any request naming `consumerId: "synthetic-consumer"` bypasses the
  session check on every session-guarded route (exact-match allowance, by design for the
  FX-01 demo). Demo records share the same in-memory stores and Postgres tables as real
  records, distinguished only by that consumer id. An unauthenticated caller can create,
  read, and mutate demo data — bounded to synthetic data, but also able to pollute the
  shared stores and, via the demo path, consume model calls.
- **Root cause:** Accepted design trade-off for the demo; the boundary is a string
  comparison, not a separate store.
- **Severity:** Low
- **Required repair:** Keep the allowance, but isolate demo records (separate table
  prefix or an `is_demo` flag enforced at the mirror layer) and rate-limit demo-path
  model calls. Do not remove the demo.
- **Test procedure:** Exercise the demo path → assert no real consumer's records are
  reachable and demo rows are flagged in the DB.
- **Verification:** Static finding, code reading only.

### FA-032 — `GET /api/onboarding/first-look` recomputes and saves on a read
- **Module:** First Look / `app/api/onboarding/first-look/route.ts:19-44`
- **Description:** The GET handler recomputes the scan and calls `saveSession` on every
  poll. A read therefore writes (bumping `updatedAt`, mirroring to Postgres), and a
  poll racing the extraction pipeline can overwrite the pipeline's fresher scan with a
  recomputation from a mid-write state.
- **Root cause:** Read and refresh were combined in one handler.
- **Severity:** Low
- **Required repair:** Make the GET pure (return the stored scan; recompute only when
  explicitly requested, e.g. `?refresh=1`), or compute without saving.
- **Test procedure:** Poll the endpoint repeatedly during an extraction → assert the
  stored scan is never regressed and `updatedAt` does not churn on reads.
- **Verification:** Static finding, code reading only.

### FA-033 — Uploads are 25 MB base64 JSON with no explicit body limit; bytes held in memory
- **Module:** Upload / `app/api/onboarding/upload/route.ts`, `lib/onboarding/upload.ts:34`
- **Description:** Files arrive as base64 inside a JSON body (`fileData`), so a 25 MB
  file is ~33 MB of JSON held in memory per request, plus a `Buffer` copy, on a
  512 MB free-plan instance. There is no explicit body-size limit configured
  (Next.js App Router route handlers have no default cap), so concurrent large uploads
  can pressure memory; the only guard is the post-parse `MAX_UPLOAD_BYTES` check.
- **Root cause:** Base64-in-JSON upload design without a transport-level limit.
- **Severity:** Low
- **Required repair:** Set an explicit route body limit, or move uploads to direct
  presigned-URL PUTs to Storage; add a concurrent-upload bound.
- **Test procedure:** POST a 30 MB file → expect a clean 413 before parsing; POST
  five 25 MB files concurrently → assert the process stays healthy.
- **Verification:** Static finding, code reading only. Needs a live load check.

### FA-034 — SMS inbound accepts unsigned requests when the Twilio token is unconfigured
- **Module:** SMS inbound / `app/api/command-center/sms-inbound/route.ts`
- **Description:** When `TWILIO_AUTH_TOKEN` is not configured, signature validation is
  skipped and any POST is accepted as a Twilio webhook (the route says so and sets an
  `x-sms-signature: not-validated-no-auth-token` header). A spoofed STOP could then
  revoke a consumer's text consent. Twilio is currently CONFIGURED_UNVERIFIED, so the
  live risk depends on whether the token is actually set in Render — not verified here.
- **Root cause:** Fail-open for dev/test convenience.
- **Severity:** Low
- **Required repair:** Fail closed in production: refuse unsigned inbound SMS with 403
  when `NODE_ENV=production` and no token is configured; log the event.
- **Test procedure:** Unset the token in a staging env → POST a fake STOP → expect 403
  and no consent change.
- **Verification:** Static finding, code reading only. Live token state **unverified**.

### FA-035 — Privacy page says "your email is your identifier"; the session id is the credential
- **Module:** Legal copy / `app/privacy/page.tsx`
- **Description:** "There is no password sign-in — your email is your identifier."
  Email is never used as a login credential anywhere in the app; the session id is the
  sole credential (FA-006/FA-007), and records are retrieved by session, not by email.
  The sentence misleads consumers about what protects their records.
- **Root cause:** Copy written before the session model was settled.
- **Severity:** Low
- **Required repair:** Reword to state that access is by a per-visit session link/id
  held in the browser, with no password and no email sign-in; advise not to share the link.
- **Test procedure:** Read-back check of `/privacy` after the edit.
- **Verification:** Verified by reading the page in the snapshot.

### FA-036 — One test fails in any fresh checkout: `chain-fix-round2` expects `/tmp/verification/synthetic-report.txt`
- **Module:** Tests / `tests/chain-fix-round2.test.ts:400`
- **Description:** The "Defect 5" test reads `path.join(process.cwd(), "..", "verification",
  "synthetic-report.txt")` — a path outside the repo that only exists in the original
  working environment. In this frozen snapshot the suite is 1682/1683 for this reason
  alone. The app code is unaffected, but the suite is red in every fresh checkout or
  worktree, which masks real regressions.
- **Root cause:** Test depends on an out-of-repo artifact.
- **Severity:** Low
- **Required repair:** Vendor the synthetic report fixture into the repo (e.g.
  `tests/fixtures/`) and read it relative to the test file.
- **Test procedure:** `npm test` in a fresh clone → 1683/1683.
- **Verification:** Reproduced by running the suite in this snapshot (1 failed, 1682 passed).

### FA-037 — RLS policies are dead: they key on `auth.uid()` but no Supabase Auth exists
- **Module:** Data layer / `supabase/migrations/0009_tier1_consent_rls.sql`, `0006`, `0001`
- **Description:** The RLS policies grant reads where `consumer_id = auth.uid()` (or
  staff JWT roles). No Supabase Auth is configured, no user ever signs in, and the app
  uses the service-role key (which bypasses RLS by design). The policies therefore
  enforce nothing for the app and would deny everything if the anon key were ever used
  client-side. All real enforcement is application-layer (session checks). The policies
  are harmless defence-in-depth today, but they are not the access control they appear
  to be, and the migration comments present them as if they were.
- **Root cause:** Tier 1 RLS was written for an auth model that was never built.
- **Severity:** Low
- **Required repair:** Either build Supabase Auth (owner decision; out of scope here)
  or document in the migration/README that RLS is inert and the session guard is the
  enforcement point. Do not rely on RLS in any security claim.
- **Test procedure:** Attempt a direct anon-key read of a table → expect denial;
  document the result as the expected defence-in-depth behaviour.
- **Verification:** Static finding, code + migration reading only. Needs a live DB check
  to confirm the anon-key behaviour.

## Cosmetic

### FA-038 — Stale "stored in memory only in Session 2" in audit 404 messages
- **Module:** Audit API copy / `app/api/audit/[id]/route.ts:32`, `app/api/audit/cards/route.ts:32`
- **Description:** The 404 body says "Runs are stored in memory only in Session 2."
  Runs have been mirrored to Postgres since Session 2's data-layer swap; the message is
  wrong and confuses debugging.
- **Severity:** Cosmetic
- **Required repair:** Reword to "Audit run not found. Runs are stored per process and mirrored to Postgres; a restart or a different process may not hold this run."
- **Test procedure:** GET an unknown run id → assert the message is accurate.
- **Verification:** Verified by reading the routes in the snapshot.

### FA-039 — `render.yaml` header still says every provider is NOT_CONFIGURED / in-memory only
- **Module:** Deploy docs / `render.yaml` header comment
- **Description:** The blueprint comment states the app runs "on an in-memory store only:
  data does NOT persist across a restart" with "Every provider NOT_CONFIGURED". Supabase,
  Anthropic, Twilio, and Storage are configured in production. An operator reading the
  blueprint gets the wrong picture of the deployment.
- **Severity:** Cosmetic
- **Required repair:** Update the header to the true state (providers configured; Postgres
  mirroring live; paid enrollment still OFF).
- **Test procedure:** Read-back check.
- **Verification:** Verified by reading `render.yaml` in the snapshot.

---

## What was checked and found sound (no defect filed)

- **Staff lockdown (P0-1):** all 10 staff routes 403 via `requireAuthenticatedStaffSession`; the
  staff page disables every action/load (`app/staff/page.tsx:312`). Correct as an interim control.
- **Demo sign/send gate (P0-2/3):** demo refusal precedes any recording; signature/authorization
  persist only after a successful send (`lib/documents/engine.ts:420-560`).
- **Freeze session binding:** all 24 freeze routes session-bound; consent required before
  `generateRequest` (`app/api/freeze/requests/route.ts:80-81`); confirm evidence-gated;
  draft merge + reference reuse; lifts gated on confirmed freezes; correspondence download
  and real storage deletion wired.
- **§1692g route, furnisher §1022.43 checks, Doc G address discipline, collector routing:**
  wired and enforced in code (see §4).
- **SSN handling:** full SSN refused at every layer (upload, extraction, drafting, audit
  ingest 422); last-4 only; masked in session summaries.
- **Letter HTML escaping:** `lib/documents/render-html.ts:36-111` escapes all interpolated
  text; no `dangerouslySetInnerHTML` anywhere in `app/ lib/`; letter HTML is returned as JSON, not served as a page.
- **Upload validation:** 25 MB cap, MIME allow-list, magic-byte sniffing, DOCX container
  check, duplicate-hash detection, per-bureau generation tokens against races.
- **All 20 pages and 78 routes resolve:** every `fetch`/`postJson` target in the pages maps
  to an existing route; no `href="#"`, no dead buttons, no `alert(` handlers found.
- **Pricing/legal copy:** no `$99`, no 14-day guarantee, no `support@` in rendered copy;
  contact is `info@creditenforcement.app`; paid enrollment OFF holds (no checkout path).
- **Typecheck + tests:** `tsc --noEmit` exit 0; suite 1682/1683 (one path-dependent test, FA-036).

## What this audit could NOT verify (and why)

| # | Item | Reason |
|---|---|---|
| 1 | All rendering, layout, responsive behaviour, tap targets, modals, focus/keyboard behaviour on mobile + desktop | No live browser available to this subagent; code inspection only (responsive `sm:` classes are present; rendering is unproven). Needs a live browser walk. |
| 2 | Any live HTTP behaviour (status codes, timings, cold starts, deploy state) | No live calls made; this audit is read-only against a frozen snapshot. Parent to live-check. |
| 3 | Real report extraction / merged-file split quality | Needs a real report upload on the live service; the model prompt-split cannot be judged from code. |
| 4 | Supabase Storage live upload proof ("Stored securely") and bucket auto-creation | Needs a live upload; code is provider-200-gated and honest. |
| 5 | The "Audit: Not started" half of FA-012 | Static code cannot explain it; needs a live browser walk reproducing the upload → audit → Command Center sequence. |
| 6 | Real cause of the three "no text content" model failures (FA-011) | The failing response payloads were never stored; needs live observation with the new diagnostic. |
| 7 | Whether `page-run-*` rows are mirrored to Postgres (FA-029) and whether the Twilio token is set in Render (FA-034) | Needs live DB / Render env inspection; no credentials were available to this audit. |
| 8 | `npm run build` in this snapshot | Not run — it would write `.next/` into the frozen snapshot, violating the read-only constraint. `tsc` + `vitest` are the build-health evidence instead. |
| 9 | The fast-Continue race (FA-024) | Carried forward from the prior live walk; not re-derived from this snapshot's code. |
| 10 | Alerting/ops behaviour, cron enablement, mailbox processes | Needs owner decisions (cron cost, alert channel) and live ops access. |

## Appendix — counts reconciliation

High FA-001–FA-013 (13) · Medium FA-014–FA-028 (15) · Low FA-029–FA-037 (9) ·
Cosmetic FA-038–FA-039 (2) · **Total 39**.
