# Report-extraction fix — EXTRACTION-FIX-REPORT.md

Date: 2026-11-19 (evening, CST). Local build only — **not pushed, not deployed**.
Baseline: local `fa626c7` (gap-implementation close), 844 tests.

## 1. Live failure evidence

michael re-uploaded his real reports (Experian 31 pages, Equifax 22 pages,
TransUnion 22 pages) and every page showed "couldn't be read" with a Retake
button per page. `/api/status` at ~21:05 CST showed 20 Anthropic calls, 12
failures. The last five failure reasons, in order:

1. `Report extraction failed: Account "AMEX" on the Experian report has a
   non-boolean disputeNotation.`
2. `Anthropic returned no text content.`
3. `Report extraction failed: The model output was not valid JSON.`
4. `Report extraction failed: The model output was not valid JSON.`
5. `Report extraction failed: The model output was not valid JSON.`

The last call took 63s. No real report has ever been read end to end; the
first live extraction against the real Anthropic key still awaits michael's
re-upload after this fix lands and is verified live.

## 2. Root causes (verified in code before changing anything)

1. **One model call per report, 16,384 output tokens.** A full 22–31 page
   report's JSON does not fit in 16k output tokens: the model runs out of
   tokens mid-object, the JSON truncates, validation fails as "not valid
   JSON". This is the dominant failure mode — three of the last five live
   failures.
2. **Strict all-or-nothing boolean validation.** `validateAccount` (and the
   same pattern for personal-info, address, employer, public-record, and
   inquiry flags) rejected the WHOLE extraction if one account's
   `disputeNotation` was not a strict boolean. A model returning "Yes"/"No"
   for a boolean killed a 31-page read. (Live failure #1: `AMEX`.)
3. **A whole-report failure rendered as every page unreadable.**
   `lib/audit/extraction-pipeline.ts` marked ALL pages
   (`Array.from({length: pageCount})`) unreadable on ANY extraction failure —
   a validation/JSON failure, which says nothing about the pages, showed as
   "pages 1..31 couldn't be read" with a Retake button per page.
4. **No repair path.** A failed read had no retry short of re-uploading the
   whole report, and no partial result was ever kept.
5. **Secondary:** live `/api/status` showed persistence mirrorErrors 4,
   lastError `Supabase select staff_release_settings: column
   staff_release_settings.created_at does not exist (42703)`. Migration
   `0007_session6_staff.sql` creates `staff_release_settings` with
   `updated_at` but NO `created_at`, while
   `lib/integrations/hydration.ts:255` orders that table's rows by
   `created_at` — so every hydration of that table failed.

## 3. What changed

### Chunked extraction — `lib/audit/extract-model.ts`

- `CHUNK_PAGES = 5`. PDFs are split server-side with pdf-lib (already a
  dependency; no new library). One Haiku call per chunk, sequential, each
  with its own 120s timeout and 16,384 max tokens. The prompt for a chunk
  names its page range ("This file holds pages 6–10 of a 31-page report.
  Extract ONLY what appears on these pages… Page numbers in `pageNumber`
  are the full-report page numbers").
- `splitPdfIntoChunks` returns `null` on any pdf-lib failure (encrypted,
  corrupt, or not really a PDF — including the fake-bytes case, where
  `PDFDocument.load` succeeds but `getPageCount()` throws; the whole split
  is inside the try/catch). A `null` split, an image, or a short PDF falls
  back to the previous single-call path, which also gets one repair retry.
- `mergeChunkResults` merges per-chunk validated results into one
  `ReportContent`: personal info takes the first non-empty value per field;
  addresses/employers union by JSON; accounts dedupe on
  `creditor.toLowerCase()|lastFour`; inquiries on `company|date|type`;
  public records on `kind|filedDate|status`; `reportDate` /
  `reportNumberLastFour` first non-null; `unattributed` concatenated.
  Permanent IDs stay stable and unique — the S1-11 hash of bureau +
  itemType + lastFour + distinguisher is unchanged.
- `documentsFromMerged` builds one `ReportDocument` per bureau whose
  `pages` are the contributing chunk ranges (`readable: true`), so the
  audit's page accounting sees the pages actually read.
- `extractReportFromBytes` is now the orchestrator: PDF → try split → if
  more than one chunk, extract each chunk with one repair retry, record a
  per-chunk diagnostic on failure, and return `ok: true` with
  `partial: ChunkFailure[]` when at least one chunk succeeded; return
  `ok: false` with the FIRST chunk's reason (and a plain-words
  `userReason`) only when every chunk failed. A failed chunk never
  overwrites a previous good state.
- `userReasonForExtractionFailure(reason)` maps technical reasons to the
  plain words the UI shows (invalid JSON → "…couldn't read your report —
  the reader returned a result we couldn't use…", SSN → the existing
  plain wording, timeout → "…took too long…", not-connected →
  `EXTRACTION_NOT_CONNECTED_REASON`, no-bytes/unsupported-type → reason
  as-is, default → "…some details came back in an unexpected format…").

### Lenient boolean coercion — `lib/audit/extract-model.ts`

- `coerceBoolean` accepts `true`/`false`, `1`/`0`, `"true"`/`"false"`,
  `"Yes"`/`"No"`/`"yes"`/`"no"` (case-insensitive, trimmed), and
  `null`/`undefined` (→ absent). Anything else is `"invalid"`.
- `coerceLastFour` accepts a string of exactly 4 digits, or an integer
  number 1000–9999 (→ its 4 digits).
- Applied in `validateAccount` (lastFour + disputeNotation),
  `validatePersonalInfo` (ssnLastFour + deceased/fraudVictimFlag/
  identityTheftIndicator), `validateAddresses` (current/neverAssociated),
  `validateEmployers` (current), `validatePublicRecords`
  (vacated/paid/notMine), `validateInquiries` (freezeOrAlertInPlace), and
  `validateModelOutput` (reportNumberLastFour). Only a genuinely
  uninterpretable value rejects — and then it rejects that CHUNK, not the
  whole report. The ZIP/balance trap is unchanged: a 5+-digit run is NOT a
  rejection (ZIPs/balances are legitimate); dashed SSNs and 9-digit runs
  in free text are still refused.
- Removed the now-unused `isBoolOrNull`.

### Repair retry — `lib/audit/extract-model.ts`

- `extractChunkOnce` makes one call, parses, validates. On a validation
  failure or invalid JSON it returns the exact error as `repairNote`.
- `extractChunkWithRetry` retries the chunk ONCE with the exact validation
  error fed back to the model as a second text block in the prompt
  ("Your last answer had a problem: … Fix ONLY that and return the full
  JSON again."). A not-configured call failure returns immediately (no
  retry into a missing key). If the retry also fails, the chunk is recorded
  as failed with its plain-words reason; the rest of the report stands.

### Honest UI — pipeline, store, routes, pages

- `lib/audit/extraction-pipeline.ts`: on failure it NO LONGER marks pages
  unreadable — the `markPagesUnreadable` block is removed (the function
  itself stays exported in `lib/onboarding/upload.ts` for the retake flow
  and its tests). It still applies structural page-count detection to the
  slots, and calls `setFailed(current, result.userReason ??
  EXTRACTION_UNREADABLE_REASON)` so the banner shows the plain-words
  reason. On success it sets `current.extractionPartial =
  result.partial ?? null`.
- `lib/onboarding/store.ts`: `OnboardingSession` gains `extractionPartial:
  { startPage, endPage, reason }[] | null`, initialised to `null` in both
  session constructors, with a snapshot-hydration default.
- `app/api/onboarding/extraction/route.ts`: the response now returns
  `partial: session.extractionPartial ?? null`.
- `app/onboarding/page.tsx`: the wizard polls `data.partial` into state
  and, when the status is "ready" with failed pages, shows a warning box
  naming the failed page ranges and asking for a re-upload to retry them.
  The failed banner already displayed the failure reason — it now gets
  the plain-words `userReason` via the pipeline.
- `app/documents/page.tsx`: same partial warning inside the ready box
  ("Part of your report couldn't be read yet — pages 6–10. The audit
  below covers everything else. Upload the file again from onboarding to
  retry those pages."). Per-page Retake buttons are unchanged and remain
  only for genuinely unreadable pages.

### Staff settings fix — migration 0011

- `supabase/migrations/0011_staff_release_settings_created_at.sql` (new):
  `alter table staff_release_settings add column if not exists created_at
  timestamptz not null default now();` — additive only; Postgres fills
  existing rows with the default. The code that selects `created_at`
  (hydration ordering) is correct as written, so the table was fixed, not
  the select.
- Registered in `lib/foundation/migrations.ts` (`0011`,
  `staff_release_settings_created_at`, additive). The migration log now
  holds 11 entries; the session1/session6 count assertions were updated
  10 → 11.
- NOTE: this migration is in the repo only. It still has to be applied to
  the live Supabase project (Supabase dashboard SQL editor) before the
  mirror error clears in production — a code push does not run it.

## 4. Chunk-size rationale (token budget, not a guess)

- **5 pages per chunk.** A dense report page holds at most ~8 accounts.
  One account's JSON is ~120–200 output tokens, so a 5-page chunk tops
  out near 8,000 output tokens — about half the 16,384 cap, ~2× headroom
  even for a dense chunk. Input is ~1,000–2,000 tokens/page for Haiku's
  native PDF reading, so a chunk is ~5,000–10,000 input tokens.
- A 31-page report becomes 7 chunks; a 22-page report becomes 5. Smaller
  chunks (3–4 pages) would add more calls and more latency for little
  extra safety; larger chunks (8–10 pages) would push dense chunks toward
  the cap again. 5 pages is the middle that keeps the worst realistic
  chunk at ~half the cap.
- Chunks run sequentially (not parallel): each chunk's result feeds the
  merge in order, a failure is attributable to one page range, and total
  concurrency against the Anthropic key stays at one call at a time.

## 5. Tests

Full suite in the working tree at verification: **872/872 passing (39
files)**, `npx tsc --noEmit` clean, `npm run build` clean (all routes
render). Baseline at `fa626c7` was 844 tests; **this fix adds 9 tests**:
8 in `tests/real-report-extraction.test.ts` (new "chunked extraction —
long reports" describe block) + 1 in `tests/migrations.test.ts` (0011).
The 872 total also includes 19 tests from an unrelated, uncommitted
freeze change that was in the same working tree at verification time and
is NOT part of this commit.

New tests (all synthetic fixtures only — Jordan Lee / 123 Main St /
Springfield IL 62701; fake model via `__setAnthropicFetchForTests`):

- A real 12-page PDF built with pdf-lib extracts end to end in 3 chunks
  (5+5+2), an account split across a chunk boundary is deduped, pages
  1–12 are recorded on the document, and each chunk's prompt names its
  page range.
- Boolean coercion: "Yes"/1/1234/"No"/"false"/0 accepted with the right
  values; "maybe" fails the chunk, the repair retry runs (2 calls), and
  the read fails with a plain-words reason.
- Chunk retry on invalid JSON (repair prompt contains the exact error)
  and on a validation error (repair prompt contains the exact error).
- Partial failure: chunk 2 fails twice → result is ok with
  `partial: [{ startPage: 6, endPage: 10, reason: "The model output was
  not valid JSON." }]`, counts from chunks 1+3, pages 1–5 and 11–12 only.
- All chunks failing → read fails with the first chunk's reason and a
  plain-words user reason.
- Pipeline: a failed read marks NO pages unreadable (`unreadablePages`
  empty) and stores the plain-words reason.
- Pipeline + route: a partial read stores the good documents, reports
  `ready` with the failed pages, and `GET /api/onboarding/extraction`
  returns them.
- Migration 0011: SQL adds `created_at` to `staff_release_settings` and
  the migration log registers it as additive.

Also updated: the extraction-route exact-shape test (new `partial: null`
field) and the migration-count assertions (10 → 11).

Secret scan of the diff: clean. Only the pre-existing synthetic test key
`test-api-key-LEAK-CHECK-98765` appears (a fake, already in the file).
No real credential, name, or address in the diff.

## 6. Residuals — stated plainly

- **Per-chunk latency.** Chunks are sequential and each is its own model
  call. A 31-page report is ~7 calls; at the live ~10–20s observed for a
  5-page chunk, wall-clock is roughly 70–140s for a full report, vs 63s
  for the single (failed) call. The flow is async with status polling, so
  the user sees "reading" progress rather than a hang — but the wait is
  real, and it is longer than a single successful call would be.
- **The 120s timeout can still be exceeded by a chunk.** A very dense
  5-page chunk, or a slow connection to api.anthropic.com (live connection
  alone takes ~7–8s), can still pass 120s. When it does, that chunk fails
  with the timeout reason, gets one repair retry, and if it still fails it
  is recorded as a failed chunk (partial) — the whole report no longer
  dies, but those pages stay unread until a re-upload. The 120s
  per-chunk timeout was NOT raised. If live chunks time out, the next
  step is raising it or shrinking chunks to 3–4 pages — that decision
  needs live timings from a real re-upload.
- **Cost.** Per-chunk calls repeat the prompt and re-read the PDF
  context, so total input tokens rise ~10–20% vs a single call; output
  tokens are the same content split across calls. Each repair retry adds
  one extra chunk call. Haiku pricing ($0.10/$0.50 per MTok) keeps this
  small in dollars, but it is not free.
- **First live extraction still untested.** No real report has been read
  against the real Anthropic key. After this lands, michael must re-upload
  once; if a chunk fails live, `/api/status` diagnostics and the partial
  banner will say which pages and why.
- **Migration 0011 is not yet applied live** (see §3). Until it is,
  `/api/status` will keep reporting the `staff_release_settings`
  mirror error.
- **Out of scope, untouched:** Doc H still renders "Address shown on the
  validation notice" as its recipient address — that address comes from
  the validation notice the consumer holds, not the report, so it is a
  different letter's problem, not this fix's.
- **Concurrency note:** while this fix was being verified, an unrelated
  freeze change was being edited in the same working tree (its files are
  NOT in this commit). The 03:22 test run briefly showed failures from
  that in-flight work; the final 872/872 run was after it settled.
