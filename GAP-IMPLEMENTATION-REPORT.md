# Gap-Audit Implementation Report

Per-item results for the gap-audit implementation work. Each tier section
lists every item as **done** or **audit-error** (the audit's claim did not
hold against the code, so nothing was "fixed"), with file:line evidence
and test counts. Verification for every item uses synthetic fixtures
only (Jordan Lee / 123 Main St / Springfield IL 62701 convention) —
no real consumer data anywhere.

---

## Tier 0 — production safety

Implemented 2026-11-19. Baseline: commit `0839258`, 465/465 tests passing,
clean tree. Final verification: **492/492 tests passing (31 files)**,
`npx tsc --noEmit` clean, `npm run build` green. Secret scan of the
full diff clean (no full SSN, no API key, no real email or address —
synthetic fixtures only). Committed locally as
`e7ed3f90c758398b8d4887fbe4d770897097ddef`; not pushed.

Test-count reconciliation: 465 baseline + 26 new tests in
`tests/tier0.test.ts` + 1 new route test added to
`tests/collector-recipient.test.ts` = 492.

**Audit-errors: none.** All five Tier 0 audit claims were verified true
against the code before any change was made.

### S6-13 — correction/regeneration (Session 6, VII.2) — DONE

Spec: "Staff do not free-edit legal text; a correction is made at the
fact, finding, or authority, and the document regenerates."
Audit claim verified true before fixing: `recordCorrection` only logged
and flipped state; `markDocumentRedrafted` only flipped state back; the
release-version invariant ("a release covers one document version only")
was comment-only, so reject → "re-draft" → release → signAndSend mailed
the same rejected body.

- `lib/staff/release.ts:643` — `recordCorrection` now takes a structured
  `StaffCorrection` (`findingId`, target `finding` | `fact` |
  `authority`, field, value, action) and applies it to the stored
  record: finding `correctedValue`/`detail`/`remedy` (remedy validated
  against the allowed set), fact confirmation-card `pickedValue`
  (must be one of the card's report-grounded `pickOptions` — never free
  text), authority add (requires `mayCite` — verified legal rows only;
  unverified rows refused) or remove (must be present). A free-text
  string correction is refused. Every stored document disputing the
  finding returns to `in_drafting` with `correctedById` set.
- `lib/staff/release.ts:348,418` — `markDocumentRedrafted` now returns
  the redrafted document and actually regenerates it:
  `regenerateDocument` rebuilds draft inputs from the stored document
  plus the live audit run and confirmation set, calls `draftDocuments`
  (the doc id is a hash of bureau + letter + finding ids, so the
  regenerated doc keeps its id), and saves it at `version + 1` with
  signature, mailing, and S3 state cleared (the old signature covered
  the old body). `todayIso` for the re-draft preserves the original
  §1692g window judgment from `doc.createdAt`. Throws — staying in
  drafting — if regeneration produces no document.
- `lib/staff/release.ts:132` — release-version gate enforced:
  `hasRelease(itemKey, documentVersion?)`; a release stamped for a
  different version does NOT satisfy the gate. A release with a null
  stamp (standalone, no document context) remains version-agnostic.
  `checkReleaseGateForDocument` passes `doc.version` and adds a
  blocking reason naming the stale version. `releaseItem` defaults
  `documentVersion` to the document's current version for `document:`
  items. `lib/staff/review.ts` `releaseDocument` passes `doc.version`.
- `app/api/staff/decisions/route.ts` — "correction" action requires a
  structured `body.correction` object (400 otherwise) and returns the
  correction result.
- `app/staff/page.tsx` — review tab gained a correction form (finding
  ID, target/field/action selects, corrected-value input, "Record
  correction" and "Re-draft document" buttons).
- `lib/documents/types.ts` — `DisputeDocument` gained optional
  `collectorNoticeDate` so a re-draft reproduces the original
  notice-date judgment (set in `toDisputeDocument`).

Tests: 6 new in `tests/tier0.test.ts` — finding correction applied to
the stored record and the body regenerates as v2; reject → correct →
re-draft → release → send mails the regenerated body (signature
`documentVersion` 2); the gate rejects a stale-version release and a
fresh v2 release satisfies it; fact correction changes `pickedValue`
and the regenerated letter; verified-authority add works, unverified
`case-richardson` add is refused, free-text correction is refused,
correction naming a finding outside the document is refused; re-draft
clears previous signature/mailing/S3 state. 2 existing tests in
`tests/session6.test.ts` updated to the structured correction form
(they had asserted the old string-correction behavior).

### S6-41 — "Seed synthetic scenario" button in the production console (Session 6, VII.6) — DONE

Spec: "The console shows real records only. No demo data in
production." Audit claim verified true: `app/staff/page.tsx` had a
"Seed synthetic scenario" button calling `POST
/api/command-center/fixtures`, injecting synthetic consumer
`synthetic-consumer-1` into the live console.

- `app/staff/page.tsx` — seed button and `seed()` removed; header
  comment states the console shows real records only.
- `app/api/command-center/fixtures/route.ts:27` — `POST` returns 403
  ("Fixture seeding is disabled in production. The console shows real
  records only (VII.6).") when `NODE_ENV === "production"`, checked
  before `ensureHydrated()`. Fixture seeding remains available
  test/CLI-only via `lib/command-center/fixtures`.
- `app/command-center/page.tsx` — the same injection path existed there
  as a "Load demo state" button (`loadDemo()` posting to the same
  route): removed with the staff button, one route, one VII.6 rule
  (the button would otherwise 403 in production). Its two copy lines
  updated ("No Command Center state loaded yet. Your records will
  appear here once onboarding, audit, or freeze activity creates
  them." / "Refresh to see your preferences.").
- `app/staff/page.tsx` — stale copy "No queues loaded yet. Seed the
  scenario, then load the queues." fixed to "Load the queues to see
  the current review work."

Tests: 2 new in `tests/tier0.test.ts` — no console page offers to seed
synthetic data and no page posts to the fixtures route (source-level
check: staff page has no "Seed synthetic scenario" and no fixtures
route reference; Command Center page has no "Load demo state" and no
fixtures route reference); the fixtures route returns 403 with the
production message when `NODE_ENV=production` and still returns 200
with the scenario dashboard outside production.

### F-S4-16 — lift/removal recorded without agency evidence (Session 4, Module 12; also I.4) — DONE

Spec: "Require specific consumer approval before any change to an
existing restriction. Where supported, use the agency's official
authentication and PIN procedures. Never assume the AI can directly
lift or remove a freeze." Plus I.4: never claim a freeze was
implemented/lifted without evidence. Audit claim verified true:
`requestLift` returned status "active"/"removed" on consumer approval
alone; `confirmationNumber` was optional; no agency evidence required.

- `lib/freeze/types.ts` — new `LiftEvidenceKind`
  (`official_written_confirmation` | `official_portal_confirmation` |
  `authenticated_agency_communication` | `agency_documentation` |
  `consumer_recorded_confirmation`) and `LiftEvidence`
  (`confirmationNumber`, `source`, `kind`); `FreezeLift` gained
  `confirmationSource`, `evidenceKind`, `pinProcedureUsed`. The new
  fields live in the whole-record snapshot (same pattern as other
  snapshot-only fields); migration `0005_session4_freeze.sql` already
  allows the `requested`/`active`/`expired`/`removed` statuses.
- `lib/freeze/management.ts:79,92,147` — new `evaluateLiftEvidence`
  (accepted only when the kind is a confirming kind AND the
  confirmation number AND source are non-empty — mirrors
  `evaluateFreezeEvidence`); `requestLift` now takes `evidence?` and
  `pinProcedureUsed?` (the old bare `confirmationNumber` input is
  gone) and without evidence returns `{ ok: true, lift,
  pendingEvidence: true }` with status `"requested"`; with accepted
  evidence the status is `"active"` (temporary) or `"removed"`
  (permanent). Partial evidence (number with no source, unknown kind,
  empty number) is refused, never recorded as a weaker confirmation.
  A `pinValue` in the input is refused — the PIN itself is never
  stored; only whether the agency's PIN procedure was used. New
  `confirmLift` mirrors `confirmFreeze`: only a `"requested"` lift can
  be confirmed, and only with accepted evidence.
- `lib/freeze/store.ts` — typed-rebuild literal for `freeze_lifts`
  updated with the new fields' defaults (snapshots overwrite with
  full records).
- `app/api/freeze/lifts/route.ts` — accepts `confirmationNumber`,
  `confirmationSource`, `evidenceKind`, `pinProcedureUsed`; partial
  evidence is refused with 422. New `action: "confirm"` path: requires
  `liftId`, loads the lift, calls `confirmLift`, saves, returns the
  lift (404 if no lift, 422 if not confirmable). Create responses
  include `pendingEvidence` and, when pending, the message "Recorded
  as requested. The lift takes effect only after agency confirmation
  evidence is recorded — consumer approval alone does not lift or
  remove a freeze."

Tests: 6 new in `tests/tier0.test.ts` — approval alone leaves both
temporary and permanent lifts `"requested"`; evidence activates a
temporary lift / removes a permanent one; consumer-recorded
confirmation counts, number-without-source does not; `confirmLift`
moves requested → active only with evidence and only once; a PIN value
is refused and `pinProcedureUsed: true` is recorded; route-level test
(create without evidence → 200 requested + `pendingEvidence` + message;
confirm action → active; re-confirm → 422; bare confirmation number →
422). 1 existing test in `tests/session4.test.ts` updated to assert the
specified behavior (it had asserted approval-only activation).

### S3-08 + S3-26 — Doc H placeholder address and the no-notice contradiction (Session 3, §11.1 / §11.3 H) — DONE

Spec (§11.1): "Furnishers and collectors: the dispute address shown on
the report, statement, or notice. If none is in the record, list the
address as an open item — never fabricate one." §11.3 H: confirm
debt-collector status and the 30-day window; timely = written dispute,
validation request, §1692g(b) cessation; request creditor identity,
itemization, account history, basis for authority; do not demand a
wet-ink contract or assert non-response compels deletion; do request
the tradeline be reported as disputed (§1692e(8)). Audit claims
verified true: Doc H was addressed to the literal string "Address
shown on the validation notice" (`lib/documents/drafting.ts:513,
530`); the engine skipped Doc H with no notice date; the documents
page promised the outside-window letter while the blank date was
filtered out before the draft call.

(a) Address — follows the Doc G furnisher-address fix pattern already
in the repo (extraction captures the address, the consumer confirms it
in the check UI, the letter prints the real address, no letter without
a recorded address):

- `lib/documents/drafting.ts:531` — Doc H address resolution:
  consumer-confirmed address from the new
  `DraftDocumentsInput.collectorAddresses` map wins → extracted report
  address (`furnisherAddress` on the account) → if neither, the letter
  is held with the open-item reason "No collector address is recorded
  — the dispute address shown on the validation notice, report, or
  statement is needed before the letter can be addressed. Record the
  address and re-draft." No placeholder is ever printed.
- `lib/documents/quality.ts:161-176` — new recipient-address check
  (after the bracketed-placeholder check): for every letter except Doc
  C (its "See the accompanying dispute letter" line is an enclosed
  affidavit, not a mailed address), the recipient address must look
  like a postal address (contains a digit AND a comma or a 5-digit
  ZIP) and must not match placeholder phrasing (`address shown on` |
  `see the accompanying` | `shown on the` | `to be confirmed` | `tbc`);
  otherwise the gate fails. Bureau addresses (e.g. "P.O. Box 4500,
  Allen, TX 75013") pass.
- `app/api/documents/draft/route.ts` — accepts `collectorAddresses`
  (finding id → address; non-string is 400; blank entries ignored so
  the engine falls back to the report address) and passes the map to
  `draftPackage`. The route already returned `skipped` in its JSON —
  the page just never displayed it.
- `app/documents/page.tsx` — collector section gained a per-item
  address input (prefilled from the report address, placeholder
  "Street, City, State ZIP — as printed on your report, notice, or
  statement") with an amber note when the report shows no address;
  `prepareLetters` sends the `collectorAddresses` payload and displays
  the returned skip reasons.

(b) No-notice contradiction — resolved by producing the letter, as
§11.3 H's outside-window vehicle anticipates:

- `lib/documents/drafting.ts:539-565` — with no notice date the engine
  now produces a no-notice Doc H ("COLLECTOR DISPUTE — NO VALIDATION
  NOTICE RECEIVED. I never received a validation notice for this debt.
  I dispute this debt and ask you to validate it and to report the
  account as disputed under 15 U.S.C. § 1692e(8).") plus the request
  for creditor identity / itemization / account history; enclosures
  omit "Copy of the validation notice" when there is no notice.
  `collectorValidationNoticeDate: noticeDate ?? null` is recorded on
  the document (and feeds the S6-13 re-draft fidelity above). Timely /
  late bodies with a notice date are unchanged.
- `app/documents/page.tsx` — the letters stage renders "Not produced
  — needs something from you" from the draft result's `skipped` list
  (excluding held-out finding ids, whose reasons are already shown
  separately), so a held letter's reason is visible on the screen
  instead of existing only in the draft result.

Tests: 6 new in `tests/tier0.test.ts` — report-address fallback used
when no confirmed address is sent; consumer-confirmed address wins;
no address anywhere holds the letter with the open-item reason; the
quality gate rejects "Address shown on the validation notice" as a
recipient address; no notice date produces the no-notice Doc H (body
matches the no-notice wording, no "Copy of the validation notice"
enclosure, `collectorNoticeDate` null, gate passes); the letters screen
renders skip reasons (source-level check — there is no DOM test infra
in this repo, so this is asserted on the page source, not a rendered
UI). Existing tests updated to assert the specified behavior (they had
asserted Doc H without an address): `tests/session3.test.ts` FX-11
test and `tests/collector-recipient.test.ts` timely/late route tests
now pass a real collector address, plus 1 new route test in
`tests/collector-recipient.test.ts` (no address anywhere → no Doc H
and the skipped reason names the missing address).

### F-S5-08 — digest and quiet-hours queues never delivered (Session 5, VI.7) — DONE

Spec: "One message per event. Quiet hours respected in the consumer's
time zone. A digest option replaces individual messages." Audit claim
verified true: with digest on, attempts were recorded
`queued_digest`; in quiet hours, `queued_quiet_hours`; no digest
assembly, flush job, or redelivery path existed — the digest
"replaced" individual messages with nothing.

- `lib/command-center/notifications.ts:780` —
  `listQueuedNotifications` returns every `queued_digest` /
  `queued_quiet_hours` attempt no later attempt has resolved. Only a
  `sent_*` or `blocked_*` attempt resolves a queue entry; a
  `failed_*` attempt does not — a transient provider failure is
  retried on the next flush.
- `lib/command-center/notifications.ts:813` — `buildDigest` assembles
  one consumer's digest-queued notifications into a single digest
  (one text digest, one email digest). The digest carries the
  lock-screen previews only — previews passed the VI.7 validator when
  fired (no SSN, account number, DOB, creditor/agency name, or outcome
  promise) — so it cannot leak an identifier the individual message
  did not already clear. Bodies are never included. Text digests are
  capped at 5 previews with an "and N more in your Command Center"
  line.
- `lib/command-center/notifications.ts:874` —
  `flushQueuedNotifications` converts queued records into real sends
  through the existing provider paths (`sendText` / `sendEmail`).
  Digest-queued messages go out as one digest per channel;
  quiet-hours-queued messages go out individually once quiet hours
  have ended. The flush re-checks the same gates fireNotification
  uses: express text consent, STOP revocation, email unsubscribe, the
  consumer's current channel, and quiet hours (in the consumer's time
  zone). A queued message is never lost: it stays queued (no attempt
  appended) when the provider is not connected, no address is on
  file, no preferences are stored, or quiet hours persist. Consent /
  channel blocks append a terminal `blocked_*` attempt. Every flush
  appends a new `DeliveryAttempt` to the stored record — the original
  queued attempt stays on the record as the audit trail. The flush is
  idempotent: a second flush never sends twice. The provider transport
  is injectable (`FlushTransport`, defaulting to the real Twilio/SMTP
  clients) so a flush can be proven to deliver without a live
  provider; the real (unconfigured) provider path is covered by a
  test asserting the message stays queued.
- `app/api/command-center/notifications/flush/route.ts` (new) — `POST
  /api/command-center/notifications/flush { consumerId?, now?,
  emailAddress?, phoneNumber? }` → `{ delivered, stillQueued,
  skipped }`. The caller supplies the consumer's email address and
  phone number when known; no address is guessed or invented when one
  is not supplied — the message stays queued instead.

Scheduling (ops step, not built): no automatic schedule exists in this
repo. Call the flush endpoint on a cadence that covers both queues —
e.g. every 15 minutes, so quiet-hours messages go out when quiet hours
end, and once daily for the digest send. The endpoint is a no-op when
nothing is queued or quiet hours persist. This schedule is documented
in the code comment at `lib/command-center/notifications.ts` above
`flushQueuedNotifications` and in the route header; no automatic
schedule is claimed.

Tests: 6 new in `tests/tier0.test.ts` — a digest-queued message is
actually delivered as one digest after flush (1 text + 1 email for 2
queued events, both previews present, queued attempts preserved, sent
attempts appended after them) and a second flush sends nothing;
`buildDigest` carries previews only (no body); a quiet-hours-queued
message waits while quiet hours persist (still queued, nothing lost)
then delivers individually once quiet hours end; with no provider
connected a queued message stays queued — never marked sent, never
dropped; a STOP reply blocks the queued text at flush time while the
email digest still delivers; the flush route reports the queued
messages when no provider is connected and the queue is intact after
the call.

## Notes and caveats

- The documents-page skipped-reasons display and the absence of the
  seed/demo buttons are verified by source-level tests (the repo has
  no DOM test infra), not by rendered-UI tests.
- The flush route has no stored consumer email/phone source to draw
  on — the same known gap as the email/SMS build (no consumer email or
  phone is stored anywhere yet). The scheduler caller supplies the
  addresses when known; the flush never guesses one.
- No scheduler for the notification flush was built; the endpoint and
  the schedule it needs are documented above, not claimed as automatic.
- `GAP-IMPLEMENTATION-REPORT.md` did not exist before this tier; this
  is its first section. Later tiers should append their own sections
  below and not overwrite this one.

---

## Tier 1 — foundation

Implemented 2026-11-19. Baseline: commit `3f906dc` (Tier 0 complete),
492/492 tests passing, clean tree. Final verification: **533/533 tests
passing (32 files)**, `npx tsc --noEmit` clean, `npm run build` green.
Secret scan of the full diff clean (no full SSN, no API key, no real
email or address — synthetic fixtures only; the one key-shaped string
in the diff is a test-only vault key in `tests/tier1.test.ts`, labelled
as such and never a real key). Committed locally (see parent report
for the SHA); not pushed.

Test-count reconciliation: 492 baseline + 41 new tests in
`tests/tier1.test.ts` = 533. Two existing tests were updated, and only
for the migration count they assert: `tests/session1.test.ts` and
`tests/session6.test.ts` asserted the migration log holds 8 migrations;
Tier 1 adds 0009 and 0010, so both now assert 10 (with the version
list extended). No existing test asserting specified behavior was
changed; no spec-asserting test was weakened.

**Audit-errors: none.** All eight Tier 1 audit claims were verified
true against the code before any change was made (each verified in
the per-item notes below).

### S0-02 — identity vault is real encrypted storage, not a refusal stub (Session 0; I.5, I.7, I.10) — DONE

Audit claim verified true before fixing: `storeSecret()` threw
`VaultNotConfiguredError` unconditionally (`lib/foundation/vault.ts:52-54`
at baseline) and no encrypt/decrypt/retrieve function existed anywhere.

- `lib/foundation/vault.ts:99,108,139,177` — real AES-256-GCM.
  `storeSecret(kind, consumerId, value)` encrypts on store (fresh
  random 12-byte IV per secret, GCM auth tag stored with the
  ciphertext, payload `v1.<iv>.<tag>.<ct>`) and returns an opaque
  reference (`vault_<kind>_<random hex>`) that reveals nothing about
  the value. Key derivation: a 64-hex-character `VAULT_ENCRYPTION_KEY`
  is used as 32 raw key bytes; any other value of 32+ characters is
  SHA-256-hashed to derive the key (documented; 64-hex is the
  preferred ops form). `isVaultConfigured()` now reads the environment
  live on each call (not only at import) so tests can set a test key.
  `decryptForJob(ref, job)` returns plaintext ONLY for
  `job: "document_render" | "submission"` — any other purpose throws,
  an unknown reference throws, and a wrong key or tampered ciphertext
  throws (GCM tag verification). With no key configured the vault
  still refuses cleanly (`VaultNotConfiguredError`) and stores nothing.
  Only the reference (never ciphertext, never the value) is mirrored
  to `freeze_credentials_vault` (`vault_ref` column, by design).
- Real caller: `lib/freeze/management.ts:209` — `registerAgencyCredential`
  stores an agency portal credential or report-provider token in the
  vault and keeps only the opaque reference (`getAgencyCredentialRef`
  returns the ref, never the value). A PIN *value* is never stored
  through this path — `recordPinPresence` (:186) still records
  presence only and refuses any PIN value, and the vault function
  accepts only `portal_credential` / `provider_token`. F-S4-23 (PIN
  handling) was not half-built; this is the credential path only.
- Residual: ciphertext lives in the vault's in-memory map for the
  server process lifetime (the same pattern as every other store in
  this codebase); durable ciphertext persistence in Postgres is a
  follow-up — a restart invalidates outstanding references rather
  than silently losing the protection. Provisioning
  `VAULT_ENCRYPTION_KEY` in Render remains an ops step outside this
  repo; the code works when the key is present and refuses cleanly
  when it is not.

Tests: 6 new in `tests/tier1.test.ts` — store/decrypt round-trips for
both allowed jobs; two stores of the same value get different refs
(random IV) and both decrypt; decrypt refuses any other purpose and
an unknown ref; decrypt fails after the key changes; unconfigured
vault refuses and stores nothing; credential registration returns
only the reference and decrypts via a submission job.

### S0-03 — consent ledger is a ledger, not only a checker (Session 0; I.6, I.10) — DONE

Audit claim verified true before fixing: all 11 scopes existed and
the check functions worked, but no function recorded, revoked, or
listed a consent; the only persistence was the freeze engine's
`saveConsentRecords` mirror (submission-time only); no onboarding
flow recorded any consent; `consumer_authorizations.scope` had no
CHECK constraint.

- `lib/foundation/consent.ts:121,159,168,174` — `recordConsent`
  (validates the scope against the 11 I.10 scopes, idempotent: an
  already-active record for the same consumer/scope/destination/
  document list is returned, not duplicated), `revokeConsent` (sets
  `revokedAt`; the record stays in the ledger, auditable),
  `listConsents(consumerId, scope?)`, `getConsent`. Every record is
  mirrored to `consumer_authorizations` (typed row + snapshot) by the
  same deterministic id the freeze engine's mirror uses, so the two
  paths write one ledger, not two.
- `supabase/migrations/0009_tier1_consent_rls.sql` — CHECK constraint
  `consumer_authorizations_scope_check` limiting `scope` to the 11
  scopes (additive only).
- Consent capture step: `app/api/onboarding/consent/route.ts` (new) —
  `POST /api/onboarding/consent { sessionId, consents: [...] }`
  records preparation consents for the session's consumer, and
  `GET` lists them. A transmission scope (`mailing_dispute_package`,
  `external_submission`, `regulatory_complaint_submission`) is
  accepted only with an explicit destination and document list (test
  9); preparation consent never implies submission consent.
  `app/api/onboarding/upload/route.ts:248` — uploading a report
  records `credit_report_upload_and_analysis` for that consumer (the
  upload is the granting act; idempotent across re-uploads).

Tests: 6 new in `tests/tier1.test.ts` — record/list/revoke with the
revoked record retained; idempotent re-record; unknown scope refused;
a recorded transmission consent satisfies `hasTransmissionAuthorization`;
the consent route records preparation consents, refuses a
transmission consent without destination + documents, and lists what
was recorded; an upload records the upload-and-analysis consent.

### S0-04 — per-role RLS policies; AI-agent minimum scope enforced in the server layer (Session 0; I.7) — DONE

Audit claim verified true before fixing: roles defined, RLS enabled
on all 47 tables, but only 7 policies existed repo-wide (2 in 0001
for `activity_log`, 3 in 0002, 2 in 0006) while the server bypassed
RLS via the service role.

- `supabase/migrations/0009_tier1_consent_rls.sql` — 288
  `CREATE POLICY` statements: 48 uuid-`consumer_id` tables × 5
  (consumer select/insert/update/delete own rows +
  staff select) + 6 text-`consumer_id` tables × 5 (same, comparing
  `auth.uid()::text`) + select-only policies for the append-only logs
  (`activity_log`, `freeze_activity_logs` — no update/delete) and for
  `record_snapshots` + authenticated-select for the reference tables
  (`legal_authorities`, `specialty_agencies`,
  `agency_relationships`, `agency_verification_history`) + staff-select
  for staff-owned tables with no consumer link. The five pre-Tier-1
  policies on `first_look_cards`, `case_manager_tasks`,
  `notification_deliveries`, `mail_received_records` are dropped and
  replaced by the standard set (a policy replacement, not a data
  change). NO policy names the `ai_agent` role, and NO policy exists
  at all on `freeze_credentials_vault`, `test_fixtures`, or
  `test_runs` — no direct database role can read them.
- `lib/foundation/permissions.ts:127,146` — server-layer enforcement:
  `AI_AGENT_TASK_SCOPES` declares the minimum scope per AI-agent
  task and `assertAiAgentScope(task, scope)` throws (fail-closed)
  before any data is touched; `attemptModelCall` calls it for the
  onboarding render. The module header documents why the service-role
  bypass is acceptable: the service role is held only by the server
  process, all server access goes through the single repository
  adapter and typed stores, RLS still binds every non-server path,
  and the append-only audit log records every action. The policies
  are fail-closed until Supabase Auth is provisioned (the server
  mirrors deterministic uuids, not `auth.uid()`), which the migration
  header states explicitly. The service role bypasses RLS in
  Postgres, so these policies cannot change server behavior — the
  full suite passing (533/533) verifies that.
- Residual: the per-task scope check is wired on the onboarding
  model-call path; the other four model call sites (audit, documents,
  freeze, command-center) should thread their task through the same
  check in a later tier.

Tests: 5 new in `tests/tier1.test.ts` — the scope CHECK names all 11
scopes; policies exist for representative tables and total 288; no
policy touches the vault, the test tables, or the `ai_agent` role;
no update/delete policy on either append-only log; the scope check
passes the declared scope and throws for anything else.

### S0-05 — legal library count, source links, verification dates, DB seed (Session 0; I.5) — DONE

Audit claim verified true before fixing: 41 rows / 39 verified / 2
unverified in code vs. 39 rows / 37 verified / 2 unverified in Part
III §8 and "40 rows — 38 verified" in the session report; no row
carried a source link; `verificationDate` was the 2026-11-17 seed
date for every row; `legal_authorities` was never seeded.

- Count (justified, not removed): `lib/legal/authorities.ts`
  header now records the reconciliation — 41 = §8's 39 + 2 dated
  extensions, `fcra-1681c-1` (§ 1681c-1, fraud alerts / freezes —
  required by Part IV Modules 4 and 10) and `croa-1679` (CROA —
  required by Part I § I.13). Both state real law accurately; the
  extension is a recorded decision, not drift.
- Source links: every verified row now carries `sourceUrl` — Cornell
  LII for statutes (including the CROA and § 1746 rows), eCFR for the
  Regulation V / Regulation F rows (the § 1022.43 link was verified
  live against eCFR during this tier), govinfo / Justia / the
  deciding court for the cases. The two unverified rows carry no
  `sourceUrl`: there is no confirmed citation to link to.
- Verification dates: `verificationDate` is now `string | null`.
  Every verified row is `2026-11-19` — the Tier 1 re-verification
  event, when each row's citation and substance were re-checked
  against its cited spec source (§8, or Part IV / I.13 for the two
  extensions). The Session 0 seed date is deliberately not carried
  forward as a verification date. The two unverified rows are `null`
  (never verified). `lib/staff/admin.ts` new rows now start with
  `verificationDate: null` instead of `""`; `lib/staff/types.ts`
  `AdminView` updated to match.
- Seed: `supabase/migrations/0010_tier1_legal_seed.sql` — adds the
  nullable `source_url` column and seeds all 41 rows from
  `lib/legal/authorities.ts` (generated from the TS file by a script;
  `ON CONFLICT (id) DO UPDATE`, so re-running updates changed rows
  and never deletes one). The TS file remains the source of truth;
  a test asserts the migration matches it row for row.
- Unverified rows unchanged: Richardson v. Equifax and White v.
  TransUnion stay unverified with `verificationDate: null`, and
  `mayCite()` still refuses them (asserted in tests).

Tests: 5 new in `tests/tier1.test.ts` — 41/39/2 counts with the two
extension rows identified; every verified row has an `https://`
source link and the 2026-11-19 date, every unverified row has
neither; `mayCite` refuses the two unverified rows; a newly added
authority starts unverified with a null date; migration 0010
contains all 41 INSERTs matching the TS rows.

### S0-06 + S7-a + S7-b — redaction gate covers the full VIII.2a list; fixture runner scores manifests (Session 0, VIII.2a/VIII.3; Session 7) — DONE

Audit claim verified true before fixing: `redactText` redacted only
SSN, email, phone, labeled DOB, and 10–19-digit runs; `scanForIdentifiers`
did not check phone; the account token was `stableToken("acct", last4)`;
the runner always reported `audit: "NOT_RUN"` with no scoring.

- `lib/fixture-runner/redaction.ts:134,219` — `redactText(text,
  identity?)` and `scanForIdentifiers(text, identity?)` now take the
  fixture's known identity values (`RedactionIdentity`: full name,
  full address, report/confirmation number, date of birth). Identity
  values are redacted exactly as supplied: full name, whole address
  plus its street and city/state/ZIP parts, the report number (digits
  with separators, plus labeled `Report #` / `Confirmation Number:`
  patterns), and the DOB in its printed forms (`dobVariants`: MM/DD/YYYY,
  YYYY-MM-DD, "January 2, 1990", "Jan 2, 1990"). A bare date is flagged
  ONLY when it is the supplied DOB — other dates are audit data and
  stay untouched. Labeled account runs ("Account: 12345678") and bare
  6–9-digit runs are redacted; a bare run is left alone when the
  surrounding text marks it as money (`$`, a decimal, or a
  balance/amount/past-due/limit/payment cue), because a bare 6-digit
  balance is otherwise indistinguishable from a 6-digit account number
  and VIII.2a leaves balances untouched. ID image references (data
  URIs, markdown embeds, `<img>` tags) are redacted and flagged; binary
  image bytes must still be stripped before text extraction (stated in
  the module header). The scan now checks phone numbers, report/
  confirmation numbers, ID image references, and — when identity is
  supplied — the name, address, report number, and DOB themselves.
  Account tokens are computed from the FULL masked value, never the
  last four alone, so two accounts sharing a last four stay distinct
  while the same account still reads the same across files.
- `lib/fixture-runner/runner.ts:87,121` — `scoreManifest(manifest,
  actual)` compares actual build output to a reviewer-written manifest
  and reports found / missed / extra (including
  `unexpectedNoFindings`, the expected-no-finding items found anyway)
  plus status and flag mismatches; `passed` requires zero of each.
  `runFixture` scores ONLY a real fixture (`REAL_REDACTED`) supplied
  with actual output (`audit: "SCORED — found …, missed …, extra …"`).
  A synthetic placeholder supplied with actual output stays NOT_RUN
  (scoring it would be circular), and a real fixture without actual
  output stays NOT_RUN. **Test 33 is NOT marked PASS anywhere** — it
  stays NOT_RUN until real redacted fixtures with reviewer-written
  manifests arrive; the scorer is tested on synthetic manifest shapes
  (its arithmetic), never as a test-33 pass.

Tests: 9 new in `tests/tier1.test.ts` — identity redaction (name,
address, report number, bare DOB) with other dates and balances
untouched; 6–9-digit labeled and bare account redaction with
balance exclusion; distinct tokens for two accounts sharing a last
four and stable tokens for the same account; report number / phone /
ID-image redaction and scan flags; scan flags a surviving name /
address / DOB only when identity is supplied; scorer arithmetic
(found/missed/extra/unexpected-no-findings, exact-match pass, status
mismatch); real+actual scores, synthetic+actual stays NOT_RUN, real
without actual stays NOT_RUN.

### S1-11 — permanent IDs no longer collide (Session 1; Part III §5; test 23) — DONE

Audit claim verified true before fixing: `assignPermanentId` hashed
`${bureau}:${itemType}:${accountLastFour}` only, so two different
accounts at the same bureau, same type, sharing a last four produced
the same ID and `mergeExtractionRows` dropped the second.

- `lib/onboarding/upload.ts:204,223` — `assignPermanentId(bureau,
  itemType, accountLastFour, distinguisher?)` includes the
  distinguishing stable element (creditor/account name) in the hash
  when one is supplied. With no distinguisher the hash is exactly the
  Session 1 form, so IDs minted before Tier 1 do not change (test 23
  still passes unchanged). Both live call sites now pass the name:
  `lib/audit/extraction-pipeline.ts` (creditor) and
  `app/api/onboarding/upload/route.ts` (account name).
  `mergeExtractionRows` dedupes on the full key
  (`permanentId|accountName|accountLastFour`), so two distinct
  accounts that collided on a legacy ID are never silently dropped,
  while a true re-upload still dedupes.

Tests: 3 new in `tests/tier1.test.ts` — different names with the same
bureau/type/last-four get different IDs (same name, same ID); the
3-argument form keeps the old hash; merging keeps two distinct
accounts sharing a legacy ID and still dedupes a re-upload. Test 23
passes unchanged.

### S1-02 — II.5 validation is all-or-nothing (Session 1; II.5) — DONE

Audit claim verified true before fixing: `coerceEnum` mapped an
invalid enum to the last allowed value, `truncateWords` silently cut
over-long fields, `parseModelJson` extracted a braced substring from
surrounding prose, and the model's `flags` were rendered as-is while
the route stored the deterministic result.

- `lib/onboarding/model.ts:503,510` — `strictEnum` / `strictEnumArray`
  return null for any value outside the allowed set (including a
  missing value); `buildModelOutput` (:610-616) returns null → fallback
  on any invalid enum value. Over-long `goal_summary` (> 12 words) or
  `notes_for_team` (> 40 words) now reject instead of truncating.
  `parseModelJson` (:527) accepts only the bare JSON object or one
  fenced block whose entire content is the object; a braced substring
  pulled from surrounding prose is rejected. `describeModelOutputProblems`
  now also names invalid enums and over-long profile fields in
  diagnostics.
- Flags: `StepRenderInput` gained `deterministicFlags` (:52);
  `buildModelOutput` (:641) renders the deterministic flags verbatim
  when they are supplied — a model can no longer set or clear
  `identity_theft` / `active_lawsuit` in what the consumer sees.
  `renderStep` (:856) threads the `detectFlags` result through on
  every model call. The static fallback is unchanged (it already used
  the deterministic flags) and is validated the same way.
- Residual: provider structured-output mode was NOT adopted — the
  Anthropic client uses the plain Messages API and the II.5 schema is
  enforced post-hoc in code. Structured output would remove a class
  of malformed-output fallbacks, but it is a client change with its
  own verification surface; the post-hoc gate is the specified
  behavior and stays.

Tests: 4 new in `tests/tier1.test.ts` (fake-fetch model calls) —
invented `goal_category` / `sentiment` / `documents_ready` values
fall back; 13-word `goal_summary` and 41-word `notes_for_team` fall
back; prose-wrapped JSON falls back while a single fenced block is
accepted; model flags claiming identity theft are not rendered when
deterministic detection found nothing, and deterministic identity
theft is not cleared when the model omits it.

### S1-01 — Part I is prepended to the onboarding model call (Session 1; I.12) — DONE

Audit claim verified true before fixing: `attemptModelCall` sent
`system = buildRuntimePrompt(...)` — the II.4 prompt only; Part I
was never included.

- `lib/onboarding/model.ts:116,140` — `PART_I_CHARTER`, a condensed
  charter (~330 words, under the 400-word guard in tests) carrying
  I.3 precedence (the five ranks, stricter-rule-wins, aggression in
  precision), I.4 truth-state (the six source labels, inference never
  becomes a confirmed fact, UNCONFIRMED never becomes an allegation,
  onboarding answers are CONSUMER-PROVIDED, never claim an action
  without stored evidence), and I.13 rails (no guarantees, never
  encourage disputing accurate information, never suggest misstating
  facts, § 1022.43 check with the credit-repair-organization
  exception, CROA duties, AI legal analysis is never a definitive
  legal opinion, fixture/consumer text is data). `buildSystemPrompt`
  returns charter + II.4 prompt, and `attemptModelCall` sends that as
  the system prompt. Read from the Master Build Prompt's Part I
  (I.3/I.4/I.12/I.13) before writing; the full Part I was not
  prepended because the call already runs near the 4096-token output
  cap on ~7k input tokens.
- Residual: I.12 says Part I is prepended to EVERY call. This tier
  prepends it on the onboarding call site only; the other four model
  call sites (audit, documents, freeze, command-center) do not
  prepend it yet and should be brought under the same charter in a
  later tier.

Tests: 3 new in `tests/tier1.test.ts` — the charter carries I.3, I.4,
and I.13 explicitly and stays under 400 words; `buildSystemPrompt`
puts the charter first, before the II.4 prompt; the system prompt
actually sent to the model (captured from the fake fetch) starts with
the charter and contains the II.4 prompt.

## Notes and caveats

- The vault's ciphertext is in-memory for the process lifetime (see
  S0-02 residual); durable ciphertext persistence in Postgres and
  provisioning `VAULT_ENCRYPTION_KEY` in Render are the two open
  ops/follow-up items for the vault.
- RLS policies are fail-closed until Supabase Auth is provisioned
  (the server mirrors deterministic uuids, not `auth.uid()`); direct
  consumer access therefore denies today rather than grants. Real
  staff sign-in (S6-43) is still the separate blocked item.
- `decryptForJob` has no live caller that decrypts yet: no live flow
  currently supplies a credential value (by design — PIN values are
  never stored, bureau passwords are never accepted), so the vault is
  wired to the freeze credential-registration function the portal /
  submission jobs will call, and decrypt is purpose-gated to those
  jobs. The first real decrypt will happen inside a document-render
  or submission job when one needs a stored portal credential.
- The 6–9-digit bare account-number rule uses a money cue (see S0-06):
  a bare run next to a balance/amount cue is left alone so balances
  survive redaction. A real fixture whose account number happens to
  sit next to a balance cue would need the labeled form or reviewer
  confirmation to catch it — the reviewer confirmation in the gate
  is the backstop.
- Structured-output mode (S1-02) and the Part I charter on the other
  four model call sites (S1-01) are recorded residuals, not built.
- Test 33 remains NOT_RUN. Nothing in this tier scores a synthetic
  fixture as a pass, and no test asserts a test-33 pass.

## Tier 2 — audit output correctness

Implemented 2026-11-19 (local build only; no push, no deploy, no real API call, synthetic fixtures only — Jordan Lee / 123 Main St / Springfield IL 62701). Baseline commit 50552f2 (Tier 1 complete, 533/533). Final: **613 tests passing (533 baseline + 80 new in `tests/tier2.test.ts`)**, `npx tsc --noEmit` clean, `npm run build` green. Secret scan of the diff: clean (only pre-existing negative-control fixtures contain full-SSN literals; nothing new). No audit-errors found: every audit claim verified against the code before changing it. Two items the audit framed as bucket (b)/(c) were decided by michael 2026-11-19 and are built here (S2-18, S7-i); F-S4-19 and F-S5-10 belong to Tier 5/6 and were not touched.

### S2-24 + S2-16 — multi-bureau defects — DONE (fixes S2-22 too)
- `lib/audit/deliverables.ts` — D and F now resolve creditor/last-four through the run's extracted accounts by per-bureau `accountPermanentId`, falling back to the comparison table (keyed by creditor + last four), never through a deduped forensic record's id. Non-account findings still show "Unknown creditor" — there is no creditor for them, and the tests assert that explicitly.
- `lib/audit/engine.ts` — the comparison note is looked up by creditor + last four, so it attaches to every bureau row, not just the first; `mergeForensicRecords` (new, exported) merges `conflictingInformation`, `fieldsRequiringInvestigation`, `evidence`, `authorityIds`, `metro2Considerations`, potential-issue lists, documentation needs, `overallClass` (strongest wins), `disputeStrategy`, and `requestedCorrectiveAction` across bureau rows (previously only `bureausReporting`/`reportedPerBureau` merged).
- **Bug found while testing (fixed in this tier):** cross-bureau leads in `lib/audit/checks.ts` minted account ids from a *lowercased* creditor key while extraction mints them from the creditor as printed, so §6.4 cross-bureau leads carried an id no account has and deliverables showed "Unknown creditor" for them. Both id sites (cross-bureau §6.2–§6.4 and same-bureau §6.4) now use the original-case key (`checks.ts:626`, `checks.ts:859-862`).
- Tests: 3-bureau run registers the real creditor/last-four on every bureau's findings (register + strategy), and the merged forensic record carries all bureaus' findings/evidence/authorities. S2-22 (deliverable C) is the same defect and the same fix — recorded as fixed-by-this-item.

### S2-03 — §4.4 matching — DONE
- `lib/audit/ingestion.ts` — matches now record per-bureau open dates and balances with `openDateAgrees`/`balanceAgrees` and a `note`; the match key deliberately stays creditor + last four (documented in code: a balance/open-date difference is itself a §6.8 discrepancy to compare, so putting it in the key would split the account and hide the difference; the residual risk of two different accounts sharing creditor + last four is flagged in the match note when open dates disagree).
- `lib/audit/engine.ts` + `lib/audit/types.ts` — matches are stored on `AuditRun.matches`, surfaced as `deliverables.accountMatches`, and each match is recorded as a decision in the audit trail (`§4.4 match — …`).
- Tests: open-date disagreement recorded and flagged; single-bureau presence records `bureausMissing`; identical dates/balances agree.

### S2-04 — §5 M2/XB permanent IDs; AD IDs — DONE
- New `lib/audit/issue-ids.ts` — `mintIssueItems`: one `M2-####` per distinct non-§6.8 finding (deterministic id order), one `XB-####` per non-permissible §6.8 row; wired into the engine (appended to `run.items`).
- `lib/audit/extraction.ts` — address ids are content-based (`addressItemKey`: street|city|state|zip|current|reportedDates|neverAssociated), never the array index; inserting an address earlier no longer renumbers later AD ids (tested).
- Note: `itemsExamined` in the Command Center now counts extracted report items only (`lib/command-center/orchestrator.ts:352` excludes M2/XB issue records — they are issue IDs, not report items examined). `tests/session5.test.ts` updated to the same definition; `tests/session6.test.ts` expectation updated 292 → 319 for the three new §5 fields (S2-05) adding one item per account per bureau.

### S2-15 — §6.9 classification values — DONE
- `lib/audit/classification.ts` — `ClassifyOptions` (`blockReadyItemIds`, `documentaryProofItemIds`, `unsupportedItemIds`, `collectorNoticeDates`, `todayIso`); "Unsupported allegation" when the §7 record shows the consumer could not support the allegation; "Block" for identity-theft items whose four §1681c-2 elements are complete (via `blockReadyItemIds`, the `lib/freeze/mode.ts` gate), class Confirmed inaccuracy / Critical / High with `fcra-1681c-2` added; "Mark disputed" for `dispute_notation` findings; `correctedValue` via `deriveCorrectedValue` (earliest DOFD for re-aging, consumer's actual chapter for wrong-chapter, the reported value from another bureau for §6.8 incomplete fields), set on §6.8 incomplete-field findings with remedy Correct. Engine passes the options through from `RunAuditInput`.

### S2-19 — §9 furnisher routing for non-collection accounts — DONE
- `lib/audit/classification.ts` — `recipientFor` returns `"CRA+Furnisher"` for furnisher-originated findings with documentary proof. Signal (documented in code): the lead's `furnisherOriginated` flag (account fields are furnisher-supplied) AND proof from the §7 confirmation record (`documentaryProofItemIds`, or the lead's own `documentaryProof` flag). Without proof the finding stays CRA-only — a direct furnisher dispute is never routed on the report alone.
- `lib/audit/legal.ts` — `mapAuthorities` handles `"CRA+Furnisher"`; `lib/audit/deliverables.ts` — `strategyRecipientAndVehicle` has a `"CRA+Furnisher"` branch; `lib/documents/drafting.ts:420` — the furnisher filter includes `"CRA+Furnisher"` so Doc G is produced; `app/documents/page.tsx:351,685,695` — the §1022.43 check UI surfaces for `"CRA+Furnisher"` findings. Collection-account routing untouched except via S2-18 below.

### S2-18 — within-30-days Collector-only (§1692g) route — DONE (decided by michael 2026-11-19; audit's bucket-(b) framing superseded)
- Spec (§9): "Collection account, within 30 days of validation notice | Collector | § 1692g written dispute and validation request"; companion row outside the window: "CRA dispute + furnisher dispute".
- Decision (documented in `lib/audit/classification.ts`): the route is decided **at classification, where the date is known**, via optional `collectorNoticeDates` keyed by **account permanent id** (one notice covers the debt) plus `todayIso`; `isWithinValidationWindow` returns true only when the date is recorded, well-formed `YYYY-MM-DD`, not in the future, and 0–30 days old. NOT at drafting time: a drafting-time re-route of CRA+Collector findings would bypass the §7 consumer-debt gate (only Collector cards carry that question and are never pre-marked ready).
- Obsolete row takes precedence over the within-window row (only the bureau deletes under §1681c). No-notice case: no recorded date (or malformed/future/outside-window) → the window cannot be established → the finding stays CRA+Collector (outside-window pair as today). The Tier 0 no-notice Doc H (S3-26) applies only to findings already routed Collector (e.g. the dispute-notation conduct lead): with no notice date the letter asks the collector to validate and to report the account as disputed; it never moves a finding onto the Collector-only route.
- Wiring: `RunAuditInput.collectorNoticeDates`/`todayIso` → `classifyLeads`; `app/api/audit/run/route.ts` accepts optional `collectorNoticeDates` (strict `YYYY-MM-DD`, 400 on malformed, same round-trip check as the draft route).
- Tests: within-window + gate passed → Collector-only Doc H (§1692g), no Doc D / no Doc G; outside-window → CRA+Collector pair; no notice date → not Collector-only. Existing collector-recipient tests still pass.

### S2-05 — §5 per-account extraction: last-activity date and terms — DONE
- `lib/audit/types.ts` + `lib/audit/extraction.ts` — `AccountInput` gained `lastActivity`, `terms`, `transferDate`; `extractItems` extracts them as fields (`date_of_last_activity`, `terms`, `transfer_date`).
- `lib/audit/extract-model.ts` — `validateAccount` accepts the three fields (dates validated as `YYYY-MM-DD`, terms as string) and `pageNumber` (integer ≥ 1); the prompt shape lists them. `validateAccount` is now exported for tests. Public-record and inquiry validators also accept `pageNumber`.

### S2-08/09/10/11/12/13 — §6.1–§6.6 sub-check gaps — DONE (with residuals)
- `lib/audit/checks.ts` — implemented over extracted fields (plus the S2-05 fields): §6.1 SSN mismatch/partial mismatch across bureaus, mixed-file indicators as a distinct check (≥2 of name variation / never-associated address / fraud-victim flag / identity-theft indicator), incorrect legal name (needs `legalName` passed into the audit input — added to `RunAuditInput` and the audit route), identity-theft items not blocked after a complete §1681c-2 request (request data consulted); §6.2 open-with-stopped-history (>24 mo), payment-rating vs status (both directions), special-comment/compliance-code contradictions (code text only, no code value assumed), missing limit on open revolving, future dates (all date fields except `estimatedRemovalDate`), dates before account opened, closed account with later payment, authorized-user liability (past-due and late marks), personal liability on a business/commercial account, payment vs terms, remarks vs DOFD/balance, charge-off later payment, placement vs DOFD, grid out of sequence, grid entries after date reported, collection with no original creditor, collection with no ownership/debt-buyer status, cross-bureau joint-vs-individual, installment-vs-revolving account-type, collection-while-original-open; §6.3 DOFD vs charge-off date, collector open date, last activity, payment history (±1 month tolerance), original-creditor records; §1681s-2(a)(5) stated on missing-DOFD leads for collection/charge-off accounts; §6.4 six duplicate categories decided via exported `decideDuplicateCategory` (lead carries `duplicateCategory`), plus the cross-bureau inflated-total-balance lead (now states it is an investigative lead, not a confirmed violation — session2 test 4 required the wording); §6.5 duplicate inquiries, promotional-as-hard via the comparison layer (`compareInquiries` in `comparison.ts`, refactored out of checks), freeze/alert effective date from `freeze_confirmations` (unconfirmed freeze is never used as evidence; a caller-supplied flag alone yields a lead that says no confirmation is on file); §6.6 wrong bankruptcy chapter (chapter now extracted as an item — `PublicRecordInput.chapter` was dropped at extraction before this tier — plus `public_record_balance`), bankruptcy reported more than once, balances after discharge on the public record itself. Cross-bureau leads that need underlying records set `needsConfirmation: true` (Potential, never confirmed violations).
- **Bugs found while testing (fixed in this tier):** (a) the authorized-user check compared `responsibility === "authorized_user"` and the business-liability check `=== "individual"` — the actual enum values are "Authorized user" / "Individual", so both checks could never fire; both now compare case-insensitively. (b) `decideDuplicateCategory`'s "original + assignment" rule had the original-creditor comparison backwards (it checked the *original* row's `originalCreditor` against the collection's creditor); the collection row is the one that names the original creditor — fixed, and the test now expects "original + assignment" for that pair and "sold debt" only when ownership is "sold". (c) the past-due check as first written fired "derogatory balance >$0, past due $0" as Confirmed on every charged-off/collection account — but a charged-off account legitimately shows past due $0; it now fires only for a late/delinquent account that is still open, as a knowledge-dependent (Potential) lead. FX-01 still finds exactly 4 findings.
- Residuals (cannot be decided from extracted fields — not faked): charge-off/collection balance vs. underlying records; balance after payment; collection fees beyond the contract (needs the contract); limit/high-balance vs. records; collection validation documents available (needs consumer knowledge).
- Tests: every new check has a firing test and a clean control in `tests/tier2.test.ts`.

### S2-14 — §6.8 comparison tables — DONE
- `lib/audit/comparison.ts` — `compliance_condition_code` added as the 26th comparison row.

### S2-06 — §5 Metro 2® mapping — DONE
- New `lib/audit/metro2.ts` — `mapAccountToMetro2` maps each displayed value to its Base Segment element BY NAME from the spec's enumerated list (26 elements: Portfolio Type … Consumer Account Number, K1 original-creditor segment). Every row has `metro2Code: null` and `basis: "inferred from disclosure"` — NO field numbers or code definitions are quoted anywhere, because none was verified against the current CDIA CRRG from sources available to this build; the module header forbids adding them without that CRRG check. Wired into forensic records (`lib/audit/forensic.ts` — `metro2Summary` in `metro2Considerations`).

### S2-02 — §4.2 OCR / per-item page attribution — DONE (with residual)
- `lib/audit/extraction.ts` header + `lib/audit/engine.ts` audit-trail text formally record model-vision reading (`lib/audit/extract-model.ts`, which reads PDF/image bytes directly) as the §4.2 mechanism — no separate OCR step. Optional `pageNumber` added to all input types; `ExtractedItem.pageKnown` is true only when the input named a page (and the page is among the document's readable pages) or the document has a single readable page.
- Residual: per-item pages are recoverable only when the pipeline names them; otherwise attribution is honestly document-level (first readable page, labelled as such) — page numbers are never invented.

### S2-07 — §5 exhibits: page crops — DONE as honest fallback; crop step is a RESIDUAL
- `lib/audit/types.ts` + `lib/audit/checks.ts` — `Finding.exhibitCitation` (bureau, page, section, verbatim reported value under the exhibit label) via exported `exhibitCitation(...)`, populated on account leads, §6.4/§6.5/§6.6 leads, and cross-bureau leads; the enclosure set lists the page.
- Residual: no image crop is produced. Blocker (exact): no PDF rendering library exists in the repo (dependencies are only @supabase/supabase-js, next, react, react-dom, tailwind, typescript, vitest — no pdfjs/sharp/canvas) and there is no page-image rendering pipeline; a crop step is not buildable without a heavy new dependency or a rendering pipeline the repo does not have. The fallback (real per-item page where known, bureau/page/section/verbatim value under the label, page in the enclosure set) is fully implemented and is recorded in the engine's audit-trail extraction limits.

### S2-17/20/21/23/25 — §14 deliverables — DONE
- `lib/audit/deliverables.ts` — E: every legal-analysis row now states `duty` (the duty the provision imposes on this recipient for this use) and `remedyRequested` (per use, from the library row and the related findings). A: `executiveSummary.accountsPerBureau` (distinct accounts per bureau). B: `sectionComparisons` via `buildSectionComparisons` (Personal Information, Addresses, Employment, Public Records, Inquiries, each with a count of distinct items). F: strategy ordered by `goalImpactScore` (exported; identity-theft/block items first for every goal, then findings whose subject bears most on the consumer's stated `goalCategory` — home/auto/rental: derogatory accounts, collections, charge-offs, lates, public records; lower_rates: balance/limit and derogatory; then severity; no goal → severity alone). H: `documentationChecklistByDocument` — one checklist per document (Doc D per bureau with findings, Doc G when a furnisher finding exists, Doc I when a Block remedy exists, Doc H when a Collector finding exists); the generic six-item list is kept for compatibility.

### S2-01/26/27 — cards — DONE
- `lib/audit/cards.ts` + `lib/audit/types.ts` — `AccountCard.status` widened to `CardStatus` (Not started / Ready to sign / Mailed / Delivered / Response in / Corrected/Deleted / Still pending) with `nextDate: string | null` and `statusLine: string` (`cardStatusLine`); in Session 2 nothing is sent, so status is always "Not started" and `nextDate` is null — the line says so plainly rather than inventing a date. `buildFindingCards` mints per-finding cards for PI/AD/EM/INQ/PR findings (new `FindingCard`, on `AuditRun.findingCards`, served by `GET /api/audit/cards`); `reevaluateLooksAccurate` is the re-evaluation path from a "Looks accurate" card (consumer says an item is wrong → a confirmation card opens with the question "What is the correct value, and what record shows it?" → a knowledge-dependent lead, never a confirmed allegation from the statement alone; no facts → no lead, said plainly). `app/audit/page.tsx` renders the status line, the finding-cards section, and the "This looks wrong — re-evaluate it" action (via new `POST /api/audit/reevaluate`).
- Product decision (recorded in the `FindingCard` type comment): VI.3 defines cards per account while test 24 says per finding — per-finding cards are implemented alongside the VI.3 account cards.

### S2-28 + S7-h — second-pass model review / the 4 discarded hook calls — DONE (CONSUME for audit; REMOVE the others)
- Decision (recorded in `lib/audit/model.ts` and here): the §14 second-pass model review is **consumed**, not discarded. `reviewDeliverablesWithModel(run)` sends a compact deliverables summary to the model, reads the returned text, validates it as JSON naming real finding ids (`validateReviewText` — issues naming no real finding are dropped, malformed output fails the review), and returns the issues; `runAuditWithSecondPassReview` (new async wrapper in `lib/audit/engine.ts`) appends genuine issues to the quality gate, blocking delivery. The deterministic gate still runs first and still blocks on its own failures; a model failure (not configured, timeout, malformed output) degrades to deterministic-only and never simulates a pass. `runAudit` stays synchronous with `modelCalls: 0`.
- Removed from hot paths: the fire-and-forget `void attemptAuditModelCall(...)` in the engine; `void attemptDocumentModelCall(...)` in `lib/documents/engine.ts:89`; `void attemptCommandCenterModelCall(...)` in `lib/command-center/orchestrator.ts:152`; `freezeModelStatus` in `lib/freeze/engine.ts` (zero callers). Rationale: the other three calls are one-line summary calls that cannot review anything, so consuming them as a "review" would simulate a pass. The model modules themselves stay exported — their existing tests still call them directly and expect `not_configured` when unconfigured. The onboarding wizard call and the real-report extraction call ARE consumed and were left alone.
- `app/api/audit/run/route.ts` now uses `runAuditWithSecondPassReview`; the run summary reports `findingCards` and `secondPassReview`.
- Tests: review validation (keeps real-id issues, drops invented ones, rejects non-JSON), not-configured degradation, a genuine model issue blocking delivery (fake fetch).

### S2-29 — §15 Mode D knowledge ingestion — DONE
- New `lib/knowledge/ingestion.ts` — `ingestReferenceDocuments(documents)`: deterministic text analysis only, no model call, no invented content. 14 heads (`KNOWLEDGE_HEADS`); per-document status (fully processed / partially processed / requires further extraction — unreadable/corrupt/empty text is named and a readable version requested); authorities identified by matching verified library rows whose citations the text names; methodologies retained via keyword patterns (auditing vs. dispute split); conflicts: a source instruction asserting a §2 retired claim is recorded as retired with the reason (via `findRetiredClaims`); missing information and consolidated procedures. Works empty. New route `app/api/knowledge/ingest/route.ts` (POST documents → deliverable; GET inventory/heads).

### S7-i — model: Haiku — DONE (decided by michael 2026-11-18; audit's bucket-(b) framing superseded)
- `lib/integrations/anthropic-client.ts` — `ANTHROPIC_DEFAULT_MODEL` is now `"claude-haiku-5-5"` (was `"claude-sonnet-5-5"`). `ANTHROPIC_MODEL` still overrides as the global fallback.
- Explicit per-call `model: getAnthropicModel()` at every call site: `lib/onboarding/model.ts`, `lib/documents/model.ts`, `lib/freeze/model.ts`, `lib/command-center/model.ts`, `lib/audit/model.ts` (both calls), and `lib/audit/extract-model.ts` (already had it). The session files name no model per call site, so michael's 2026-11-18 decision "Haiku at all call sites" governs; the effective model is Haiku everywhere unless a call site specifies otherwise. `lib/staff/model.ts` makes no real call and was left alone. No live Render env was changed — code only.
- Tests: the default resolves to Haiku and the env override still works; the request body of all four one-line call sites carries `model: "claude-haiku-5-5"` (captured from the fake fetch). The fake-response `model: "claude-sonnet-5-5"` fields in test fixtures were deliberately left unchanged — they simulate what the fake API returns, not the requested model. One existing test asserted the *requested* model was Sonnet (`tests/anthropic-client.test.ts:177`) — fixed to Haiku, since it asserted the old (wrong) behavior.

### Existing tests fixed to assert the specified behavior (not the deviation)
- `tests/anthropic-client.test.ts:177` — requested model Haiku (see S7-i).
- `tests/session5.test.ts` — `itemsExamined` is the extracted-item count (M2/XB issue records excluded).
- `tests/session6.test.ts` — `itemsExamined` 292 → 319 (three new §5 fields, S2-05, one item per account per bureau).
- `tests/session2.test.ts:77` — unchanged in the end: the §6.4 cross-bureau lead's detail now states it is an investigative lead, which the test already required.

### Notes and caveats
- FX-01 still finds exactly 4 findings; the §6.2 past-due correction above is what kept it there.
- The §6.8 comparison findings' `accountPermanentId` is the first bureau's account id by design; deliverables resolve the creditor through the accounts list, not through that id alone.
- `AuditRun.secondPassReview` round-trips through the whole-run snapshot in the store; the shell reconstruction (no snapshot) leaves it undefined, but the review's quality-gate failures persist in the `quality_gate_failures` column.
- The audit page's re-evaluation posts to `/api/audit/reevaluate`; the returned lead is not yet fed back into classification/drafting — that wiring belongs to the §7 confirmation flow (Session 3), not this tier.
- Knowledge ingestion holds no persistent store; ingestion runs per request over the documents supplied. Reference documents themselves come from michael later.

## Tier 3 — documents completeness

Baseline: commit `53fd675` (Tier 2 complete), 613/613 tests passing.
This tier: **656/656 tests passing** (613 pre-existing + 43 new in
`tests/tier3.test.ts`), `npx tsc --noEmit` clean, `npm run build`
clean. Local build only — nothing pushed, deployed, or created in
AWS; no real API call; all verification on synthetic fixtures
(Jordan Lee / 123 Main St / Springfield IL 62701 convention). No
audit-errors recorded: every audit claim checked out against the
code; the failures found during this tier were implementation/test
bugs, not audit errors (see the notes under S3-02/S3-06/S3-13).

### S3-06/S3-07/S3-09/S3-10/S3-15 — unreachable documents — DONE
- **Doc E (S3-06):** `mapAuthorities` (`lib/audit/legal.ts`)
  now assigns `tila-1638` / `tila-1641` on findings about a credit
  account's terms field that are routed to a furnisher leg
  (`CRA+Furnisher` / `Furnisher`) with an original creditor — and
  never on non-account sections 6.1/6.5/6.6 or §6.8 cross-bureau
  leads (a §6.8 mismatch is an investigative lead about the
  bureaus' records, not a creditor disclosure defect; the audit
  gate rejects any `tila-*` authority on a plain-"CRA" finding).
  `lib/audit/classification.ts` passes `accountType` /
  `originalCreditor` into `mapAuthorities`. Verified end to end:
  an over-limit Revolving account with documentary proof and an
  original creditor produces tila-1638/1641, drafts Doc E, and
  passes the quality gate.
- **Doc F / Doc K (S3-07/S3-10):** new
  `lib/documents/escalation.ts:92` `draftComplaintDocuments` —
  `buildCfpbComplaint` (`lib/documents/responses.ts:369`) and the
  new `buildAgComplaint` (`lib/documents/responses.ts:434`),
  reached through `POST /api/documents/escalate`. One complaint
  per company per matter (dedupe via `existingComplaint`);
  "What happened" grouped by the four §12 categories
  (Derogatory Accounts / Public Records / Late Payments /
  Inquiries); tracking-log dates via `priorDisputeDates`;
  generated only from the consumer's explicit per-company
  approval (nothing generated because an internal reminder
  expired). Doc F/K are exempt from the quality gate's
  postal-address check (`lib/documents/quality.ts`) — complaints
  are filed through the regulator's portal, not mailed, and no
  address is invented.
- **Doc J (S3-09):** new `lib/documents/escalation.ts:175`
  `draftVerificationRequest` → `buildVerificationRequest`
  (`lib/documents/responses.ts:300`), wired into the response /
  escalation flow with the response audit's unaddressed issues
  plus new evidence, including the 15-day request language;
  returns null when nothing is unaddressed.
- **Deliverable I (S3-15):** new `lib/documents/escalation.ts:230`
  `buildEscalationStrategy` — consolidated from the escalation
  rows + response audits at draft/escalation time; the draft and
  escalate routes return it alongside the documents.
- Tests: Doc E real-audit firing + gate pass; Doc F category
  grouping + one-per-company + approval gating; Doc J 15-day
  language + null case; Escalation Strategy contents + empty case;
  escalate route returning strategy + complaints.

### S3-01 — retired-claims detector — DONE
- `RETIRED_CLAIMS` (`lib/audit/legal.ts:15-58`) gained patterns
  for the seven missing §2 claims: installment-loan high-balance /
  original-amount prohibition; inquiry unlawful because no account
  was opened; stale "date reported" on a closed account is a
  violation; every direct consumer dispute triggers §1681s-2(b);
  "any access to my file beyond this dispute is an impermissible
  purpose"; bureau must certify the accuracy of the remaining file
  (requirement-form only — `must / is required to / has a duty to
  certify` — so the letters' correct request-form wording, "I
  request written confirmation…", still passes); "per violation"
  multipliers stated as settled law (`$N per violation`).
- Tests: each blocked pattern fires through the quality gate;
  clean controls pass (request-form certify wording, a bare
  "per violation" with no sum, the real §1681n range stated as a
  range, "Metro 2 is NOT federal law").

### S3-02 — confirmation cards (VI.4, test 26) — DONE
- **(a) Goal ordering:** `AuditRun` gained optional
  `goalCategory` (`lib/audit/types.ts`, set in
  `lib/audit/engine.ts`); `prepareConfirmationSet` passes the
  run's stored goal into `buildConfirmationCards`, which sorts by
  `goalImpactScore` (`lib/audit/deliverables.ts:83`) then severity
  then face-of-report.
- **(b) Looks-accurate count:** `looksAccurateCount`
  (`lib/documents/confirmation.ts:373`) counts distinct
  consumer-facing accounts (dedupe by creditor + last four), not
  per-bureau records — FX-01 yields 2 (First Bank Card and Auto
  Finance carry no finding; only Old Store Card does). `reviewSet`
  (`lib/documents/confirmation.ts:396`) returns
  `{ready, held, looksAccurate, progress}`; the confirmations
  routes and the review screen show all three counts.
- **(c) Regeneration on answer change:** `answerConfirmation`
  (`lib/documents/engine.ts:137`) returns
  `{set, regenerated, removed, alreadyMailed}`; it reuses Tier 0's
  S6-13 machinery — `regenerateDocument` (now exported from
  `lib/staff/release.ts`, plus `bumpRegeneratedDocument` /
  `regenerateStoredDocument`) — so a changed answer rebuilds every
  stored document that used it with a real version bump; documents
  that can no longer be regenerated are removed from the store
  (new `removeDocument` in `lib/documents/store.ts`); already-mailed
  documents are left untouched. The answer route accepts
  `questionId` for supplementary §7 answers, and the page's
  confirm stage now asks the supplementary questions (see S3-03).
- Note found while fixing the tests: `answerConfirmation` (engine)
  did not accept `questionId` at all, so a supplementary answer
  could not be given through the API — added and plumbed through
  the route and the page. Also found: a test-built augmented run
  must be persisted (`saveAudit`) before regeneration, because
  `regenerateDocument` re-drafts from the stored run — that is
  test construction, not a code bug.

### S3-03 — §7 confirmation checklist — DONE
- `questionsFor` (`lib/documents/confirmation.ts:132`) builds the
  full per-item set on every account/public-record card: the
  defect-relevant primary question first, then the other seven in
  §7 order ("Is this account yours? Did you open it? Is the
  balance accurate? Were the reported late payments late? Has it
  been paid, settled, or discharged? Previously disputed? Response
  received? Documents available?") — plus the identity-theft
  questions for any "not mine" account, which already existed. A
  balance finding is asked "Is the balance accurate?" as its
  primary question. The wording now matches the spec exactly
  ("Has it been paid, settled, or discharged?" — the code had
  said "Has this been paid…"; `factSentenceForQuestion` in
  `lib/documents/drafting.ts:94` was updated to match).
  `cardIsDisputable` holds on "not sure" on any §7 question; a
  supplementary "not mine" / "did not open it" makes the item
  disputable as not-mine. The page renders the supplementary
  questions after the primary with Yes/No/Not sure each
  (`app/documents/page.tsx`, `answerSupplementary` posting
  `questionId`); a changed answer surfaces regenerated/removed
  counts. The confirmations route now returns `questions` in
  `cardsDetail`.
- Tests: full eight-question set on a balance card, primary "no"
  confirms the defect, supplementary answer recorded without
  changing the primary, route-level `questionId` answer
  regenerating a drafted document.

### S3-05 — §11.2 DATA-ELEMENT REVIEW — DONE
- New `dataElementReview` (`lib/documents/drafting.ts:164`),
  called from `itemBlock` (now exported): status · payment
  rating · responsibility · DOFD · balance · past due · high
  credit · payment amount · date reported · special comment —
  each "consistent" or "inconsistent — [reason]". Only elements
  the report shows are listed (e.g. payment rating only when
  `account.paymentRating` is a string; payment amount only when
  `account.scheduledPayment` is a number; special comment only
  when a comment/remarks is non-empty).
- Tests: FX-01 First Bank Card… (corrected during the tier —
  the DOFD finding is on **Old Store Card**, not First Bank
  Card) — the Old Store Card account lists status /
  responsibility / DOFD / balance / past due / high credit /
  date reported, omits payment rating / payment amount /
  special comment, and reports `DOFD: inconsistent — …` and
  `balance: consistent`; omit-when-no-account control passes.

### S3-04 — §11.1 mail-ready format — DONE except DOCX/PDF (residual)
- **(a) Printable HTML:** new `lib/documents/render-html.ts`
  (`renderLetterHtml`) — 8.5"×11" page, print CSS, professional
  legal-correspondence layout matching the existing text layout,
  served by `GET /api/documents/[id]/html`. **Residual — no
  DOCX/PDF rendering:** no DOCX/PDF library is in the
  dependencies (`package.json` has only
  `@supabase/supabase-js`, `next`, `react`, `react-dom` plus dev
  deps); HTML is the output format the spec explicitly allows
  for image embedding and is the build. Adding DOCX/PDF would
  mean a new dependency, not a small well-tested addition.
- **(b) Identity images:** upload + storage through the existing
  S3 file-store (`lib/integrations/file-store.ts` — new
  `identity/` key prefix, `buildIdentityImageKey`,
  `storeIdentityImageBytes`, `fetchIdentityImageDataUrl`;
  `isValidS3Key` extended), new route
  `POST /api/documents/identity-images` (S3 unconfigured → 503).
  The HTML renderer embeds the consumer's actual uploaded ID
  image (~3.375"×2.125") and proof-of-address image (max 7.5"
  width), each centered in a thin 1px border, legible in print —
  never a placeholder image. Readiness does NOT flip to
  MAIL-READY on attestation alone: the draft route returns 400
  whenever enclosures are claimed without the actual image keys
  (`app/api/documents/draft/route.ts:119-120`); the page's
  checkbox attestation was replaced by a real file-upload flow.
- **(c) Bureau dispute address:** `bureauDisputeAddress` on
  `ReportDocument` / `AuditRun.reports`
  (`lib/audit/types.ts:55,608`), validated and returned by
  `extract-model.ts:452-499`, populated in
  `lib/audit/engine.ts`; `buildCraLetter` uses the address
  printed on that bureau's report when one appears, else the
  hardcoded §11.1 fallbacks.
- Tests: HTML print CSS / 8.5×11 / image embedding at spec
  sizes / no placeholder / missing-image reporting; bureau-address
  override; draft-route 400 without keys; identity-images 503
  when S3 is unconfigured. Twelve existing route tests
  (tier2, furnisher-check, collector-recipient,
  documents-real-path) asserted the old attestation-alone
  behavior — fixed to supply synthetic `identityImageKeys` in
  the POST bodies, since attestation-alone drafting was the
  wrong behavior.

### S3-11/S3-12 — package honesty (§11.4) — DONE
- `mailChecklist` (`lib/documents/mailing.ts:67`) no longer
  hardcodes `done: true`: "Marked report pages for this
  recipient" is honest false until page crops exist (S2-07
  residual — no marked pages are produced); "Supporting evidence
  listed in the letter" is derived from whether the letter body
  actually lists supporting evidence/documentation in its
  enclosures.
- New `mailingInstructions` (`lib/documents/mailing.ts:92`) —
  the §11.4 output: print on white paper; send copies, keep
  originals; keep a complete copy of every package; mail all
  bureau envelopes the same day; reinvestigation period runs
  from the bureau's receipt, record the delivery date; save
  delivery confirmations; keep all communication in writing; if
  no written results within 35 days of confirmed delivery,
  proceed to §12 escalation; if an item is "verified" without
  substance, send Document J. Returned by the draft route and
  shown on the documents page.
- Tests: checklist derivation (marked pages false, evidence
  derived from the body); mailing-instructions wording.

### S3-13/S3-14/S3-16/S3-17/S3-18 — response and ordering — DONE
- **(a) Response steps 5–6 (S3-13):** new `computeResponseDiff`
  (`lib/documents/responses.ts:77`) computes `newlyReported` /
  `remainingInaccuracies` from a response document compared
  against stored findings — DOFD/status movement (a later DOFD
  is flagged as re-aging), remaining inaccuracies — instead of
  copying caller-supplied inputs. `AuditResponseInput`'s
  `newlyReported` / `remainingInaccuracies` / `responseValues`
  are now optional; the respond route passes caller lists only
  when non-empty so the computed diff runs. `recordResponse`
  (`lib/documents/engine.ts:455`) updates **every** covered
  finding's tracking row (was: the first only) and returns the
  escalations raised.
- **(b) Attorney-referral triggers (S3-14):**
  `proposeEscalation` / `auditResponse`
  (`lib/documents/responses.ts:187,258-276`) gained "an
  unblocked identity-theft item after a complete §1681c-2
  submission" (`identityTheftBlockSubmitted` /
  `identityTheftUnblocked`) and "documented re-aging"
  (`reagingDocumented`), computable from stored findings/audits.
- **(c) Tracking log at audit (S3-16):** new
  `openTrackingLogForAudit` (`lib/documents/engine.ts:213`),
  called from the audit route on both paths; every item "Not
  Started"; `draftPackage` reuses the audit-time log instead of
  always opening a new one. (Done in the route to avoid a
  layering inversion of the audit engine importing documents
  code.)
- **(d) Regenerate-by-letter (S3-17):** new `regenerateByLetter`
  (`lib/documents/engine.ts:513`) + route
  `POST /api/documents/regenerate` — rebuilds one named
  document as a new version via the Tier 0 regeneration
  machinery.
- **(e) Repeat-dispute guard (S3-18):** new
  `repeatDisputeBlocked` (`lib/documents/responses.ts:133`) —
  drafting refuses a repeat dispute restating an
  already-investigated allegation without new or relevant
  information (§1681i(a)(3) frivolous risk). Default off (first
  draft, staff re-draft after a correction); active only when a
  tracking log is passed into `draftDocuments`.
- Tests: computed DOFD movement (2017-01-01 → 2021-09-01,
  later — re-aging) + remaining inaccuracies; `recordResponse`
  updating every covered row + one escalation per finding;
  both new attorney triggers incl. negative control; log opens
  at audit + idempotent + drafting reuse; regenerate-by-letter
  version 2; guard blocked without new evidence, allowed with
  it, drafting honors it.

### S3-19 — §3 Mode B targeted letter — DONE
- New `lib/documents/mode-b.ts` — `classifyModeB`
  (keyword-based, deterministic and testable; the model site is
  NOT_CONFIGURED) over the §13 classification set (Status vs.
  History, Balance vs. Past-Due, Closed vs. Updating, Charge-Off
  vs. Current Balance, Remarks vs. Status, Account Type,
  Responsibility/ECOA, High Balance Logic, Payment Amount, Date
  Opened vs. History, Date Closed vs. History, Update Date vs.
  No Changes, DOFD Missing or Changed (Re-Aging),
  Collection/Charge-Off Re-Aging, Cross-Bureau Inconsistency,
  Inquiry / Permissible Purpose, Post-Discharge Reporting, other
  structural, logical, or temporal conflict) — plus
  `generateModeBLetter` / `buildModeBLetter` (exported from
  `lib/documents/drafting.ts`) reusing the existing §11.2
  builders, and route `POST /api/documents/mode-b`. Stateless
  generation (not persisted as a stored DisputeDocument). Rules
  enforced: only supplied facts (no invented accounts, dates, or
  amounts); a missing fact needed for an allegation is drafted
  around as a demand for investigation of the stated
  contradiction; output states the auto-classification first,
  then one mail-ready letter for the named recipient in the §11.2
  structure, quality gate, single-envelope mailing checklist.
  Input contract: CONSUMER INFORMATION / BUREAU / BUREAU ADDRESS
  / ISSUE-CONTRADICTION. Full SSN in the input is a 400.
- Tests: classification of each contradiction class, letter
  structure + no invented facts, route 200 + full-SSN 400.

### S3-20–S3-25 — VI.6 — DONE
- **(a) Draw-a-signature (S3-20):** canvas draw-a-signature on
  the Sign & Send screen (`app/documents/page.tsx`, pointer
  drawing, Clear) with a Draw/Type toggle; `signDocument`
  (`lib/documents/signing.ts`) requires a data:image URL for
  `method: "drawn"` and records `signatureImage` on the event.
- **(b) Saved-signature reuse (S3-21):** new saved-signature
  map in `lib/documents/store.ts`
  (`saveSavedSignature` / `getSavedSignature` /
  `removeSavedSignature`) + route
  `GET/POST /api/documents/saved-signature`; the page's "Use my
  saved signature" button applies it only when the consumer taps
  it for that document — the engine never auto-applies it.
- **(c) Same-day grouping (S3-22):**
  `groupSameDayPackages` (`lib/documents/mailing.ts:140`) +
  same-day batch section on the page offering bureau envelopes
  as one batch.
- **(d) Download control (S3-23):** the documents page exposes
  a Download button on the Sign & Send screen (after signing +
  S3 archiving, per the download route's own rules).
- **(e) Expected delivery window (S3-24):**
  `certifiedMailDeliveryWindow` (`lib/documents/mailing.ts:111`)
  = mail date + 2 to +5 business days, explicitly labelled as an
  estimate from the mail date, no carrier lookup; the
  confirmation shows it plus "We'll tell you the day it's
  delivered. The response clock starts then." Verified:
  mail date 2026-11-10 (Tuesday) → 2026-11-12 to 2026-11-17.
  Returned by `signAndSend` (`lib/documents/engine.ts`) and the
  sign-send route.
- **(f) Notarization (S3-25):** the page now offers the
  notarization choice with the label that it is a consumer step
  outside the platform (the affidavit closes under 28 U.S.C.
  §1746 and needs no notary); the affidavit carries a notary
  block only when `notarizeAffidavit` is passed.
- Tests: drawn signature (error without image, ok with data
  URL); saved signature + delivery window; same-day grouping;
  download control (409 no archive, 403 foreign consumer);
  notarization (§1746 close without a notary block by default,
  "NOTARY / Jurat: [Notary jurat]" with the flag).

### SESSION-3-REPORT.md corrections (item 11) — DONE
- The three overclaims are corrected to match the code as built:
  typed/drawn signature (canvas + `signDocument` data-URL
  requirement), saved-signature reuse (stored only on request,
  applied only on a per-document tap), and "CFPB/AG complaint
  builders" (`draftComplaintDocuments` → `buildCfpbComplaint` /
  `buildAgComplaint` via `POST /api/documents/escalate`,
  approval-gated, one per company per matter; Doc J via
  `draftVerificationRequest`). Adjacent passages corrected at
  the same time: §7 full question set + review summary now
  includes the looks-accurate count; identity-enclosure
  readiness (draft route 400 without image keys); Doc E TILA
  assignment; §11.4 checklist derivation + mailing instructions;
  response steps 5–6 computed, not caller-supplied; new Tier 3
  addendum section (retired claims, HTML rendering, ordering,
  Mode B) and Tier 3 route list. A dated correction note heads
  the report. Every corrected claim was verified against the code
  before editing; no sub-claim was left overclaiming.

### Existing tests fixed to assert the specified behavior (not the deviation)
- `tests/tier2.test.ts`, `tests/furnisher-check.test.ts`,
  `tests/collector-recipient.test.ts`,
  `tests/documents-real-path.test.ts` — draft-route POST bodies
  now supply synthetic `identityImageKeys`
  (`identity/test-consumer/photo-id.jpg`,
  `identity/test-consumer/proof-of-address.jpg`); attestation-alone
  drafting was the old (wrong) behavior.
- `tests/session2.test.ts` test 4 (cross-bureau balance mismatch
  quality gate) regressed once during the tier when the TILA rule
  was first added without the §6.8 exclusion — fixed by
  excluding §6.8 (and non-account sections 6.1/6.5/6.6) from the
  TILA rule; the test itself was not changed.

### Notes and caveats
- FX-01's findings are on **Old Store Card**, not First Bank Card
  (3 obsolete §6.3 findings + 1 personal-info finding); the
  creditor-map lookups in the escalation path and the Tier 3
  tests were corrected to Old Store Card. The §6.8 comparison
  findings' `accountPermanentId` is the first bureau's account id
  by design (Tier 2 note) — the same lookup rule applies here.
- "Marked report pages for this recipient" in `mailChecklist`
  stays honest false (S2-07 residual — no marked pages are
  produced); "Supporting evidence listed in the letter" is derived
  from the letter body.
- The repeat-dispute guard is default-off and active only when a
  tracking log is passed into `draftDocuments` (first drafts and
  staff re-drafts after a correction are unaffected).
- Mode B classification is keyword-based, not model-based — the
  model site is NOT_CONFIGURED; deterministic and testable.
- DOCX/PDF rendering is the one residual (see S3-04a above):
  no library in the dependencies, HTML is the spec-allowed
  image-carrying format.

## Tier 4 — onboarding gaps (Session 1; S1-03–S1-22)

Implemented 2026-11-19/20 (local build only; no push, no deploy, no
real API call, synthetic fixtures only). Baseline: commit `e87b812`
(Tier 3 complete), 656/656 tests. Final: **699/699 tests**
(35 files), `npx tsc --noEmit` clean, `npm run build` green,
secret scan clean (the repo's own session7 secret-scan test passes;
the diff adds no key material). New tests: `tests/tier4.test.ts`
(43 tests). No audit-errors: every audit claim verified against
the code before changing it held.

### S1-04 / S1-05 — sanitization and red flags (DONE)

- `lib/onboarding/sanitize.ts` — bare birthdates are now scrubbed:
  a whole-input bare date (`01/02/1990`), a date in a DOB-shaped
  context ("born on …", "birthday is …", "DOB …" — the cue word is
  kept, only the date is removed), and 6–9-digit runs adjacent to
  an account cue ("account number is 12345678", "account 123456",
  "123456 is my account number"). Deliberate non-scrubs, tested:
  "My closing date is 01/02/1990", "the balance is 500000",
  "I earned 50000 in 1990", "my account balance is 123456"
  (the word "balance" between cue and digits blocks the match).
  `containsSensitiveIdentifier` was extended the same way.
- `lib/onboarding/flags.ts` — the `else if` chain is now
  independent `if`s: lawsuit, identity theft, and bankruptcy each
  set their flag + `needs_human` and each appends its ONE calm
  sentence. `time_sensitive_deadline` now sets `needs_human: true`
  (no sentence — the spec gives that bullet none; plan reordering
  is deliverable F's job). Deadline arithmetic is real: new
  exported `isDeadlineInside30Days(text, now)` picks the date
  expression nearest the deadline cue (numeric, ISO, long-form,
  or relative "in N days/weeks/months" with digit or word
  numbers); inside 30 days (0–30) flags, > 30 days out or past
  does not, and a cue with no date still flags. A narrow
  threatening-language detector was added ("I will sue you",
  "see you in court", "my lawyer/attorney will hear/contact",
  "take legal action against you", "I will kill/hurt/harm/destroy
  you", "you'll hear from my lawyer/attorney", "you'll regret
  this/it") — sets `needs_human` only, no sentence, no lawsuit
  flag. "Guarantee me the deletion or I will leave" still does
  not trigger it (existing FX-16 expectation preserved).
  `tests/tier4.test.ts` covers all of the above; existing
  `tests/session1.test.ts` FX-16 cases still pass.

### S1-10 / S1-09 / S1-08 / S1-12 — First Look (DONE)

- `lib/onboarding/first-look.ts` — `cross_bureau_compared` is no
  longer hardcoded: new `runFirstLookComparison` groups rows by
  creditor+last-four and calls the real Session 2 §6.8
  `compareAcrossBureaus`; true when ≥ 2 bureaus' rows are present
  and the comparison ran. (Circular-import check: `first-look.ts`
  imports `comparison.ts`, which imports `Bureau`/`BUREAUS` from
  `first-look.ts`; both use the imports only inside function
  bodies — `tests/session1.test.ts` passes.) Limitation, recorded
  in the code: First Look rows carry only creditor/last-four/
  account type/status, so the comparison here runs over those
  fields; the full 26-field tables are the audit's deliverable
  and the payload carries only the compared flag.
  `tests/session1.test.ts:473` was fixed to assert the specified
  behavior (true with two reports); the single-report test still
  asserts false.
- Counting fixed: `negative_items_found` counts negative ROWS
  (one row = one item on one bureau), not distinct accounts;
  `items_to_investigate` counts DISTINCT items with ≥ 1 lead-check
  hit (a `Set` of `bureau:accountName:lastFour`); examples stay
  capped at 3 lines and the loop no longer `break`s at 3, so all
  distinct items are counted.
- Report dates: `FirstLookPayload` gained
  `report_dates: Record<string, string>` (`lib/onboarding/model.ts`);
  new `buildReportDates` (extraction date wins, upload record's
  date is the fallback; bureaus with no date are omitted, never
  invented); `scanFirstLook` takes it as a third param; callers
  updated in `lib/onboarding/upload.ts` (`applyExtractionRows`),
  `app/api/onboarding/upload/route.ts` (legacy `finishUpload`),
  `app/api/onboarding/first-look/route.ts`. The card in
  `app/onboarding/page.tsx` now renders "N of 3 uploaded" and,
  for each received bureau with a date, "Experian report dated
  June 1, 2026".
- Instant recognition (VI.2 step 5): new `detectPageCount`
  (`lib/onboarding/upload.ts`) — PDF page count from the file's
  own `/Type /Page` structure (not `/Type /Pages`), images = 1,
  anything else or uncountable = null (unknown, never guessed; a
  structural count, not a reading). New `ReportDetection` and
  `applyDetectionToSlots` (detection wins over consumer-supplied
  upload values; undetected fields keep the upload record's
  value). `lib/audit/extraction-pipeline.ts` applies detection
  per document on success (report date, masked report number,
  page count only for single-bureau uploads — merged files keep
  pageCount unknown until §6.8 segmentation exists) and, on an
  unreadable failed read only, marks pages unreadable via
  `markPagesUnreadable` (all pages 1..pageCount when countable,
  else an empty list with needs_retake status); NOT-configured
  provider and no-bytes cases mark nothing. The extraction GET
  (`app/api/onboarding/extraction/route.ts`) now also returns
  `slots`; the wizard picks them up in `pollExtraction` and on
  resume. The slots list shows detected bureau/date/number/page
  count and, for unreadable pages, a "Retake page N" button per
  page that switches to the separate-file form with that bureau
  pre-selected and explains the re-upload replaces that bureau's
  file (a real re-upload action, not a simulated single-page
  retake). `tests/real-report-extraction.test.ts` was updated for
  the added `slots` key in the GET response.

### S1-16 / S1-17 / S1-18 / S1-19 / S1-20 — wiring (DONE)

- `lib/onboarding/first-look-notify.ts` (pure) +
  `lib/onboarding/first-look-fire.ts` (server-only) — split on
  purpose: the fire module imports the notification engine,
  which pulls in the SMTP client (Node `net`/`tls`); importing it
  from `upload.ts` broke `npm run build` through the game-plan
  page's client import chain. The pure module holds the
  configured interval (`REPORTS_MISSING_REMINDER_INTERVAL_MS` =
  24h), `recordFirstLookTiming` (VI.1 90-second instrumentation:
  first upload → First Look ready, set once, `within90s` =
  readyMs ≤ 90000 — a measurement, not a promise), and
  `isReportsMissingReminderDue` (due when reports are missing,
  the interval has passed since creation, and no reminder was
  sent or a full interval passed since the last). The fire module
  holds `maybeFireFirstLookReady` (idempotent via
  `firstLookNotifiedAt`; channel from the onboarding update
  preference via stored preferences; contact email/phone from the
  session when known) and `fireReportsStillMissing`. Called from
  the upload route (both paths, fire-and-forget) and from
  `runExtractionForSession` after `applyExtractionRows` on
  success. New route `POST /api/onboarding/reports-missing-check`
  iterates `listSessions()` and fires for due sessions, returning
  `{ checked, fired, stillDue }`. **No automatic schedule exists
  in this repo**: the route documents that it must be called on a
  cadence (e.g. every 15 minutes, the notification-flush cadence)
  — the same honest pattern as Tier 0's flush endpoint.
- `lib/onboarding/completion.ts` (new) — `completeOnboarding`
  runs once on the transition to completed: persists the Dispute
  Strategy order and the Supporting Documentation Checklist to
  the session records (`disputeStrategy`,
  `documentationChecklistRecord`), records the notification
  channel via `updatePreferences` (only when it is not
  "unknown"), creates the case-manager task for the completion
  handoff (deduped by reason
  "onboarding-completion-handoff"), writes the II.6 system event
  to the communication history with the final profile (guarded by
  the stored event id — a second call reuses it), writes one
  onboarding activity-log entry per handoff with source/target
  records (I.9), and opens Stage A2. Re-POST of an
  already-completed session reads the stored records back (or
  computes the same pure view for a pre-Tier-4 session) instead
  of re-firing. Wired into `app/api/onboarding/step/route.ts`
  (guarded by `wasCompleted`).
- `lib/onboarding/communication-history.ts` (new) — the
  communication-history concept did not exist before this tier.
  `CommunicationEvent` { id, consumerId, sessionId, kind
  "system", actor "system", summary, profile (final
  CapturedProfile or null), createdAt }; `recordCommunicationEvent`
  (id `comm_<consumerId>_<counter>`), `getCommunicationEvent`,
  `listCommunicationHistory(consumerId)` oldest-first; mirrored
  to `record_snapshots` (aggregate "communication_history"). The
  profile holds only wizard answers (no SSN/DOB/account number).
- `lib/onboarding/activity-log.ts` (new) — hash-chained
  in-process onboarding activity log following the freeze-engine
  pattern (`logOnboardingActivity`, `getOnboardingActivityLog`,
  `verifyOnboardingActivityLog`, test clear/load helpers); mirrored
  via `mirrorActivityLog("onboarding", …)`. `ActivityLogName`
  extended with `"onboarding"` and the onboarding action set
  (`onboarding_completed`, `dispute_strategy_recorded`,
  `documentation_checklist_recorded`,
  `notification_preference_recorded`,
  `case_manager_handoff_recorded`, `communication_event_recorded`,
  `stage_a2_opened`, `identity_intake_completed`,
  `case_team_message_received`) in
  `lib/integrations/activity-log.ts`; wired into Phase D in
  `lib/integrations/hydration.ts` (byLog/loaders/verifiers).
- `lib/onboarding/identity-mode.ts` (new) — test 16 mode half:
  `maybeOpenIdentityProtectionMode` opens Identity Protection
  Mode when `identity_theft` first fires (previous flags lacked
  it, no mode already open), building the `FreezeConsumerProfile`
  from the session contact where known (mailing name/address,
  DOB, email, phone, state; `ftcIdentityTheftReport` /
  `policeReport` false, `selectedAgencyIds` [],
  `pendingApplication` from the goal); all § 1681c-2 elements
  start false, so `blockRequestEligible` is false and no block
  request is drafted. Called from the step route after
  `saveResponse` (previous flags captured before the save);
  the response includes `identityProtectionModeId` when opened.
  The misleading log line in `lib/freeze/engine.ts`
  `openModeForFlag` (which claimed "The §7 identity-theft
  questions were added to the confirmation checklist") now states
  the §7 questions reach the checklist via F-S4-14 (Tier 5) and
  are not on it yet. **Tier 5 dependency: F-S4-14 is NOT built
  here.**
- `lib/foundation/intake-fields.ts` (new) — the shared
  intake-field registry (test 18): `IntakeEngine`
  ("onboarding"|"audit"|"freeze"), `IntakeFieldKey` union (20
  keys), `INTAKE_FIELD_CATALOG` (label, engines, sensitive flag),
  `FREEZE_INTAKE_FIELD_MAP` (Module 3 names → registry keys) and
  `ONBOARDING_FIELD_MAP`, `CollectedField` { field, sourceRecord,
  collectedBy, collectedAt, reusedBy }, `recordCollectedField`
  (idempotent, keeps the FIRST source record), `isFieldCollected`,
  `getCollectedFields`, `requestFieldReuse(consumerId, field,
  requestingEngine, permitted)` — reused only when collected AND
  permitted; without permission it refuses with a reason; never
  collected → not reusable. The registry stores presence + source
  record only, NEVER the value (DOB/SSN-last-4 presence-only by
  design). Recorded from the step route (per-step
  `STEP_PROFILE_KEYS` → `ONBOARDING_FIELD_MAP`, sourceRecord
  `onboarding-session:<id>:<stepId>`, only fields with a real
  value) and the contact route (sourceRecord
  `onboarding-contact:<sessionId>`). **Freeze-side consumption is
  Tier 5 (F-S4-05) — not built here; the API is designed for it.**
- Stage A2 (II.6, S1-20): `openStageA2(session, reason)` in
  `completion.ts` (idempotent; logs `stage_a2_opened`); called on
  skip (step route, `wizard_skipped`) and on completion
  (`wizard_completed`). `updateIdentityIntakeCompletion` completes
  an open intake when the mailing name + address are present AND
  an upload-and-analysis consent is recorded via `listConsents`
  (DOB/SSN-last-4 are NOT A2 requirements — documented
  definition); called from the contact and consent routes after
  saving. The step response carries `stageA2: { status,
  nextAction }`; the session summary
  (`app/api/onboarding/session/route.ts`) carries `identityIntake`
  (and `firstLookTiming`); the page shows the next action in the
  completed block. New session fields in
  `lib/onboarding/store.ts`: `disputeStrategy`,
  `documentationChecklistRecord`, `communicationEventId`,
  `identityIntake` (+ `emptyIdentityIntake()`), `firstLookTiming`,
  `firstLookNotifiedAt`, `reportsMissingReminderSentAt` — all with
  defaults in `shellSession`, `createSession`, and snapshot
  hydration.

### S1-21 / S1-03 / S1-22 — small (DONE)

- (a) `app/api/onboarding/step/route.ts` now passes
  `session.contact.mailingFirstName` as `clientName` in BOTH
  `renderStep` call sites (render-only and POST);
  `buildRuntimePrompt` already maps a missing name / an email to
  "None". Tested with the fake-fetch Anthropic setup (as in
  `tests/tier1.test.ts`): the captured system prompt contains
  `<client_name>Jordan</client_name>` with a name on file and
  `<client_name>None</client_name>` without one.
- (b) `lib/onboarding/profile.ts:137` — deterministic goal
  summary now truncates to 12 words
  (`split(/\s+/).filter(Boolean).slice(0, 12).join(" ")`), like
  the model path (`model.ts:536`); the old 80-character slice
  could exceed 12 words.
- (c) `lib/onboarding/model.ts` — the spec is followed VERBATIM:
  `validateStepOutput` now caps at 150 words always (the
  `flagSentencePresent` parameter is kept for call-site
  compatibility and ignored for the cap; the 180-word allowance
  is gone). New exported `fitMessageWithFlagSentence(message,
  flagSentence, maxWords = 150)`: budget = 150 − flag words,
  step message truncated at sentence boundaries within budget
  (word-boundary fallback to exactly the budget if sentence
  truncation would drop below the 90-word floor), flag sentence
  appended as its own paragraph. Used in `renderStep`'s
  static-fallback path (which previously concatenated and could
  reach 153 words — timeline 123 + lawsuit 30). The model path
  already validates via `validateStepOutput`, so a model message
  with a flag sentence must fit 150 total. (All static step
  messages are 2 paragraphs, 105–132 words, so the appended flag
  sentence stays within the 3-paragraph limit.)

### S1-06 / S1-07 / S1-13 / S1-14 — experience (DONE)

- (a) Talking avatar: `app/onboarding/page.tsx` gained a
  tap-to-listen control ("Listen to this step" / "Stop
  listening") using the Web Speech API, reading
  `rendered.avatar_script` ONLY
  (`new SpeechSynthesisUtterance(rendered.avatar_script)` — the
  single such call in the page, asserted by test). Silent failure
  (feature check + try/catch, no error UI); in-progress speech
  is cancelled on step change/unmount. Never auto-plays (browsers
  block it; the spec calls the avatar "optional"). `avatar_script`
  added to the page's `StepRender` interface.
- (b) Reduced motion: `@media (prefers-reduced-motion: reduce)`
  rule in `app/globals.css` disabling animations/transitions,
  plus `motion-reduce:animate-none` on the skeleton loader and
  `motion-reduce:transition-none` on the progress dots
  (Tailwind v3 supports the variant by default).
- (c) Walkthrough: `lib/onboarding/walkthrough.ts` — six steps,
  one short screen per step, grounded ONLY in wording verified
  against the live site on 2026-11-19: the homepage
  (https://www.annualcreditreport.com/) and the official FAQ
  (https://qa.annualcreditreport.com/generalQuestions.action).
  Every step is `verified: true` with its source and the
  verification date `2026-11-19`; no button name, screen label,
  or step was invented (the in-flow screens are a JS app the
  fetch could not read, so the steps are written at the FAQ's own
  level of wording). `WALKTHROUGH_REVERIFY_INTERVAL_DAYS = 90`;
  `walkthroughStatus(now)` / `isWalkthroughStale(now)` (stale
  when the last verification is older than the interval — the
  screen says so and still links to the official site).
  `WALKTHROUGH_OFFICIAL_URL` is the official site. The module
  header documents Administrator maintenance + re-verification.
  UI: a stepper inside the documents upload panel ("How to get
  your reports") with the verification line/date stamp, stale
  warning, and official-site link; the current step persists in
  localStorage keyed by session id
  (`ce-walkthrough-step:<sessionId>`), restored on resume.
- (d) Stuck state: "I'm stuck getting my reports" button in the
  documents panel (and a link from the extraction-failed box)
  opens a panel with the official alternatives from the verified
  FAQ — phone 1-877-322-8228 (verification on the phone, mailed
  within 15 days), mail (download the Annual Credit Report
  Request Form, print/complete, send to Annual Credit Report
  Request Service, P.O. Box 105281, Atlanta, GA 30348-5281,
  mailed within 15 days), Braille/large-print/audio via the same
  number — plus a "Message the case team" form. New route `POST
  /api/onboarding/case-message`: sanitizes, requires non-empty
  text, creates a case-manager task with reason "consumer message
  to the case team" and sets `needs_human`, returns the taskId;
  confirms only after the task is created. The failure is
  reported honestly; success is never simulated.

### Existing tests fixed to assert the specified behavior

- `tests/session1.test.ts:473` — cross-bureau comparison "stays
  off in Session 1, even with two reports" encoded the gap; now
  asserts `cross_bureau_compared` is true with two reports.
- `tests/real-report-extraction.test.ts` — the extraction GET
  "idle" expectation now includes the added `slots` key (the
  wizard refreshes detection results from this poll).

### Notes and caveats

- The `first_look_ready` notification fires through the existing
  notification store; when the consumer has chosen no channel the
  deliveries record `blocked_channel_not_chosen` and the record is
  still saved — the fire returns ok, so `firstLookNotifiedAt` is
  set. That is the store's existing honest behavior, not a Tier 4
  invention.
- The walkthrough's final step ("Save each report as a PDF")
  advises using the download option or printing and choosing PDF
  as the destination; the download/print availability is the
  FAQ-verified part, print-to-PDF is standard browser behavior —
  no ACR screen or button is named.
- The per-page retake re-uploads that bureau's file; multi-page
  camera capture as a single-page replacement is not built, and
  the UI says so.
- `firstLookTiming` is recorded only when the scan becomes ready
  through `applyExtractionRows` or the upload route's legacy path
  (both covered); a scan that becomes ready through the First
  Look route alone (no extraction rows) has no timing — the route
  only reads stored rows.
- Paid enrollment stays OFF (CR-01); nothing in this tier touches
  billing, Stripe, or checkout.

## Tier 5 — freeze gaps (Session 4; GAP-AUDIT-REPORT.md Tier 5)

Date: 2026-11-19. Baseline: commit `9dc2972` (Tier 4 complete), 699/699 tests. Result: **773/773 tests passing** (699 existing + 74 new in `tests/tier5.test.ts`), `npx tsc --noEmit` clean, `npm run build` clean. Local build only: nothing pushed, deployed, or connected; no real API calls; synthetic fixtures only. One new dependency: `pdf-lib@1.17.1` (real PDF rendering for F-S4-22; `package.json`, `package-lock.json`).

No audit-errors: every audit claim verified true against the code before changing it. Two implementation defects found by the new tests and fixed in this tier (not audit errors): the §7 identity-theft append deduplicated per mode id only, so opening the mode twice duplicated the cards (now idempotent per question, `lib/freeze/identity-questions.ts`); and the Track B offer never fired in practice because no fixture yields a primary "Is this account yours?" question — the offer now also fires on the supplementary §7 answer (`lib/documents/engine.ts` `answerConfirmation`).

### F-S4-19 — agency count is 14 (Module 13, reconciliation #14) — DONE

- `lib/freeze/dashboard.ts`: `FreezeDashboardCounts` gains `specialtyAgencies` (14) and `bureauAgencies` (3) beside `totalAgencies` (17, the directory) and `initialSupportedSet` (14). `AgencyDashboardRow` gains optional `disclosureStatus`.
- `lib/command-center/types.ts` + `lib/command-center/orchestrator.ts`: `ProtectionSummary` carries the split; `app/command-center/page.tsx:240` displays "Total agencies: 14 (directory: 17 — 14 specialty agencies + 3 bureaus)". The old "Total agencies: 17" display is gone.
- `app/freeze/page.tsx`: counts header shows the same split once the dashboard loads.
- Tests: `tests/tier5.test.ts` F-S4-19 (3 tests).

### F-S4-04 — Module 3 intake: last four, authorizations, profile route — DONE

- `lib/freeze/profile.ts` (new): `validateSsnLastFour` (exactly 4 digits; a full SSN is refused, never truncated), `emptyFreezeProfile`, `mergeFreezeProfile`, `recordProfileAuthorizations` (prepare → `security_freeze_correspondence`, submit → `external_submission` via the Tier 1 consent ledger; idempotent).
- `lib/freeze/types.ts`: `FreezeConsumerProfile` gains `ssnLastFour`, `prepareAuthorized`, `submitAuthorized`, `prepareAuthorizationId`, `submitAuthorizationId`.
- `lib/freeze/requests.ts`: `buildFreezeLetter` prints the consumer's actual last four once the profile carries it; the bracketed placeholder remains only while none is on file.
- `lib/freeze/engine.ts`: `saveProfile` throws on a non-4-digit last four (second layer under merge validation) and generates the Module 6 identity checklist on save (F-S4-24).
- `app/api/freeze/profile/route.ts` (new): GET returns the stored profile; POST merges intake over the stored profile, applies permissioned reuse (F-S4-05), records authorizations, saves. `app/api/freeze/submit/route.ts` loads the stored profile and passes it to `approveAndSubmitRequest` (postal path).
- Judgment call (flagged, not settled): the last four is stored as 4 digits on the profile, exactly as onboarding stores it on `SessionContact.ssnLastFour`. The vault's `"ssn"` kind is reserved for a full SSN, which Module 3 never collects, so no vault write occurs for a last four; a full SSN presented at intake is refused before storage. Pinned by a test asserting the intake path makes no vault call.
- Tests: F-S4-04 (10 tests, incl. route-level POST/GET).

### F-S4-12 — submission stores the authorization row id — DONE

- `lib/foundation/consent.ts`: new `findTransmissionAuthorization(...)` returning the matching `ConsentRecord | null`; `hasTransmissionAuthorization` delegates to it (same match rule).
- `lib/freeze/submission.ts`: stores `authorizationId: authorized.id` (was the literal scope string `"external_submission"`).
- Tests: F-S4-12 (1 test: the stored submission carries the real consent row id).

### F-S4-14 — §7 identity-theft questions on the real confirmation checklist — DONE

- `lib/freeze/identity-questions.ts` (new): `appendIdentityTheftQuestionsToChecklist` appends the six `IDENTITY_THEFT_QUESTIONS` as cards to the consumer's latest open confirmation set, or creates one (`confirm-identity-theft-<modeId>`). Cards are kind `"identity_theft"`, `bureau: null` (not bureau-reported), `findingId: identity-theft:<modeId>:<i>`. Idempotent per question (fixed during this tier — see head note).
- `lib/documents/types.ts`: `ConfirmationCardKind` += `"identity_theft"`; `ConfirmationCard.bureau: Bureau | null`. `lib/documents/confirmation.ts`: `cardIsDisputable` returns false for `identity_theft` (answers recorded, never a dispute driver). `app/documents/page.tsx`: null-bureau render fixed.
- `lib/freeze/engine.ts` `openModeForFlag`: calls the append function; the log line states the true fact (cards added, set id). Covers onboarding auto-open, the mode route, and Tier 4's path.
- Tests: F-S4-14 (3 tests).

### F-S4-09 — disclosure leads reach the Engine 2 discrepancy register — DONE

- `lib/freeze/disclosure-leads.ts` (new): `writeDisclosureLeadsToRegister` finds the consumer's latest audit run and appends one `DiscrepancyRow` per lead (bureau null, creditor = agency legal name, `accountLastFour: "••••"`, tag `DISCLOSURE-LEAD`, `sourceAgencyId` set) with the §6.9 outcome "Potential inaccuracy requiring verification" / Moderate / Low / "Investigate/verify", and stores the leads on `run.disclosureLeads` (`needsClassification: true`, UNCONFIRMED). Idempotent per lead id. Returns `{ok:false}` when there is no audit run yet (never invents one) or no leads.
- `lib/audit/types.ts`: `DiscrepancyRow.bureau: Bureau | null` + optional `sourceAgencyId`; `FindingTag` += `"DISCLOSURE-LEAD"`; `AuditRun` += optional `disclosureLeads`. `lib/audit/model.ts`: null bureau renders as "Specialty agency".
- §7 half (completed in this tier beyond the writer): `lib/documents/types.ts` `ConfirmationCardKind` += `"disclosure_lead"`; `lib/documents/confirmation.ts` `buildConfirmationCards` appends one card per stored lead (question by lead kind, bureau null); `lib/documents/engine.ts` `answerConfirmation` records the lead's §7 state on the run (disputesIf answer → CONFIRMED, opposite → CONTRADICTED, "not sure" stays UNCONFIRMED). `app/api/freeze/disclosures/route.ts` analyze action persists the receipt and calls the register writer; response includes `disclosure` and `registerWrite`.
- Tests: F-S4-09 (7 tests, incl. §7 card + state transitions).

### F-S4-08 — "freeze still necessary" recorded; `noFileExists` honoured — DONE

- `lib/freeze/types.ts`: `DisclosureRequest` gains `freezeStillNecessary: boolean | null`, `freezeStillNecessaryReason: string | null`.
- `lib/freeze/disclosure.ts`: `requestDisclosure` initializes both null; new `determineFreezeStillNecessary` (noFileExists → `false` with reason "no file exists, so no freeze is necessary for that agency's file right now"; explicit consumer determination recorded as given; otherwise null, never guessed) and `recordDisclosureReceipt` (status "received", receivedAt, `fileExists: false` when no file).
- Tests: F-S4-08 (4 tests).

### F-S4-11 — postal package assembled — DONE

- `lib/freeze/postal-package.ts` (new): `buildPostalPackage` (from stored request + profile; refuses with reason when no profile), `buildCoverSheet`, `buildMailingInstructions`, `CERTIFIED_MAIL_INSTRUCTIONS` (USPS Certified Mail + Return Receipt Requested), `identityDocumentsForProfile`, `supportingDocumentationForProfile`.
- `lib/freeze/types.ts`: `FreezeSubmission` gains optional `postalPackage?: PostalPackage | null`; new `PostalPackage` interface.
- `lib/freeze/submission.ts`: postal channel assembles the package before recording and refuses without a stored profile; `SubmitFreezeInput` gains optional `profile?`. `lib/freeze/engine.ts` `approveAndSubmitRequest` passes it through.
- Tests: F-S4-11 (4 tests).

### F-S4-15 — complaint carries the consumer's details — DONE

- `lib/freeze/escalation.ts`: `DraftComplaintInput` gains optional `profile?`; draft renders name/address/email/phone in first person from the profile; without a profile falls back to the bare consumer id and says so. `app/api/freeze/complaints/route.ts`: passes caller-supplied profile or the stored profile.
- Tests: F-S4-15 (2 tests).

### F-S4-17 — management-center UI — DONE

- `app/freeze/page.tsx` (rewritten, ~1100 lines): lift/removal form (POST `/api/freeze/lifts`, incl. confirm-with-evidence; a lift stays "requested" without agency confirmation evidence per the Tier 0 rule), confirmation-letter download (GET `/api/freeze/requests/[id]/html`, printable HTML), agency contact display as UNVERIFIED (from the agencies API; website/portal links withheld while UNVERIFIED), submission history (GET `/api/freeze/submissions`), contact-info update (the intake form → profile route), correspondence upload (POST `/api/freeze/correspondence`), denied-freeze assistance (template F draft + escalation via complaints).
- New routes: `app/api/freeze/submissions/route.ts`, `app/api/freeze/correspondence/route.ts` (metadata record + file bytes via the file-store pattern; `s3Key` null when S3 unconfigured), `app/api/freeze/requests/[id]/html/route.ts` (Tier 3 printable-HTML pattern, `lib/freeze/render-html.ts` new).
- `lib/integrations/file-store.ts`: `S3_CORRESPONDENCE_PREFIX`, `buildCorrespondenceKey`, `storeCorrespondenceBytes` (same "s3 only on a 200" contract); `isValidS3Key` allows the new prefix.
- `app/api/freeze/agencies/route.ts`: now exposes the stored contact fields (`officialWebsite`, `consumerWebsite`, `disclosurePortal`, `freezePortal`, `freezeMailingAddress`, `verifiedEmail`, `verifiedFax`, `verifiedTelephone`) as `VerifiedField` values, which read UNVERIFIED until officially verified.
- No agency logo exists on file — no logo is rendered anywhere; recorded here so the Module 13 card field is not silently dropped.
- Tests: F-S4-17 (5 tests, incl. page-source assertions for each management surface).

### F-S4-18 / F-S4-20 / F-S4-21 / F-S4-22 — Module 13 display — DONE

- `app/api/freeze/dashboard/route.ts` (new): GET `?consumerId=` → `{counts, rows, relationships}` from `buildFreezeRows` + `computeFreezeDashboard` + `relationshipMapSummary`.
- `lib/command-center/assemble.ts`: `buildFreezeRows` now computes `disclosureStatus` per agency from `listDisclosureRequests` (latest: received/requested/declined, else "not-requested").
- `app/freeze/page.tsx`: counts header (14 agencies, bureaus separate), agency cards from dashboard rows (disclosure status, submittedAt, confirmedAt, confirmationNumber, nextAction; website/portal links withheld while UNVERIFIED), all seven filters via the `filterAgencyRows` predicates (the old bug — "manual" and "no-procedure" sharing one predicate — is gone; the page had only 3 filters), deliverables section, intake form, PDF download link.
- Completion report: `app/api/freeze/report/route.ts` rewritten to use `buildFreezeRows` (the old manual rows were wrong: `submittedAt: req.createdAt`, `confirmedAt: null`) and to persist via `saveFreezeCompletionReport`.
- PDF: `pdf-lib@1.17.1` installed; `lib/freeze/report-pdf.ts` renders a real PDF from the completion report (title, counts, confirmed-vs-unresolved separation, per-agency lines; Latin-1 sanitisation for the standard fonts); `app/api/freeze/report/pdf/route.ts` (new) returns `application/pdf` with `Content-Disposition: attachment`. Validated in tests by loading back with `PDFDocument.load` and by inflating the Flate streams and decoding the hex strings to find the agency names.
- Tests: F-S4-18/20/21/22 (8 tests, incl. route-level dashboard/report/PDF).

### F-S4-23 — Module 14 tables written — DONE

- `lib/freeze/store.ts`: all three tables now written — `mirrorFreezeActivityLog(entry)` (agency parsed from `agency:<slug>` source/target, else null) into `freeze_activity_logs`; `saveFreezeCompletionReport` does typed `mirrorUpsert` to `freeze_completion_reports` + snapshot; vault half verified already done in Tier 1 (`lib/foundation/vault.ts:158` mirrors each stored credential's opaque reference to `freeze_credentials_vault`; `registerAgencyCredential` in `lib/freeze/management.ts`; PIN values are never stored, only PIN-procedure use). New store getters: `getDisclosureRequest`, `getFreezeFollowup`, `getLatestFreezeCompletionReport`. `lib/freeze/engine.ts` `log()` also calls `mirrorFreezeActivityLog`. `lib/integrations/hydration.ts`: `loadTable` for `freeze_completion_reports`.
- Tests: F-S4-23 (4 tests, FakeAdapter + `flushPendingMirrors`: vault mirror holds only the opaque ref, credential registration stores no PIN value, activity-log mirror, completion-report mirror).

### F-S4-24 — the three missing Module 16 deliverables stored — DONE

- `lib/freeze/deliverables.ts` (new): `buildRelationshipCoverageReport` (deterministic id `frel-<consumerId>`; all 17 databases with own coverage status + the 3 relationships), `buildIdentityDocumentChecklist` (deterministic id `fcheck-<consumerId>`; `documents_ready` prefill via `photo_id` → photo ID, `proof_of_address` → proof of address; per-selected-agency supporting docs from Module 1 records — the seed lists none, so none are added and none are invented), `correspondenceTemplateForFollowup` (Day 15 + no-response → E; Day 5 + no acknowledgment → D; Day 10 + additional-documentation-required → C; Day 30 → none, escalates for review; Day 0/1 → none), `generateFollowupCorrespondence` (generates via `generateFreezeRequest`, saves request + `FollowupCorrespondence` with id `fcorr-<followupId>`).
- Wiring: `engine.saveProfile` generates the checklist on save; `app/api/freeze/followups/route.ts` POST "complete" marks the follow-up done (with the agency's actual response state, defaulting to "no-response") and calls `generateFollowupCorrespondence` when the state calls for a letter; `app/api/freeze/deliverables/route.ts` (new) GET builds/stores the relationship report on first GET and lists checklist + follow-up correspondence + completion reports. The profile route rebuilds the checklist with the `documents_ready` handoff when a session is supplied.
- Tests: F-S4-24 (7 tests).

### F-S4-25 — Track B / disclosure offer — DONE

- `lib/freeze/trackb-offer.ts` (new): `trackBTriggerFor` (card question "Is this account yours?" or "Did you open it?" answered "no" → not-mine-account; "Did you apply with this company?" answered "no" → unrecognized-inquiry; §6.1 mixed-file finding confirmed → mixed-file-indicator), `maybeOfferTrackB` (one offer per card, never a duplicate), `recordTrackBChoice` (accepted/declined; accepted does NOT auto-request a disclosure — Module 5 retrieval is a separate authorized step).
- `lib/documents/engine.ts` `answerConfirmation`: after answering, evaluates the offer and includes it in `AnswerConfirmationResult.trackBOffer`; logs `track_b_offered` (added to `ACTIVITY_LOG_ACTIONS` in `lib/integrations/activity-log.ts`). A "not mine" answer can come from the primary question or from a supplementary §7 question — on a face-of-report card the primary question needs no answer, so the supplementary answer is the consumer's "not mine"; without this the offer would almost never fire (no fixture yields a primary not-mine question). `app/api/documents/confirmations/answer/route.ts` returns `trackBOffer`.
- `app/api/freeze/track-b-offer/route.ts` (new): POST choice, GET list by consumerId.
- Tests: F-S4-25 (9 tests).

### F-S4-03 — relationship map is visual — DONE

- `app/freeze/page.tsx`: SVG relationship graph from the dashboard route's `relationships` payload — nodes are the agencies in the three `AGENCY_RELATIONSHIPS` records (sagestream, id-analytics-lexisnexis, rentbureau, experian), edges are the three relationships labelled with their type + "combined process NOT verified", plus each database's own coverage status list below the map.
- Tests: F-S4-03 (2 tests).

### F-S4-05 — smart intake reuse — DONE

- `lib/freeze/prefill.ts` (new): `buildPrefillPlan(consumerId, session)` maps `FREEZE_INTAKE_FIELD_MAP` to the onboarding session contact (first/last name, email, phone, mailing address composed from street/city/state/zip, dateOfBirth, ssnLastFour masked preview `•••-••-1234`, stateOfResidence) and lists never-collected fields (previous names/addresses, identity-theft flags, selected agencies) as not collected; `applyPrefillToProfile` copies only permitted fields and calls `requestFieldReuse(consumerId, key, "freeze", true)`.
- `lib/foundation/intake-fields.ts`: `FREEZE_INTAKE_FIELD_MAP` gains `ssnLastFour: "ssn_last_four"` (Tier 4's map omitted it; the contact route already records it).
- `app/api/freeze/profile/prefill/route.ts` (new): GET `?consumerId&sessionId=` returns the plan. Profile POST accepts `reuse: {sessionId, permissions}`; the Freeze Center intake form has a "Use my onboarding answers" prefill step with per-field permission checkboxes, recording permission in `profile.reusedFields`.
- Tests: F-S4-05 (5 tests, incl. route-level prefill + POST with reuse).

### SESSION-4-REPORT.md corrections (item 16) — DONE

- `SESSION-4-REPORT.md` test-16 lines corrected: the §7 identity-theft questions are now described as appended to the confirmation checklist via `appendIdentityTheftQuestionsToChecklist` from `openModeForFlag` (idempotent per question, bureau null), with a note that Session 4 stored them on the mode object only and Tier 5 completed the second half. The test-16 evidence line is corrected the same way, citing `tests/tier5.test.ts` F-S4-14. No sub-claim was left overclaimed.

### Test updates to existing suites (old behavior asserted)

- `lib/command-center/fixtures.ts` `FREEZE_PROFILE`, `tests/session5.test.ts` `freezeProfile()`, `tests/supabase-data-layer.test.ts` profile literal: added the five new `FreezeConsumerProfile` fields (`ssnLastFour: "1234"`, `prepareAuthorized`/`submitAuthorized: true`, ids null). No existing test asserted the old (wrong) behavior for authorization ids or the disclosures analyze shape — all 699 passed unchanged.

### Residuals and notes

- A confirmed disclosure lead is recorded (CONFIRMED/CONTRADICTED) and its register row carries the §6.9 class, but it does not itself draft a dispute document: drafting works from findings only (`lib/documents/drafting.ts` iterates `run.findings`). A confirmed lead's next step is a future audit pass / finding, not a letter from the lead alone.
- ChexSystems' eligibility outcome in the seed is `NO VERIFIED FREEZE PROCEDURE`, not statutory — so with one confirmed bureau + one submitted specialty agency, `eligibleAgencies` is 1 and the completion rate is 1, not 2 / 0.5. The dashboard test asserts the seed's real numbers.
- The Freeze Center's synthetic profile uses the Alex Morgan fixture (`FX_FREEZE_PROFILE` + `timingNoticeAcknowledged: true` in the test helper); the page's `SYNTHETIC_PROFILE` is unchanged. No real consumer data anywhere in this tier.
- `lib/freeze/postal-package.ts:47` and `lib/freeze/store.ts:347` had pre-existing type errors (bare `profile` reference; nullable regex input) that `tsc` surfaced while this tier was being verified; both fixed here.
- Paid enrollment stays OFF (CR-01); nothing in this tier touches billing, Stripe, or checkout.

---

## Tier 6 — command center gaps (Session 5; GAP-AUDIT-REPORT.md Session 5)

Date: 2026-11-19. Baseline: commit `9bb9019` (Tier 5 complete), 773/773 tests. Result: **821/821 tests passing** (773 existing + 48 new in `tests/tier6.test.ts`), `npx tsc --noEmit` clean, `npm run build` green. Local build only: nothing pushed, deployed, or connected; no real API calls; synthetic fixtures only (Jordan Lee / 123 Main St / Springfield IL 62701 convention — the one 9-digit string in the diff is a negative-control fixture asserting the validator rejects it, matching prior tiers' pattern). Secret scan of the diff clean (no full SSN, no API key, no real email or address; the only key-shaped strings are labelled test-only values in `tests/tier6.test.ts`).

**Audit-errors: none.** Every audit claim was verified true against the code before changing it. Two audit phrasings needed a recorded qualification in the implementation (not audit-errors — the underlying gaps were real): a "lift/removal awaiting approval" and a "disclosure retrieval awaiting the consumer's choice" have no such stored record (see F-S5-12 notes below).

### F-S5-10 — VI.5 state 5/8 split, spec verbatim — DONE

Audit claim verified true before fixing: `selectNextAction` treated a freeze approval (`AWAITING_CONSUMER_APPROVAL` or `REQUEST_DRAFTED`) as state 8, and state 5 covered only `MANUAL_ACTION_REQUIRED` + due follow-ups. michael has now decided: implement VI.5 exactly as written.

- `lib/command-center/orchestrator.ts` — state 5 now fires on freeze approvals as well as manual-action requests and due follow-ups (the "an approval" half of VI.5 state 5: "identity verification, a portal step, an approval"). An approval surfaces with its own copy ("A freeze approval is waiting for your decision", 1 minute, "Nothing is submitted without your recorded approval"); a manual step keeps the existing copy. State 8 is the non-freeze consents bucket (see F-S5-12). The "portal step" half still cannot occur — no verified portals exist (F-S5-11, bucket (b), untouched).
- `SESSION-5-REPORT.md` — the design-decision lines recording the old split are corrected to match the code as built (state 5 = manual action / follow-up due / freeze approval; state 8 = non-freeze consents), noting the earlier split was recorded without michael's approval and the spec now governs.
- `tests/session5.test.ts` — the one existing test asserting the old behavior ("state 8: a freeze request awaiting the consumer's approval") now asserts state 5 per VI.5.

Tests: F-S5-10 (3 tests in `tests/tier6.test.ts`) — generated request awaiting approval is state 5; a manual-action step is still state 5 and beats an approval; state 8 never fires for a freeze approval alone.

### F-S5-05 — VI.7 inbound STOP webhook — DONE (code; live receipt is an external ops step)

Audit claim verified true before fixing: `handleStopReply` revoked immediately, but the only trigger was a manual `POST /api/command-center/preferences { action: "stop" }`; no inbound webhook route existed.

- `lib/integrations/twilio-client.ts:102` — `verifyTwilioSignature({ url, params, signature })`: HMAC-SHA1 of the full request URL + sorted POST params (key + value), keyed by `TWILIO_AUTH_TOKEN`, base64, compared with `timingSafeEqual` against `X-Twilio-Signature`. No SDK — `crypto` only, the same precedent as the plain-fetch client. Returns `{ ok: false }` (never the token) when the token is not configured, the header is absent, or the signature mismatches.
- `lib/command-center/sms-inbound.ts` (new) — `classifyInboundSms` (STOP/STOPALL/UNSUBSCRIBE/END/CANCEL/QUIT → stop; HELP/INFO → help; START/UNSTOP → start; else ignored), `findConsumerByPhone` (matches the sender against the phone on the consumer's onboarding session contact, last-10-digits, so `+1 (555) 010-1234` and `5550101234` resolve to the same consumer), `handleInboundSms` (STOP → `handleStopReply` for the matched consumer; HELP → TwiML reply with how to stop; START → NO re-subscribe — a keyword alone is not recorded express consent, so the reply tells the consumer to re-enable texts in Consents & Settings where the consent is recorded with its source; unknown number or message → no action), `twimlResponse`.
- `app/api/command-center/sms-inbound/route.ts` (new) — `POST /api/command-center/sms-inbound` parses Twilio's form POST, validates the signature when the token is configured (mismatch → 403), accepts unsigned requests when the token is not configured (dev/test only, flagged by the `x-sms-signature: not-validated-no-auth-token` response header), and always answers 200 to Twilio otherwise (an unknown number is not an error; Twilio retries non-2xx).

Live receipt is NOT claimed: the webhook URL must still be configured as the messaging webhook in the Twilio console for the sending number — an external ops step documented in the route header and in `sms-inbound.ts`. Until it is configured, a real STOP text never reaches this route and the manual preferences action remains the fallback.

Tests: F-S5-05 (9 tests) — keyword classification; phone lookup across formats; STOP revokes immediately; STOP from an unknown number revokes nothing; START does not re-subscribe; HELP replies and changes no consent; signature accept/reject/no-token cases; route-level signed STOP revokes + bad signature 403s; unsigned STOP accepted without a token.

### F-S5-04 — VI.7 notification validator gaps — DONE

Audit claim verified true before fixing: `validateNotificationContent` checked a dashed/spaced SSN pattern and caller-supplied `forbiddenValues`, with no DOB-pattern check, no bare-SSN check, and `fireEventNotification` never passing `forbiddenValues`.

- `lib/command-center/notifications.ts:125,133` — `BARE_SSN_PATTERN` (`\b\d{9}\b`; a 9-digit run inside a longer digit run does not match, so a 20-digit tracking number never trips it) and `DOB_PATTERN` (MM/DD/YYYY, MM-DD-YYYY, long form "January 2, 1990"). ISO dates (YYYY-MM-DD) are deliberately NOT matched: deadline and receipt dates in notifications are ISO, and flagging them would block every deadline reminder. The header comment's DOB-protection claim is now true.
- `lib/command-center/notifications.ts` — `forbiddenIdentifierValues(consumerId)` gathers the consumer's known identifiers: DOB from the onboarding session contact and the freeze profile (stored ISO form plus the MM/DD/YYYY and long-form variants a message could print it in), SSN last four only (never a full SSN), and account last-fours from the latest audit run's accounts. `fireEventNotification` supplies these as `forbiddenValues` on every event — the identifier check is no longer dead code on the real event path.

Tests: F-S5-04 (6 tests) — bare 9-digit SSN fails; a 20-digit tracking number passes; DOB in MM/DD/YYYY and long form fails; an ISO deadline date passes; `forbiddenIdentifierValues` returns the DOB variants and last-fours and no full SSN; the event path refuses stored free text (a case-team message) carrying the consumer's DOB.

### F-S5-06 — VI.7 email unsubscribe — DONE

Audit claim verified true before fixing: `unsubscribeEmail` existed and later emails were `blocked_unsubscribed_email`, but the sent body had no unsubscribe link or instruction, and unsubscribing blocked ALL email, including deadline reminders.

- `lib/command-center/notifications.ts:140` — `ESSENTIAL_NOTIFICATION_EVENTS` (`mailed`, `delivered`, `response_window_closing`, `response_window_passed`) and `isEssentialEvent`. The classification is recorded in code: deadline/response-window reminders and the mailing/delivery notices that start the response clock stay essential and are never blocked by an unsubscribe; everything else is non-essential.
- `lib/command-center/notifications.ts:167` — `unsubscribeLine(consumerId)` points at Consents & Settings (`/consents-settings?consumerId=…`), where the existing preferences action (`POST /api/command-center/preferences { action: "unsubscribe_email" }`) runs. Non-essential emails carry the line in both text and HTML bodies (appended after validation — it names no identifier and adds no sentence to the three-sentence body); essential emails never carry it. The flush mirrors the gate: a digest email is blocked only when every item in it is non-essential (a digest carrying an essential item still delivers), and quiet-hours individual emails get the footer only when non-essential.
- The Command Center and Consents & Settings pages already had working unsubscribe buttons; the Consents page copy now states that deadline reminders still arrive after unsubscribing.

Tests: F-S5-06 (3 tests) — essential/non-essential classification; an unsubscribed consumer still gets the deadline reminder (`not_sent_provider_not_configured`, never `blocked_unsubscribed_email`) but not the first-look notice; with a fake SMTP connector, a sent non-essential email carries the unsubscribe link and a sent essential email does not.

### F-S5-07 — VI.7 quiet-hours check is minute-precision — DONE

Audit claim verified true before fixing: `isQuietHours` parsed only the hour part of `quietHoursStart`/`quietHoursEnd`.

- `lib/command-center/preferences.ts:165` — `isQuietHours` now compares minutes since midnight for both the consumer-local time (via the existing `Intl` timezone handling, hour + minute parts, 24 → 0 wrap kept) and the configured HH:MM window, with the overnight wrap on minute values. A consumer setting 21:30–08:00 now gets 21:30–08:00. Malformed windows return false (never claim quiet hours).

Tests: F-S5-07 (4 tests) — 21:15 not quiet / 21:45 quiet; 07:59 quiet / 08:00 not quiet; the default 21:00–08:00 window including the midnight wrap; a malformed window never claims quiet hours.

### F-S5-01 — I.11 findings by class and severity displayed — DONE

Audit claim verified true before fixing: `buildEnforcementSummary` computed `findingsByClass` / `findingsBySeverity` and `EnforcementSummary` carried them, but the page rendered neither.

- `app/command-center/page.tsx` — the Enforcement section renders "Findings by class" and "Findings by severity" from the already-computed summary ("None" when the audit has not run).

Tests: F-S5-01 (in the combined F-S5-01 + F-S5-02 test) — class and severity totals each equal the finding count; page source renders both breakdowns from the summary.

### F-S5-02 — I.11 / VI.3: grouped account cards on the Command Center — DONE

Audit claim verified true before fixing: `buildDashboard` returned only counts and the page rendered the three numbers plus a "See the account cards" link to `/audit`.

- `lib/command-center/types.ts:120` — `DashboardSnapshot` gains `accountCards: AccountCard[]`; `lib/command-center/orchestrator.ts:663` — `buildDashboard` fills it from the latest audit run's `run.cards`.
- `app/command-center/page.tsx` — "What was found" renders the grouped cards (VI.3 anatomy: creditor / account type / last four, bureaus, reported line, what-does-not-line-up line, asking-for line, why-it-matters line, status line) under "Being disputed", "Needs your answer", "Looks accurate" headings with per-group counts, plus the forensic-record toggle (same rendering as the audit page). The old "See the account cards" link is replaced by a "See the full audit" link.

Tests: F-S5-01 + F-S5-02 (2 tests) — dashboard cards equal the run's cards, grouped counts match the count fields, card lines are non-empty; page source renders the three groups and the forensic-record toggle, and no longer links out as a substitute for the cards.

### F-S5-03 — I.11 unified navigation — DONE

Audit claim verified true before fixing: `app/layout.tsx` was a bare shell with no navigation; no routes existed for Tracking (as its own view), Regulatory Center, Messages, or Consents & Settings.

- `app/components/ConsumerNav.tsx` (new) — all eleven I.11 destinations in order: Command Center · Onboarding · Reports & Audit · Disputes · Tracking · Freeze Center · Identity Protection · Regulatory Center · Documents · Messages · Consents & Settings. Messages is rendered as a labelled "not yet available" destination (a plain span, never a link or button): no message-thread store, type, route, or UI exists anywhere in the system (S6-22), so it is never presented as working. Disputes and Documents both open `/documents` — the disputes surface lives on that page. Mounted in `app/layout.tsx`; the client component hides itself on marketing pages (home, pricing, how-it-works, FAQ, legal pages, status) and the staff console, which have their own navigation.
- `app/tracking/page.tsx` (new) — Tracking as its own view: every tracking log for the consumer with §12 status, computed response deadline + basis, tracking number, delivery date, and dated progress notes. `app/api/documents/tracking/route.ts` GET now also accepts `?consumerId=` (returns each log with its Summary of Progress).
- `app/regulatory/page.tsx` (new) + `app/api/regulatory/complaints/route.ts` (new) — Regulatory Center over both complaint stores: freeze complaints (Module 11) and dispute complaint documents (Docs F / K), one record per company per matter. Read-only list; drafting and approval happen on the Freeze Center / Disputes pages, and nothing here is submitted without consumer approval.
- `app/consents-settings/page.tsx` (new) + `app/api/command-center/consents/route.ts` (new) — Consents & Settings: the consent ledger (every authorization with granted/revoked state; GET lists, POST revokes one row — the record stays in the ledger with `revokedAt`, history never deleted; revoking another consumer's consent is 403) plus the notification preferences with working channel / digest / text-consent / STOP / unsubscribe actions via the existing preferences route.

Tests: F-S5-03 (5 tests) — nav lists all eleven destinations in order with Messages labelled not yet available and real hrefs for Tracking / Regulatory Center / Consents & Settings; the layout mounts the nav and the new pages and routes exist (and the new pages contain no "not yet available" copy); route-level GETs for tracking (log + progress notes), regulatory complaints (freeze complaint listed, zero dispute complaints), and consents (list + revoke keeps history + cross-consumer revoke refused).

### F-S5-09 — I.9: onboarding goal sets Command Center priorities within a state — DONE

Audit claim verified true before fixing: `disputeStrategyOrder` ordered the Dispute Strategy, but `selectNextAction` never read `goal_category` / `goal_summary` / `target_timeline`.

- `lib/command-center/orchestrator.ts:124,155` — `problemTypeOfFinding(finding)` maps a finding to its goal problem type (§6.1 → not_mine, §6.5 → inquiries, §6.6 → public_records, account sections by keyword: collection, charge-off, late payment); `goalRank` ranks it in the goal's `disputeStrategyOrder` impact order; `sortByGoal` stable-sorts candidates by that rank. The rule is documented in the module header: **the VI.5 fixed state order 1–9 governs — the goal never promotes an item to a higher state; the goal orders items WITHIN a state only.** Items with no goal signal (freeze steps, unlinked approvals) keep their stored order. The mapping is a ranking heuristic only — it never creates, changes, or classifies a finding. `target_timeline` is not used for within-state ordering: VI.5 states are priority-ordered by kind, not by date, and the timeline already drives deliverable F ordering via `disputeStrategyOrder`'s goal category.
- Applied in state 3 (the ready package whose findings most affect the goal goes first) and state 4 (the waiting card whose finding most affects the goal is named first), and in state 8 (candidates ordered by goal rank where a finding link exists).

Tests: F-S5-09 (6 tests) — the finding→problem-type mapping; state 4 names the late-payments card first for a home goal and the collections card first for a rental goal; state 3 picks the matching ready package first per goal; the goal never promotes across states (state 4 still beats a state 5 freeze approval); with no goal recorded the stored order is kept and every rank is infinite.

### F-S5-12 — VI.5 state 8: other awaiting consents — DONE (with two recorded qualifications)

Audit claim verified true before fixing: state 8 checked only `freezeRequests` with status `AWAITING_CONSUMER_APPROVAL` or `REQUEST_DRAFTED`.

- `lib/command-center/orchestrator.ts` — state 8 (now the non-freeze consents bucket after F-S5-10) scans: regulatory complaint drafts (`FreezeComplaint.status === "draft"`, href `/regulatory`); Track B / disclosure offers awaiting a choice (`TrackBOffer.choice === "pending"`, href `/freeze`); lifts/removals recorded as `"requested"` (href `/freeze`). `OrchestratorInput` gains `freezeComplaints`, `freezeLifts`, `trackBOffers`; `lib/command-center/assemble.ts` supplies them filtered by consumer. Candidates are ordered by the goal within the state (F-S5-09) where a finding link exists.
- Qualifications (recorded in code comments, not silent): (1) **Lifts:** `requestLift` requires `approvedAt`, so a lift always carries its approval at creation — no lift ever awaits a consumer approval decision. A `"requested"` lift is awaiting the agency's confirmation evidence, which the consumer records; it is surfaced as that pending lift step and never described as an approval. (2) **Disclosure retrieval:** no separate pending-disclosure-decision record exists in the code. The Track B offer IS the disclosure-retrieval decision (I.9: "offer Track B and disclosure retrieval (Module 5). Offer only; the consumer chooses"), so a pending offer is the surfaced item and its copy names disclosure retrieval.

Tests: F-S5-12 (4 tests) — complaint draft is state 8 (href `/regulatory`); pending Track B offer is state 8 and its copy names disclosure; a requested lift is state 8; an approved complaint + declined offer are not state 8 (state 9).

### F-S5-13 — VI.7 "response window closing" window defined — DONE

Audit claim verified true before fixing: the event refused unless the computed deadline was 0–7 days away, with the 7-day threshold appearing nowhere in the spec.

- `lib/command-center/notifications.ts:140` — `RESPONSE_WINDOW_CLOSING_DAYS = 7`, with the comment recording the definition: VI.7 defines the event but no window, so "closing" means the computed response deadline is 0–7 days away. The gate uses the constant and the refusal reason now states the definition ("closing means within 7 days"). The gate is kept, not removed: the event needs a definition to be event-driven, and no replacement definition was specified.

Tests: F-S5-13 (4 tests) — the constant is 7; the event fires 3 days out; it refuses 8 days out with a reason naming the 7-day definition; it refuses after the deadline passes.

### Test updates to existing suites (old behavior asserted)

- `tests/session5.test.ts` — one test updated to assert the specified behavior (it had asserted a freeze approval is state 8; it now asserts state 5 per VI.5). No other existing test asserted old (wrong) behavior for any Tier 6 item — all 773 passed unchanged.

### Residuals and notes

- The inbound SMS webhook's live receipt needs the webhook URL configured in the Twilio console (external ops step, documented in the route header) and `TWILIO_AUTH_TOKEN` set in Render for signature validation. The manual preferences STOP action remains the fallback until then.
- No message thread exists (S6-22), so Messages stays a labelled "not yet available" nav destination. Building a thread is new surface for a later tier, not a wiring gap.
- The flush schedule (Tier 0) and reports-missing cadence (Tier 4) remain ops steps — nothing in this tier claims them as automatic.
- The Command Center page's synthetic consumer (`synthetic-consumer-1`) is unchanged; the new pages follow the same pattern. No real consumer data anywhere in this tier.
- Paid enrollment stays OFF (CR-01); nothing in this tier touches billing, Stripe, or checkout.

---

## Tier 7 — staff console gaps (Session 6; GAP-AUDIT-REPORT.md Session 6)

Date: 2026-11-19. Baseline: commit `c1c1ade` (Tier 6 complete), 821/821 tests. Result: **844/844 tests passing** (821 existing + 23 new in `tests/tier7.test.ts`), `npx tsc --noEmit` clean, `npm run build` green. Local build only: nothing pushed, deployed, or connected; no real API calls; synthetic fixtures only (Jordan Lee / 123 Main St / Springfield IL 62701 convention). Secret scan of the diff clean (no full SSN, no API key, no real email or address; the only digit strings are the synthetic USPS tracking number `9407110200000000000001` already used by prior tiers and the synthetic last-four `5566`/`5567`).

**Audit-errors: none for the gap items.** Every Tier 7 audit claim was verified true against the code before changing it. One audit *attribution* was wrong (not a gap item): the audit's summary line attributes test-16 "mode object only" evidence to `SESSION-6-REPORT.md`, but that report never made a test-16 evidence claim — it lists 16–18 only as regression numbers. The mode-object evidence was the *Session 4* report's (F-S4-14), already corrected in Tier 5 in `SESSION-4-REPORT.md`. See the SESSION-6-REPORT.md corrections below.

### S6-12 — the "assign" action is not logged (Session 6, VII.2) — DONE

Audit claim verified true before fixing: `assignItem` wrote the assignment map but called no `logStaffActivity`, while the decisions route claimed "Every decision is logged with the reviewer's ID".

- `lib/staff/store.ts` — `assignItem(itemKey, staffId, assignedById?)` now logs an `item_assigned` entry via `logStaffActivity` (actor = the assigner, target = the assignee, source = the item key, time = the entry timestamp). The actor parameter defaults to the assignee for self-assignment.
- `app/api/staff/decisions/route.ts` — the `assign` action now passes the acting staff member's id as the actor.

Tests: S6-12 (1 test) — the log gains exactly one `item_assigned` entry with actor `staff-cr-1`, target `staff-cm-1`, source `finding:F-TEST`, and the hash chain verifies.

### S6-40 — two-person release is enforced for documents only, not finding-level corrections (Session 6, VII.6) — DONE

Audit claim verified true before fixing: `releaseItem` checked `review.correctedById` only for `document:` items; `recordCorrection` on a `finding:` item set no author flag, so a reviewer could release their own finding-level correction with two-person release enabled.

- `lib/staff/store.ts` — correction-author map (`setCorrectionAuthor` / `getCorrectionAuthor`, snapshot-mirrored as `correction_authors`, cleared by `clearStaffStore`).
- `lib/staff/release.ts` — `recordCorrection` records the correcting reviewer as the correction author on the item itself (finding:/task: as well as document:, where the DocumentReviewRecord already carried it). `releaseItem` enforces the second-reviewer check for every item kind: the author is the document review's `correctedById` for documents, the recorded author otherwise.

Tests: S6-40 (2 tests) — with two-person release on, the correcting reviewer is refused and a second reviewer releases; with it off, the correcting reviewer may release. The document-level path is unchanged and still covered by `tests/session6.test.ts:318-343`.

### S6-05 — escalation-ready queue: past-deadline rows carry no §12 ladder step (Session 6, VII.1) — DONE

Audit claim verified true before fixing: `buildEscalationReady` proposed no step for past-deadline tracking rows, and `proposeEscalation` was called only from `recordResponse`, so a bureau that simply never responded produced a row with no proposed step and no stored escalation.

- `lib/documents/responses.ts` — `proposePastDeadlineEscalation` reuses `proposeEscalation` with a minimal audit (no response recorded): attorney-referral flags from the stored record propose `attorney_referral`; a verified-without-substance response proposes `verification_procedure` (Doc J, ladder step 2); otherwise a missed deadline proposes `cfpb_complaint` (Doc F, ladder step 4).
- `lib/staff/queues.ts` — `proposeStepForPastDeadlineRow` computes the step from the tracking row + response history (attorney-referral audits, audits proposing Doc J); `buildEscalationReady` puts the step on the row (`escalationStep`, named in the detail) and skips the row when a stored escalation already covers the finding (no duplicate listing). `sweepPastDeadlineEscalations(now)` creates the stored escalation when a deadline passes silently — idempotent, never for Corrected-Deleted rows.
- `app/api/staff/queues/route.ts` — opening the queues runs the sweep first, so the queue a reviewer sees already carries the stored escalation.
- `lib/staff/types.ts` — `ReviewQueueItem` gains optional `escalationStep`.

Tests: S6-05 (4 tests) — a past-deadline row with no response proposes `cfpb_complaint`; the sweep creates exactly one escalation and a second sweep creates none; response history steers the step (J → `verification_procedure`, attorney flag → `attorney_referral`); Corrected-Deleted rows are never escalated.

### S6-09 — queues are not per-role work lists, and rows are not prioritized (Session 6, VII.1) — DONE

Audit claim verified true before fixing: the queues route returned `buildQueues()` unfiltered to every role, and rows came in store-insertion order.

- `lib/staff/queues.ts` — `buildQueue` now sorts every queue by SLA breach first, then age (oldest first). `ROLE_QUEUES` + `buildQueuesForRole(role)`: case_manager sees needs_human, red_flags, freeze_manual_actions, stuck_consumers; compliance_reviewer sees review_before_release, responses_to_audit, escalation_ready, red_flags; administrator sees all seven. The split follows the I.7 capability matrix — review_before_release exists to be released, which a case manager cannot do; responses and escalations are compliance work.
- `app/api/staff/queues/route.ts` — returns `buildQueuesForRole(staff.role)`.
- `app/staff/page.tsx` — release/reject buttons render only for roles with the release capability, so a role never sees a release action it cannot perform.

Tests: S6-09 (2 tests) — each role's queue keys; rows sorted breached-first then oldest-first (two needs_human tasks, 30h vs 2h old).

### S6-10 — review screen has no "statement under the cursor" behaviour (Session 6, VII.2) — DONE

Audit claim verified true before fixing: `buildReviewScreen` built the statements, but the UI rendered `bodyLines` and `statements` as two JSON dumps with no linkage.

- `lib/staff/review.ts` — `lineStatementMap(bodyLines, statements, findings)` maps each body line to the indexes of the statements that state its finding, matched on the stored record (the finding's permanent item id, its printed reported value, or the authority citation). A line that states no finding maps to `[]`. `statementsForLine(screen, lineIndex)` returns the statements under the cursor.
- `lib/staff/types.ts` — `ReviewScreen` gains `lineStatementMap: number[][]`.
- `app/staff/page.tsx` — the review tab renders each body line as a clickable/hoverable button (with its source count) and highlights the matching statements on the right, showing exhibit, reported value, confirmed fact + timestamp, and authority + verification date per statement.

Tests: S6-10 (1 test) — the map is as long as the body, every index is in range, at least one line maps to a single finding's statements, and the linkage is on the stored record (reported value or item id).

### S6-16 / S6-17 / S6-19 / S6-21 / S6-23 — case-view completeness (Session 6, VII.3) — DONE

All five audit claims verified true before fixing.

- **S6-16** — `lib/staff/cases.ts` `buildCaseView`: each account card now carries `findings: [{ findingId, field, reportedValue, class, exhibit }]` from the stored audit run (the forensic record expanded). `lib/staff/types.ts` `CaseView.accountCards` updated.
- **S6-17** — tracking rows now carry `progressNotes: [{ date, note }]` from the stored rows.
- **S6-19** — `lib/documents/types.ts`: `DisputeDocument` gains optional `mailingReceipt: MailingReceipt | null` (`kind: "provider" | "manual"`, tracking number, mail date, provider job id, recordedAt, detail). `lib/documents/engine.ts` `signAndSend` records it at mailing time in both paths — the LetterStream provider response (job id + tracking) and the manual-mailing confirmation (the certified-mail receipt the tracking number and mail date were recorded from). `lib/staff/release.ts` `bumpRegeneratedDocument` clears it with the old version's tracking state. The case view's `mailings` surface the stored receipt where one exists.
- **S6-21** — `consentRecords` now also joins `listFreezeSubmissions` (scope `freeze_submission`, destination, document ids, submitted date, `authorizationId`). Mailing authorizations also carry their `authorizationId`.
- **S6-23** — the case view now returns `activityLog` (documents + freeze + staff entries, timestamped, hash-chained where applicable, sorted) in addition to `activityCount`.

Tests: S6-16/17/19/21/23 (1 scenario test) — cards carry findings with all five fields and `findingCount` matches; a tracking row carries progress notes with timestamps; a mailed row carries its receipt; freeze-submission rows exist with authorization ids; `activityLog.length === activityCount`, every entry hashed and timestamped, sorted. S6-19 (1 test) — a manual mailing records a `manual` receipt artifact on the document with the tracking number, mail date, and "certified-mail receipt" detail.

### S6-22 — no message thread in the case view (Session 6, VII.3) — DONE

Audit claim verified true before fixing: no message-thread store, type, route, or UI existed anywhere (only the comment in `lib/staff/cases.ts:9`); the case view substituted one-way system notifications.

- `lib/staff/messages.ts` — new message-thread store: `postConsumerMessage`, `postStaffMessage` (capability-checked, audit-logged with the staff ID), `listThread` (chronological), `clearMessageThreads`. Messages are plain text, treated as data; 4000-character cap; empty messages refused.
- `lib/staff/permissions.ts` — new `message` capability (all three staff roles) and `record_croa` (compliance reviewer + administrator; see S6-27).
- `lib/staff/cases.ts` — the case view carries `messageThread`.
- `app/api/messages/route.ts` + `app/messages/page.tsx` — the consumer Messages destination: thread view + post. `app/api/staff/messages/route.ts` — staff thread read + reply path.
- `app/components/ConsumerNav.tsx` — Messages is now a real link to `/messages`; the dead "not yet available" branch is removed. This also serves the consumer Messages destination Tier 6 left labelled "not yet available" — no residual remains on that point.

Tests: S6-22 (2 tests) — consumer + staff messages form one ordered thread, the staff reply is logged, empty messages are refused, and the case view carries the thread; the Messages page, both API routes, and the nav link exist and the nav carries no "not yet available".

### S6-24 — no read-only "view the consumer's screen" feature (Session 6, VII.3) — DONE

Audit claim verified true before fixing: nothing implemented it.

- `lib/staff/cases.ts` — `buildConsumerScreenView(consumerId, staff)` returns the consumer's own Command Center rendering via Tier 6's `assembleInput` + `buildDashboard` (grouped cards + counts, next best action, track summaries, recent activity), wrapped as `{ readOnly: true, actionsEnabled: false, note, dashboard }`. A consumer with no stored records gets `dashboard: null` and a note saying so — never an invented screen. Staff cannot act from it: no staff action takes a dashboard as input.
- `app/api/staff/consumer-screen/route.ts` — GET, staff-only.
- `app/staff/page.tsx` — case tab gains a "View the consumer's screen (read-only)" button rendering the view with its read-only banner.

Tests: S6-24 (2 tests) — the scenario consumer's screen is read-only with actions disabled and the dashboard's grouped-card counts sum to its account cards; a consumer with no records has no screen, not an invented one.

### S6-26 — compliance view: §1022.43 checks show an ID, not the outcome (Session 6, VII.4) — DONE

Audit claim verified true before fixing: the check's outcome was not persisted anywhere — the compliance view's own comment admitted "the check detail is not persisted in a store".

- `lib/documents/store.ts` — furnisher-check map (`saveFurnisherCheck` / `getFurnisherCheck` / `listFurnisherChecks`, snapshot-mirrored, cleared by `clearDocumentsStore`; keyed by finding id, the latest check is operative). `lib/documents/furnisher.ts` — `recordFurnisherCheck` now persists the check it records. `app/api/documents/draft/route.ts` — checks supplied with a draft are persisted too.
- `lib/staff/compliance.ts` + `lib/staff/types.ts` — the compliance view lists every recorded check with its outcome (`applicable` / `not_applicable` / `cro_exception` for the credit-repair-organization exception), exception, furnisher name, recorded date, and the Doc G document id where a letter exists. Checks that produced no letter are listed too (previously invisible).

Tests: S6-26 (1 test) — an applicable check, a CRO-exception check, and a not-applicable check each show their outcome, exception, and recorded date in the compliance view.

### S6-27 — CROA checkpoints exist only as "not_recorded"; nothing can ever record one (Session 6, VII.4; I.13) — DONE

Audit claim verified true before fixing: no CROA record store, entry point, or code path existed.

- `lib/staff/croa.ts` — new CROA record store: `recordCroaCheckpoint` (capability `record_croa`; the detail is the operator-supplied evidence reference — contract date, disclosure version, cancellation-window end, or service-performed date — and an empty detail is refused, so a checkpoint is never recorded as verified without it), `getCroaRecord`, `listCroaRecords`, `clearCroaRecords`. The underlying contract/disclosure documents themselves still come from the operator (external); this is the capability to record and display the status.
- `lib/staff/compliance.ts` — the compliance view shows `recorded` with the detail and recorder where a record exists, honestly `not_recorded` elsewhere.
- `app/api/staff/compliance/route.ts` — POST `action: "record_croa"` records one; the export POST is unchanged otherwise.

Tests: S6-27 (1 test) — a recorded contract checkpoint shows as recorded with its evidence reference while the disclosure checkpoint stays `not_recorded`; a case manager cannot record one and an empty detail is refused.

### S6-30 — audit-trail export covers activity logs only, not the full trail (Session 6, VII.4) — DONE

Audit claim verified true before fixing: `exportConsumerAuditTrail` exported documents + freeze + staff activity-log entries only.

- `lib/staff/compliance.ts` — the export now also includes `findings` (audit run findings: field, reported value, class, remedy, exhibit, authorities), `confirmations` (confirmation cards: question, answer, answered time, picked value), `consents` (mailing authorizations + freeze-submission authorization ids), and `notifications` (notification log). Every new section is scrubbed the same way as the entries: a full SSN anywhere in it refuses the whole export. The export itself is still logged with the staff member's ID.

Tests: S6-30 (1 test) — the scenario consumer's export parses with non-empty entries, findings, confirmations, consents (including a `mailing_dispute_package` row), and notifications, and contains no full SSN.

### S6-32 — agency intelligence: no verification history (Session 6, VII.5) — DONE

Audit claim verified true before fixing: no verification-event record existed anywhere.

- `lib/staff/agency-history.ts` — new verification-history store: `recordAgencyVerification` (administrator only; requires agency id, performed date YYYY-MM-DD, source — the official source the field was verified against — outcome, and covered fields; a verification without a source is not recorded), `listAgencyVerificationHistory`, `clearAgencyVerificationHistory`. No event is seeded or invented — an agency with no recorded event has an empty history.
- `lib/staff/admin.ts` + `lib/staff/types.ts` — the admin view shows `verificationHistory` per agency (date, source, verifier, outcome, fields).
- `app/api/staff/admin/route.ts` — POST `action: "record_agency_verification"`.

Tests: S6-32 (1 test) — the admin view starts with empty histories; a recorded ChexSystems event (2026-11-19, official site, `verified`, `freezePortal`) appears with date/source/verifier/outcome; a sourceless event and a non-administrator recording are refused. Performing the actual official-source verifications remains external (bucket (b), item 2 below).

### S6-33 — upload walkthrough: hardcoded steps, no verifiable dates, no admin editing (Session 6, VII.5) — DONE

Audit claim verified true before fixing: 5 hardcoded step strings, every `lastVerified: null`, no editing path.

- `lib/onboarding/walkthrough.ts` — `WalkthroughStep` gains `lastVerified: string | null`. The stored list IS `WALKTHROUGH_STEPS` — Tier 4's 6-step AnnualCreditReport.com walkthrough, consumed as the initial stored content (same titles, bodies, and verification sources; every step `lastVerified: "2026-11-19"`, the date Tier 4 verified them against the official site). `listWalkthroughSteps()` returns copies; `updateWalkthroughStep(index, …)` edits a step and/or records its verification — editing the text without a fresh verification date clears `verified` and `lastVerified`, so edited wording is never presented as verified against the old date. `__resetWalkthroughSteps()` restores the Tier 4 content for tests. The consumer onboarding page renders the same array, so administered edits reach the consumer.
- `lib/staff/admin.ts` — the admin view returns the stored steps (title, body, verified, source, last-verified date); `editWalkthroughStep` (administrator only, logged). `app/api/staff/admin/route.ts` — POST `action: "edit_walkthrough"`.

Tests: S6-33 (1 test) — the admin view carries 6 steps, all last-verified 2026-11-19; an edit without a fresh verification clears the verified flag and date; recording a verification restores them; a non-administrator edit and an out-of-range step are refused.

### S6-34 — bureau/furnisher addresses: no source or verification date; empty until a letter exists (Session 6, VII.5) — DONE

Audit claim verified true before fixing: `BUREAU_ADDRESSES` held `{name, address}` only, and the admin view derived addresses solely from already-drafted documents.

- `lib/documents/bureau-addresses.ts` — `BureauAddressRecord` gains `source` + `verificationDate`. Source is the real one: "Master Prompt Part III §11.1" (the Session 3 audit verified these addresses against the spec exactly). `verificationDate` is null until an administrator records a real verification — never invented, never defaulted.
- `lib/staff/addresses.ts` — `listFurnisherAddresses()` is a stored list: report-printed furnisher addresses from extraction (`account.input.furnisherAddress` — never guessed from the creditor name), Doc G recipient addresses from recorded § 1022.43 checks, and administrator-recorded entries (`recordFurnisherAddress`, which requires name, address, source, and a verification date or an explicit null). Deduped by name + address; an administrator-recorded (verified) entry wins over a derived unverified one. `recordBureauAddressVerification` records a bureau address verification (administrator only). `listRecipientAddresses()` is bureau + furnisher, every entry with source and verification date.
- `lib/staff/admin.ts` — the admin view's `recipientAddresses` is now that stored list, not documents alone.

Tests: S6-34 (1 test) — bureau addresses carry the §11.1 source with null verification dates; the list has 3 bureau entries; a report-printed furnisher address is found from extraction; an administrator-recorded furnisher address and a bureau verification both carry 2026-11-19.

### S6-35 — notification templates are names only (Session 6, VII.5) — DONE

Audit claim verified true before fixing: 15 event-kind strings, no template text, no VI.7 check, no editing.

- `lib/staff/templates.ts` — new template store: all 15 VI.7 event kinds carry real body + preview text, worded from the live builders in `lib/command-center/notifications.ts` (`buildEventContent`) with `{{placeholders}}` where the builder fills in live counts, names, and dates. Every template is validated with the Tier 6 validator (`validateNotificationContent`) rendered with synthetic sample values — no SSN/account number/outcome promise, exactly three sentences, preview one short sentence. `updateNotificationTemplate` (administrator only, logged) revalidates first; a failing edit is refused and the stored template is unchanged.
- `lib/staff/admin.ts` — the admin view's `notificationTemplates` are the real templates with their validation result.

Tests: S6-35 (1 test) — all 15 templates are valid with real text and placeholders; a two-sentence edit is refused under VI.7 and the stored text is unchanged; a valid edit is stored; a non-administrator edit is refused.

### SESSION-6-REPORT.md corrections — DONE

The audit's session-report note pointed at this report's test-16 evidence; verified against the report itself, the attribution was wrong (see the Audit-errors note above) — but the report did overclaim in other places, and Tier 7 changed what the code does, so it is corrected in full:

- A new "Corrections (Tier 7, 2026-11-19)" section heads the report, itemizing every correction and stating plainly that the test-16 mode-object evidence was the Session 4 report's, corrected in Tier 5.
- Inline corrections: the cases bullet (message thread did not exist in Session 6; activity count only), the console bullet (the "Seed synthetic scenario" button was removed in Tier 0), the decisions-route bullet ("every decision is logged" was false for `assign`), the review bullet (library only — the UI was two JSON dumps), the queues bullet (same queues for every role, insertion order), the admin bullet (walkthrough dates null, no agency history, document-derived addresses, template names only), the compliance bullet (§1022.43 ids only, CROA unrecordable), the release bullet (two-person rule was documents-only), and the fixture-runner label bullet (the stale "audit engine not built" wording is gone; the label now names the missing reviewer-written manifest).
- No sub-claim was left overclaimed: every corrected bullet names the Tier 7 item that closed it, and the test-16 note names where the real correction lives (`SESSION-4-REPORT.md`, Tier 5, F-S4-14, `tests/tier5.test.ts`).

### Test updates to existing suites (old behavior asserted)

- `tests/tier6.test.ts` — one test updated to assert the specified behavior (it had asserted Messages is labelled "not yet available"; it now asserts Messages is a real link to `/messages`). No other existing test asserted old (wrong) behavior for any Tier 7 item — all 821 passed unchanged.

### Residuals and notes

- A staff reply in the message thread is visible to the consumer when they open Messages; no push notification is fired for it yet. Firing the `case_team_message` event needs a stored onboarding session + task as its trigger record (`fireEventNotification`), which a bare staff reply does not have — wiring that is a small follow-up, not a gap in the thread itself.
- `assignItem` log entries carry `consumerId: null` (the assignment map does not know the consumer); the item key in the entry names the record. They appear in the staff activity log, not in a single consumer's case-view activity log.
- Bureau-address verification dates are null until an administrator records a real verification; furnisher addresses from extraction carry a null verification date for the same reason (as printed, not independently verified). Nothing in this tier invents a verification event, a CROA status, or an address source/date.
- The consumer Messages page follows the Command Center page's pattern (`CONSUMER_ID = "synthetic-consumer-1"`); real consumer sign-in is the S6-43 bucket-(b) item.
- Paid enrollment stays OFF (CR-01); nothing in this tier touches billing, Stripe, or checkout.

---

## Closing summary — the whole audit, Tiers 0–7

The audit (`GAP-AUDIT-REPORT.md`) found **150 gaps: 135 bucket (a) (implementable from the repo), 13 bucket (b) (external input needed), 2 bucket (c) (approved deviations)**. Tiers 0–7 implemented the bucket-(a) work tier by tier, one tier per session, each verified green before the next began:

| Tier | Scope | Tests at close |
|---|---|---|
| 0 — production safety | 5 items | 492/492 |
| 1 — foundation | 8 items | 533/533 |
| 2 — audit output correctness | 17 items (+ S2-18, S7-i, decided by michael 2026-11-19) | 613/613 |
| 3 — documents completeness | 11 items | 656/656 |
| 4 — onboarding gaps | S1-03–S1-22 | 699/699 |
| 5 — freeze gaps | 16 items (incl. F-S4-19, agency count 14) | 773/773 |
| 6 — command center gaps | 11 items (incl. F-S5-10, VI.5 verbatim) | 821/821 |
| 7 — staff console gaps | 19 gap IDs + Session 6 report corrections | **844/844** |

**Bucket (a) — done: all 135 items**, including the two decided items michael resolved on 2026-11-19 (S2-18 within-30-days Collector-only §1692g route, built in Tier 2 per the verbatim decision; S7-i Haiku model, code default fixed to Haiku with per-call-site selection in Tier 2) and the two approval-note items (F-S4-19, F-S5-10, built in Tiers 5/6). **Audit-errors: none in any tier** — every audit claim was verified against the code before changing it; the single attribution error found (test-16 evidence attributed to the Session 6 report instead of the Session 4 report) is recorded in the Tier 7 section above, and the underlying gap (F-S4-14) was real and was completed in Tier 5. **Residuals:** the per-tier "Residuals and notes" sections above; the substantive ones are the bucket-(b) inputs below plus the Tier 7 message-notification follow-up (staff replies do not yet fire a `case_team_message` push).

**Final test count: 844/844 passing** (38 files), `npx tsc --noEmit` clean, `npm run build` green. Local build only throughout: nothing in Tiers 0–7 was pushed, deployed, or connected to a live provider, and no real consumer data appears anywhere — all verification used synthetic fixtures (Jordan Lee / 123 Main St / Springfield IL 62701 convention).

**Remaining bucket-(b) inputs still needed (from the audit report, § "Bucket (b)"):**

1. **Real redacted Part VIII fixtures FX-01–FX-16 + reviewer manifests + consent/ownership records** — gates S0-07 and S7-T33 (test 33 stays NOT_RUN until they arrive). Needed from michael or a reviewer he designates: real redacted reports per VIII.2, one reviewer-written expected-results manifest per fixture per VIII.3, and the consent/ownership record permitting each report's test use.
2. **Official-source verification of the 14 specialty agencies** — gates F-S4-01, F-S4-02, F-S4-07, F-S4-10, F-S4-13, F-S5-11 (one research effort): current freeze procedures, portals, addresses, emails, fax/phone, disclosure portals, confirmation/reinstatement procedures, subsidiaries, manual-action requirements; plus a decision on whether model-assisted research against official sources is permitted. (Tier 7 built the history store to record these verifications; performing them is the external half.)
3. **Verified state freeze law (Alabama named) + per-agency § 1681a covered-CRA determination** — gates F-S4-06.
4. **Authorized report-pull provider** — gates S1-15. Needed from michael: provider choice (e.g. Array, CRS Credit API, or equivalent), provider API credentials + hosted-flow integration details, one-time pull vs. standing refresh decision.
5. **LetterStream account + credentials + one live certified-mail submission** — gates S3-27. Needed: a LetterStream account enabled for API access, `LETTERSTREAM_API_ID`, `LETTERSTREAM_API_KEY`, `LETTERSTREAM_API_URL`, then one successful real certified-mail submission. Manual mailing is the working fallback meanwhile. (Tier 7 records the provider receipt artifact when a provider mailing does happen.)
6. **Real staff accounts + enforced sign-in** — gates S6-43. Needed: staff accounts provisioned with roles (Supabase Auth or equivalent), sign-in enforced on every `/staff` and `/api/staff/*` route, the 4 synthetic members removed or confined to tests.
7. **Model decision: Haiku vs. Sonnet** — gates S7-i. The audit records a 2026-11-18 decision for Haiku (`claude-haiku-5-5`) against a Sonnet code default; michael's 2026-11-19 decision (Haiku stays, code default fixed to match) was implemented in Tier 2 — confirm it still stands if the model is revisited.

**Bucket (c) — approved deviations (2):** S0-01 (read-only inventory of the existing platform schema never performed — michael's standing decision to build standalone; if platform access is ever granted, re-run the inventory first) and S2-18 (Collector-only § 1692g route dropped per the approved collector-recipient fix; see the caveat in the audit report if michael did not intend to drop it).

What is still NOT done, by design: paid enrollment stays OFF (CR-01) until counsel approves the current arrangement (3-day free trial + $49/month, no setup fee, customer-paid LetterStream mailing) and the approval is recorded; the revised counsel brief (Revision 2, 2026-11-19) is the version to send. Nothing in Tiers 0–7 deploys, and the go-live steps remain manual for michael.
