# Upload fixes — build report

Date: 2026-11-20 (late). Status: **built + verified locally. Not pushed, not deployed, no live Storage or Anthropic call made.**

Three live problems in one build, per owner instruction 2026-11-20 23:09 CST:
1. Supabase Storage uploads fail live with HTTP 400 (license + utility bill).
2. No credit-report upload page in the onboarding wizard.
3. Every wizard screen takes ~10 seconds to move/load.

## Problem 1 — Supabase Storage HTTP 400 on first upload

### Diagnosis (verified in code, not taken on faith)

Live evidence: the owner uploaded a driver's license and a utility bill
in the wizard; both boxes showed "Supabase Storage refused the
request (HTTP 400)." — that text is `classifyStatus`'s generic 4xx
message in `lib/integrations/supabase-storage-client.ts`.

The code confirmed the diagnosis exactly:

- `putObjectOnce` never read the failure body. It called
  `classifyStatus(response.status, "PUT object")` on the status
  alone.
- `classifyStatus` produced `SUPABASE_STORAGE_NOT_FOUND` only for
  HTTP 404.
- `putObject` only ran `ensureBucketExists` + one PUT retry when the
  error code was `SUPABASE_STORAGE_NOT_FOUND`.

Supabase Storage reports a missing bucket as **HTTP 400 with
`"statusCode": "404"` inside the JSON body**
(`{"statusCode":"404","error":"Bucket not found","message":"Bucket
not found"}`), so the 400 fell into the generic "refused" branch,
`ensureBucketExists` never ran, the bucket was never created, and
every upload failed the same way forever. The bucket
`credit-enforcement-documents` therefore does not exist yet in the
live project — the first successful upload after this deploy will
create it (private, lazy, as designed).

### What changed (`lib/integrations/supabase-storage-client.ts`, `lib/integrations/file-store.ts`)

- New body-based classification: `parseStorageErrorBody` /
  `isBucketNotFoundBody` / `storageErrorDetail`. A body is
  bucket-missing when its `statusCode` is 404 (string or number),
  or its `error`/`code`/`message` contains "Bucket not found"
  (case-insensitive) — on ANY HTTP status.
- `classifyStatus` now takes the failure body. A bucket-missing
  body returns code `SUPABASE_STORAGE_BUCKET_NOT_FOUND`; every
  other failure keeps its previous code. The Storage API's own
  message is carried in a new server-side `detail` field on
  `SupabaseStorageError` (never shown to the user as-is, never
  contains the service-role key).
- All five failure paths (`putObjectOnce`, `getBucket`,
  `createBucket`, `getObject`, `createSignedUrl`) read the failure
  body before classifying, via a never-throwing `readFailureBody`.
  This also covers GET bucket answering 400 for a missing bucket,
  so `ensureBucketExists` fires either way.
- `putObject` triggers the existing `ensureBucketExists` + one PUT
  retry on `SUPABASE_STORAGE_BUCKET_NOT_FOUND` as well as on the
  old HTTP-404 `SUPABASE_STORAGE_NOT_FOUND`.
- A 400 whose body is NOT bucket-missing returns the original error
  with no bucket-create attempt (no behaviour change for genuine
  object errors).
- `detail` is threaded through `file-store.ts` (`PutResult` →
  `StoreUploadResult`) so server-side callers can see the API's
  reason. User-facing copy is unchanged: routes return `error`
  only. No eager bucket creation anywhere — lazy creation on first
  upload stays the design; it now actually fires.

### Tests

- `tests/supabase-storage-client.test.ts` (+3): PUT 400 with the
  live bucket-missing body → GET bucket 404 → POST bucket 200 →
  PUT retry 200 → success (4 requests, private bucket); PUT 400
  with a non-bucket body → original error, `detail` carries the
  API message, no bucket-create call; GET bucket 400 with a
  bucket-missing body → `ensureBucketExists` still creates it.
  The existing HTTP-404 path test still passes unchanged.
- `tests/file-store.test.ts` (+1): a failed Supabase PUT carries
  the API's message in `detail` while the user-facing error stays
  plain words (status only).

## Problem 2 — credit-report upload restored in the wizard

### History

The wizard's Documents step used to have the report upload box (one
merged file, or three separate files). On 2026-11-19 the owner
ordered it removed and replaced with driver's license + utility bill
boxes; the report upload moved to the homepage entry. On 2026-11-20
23:09 CST the owner reversed that: "There is now not a page to
upload your credit reports in the onboarding wizard. Fix it!"
Latest instruction wins — the reversal is recorded in code comments
on the Documents step and in `lib/onboarding/steps.ts`.

### What changed (`app/onboarding/page.tsx`, `lib/onboarding/steps.ts`)

- The "Upload a report" box is back on the Documents step, below
  the license + bill boxes: merged / three-separate toggle, drop
  zones, per-bureau slots list (report date, masked report number,
  page count, unreadable pages with per-page Retake actions).
- Restored `uploadFile` (POST `/api/onboarding/upload`, base64
  bytes), `retakePage`, and the `uploadMode` / `separateBureau` /
  `dragOver` / `retakeNote` / `lastStored` state — adapted to the
  current glass styling (the pre-removal code was recovered with
  `git show c6f2cd7^:app/onboarding/page.tsx`). The upload route
  and extraction polling were already built and are untouched.
- The report inputs accept
  `application/pdf,image/png,image/jpeg,image/webp` and have NO
  `capture=` attribute on any file input (iOS offers Files, Photos,
  or camera — never camera-only). "Got it" still advances with
  nothing selected: the upload is optional, same as the license /
  bill boxes.
- The walkthrough and "I'm stuck getting my reports" helpers stay
  on the home-page upload entry (not restored here); the failed /
  partial read blocks now say "Upload the file again above" and
  keep the "Get help getting your reports" link home.
- Step copy updated: the documents message now says reports upload
  here first (133 words, 2 paragraphs, no "?", 3 key points —
  within the enforced rails); headline "Your reports, license, and
  a bill open your file". The in-page section heading is now "Your
  documents".

### Tests

- `tests/documents-step-rework.test.ts`: the absence assertions
  are inverted to presence assertions (report box, toggle, drop
  copy, upload route, bureau select, retake actions); a new test
  asserts the report input accepts PDFs with no `capture=`;
  the status-line test now expects the pointer to the upload box
  above; the step-copy test expects reports/license/bill here.
  Coverage updated, not deleted.
- `tests/upload-picker.test.ts`: the wizard now contains
  `application/pdf` (report input) alongside the images-only
  identity inputs — the old "wizard has no PDF" assertion is
  replaced, not removed.

## Problem 3 — wizard screens take ~10 seconds

### Recon

- Each wizard step submit makes a model call under the II.4/II.5
  contract, and the connection to api.anthropic.com takes ~7–8s
  from Render plus generation — browser walkthroughs measured
  ~10s per advance. A cold free-plan start is 30s+, so this is
  the model wait, not a cold start.
- `ensureHydrated()` runs on every step-route call, but it is
  once-per-process (a `hydrated` flag short-circuits after the
  first call), so it is NOT a per-step cost after the first step
  in a process. The first step after a cold start pays it once.
  No change made there.
- No other per-step latency was found: step renders, profile
  rebuilds, and saves are in-memory and fast.

### What changed (`lib/integrations/anthropic-client.ts`, `package.json`)

- New dependency `undici@^8.13.1` (the only new dependency; the
  `undici` package was not installed before — Node's global fetch
  is built on undici but does not expose its Agent).
- A dedicated undici keep-alive Agent (`keepAliveTimeout` 60s,
  `keepAliveMaxTimeout` 600s), created lazily on the first real
  (non-test) call and shared for the process, is now the fetch
  dispatcher for api.anthropic.com (`getAnthropicDispatcher()`).
  The TLS connection survives between wizard steps (a step takes
  ~10s, well inside the 60s window) instead of being
  re-established every step. If the server or a proxy closes the
  connection early, the next call simply opens a new one.
- Unchanged, as instructed: the II.4/II.5 contract, the 30s
  timeout, the 4096 output cap, the model (Haiku), and the number
  of model calls. The wizard does not advance optimistically and
  no model call is skipped. Test-injected fetches never touch the
  Agent.

### Tests

- `tests/anthropic-keepalive.test.ts` (new, 4 tests): the
  dispatcher is one shared undici Agent; the timeouts are 60s /
  600s; the real fetch path passes the shared Agent as
  `dispatcher` (global fetch stubbed — no network); the call
  contract (text, model, token counts) is unchanged.

### What is still unproven live

- **The latency gain is unproven.** The wiring is proven locally
  (the stubbed-fetch test shows the dispatcher is passed), but
  whether the connection actually stays warm between steps on
  Render — and how many seconds it saves, if any — can only be
  measured by a browser walkthrough after deploy. The change is
  harmless if it saves nothing (same fetch, same contract, only
  connection reuse), so it is kept and labelled unproven here.
  If the walkthrough shows no improvement, the next suspects are
  time-to-first-token / generation time, not the connection.

## Verification

- `npm test`: **1172/1172 pass** (1163 baseline + 9 new: 3
  storage client, 1 file-store, 1 documents-step-rework net,
  4 keep-alive).
- `npx tsc --noEmit`: exit 0.
- `npm run build`: clean.
- Secret scan of the diff against 549b204: clean — no credential
  patterns, no full SSN, zero "Inlow", no real address or phone
  (fixtures stay synthetic, Jordan Lee / Springfield IL).
- Two failures found and fixed during verification (both mine,
  not pre-existing): the restored Retake button used `text-white`
  on light glass (glassmorphism test) — now `text-neon`; the
  keep-alive test's fake key matched the session-7 secret regex
  — now uses the established `test-api-key-LEAK-CHECK-98765`
  marker.

## Files changed

- `lib/integrations/supabase-storage-client.ts` — body-based
  bucket-missing classification, `detail` field, failure-body
  reads on all paths.
- `lib/integrations/file-store.ts` — `detail` threaded through
  `PutResult` → `StoreUploadResult`.
- `app/onboarding/page.tsx` — report upload panel, state, and
  callbacks restored; status copy updated.
- `lib/onboarding/steps.ts` — documents message/headline/
  key points/avatar script updated for the restore.
- `lib/integrations/anthropic-client.ts` — undici keep-alive
  dispatcher.
- `package.json`, `package-lock.json` — `undici@^8.13.1`.
- Tests: `tests/supabase-storage-client.test.ts`,
  `tests/file-store.test.ts`,
  `tests/documents-step-rework.test.ts`,
  `tests/upload-picker.test.ts`,
  `tests/anthropic-keepalive.test.ts` (new).

## Still unproven live (parent to verify)

1. A real license/bill/report upload returning stored — proves
   the lazy bucket creation fires on the live 400 body and the
   bucket `credit-enforcement-documents` now exists. (First
   upload after deploy; no live Storage call was attempted here.)
2. A real browser walkthrough of the wizard: report upload box
   present on the Documents step, "Got it" advancing with nothing
   selected, and per-step advance time (the keep-alive gain).
3. The first live extraction against a real report is still
   unconfirmed from the owner (pre-existing — the restored upload
   box is the path to it).

## Residuals

- The `SupabaseStorageError.message` for a bucket-missing PUT
  now names the operation ("bucket does not exist yet (PUT
  object)") — plain words, no bucket name. The bucket NAME is
  never in a user-facing string; it appears only in server-side
  logs/status notes that already named it.
- `getBucket`'s explicit HTTP-404 branch still returns
  `SUPABASE_STORAGE_BUCKET_NOT_FOUND` regardless of body; the new
  body check covers the 400 shape on top of it.
- The retake button's pink (`text-neon`) text on light glass
  matches the link treatment elsewhere on the page.
