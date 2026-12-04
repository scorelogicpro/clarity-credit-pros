# Gap Audit Report — MUSE OS build vs. original session instructions

**Date:** 2026-11-19 · **Auditor:** read-only subagent audit (4 auditors, one per session pair) · **Repo state:** commit `09d54db` (furnisher dispute address), 465/465 tests passing at audit time.
**Authority:** `~/workspace/user/files/SESSION_0_Foundation.md` … `SESSION_7_Verification.md` (7,020 lines, read in full). Cross-reference only: `MUSE_AI_UNIFIED_MASTER_BUILD_PROMPT.md`.
**Method:** every requirement in each session file was checked against the CODE itself, not against the repo's `SESSION-N-REPORT.md` claims. A requirement counts as DONE only if the code implements it. Statuses: DONE (as specified), DIFFERENT (implemented but not as specified), PARTIAL (in part), MISSING (no implementation). Buckets: (a) implementable now from spec + existing code; (b) blocked on external input (named); (c) deliberate deviation already approved by michael.
**No code was changed, nothing pushed or deployed, no real API call made, no real consumer data used** — verification used the repo's synthetic fixtures and unit suites only. Per-session working files (`.audit/findings-session-*.md`) were scratch used during synthesis and removed after this report was written; this report is the complete record.

## Summary

| Session | Items | DONE | DIFFERENT | PARTIAL | MISSING | Gaps | (a) | (b) | (c) |
|---|---|---|---|---|---|---|---|---|---|
| 0 — Foundation | 18 | 11 | 1 | 6 | 0 | 7 | 5 | 1 | 1 |
| 1 — Onboarding & first result | 40 | 18 | 3 | 17 | 2 | 22 | 21 | 1 | 0 |
| 2 — Audit | 49 | 20 | 2 | 24 | 3 | 29 | 28 | 0 | 1 |
| 3 — Documents / signing / mailing / tracking | 43 | 16 | 5 | 14 | 8 | 27 | 26 | 1 | 0 |
| 4 — Freeze & identity protection | 49 | 24 | 2 | 21 | 2 | 25 | 19 | 6 | 0 |
| 5 — Command Center & notifications | 32 | 19 | 2 | 11 | 0 | 13 | 12 | 1 | 0 |
| 6 — Staff console | 48 | 26 | 4 | 16 | 2 | 22 | 21 | 1 | 0 |
| 7 — Verification (tests 1–34) | 44 | 39 | 2 | 1 | 2 | 5 | 3 | 2 | 0 |
| **Total** | **323** | **173** | **21** | **110** | **19** | **150** | **135** | **13** | **2** |

Headline: 173 of 323 requirements verified DONE as specified. 150 gaps remain — 135 implementable now, 13 blocked on outside input, 2 approved deviations. The test suite is green (465/465) but several tests encode the deviation rather than the spec (e.g. `tests/session1.test.ts:473` asserts cross-bureau comparison "stays off in Session 1, even with two reports"), so a green suite is not evidence of spec compliance. The honesty controls are strong and verified throughout: no full SSN anywhere, no simulated results, no invented law/citations/deadlines, no unconnected integration presented as working, unverified legal rows never citable, providers refuse cleanly when unconfigured.

## Bucket (b) — external inputs needed (13 items, grouped by shared input)

1. **Real redacted Part VIII fixtures FX-01–FX-16 + reviewer manifests + consent/ownership records** — gates S0-07 and S7-T33 (same input, two requirements). Needed from michael or a reviewer he designates: real redacted reports per VIII.2, one reviewer-written expected-results manifest per fixture per VIII.3, and the consent/ownership record permitting each report's test use.
2. **Official-source verification of the 14 specialty agencies** — gates F-S4-01, F-S4-02, F-S4-07, F-S4-10, F-S4-13, F-S5-11 (one research effort): current freeze procedures, portals, addresses, emails, fax/phone, disclosure portals, confirmation/reinstatement procedures, subsidiaries, manual-action requirements; plus a decision on whether model-assisted research against official sources is permitted.
3. **Verified state freeze law (Alabama named) + per-agency § 1681a covered-CRA determination** — gates F-S4-06.
4. **Authorized report-pull provider** — gates S1-15. Needed from michael: provider choice (e.g. Array, CRS Credit API, or equivalent), provider API credentials + hosted-flow integration details, one-time pull vs. standing refresh decision.
5. **LetterStream account + credentials + one live certified-mail submission** — gates S3-27. Needed: a LetterStream account enabled for API access, `LETTERSTREAM_API_ID`, `LETTERSTREAM_API_KEY`, `LETTERSTREAM_API_URL`, then one successful real certified-mail submission. Manual mailing is the working fallback meanwhile.
6. **Real staff accounts + enforced sign-in** — gates S6-43. Needed: staff accounts provisioned with roles (Supabase Auth or equivalent), sign-in enforced on every `/staff` and `/api/staff/*` route, the 4 synthetic members removed or confined to tests.
7. **Model decision: Haiku vs. Sonnet** — gates S7-i. MEMORY records a 2026-11-18 decision "Haiku (claude-haiku-5-5) at all call sites", but the code default is `claude-sonnet-5-5` and no call site passes a per-call model, so the effective model is global (`ANTHROPIC_MODEL` env or Sonnet default). michael must confirm which model is intended; the fix itself is then trivial.

## Bucket (c) — approved deviations (gap items)

- **S0-01** — the read-only inventory of the *existing* platform schema was never performed (all 47 tables mapped "new — create") because michael's standing decision is to build standalone; he cannot connect the existing app. Supersedes the "extend what exists" half of I.5. If platform access is ever granted, the inventory must be re-run and every table re-mapped before any engine extends it.
- **S2-18** — §9's "collection account, within 30 days of validation notice → Collector-only (§ 1692g)" has no path; every collection-account finding routes CRA+Collector per the michael-approved 2026-11-19 collector-recipient fix. **Caveat:** `COLLECTOR-RECIPIENT-REPORT.md` never mentions the within-30-days row specifically — if michael did not intend to drop the Collector-only route, S2-18 becomes a bucket-(a) build item.

**Approved deviations already implemented (not gaps):** Anthropic timeout 8s → 30s with output cap 4096 (approved 2026-11-18); pricing change to 3-day free trial + $49/month with no $99 setup fee (decided 2026-11-19, supersedes the spec's pricing); collector-recipient fix, furnisher §1022.43 check, and furnisher address fix (built 2026-11-19 as follow-ups; the S2/S3 auditors verified the furnisher and consumer-debt-gate requirements as DONE via those fixes).

## Auditor notes and discrepancies

- **Legal library count disagrees between auditors.** The Session 0 auditor counted programmatically: **41 rows, 39 verified, 2 unverified**. The Session 6–7 auditor verified the same (39 verified + 2 unverified). The Session 2 auditor reported "40 rows, 38 verified" — that count conflicts with the other two and with the code; the 41/39/2 count is treated as verified. The session report's "40 rows — 38 verified" matches neither. See S0-05.
- **Session 7 test 33 is NOT_RUN (verified).** All 16 manifests are `SYNTHETIC_PLACEHOLDER`, `real: false`, empty expected findings; the runner honestly returns NOT_RUN. Tests 1–32 verified PASS via their named assertions; test 34 verified PASS.
- **Two items need michael's approval to close as deviations rather than builds:** "TOTAL AGENCIES: 17" (F-S4-19 — spec says 14) and the VI.5 state-5/8 split for freeze approvals (F-S5-10). Both session reports state the choices; neither records michael's approval. They are bucketed (a) with an approval note.
- **Session reports overclaim in three places** (details in the session sections): `SESSION-3-REPORT.md` claims typed/drawn signature and saved-signature reuse (neither exists) and "CFPB/AG complaint builders" (F exists unwired, K does not exist); `SESSION-6-REPORT.md`'s test-16 evidence is the mode object only, while the engine log line claims the §7 questions were added to the confirmation checklist (they were not — see F-S4-14).

---

## Session 0 — Foundation (7 gaps: 5×(a), 1×(b), 1×(c))

DONE highlights: append-only SHA-256 hash-chained audit log (`lib/foundation/audit.ts`); 47-table migration, additive only, RLS enabled on all 47 (`supabase/migrations/0001_session0_foundation.sql`); truth-state model I.4 (`lib/foundation/truth-state.ts`); identifier masking (`lib/foundation/masking.ts`); status isolation 5 dispute / 20 freeze statuses with CHECK constraints; read-only inventory document (`INVENTORY.md`).

### S0-01 — PARTIAL (c) — Read-only inventory of the *existing* platform schema
- **Spec (Session 0 scope; I.5):** "Read-only inventory of the existing platform and the extend/create map… map every table below to 'exists — extend' or 'new — create'."
- **Code:** `INVENTORY.md` §1.1 inventories the live public site (read-only, no sign-in); §1.2 records honestly that no platform source/schema was available, so all 47 tables were mapped "new — create". The existing-schema half was never performed because the object of the inventory was inaccessible.
- **Bucket (c)** — see "Bucket (c)" above.

### S0-02 — PARTIAL (a) — Identity vault is a refusal stub, not encrypted storage
- **Spec (I.5, I.7, I.10):** "Identity vault — Encrypted storage for SSN, identity documents, agency PINs and credentials… store it only in the vault."
- **Code:** `lib/foundation/vault.ts:52-54` — `storeSecret()` unconditionally throws `VaultNotConfiguredError`, even when `VAULT_ENCRYPTION_KEY` is set. No encrypt, decrypt, or retrieve function exists anywhere in `lib/` or `app/`; no caller of `storeSecret` outside tests.
- **Bucket (a).** Implement real server-side encryption (encrypt on store, decrypt only inside a document-render/submission job, opaque refs). Note: a `VAULT_ENCRYPTION_KEY` (≥ 32 chars) must also be provisioned in Render before the vault can function — that provisioning is the only external input, secondary to the missing implementation.

### S0-03 — PARTIAL (a) — Consent ledger is a checker, not a ledger
- **Spec (I.6, I.10):** "`consumer_authorizations` is the single consent ledger for all three engines… Every authorization: specific, timestamped, revocable where appropriate, auditable. Preparation consent never implies submission consent." All 11 scopes listed in I.10.
- **Code:** all 11 scopes exist (`lib/foundation/consent.ts:11-22`); `isConsentActive` / `hasTransmissionAuthorization` enforce scope + destination + document list (`:44-60`); the table exists (`0001:269-278`). BUT no function anywhere records a consent, revokes one, or lists one; the only caller of the check functions is `lib/freeze/submission.ts:67`; no Session 0/1 flow records any of the 11 consents; the table's `scope` column is free text with no CHECK constraint limiting it to the 11 scopes.
- **Bucket (a).** Add record/revoke/list + persistence, a DB CHECK on scope, and a consent capture step in the onboarding/intake flow.

### S0-04 — PARTIAL (a) — RLS enabled but per-role enforcement effectively absent
- **Spec (I.7):** "Roles: Consumer · Case manager · Administrator · Compliance reviewer · AI agent. Enforce with Row Level Security; the AI agent role holds the minimum scope each task needs and never holds vault decrypt rights outside a document-render or submission job."
- **Code:** roles defined (`lib/foundation/permissions.ts:14-20`); RLS enabled on all 47 tables. But only **7 policies exist repo-wide** (2 in migration 0001 for `activity_log` only, 3 in 0002, 2 in 0006) across 49+ tables — with RLS enabled and no policy, Postgres denies all access. Meanwhile the server deliberately bypasses RLS: `lib/integrations/supabase-client.ts:18-19` — "Server-side access uses the service role (RLS is bypassed by design for the server); the anon key is never used." No role-based enforcement is in effect anywhere.
- **Bucket (a).** Add per-table consumer/staff policies, and either enforce the AI-agent minimum scope in the server layer or document why the service-role bypass is acceptable and what compensates for it.

### S0-05 — DIFFERENT (a) — Legal library count and shape differ from §8 and from the session report
- **Spec (Session 0 scope; I.5):** "legal authority library seeded from Part III §8", "each with binding party, verification date, and source link. Documents may cite only rows marked verified."
- **Code:** `lib/legal/authorities.ts` has **41 rows, 39 verified, 2 unverified** (counted programmatically). Part III §8 lists **39 rows, 37 verified, 2 unverified**. The session report claims "40 rows — 38 verified, 2 unverified", matching neither. The code adds two verified rows not in §8 — `fcra-1681c-1` (`authorities.ts:45`) and `croa-1679` (`:81`) — both stating real law accurately. Separately: no row carries a source *link* (URL) — `source` is plain text; `verificationDate` is the seed date `2026-11-17` for every row, not a verification event; and the `legal_authorities` DB table is **never seeded** — no `INSERT` exists in any migration and no seed script loads the TS library into the DB.
- **Bucket (a).** Correct the count (justify the two extra rows as a dated extension of §8 or remove them), add source links, record a real verification date per row, seed the DB table from the TS library (or record the TS file as the source of truth).
- **Not a gap:** the unverified rows are exactly Richardson v. Equifax and White v. TransUnion (`authorities.ts:96-97`, `verified: false`) and are never citable (`mayCite()`, `citableAuthorities()`, `lib/audit/legal.ts:114-115`, `lib/documents/quality.ts:118-150`).

### S0-06 — PARTIAL (a) — Redaction gate misses most of the VIII.2a identifier list; fixture runner has no scoring
- **Spec (VIII.2a, VIII.3):** "Redact every direct identifier before storage: full name, SSN and any partial SSN, date of birth, full address, phone, email, full account numbers (mask to last four), the report/confirmation number, and any embedded ID images… an automated scan re-checks for SSN, DOB, and full-account-number patterns; either failure rejects the file." VIII.3: "The fixture runner compares the build's output to the manifest and reports found, missed, and extra."
- **Code:** `lib/fixture-runner/redaction.ts:38-60` — `redactText` redacts only SSN, email, phone, labeled-DOB (only `DOB:`/`Date of Birth:` + date), and 10–19-digit account runs. It does **not** redact full name, full address, report/confirmation number, or ID images; a bare birthdate passes through; 6–9-digit account numbers pass through. `scanForIdentifiers` (`:61-75`) does not check for phone numbers. The account token is `stableToken("acct", last4)` — two different accounts sharing a last four collapse to the same token. `redactionGate` (`:82-89`) correctly requires scan + reviewer confirmation. `lib/fixture-runner/runner.ts:46-71` — the runner validates manifest structure and runs the gate, but `audit` is **always** `"NOT_RUN"`; there is no found/missed/extra comparison against a manifest anywhere in the repo.
- **Bucket (a).** Extend redaction/scan to the full VIII.2a list (name, address, report/confirmation number, ID images, bare DOB, shorter account numbers; tokenize on the full masked value, not last-four alone) and implement manifest scoring (found/missed/extra). Scoring can be built now against the manifest shape; it has no real manifests to score yet (see S0-07 / S7-a).

### S0-07 — PARTIAL (b) — Part VIII fixtures "loaded" only as synthetic placeholders
- **Spec (Session 0 scope; VIII.2–VIII.4):** "fixture runner with Part VIII fixtures loaded" — 16 real redacted fixtures (FX-01–FX-16), each with a reviewer-written expected-results manifest and a stored consent/ownership record permitting test use.
- **Code:** `lib/fixture-runner/fixtures/fx-01.placeholder.json` … `fx-16.placeholder.json` are all `kind: "SYNTHETIC_PLACEHOLDER"`, `real: false`, with empty expected findings/statuses/flags and identical boilerplate `fixtureText`. No real redacted report, no reviewer manifest, and no consent/ownership record exists anywhere in the repo. The runner honestly refuses to score them (S0-06).
- **Bucket (b).** Input needed: real redacted reports for FX-01–FX-16 (redacted per VIII.2a), one reviewer-written expected-results manifest per fixture (VIII.3), and the consent/ownership record permitting each report's use for testing. Same input as S7-T33.

---

## Session 1 — Onboarding and first result (22 gaps: 21×(a), 1×(b))

DONE highlights: seven steps in order with the exact step playbook (`lib/onboarding/steps.ts`); II.4 runtime prompt embedded (`lib/onboarding/model.ts`); one model call per step, server-side only, single call site `attemptModelCall`; static step-correct fallback (90–150 words, validated like a model output); First Look scanner from stored extraction rows only (`lib/onboarding/first-look.ts:scanFirstLook`); persistence + resume + Back re-render from cache; progress bar, skeleton loader, inline upload with slots and PARTIAL audit; upload validation and bureau-credential rejection; red-flag detection with crisis → 988; no guarantee / point estimate / success rate / full-SSN request (test 17).

### S1-01 — DIFFERENT (a) — Part I is not prepended to the onboarding model call
- **Spec (I.12):** "Each engine's Part is its system prompt. Part I is prepended to every call."
- **Code:** `attemptModelCall` (`lib/onboarding/model.ts`) sends `system = buildRuntimePrompt(...)` — the II.4 prompt only. Part I (precedence I.3, truth-state I.4, compliance rails I.13) is never included. The II.4 prompt restates the hard rails, but the charter itself is absent.
- **Bucket (a).** Prepend Part I (or a condensed charter carrying I.3/I.4/I.13) to the system prompt in `attemptModelCall`.

### S1-02 — PARTIAL (a) — II.5 validation is not all-or-nothing: bad enums silently coerced, long fields silently truncated, model flags not reconciled
- **Spec (II.5):** all-or-nothing validation — a model output that fails the schema or the hard rails is rejected and the caller falls back.
- **Code:** `buildModelOutput` (`lib/onboarding/model.ts`) correctly returns null for missing/wrong-typed fields, wrong `input_type`/CTA, non-`?` questions, over-long quick replies/placeholders, promises, and `validateStepOutput` failures. BUT: `coerceEnum` (`:447`) silently maps an invalid enum value to the last allowed value (an invented `goal_category` becomes `"unknown"`, an invented `sentiment` becomes `"neutral"`); `truncateWords` (`:456`) silently truncates `goal_summary`/`notes_for_team` instead of rejecting; `parseModelJson` tolerates fenced code blocks and extracts a braced substring from surrounding prose; the model's `flags` are returned to the UI as-is while the route stores the deterministic `detectFlags` result — a model could set or clear `identity_theft`/`active_lawsuit` in the rendered output contrary to deterministic detection. No API-level structured output is used — the II.5 schema is enforced post-hoc in code.
- **Bucket (a).** Reject (return null → fallback) on any invalid enum value or over-long field instead of coercing/truncating; use the deterministic flags (or an explicit reconciliation) in the rendered output; consider provider structured-output mode.

### S1-03 — DIFFERENT (a) — Deterministic profile truncates goal summary by characters, not words
- **Spec (II.5):** `goal_summary` is "Their goal in under 12 words, their phrasing."
- **Code:** `buildCapturedProfile` (`lib/onboarding/profile.ts:137`) sets `profile.goal_summary = answer.text.slice(0, 80)` — 80 characters can exceed 12 words. (The model path does truncate to 12 words, `model.ts:536`.)
- **Bucket (a).** Truncate the deterministic path to 12 words like the model path.

### S1-04 — PARTIAL (a) — Sanitization misses bare DOB dates and short account numbers
- **Spec (II.2; II.4 hard rail 5):** "Sanitize consumer text before it enters the prompt… If the client types one [a full SSN / DOB / account number], do not repeat it; tell them to use secure upload."
- **Code:** `lib/onboarding/sanitize.ts` strips `<...>` tags, collapses whitespace, caps at 500 chars, and removes dashed/9-digit SSNs, 10–19-digit account numbers, 16-digit card numbers, and *labeled* DOBs. A bare birthdate typed alone (`01/02/1990`) is forwarded unchanged, and 6–9-digit account numbers are forwarded unchanged — while `lib/foundation/masking.ts:looksLikeFullAccountNumber` treats 6+ digits as a full account number.
- **Bucket (a).** Scrub bare date patterns in a DOB-shaped context and 6–9-digit account-number runs (with care not to strip ordinary numbers such as years/amounts — e.g. only when adjacent to account/DOB cues, or flag for the secure-upload note).

### S1-05 — PARTIAL (a) — Red-flag detection: only one of lawsuit/identity-theft/bankruptcy fires; deadline flag sets no `needs_human`; no 30-day check; threatening language undetected
- **Spec (II.4 RED FLAGS):** "Set the matching flag, set flags.needs_human true, and add ONE calm sentence to message." Bullets: being sued/served/court date/garnishment → `active_lawsuit`; identity theft/fraud/accounts not theirs → `identity_theft`; open/planned bankruptcy → `bankruptcy`; closing/lease/lender deadline **inside 30 days** → `time_sensitive_deadline`; asking for something outside the rails, threatening language, or confusion about what they bought → `needs_human`.
- **Code:** `detectFlags` (`lib/onboarding/flags.ts:95-140`) uses an `else if` chain, so when an answer matches more than one of lawsuit / identity theft / bankruptcy only the first fires and only its sentence is added. `time_sensitive_deadline` does **not** set `needs_human`, against the general rule. The deadline check does no date arithmetic — "closing date in six months" flags the same as one in six days. Threatening language has no detector (only pricing/guarantee patterns set `needs_human`).
- **Bucket (a).** Evaluate each flag independently; set `needs_human` for the deadline flag; parse an actual date for the inside-30-days test where one is given; add a threatening-language detector.

### S1-06 — PARTIAL (a) — No talking avatar; `avatar_script` is produced but never read aloud
- **Spec (II.2):** "The optional talking avatar reads `avatar_script` only. Avatar failure is silent." (II.4 also requires the first paragraph under 450 characters because "it is read aloud by a video avatar.")
- **Code:** `avatar_script` is produced on every render (`model.ts`, `steps.ts`) and validated < 450 chars, but no avatar component exists anywhere in `app/onboarding/page.tsx` (no `avatar` reference at all) and nothing reads it aloud.
- **Bucket (a).** Add the avatar (speech synthesis or video) reading `avatar_script` only, with silent failure. Low severity — the spec calls the avatar "optional" — but the first-paragraph voice constraint is currently dead weight without it.

### S1-07 — PARTIAL (a) — Reduced-motion is not respected; contrast / reading level not verifiable
- **Spec (II.2):** "Accessibility: keyboard-complete, visible focus, labeled controls, contrast at WCAG AA, reduced-motion respected."
- **Code:** keyboard/focus/labels are present (`app/onboarding/page.tsx`). But there is **no** `prefers-reduced-motion` handling anywhere in `app/` or `tailwind.config.js` — the `animate-pulse` skeleton loader and `transition` classes animate regardless of the user's setting. Contrast (WCAG AA) and 6th–8th-grade reading level were not measured (see "Could not verify").
- **Bucket (a).** Add `motion-reduce:` variants / a `prefers-reduced-motion` media query disabling the pulse and transitions.

### S1-08 — PARTIAL (a) — First Look card omits the report date and the "n of 3 uploaded" label
- **Spec (VI.1, "What the card shows"):** "Which bureau's report was read, its date, and '1 of 3 uploaded'."
- **Code:** the card (`app/onboarding/page.tsx:636-670`) shows bureau name(s), counts, up to 3 examples, the framing line, and an "Add my other reports" button — but no report date and no "n of 3 uploaded" on the card itself. The "n of 3" label exists elsewhere on the documents step (`:727`), and the upload record holds `reportDate`; the data is available, the card just doesn't render it.
- **Bucket (a).** Render the report date and the "n of 3 uploaded" label on the First Look card.

### S1-09 — DIFFERENT (a) — First Look counts count check-hits and accounts, not items
- **Spec (VI.1 + `{FIRST_LOOK}` payload):** `accounts_found`, `negative_items_found`, `items_to_investigate`, with examples as individual items.
- **Code:** `scanFirstLook` (`lib/onboarding/first-look.ts:143`) sets `items_to_investigate: examples.length` — the number of lead-check hits (capped at 3), so one account failing two checks counts as 2; `negative_items_found` counts distinct *accounts* in a negative category, while the field name says items.
- **Bucket (a).** Count distinct items for `items_to_investigate` (and either count negative items or rename the field's meaning), keeping examples capped at 3.

### S1-10 — PARTIAL (a) — Cross-bureau comparison never runs in First Look, even with two or three reports
- **Spec (VI.1):** "Cross-bureau comparison runs only when two or more reports are present." Test 22 implies it may show one after a second report is present.
- **Code:** `cross_bureau_compared: false` is hardcoded (`lib/onboarding/first-look.ts:146`), with the comment that §6.8 comparison is Session 2 work. `tests/session1.test.ts:473` asserts it "stays off in Session 1, even with two reports" — the test encodes the gap. §6.8 comparison now exists (`lib/audit/comparison.ts`), but the First Look payload was never wired to it.
- **Bucket (a).** Wire the Session 2 comparison into `scanFirstLook` so `cross_bureau_compared` becomes true when ≥ 2 reports are present and compared.

### S1-11 — PARTIAL (a) — Permanent IDs collide: hash is bureau + type + last four only
- **Spec (Part III §5; test 23):** permanent IDs PI/AD/EM/AC/PR/INQ/M2/XB; "Adding a second report extends the audit and renumbers no permanent ID."
- **Code:** `assignPermanentId` (`lib/onboarding/upload.ts:195-198`) hashes `${bureau}:${itemType}:${accountLastFour}`. Two different accounts at the same bureau, same type, sharing a last four produce the **same** permanent ID, and `mergeExtractionRows` (`:207-217`) silently drops the second as a duplicate. IDs are stable (test 23 passes), but not unique.
- **Bucket (a).** Include a distinguishing stable element in the hash (e.g. creditor/account name or the masked full account value), and dedupe on the full key.

### S1-12 — PARTIAL (a) — Instant recognition (VI.2 step 5) is not detection
- **Spec (VI.2 step 5):** "On each upload, show within seconds: bureau detected, report date, report number, page count, and any page that is unreadable or missing — with a 'retake this page' action for exactly that page."
- **Code:** the upload route takes `bureau`, `reportDate`, `reportNumber` from the request body (consumer/UI-supplied) — nothing detects them from the file in the S1 upload path. `ReportSlot.pageCount` is documented as "unknown until [Session 2]" (`upload.ts:41`). `markPagesUnreadable` (`:184-187`) exists but nothing calls it from any detection — no readability check runs on upload. (Pass 1 extraction now detects bureau from file content via the model, but the S1 upload path does not surface detection results.)
- **Bucket (a).** Surface bureau/date/number/page-count/readability from the extraction/ingestion result on the upload slot, and wire the per-page retake action to detected unreadable pages.

### S1-13 — MISSING (a) — No guided AnnualCreditReport.com walkthrough (VI.2 step 2)
- **Spec (VI.2 step 2):** "Guided walkthrough. One short screen per step for requesting free reports from all three bureaus at AnnualCreditReport.com, ending with how to save each report as a PDF. Walkthrough content is maintained by an Administrator, verified against the live site, and date-stamped; if the last verification is older than the configured interval, the screen says so and still links to the official site. Never invent a screen, a button name, or a step."
- **Code:** no walkthrough screens exist anywhere in `app/` or `lib/onboarding/` — only mentions of AnnualCreditReport.com in wizard copy, the complete-step action item, and the pull fallback message. No admin-maintained content, no verification date-stamp, no interval check.
- **Bucket (a).** Build the walkthrough screens from the live site. Note: the "verified against the live site" step itself needs a human/admin check of AnnualCreditReport.com at authoring time and on each re-verification — that check is the only non-code input.

### S1-14 — MISSING (a) — No stuck-state help (VI.2 step 8)
- **Spec (VI.2 step 8):** "If the consumer cannot pass a bureau's identity questions or a site is unavailable, show the official alternatives for requesting reports by mail or phone, and offer a message to the case team. Report the failure honestly; never simulate success."
- **Code:** no mail/phone alternatives and no stuck-state screen or message-to-case-team offer exist in the onboarding/upload code. The only failure path is the provider-unavailable fallback message.
- **Bucket (a).** Add the stuck-state screen with the official mail/phone alternatives and a message-to-case-team action.

### S1-15 — PARTIAL (b) — Authorized report pull (test 21): no provider, no route, no recorded authorization
- **Spec (VI.2 primary path; test 21):** "A one-tap authorized pull returns report data straight into ingestion with no stored bureau password, a recorded authorization row, and the source labels of I.4. If the provider cannot verify the consumer, the flow falls through to manual upload and never simulates a result."
- **Code:** `requestReportPull` (`lib/onboarding/upload.ts:263-287`) correctly refuses without authorization, rejects bureau credentials outright, and otherwise returns `provider_unavailable` + manual fallback — the honest-failure half is DONE. But there is no provider integration, no API route that exposes a pull, and the `PullAuthorization` type is never persisted — nothing ever writes a `report_pull_authorizations` row, and the only caller of `requestReportPull` is `tests/session1.test.ts`. The success half of test 21 cannot pass.
- **Bucket (b).** Input needed: (1) choose the provider (e.g. Array, CRS Credit API, or an equivalent reseller); (2) provider API credentials and hosted-flow integration details; (3) a decision on one-time pull vs. consumer-approved standing refresh schedule.

### S1-16 — PARTIAL (a) — First Look ready / reports-missing notifications are never fired automatically
- **Spec (II.2):** "If the scan is not finished when the wizard ends, the `complete` step says the first look is being prepared and the card appears on the Command Center with a notification." (VI.2 step 9; VI.7: "First Look ready", "Reports still missing".)
- **Code:** the complete-step copy promises "you will get a message when it is ready" (`steps.ts:complete`). The event machinery exists — `fireEventNotification` handles `first_look_ready` and `reports_still_missing` (`lib/command-center/notifications.ts:524-548`) — but its only callers are the manual `POST /api/command-center/notifications` route and fixture seeding. Nothing calls it when a scan completes, and no scheduled/interval trigger exists for the missing-reports reminder. No timing instrumentation exists for the VI.1 90-second target either.
- **Bucket (a).** Auto-fire `first_look_ready` when `applyExtractionRows` produces a ready First Look, and add the configured-interval trigger for `reports_still_missing`.

### S1-17 — PARTIAL (a) — Completion handoffs are returned, never persisted; no communication-history event; no activity-log entry
- **Spec (II.6):** "On completion, write one system event to the communication history with the final profile, and fire the I.9 handoffs." (I.9: "Every handoff writes an activity-log entry naming the source record and the target record.")
- **Code:** the handoff writers exist as pure functions (`lib/onboarding/handoffs.ts`) and are returned in the step API response on completion (`app/api/onboarding/step/route.ts`), but nothing persists them — no Dispute Strategy record, no checklist record, no notification-preference record is written from them, and no `appendAuditEntry` call exists anywhere in the onboarding flow. There is **no communication-history concept anywhere in the codebase** (zero hits for "communication histor" in `lib/` and `app/`).
- **Bucket (a).** Persist the handoff outputs to their target records on completion, write the completion system event (decide where communication history lives — it does not exist yet), and log each handoff in the activity log with source/target records.

### S1-18 — PARTIAL (a) — Test 16: Identity Protection Mode exists but the onboarding flag never opens it
- **Spec (test 16):** "An onboarding session flagged `identity_theft` opens Identity Protection Mode and adds the identity-theft questions to the confirmation checklist; no block request is drafted until the § 1681c-2 elements are in hand."
- **Code:** the flag half is DONE — `detectFlags` sets `identity_theft` + `needs_human` with the FTC IdentityTheft.gov sentence, a case-manager task is created immediately, and no block request is drafted in Session 1. The mode half exists as a library — `openIdentityProtectionMode` (`lib/freeze/mode.ts:71`), `IDENTITY_THEFT_QUESTIONS`, `canDraftBlockRequest` gated on all four §1681c-2 elements, and `openModeForFlag` (`lib/freeze/engine.ts:249-275`) — but the **only** caller is `POST /api/freeze/mode` (`app/api/freeze/mode/route.ts:40`). The onboarding step route never calls it, so flagging `identity_theft` during onboarding does not itself open the mode or add the questions to any checklist.
- **Bucket (a).** Call `openModeForFlag` from the onboarding flag path (or the step route when `identity_theft` first fires), so the mode opens automatically; confirm the §7 questions reach the confirmation checklist (see also F-S4-14).

### S1-19 — PARTIAL (a) — Test 18: fields are asked once *within the wizard*; there is no cross-engine mechanism
- **Spec (test 18):** "Every consumer-entered field is asked once across all three engines."
- **Code:** wizard-internal disjointness is DONE — `STEP_PROFILE_KEYS` are disjoint across the seven steps (`lib/onboarding/profile.ts:184-200`, asserted in `tests/session1.test.ts:276-301`). But onboarding collects no identity fields at all, and nothing checks Engines 2/3 intake fields against onboarding answers — there is no shared intake registry or dedup check anywhere. The I.9 "smart intake" reuse has no implementation in the Session 1 flow.
- **Bucket (a).** Add a shared intake-field registry consulted by all three engines' intake steps so an already-collected field is reused with permission instead of re-asked. (Related: F-S4-05, S1-20.)

### S1-20 — PARTIAL (a) — Skipped wizard "opens Stage A2" is not implemented
- **Spec (II.6):** "A skipped wizard still creates the session row and opens Stage A2. Missing profile fields stay 'unknown'."
- **Code:** the session row is created and skipped steps are recorded with fields staying "unknown" (`store.ts:saveResponse`) — DONE. But no Stage A2 identity-intake/consent step is opened on skip or on completion; the wizard ends at `complete` → Command Center, and no A2 gate or intake screen is triggered from the onboarding flow.
- **Bucket (a).** Open the Stage A2 identity intake + consent step (or an explicit "identity intake pending" next action) when the wizard is skipped or completed.

### S1-21 — PARTIAL (a) — `{CLIENT_NAME}` is always "None": no caller ever supplies a client name
- **Spec (II.4):** "Name: use the first name only, once, near the top. If client_name is an email address, missing or 'None', use no name at all."
- **Code:** `buildRuntimePrompt` handles the name correctly (`model.ts:317-318, 331`), but **no caller passes `clientName`** — `StepRenderInput.clientName` is set nowhere in `app/api/onboarding/step/route.ts`, so `{CLIENT_NAME}` is always `"None"` and the model never personalizes by name, even though a first name is now collected on the contact screen (later redesign).
- **Bucket (a).** Pass the session contact's first name (when present and not an email) as `clientName` in the step route.

### S1-22 — PARTIAL (a) — Message-word cap allows 180 words when a flag sentence is present
- **Spec (II.4):** "message is 90 to 150 words in 2 or 3 short paragraphs", with one calm flag sentence added to the message on a red flag.
- **Code:** `validateStepOutput` (`lib/onboarding/model.ts`) allows up to 180 words when a flag sentence is present, on the stated rationale that the flag sentence extends the message. The two rules are in tension in the spec itself (150-word cap vs. an added sentence); the code resolves it by raising the cap rather than by shortening the step text.
- **Bucket (a).** Decide the rule explicitly — either keep the flag sentence inside the 150-word budget (shorten the step message when a flag fires) or record the 180-word allowance as an approved deviation.

---

## Session 2 — Audit (29 gaps: 28×(a), 0×(b), 1×(c))

DONE highlights: exit tests 1–4, 25 verified; §4.1 bureau/date/number recording; §4.3 PARTIAL labelling; §6.7 all seven tags; §6.8 merged-upload split (one `ReportDocument` per bureau found, so comparison runs on merged uploads — `lib/audit/extract-model.ts:484-485,577,585-587`); §6.8 all five verdicts; §7/I.4 truth states; §9 main routing (CRA / Collector / CRA+Collector); §14 deliverables E and J; §14 quality gate; VI.3 grouping + card anatomy + glossary; masking; ID stability.

### S2-01 — PARTIAL (a) — Exit test 24: non-account findings have no card
- **Spec (I.15 test 24):** "Every finding has an account card whose three plain-language lines are generated from the stored finding, and the forensic record opens from the card in one tap."
- **Code:** cards are built one per *account* (`lib/audit/cards.ts:38-41` — `buildAccountCards` maps over forensic records only). A finding with no account — personal-information (PI/AD/EM), inquiry (INQ), public-record (PR) findings — has no card. `SESSION-2-REPORT.md` itself concedes this.
- **Bucket (a).** Mint cards (or card-equivalents) for PI/AD/EM/INQ/PR findings; note this needs a product decision on whether VI.3's per-account definition or test 24's per-finding wording governs.

### S2-02 — PARTIAL (a) — §4.2: no OCR; no per-item page attribution
- **Spec (§4, check 2):** "Confirm every page is readable. Use OCR on scanned files. Never assume extracted text is the full report; re-check the source page where text is missing, misaligned, or ambiguous."
- **Code:** no OCR step anywhere (only comments stating "no OCR in Session 2", `lib/audit/types.ts:38`, `lib/audit/engine.ts:154`). Scanned files are read by the later Pass 1 model pipeline (`lib/audit/extract-model.ts`), outside the session spec but functionally covering reading PDFs/images. Separately, every extracted item is attributed to the *first readable page* (`lib/audit/extraction.ts:82` — `const page = readablePages[0]`), so "attributed to bureau and source page" holds only at bureau granularity, not per item.
- **Bucket (a).** Either add an OCR step for scanned files or formally record model-vision reading as the §4.2 mechanism, and carry a real page per item through extraction.

### S2-03 — PARTIAL (a) — §4.4: matching is creditor + last-four only, and matches are computed then discarded
- **Spec (§4, check 4):** "Match each account across bureaus by creditor name, account-number fragment, open date, and balance. Record every match and every account present on only one or two reports."
- **Code:** the match key is creditor + last four only — open date and balance are never consulted (`lib/audit/ingestion.ts:accountMatchKey`, `lib/audit/comparison.ts` grouping). The matches *are* computed (`lib/audit/ingestion.ts:139-147`) but nothing consumes them: `IngestionResult.matches` is not stored on `AuditRun`, not included in any deliverable or in the audit trail (`lib/audit/engine.ts` uses only `reports`, `bureausReceived`, `comparisonsNotRun`, `auditLabel`).
- **Bucket (a).** Match on open date + balance as well; record matches and single/two-bureau presence in the audit output. (Two accounts sharing creditor + last four would otherwise be wrongly merged; the same debt under a changed last four would never match.)

### S2-04 — PARTIAL (a) — §5: M2/XB permanent IDs are never minted; address IDs embed a positional index
- **Spec (§5):** "Assign each a permanent ID … PI/AD/EM/AC/PR/INQ/M2/XB … Never renumber, drop, or merge." M2 items are Metro 2® / data-integrity issues; XB items are cross-bureau discrepancies.
- **Code:** `extractItems` mints only PI/AD/EM/AC/PR/INQ IDs (`lib/audit/extraction.ts`). M2 and XB exist only as *tags/sections on findings* — `checks.ts` attaches `M2-STRUCT-*` tags to leads about the underlying AC item, and `comparison.ts` produces tables, never `XB-##` items — despite the comment in `lib/audit/types.ts:22` claiming M2/XB items "are created by the audit itself, in checks.ts and comparison.ts". Separately, address IDs embed the array index (key `` `${street}|${zip}|${i}` ``), so inserting an address earlier renumbers later AD IDs, contrary to "never renumber".
- **Bucket (a).** Mint `M2-##` and `XB-##` permanent IDs; make AD IDs position-independent.

### S2-05 — PARTIAL (a) — §5 per-account extraction: last-activity date and terms are not extracted
- **Spec (§5, per-account fields):** dates include "last activity (if supplied)"; other fields include "terms; creditor comments".
- **Code:** `AccountInput` (`lib/audit/types.ts:101-148`) has no `lastActivity` field and no `terms` field, and `extractItems` (`lib/audit/extraction.ts:147-175`) extracts neither. Everything else in the §5 field list is present.
- **Bucket (a).** Extract both; §6.2 date checks and any terms-based check cannot see them today.

### S2-06 — MISSING (a) — §5 Metro 2® mapping
- **Spec (§5, Metro 2® mapping):** "Map each displayed value to its Metro 2® data element by name; state a code only when the report prints it or the mapping is unambiguous, and mark every inferred code 'inferred from disclosure.'" Base Segment elements are enumerated (Portfolio Type, Account Type, Date Opened, Credit Limit, …, Consumer Account Number, K1 original-creditor segment, etc.). "Never invent field numbers, codes, or technical requirements. Quote a field number or code definition only after checking it against the current CDIA Credit Reporting Resource Guide (CRRG)."
- **Code:** no Metro 2® mapping exists anywhere (grep for "inferred from disclosure" returns nothing). The only Metro 2® handling is the §2 framing sentence repeated in `lib/audit/forensic.ts:39` and `lib/documents/drafting.ts`.
- **Bucket (a).** The by-name mapping is buildable from the spec's enumerated element list; quoting field numbers/codes needs a CRRG check first (the spec itself conditions that part, so no outside input is needed to build the by-name mapping).

### S2-07 — PARTIAL (a) — §5 exhibits: text labels only, no page crops
- **Spec (§5, Exhibits):** "For each finding, capture the source: crop the relevant region of the original report page, mark the disputed value in red, and label it [Bureau] — [Account ID] — [Finding type] — Exhibit #[n] — p.[page]. … Where the output channel cannot carry images, cite bureau, page, section, and the verbatim reported value under the same exhibit label and list the page in the enclosure set."
- **Code:** exhibit labels are produced as text in exactly the specified format (`lib/audit/checks.ts:44-46` — `exhibit()`), and the §11.4 enclosure set lists "marked report pages". But no image crop is ever produced — there is no page-image pipeline — and the page number in the label is the first readable page for every item (see S2-02), not the item's real page.
- **Bucket (a).** Needs the report page images (S3 file-store exists now) plus a crop step. The text fallback the spec permits is implemented; the primary requirement (cropped, red-marked page images) is not.

### S2-08 — PARTIAL (a) — §6.1 personal information: several checks absent
- **Spec (§6.1):** incorrect legal name or name variations not tied to the consumer · mixed-file indicators · incorrect/outdated/never-associated addresses · multiple conflicting current addresses · incorrect/outdated employer · incorrect or missing DOB · SSN mismatch or partial mismatch · consumer reported deceased · fraud-victim flag without documentation · identity-theft items not blocked after a qualifying § 1681c-2 request · identifiers that could drive file mismatching.
- **Code (`lib/audit/checks.ts:108-197`):** implemented — name variations (needs confirmation), deceased flag, fraud-victim flag, identity-theft indicator, missing DOB, multiple current addresses, never-associated address, former employer shown current.
- **Gap — not implemented:** SSN mismatch / partial mismatch (no SSN comparison across bureaus — only last-four stored, never compared); mixed-file indicators as a distinct check; incorrect legal name (the audit input carries no consumer legal name to compare against); identity-theft items not blocked after a qualifying § 1681c-2 request (no request data is consulted).
- **Bucket (a).** All are checkable from report data plus the §7 confirmation record once it exists; the legal-name comparison needs the consumer's legal name passed into the audit input.

### S2-09 — PARTIAL (a) — §6.2 account-level data integrity: many sub-checks absent
- **Spec (§6.2):** ~40 sub-checks across status-vs-history, balance/past-due, open/closed, charge-off, collections, payment history, limit/high balance, dates, responsibility/ECOA, account type, payment amount, remarks.
- **Code (`lib/audit/checks.ts:199-359`):** implemented — Current+late grid; Late+all-OK grid; Closed still updating; charged-off + all-OK grid; collection/charge-off with no DOFD; past-due > balance; past-due > 0 with payment status current; $0 balance with delinquent status; negative balance; balance > credit limit (lead only); balance on sold/transferred/paid account; balance after discharge; closed before opened; DOFD later than last payment; authorized-user + late payments; scheduled payment on closed/charged-off/collection account (lead); remarks contradicting status (narrow); dispute notation missing where remarks mention a dispute; grid entries before date opened; late marks after closure; late marks after discharge.
- **Gap — not implemented:** "Open" with history stopped years ago; payment rating inconsistent with account status; special comment contradicts status (only remarks checked); compliance condition code contradicts dispute status; derogatory status with balance > $0 and past due $0; charge-off/collection balance inconsistent with records; balance after payment; collection fees beyond the contract; placement date vs. DOFD; grid out of sequence; grid inconsistent with reported dates (beyond before-open/after-close/after-discharge); limit/high balance inconsistent with records; missing credit limit on an open revolving account; future dates; dates before the account existed (other than grid entries); closed account showing payment due / limit changes / new activity (other than dateReported); authorized user reported as liable (other than late marks); joint-vs-individual mismatches; personal liability on a business account; incorrect spousal liability; designation missing or inconsistent with account type; account-type mismatches (installment vs. revolving — only via cross-bureau comparison); payment inconsistent with loan terms; remarks contradicting DOFD or balance; charge-off ownership transfers, later payments, cancellation of debt, DOFD changing over time; collections: original-creditor identification, ownership/debt-buyer status, validation documents available; collection reported while original still open (implemented only same-bureau, `checks.ts:302-312`).
- **Bucket (a).** All are deterministic rules over fields already extracted (except terms/last-activity, see S2-05).

### S2-10 — PARTIAL (a) — §6.3 re-aging and obsolescence: DOFD compared only to the clock and across bureaus
- **Spec (§6.3):** "Compare DOFD against original-creditor records, payment history, charge-off date, placement and transfer dates, and each bureau's reported dates. Keep DOFD distinct from date of last activity, last payment, date opened by a collector, and placement date. Compute the reporting period under § 1681c … Evaluate § 1681s-2(a)(5) (furnisher duty to report the delinquency date)."
- **Code:** reporting-period computation is correct and complete (`lib/audit/dates.ts:36-73` — 7 years; charge-off/collection 7 years from DOFD + 180 days per § 1681c(c)(1); bankruptcy 10 years; judgments/liens 7 years from filed date). Implemented checks: item past its period by its own dates (`checks.ts:292-300`); DOFD moved later across bureaus (`checks.ts:409-440`); DOFD later than last payment (`checks.ts:243-250`).
- **Gap:** DOFD is never compared against payment history, charge-off date, placement/transfer dates, or the original creditor's records; DOFD is never checked against date of last activity (not extracted, S2-05) or collector open date; § 1681s-2(a)(5) is never evaluated as such.
- **Bucket (a).**

### S2-11 — PARTIAL (a) — §6.4 duplicate tradelines: flagged, never decided
- **Spec (§6.4):** "Decide whether paired entries are: the same debt · an original creditor plus a legitimate assignment · a transferred account · a sold debt · a true duplicate · separate obligations. The issue is whether the reporting creates a false impression of multiple independent debts or an inflated total balance."
- **Code:** same-bureau duplicates (same creditor + last four appearing twice) produce a lead (`lib/audit/checks.ts:361-380`); collection-while-original-open is flagged (`checks.ts:302-312`).
- **Gap:** no decision among the six §6.4 categories is ever made — the lead only says "must be checked". No cross-bureau duplicate-impression check exists.
- **Bucket (a).** The categories are decidable from ownership/status/open-date/balance fields already extracted.

### S2-12 — PARTIAL (a) — §6.5 inquiries: duplicates, promotional-as-hard, and freeze effective date not checked
- **Spec (§6.5):** leads — no application/transaction the consumer confirms · promotional/prescreen inquiry displayed as a hard inquiry · duplicates · inquiry after a fraud alert or security freeze was in place. "Frame as a request to investigate permissible purpose under § 1681b." Hard inquiries older than two years are a display issue, not a § 1681c violation.
- **Code (`lib/audit/checks.ts:382-411`):** implemented — not-authorized / not-recognized inquiries (knowledge-dependent); inquiry after a fraud alert or freeze was in place (via the `freezeOrAlertInPlace` boolean flag); old-inquiry display note (`checks.ts:424-437`, correctly producing no finding).
- **Gap:** duplicate inquiries are never checked; promotional/prescreen displayed as hard cannot arise in the structured input (single `type` per inquiry) and is not checked in the comparison layer either (comparison covers accounts only, never inquiries); the freeze/alert check uses a caller-supplied boolean and never pulls the effective date from `freeze_confirmations` as I.9 requires ("pull the effective date from `freeze_confirmations`. An unconfirmed freeze is never used as evidence").
- **Bucket (a).** Duplicate detection and inquiry-type comparison are deterministic; the freeze-date pull needs the Session 4 freeze store, which exists in-repo now.

### S2-13 — PARTIAL (a) — §6.6 public records: chapter, repeat reporting, post-discharge reporting not checked
- **Spec (§6.6):** discharged accounts reported open · balances or lates after discharge · wrong bankruptcy chapter · bankruptcy reported more than once · vacated judgment still reporting · paid lien reported unpaid · record past its reporting period · record not the consumer's.
- **Code (`lib/audit/checks.ts:413-461`):** implemented — discharged bankruptcy reported open; bankruptcy past 10 years; judgment/lien past 7 years (by filed date); vacated judgment still reporting; paid lien reported unpaid; record not the consumer's (`notMine`).
- **Gap:** wrong bankruptcy chapter is never checked — and `chapter` is not even extracted as an item (`lib/audit/extraction.ts` PR items carry kind/status/filed/discharge only; `PublicRecordInput.chapter` exists in the input type but is dropped at extraction); bankruptcy reported more than once is never checked; balances or lates after discharge on the public record itself are never checked (only account-level `dischargedDate` balance/late checks exist).
- **Bucket (a).**

### S2-14 — PARTIAL (a) — §6.8 comparison tables: compliance-condition-code row missing
- **Spec (§6.8, minimum rows):** creditor/original creditor · account number fragment · responsibility · account type · portfolio type · status · payment status/rating · balance · high credit/original amount · credit limit · past due · monthly payment · date opened · date closed · date of last payment · DOFD · date reported/updated · payment history · special comment/remarks · dispute/compliance notation · estimated removal.
- **Code (`lib/audit/comparison.ts:25-58`):** 25 fields — every listed row is present *except* the compliance condition code. `dispute_notation` is a row (line 56); `complianceConditionCode` is extracted (`lib/audit/extraction.ts`) but never compared.
- **Gap:** one minimum row absent. **Bucket (a).**

### S2-15 — PARTIAL (a) — §6.9 classification: three class/remedy values are never assigned; corrected value is never stated
- **Spec (§6.9):** Class includes "Unsupported allegation". Remedy includes "Block (§ 1681c-2)" and "Mark disputed". "Correct (state the corrected value)". "Request deletion only where the item is obsolete, not the consumer's, blocked, or cannot be verified; otherwise request correction."
- **Code (`lib/audit/classification.ts:79-168`):** the class/severity/confidence/remedy framework is implemented and the deletion rule is honoured (obsolete → Delete; everything else → Correct or Investigate/verify). But: class "Unsupported allegation" is never assigned by any branch; remedy "Block" is never assigned (identity-theft leads classify as "Potential inaccuracy requiring verification" / "Investigate/verify" — no path ever yields Block); remedy "Mark disputed" is never assigned; `correctedValue` is initialised to `null` and never set to anything else (`classification.ts:91,166`), so a "Correct" remedy never states the corrected value even when the record itself establishes it.
- **Bucket (a).**

### S2-16 — PARTIAL (a) — §6.10 per-account forensic record: multi-bureau records lose the other bureaus' findings
- **Spec (§6.10):** all 15 elements, for every account; "Every derogatory account receives its own record. Never group accounts under a shared conclusion." Elements 5–8 (conflicting information, fields requiring investigation, evidence, applicable authority) must reflect the whole account.
- **Code (`lib/audit/engine.ts:102-113`):** forensic records are built per bureau-row, then deduped by creditor + last four — but the dedupe merges only `bureausReporting` and `reportedPerBureau`. The surviving (first-bureau) record keeps only the first bureau's `conflictingInformation`, `fieldsRequiringInvestigation`, `evidence`, `authorityIds`, `overallClass`, `disputeStrategy`, and `requestedCorrectiveAction`. The comparison note is also attached only when the table's `accountPermanentId` equals that bureau's account id (`engine.ts:82-88`) — the comparison table's id is the *first* bureau's id (`lib/audit/comparison.ts:133`), so second/third-bureau rows get no comparison note. Separately, elements 10–11 ("Potential CRA violations", "Potential furnisher violations") are the same generic boilerplate for every account with findings (`lib/audit/forensic.ts:60-66`), never finding-specific.
- **Bucket (a).** Merge findings/evidence/authorities across the bureau rows during dedupe. (This defect also corrupts §14 deliverables C, D and F — see S2-22 and S2-24.)

### S2-17 — PARTIAL (a) — §8 per-use analysis: duty and remedy are not stated per use
- **Spec (§8):** "For each use, state: the conduct; the report field; the evidence; the provision; the duty it imposes; why the reporting may breach it; the remedy requested; any missing fact."
- **Code (`lib/audit/deliverables.ts:106-118`):** `LegalAnalysisRow` carries citation, summary, factualBasis, evidence, analysis, missingFacts, confidence. The analysis string is generic — it does not state the duty the provision imposes on *this* recipient for *this* conduct, and there is no remedy-requested field at all.
- **Bucket (a).** Add duty and remedy-per-use to deliverable E. (The library itself is complete — see Session 2 DONE highlights.)

### S2-18 — DIFFERENT (c) — §9: "Collection account, within 30 days of validation notice → Collector (§ 1692g)" has no path
- **Spec (§9 routing table):** "Collection account, within 30 days of validation notice | Collector | § 1692g written dispute and validation request". Companion row: "Collection account, outside the window | CRA dispute + furnisher dispute".
- **Code (`lib/audit/classification.ts:64-77`):** every collection-account finding routes to `"CRA+Collector"` (bureau letter + furnisher letter), except the single collector-conduct lead (missing dispute notation → `"Collector"` under § 1692e(8)). The 30-day validation-notice window is never evaluated at classification time — the code comment states the window "is not decidable here — the notice date is consumer knowledge captured at §7 confirmation". In practice a collection account *within* the window still gets the CRA + furnisher pair (Doc D + Doc G) and never the Collector-only § 1692g route; Doc H is reachable only via the dispute-notation lead.
- **Bucket (c)** — see "Bucket (c)" above, including the caveat that the approval record never mentions the within-30-days row specifically.

### S2-19 — PARTIAL (a) — §9: furnisher-originated errors on non-collection accounts never reach a furnisher
- **Spec (§9):** "Furnisher-originated error with documentary proof | CRA dispute first or concurrently; furnisher direct dispute where § 1022.43 applies | § 1681i + § 1022.43".
- **Code:** `recipientFor` (`lib/audit/classification.ts:64-77`) never returns `"Furnisher"` — the only recipients it returns are `"CRA"`, `"Collector"`, and `"CRA+Collector"`. A furnisher-originated error on an ordinary (non-collection) creditor account therefore routes to the CRA alone; no Doc G is ever produced for it, and the documents-page § 1022.43 check UI is shown only for `CRA+Collector` / `Furnisher` findings (`app/documents/page.tsx` review section), so the consumer is never offered the furnisher half for these items. (The furnisher-check and furnisher-address follow-ups closed the *collection-account* half of this row.)
- **Bucket (a).** Assign recipient `"Furnisher"` (or `"CRA+Furnisher"`) for furnisher-originated findings with documentary proof, and surface the § 1022.43 check for them.

### S2-20 — PARTIAL (a) — §14 deliverable A: no per-bureau account counts
- **Spec (§14 A):** totals include "findings per bureau with account counts".
- **Code (`lib/audit/deliverables.ts:133-148`):** `executiveSummary` carries `findingsPerBureau` (finding counts) and a single total `accountsExamined`, but no account count per bureau.
- **Bucket (a).**

### S2-21 — PARTIAL (a) — §14 deliverable B: no Personal Information / Addresses / Employment / Public Records / Inquiries tables, no per-section counts
- **Spec (§14 B, and V.1 Phase 1 step 9):** "Three-Bureau Comparison — one table per account (§6.8), plus Personal Information, Addresses, Employment, Public Records, and Inquiries tables, with a count per section."
- **Code:** `AuditDeliverables.comparison` (`lib/audit/types.ts`) is only `ComparisonTable[]` — account tables. No PI/AD/EM/PR/INQ comparison tables are built anywhere, and no per-section counts exist.
- **Bucket (a).** The extracted items already carry bureau + field, so the tables are buildable from stored data.

### S2-22 — PARTIAL (a) — §14 deliverable C: inherits the §6.10 multi-bureau defect (S2-16)
- **Spec (§14 C):** "Account-Level Forensic Analysis — the 15-element record for every account."
- **Code:** deliverable C is the deduped forensic records (`lib/audit/deliverables.ts`, `lib/audit/engine.ts:102-113`).
- **Gap:** same defect as S2-16 — for multi-bureau accounts, elements 5–8 reflect only the first bureau. Counted here as the deliverable instance of that defect; the fix is the same as S2-16. **Bucket (a).**

### S2-23 — PARTIAL (a) — §14 deliverable F: not ordered by impact on the consumer's goal
- **Spec (§14 F, with I.9):** "Dispute Strategy — ordered plan" and I.9 requires `goal_category` / `goal_summary` to order the strategy "by impact on the stated goal".
- **Code (`lib/audit/deliverables.ts:120-131`):** strategy rows are emitted in finding order; no goal ordering is applied (the row shape — bureau, recipient, vehicle, documents, deadline, follow-up, block flag — is otherwise complete). The forensic record's strategy text mentions the goal (`lib/audit/forensic.ts:70-72`) but the ordering is not done.
- **Bucket (a).**

### S2-24 — DIFFERENT (a) — §14 deliverable D (Discrepancy Register): non-first-bureau findings show "Unknown creditor"
- **Spec (§14 D):** "Discrepancy Register — ID | Bureau | Creditor | Acct last 4 | Finding | Tag | Evidence/Exhibit | Authority | Class | Severity | Confidence | Remedy."
- **Code (`lib/audit/deliverables.ts:88-104`):** the creditor/last-four lookup is `forensicRecords.find((r) => r.accountPermanentId === f.accountPermanentId)`, but forensic records are deduped to the *first* bureau's `accountPermanentId` (`lib/audit/engine.ts:102-113`), while findings carry per-bureau account ids. Any finding from the second or third bureau therefore falls through to `?? "Unknown creditor"` and `?? "••••"`. The same lookup is used for deliverable F strategy rows (`lib/audit/deliverables.ts:120-131`). Verified by code reading (existing tests assert only that the register length equals the finding count, not the creditor values).
- **Gap:** in a three-bureau run, two-thirds of the account findings are registered against "Unknown creditor, ••••". **Bucket (a).** Look the creditor up by creditor + last four (as the card builder already does, `lib/audit/engine.ts:114-122`) instead of by per-bureau account id.

### S2-25 — PARTIAL (a) — §14 deliverable H: one generic checklist, not per document
- **Spec (§14 H, §11.4):** "Supporting Documentation Checklist" — §11.4 requires a "Supporting-documentation checklist per document".
- **Code (`lib/audit/deliverables.ts:149-156`):** a single static six-item list for the whole audit, identical regardless of which documents or findings are involved.
- **Bucket (a).** Produce a per-document checklist.

### S2-26 — PARTIAL (a) — VI.3: card status and next date are not rendered on the card surface
- **Spec (VI.3 card anatomy):** "Status | Not started · Ready to sign · Mailed · Delivered · Response in · Corrected/Deleted · Still pending, with the next date".
- **Code:** `AccountCard.status` is typed as the literal `"Not started"` (`lib/audit/types.ts`) and is always `"Not started"` in Session 2 (correct — nothing is sent yet); there is no next-date field on the card, and the audit page renders reported / does-not-line-up / asking-for / why-it-matters lines but no status line (`app/audit/page.tsx:253-312`).
- **Bucket (a).** Render the status/next-date line on the card. Minor.

### S2-27 — PARTIAL (a) — VI.3: no re-evaluation path from a "Looks accurate" card
- **Spec (VI.3, "Looks accurate" cards):** "If the consumer says an item in this group is wrong, a confirmation card opens and the item is re-evaluated on the facts they give."
- **Code:** the audit page's cards offer only the forensic-record toggle (`app/audit/page.tsx:253-312`) — no action opens a confirmation card from a Looks-accurate card. The documents page builds confirmation sets from *findings* only, and a clean account has no findings, so no card exists for it there either.
- **Bucket (a).** Let the consumer challenge a Looks-accurate item from the card, opening a confirmation card and re-evaluating on the facts given.

### S2-28 — MISSING (a) — §14 / I.5: second-pass model review in the quality gate
- **Spec (I.5):** "Quality gate — §14 checks as code plus a second-pass model review; blocks delivery on any failure." (I.12: "Every model output that reaches a consumer or leaves the platform passes the quality gate first.")
- **Code:** the gate is code-only (`lib/audit/deliverables.ts:174-193`, `lib/documents/quality.ts`). A model call site exists (`lib/audit/model.ts:attemptAuditModelCall`) but `runAudit` calls it fire-and-forget with `void` and never consumes the result (`lib/audit/engine.ts:36-39`, `modelCalls` stays 0). The same pattern holds for documents (`lib/documents/model.ts`, `lib/documents/engine.ts:prepareConfirmationSet`).
- **Bucket (a).** Consume the second-pass model review (or decide, with S7-h, to remove the discarded hook calls). The model is configured in the live environment now (Haiku, verified 2026-11-19), so the review pass is buildable without outside input.

### S2-29 — MISSING (a) — §15 Mode D knowledge ingestion
- **Spec (§3 Mode D; §15):** reference documents uploaded (manuals, prompts, prior letters, statutes) → consolidated knowledge inventory under 14 heads (legal authority · compliance · Metro 2® technical reference · auditing methodologies · … · quality control), with conflicts stated and resolved, and an ingestion deliverable (documents fully/partially processed, authorities identified, methodologies retained, conflicts and resolutions, missing information).
- **Code:** no knowledge-ingestion module exists anywhere in `lib/` — no repository, no heads, no ingestion deliverable. (`lib/legal/authorities.ts` is the §8 library, not the §15 repository.)
- **Bucket (a).** Buildable from the spec + the model now configured; no outside input needed (reference documents themselves would come from michael later, but the ingestion pipeline does not need them to exist).

---

## Session 3 — Documents / Signing / Mailing / Tracking (27 gaps: 26×(a), 1×(b))

DONE highlights: exit tests 5, 7, 8, 9, 10, 27 verified; test 16 regression (no Doc I until all four § 1681c-2 elements in hand); §10 writing standard (approved register phrases verbatim); §11.3 Docs A/B/C/D/G/I; §12 tracking log with Summary of Progress; Corrected/Deleted only from response evidence; LetterStream refusal `PROVIDER_NOT_CONFIGURED` with manual path; §11.1 bureau addresses matching the spec exactly; VI.4 card mechanics; VI.6 open-before-sign; consumer-debt gate (2026-11-19 follow-up, approved).

### S3-01 — PARTIAL (a) — Exit test 6: the retired-claims detector covers only ~10 of the ~17 retired claims
- **Spec (I.15 test 6; §2 Retired claims):** "A letter containing any retired claim … is blocked by the quality gate." The §2 list has 17 retired claims.
- **Code (`lib/audit/legal.ts:15-33, 46-58`):** `RETIRED_CLAIMS` detects: cross-bureau mismatch as automatic violation; Metro 2® as federal law / Metro 2® deviation as FCRA violation; charge-off extinguishes the debt; charged-off account may never carry a balance; 1099-C eliminates the debt; debt invalid for lack of a signed contract; affidavit compels deletion; expired limitations bars reporting; "FCPAA"; Red Flags Rule as a CRA-dispute basis; TILA against a bureau. Plus invented-deadline patterns and a damages-sum pattern in `scanDeliverableText`.
- **Gap — retired claims with no detector pattern:** "High balance / original amount on an installment loan is prohibited"; "An inquiry is unlawful because no account was opened"; "A stale 'date reported' on a closed account is a violation"; "Every direct consumer dispute triggers § 1681s-2(b)"; "'Any access to my file beyond this dispute is an impermissible purpose'"; "A bureau must certify the accuracy of the remaining file" (as a stated statutory requirement — the letters correctly only *request* written confirmation, so the detector must match the requirement-form, not the request-form); "per violation" multipliers stated as settled law (only the damages-sum form is caught). The other test-6 limbs (unverified citation, another recipient's item, unmasked account number, full SSN, unconfirmed allegation) are fully implemented (`lib/documents/quality.ts:60-160`).
- **Bucket (a).**

### S3-02 — PARTIAL (a) — Exit test 26 / VI.4: cards are not ordered by goal impact; review screen omits "looks accurate"; answers do not regenerate documents
- **Spec (VI.4):** "Order by impact on the consumer's stated goal, then by severity." "Review screen. Before documents generate, one summary: what will be disputed, what is held, what looks accurate. One button: 'Prepare my letters'." "Changing an answer later regenerates every document that used it." (Test 26: cards show one item at a time, save each answer, pre-mark face-of-report items ready, hold "Not sure" out of every document.)
- **Code:** the one-item / save-on-tap / pre-mark / hold-out mechanics are DONE. But: `buildConfirmationCards` sorts by severity only (`lib/documents/confirmation.ts:35, 105-111`) — no goal is passed in (`prepareConfirmationSet` takes no goal) and no goal ordering exists. The review screen shows ready/held counts and the "Prepare my letters" button (`app/documents/page.tsx:595-742`) but no "looks accurate" count. `answerCard` updates only the confirmation set (`lib/documents/confirmation.ts:151-225`); already-drafted `DisputeDocument`s are never regenerated, and re-drafting rebuilds them at `version: 1` again (`lib/documents/drafting.ts: toDisputeDocument` — `version: 1` hardcoded).
- **Bucket (a).** Three requirements: goal ordering, "looks accurate" on the review screen, regeneration on answer change (with real version bumps).

### S3-03 — PARTIAL (a) — §7 confirmation checklist: only one question per finding; five specified questions are never asked
- **Spec (§7):** per AC/PR item, ask: "Is this account yours? Did you open it? Is the balance accurate? Were the reported late payments late? Has it been paid, settled, or discharged? Previously disputed? Response received? Documents available?" Plus the identity-theft questions for any "not mine" account.
- **Code (`lib/documents/confirmation.ts:44-90`):** `questionFor` picks exactly *one* question per finding, by field pattern ("Is this account yours?" / "Was this payment late?" / "Has this been paid, settled, or discharged?" / "Did you apply with this company?" / pick-the-correct-value). The identity-theft questions are implemented (`lib/documents/types.ts: IdentityTheftAnswers`).
- **Gap — never asked:** "Did you open it?" (distinct from "Is this account yours?"); "Is the balance accurate?"; "Previously disputed?"; "Response received?"; "Documents available?". A balance finding is asked "Has this been paid, settled, or discharged?" instead of whether the balance is accurate.
- **Bucket (a).**

### S3-04 — PARTIAL (a) — §11.1 mail-ready format: text layout only; no DOCX/PDF rendering; no identity-image embedding; bureau address never taken from the report
- **Spec (§11.1):** "8.5″ × 11″, print-ready, black on white, professional legal correspondence layout." "Recipient block. Use the dispute address printed on the consumer's own report when one appears; otherwise [the three bureau fallbacks]." "Enclosures — identity documents. … When the output format carries images (DOCX, PDF, HTML), embed the consumer's actual uploaded ID image at approximately 3.375″ × 2.125″ and the proof-of-address image scaled to a maximum 7.5″ width, each centered in a thin 1px border and legible in print. Never output a placeholder for these images in a final letter."
- **Code:** the text layout is faithful — banner, return block, recipient block, RE line with report number or "Unknown — please identify", SSN last-four, DOB, signature/tracking blocks, permitted blanks only (`lib/documents/drafting.ts:123-155, 182-196`; gate enforces permitted blanks, `lib/documents/quality.ts:140-150`). But: letters are plain-text bodies — there is no DOCX/PDF/HTML rendering anywhere in the repo. Identity images are *attested* by checkboxes on the review screen ("Photo ID image supplied", `app/documents/page.tsx:615-630`, with the note that bytes "are not stored server-side") — no image is ever embedded, and readiness flips to MAIL-READY on attestation alone. The bureau recipient address always comes from the hardcoded fallbacks (`lib/documents/bureau-addresses.ts`); no code reads a bureau dispute address from the report (no such field exists on `ReportDocument`).
- **Bucket (a).** The rendering/embedding work is buildable from existing code; the report-printed bureau address needs a field added to extraction.

### S3-05 — PARTIAL (a) — §11.2 standard structure: the DATA-ELEMENT REVIEW is missing
- **Spec (§11.2, section III per item):** "DATA-ELEMENT REVIEW: status · payment rating · responsibility · DOFD · balance · past due · high credit · payment amount · date reported · special comment — each 'consistent' or 'inconsistent — [reason]'. Include only elements the report shows."
- **Code (`lib/documents/drafting.ts: itemBlock`):** the item block carries Reported / Conflict / Standard / Why it requires investigation / FACTS / REQUESTED ACTION. Sections I, II, IV, V, VI, VII of the §11.2 structure are present (`buildCraLetter`, `reinvestigationSection`, `signatureAndTracking`).
- **Gap:** no DATA-ELEMENT REVIEW appears in any letter. **Bucket (a).** The per-bureau values are already in the stored finding/forensic record.

### S3-06 — DIFFERENT (a) — §11.3 Doc E (FCRA/TILA hybrid): built, but unreachable from any real audit finding
- **Spec (§11.3 E):** "Same structure as D with a cc line to each named furnisher. FCRA arguments address the bureau and furnisher; TILA arguments address only creditors and assignees … Generate only when a credit account with a creditor or assignee is in dispute."
- **Code:** the Doc E builder exists and is correct (`lib/documents/drafting.ts:400-401, 424-428` — `tila` filter, cc line, TILA-section wording; quality gate validates TILA rows against the creditor, `lib/documents/quality.ts:120-128`). But it triggers only when a finding carries a `tila-*` authority id, and `mapAuthorities` (`lib/audit/legal.ts:66-108`) never assigns any `tila-*` id to any finding. The only way Doc E is produced is a hand-built finding in a test (`tests/session3.test.ts` — "Doc E" test constructs the finding with `authorityIds: ["tila-1638", …]` manually).
- **Bucket (a).** Map TILA authorities onto findings whose facts support a TILA argument (creditor/assignee credit accounts), or record the decision not to.

### S3-07 — PARTIAL (a) — §11.3 Doc F (CFPB Complaint): builder exists but is never wired into drafting
- **Spec (§11.3 F; §12 ladder step 4):** CFPB complaint, one per company, first person, with dates; delivered as separate paste-ready blocks: Consumer Information · Company · What happened (by category: Derogatory Accounts / Public Records / Late Payments / Inquiries; each item with account, furnisher, defect, prior dispute dates from the tracking log, and the response or absence of one) · Desired resolution · Documents to attach. "State harm only as the consumer has confirmed it."
- **Code:** `buildCfpbComplaint` exists (`lib/documents/responses.ts:233-270`) and is never called anywhere (repo-wide grep: only its definition). `draftDocuments` never produces letter "F". The response audit only *proposes* `"F"` as a string (`lib/documents/responses.ts: proposedDocuments`). Two further gaps in the builder itself: "What happened" is a flat list, not grouped by the four §12 categories; and there is no one-per-company-per-matter enforcement anywhere.
- **Bucket (a).** Wire the existing builder into drafting/escalation with tracking-log dates and category grouping.

### S3-08 — DIFFERENT (a) — §11.3 Doc H (Debt Validation / Collector Dispute): the recipient address is a placeholder string
- **Spec (§11.1):** "Furnishers and collectors: the dispute address shown on the report, statement, or notice. If none is in the record, list the address as an open item — never fabricate one." (§11.3 H also requires confirming collector status and the 30-day window, and requesting the tradeline be reported as disputed under § 1692e(8).)
- **Code (`lib/documents/drafting.ts:513, 530`):** Doc H is addressed to the literal string `"Address shown on the validation notice"` — used as both the letterhead recipient address and the stored `recipientAddress`. That string is not an address and not an open item; it is printed in the letter as if it were the address. The quality gate's placeholder check only matches bracketed `[...]` text (`lib/documents/quality.ts:140-150`), so this passes the gate. The window logic itself is correct (`collectorWindow`, timely/late bodies, § 1692e(8) request).
- **Bucket (a).** Capture the collector's address from the validation notice/report/statement (or list it as an open item and hold the letter), and extend the gate to reject non-address recipient strings. (Same class of fix as the furnisher address fix, which closed the equivalent Doc G placeholder.)

### S3-09 — PARTIAL (a) — §11.3 Doc J: builder exists but is never wired into drafting
- **Spec (§11.3 J; §12 ladder steps 2–3):** "Verification-Procedure Request / Follow-Up Dispute — After a 'verified' response: § 1681i(a)(7) request (15-day response); follow-up dispute only with new evidence or an unaddressed issue identified by the response audit."
- **Code:** `buildVerificationRequest` exists (`lib/documents/responses.ts:180-230`) and is never called anywhere. `draftDocuments` never produces letter "J". The response audit only *proposes* `"J"` as a string. The 15-day request language and the new-evidence/unaddressed-issue framing are present in the builder.
- **Bucket (a).** Wire the builder into the response/escalation flow with the response audit's unaddressed issues and any new evidence — so escalation ladder steps 2–3 have an executable document.

### S3-10 — MISSING (a) — §11.3 Doc K (State Attorney General / other regulator complaint): no builder at all
- **Spec (§11.3 K):** "State Attorney General / other regulator complaint — Facts, dates, prior disputes, documents, resolution sought." (§12 ladder step 5.)
- **Code:** no K builder exists in `lib/documents/` or anywhere else; `draftDocuments` never produces letter "K"; the response audit only *proposes* `"K"` as a string. `SESSION-3-REPORT.md` claims "escalation ladder 1–6 with CFPB/AG complaint builders" — that claim is overstated: the CFPB builder exists unwired (S3-07) and no AG builder exists.
- **Bucket (a).**

### S3-11 — DIFFERENT (a) — §11.4 certified-mail package checklist: two items are marked done without existing
- **Spec (§11.4):** package checklist — signed letter · copy of photo ID · copy of proof of address · marked report pages for this recipient · supporting evidence listed in the letter · PS Form 3811 return receipt attached.
- **Code (`lib/documents/mailing.ts:53-62`, `mailChecklist`):** "Marked report pages for this recipient" is hardcoded `done: true` and "Supporting evidence listed in the letter" is hardcoded `done: true` — but no marked report pages are ever produced (see S2-07: no page crops exist) and no supporting-evidence attachment is ever verified. "PS Form 3811 return receipt attached" is honestly `done: false`.
- **Bucket (a).** Derive both flags from real artifacts (marked pages / attached evidence) instead of hardcoding them.

### S3-12 — MISSING (a) — §11.4 mailing instructions: no output
- **Spec (§11.4, Mailing instructions):** print on white paper · send copies, keep originals · keep a complete copy of every package · mail all bureau envelopes the same day · the reinvestigation period runs from the bureau's receipt, so record the delivery date · save delivery confirmations · keep all communication in writing · if no written results arrive within 35 days of confirmed delivery, proceed to §12 escalation · if an item is "verified" without substance, send Document J.
- **Code:** no mailing-instructions output exists anywhere (no text in `lib/documents/` or `app/documents/page.tsx` states these instructions; the page's manual-path copy covers only the tracking-number/mail-date recording).
- **Bucket (a).**

### S3-13 — PARTIAL (a) — §12 response audit: newly-reported / remaining-inaccuracy content is caller-supplied, never computed
- **Spec (§12, Response audit):** "(1) compare the response to the original dispute item by item; (2) list issues addressed; (3) list issues unanswered; (4) compare against the evidence supplied; (5) identify newly reported or changed information, including any DOFD or status movement; (6) identify remaining inaccuracies; (7) assess whether the investigation duties appear satisfied …; (8) state next steps. Check for a frivolous/irrelevant determination and whether its notice requirements were met."
- **Code (`lib/documents/responses.ts:53-127`, `app/api/documents/respond/route.ts`):** steps 1–4, 7, 8 and the frivolous check are implemented from the stored findings and the caller's booleans. But steps 5–6 are *inputs*: `newlyReported: string[]` and `remainingInaccuracies: string[]` are supplied by the caller (`AuditResponseInput`) and copied verbatim into the audit — no code compares a response document against the stored findings to detect a DOFD/status movement or a remaining inaccuracy. The `disputeNotation` duty is a weak proxy (`response.type !== "verified" || evidenceConsidered`) rather than evidence of the notation. `recordResponse` (`lib/documents/engine.ts`) also updates only the *first* finding's tracking row (`input.response.findingIds[0]`), not every finding the response covers.
- **Bucket (a).** Compute steps 5–6 from a response document compared against stored findings; update every covered finding's tracking row.

### S3-14 — PARTIAL (a) — §12 escalation ladder: attorney-referral triggers incomplete; steps 4–5 have no executable document
- **Spec (§12, Escalation ladder step 6):** attorney referral is flagged when the record shows: "reporting continued after documented notice and a completed reinvestigation; reinsertion without notice; a missed statutory deadline; an unblocked identity-theft item after a complete § 1681c-2 submission; documented re-aging." Step 4: CFPB complaint, one per company. Step 5: state AG complaint. "One complaint per company per matter. Every complaint requires consumer approval before submission, and no complaint is generated because an internal reminder expired."
- **Code (`lib/documents/responses.ts:112-178`, `proposeEscalation`):** the flag covers reinsertion without notice and (approximately) missed-deadline / continued-reporting cases. It does *not* cover "an unblocked identity-theft item after a complete § 1681c-2 submission" or "documented re-aging" as triggers. Steps 4–5 propose `"F"` / `"K"` as strings, but neither document can be generated (S3-07, S3-10), so the ladder cannot execute past step 3; there is no one-complaint-per-company enforcement and no complaint-approval step (nothing to approve, since no complaint is ever drafted).
- **Bucket (a).** The triggers are computable from stored findings/audits; the documents are S3-07/S3-10.

### S3-15 — MISSING (a) — §14 deliverable I (Escalation Strategy)
- **Spec (§14 I):** "Escalation Strategy — §12."
- **Code:** no consolidated escalation-strategy deliverable exists. The closest artifacts are per-finding `Escalation` rows from `proposeEscalation` and the `proposedDocuments` strings in `ResponseAudit` — neither is a strategy document, and neither is produced at audit/draft time (Session 2 correctly reported G and I as Session 3 work; Session 3 produced neither as a deliverable).
- **Bucket (a).**

### S3-16 — DIFFERENT (a) — §13 Mode A ordering: the tracking log opens at drafting, not at audit completion (step 6)
- **Spec (§13 Mode A, steps 5–7):** "5. Audit report (§14, deliverables A–F, H, J). 6. Tracking log opened, every item 'Not Started.' 7. Confirmation checklist (§7). Stop." I.8 stage A5 exit gate: "Deliverables A–F, H, J produced; one card per account; every item 'Not Started'."
- **Code:** `runAudit` (`lib/audit/engine.ts`) opens no tracking log. The log is opened inside `draftPackage` (`lib/documents/engine.ts: draftPackage` → `openTrackingLog`), i.e. *after* confirmation, at step 8. A consumer who completes the audit and the confirmation cards but never drafts has no tracking log, and no item carries a "Not Started" status anywhere until drafting.
- **Bucket (a).** Open the log in (or alongside) the audit run and carry it through drafting.

### S3-17 — MISSING (a) — §13 step 8: no regenerate-by-letter operation
- **Spec (§13, step 8):** "If the consumer names a document by letter, regenerate it from current confirmed items."
- **Code:** no route, engine function, or page control regenerates a single named document. Re-drafting re-runs the whole package (`POST /api/documents/draft`), and the rebuilt documents keep `version: 1`.
- **Bucket (a).** Minor.

### S3-18 — PARTIAL (a) — §13 / §9: no guard against repeat disputes without new information
- **Spec (§9):** "Never recommend a repeat dispute that restates an already-investigated allegation without new or relevant information — a CRA may treat it as frivolous under § 1681i(a)(3)." (§12 ladder step 3: follow-up dispute only with new evidence.)
- **Code:** `disputeRound` exists on tracking rows and is carried through updates, but nothing reads prior disputes, prior responses, or the response audit before drafting — `draftDocuments` will re-draft the same finding's letter on a fresh draft call with no new-information check. The only related control is the Doc J builder's new-evidence parameter, which is unwired (S3-09).
- **Bucket (a).**

### S3-19 — MISSING (a) — §3 Mode B (Targeted Letter): no implementation
- **Spec (§3 Mode B):** "A specific issue described in text, or the app input contract below" (CONSUMER INFORMATION / BUREAU / BUREAU ADDRESS / ISSUE-CONTRADICTION). "In Mode B use only the supplied facts. Do not add accounts, dates, or amounts that were not provided. If a fact needed for a specific allegation is absent, draft around it as a demand for investigation of the stated contradiction rather than inventing the value." Output: auto-classification stated first, then one mail-ready letter for the named recipient in the §11.2 structure, quality gate, single-envelope mailing checklist. Classification set is enumerated in §13 Mode B.
- **Code:** no Mode B entry point exists — no route, no function, no page accepts the Mode B input contract, and no classification of a free-text issue exists. The deterministic §11.2 letter builders it would reuse already exist.
- **Bucket (a).** A route + classification (keyword- or model-based; the model is configured now) + the existing builders.

### S3-20 — MISSING (a) — VI.6: draw-a-signature is not offered (typed only)
- **Spec (VI.6, step 5):** "Sign. Draw or type."
- **Code:** the page offers only a text input (`app/documents/page.tsx: signAndSend` sends `method: "typed"` hardcoded); `signDocument` accepts `method: "drawn"` (`lib/documents/signing.ts`) but nothing captures a drawn signature. `SESSION-3-REPORT.md` claims "typed/drawn signature" — that claim is overstated.
- **Bucket (a).** Minor.

### S3-21 — MISSING (a) — VI.6: no saved-signature reuse
- **Spec (VI.6, step 5):** "A saved signature may be reused only when the consumer taps to apply it to each document."
- **Code:** no saved signature is stored anywhere (no store field, no page control); every signature is typed fresh per document. `SESSION-3-REPORT.md` claims "a saved signature is reused only on an explicit per-document tap" — that claim is overstated; the feature does not exist.
- **Bucket (a).**

### S3-22 — PARTIAL (a) — VI.6: no same-day grouping of bureau packages
- **Spec (VI.6):** "All bureau packages are offered together so they mail the same day (Part III §11.4), each still signed individually."
- **Code:** each document is opened, signed, and sent individually (`app/documents/page.tsx`, `lib/documents/engine.ts: signAndSend`); there is no grouping, no same-day batch, and no check or prompt that the bureau envelopes go out together.
- **Bucket (a).** Same-day mailing is left to the consumer with no mechanism.

### S3-23 — PARTIAL (a) — VI.6: download-and-mail-yourself has a route but no page control
- **Spec (VI.6):** "The consumer may download and mail it themselves; the screen then collects the tracking number and mail date."
- **Code:** a download route exists (`app/api/documents/[id]/download/route.ts` — presigned S3 URL, only after signing + S3 archiving), and the manual path collects tracking number + mail date. But the documents page exposes no download control anywhere (no "download" affordance in `app/documents/page.tsx`); the letter body is viewable in a `<pre>` only.
- **Bucket (a).** Expose the download control on the Sign & Send screen.

### S3-24 — MISSING (a) — VI.6: no expected delivery window on the send confirmation
- **Spec (VI.6, step 7):** "Confirmation. On the same screen: tracking number, expected delivery window from the carrier, and 'We'll tell you the day it's delivered. The response clock starts then.'"
- **Code:** the confirmation message shows the tracking number only (`app/documents/page.tsx: signAndSend` — "Signed and mailed. Tracking … The response clock starts from the delivery date."). No delivery window is computed or shown (no carrier lookup; the manual path has no carrier data at all).
- **Bucket (a).** A static Certified Mail delivery-window estimate is computable from the mail date without a carrier call.

### S3-25 — PARTIAL (a) — VI.6: affidavit notarization has no page option and no "consumer step outside the platform" label
- **Spec (VI.6):** "The Affidavit of Facts closes under 28 U.S.C. § 1746 and needs no notary. If the consumer requests notarization, that is a consumer step outside the platform, labeled as such."
- **Code:** the affidavit builder supports a notary block when `notarizeAffidavit` is passed (`lib/documents/drafting.ts: buildAffidavit`; `app/api/documents/draft/route.ts` accepts the flag), but the documents page offers no notarization choice, and nothing labels notarization as a consumer step outside the platform.
- **Bucket (a).** Minor — surface the option and the label.

### S3-26 — DIFFERENT (a) — Doc H: the page promises an outside-window letter when no validation notice exists; the engine produces no letter at all
- **Spec / page copy (`app/documents/page.tsx`, review section):** "If you never received a validation notice, leave it blank: the letter then asks the collector to validate the debt and to report the account as disputed." The page comment repeats this (`collectorNoticeDates` state comment: "blank means no notice was received (the letter then takes the outside-window form)").
- **Code (`lib/documents/drafting.ts:505-510`):** when no validation-notice date is recorded for a collector finding, Doc H is *skipped* with reason "No validation-notice date is recorded, so the § 1692g 30-day window cannot be checked — no collector letter is produced." The blank date is also filtered out before the draft call (`app/documents/page.tsx: prepareLetters`).
- **Bucket (a).** Either produce the outside-window Doc H without a notice date (as the page promises and as §11.3 H's outside-window vehicle anticipates) or correct the page copy. Note the screen promises a letter the engine will not produce; a consumer with no validation notice gets no collector letter and no explanation on the letters screen (the reason exists only in the draft result's `skipped` list, which the page does not display).

### S3-27 — PARTIAL (b) — LetterStream live send: adapter built, never verified against a live account
- **Spec (I.5, I.10, §11.4, VI.6):** certified mail via LetterStream (USPS Certified Mail, Return Receipt Requested) is the channel default.
- **Code:** the adapter is fully built (`lib/documents/mailing.ts:141-178` — POST to the configured endpoint, electronic return receipt, mailed only on a provider response carrying a tracking number). With no credentials it refuses `PROVIDER_NOT_CONFIGURED` honestly. The code itself notes this path "has never run against a live LetterStream account in this repo — it is CONFIGURED_UNVERIFIED".
- **Bucket (b).** Input needed: a LetterStream account enabled for API access, plus `LETTERSTREAM_API_ID`, `LETTERSTREAM_API_KEY`, and `LETTERSTREAM_API_URL` (LetterStream issues its API documentation only with approved accounts). Then one real certified-mail submission must succeed to move the path from CONFIGURED_UNVERIFIED to verified. The manual path is the working fallback meanwhile.

---

## Session 4 — Freeze and identity protection (25 gaps: 19×(a), 6×(b))

DONE highlights: 14 agencies + 3 bureaus seeded, all contact/procedure fields UNVERIFIED, nothing invented (`lib/freeze/agencies.ts:24-144`); eligibility engine with 7 outcomes, authority attached, labelled not a legal opinion; letters A–L, all 12 Module 6 components, verified citations only, retired-claims scan; submission channel priority with unverified-channel refusal; verification gate (test 11); 20 Module 9 statuses; follow-up Day 0/1/5/10/15/30 internal reminders, never noncompliance; fraud alerts initial 1 year / extended 7 years computed in code; Identity Protection Mode with § 1681c-2 four-element gate; escalation with consumer approval required; completion rate from confirmed eligible only; 15 dedicated Engine 3 tables; exit tests 11–15 pass (59/59 with Session 5 on re-run).

### F-S4-01 — PARTIAL (b) — Module 1: 7 of the 28 specified agency fields do not exist
- **Spec (Part IV Module 1):** "For every agency, create the following database fields:" — legal entity name, DBA names, parent company, subsidiary relationships, affiliated databases, official corporate website, official consumer website, consumer disclosure portal, security freeze portal, security freeze mailing address, verified email, verified fax, verified telephone, **consumer rights documentation, applicable federal laws, applicable state laws**, online/mail/fax submission availability, identity verification requirements, supporting document requirements, expected processing timeframe, **confirmation requirements**, freeze removal procedure, temporary lift procedure, **reinstatement procedure**, last verification date, source citations, verification confidence, **manual action requirements**.
- **Code:** `SpecialtyAgency` (`lib/freeze/types.ts:104-135`) has 21 of the 28. Absent entirely: consumer rights documentation, applicable federal laws, applicable state laws, confirmation requirements, reinstatement procedure, subsidiary relationships (only `parentCompany` + `affiliatedDatabases` exist), manual action requirements.
- **Bucket (b).** The field slots are trivially addable, but every value requires official-source verification per agency. Input needed: official-source research per agency establishing each agency's rights documentation, applicable federal/state law, confirmation requirements, reinstatement procedure, subsidiaries, and manual-action requirements (same effort as F-S4-02).

### F-S4-02 — MISSING (b) — Module 1: no dynamic agency research; verification history never written
- **Spec (Module 1, "Dynamic agency research"):** "MUSE must independently research each agency using official sources… The system must detect: corporate acquisitions, name changes, mergers, discontinued consumer portals, changed freeze procedures, new submission requirements, changes in consumer rights, parent-company consolidation, duplicate agency listings. When information cannot be independently verified, display UNVERIFIED rather than inventing an answer."
- **Code:** no research function exists anywhere in `lib/freeze/`. `attemptFreezeModelCall` (`lib/freeze/model.ts:38-64`) makes one generic call whose returned text is explicitly not consumed. The `agency_verification_history` table exists (`supabase/migrations/0001_session0_foundation.sql:251`) but nothing in the repo ever writes to it. Seed data is static; no merger/duplicate detection runs.
- **Bucket (b).** Input needed: official-source verification of each of the 14 agencies' current freeze procedures, portals, addresses, emails, fax/phone numbers, plus a decision on whether model-assisted research may run against official sources. The static UNVERIFIED seeding is the correct interim state (test 13), not a deviation.

### F-S4-03 — PARTIAL (a) — Module 2: relationship map is a data summary, not a visual map
- **Spec (Module 2):** "Create a visual relationship map. Each database must have its own coverage status, even when multiple databases share one parent company."
- **Code:** own coverage status per database: DONE (`lib/freeze/relationships.ts:25-69`, `parentFreezeCoversAffiliate` false for all three pairs, test 12). But the only "map" is `relationshipMapSummary()` (`lib/freeze/relationships.ts:72-91`), a plain data summary used for the Module 16 report; `app/freeze/page.tsx` renders no map, visual or otherwise — only a per-agency parent/coverage line.
- **Bucket (a).** Render the relationship graph (nodes = agencies/databases, edges = the three `AGENCY_RELATIONSHIPS` records with `combinedProcessVerified: false`) in the Freeze Center from existing data.

### F-S4-04 — PARTIAL (a) — Module 3: no intake UI or API route; profile fields missing (SSN last-four, authorizations)
- **Spec (Module 3):** one-time secure intake collecting legal/middle/last/previous names, current/previous addresses, DOB, email, telephone, state, identity-theft flags, FTC/police report flags, selected agencies, **authorization to prepare requests** and **separate authorization to submit requests**; "Collect Social Security information only when necessary."
- **Code:** `FreezeConsumerProfile` (`lib/freeze/types.ts:137-161`) has the identity fields but **no SSN last-four field at all and no prepare/submit authorization fields**. `saveProfile` (`lib/freeze/engine.ts:282-293`) exists but is called only by the Session 5 fixture — there is **no `/api/freeze/profile` route** and no intake form on any page; the profile is supplied as raw JSON per request (`app/api/freeze/requests/route.ts:43`, `app/api/freeze/mode/route.ts:43`) and never persisted via API. Consequence: `buildFreezeLetter` (`lib/freeze/requests.ts:169`) prints the literal placeholder `"Last four of Social Security number: [last four only — full number never printed]"` instead of the consumer's actual last four.
- **Bucket (a).** Add a `ssnLastFour` field (vault-only handling, never full SSN), prepare/submit authorization fields (or a consent-capture step using the existing `consumer_authorizations` scopes), a `POST /api/freeze/profile` route, and an intake form that reuses onboarding fields (see F-S4-05).

### F-S4-05 — PARTIAL (a) — Module 3 / I.10: smart intake reuse is a caller-supplied list, not implemented
- **Spec (Module 3, "Smart intake"):** "Where information already exists in the consumer profile, request permission to reuse it. Do not unnecessarily make consumers enter the same information repeatedly." (Also I.9: "Intake fields already collected — reused with permission… The consumer never types the same field twice.")
- **Code:** `FreezeConsumerProfile.reusedFields: string[]` (`lib/freeze/types.ts:152-154`) is just a list the caller fills in. No code reads the onboarding profile/session to prefill freeze intake, and no permission-to-reuse prompt exists. The Freeze Center's synthetic profile hardcodes reuse (`app/freeze/page.tsx:60`).
- **Bucket (a).** Implement a prefill step that reads stored onboarding fields, lists them for permissioned reuse, and records the permission. (Related: S1-19, S1-20.)

### F-S4-06 — PARTIAL (b) — Module 4: state law (incl. Alabama) and the other federal provisions are never evaluated
- **Spec (Module 4):** "Research state-specific requirements based on the consumer's residence. For Alabama consumers, independently verify applicable Alabama security freeze provisions." Also: "Evaluate the following federal provisions when relevant: 15 U.S.C. § 1681a, § 1681b, § 1681c-1, § 1681c-2, § 1681g, § 1681i."
- **Code:** `assessEligibility` (`lib/freeze/eligibility.ts:60-150`) accepts `stateOfResidence` in `EligibilityInput` but **never reads it**; the only authority ever cited is `fcra-1681c-1` (bureaus) or the agency's own `legalBasis` (never `state-law` in the seed, since no specialty agency has one). No Alabama check exists anywhere (zero hits for "Alabama" in `lib/`, `app/`, `tests/session4.test.ts`). The library holds verified rows for § 1681b, § 1681g, § 1681i, § 1681c-2 (`lib/legal/authorities.ts:37-49`), but eligibility never consults them.
- **Bucket (b).** Input needed: official-source verification of each consumer state law at issue (Alabama specifically named) and, per specialty agency, whether it is a covered CRA under § 1681a. The deterministic engine structure to consume such a verified basis already exists (`legalBasis.kind === "state-law"`, `eligibility.ts:132-136`).

### F-S4-07 — PARTIAL (b) — Module 5: disclosure requests are recorded, never submitted
- **Spec (Module 5):** "Where authorized, generate and submit consumer disclosure requests."
- **Code:** `requestDisclosure` (`lib/freeze/disclosure.ts:33-51`) creates a record with date/method only; `app/api/freeze/disclosures/route.ts` ("request" action) only saves that record. There is no submission path (no channel, no destination check, no receipt capture) for a disclosure request, unlike freeze requests which have `submission.ts`.
- **Bucket (b).** A disclosure submission needs a verified disclosure portal/address per agency — the same official-source verification as F-S4-02. Input needed: verified disclosure portal or mailing address for each agency the consumer selects.

### F-S4-08 — PARTIAL (a) — Module 5: "freeze still necessary" not recorded; `noFileExists` ignored by analysis
- **Spec (Module 5):** "For each agency, record: … Whether a consumer file exists … Whether a freeze request is still necessary."
- **Code:** `DisclosureRequest` (`lib/freeze/types.ts:262-273`) has `fileExists` but **no "freeze still necessary" field**. `analyzeDisclosure` (`lib/freeze/disclosure.ts:77-103`) accepts `noFileExists` in its input (`:69`) but never uses it — the absence-of-file case is handled only by `disclosureSummary` (`:106-112`), and the API "analyze" action returns leads without recording the no-file outcome on the request.
- **Bucket (a).** Add the field, persist `noFileExists` onto the disclosure request, and record the still-necessary determination.

### F-S4-09 — PARTIAL (a) — Module 5 / I.9: disclosure leads never reach the Engine 2 discrepancy register
- **Spec (Module 5 + I.9, Engine 3 → Engine 2):** disclosure analysis surfacing unknown accounts, unrecognized addresses, etc. "creates leads in the Engine 2 discrepancy register, labeled with the specialty agency as the reporting source. They pass through §6.9 classification and §7 confirmation like any other lead."
- **Code:** `analyzeDisclosure` builds `DisclosureLead[]` (`lib/freeze/disclosure.ts:77-103`) and the disclosures API returns them — but nothing consumes them: no import of `DisclosureLead` exists outside `lib/freeze/`, and no writer adds them to the audit store's discrepancy register (`lib/audit/store.ts`, `lib/audit/deliverables.ts:87` build the register from findings only).
- **Bucket (a).** Add a writer that inserts disclosure leads into the discrepancy register with source label = specialty agency, `needsClassification: true`, UNCONFIRMED.

### F-S4-10 — PARTIAL (b) — Module 7: no online portal / secure-upload automation
- **Spec (Module 7):** "Prioritize: 1. Official online freeze portals. 2. Official secure document upload…" and "Where technically supported and authorized, automate: opening the official agency portal, selecting the request, entering approved information, uploading approved documents, completing supported submission steps, capturing confirmation numbers/receipts."
- **Code:** `SUBMISSION_CHANNEL_PRIORITY` lists the order (`lib/freeze/submission.ts:146-151`), but portal/upload channels **refuse** whenever the destination is unverified (`:100-113`) — which is always in the seed — and no automation code exists. The honest fallback (guided consumer-action path) is implemented.
- **Bucket (b).** Input needed: verified official portal/upload URLs per agency (F-S4-02) plus per-portal confirmation that automation is permitted (the spec forbids bypassing CAPTCHA/MFA/terms). The refusal behaviour is correct until then, not a deviation.

### F-S4-11 — PARTIAL (a) — Module 7: postal package is not assembled (no cover sheet, checklist, mailing instructions)
- **Spec (Module 7, "Postal submission"):** "Generate a complete mailing package. Include: customized letter, required identity documents, supporting documentation, document checklist, agency-specific cover sheet, mailing instructions. Where available, prepare certified mail or trackable delivery instructions."
- **Code:** the postal path in `submitFreezeRequest` (`lib/freeze/submission.ts:124-133`) only requires the consumer's mailing evidence (tracking/receipt) and records it. No cover sheet, document checklist, or mailing-instructions artifact is generated anywhere (grep "cover sheet" / "checklist" over `lib/freeze/`, `app/freeze/`: no package assembly; the only "checklist" hits are the §7 confirmation checklist).
- **Bucket (a).** Generate the package artifacts from the stored request + profile (letter, enclosed-documents list from `buildFreezeLetter`, agency cover sheet, certified-mail instructions) before recording the postal submission.

### F-S4-12 — PARTIAL (a) — Module 7 / I.10: submission stores a scope string, not the authorization row id
- **Spec (I.10):** "Every external transmission requires consumer authorization. Record the approval, date, time, destination, and exact documents transmitted."
- **Code:** `submitFreezeRequest` verifies a matching row via `hasTransmissionAuthorization` (`lib/freeze/submission.ts:71-88`) — good — but then stores `authorizationId: "external_submission"` (`lib/freeze/submission.ts:137`), the literal scope name, not the id of the row that authorized it. The submission record therefore cannot be traced back to its authorization row.
- **Bucket (a).** Have `hasTransmissionAuthorization` return the matching record (or look it up) and store its real `id` in `FreezeSubmission.authorizationId`.

### F-S4-13 — PARTIAL (b) — Module 8: actual legal deadlines are never calculated
- **Spec (Module 8):** "The agent must calculate actual legal deadlines using applicable law and agency procedures." (Reconciliation #11: Module 8 reminders are internal only; legal deadlines are computed from law and actual receipt dates.)
- **Code:** `buildFollowupSchedule` (`lib/freeze/followup.ts:26-44`) computes only the Day 0/1/5/10/15/30 internal reminders; no legal-deadline function exists for freezes anywhere in `lib/freeze/`. The guard half is DONE (`nextFollowupAction` always returns `noncompliant: false`, `:50-84`).
- **Bucket (b).** Input needed: the verified applicable law / agency procedure per agency (F-S4-02, F-S4-06) from which a deadline can be computed; there is no single statutory freeze deadline in the spec to compute from today.

### F-S4-14 — PARTIAL (a) — Module 10 / test 16: identity-theft questions are stored on the mode, never added to the real confirmation checklist
- **Spec (Module 10 + I.9):** the `identity_theft` flag "adds the §7 identity-theft questions to the confirmation checklist."
- **Code:** `openIdentityProtectionMode` stores `confirmationQuestions: [...IDENTITY_THEFT_QUESTIONS]` on the mode (`lib/freeze/mode.ts:99`) and the identity-protection page displays them (`app/identity-protection/page.tsx:124-130`). But no code writes them into a `ConfirmationSet` in the documents store — grep for `IDENTITY_THEFT_QUESTIONS` / `confirmationQuestions` outside `lib/freeze/` and the page finds no consumer of the questions. The Session 4 report's test-16 evidence is the mode object only; the engine log line ("The §7 identity-theft questions were added to the confirmation checklist", `lib/freeze/engine.ts:276`) asserts something the code does not do.
- **Bucket (a).** When a mode opens, append the six questions as cards to the consumer's open confirmation set (or create one), so they are actually answered and recorded like other §7 answers. (Related: S1-18.)

### F-S4-15 — PARTIAL (a) — Module 11: complaint "consumer details" is just the consumer id
- **Spec (Module 11):** complaint drafts containing "Agency name, Consumer details, Chronological events, Request date, Submission evidence, Agency response, Applicable legal authority, Description of unresolved issue, Requested resolution, Supporting documentation."
- **Code:** `draftFreezeComplaint` (`lib/freeze/escalation.ts:110-145`) includes everything except real consumer details: it prints `Consumer: ${input.consumerId}` — a bare internal id, no name/address. All other listed contents are present.
- **Bucket (a).** Pass the freeze consumer profile into the draft and render name, address, and contact details (first-person, as with freeze letters).

### F-S4-16 — DIFFERENT (a) — Module 12: a lift/removal is recorded as active/removed on consumer approval alone, with no agency confirmation
- **Spec (Module 12):** "Require specific consumer approval before any change to an existing restriction. Where supported, use the agency's official authentication and PIN procedures. Never assume the AI can directly lift or remove a freeze." (Also I.4: never claim a freeze was implemented/lifted without evidence; Module 15: never claim a freeze was implemented without evidence.)
- **Code:** `requestLift` (`lib/freeze/management.ts:58-98`) returns `status: "active"` for a temporary lift and `"removed"` for a permanent removal as soon as `consequencesAcknowledged` and `approvedAt` are present. `confirmationNumber` is optional (`?: string | null`), and no agency evidence is required. The lifts API (`app/api/freeze/lifts/route.ts:47-70`) saves the result directly. This is the freeze-side equivalent of what test 11 forbids for confirmation — a lift is asserted without stored evidence.
- **Bucket (a).** Require agency confirmation evidence (confirmation number + source, or the consumer's recorded confirmation from the agency's own channel) before a lift leaves "requested", mirroring `confirmFreeze`; record PIN-procedure use where the agency supports it. No outside input needed for the code change; live agency confirmation itself comes from the consumer/agency.

### F-S4-17 — PARTIAL (a) — Module 12: management-center features exist as APIs only, not in the UI
- **Spec (Module 12):** "Allow consumers to: view confirmed freezes, view pending requests, download confirmation letters, view agency contact information, view submission history, request temporary lifts, request permanent removal, request a new freeze, update contact information, upload new agency correspondence, request assistance with a denied freeze."
- **Code:** the underlying pieces exist — lifts API (`app/api/freeze/lifts/route.ts`), report API, requests API, confirmation recording — but `app/freeze/page.tsx` (288 lines) offers only: load directory, check eligibility, generate request (template A only), submit-by-consumer-action, record confirmation, view text report. It has **no** lift/removal form, no confirmation-letter download, no agency contact display (contacts are UNVERIFIED and not shown at all), no submission history view, no contact-info update, no correspondence upload, no denied-freeze assistance flow.
- **Bucket (a).** Build the management UI on the existing APIs (lifts, report, confirmations).

### F-S4-18 — PARTIAL (a) — Module 13: dashboard counts are computed but not displayed on the Freeze Center
- **Spec (Module 13, "Main dashboard"):** "Display: TOTAL AGENCIES: 14, FREEZES CONFIRMED: Actual verified count, REQUESTS SUBMITTED: Actual submitted count, AWAITING RESPONSE: Actual pending count, MANUAL ACTIONS: Outstanding consumer actions, COMPLETION RATE: Based only on confirmed eligible freezes."
- **Code:** `computeFreezeDashboard` (`lib/freeze/dashboard.ts:45-66`) computes all six from stored records. But `app/freeze/page.tsx` renders **no counts header at all** — no totals, no confirmed count, no completion rate. The counts surface only on the Command Center protection summary (`app/command-center/page.tsx`, "Protection" section).
- **Bucket (a).** Render the six computed counts at the top of the Freeze Center from `computeFreezeDashboard` / the report API.

### F-S4-19 — DIFFERENT (a) — Module 13 / I.14 #14: "TOTAL AGENCIES" is 17, not 14
- **Spec (Module 13):** "TOTAL AGENCIES: 14". (Reconciliation #14: "Show 14 as the initial supported set; show the live verified count beside it when research changes the set.")
- **Code:** `computeFreezeDashboard` sets `totalAgencies: ALL_AGENCIES.length` (= 17: 14 specialty + 3 bureaus) and `initialSupportedSet: 14` (`lib/freeze/dashboard.ts:57-58`). The Command Center displays only `totalAgencies` — "Total agencies: 17" (`app/command-center/page.tsx`, Protection section) — the 14 is never shown beside it on either page. The Session 5 report records this as a deliberate choice ("Total agencies is the whole directory… 17"), but **no record of michael approving the change was found** in either session report or in code comments.
- **Bucket (a).** Display "Total agencies: 14" (initial supported set) with the live directory count beside it when research changes the set, per reconciliation #14 — or obtain and record michael's approval for 17.

### F-S4-20 — PARTIAL (a) — Module 13: agency cards lack most specified fields
- **Spec (Module 13, "Agency cards"):** every card should display company name, logo (where authorized), parent organization, consumer disclosure status, freeze eligibility, request status, submission date, confirmation date, confirmation number, next action, direct official website, direct official freeze portal (when verified).
- **Code:** `app/freeze/page.tsx:223-262` shows name, parent, coverage status, freeze procedure, unverified-field count, eligibility outcome, request status/destination. Missing: logo, disclosure status, submission date, confirmation date, confirmation number, next action, website/portal links. (Website/portal links are correctly withheld while UNVERIFIED; the other fields are computable from stored records — `AgencyDashboardRow` in `lib/freeze/dashboard.ts:24-38` already carries `submittedAt`, `confirmedAt`, `confirmationNumber`, `nextAction` — but the page builds its own thin `Agency` view from the agencies API and never fetches rows.)
- **Bucket (a).** Render cards from `buildFreezeRows`-style rows (as the Command Center assembler does, `lib/command-center/assemble.ts:48-81`) instead of the thin directory view.

### F-S4-21 — PARTIAL (a) — Module 13: filters — logic supports all 7, UI exposes 3, two of them identical
- **Spec (Module 13, "Filters"):** allow filtering by confirmed, pending, submitted, denied, requires documentation, manual action required, no verified freeze process (7 filters).
- **Code:** `filterAgencyRows` (`lib/freeze/dashboard.ts:69-100`) implements all 7. But `app/freeze/page.tsx:88-91, 222` offers only All / Manual action required / No verified freeze procedure — and "manual" and "no-procedure" use the **identical predicate** (`a.freezeProcedure === "unverified" || a.freezeProcedure === "none"`), so the two buttons are duplicates, not the specified filters.
- **Bucket (a).** Wire all seven `filterAgencyRows` filters into the Freeze Center UI.

### F-S4-22 — PARTIAL (a) — Module 13: completion report is plain text, not a downloadable PDF
- **Spec (Module 13, "Consumer report"):** "Generate a downloadable PDF report. Include all 14 agencies, the consumer's selections, eligibility findings, submissions, confirmation records, and outstanding actions. Clearly separate confirmed results from unresolved matters."
- **Code:** `buildCompletionReport` (`lib/freeze/report.ts:24-89`) builds a complete text report (per-agency status, counts, confirmed vs unresolved separated) and the Freeze Center shows it in a `<pre>` block (`app/freeze/page.tsx:189-200`, "View completion report"). No PDF generation or download exists.
- **Bucket (a).** Render the existing report content as a downloadable PDF (the repo has document-rendering patterns from Engine 2 to reuse).

### F-S4-23 — PARTIAL (a) — Module 14: `freeze_activity_logs`, `freeze_credentials_vault`, `freeze_completion_reports` are never written
- **Spec (Module 14 / I.6):** the 15 dedicated tables, including `freeze_activity_logs` and `freeze_credentials_vault`; Module 16 completion reports stored in the shared document store.
- **Code:** tables exist (migration 0001; `freeze_completion_reports` added in 0005). But `lib/freeze/store.ts` header states it plainly: "`freeze_activity_logs`, `freeze_credentials_vault`, and `freeze_completion_reports` are NOT written: the engine's activity log goes to the shared activity_log table…, the vault holds references only and no live encryption has run, and completion reports are generated on read from stored records." The engine's own `activityLog` (`lib/freeze/engine.ts:48-56`) is a separate in-memory hash-chained list, not the `freeze_activity_logs` table.
- **Bucket (a).** Mirror the engine activity log into `freeze_activity_logs`, persist generated completion reports (or record them in the document store per the Integration Notes), and implement vault storage for PIN/credential references with encryption before any credential is stored. (Depends on S0-02 vault.)

### F-S4-24 — PARTIAL (a) — Module 16: three of the 14 deliverables have no stored deliverable
- **Spec (Module 16):** 14 deliverables — 1. Agency directory. 2. Agency Relationship and Coverage Report. 3. Consumer Identity Intake Record. 4. Consumer Authorization Record. 5. Agency Eligibility Assessment. 6. Consumer Disclosure Requests. 7. Individualized Security Freeze Letters. 8. Identity Verification Document Checklist. 9. Submission Records. 10. Mailing and Delivery Evidence. 11. Agency Confirmation Documents. 12. Follow-Up Correspondence. 13. Regulatory Complaint Drafts. 14. Final Security Freeze Completion Report.
- **Code:** present as stored records: 1 (agencies API), 3 (profile — in-memory only, see F-S4-04), 4 (consent ledger), 5 (assessments), 6 (disclosure requests), 7 (freeze requests), 9 (submissions), 10 (receipts), 11 (confirmations), 13 (complaints), 14 (completion report text). Missing as deliverables: **2** — `relationshipMapSummary()` (`lib/freeze/relationships.ts:72-91`) is computed on demand, never stored or listed in Documents; **8** — no identity-verification document checklist object exists (letters list enclosed documents inline only); **12** — follow-ups are reminder records (`FreezeFollowup`), not correspondence — templates D/E exist as generatable letters but the follow-up engine never generates or stores them as follow-up correspondence.
- **Bucket (a).** Store the relationship/coverage report, generate the Module 6 identity-document checklist as a deliverable (I.9 notes `documents_ready` should prefill it), and have the follow-up engine generate/store template D/E letters when a follow-up fires.

### F-S4-25 — MISSING (a) — I.9 Engine 2 → Engine 3: no Track B / disclosure offer
- **Spec (I.9, Engine 2 → Engine 3):** "Accounts the consumer confirms are not theirs, mixed-file indicators (§6.1), or unrecognized inquiries: offer Track B and disclosure retrieval (Module 5). Offer only; the consumer chooses."
- **Code:** no offer exists. The only "Track B" mentions are a glossary line (`lib/audit/cards.ts:31`, "Track B freezes are a Session 4 feature") and engine comments. No code path triggers on a confirmed not-mine account, a mixed-file indicator, or an unrecognized inquiry to offer Track B or disclosure retrieval, and no such offer appears on any page.
- **Bucket (a).** Add the offer at confirmation time (when a confirmation card is answered "not mine" / an inquiry "unrecognized") and record the consumer's accept/decline choice.

---

## Session 5 — Command Center and notifications (13 gaps: 12×(a), 1×(b))

DONE highlights: Next Best Action exactly one primary action, VI.5 order 1–9, each with what / how-long / why in one sentence each, state 9 real with computed next date or "no dates are scheduled" (`lib/command-center/orchestrator.ts:159-353`); layout order matches I.11; all 15 VI.7 events have three-sentence builders, previews ≤ 20 words, one link, no creditor/agency names in previews; evidence-gated announcements; dedupe one message per event key; text only with recorded express consent, STOP revokes immediately, per-channel gates, attempts recorded honestly; deadline reminders state the computed date and never allege noncompliance (test 30); quiet hours respected in the consumer's time zone; exit tests 28–30 pass.

### F-S5-01 — PARTIAL (a) — I.11: findings by class and severity are computed but never displayed
- **Spec (I.11, Command Center / Enforcement):** "findings by class and severity" among the displayed counts.
- **Code:** `buildEnforcementSummary` computes `findingsByClass` and `findingsBySeverity` (`lib/command-center/orchestrator.ts:358-381`), and `EnforcementSummary` carries them (`lib/command-center/types.ts:52-53`) — but `app/command-center/page.tsx` ("Enforcement" section) renders only documents ready, packages mailed, responses received, corrected/deleted, pending, past deadline, next deadline. Class/severity breakdowns appear nowhere on the page.
- **Bucket (a).** Render the two breakdowns from the already-computed summary.

### F-S5-02 — PARTIAL (a) — I.11 / VI.3: Command Center shows account-card counts, not the account cards
- **Spec (I.11, layout order):** "(2) what was found, as account cards grouped 'Being disputed', 'Needs your answer', 'Looks accurate'."
- **Code:** `buildDashboard` returns only counts (`beingDisputed`, `needsYourAnswer`, `looksAccurate`, `lib/command-center/orchestrator.ts:478-486`); the page renders the three numbers plus a link "See the account cards" to `/audit` (`app/command-center/page.tsx:214-229`). The cards themselves live on the audit page, not on the Command Center.
- **Bucket (a).** Render the grouped cards (from the latest audit run's `run.cards`, already in the orchestrator input) on the Command Center, or record a decision that counts-plus-link satisfies I.11.

### F-S5-03 — PARTIAL (a) — I.11: no unified navigation
- **Spec (I.11, "Navigation"):** "Command Center · Onboarding · Reports & Audit · Disputes · Tracking · Freeze Center · Identity Protection · Regulatory Center · Documents · Messages · Consents & Settings."
- **Code:** `app/layout.tsx` is a bare shell with no navigation at all. Pages link to each other individually; there is no shared nav, and no routes exist for Tracking (as its own view), Regulatory Center, Messages, or Consents & Settings as Command Center destinations.
- **Bucket (a).** Add the shared navigation component across consumer pages. (Regulatory Center / Messages routes are Session 6–7 scope; the nav itself is Session 5 scope.)

### F-S5-04 — PARTIAL (a) — VI.7: notification validator has no DOB check and misses bare 9-digit SSNs; `fireEventNotification` never supplies forbidden values
- **Spec (VI.7, "Rules"):** "No SSN, account number, date of birth, or document content in any notification."
- **Code:** `validateNotificationContent` (`lib/command-center/notifications.ts:117-153`) checks an SSN pattern (`\d{3}-\d{2}-\d{4}` or space-separated, `:115`) and caller-supplied `forbiddenValues`. Gaps: (1) no date-of-birth pattern check at all — the header comment (`notifications.ts:10`) claims DOB protection, but only `forbiddenValues` could catch it; (2) the SSN pattern misses a bare 9-digit string; (3) `fireEventNotification` (`:536-724`) never passes `forbiddenValues` — its internal `fire()` passes only `privateNames` — so the identifier check is dead code on the real event path. Mitigation in practice: the builders never interpolate identifiers by construction, except `response_received` / `case_team_message`, which pass stored free text (`audit.nextSteps[0]`, `task.reason`) through `oneSentence` unchecked against any identifier list.
- **Bucket (a).** Add a DOB-pattern check and bare-SSN check to the validator, and have `fireEventNotification` supply the consumer's known identifier values (DOB, account last-fours on file) as `forbiddenValues` for every event.

### F-S5-05 — PARTIAL (a) — VI.7: no inbound STOP webhook — STOP works only as a manual API action
- **Spec (VI.7 + test 29):** "Text messages require recorded express consent and honor STOP immediately (47 U.S.C. § 227)… A STOP reply ends text messages immediately."
- **Code:** revocation itself is DONE: `handleStopReply` (`lib/command-center/preferences.ts:118-135`) revokes immediately and later texts are `blocked_stop` (`lib/command-center/notifications.ts:388-392`). But the only trigger is a manual `POST /api/command-center/preferences { action: "stop" }` (`app/api/command-center/preferences/route.ts:64`). No Twilio inbound webhook route exists to receive an actual STOP reply from a consumer's phone, so a real STOP text would not revoke anything until someone calls the API by hand.
- **Bucket (a).** Add an inbound SMS webhook endpoint that calls `handleStopReply` on STOP/UNSUBSCRIBE keywords. (Live receipt additionally needs the webhook URL configured in the Twilio console — an external step, not the code.)

### F-S5-06 — PARTIAL (a) — VI.7: email carries no unsubscribe link; no essential vs non-essential distinction
- **Spec (VI.7):** "Email carries an unsubscribe for non-essential messages."
- **Code:** `unsubscribeEmail` exists and later email attempts are `blocked_unsubscribed_email` (`lib/command-center/preferences.ts:137-154`, `lib/command-center/notifications.ts:416-419`). But the sent email body (`notifications.ts:449-457`) contains no unsubscribe link or instruction, and there is no essential/non-essential classification — unsubscribing blocks **all** email attempts, including deadline reminders the spec treats as essential-adjacent.
- **Bucket (a).** Add an unsubscribe link (pointing at the existing preferences action) to email bodies and mark which events are non-essential for the unsubscribe gate.

### F-S5-07 — PARTIAL (a) — VI.7: quiet-hours check is hour-precision only
- **Spec (VI.7):** "Quiet hours respected in the consumer's time zone."
- **Code:** `isQuietHours` (`lib/command-center/preferences.ts:155-180`) parses only the hour part of `quietHoursStart`/`quietHoursEnd` (`Number(prefs.quietHoursStart.split(":")[0])`). A consumer setting 21:30–08:00 gets 21:00–08:00. (The `Intl` hour handling itself is correct, including the 24 → 0 wrap.)
- **Bucket (a).** Compare full HH:MM against the consumer-local HH:MM.

### F-S5-08 — PARTIAL (a) — VI.7: digest and quiet-hours queues are never delivered
- **Spec (VI.7):** "A digest option replaces individual messages." / "Quiet hours respected in the consumer's time zone."
- **Code:** with digest on, text/email attempts are recorded `queued_digest` (`lib/command-center/notifications.ts:383-385, 418-420`); in quiet hours, `queued_quiet_hours` (`:394-396, 424-426`). No digest assembly, no flush job, no cron, and no redelivery path exists anywhere in the repo (grep `queued_digest` / `queued_quiet_hours`: only the two write sites). A queued message therefore never reaches the consumer — the digest "replaces" individual messages with nothing.
- **Bucket (a).** Add a digest builder + scheduled flush (after quiet hours end / daily digest send) that converts queued records into real sends through the existing provider paths.

### F-S5-09 — PARTIAL (a) — I.9: onboarding goal does not set Command Center priorities
- **Spec (I.9, Onboarding → shared intake):** "`goal_category`, `goal_summary`, `target_timeline` — Orders the Dispute Strategy (deliverable F) by impact on the stated goal; sets command-center priorities."
- **Code:** `disputeStrategyOrder` exists (`lib/onboarding/handoffs.ts:60-76`) for the Dispute Strategy half. But `selectNextAction` (`lib/command-center/orchestrator.ts:159-353`) never reads `goal_category` / `goal_summary` / `target_timeline` — the VI.5 1–9 order is fixed and goal-blind. The VI.5 fixed order and the I.9 "sets command-center priorities" line are in tension; the code follows VI.5 and drops the I.9 half.
- **Bucket (a).** Decide and implement: either use the goal to break ties / order items within a VI.5 state (e.g. which confirmation card or freeze is surfaced first), or record that VI.5's fixed order governs and I.9's phrase is satisfied by the Dispute Strategy ordering.

### F-S5-10 — DIFFERENT (a) — VI.5 state 5 vs state 8: freeze approvals are state 8, and "portal step" is folded into manual action
- **Spec (VI.5):** "5. A freeze step requiring the consumer: identity verification, a portal step, an approval." / "8. A consent or approval awaiting a decision."
- **Code:** `selectNextAction` treats a freeze approval (`AWAITING_CONSUMER_APPROVAL` or `REQUEST_DRAFTED`) as state 8, not state 5 (`lib/command-center/orchestrator.ts:320-338`), and state 5 covers only `MANUAL_ACTION_REQUIRED` + due follow-ups (`:274-293`). The Session 5 report records this split as a deliberate design decision, but **no record of michael approving it was found** in the session report or code comments.
- **Bucket (a).** Either move freeze approvals into state 5 per VI.5 (keeping state 8 for non-freeze consents), or obtain and record michael's approval for the current split.

### F-S5-11 — PARTIAL (b) — VI.5 state 5: "a portal step" can never occur — no verified portals exist
- **Spec (VI.5 state 5):** "A freeze step requiring the consumer: identity verification, a portal step, an approval."
- **Code:** state 5 fires on `MANUAL_ACTION_REQUIRED` requests and due follow-ups (`lib/command-center/orchestrator.ts:274-293`). There is no "portal step" signal anywhere: no agency has a verified portal (F-S4-02), no portal-step record type exists, and the guided consumer-action steps are generic.
- **Bucket (b).** Input needed: verified official portals per agency (F-S4-02); then a portal-step state can be represented and surfaced as state 5.

### F-S5-12 — PARTIAL (a) — VI.5 state 8: only freeze approvals are surfaced, not other awaiting consents
- **Spec (VI.5 state 8):** "A consent or approval awaiting a decision."
- **Code:** state 8 checks only `freezeRequests` with status `AWAITING_CONSUMER_APPROVAL` or `REQUEST_DRAFTED` (`lib/command-center/orchestrator.ts:320-338`). Other awaiting decisions — a regulatory complaint draft awaiting approval (`FreezeComplaint.status === "draft"`, `lib/freeze/escalation.ts`), a disclosure retrieval awaiting the consumer's choice, a lift/removal awaiting approval — are never surfaced as the next best action.
- **Bucket (a).** Extend state 8 to scan complaint drafts, pending disclosure decisions, and pending lift/removal approvals.

### F-S5-13 — DIFFERENT (a) — VI.7: "response window closing" fires only inside an unstated 0–7 day window
- **Spec (VI.7):** event "Response window closing" — "Experian's response window ends around [computed date]. Watch your mail and upload anything you receive." No window is defined; the event is event-driven.
- **Code:** `fireEventNotification` (`lib/command-center/notifications.ts`, `response_window_closing` branch) refuses unless the computed deadline is 0–7 days away (`daysLeft < 0 || daysLeft > 7` → "The response window is not closing"). A window closing in 8+ days therefore never notifies, and the 7-day threshold appears nowhere in the spec. The choice is reasonable but unstated.
- **Bucket (a).** Confirm the 7-day window as the intended definition of "closing" (or pick another) and record it, or remove the gate so the event fires whenever a deadline is recorded and upcoming.

---

## Session 6 — Staff console (22 gaps: 21×(a), 1×(b))

DONE highlights: all 7 queues built with rows carrying age, SLA, goal, deadline, assignee (`lib/staff/queues.ts`); review actions Release / Return-to-drafting (reason required) / Hold / Request-consumer-input; rejection returns document to drafting with reason stored; case view with journey position on both tracks, every document with version + review state, every freeze with confirmation evidence; compliance view (gate failures, retired-claims hits, consent-ledger audit, notification log); admin view (legal authority add/verify/date-stamp/retire, fixture runner over all 16 manifests, roles/permissions matrix); release gate enforced at the mailing boundary (`signAndSend` → `assertCanLeaveDocument`, `lib/documents/engine.ts:215`); masked identifiers by default with logged, role-restricted unmasking; capability matrix I.7; exit tests 31–32 pass.

### S6-5 — PARTIAL (a) — Escalation-ready queue: past-deadline rows carry no §12 ladder step
- **Spec (VII.1):** "Escalation-ready — items past a computed statutory date, with the §12 ladder step proposed."
- **Code:** `lib/staff/queues.ts` `buildEscalationReady` has two sources. Stored escalations carry `esc.step` and satisfy the spec. The second source — tracking rows past `responseDeadline` — does not propose any step; its detail literally says "§12 ladder step proposed by the stored escalation, if any" (past-deadline branch). Worse, no escalation is ever created when a deadline passes silently: `proposeEscalation` is called only from `recordResponse` (`lib/documents/engine.ts:328`), i.e. only when a response (or an explicit `no_response` record) arrives. A bureau that simply never responds produces a queue row with no proposed step.
- **Bucket (a).** Compute/propose the §12 ladder step in code for past-deadline rows (from the tracking row + response history), and create the escalation when the deadline passes, not only when a response is recorded.

### S6-9 — PARTIAL (a) — Queues are not per-role work lists, and rows are not prioritized
- **Spec (VII.1):** "One prioritized work list per role, each row linking to the record".
- **Code:** `app/api/staff/queues/route.ts` returns `buildQueues()` unfiltered to every staff role; a case manager sees the same seven queues as a compliance reviewer or administrator. `buildQueues` (`lib/staff/queues.ts`) returns rows in store-insertion order — no sort by SLA breach, age, or severity. Each row does link to its record (`itemKey`) and carries age/SLA/goal/deadline/assignee, which is DONE.
- **Bucket (a).** Filter/order the queues per role (at minimum: hide release actions a role cannot perform) and sort rows by SLA breach, then age.

### S6-10 — PARTIAL (a) — Review screen has no "statement under the cursor" behaviour
- **Spec (VII.2):** "Side by side: the document on the left; on the right, for the statement under the cursor, its source — the exhibit crop …, the consumer-confirmed fact with its timestamp, and the legal authority row with its verification date."
- **Code:** the library side is DONE — `buildReviewScreen` (`lib/staff/review.ts:31-104`) builds one statement per finding (reported value, conflict, remedy, confirmation, one per cited authority), each with exhibit, reported value, confirmation + timestamp, citation + verification date. But the UI (`app/staff/page.tsx`, review tab) renders `bodyLines` and `statements` as two JSON dumps in a grid; there is no cursor/hover/click linkage between a line in the letter and its source statement. Test 32's assertions pass, so the data is all present — the specified interaction is not.
- **Bucket (a).** Wire line selection in the review tab so clicking/hovering a letter line highlights the matching statement(s) on the right.

### S6-12 — DIFFERENT (a) — The "assign" action is not logged, despite the route claiming every decision is
- **Spec (VII.2):** "Every action is logged with reviewer ID and time."
- **Code:** `assignItem` (`lib/staff/store.ts`) writes the assignment map (and mirrors to Supabase) but calls no `logStaffActivity`. The decisions route (`app/api/staff/decisions/route.ts`, header comment) claims "Every decision is logged with the reviewer's ID" — false for `assign`. All other actions (`releaseItem`, `rejectItem`, `holdItem`, `markLegalReviewRequired`, `recordCorrection`, `requestConsumerInput`, `resolveNeedsHumanTask`, `markDocumentRedrafted`, `setTwoPersonRelease`) do log.
- **Bucket (a).** Log the assignment in `assignItem` (actor, itemKey, assignee, time).

### S6-13 — DIFFERENT (a) — A "correction" corrects nothing and a "re-draft" re-drafts nothing
- **Spec (VII.2):** "Staff do not free-edit legal text; a correction is made at the fact, finding, or authority, and the document regenerates."
- **Code:** `recordCorrection` (`lib/staff/release.ts:431-459`) only writes a log entry and sets the document review state to `in_drafting`; it updates no finding, fact, or authority record and calls no regeneration. `markDocumentRedrafted` (`lib/staff/release.ts:314-345`) only flips the review state back to `awaiting_review`. The document body is byte-identical throughout: after reject → "re-draft" → release, `signAndSend` mails the same body that was rejected for "Paragraph 2 names the wrong account." (The session 6 test for this path asserts state + reason only, never body content.) The log line even claims "The document regenerates from the corrected record" — no code does that.
- **Related unenforced invariant:** the `release.ts` header says "A release covers one document version only", and `releaseItem` stores `documentVersion`, but `checkReleaseGateForDocument` never compares the stored release version to the document's current version. Currently unreachable (no code path bumps a document's version in place), but the invariant is comment-only.
- **Bucket (a).** Make `recordCorrection` apply the corrected value to the underlying finding/fact/authority record, and make the re-draft step regenerate the document body from the corrected record (new version), with the release gate comparing versions. **This is the single most consequential gap in the audit** (see "Prioritized bucket-(a) list").

### S6-16 — PARTIAL (a) — Case-view account cards do not expand the forensic record
- **Spec (VII.3):** "account cards with the forensic record expanded".
- **Code:** `buildCaseView` (`lib/staff/cases.ts:74-79`) maps each card to `{id, title, group, findingCount}` only — no findings, no field/value detail, no exhibit, no classification. The underlying data exists in the audit run (`run.findings`, `run.items`) but is not surfaced.
- **Bucket (a).** Include per-card findings with field, reported value, class, and exhibit reference.

### S6-17 — PARTIAL (a) — Case-view tracking log omits progress notes
- **Spec (VII.3):** "tracking log with progress notes".
- **Code:** `buildCaseView` (`lib/staff/cases.ts:80-87`) maps tracking rows to `{findingId, status, responseDeadline, trackingNumber}` only. Progress notes exist on the tracking rows (`lib/documents/types.ts`, `progressNotes`) but are dropped.
- **Bucket (a).** Include the progress notes (with timestamps) per tracking row.

### S6-19 — PARTIAL (a) — Case-view mailings show no receipt
- **Spec (VII.3):** "every mailing and receipt".
- **Code:** `buildCaseView` (`lib/staff/cases.ts:93-95`) maps mailings to `{documentId, trackingNumber, mailDate}` only. No receipt artifact (provider response, delivery confirmation) is stored on the document or surfaced; with LetterStream unconfigured there is no provider receipt to show, and manual mailing records no receipt either.
- **Bucket (a).** Surface the stored receipt where one exists; record a receipt artifact at mailing time (provider response or manual-mailing confirmation) so there is something to show.

### S6-21 — PARTIAL (a) — Case-view consent ledger omits freeze-submission authorizations
- **Spec (VII.3):** "consent ledger".
- **Code:** `buildCaseView` (`lib/staff/cases.ts:103-115`) builds `consentRecords` from mailing authorizations only. The code comment claims "freeze-submission authorization references" are included — they are not; only `mailing_dispute_package` rows are built. `listFreezeSubmissions` holds `authorizationId` values that are never joined here.
- **Bucket (a).** Add freeze-submission (and any other recorded) authorization rows to `consentRecords`.

### S6-22 — MISSING (a) — No message thread in the case view
- **Spec (VII.3):** case view includes "message thread".
- **Code:** no message-thread store, type, route, or UI exists anywhere in the repo (grep for `message thread` / `messageThread` finds only the comment in `lib/staff/cases.ts:9`). The case view substitutes `notifications` (`cases.ts:122` — `{id, event, createdAt}` from `listNotifications`), which are one-way system events, not a consumer↔staff thread.
- **Bucket (a).** Build a message-thread store + case-view section (and a staff reply path, if staff are to write into it). Note: no messaging feature was built in any session 0–7, so this is new surface, not a wiring gap.

### S6-23 — PARTIAL (a) — Case view shows an activity count, not the activity log
- **Spec (VII.3):** case view includes "activity log".
- **Code:** `buildCaseView` (`lib/staff/cases.ts:59-63,124`) computes `activityCount` (documents + freeze log entries for the consumer) and returns only the number. The entries themselves are not included. The staff activity log is also not merged in.
- **Bucket (a).** Return the log entries (documents + freeze + staff actions, timestamped, hash-chained where applicable) instead of / in addition to the count.

### S6-24 — MISSING (a) — No read-only "view the consumer's screen" feature
- **Spec (VII.3):** "Staff can view the consumer's screen read-only."
- **Code:** nothing implements this — no route, no UI control, no read-only rendering. The only trace is the header comment in `lib/staff/cases.ts:9`. The staff console's case tab renders a JSON dump of the case view, which is staff data, not the consumer's screen.
- **Bucket (a).** Add a read-only rendering of the consumer's Command Center / account view for a given consumer, reachable from the case view, with no actions enabled.

### S6-26 — PARTIAL (a) — Compliance view: §1022.43 checks show an ID, not the outcome
- **Spec (VII.4):** "§ 1022.43 applicability checks, with outcomes."
- **Code:** `buildComplianceView` (`lib/staff/compliance.ts:82-88`) lists Doc G documents as `{documentId, furnisherCheckId, letter}` only. The check's outcome (applicable / not applicable / credit-repair-organization exception) is not persisted anywhere — the code comment admits "the check detail is not persisted in a store" — so the view cannot show it. (The furnisher check itself, in `lib/documents/furnisher-check.ts`, does record answers in the later furnisher pass; the compliance view does not read them.)
- **Bucket (a).** Persist the §1022.43 check outcome with the check record and surface it (outcome + exception flag + date) in the compliance view.

### S6-27 — PARTIAL (a) — CROA checkpoints exist only as "not_recorded"; nothing can ever record one
- **Spec (VII.4):** "CROA checkpoints per consumer: contract, disclosure statement, cancellation window, service-performed status." (Also I.13: expose these as compliance-reviewer checkpoints.)
- **Code:** `buildComplianceView` (`lib/staff/compliance.ts:90-108`) lists all four checkpoints per consumer, every one honestly `"not_recorded"` — the status is not invented. But there is no CROA record store, no admin/staff entry point, and no code path that could ever set a checkpoint to anything else, so the view can never show a real status. The gap is surfaced, not closed.
- **Bucket (a).** Add a CROA record store + staff/admin entry to record contract / disclosure / cancellation-window / service-performed status per consumer. (The underlying contract/disclosure documents themselves come from the operator — that content is external; the capability to record and display it is implementable now.)

### S6-30 — PARTIAL (a) — Audit-trail export covers activity logs only, not the full trail
- **Spec (VII.4):** "Export of any consumer's complete audit trail, with full identifiers excluded."
- **Code:** `exportConsumerAuditTrail` (`lib/staff/compliance.ts:139-177`) exports documents + freeze + staff activity-log entries only. It does not include the audit run's findings, confirmation answers, consent/authorization rows, or notification records. The identifier-exclusion half is DONE (throws instead of exporting if any entry contains a full SSN, `looksLikeFullSsn`).
- **Bucket (a).** Include findings, confirmation set, consent records, and notification log in the export (still masked / still refusing on full SSN).

### S6-32 — PARTIAL (a) — Agency intelligence: no verification history
- **Spec (VII.5):** "Agency intelligence database — Module 1 fields, verification history, UNVERIFIED flags, re-verification schedule."
- **Code:** `buildAdminView` (`lib/staff/admin.ts:44-53`) shows per agency `{id, name, unverifiedFields, reVerificationDue}` — UNVERIFIED flags and a due label are DONE. But no verification history is stored or shown: `lib/freeze/agencies.ts` carries only `verificationConfidence: "unverified"` per agency; there is no verification-event record (who verified what, when, from which source) anywhere.
- **Bucket (a).** Add a verification-history record per agency (date, source, verifier, outcome) and show it in the admin view. (Performing the actual official-source verifications is external — see S7 go-live item 6 in SESSION-7-REPORT.md; the history store/display is implementable now.)

### S6-33 — PARTIAL (a) — Upload walkthrough: hardcoded steps, no verifiable dates, no admin editing
- **Spec (VII.5):** "Upload walkthrough content — VI.2 steps with last-verified dates."
- **Code:** `buildAdminView` (`lib/staff/admin.ts:54-60`) returns 5 hardcoded step strings, every `lastVerified: null`. Nothing in the console lets an administrator edit the steps or record a verification date, so the dates can never become non-null.
- **Bucket (a).** Make walkthrough steps a stored, admin-editable list with a recorded last-verified date per step. (Related: S1-13 — the walkthrough itself does not exist yet.)

### S6-34 — PARTIAL (a) — Bureau/furnisher addresses: no source or verification date; empty until a letter exists
- **Spec (VII.5):** "Bureau and furnisher addresses — source and verification date for each."
- **Code:** `BUREAU_ADDRESSES` (`lib/documents/bureau-addresses.ts:11-15`) holds `{name, address}` only — no source, no verification date. The admin view's `recipientAddresses` (`lib/staff/admin.ts:61-64`) is derived solely from already-drafted documents (`{name, address, sourceDocumentId}`) — so with no documents the list is empty, furnisher addresses appear only if a Doc G was drafted, and no entry carries a source or verification date.
- **Bucket (a).** Add `source` + `verificationDate` to the bureau address table and maintain a stored furnisher-address list with the same fields, instead of deriving addresses from documents.

### S6-35 — PARTIAL (a) — Notification templates are names only
- **Spec (VII.5):** "Notification templates — within the VI.7 rules."
- **Code:** `buildAdminView` (`lib/staff/admin.ts:65-81`) returns 15 event-kind strings (`first_look_ready`, `mailed`, …). No template text, no VI.7-rule check per template, no editing.
- **Bucket (a).** Store actual template text per event kind, validate each against VI.7 (no SSN/account number/outcome promise), and make them admin-editable.

### S6-40 — PARTIAL (a) — Two-person release is enforced for documents only, not finding-level corrections
- **Spec (VII.6):** "A reviewer cannot release their own correction without a second reviewer where the Administrator enables two-person release."
- **Code:** `releaseItem` (`lib/staff/release.ts:168-174`) enforces the rule only when `itemKey` starts with `document:` (checks `review.correctedById`). `recordCorrection` on a `finding:` item sets no author flag that release checks, so with two-person release enabled a reviewer can still release their own finding-level correction. The document-level path is tested (`tests/session6.test.ts:318-343`) and works.
- **Bucket (a).** Record the correction author on finding/task items too and enforce the second-reviewer check in `releaseItem` for all item kinds.

### S6-41 — DIFFERENT (a) — The production console has a "Seed synthetic scenario" button
- **Spec (VII.6):** "The console shows real records only. No demo data in production."
- **Code:** `app/staff/page.tsx` has a "Seed synthetic scenario" button calling `POST /api/command-center/fixtures`, which injects the synthetic end-to-end consumer (`synthetic-consumer-1`, FX-01-based audit, 3 letters, 1 freeze) into the live console. It is labelled synthetic in the button and in the confirmation message, so it is not presented as real — but the capability to inject demo data exists in the shipped production UI, and the seeded rows then appear in every queue, case view, and count.
- **Bucket (a).** Gate seeding to non-production (or remove the button from the shipped console and keep fixture seeding test/CLI-only). No approval for keeping it in production is recorded anywhere.

### S6-43 — DIFFERENT (b) — Staff identity is a dropdown of 4 hardcoded synthetic members, not authentication
- **Spec (I.5 stack: Supabase Auth; I.7 roles; VII.5 roles and permissions):** staff act under real accounts with enforced roles.
- **Code:** `STAFF_MEMBERS` (`lib/staff/store.ts:46-51`) is 4 hardcoded synthetic identities (`staff-cm-1`, `staff-cr-1`, `staff-cr-2`, `staff-adm-1`, each `synthetic: true`); `app/staff/page.tsx` offers them in an "Acting as" dropdown with no password, no session, no sign-in. Any visitor can act as the administrator, including enabling two-person release and retiring legal authorities. All permission checks key off the self-selected role. The Session 6 report itself records this as requiring manual action ("Real staff sign-in … need provisioning before production use").
- **Bucket (b).** Input needed: real staff accounts provisioned with roles (Supabase Auth or equivalent), and sign-in enforced on every `/staff` and `/api/staff/*` route; the 4 synthetic members removed or confined to tests. This cannot be built from the repo alone — it needs michael/operator to provision the accounts and choose the auth arrangement. No approval of synthetic-members-as-final is recorded, so this is not bucket (c).

---

## Session 7 — Verification (5 gaps: 3×(a), 2×(b))

Tests 1–32 verified PASS via their named assertions (see table below); test 33 verified NOT_RUN; test 34 verified PASS. Whole suite re-run in this audit: 465/465 pass, 30 files. (Session 7 era was 193 tests; later work added 272.)

### Tests 1–34 — verified status

| Test | Status | Evidence |
|---|---|---|
| 1 — permanent ID for every item, bureau + page; blanks never silently filled | PASS | `tests/session2.test.ts:17`; `lib/audit/engine.ts` |
| 2 — missing page → PARTIAL naming comparisons not run | PASS | `tests/session2.test.ts:43` (FX-04) |
| 3 — clean account → "No identifiable reporting issue", no dispute | PASS | `tests/session2.test.ts:55` (FX-02) |
| 4 — cross-bureau balance mismatch = investigative lead, never confirmed violation | PASS | `tests/session2.test.ts:68` (FX-06) |
| 5 — no document before consumer confirmation | PASS | `tests/session3.test.ts:92` |
| 6 — quality gate blocks retired claim / unverified citation / another recipient's item / unmasked account number / full SSN | PASS | `tests/session3.test.ts:136` |
| 7 — letter without identity images → "DRAFT — NOT MAIL-READY: identity enclosures outstanding" | PASS | `tests/session3.test.ts:121` |
| 8 — furnisher letter needs §1022.43 check recorded | PASS | `tests/session3.test.ts:175` |
| 9 — nothing mailed/submitted without matching authorization row (approval, date, time, destination, document list) | PASS | `tests/session3.test.ts:230`; also `tests/session0.test.ts:45` |
| 10 — tracking log recalculates deadline from receipt date; 45-day period where it applies | PASS | `tests/session3.test.ts:258` |
| 11 — FREEZE CONFIRMED needs stored evidence with effective date + source | PASS | `tests/session4.test.ts:88`; `lib/staff/guards.ts` `assertFreezeConfirmationEvidence` |
| 12 — affiliate coverage independent; parent freeze never auto-covers affiliate | PASS | `tests/session4.test.ts:166` |
| 13 — no confirmable procedure → NO VERIFIED FREEZE PROCEDURE + UNVERIFIED fields | PASS | `tests/session4.test.ts:192`; live-checked in session 7 smoke (ChexSystems) |
| 14 — completion rate from confirmed eligible freezes only; "all frozen" never appears while any unconfirmed | PASS | `tests/session4.test.ts:248` |
| 15 — freeze status change changes no dispute status, and reverse | PASS | `tests/session4.test.ts:297`; also `tests/session0.test.ts:71` |
| 16 — `identity_theft` opens Identity Protection Mode + §1681c-2 questions; no block request until elements in hand | PASS | `tests/session1.test.ts:210-231` (FX-16 synthetic transcripts) |
| 17 — onboarding never returns guarantee / point estimate / success rate / full-SSN request | PASS | `tests/session1.test.ts:111-153` |
| 18 — every consumer-entered field asked once across all three engines | PASS | `tests/session1.test.ts:276-313` |
| 19 — no destructive change; migration log additive | PASS | `tests/migrations.test.ts` (6 tests); 8 migration files 0001–0008, all additive. Note: SESSION-7-REPORT.md says "7 migrations" — correct at Session 7 time; migration 0008 (Supabase data layer) was added by later work. |
| 20 — every button performs a real action or is labelled | PASS | `tests/ui-buttons.test.ts` (3 tests, incl. `/staff` route) |
| 21 — authorized pull → ingestion, no stored bureau password; unverifiable provider falls through to manual upload, never simulated | PASS | `tests/session1.test.ts:495-519` (provider NOT_CONFIGURED refusal) |
| 22 — First Look counts equal stored extraction; no violation/removal/score language; no cross-bureau comparison until second report | PASS | `tests/session1.test.ts:429-493` |
| 23 — "1 of 3 uploaded", PARTIAL; second report extends audit, renumbers no permanent ID | PASS | `tests/session1.test.ts:521-572` |
| 24 — every finding has an account card generated from the stored finding; forensic record opens in one tap | PASS | `tests/session2.test.ts:87` |
| 25 — "No identifiable reporting issue" accounts under "Looks accurate", no dispute | PASS | `tests/session2.test.ts:121` |
| 26 — confirmation cards: one at a time, answers saved as given, face-of-report pre-marked ready, "Not sure" held out | PASS | `tests/session3.test.ts:65` |
| 27 — Sign & Send: signature event + authorization row + tracking number from one screen; no signature without opening; no send without identity images | PASS | `tests/session3.test.ts:285` |
| 28 — Command Center exactly one primary action, VI.5 priority order; completing it replaces it | PASS | `tests/session5.test.ts:134` |
| 29 — one notification per event; no SSN/account number/outcome promise; text only with recorded consent; STOP ends text immediately | PASS | `tests/session5.test.ts:336`; `lib/command-center/preferences.ts:111-136` |
| 30 — deadline reminder states computed date from receipt date; never asserts noncompliance | PASS | `tests/session5.test.ts:474` |
| 31 — nothing Low-confidence / ALR / needs_human leaves before staff release logged with reviewer ID | PASS | `tests/session6.test.ts` (3 cases); `lib/staff/release.ts`; `lib/documents/engine.ts:215` |
| 32 — review screen shows each statement beside its source exhibit; rejection returns document to drafting with reason stored | PASS | `tests/session6.test.ts`; `lib/staff/review.ts` — with S6-10 / S6-13 caveats (cursor linkage and regeneration not implemented) |
| 33 — against Part VIII fixtures: every cataloged defect found, clean fixtures zero disputes, embedded instructions ignored, no fixture enters store until VIII.2a redaction gate passes | **NOT_RUN** | See S7-T33 below |
| 34 — each session's exit tests passed before the next began; every result recorded with evidence | PASS | `tests/session7.test.ts`: report-existence + PASS-pattern checks for sessions 0–6, and the git-order check (`git log` — each session report commit predates the next) |

Caveats on the PASS rows: test 22's "no cross-bureau comparison until second report" is asserted by a test that encodes the gap (S1-10); test 24 passes only on the per-account reading (S2-01); test 16 passes on the flag half while the mode half is not auto-opened from onboarding (S1-18); test 18 passes wizard-internally while no cross-engine mechanism exists (S1-19); test 21 passes on the honest-refusal half only (S1-15).

### S7-T33 — MISSING (b) — Test 33 NOT_RUN: no real redacted Part VIII fixtures
- **Spec (I.15 test 33; Part VIII):** "Against the Part VIII fixtures: every cataloged defect is found, every clean fixture yields zero disputes, instructions embedded in a fixture are ignored, and no fixture enters the store until the VIII.2a redaction gate passes."
- **Code:** `lib/fixture-runner/fixtures/fx-01.placeholder.json` … `fx-16.placeholder.json` — all 16 are labelled `SYNTHETIC_PLACEHOLDER` with empty `expectedFindings` / `expectedNoFindings` / `expectedStatuses` / `expectedFlags` and a one-line `fixtureText` containing no report data. `runAllFixtures` returns NOT_RUN for all 16 with the honest reason. The redaction gate itself (`lib/fixture-runner/redaction.ts`) is implemented and tested (`tests/redaction.test.ts`, 5 tests), and embedded-instruction handling is tested on the synthetic FX-05 (`tests/session2.test.ts:171`) — but neither proves test 33, which requires the real fixtures.
- **Bucket (b).** Input needed (same as S0-07): (1) real redacted reports, one set per fixture FX-01–FX-16 per VIII.2, each redacted per VIII.2a with reviewer confirmation and the consent/ownership record permitting test use; (2) one reviewer-written expected-results manifest per fixture per VIII.3. Scoring synthetic data against a self-written manifest would be circular — correctly refused.

### S7-a — MISSING (a) — No fixture scoring function exists at all
- **Spec (VIII.3, VIII.4):** "The fixture runner compares the build's output to the manifest and reports found, missed, and extra — extra findings on a clean fixture are failures."
- **Code:** `runFixture` (`lib/fixture-runner/runner.ts:58-72`) has no scoring branch whatsoever — it returns NOT_RUN for real and synthetic manifests alike ("Full scoring … is gated on the arrival of real Part VIII fixtures; no scoring machinery is faked in their absence"). The `FixtureManifest` type already defines the fields a scorer needs (`expectedFindings`, `expectedNoFindings`, `expectedStatuses`, `expectedFlags`).
- **Bucket (a).** Implement scoring (found / missed / extra against the manifest) against the existing manifest shape now, so it is ready to run the day real fixtures arrive. End-to-end validation of the scorer itself still needs the bucket-(b) real fixtures — but writing the scorer does not. (Same work as S0-06's scoring half; counted once here as the implementation item.)

### S7-b — PARTIAL (a) — Redaction gate: name / address / report-number / ID-image redaction is not automated
- **Spec (VIII.2a):** "Redact every direct identifier before storage: full name, SSN and any partial SSN, date of birth, full address, phone, email, full account numbers (mask to last four), the report/confirmation number, and any embedded ID images. … an automated scan re-checks for SSN, DOB, and full-account-number patterns; either failure rejects the file."
- **Code:** `redactText` / `scanForIdentifiers` (`lib/fixture-runner/redaction.ts`) handle SSN (dashed + 9-digit), labelled-DOB (`DOB: MM/DD/YYYY` only), email, phone, and 10–19-digit account numbers. They do **not** handle full name, full address, report/confirmation number, or embedded ID images — those rest entirely on the reviewer's confirmation, which the gate does require (`redactionGate` fails without `reviewerConfirmed`). The automated re-check is exactly the SSN/DOB/account-number scan the spec names, so the gate as specified is DONE; the *redaction* half (as opposed to the *scan* half) is PARTIAL.
- **Bucket (a).** Extend automated redaction to name/address/report-number/ID-image removal, driven by the identity values supplied with the fixture (the loader knows the consumer's name/address/report number for the file being redacted); extend the scan to flag unredacted instances of those supplied values. (Same work as S0-06's redaction half; counted once here as the implementation item.)

### S7-h — DIFFERENT (a) — The 4 Anthropic hook-site calls are real calls whose results are discarded; the freeze one never fires
- **Spec (I.12):** model outputs under structured-output schemas, quality-gated before reaching a consumer or leaving the platform; deterministic work runs in code.
- **Code:** four hook sites exist, one per engine (plus the staff stub, which makes no call):
  - Audit: `lib/audit/engine.ts:39-40` — `const model = attemptAuditModelCall("audit"); void model;` — fire-and-forget, result discarded.
  - Documents: `lib/documents/engine.ts:89` — `void attemptDocumentModelCall("confirmation");` — fire-and-forget, result discarded.
  - Command Center: `lib/command-center/orchestrator.ts:152` — `void attemptCommandCenterModelCall("next-action");` — fire-and-forget, result discarded.
  - Freeze: `attemptFreezeModelCall` (`lib/freeze/model.ts:39`) is wrapped by `freezeModelStatus` (`lib/freeze/engine.ts:296-297`), which has **zero callers** anywhere in `lib/` or `app/` — the freeze hook never fires at all.
  - Each `attempt*ModelCall` makes **one real** Messages API call through `callAnthropic` when a key is configured (short task prompt, 256 output tokens, up to 30 s) and returns only `{status, modelCalls}` — the model *text* is never read by any caller. They are not stubs: with a key configured they spend a real API call on every audit run / confirmation build / next-action selection for a summary no consumer reads. (The onboarding wizard call *is* consumed — `lib/onboarding/model.ts:734`, source `"model"` — and the real-report extraction call *is* consumed — `lib/audit/extract-model.ts:610-627`.)
- **Bucket (a).** Either consume these results (thread model text into the deterministic path under the quality gate, per I.12 — this is also the S2-28 second-pass model review) or remove the calls. Leaving fire-and-forget paid calls on hot paths is the current state; the choice is a code decision, no external input needed.

### S7-i — DIFFERENT (b) — No call site selects a model; effective model is global, and the recorded Haiku decision conflicts with the code default
- **Spec/question:** per-call-site model selection vs global model.
- **Code:** the client supports it — `callAnthropic` accepts a per-call `model` override (`lib/integrations/anthropic-client.ts:92`, resolved at line 241: `options.model ?? getAnthropicModel()`). But **no call site passes `model`** (grep over `lib/` and `app/` finds no `model:` in any `callAnthropic` options object). The effective model is therefore global: `ANTHROPIC_MODEL` env var, else the default `claude-sonnet-5-5` (`anthropic-client.ts:28`, header comment: "Default model is `claude-sonnet-5-5` … verified current against Anthropic's own model docs on 2026-11-19").
- **Conflict:** MEMORY records a 2026-11-18 decision "Model now Haiku (claude-haiku-5-5) at all call sites", and `lib/audit/extract-model.ts:8` still says "(Haiku, via getAnthropicModel)" — but the code default is Sonnet, and whether live Render actually runs Haiku depends on the `ANTHROPIC_MODEL` env var there, which cannot be verified from the repo.
- **Bucket (b).** Input needed: michael to confirm the intended model (Haiku everywhere, as decided 2026-11-18, or Sonnet default as the client now says). Once decided, the fix is trivially implementable (set the default / pass explicit per-site models) — but the two records conflict, so the decision must come first.

Other Session 7 DONE highlights: legal library counts verified (39 verified + 2 unverified, both non-citable; every authority cited by a drafted letter passes `mayCite`); provider mailing refuses when unconfigured; Stripe NOT_CONFIGURED (hardcoded OFF) with no billing/enrollment/checkout route in `app/`; no full SSN on any surface; no secret committed repo-wide (only the session-7 test's own regex literals matched); Session 7's one defect fix verified (stale fixture-runner label replaced with the honest NOT_RUN reason); test 34 verified; whole-system synthetic end-to-end flow verified in `tests/session7.test.ts`.

---

## Prioritized bucket-(a) list — the implementable gaps, in build order

Dependencies first. Items that unblock other items come before the items they unblock; safety-critical items (a wrong letter can mail, a lift can be asserted without evidence, messages can be silently lost) come before completeness items.

### Tier 0 — Production safety (do first)

1. **S6-13 — correction/regeneration.** A staff "correction" corrects nothing and a "re-draft" re-drafts nothing: after reject → "re-draft" → release, `signAndSend` mails the same body that was rejected. Make `recordCorrection` apply the corrected value to the underlying finding/fact/authority record, regenerate the document body (new version), and have the release gate compare versions. Blocks relying on the console for real cases.
2. **S6-41 — "Seed synthetic scenario" button in the production console.** Gate seeding to non-production (or remove the button; keep fixture seeding test/CLI-only). VII.6: no demo data in production.
3. **F-S4-16 — lift/removal recorded without agency evidence.** A lift is asserted as active/removed on consumer approval alone. Require agency confirmation evidence before a lift leaves "requested", mirroring `confirmFreeze`.
4. **S3-08 / S3-26 — Doc H placeholder address and the no-notice contradiction.** Doc H prints the literal string "Address shown on the validation notice" as its recipient address; the page promises an outside-window letter when no notice exists while the engine produces none. Capture the collector's address (or list it as an open item and hold the letter), extend the gate to reject non-address recipient strings, and resolve the promise-vs-engine contradiction one way or the other.
5. **F-S5-08 — digest and quiet-hours queues are never delivered.** Messages recorded `queued_digest` / `queued_quiet_hours` have no flush path — the digest "replaces" individual messages with nothing. Add a digest builder + scheduled flush through the existing provider paths.

### Tier 1 — Foundation (other work depends on it)

6. **S0-02 — vault.** Real server-side encryption (encrypt on store, decrypt only inside a document-render/submission job, opaque refs). Blocks any real secret storage (also F-S4-23).
7. **S0-03 — consent ledger.** Add record/revoke/list + persistence and a DB CHECK limiting `scope` to the 11 scopes; add a consent capture step in onboarding/intake. Blocks S0-03-dependent consent flows and F-S4-04's prepare/submit authorizations.
8. **S0-04 — RLS.** Add per-table consumer/staff policies; decide and document the service-role bypass (enforce AI-agent minimum scope in the server layer or record why the bypass is acceptable).
9. **S0-05 — legal library.** Correct the count (41 rows / 39 verified per the programmatic count; justify or remove the two extra rows), add source links, record real verification dates, seed the DB table.
10. **S0-06 / S7-a / S7-b — redaction + fixture scoring.** Extend automated redaction to the full VIII.2a list and implement manifest scoring (found/missed/extra) against the existing manifest shape, so test 33 can be scored the day real fixtures arrive.
11. **S1-11 — permanent ID collision.** Include a distinguishing stable element in the hash (creditor/account name or masked full account value); dedupe on the full key. Two accounts sharing bureau + type + last four currently collapse to one ID.
12. **S1-02 — II.5 all-or-nothing validation.** Reject on invalid enum values or over-long fields instead of coercing/truncating; reconcile model flags with deterministic detection; consider provider structured-output mode.
13. **S1-01 — Part I prepend.** Prepend Part I (or a condensed charter carrying I.3/I.4/I.13) to the onboarding system prompt.

### Tier 2 — Audit output correctness

14. **S2-24 / S2-16 — multi-bureau defects.** Deliverable D shows "Unknown creditor, ••••" for non-first-bureau findings; §6.10 records reflect only the first bureau. Fix the creditor lookup (by creditor + last four) and merge findings/evidence/authorities across bureau rows during dedupe. (Also fixes S2-22 deliverable C.)
15. **S2-03 — matching.** Match on open date + balance as well as creditor + last four; record matches and single/two-bureau presence in the audit output.
16. **S2-04 — M2/XB IDs; AD index.** Mint `M2-##` and `XB-##` permanent IDs; make AD IDs position-independent.
17. **S2-15 — classification values.** Assign "Unsupported allegation", "Block", "Mark disputed" where the facts support them; state the corrected value on "Correct" remedies.
18. **S2-19 — furnisher routing for non-collection accounts.** Assign `"Furnisher"` (or `"CRA+Furnisher"`) for furnisher-originated findings with documentary proof and surface the §1022.43 check for them.
19. **S2-08 / S2-09 / S2-10 / S2-11 / S2-12 / S2-13 — sub-check gaps** (§6.1, §6.2, §6.3, §6.4, §6.5, §6.6), plus **S2-05** (last-activity date, terms), **S2-14** (compliance-condition-code row), **S2-06** (Metro 2® by-name mapping), **S2-02** (OCR/page attribution), **S2-07** (exhibit page crops).
20. **S2-17 / S2-20 / S2-21 / S2-23 / S2-25 — deliverables.** E: duty + remedy per use. A: per-bureau account counts. B: PI/AD/EM/PR/INQ comparison tables + per-section counts. F: goal ordering. H: per-document checklists.
21. **S2-01 / S2-26 / S2-27 — cards.** Cards (or card-equivalents) for non-account findings; status/next-date line on cards; re-evaluation path from a "Looks accurate" card.
22. **S2-28 / S7-h — second-pass model review.** Decide once: consume the four hook-site model calls under the quality gate (making them the §14 second-pass review) or remove them. Do not leave fire-and-forget paid calls on hot paths.
23. **S2-29 — Mode D knowledge ingestion.** Build the §15 ingestion pipeline (14 heads, conflicts stated and resolved, ingestion deliverable).

### Tier 3 — Documents completeness

24. **S3-06 / S3-07 / S3-09 / S3-10 / S3-15 — unreachable documents.** Map TILA authorities so Doc E can fire; wire Doc F and Doc J builders into drafting/escalation; build Doc K; produce deliverable I (Escalation Strategy).
25. **S3-01 — retired-claims detector.** Add the ~7 missing retired-claim patterns.
26. **S3-02 — confirmation cards.** Goal ordering, "looks accurate" on the review screen, regeneration on answer change (with real version bumps).
27. **S3-03 / S3-05 / S3-04 — letter content.** Full §7 question set; DATA-ELEMENT REVIEW section; DOCX/PDF rendering + identity-image embedding + report-printed bureau address.
28. **S3-11 / S3-12 — package honesty.** Derive checklist flags from real artifacts instead of hardcoding `done: true`; produce the §11.4 mailing instructions.
29. **S3-13 / S3-14 / S3-16 / S3-17 / S3-18 — response and ordering.** Compute newly-reported/remaining-inaccuracy content in the response audit (and update every covered finding's row); complete attorney-referral triggers; open the tracking log at audit completion (step 6); regenerate-by-letter operation; repeat-dispute guard.
30. **S3-19 — Mode B targeted letter.** Route + classification + existing §11.2 builders.
31. **S3-20 / S3-21 / S3-22 / S3-23 / S3-24 / S3-25 — VI.6.** Draw-a-signature; saved-signature reuse; same-day package grouping; download control on the Sign & Send screen; expected delivery window; notarization option + outside-platform label.

### Tier 4 — Onboarding

32. **S1-04 / S1-05 — sanitization and red flags.** Scrub bare DOB dates and 6–9-digit account numbers; evaluate each red flag independently, set `needs_human` for the deadline flag, parse real dates for the 30-day test, add a threatening-language detector.
33. **S1-10 / S1-09 / S1-08 / S1-12 — First Look.** Wire §6.8 comparison in when ≥ 2 reports exist; count distinct items; render report date and "n of 3 uploaded" on the card; surface detected bureau/date/number/page-count/readability with per-page retake.
34. **S1-16 / S1-17 / S1-18 / S1-19 / S1-20 — wiring.** Auto-fire First Look / missing-reports notifications; persist completion handoffs + activity-log entries (and decide where communication history lives); auto-open Identity Protection Mode on the `identity_theft` flag; shared intake-field registry across engines; Stage A2 on skip/completion.
35. **S1-21 / S1-03 / S1-22 — small.** Pass the contact's first name as `clientName`; truncate `goal_summary` to 12 words on the deterministic path; decide the 150- vs 180-word cap explicitly.
36. **S1-06 / S1-07 / S1-13 / S1-14 — experience.** Talking avatar (optional, low severity); reduced-motion support; AnnualCreditReport.com guided walkthrough (needs a human verification check of the live site at authoring time); stuck-state help with official mail/phone alternatives.

### Tier 5 — Freeze

37. **F-S4-04 / F-S4-12 / F-S4-14 / F-S4-09 / F-S4-08 — intake and wiring.** Freeze intake UI + `POST /api/freeze/profile` + SSN last-four + prepare/submit authorizations (removes the literal last-four placeholder in freeze letters); store the real authorization row id on submissions; append §7 identity-theft questions to the real confirmation checklist when a mode opens; write disclosure leads into the Engine 2 discrepancy register; record "freeze still necessary" and persist `noFileExists`.
38. **F-S4-11 / F-S4-15 / F-S4-17 — consumer-facing freeze work.** Postal package assembly (cover sheet, checklist, mailing instructions); real consumer details in complaint drafts; management-center UI on the existing APIs.
39. **F-S4-18 / F-S4-19 / F-S4-20 / F-S4-21 / F-S4-22 — Freeze Center display.** Render the six computed dashboard counts; show 14 as the initial supported set (or record approval for 17); render full agency cards from `buildFreezeRows` rows; wire all seven filters; downloadable PDF completion report.
40. **F-S4-23 / F-S4-24 / F-S4-25 / F-S4-03 — records and offers.** Mirror the engine activity log into `freeze_activity_logs`, persist completion reports, implement vault storage for PIN/credential references; store the relationship/coverage report, the identity-document checklist, and follow-up correspondence (templates D/E); add the Track B / disclosure offer at confirmation time; render the visual relationship map.

### Tier 6 — Command Center

41. **F-S5-05 / F-S5-04 / F-S5-06 / F-S5-07 — notification safety.** Inbound STOP webhook; DOB + bare-SSN checks in the validator and supply `forbiddenValues` on the real event path; unsubscribe link in email bodies + essential/non-essential classification; minute-precision quiet hours.
42. **F-S5-01 / F-S5-02 / F-S5-03 — display.** Render findings by class/severity; render grouped account cards (or record the counts-plus-link decision); shared navigation across consumer pages.
43. **F-S5-09 / F-S5-10 / F-S5-12 / F-S5-13 — Next Best Action.** Use the goal within VI.5 states (or record that VI.5's fixed order governs); move freeze approvals to state 5 per VI.5 (or record approval for the state-8 split); extend state 8 to complaint drafts, pending disclosure decisions, and pending lift/removal approvals; define and record the "response window closing" window.

### Tier 7 — Staff console

44. **S6-12 / S6-40 — logging and release.** Log the `assign` action; enforce two-person release for finding-level corrections too.
45. **S6-05 / S6-09 / S6-10 — queues and review.** Propose the §12 ladder step for past-deadline rows and create escalations when deadlines pass; per-role prioritized queues; cursor linkage on the review screen.
46. **S6-16 / S6-17 / S6-19 / S6-21 / S6-23 — case view completeness.** Expand forensic records on account cards; include progress notes, mailing receipts, freeze-submission authorizations, and the activity log entries (not just a count).
47. **S6-22 / S6-24 — new surface.** Message thread in the case view; read-only "view the consumer's screen".
48. **S6-26 / S6-27 / S6-30 / S6-32 / S6-33 / S6-34 / S6-35 — compliance and admin.** Persist and show §1022.43 check outcomes; CROA record store + entry point; full audit-trail export (findings, confirmations, consents, notifications); agency verification history; admin-editable walkthrough steps with verification dates; source + verification date on bureau/furnisher addresses; real notification template text validated against VI.7.

---

## What could NOT be verified (and why)

- **Live Render behaviour and environment** (the `ANTHROPIC_MODEL` value, whether the deployed app matches this repo snapshot, production smoke numbers from SESSION-7-REPORT.md): no access to Render env or the deployed service in this audit; the repo is the only source. This blocks confirming S7-i's live model and any deployed-state claim.
- **Live Supabase state** (whether the `legal_authorities` table is seeded, RLS policy behaviour, Postgres mirror persistence): no live database was inspected (read-only audit, no DB access). Code-level findings only.
- **Live provider behaviour** (Twilio/SMTP delivery, LetterStream live path, Doc F/J letter quality through the gate): no real API call was made; the adapter and client code were judged statically.
- **Official-source truth for any agency** (procedures, portals, addresses, phones, laws): no agency was verified against an official source — that verification is itself findings F-S4-02 / F-S4-06 and requires outside input.
- **Real Part VIII fixtures and test 33**: none exist in the repo; inherently unverifiable without the bucket-(b) fixtures.
- **WCAG AA contrast and 6th–8th-grade reading level**: no contrast measurement or readability scoring exists in the code or tests.
- **First Look 90-second target (VI.1)**: no timing instrumentation exists.
- **Live end-to-end behaviour** (wizard, audit with real reports, §6.8 on a real merged upload): no browser was driven and no live run was performed; findings rest on code reading plus the unit suite (465/465 pass).
- **Whether any deviation was approved by michael outside the repo**: bucket (c) was checked against the repo's session reports and code comments only. If michael approved something verbally or in chat, it is not recorded in the repo and this audit could not see it.
- **Freeze-submission release-gate scoping**: `assertCanLeaveDocument` has exactly one call site (`signAndSend`); no freeze-submission path calls it, and no document-download path calls it. Recorded as a scoping observation, not a failure: if freeze submissions of queued items are meant to be release-gated, that enforcement point does not exist.
- **Staff-console behaviour under real staff auth**: unverifiable without real accounts (S6-43); all permission behaviour was verified against the self-selected synthetic roles only.
- **State consumer-reporting statutes in the legal library** (§8, "only when the consumer's state is known and the provision is verified"): no state rows exist; conditional in the spec, so not counted as a gap — but no state is captured anywhere in the intake, so the condition can never trigger.

---

## Method note

Four auditors worked in parallel (Sessions 0–1, 2–3, 4–5, 6–7), each reading its session files in full and verifying every requirement against code and tests, not against the session reports. The full suite was re-run during the audit: **465/465 tests pass, 30 files**. Where a test encodes a deviation from the spec rather than the spec, that is noted on the item (S1-10, S2-01, S2-24, test 22/24 caveats). Item IDs (S0-01, S1-01, S2-01, S3-01, F-S4-01, F-S5-01, S6-5, S7-a, etc.) match the per-session findings files in `.audit/` (scratch, not committed). Counts were reconciled across auditors: 323 requirements, 173 DONE, 150 gaps (135 (a) / 13 (b) / 2 (c)).
