# Real-Report Audit — Pass 1 Report

**Date:** 2026-11-19
**Status:** Built, verified, committed locally. **Not pushed, not deployed.**
**Tests:** 412/412 pass · `tsc --noEmit` clean · `npm run build` clean
**Local commit:** (see git log — "Real reports in, real audit out — Pass 1")

## Why this exists

michael uploaded his real credit reports and typed his personal details,
and the app used **none** of it. The documents page ran the synthetic
FX-01 fixture (invented consumer "Alex Morgan", invented creditors,
dates, and balances) and drafted letters from that. Root cause, verified:
nothing in the codebase ever read an uploaded file's content. The upload
route decoded base64 bytes, tried S3 (NOT_CONFIGURED — no bucket, so
bytes were dropped and only metadata was recorded "session-only"), and
the only `ReportDocument`s in the system came from the FX-01 fixture.

The audit engine itself was already real and deterministic
(`lib/audit/`: `extractItems(documents)` → `runAudit` → findings,
§6.8 comparison, forensic records, deliverables A–F/H/J, cards) — it had
just never been fed a real report. This pass connects the real pipe end
to end.

**His earlier uploads' bytes are gone and unrecoverable.** After this
lands and deploys, he re-uploads once. No attempt was made to recover
them.

## What changed, per file

### 1. Contact identity — DOB + SSN last-4

- `lib/onboarding/store.ts` — `SessionContact` gained
  `dateOfBirth: string | null` (ISO YYYY-MM-DD) and
  `ssnLastFour: string | null` (exactly 4 digits, stored server-side).
  New validators: `validateDateOfBirth` (YYYY-MM-DD, real calendar
  date, in the past, ≤ 120 years ago) and `validateSsnLastFour`
  (exactly 4 digits; a full SSN — 9-digit string, XXX-XX-XXXX, or any
  5+-digit input — is rejected with a static reason that never echoes
  the input). Masking reuses the existing `maskSsnLastFour`
  (`•••-••-1234`). Old snapshots hydrate the new fields to null.
- `app/api/onboarding/contact/route.ts` — accepts `{ dateOfBirth }`
  and `{ ssnLastFour }` independently, each validated the same way,
  invalid → 400. The response `contact` goes through a `publicContact()`
  mapper: `ssnLastFour` is returned masked only, never raw digits.
- `app/api/onboarding/session/route.ts` — the session summary now also
  masks `contact.ssnLastFour` (`•••-••-1234`). Raw last-4 digits no
  longer leave the server in any onboarding response.
- `app/onboarding/page.tsx` — letters screen: DOB (date input) +
  SSN-last-4 (numeric, max 4 digits, digits-only on change, full SSN
  blocked on paste) fields after the mailing address, saved through
  the existing contact route. The live letter preview shows masked
  SSN last-4 + DOB from the saved contact.
- `lib/documents/drafting.ts` — verified, no change needed:
  `letterHeader` already prints the profile's DOB + masked SSN
  last-4. Grep confirms zero fixture values in the file (no
  "Alex Morgan", no fixture DOB/SSN). A missing DOB/SSN renders as a
  plain missing value, never invented data.
- `tests/contact-identity.test.ts` — new, 19 tests (validators incl.
  full-SSN rejection, masking, route 400s, independent happy paths,
  old-snapshot hydration, drafting prints the consumer's own
  DOB/masked last-4).

### 2. Real report extraction (the core)

- `lib/integrations/anthropic-client.ts` — `callAnthropic` now accepts
  content blocks on messages: `text` blocks plus `document` blocks
  (base64 PDF, `media_type: "application/pdf"`) and `image` blocks
  (base64 png/jpeg/webp), sent verbatim to the Messages API. The
  existing string-content path is untouched; all 5 existing call sites
  and all 21 existing client tests pass unchanged. Same rules: key
  only from `ANTHROPIC_API_KEY` server-side, never logged/returned;
  typed failures, never throws; per-call timeout override.
- `lib/audit/extract-model.ts` — new. `extractReportFromBytes({ bureau
  | merged, fileName, fileType, bytes })`: one Haiku call
  (`getAnthropicModel()`, 16384 max tokens, 120 s timeout) with a
  strict JSON prompt for the `ReportContent` shape in
  `lib/audit/types.ts` — personalInfo (legalName, nameVariations,
  dateOfBirth, ssnLastFour ONLY, deceased/fraud flags), addresses,
  employers, accounts (all fields incl. dofd, charge-off dates,
  remarks, compliance condition code, dispute notation, ownership,
  discharged/placement dates), publicRecords, inquiries (hard | soft |
  promotional | account_review | collection). Prompt rules: extract
  exactly as printed; blank/absent = null, never invent; account
  numbers → last 4 ONLY; SSN → last 4 ONLY; a merged file is split by
  bureau section and EVERY item is attributed to its bureau; items
  that cannot be attributed go in an explicit `unattributed` list that
  is reported, never silently assigned. Builds one `ReportDocument`
  per bureau (merged → three — this is what makes the §6.8
  three-bureau comparison work on merged uploads). Never calls
  `runAudit` itself.
- `lib/audit/extraction-pipeline.ts` — new. `runExtractionForSession`
  plus `rowsFromAccounts` / `categoryForAccount`. Never throws; every
  exit path sets the session status. Converts validated extraction
  into `ExtractionRow`s deterministically (category from
  status/paymentStatus; flags from the account input — current status
  with late marks, past-due > balance, closed still updating,
  charge-off missing DOFD, past reporting period via
  `isPastReportingPeriod`, missing expected date) and re-scans First
  Look from the real rows.
- `lib/onboarding/store.ts` — `OnboardingSession` gained
  `reportDocuments: ReportDocument[]`, `extractionStatus:
  "idle"|"reading"|"ready"|"failed"`, `extractionFailureReason`,
  `extractionCounts`, `extractionUnattributed: number`,
  `auditRunId: string | null`. Snapshot-carried only (no migration);
  **file bytes are never put in snapshots**. Old sessions hydrate
  defaults.
- `lib/onboarding/upload.ts` — new exported `applyExtractionRows`:
  merges rows (dropping a re-extracted bureau's stale rows) and
  re-scans First Look. Shared tail for the upload route and the
  pipeline.
- `app/api/onboarding/upload/route.ts` — both upload paths set
  `extractionStatus: "reading"`, return it in the response, and
  fire-and-forget `runExtractionForSession` from the request bytes
  (Render is a long-running server; noted in a comment). S3 path
  unchanged. Bytes are dropped after extraction.
- `app/api/onboarding/extraction/route.ts` — new. `GET
  ?sessionId=…` returns exactly `{ status:
  "idle"|"reading"|"ready"|"failed", counts: { accounts, inquiries,
  publicRecords } | null, failureReason: string | null, bureaus:
  Bureau[], unattributed: number }`. 400 without sessionId, 404
  unknown session.
- `app/api/audit/run/route.ts` — new `{ sessionId }` path: 404
  unknown session, 400 when no extracted report is stored, otherwise
  runs `runAudit` over `session.reportDocuments` (goalSummary from
  the session profile), records `session.auditRunId`, and returns the
  identical summary shape as the existing `{ consumerId, reports }`
  path (unchanged).
- `app/onboarding/page.tsx` — extraction polling (every ~3 s while
  `"reading"`, stops on ready/failed, resumes polling on mount when a
  session is mid-read) and status UI in the upload panel: "Reading
  your report…", failure alert with the plain-words reason +
  re-upload prompt, ready line with counts + unattributed note. First
  Look comes from `session.firstLook` only — verified no demo/fixture
  fallback anywhere in the wizard.
- `tests/anthropic-blocks.test.ts` — new, 4 tests (PDF document block,
  png/jpeg/webp image blocks, string path unchanged).
- `tests/real-report-extraction.test.ts` — new, 28 tests (see
  Validation rules below; route tests for reading → ready / failed;
  audit-run `{sessionId}`).

### 3. Documents page — real data by default

- `app/documents/page.tsx` — reads `?session=`; loads the session and
  extraction state. When a real run exists or extraction is ready, the
  start button is **"Run the audit on my reports"** (POST
  `/api/audit/run {sessionId}` → confirmations with the returned run
  id and the session's real `consumerId`). When no extraction exists,
  that button is disabled with an honest explanation ("No report has
  been read yet — upload your credit reports first", plus
  reading/failed variants) and a link back to onboarding. No
  `?session=` → honest "Open your documents from your onboarding
  session" state + link to `/onboarding`. FX-01 demo is only behind
  the explicit **"Try the demo (synthetic data)"** button and NEVER
  runs when real data exists unless the user explicitly chooses demo.
  The "Synthetic demo only" banner appears ONLY on the demo path.
  Letters on the real path are drafted via `{ sessionId }`, never the
  hardcoded `SYNTHETIC_PROFILE`. Confirm/review/letters/sent stages
  unchanged.
- `lib/documents/mode.ts` — new, pure testable
  `resolveDocumentsMode({ sessionId, extractionStatus, hasRealRun,
  demoChosen })` → `"real" | "demo" | "needs-upload" |
  "needs-session"`. Explicit demo choice wins; otherwise no session →
  needs-session, real run or extraction `"ready"` → real, else
  needs-upload.
- `lib/documents/profile-from-session.ts` — new. `profileFromSession`
  builds the `ConsumerProfile` server-side from the session contact
  (legal name, mailing address, phone, email, DOB, SSN last four;
  report numbers from `UploadRecord.reportNumberLastFour`). SSN last
  four accepted as raw `"1234"` or masked `"•••-••-1234"` only —
  anything longer (incl. a full SSN) is treated as missing, never
  stored/logged. Incomplete contact → 400 naming the missing items
  and telling the consumer to add them in onboarding; nothing
  invented. **Bug found by tests and fixed here:** onboarding stores
  phones E.164 (`+15551234567`), which the §14 gate reads as an
  unmasked account number and blocks every real-path letter
  (`GATE-BLOCKED`). The helper formats 10-digit US numbers as
  `(555) 123-4567` — the display form the gate already recognises.
- `app/api/documents/draft/route.ts` — accepts `{ sessionId }`
  alongside the existing `{ profile }` path (unchanged). With
  `sessionId`, the profile is built server-side via the helper; a
  supplied `profile` is ignored when `sessionId` is present. Unknown
  session → 404.
- `tests/documents-real-path.test.ts` — new, 16 tests (gating matrix;
  `profileFromSession` complete/masked/missing/full-SSN cases; draft
  route with `{ sessionId }` — letter names Jordan Lee, contains
  `•••-••-1234`, never Alex Morgan, response carries no SSN, all
  letters pass the §14 gate as MAIL-READY; incomplete contact → 400;
  unknown session → 404; `{ profile }` path unchanged).
- `tests/ui-buttons.test.ts` — one honest update to that test's own
  documented rule: a disabled button counts as "labelled as waiting"
  when its label/title says what it waits on; the new disabled audit
  button's title says "upload your credit reports first".

### 4. Inquiries + public records + derogatory accounts — coverage

Verified from real extraction (no invention):

- Derogatory / collection / charge-off / late counts in
  `lib/audit/engine.ts` are computed from real extraction.
- Inquiries §6.5: unauthorized / not-recognized → `needsConfirmation`,
  never confirmed from the report alone. Hard inquiries older than
  two years produce only `oldInquiryNote` (a display note, never a
  finding) — confirmed, not changed.
- Public records §6.6: bankruptcy / judgment / lien with dates and
  status were already checked — except the reporting-period check
  covered bankruptcy only.

Gaps filled (deterministic, existing patterns only):

- `lib/audit/dates.ts` — `ReportingKind` gained `"judgment" |
  "lien"`; `reportingPeriodEnd` returns filed date + 7 years for
  them. Bankruptcy (10y) and charge-off/collection (DOFD + 180d + 7y)
  unchanged.
- `lib/audit/checks.ts` — §6.6: a judgment or lien past its 7-year
  § 1681c period by its filed date is a lead (tag `M2-TEMPORAL`,
  `faceOfReport: true`, period-end date in the detail). Within the
  period → no lead.
- `lib/audit/legal.ts` — `mapAuthorities` maps a §6.6 `filed_date` /
  `M2-TEMPORAL` lead to `["fcra-1681c"]` only (verified row).
- `lib/audit/classification.ts` — the obsolete-period branch now
  covers §6.6 as well as §6.3, so obsolete public records classify
  **Confirmed inaccuracy / Critical / Delete**. Side effect: obsolete
  bankruptcy findings now also classify Delete (previously
  Correct/Moderate) — same rule, no existing test contradicted it.
- FDCPA: `fdcpa-1692e` / `fdcpa-1692g` are verified rows; Doc H cites
  exactly those two. The §6.2 dispute-notation check already exists
  and maps to verified authorities only (`fcra-1681e-b`, `fcra-1681i`,
  `fcra-1681s-2a`) — no mapping fix was needed. No new authority
  rows were added; no unverified row is ever cited.
- `tests/audit-checks-gaps.test.ts` — new, 13 tests (judgment/lien
  past 7y → lead + Delete + `authorityIds == ["fcra-1681c"]`;
  judgment within 7y → no lead; bankruptcy past 10y → same
  mapping/class; old hard inquiry → note not finding; unauthorized
  inquiries → `needsConfirmation`; collector dispute-notation lead →
  verified authorities only; ExecutiveSummary counts against real
  extraction; FX-01 still yields 4 findings).

## How extraction works

```
Upload (PDF/photo, 1 merged file or 3 separate)
  → route records the upload, returns immediately with "reading"
  → pipeline (fire-and-forget, from the request bytes):
      bytes present? → Anthropic configured? → one Haiku call
      (file as a document/image block, strict JSON prompt)
      → all-or-nothing validation → on success store
      ReportDocuments + extraction rows + counts, re-scan First Look,
      status "ready"
  → wizard polls GET /api/onboarding/extraction until ready/failed
  → documents page: POST /api/audit/run {sessionId} → real AuditRun
  → confirmation cards from REAL findings → letters from CONFIRMED
  findings + the consumer's REAL contact
```

Bytes are read in memory and dropped after extraction; they are never
persisted unencrypted. When S3 IS configured, the existing store path
is unchanged — extraction works regardless of S3 state.

## Limits (honest)

- **Model required.** No Anthropic key → extraction fails with "The
  report reader is not connected yet — try again later." (The key is
  already set for MUSE OS, but extraction has never run against the
  live key — first real upload is the first live test.)
- **Async.** The upload returns immediately; reading takes as long as
  the model call (up to 120 s). The wizard polls; the user sees
  "Reading your report…" until it resolves.
- **One model call per file.** A very long report may truncate at
  16384 output tokens and fail validation rather than store partial
  data. That is by design — never partial.
- **Merged segmentation depends on the model finding bureau sections.**
  Items it cannot attribute land in `unattributed` (count surfaced to
  the UI and the extraction endpoint), never silently assigned.
- **§6.8 comparison needs per-bureau docs.** Merged uploads produce
  three docs, so comparison runs; single-bureau uploads audit PARTIAL
  and name the comparisons not run, as before.
- **Earlier real uploads are gone.** The consumer re-uploads once.

## Validation rules

All-or-nothing, mirroring the wizard's II.5. On ANY failure:
extraction failed, NOTHING stored, diagnostic recorded via
`recordAnthropicDiagnostic("invalid_response", …)` with structural
facts only, and the user-facing reason is the exact plain-words
string: "We couldn't read this report yet — check the file is a
readable PDF or clear photo and try again".

- Parse JSON (fences stripped); per-bureau `reports` array, each
  bureau valid and unique; a single-bureau upload must match its
  bureau.
- Every account needs a non-empty creditor + exactly-4-digit
  `accountLastFour`; `ssnLastFour` exactly 4 digits when present;
  inquiries need a company, ISO date, and one of the five types;
  public-record kinds restricted; all known optional fields
  type-checked; unknown fields dropped.
- Full SSN rejection: dashed `XXX-XX-XXXX` scanned across every
  string value (it can never be a ZIP, balance, or ISO date), and
  9-consecutive-digit runs scanned only in free-text fields (remarks,
  specialComment, notes, names, creditor/company). Last-four fields
  are validated structurally.
- **ZIP/balance digit-run rule (documented in code):** a 5+-digit run
  anywhere is NOT a rejection — ZIP codes, balances, and dates
  legitimately contain long digit runs.
- A failed extraction never overwrites a previous `"ready"` state —
  old documents/counts stay visible while status becomes `"failed"`
  (documented in code), so the UI can offer retake/re-upload without
  losing good data.

## What the documents page does now

- Real data by default: confirmation cards from REAL findings, letters
  drafted from CONFIRMED findings + the consumer's REAL contact
  (name/address/DOB/masked SSN last-4), real creditor names, real
  account last-4s, real bureaus.
- FX-01 demo only behind an explicit "Try the demo (synthetic data)"
  button; never runs when real data exists unless the user chooses it.
- "Run the audit on my reports" when extraction is ready; disabled
  with an honest explanation when no extraction exists yet.
- No checkout/payment of any kind (CR-01 — paid enrollment stays OFF).

## Verification

- `npm test`: **412/412 pass** (27 files), incl. 80 new tests:
  contact-identity 19, anthropic-blocks 4, real-report-extraction 28,
  documents-real-path 16, audit-checks-gaps 13.
- `npx tsc --noEmit`: clean. `npm run build`: clean
  (`/documents` 4.65 kB, `/onboarding` 10.2 kB).
- Secret scan of the full diff: clean. The only dashed-SSN string in
  the new code is the synthetic `123-45-6789` rejection fixture in
  tests; no real names, no credential values anywhere.
- Independently re-verified by the parent agent after the subagents
  finished (full suite + tsc + build re-run, diff scanned).

## Still gated / left for Pass 2

- **Gated:** first real extraction against the live Anthropic key
  (never run yet — first real re-upload is the live test); S3 still
  NOT_CONFIGURED (extraction works regardless — bytes are read
  in-memory and dropped); paid enrollment OFF (CR-01); counsel brief
  revision for the new 3-day-trial + $49/mo deal still open.
- **Known gap, not fixed here:** `lib/audit/classification.ts::
  recipientFor` returns `"CRA"` for every lead, so no classified
  finding ever gets recipient `"Collector"` and Doc H collector
  letters remain unreachable from real findings. No recipient
  inference was invented — deciding the signal that identifies a
  collector account is a follow-up decision.
- **Pass 2 — game plan + education pages (not started):** the
  strategic dispute game plan (sequenced rounds across accounts,
  inquiries, and public records), customer education on the dispute
  process, and education on the cost difference between their credit
  and good credit. The audit now produces real findings, real
  per-account forensic records, real comparison tables, and a real
  dispute strategy (deliverable F) — Pass 2 presents them as a plan
  and teaches from them; it does not need to re-derive them.
- **Not in this pass:** LetterStream (still needs an approved
  account), Telnyx fax, Stripe (gated by CR-01), real staff auth,
  real redacted Part VIII fixtures (test 33 still NOT_RUN).
