# Supabase Storage file storage — build report

Date: 2026-11-20. Status: **built + verified locally. Not pushed, not
deployed, no live Storage call made.** No bucket created, no live
call attempted.

## Why

The AWS account signup stalled at the billing step (AWS would not
accept the user's card), so S3 has no bucket and no credentials and
reports NOT_CONFIGURED live. The user chose Supabase Storage
instead: it is part of the Supabase project already connected to
this app (project wzdxomjbwkjivtcmbggg, Free plan, no card on
file), and the Render service already has `NEXT_PUBLIC_SUPABASE_URL`
+ `SUPABASE_SERVICE_ROLE_KEY` set. S3 stays in the app as the later
alternative (see below).

## What was built

**`lib/integrations/supabase-storage-client.ts` (new)** — Supabase
Storage over plain `fetch`, NO new dependency. The
@supabase/supabase-js package is already installed for the Postgres
data layer, but this client follows the same precedent as the S3
client (plain fetch), the Anthropic client (plain fetch), and the
SMTP client (raw net/tls): the transport is explicit, the timeout
and retry budget are ours, and tests inject a fake fetch. Endpoints
verified against the Supabase Storage API docs:

- `POST /storage/v1/object/{bucket}/{path}` (upload, `x-upsert: true`)
- `GET /storage/v1/object/{bucket}/{path}` (download)
- `POST /storage/v1/object/sign/{bucket}/{path}` with
  `{"expiresIn": 900}` → `{"signedURL": "/storage/v1/object/sign/…?token=…"}`
  (full URL = project URL + that path)
- `GET /storage/v1/bucket/{id}` (bucket check)
- `POST /storage/v1/bucket` with `{"id","name","public": false}` (private bucket)

Operations: PUT, GET, signed URL, bucket check/create, and
`ensureBucketExists`. No DELETE (same as the S3 client — "Remove"
unlinks only).

- The service-role key travels only in the `Authorization: Bearer`
  header (plus the `apikey` header the Supabase gateway requires),
  server-side only. It never appears in any returned object,
  diagnostic, URL, or error message. Fake-fetch injection for tests
  (`__setSupabaseStorageFetchForTests`).
- 15s timeout per attempt; 5xx/timeout/network are transient and
  retried (max 3 attempts); 4xx fail immediately; 401/403 map to
  `SUPABASE_STORAGE_AUTH_FAILED`. 200 is the only success evidence
  for PUT/GET/signed-URL/bucket-create (201 also counts for PUT and
  bucket create; 409 on bucket create means "already exists" and
  counts as success).
- **Lazy bucket creation:** a PUT that answers 404 ("Bucket not
  found") triggers one bucket-create attempt (private,
  `public: false`) and a single PUT retry. The /api/status check
  never creates the bucket — it only reads configuration.

**`lib/integrations/file-store.ts` (rewired)** — the byte store now
routes through the active provider:

- `getStorageProvider()`: `STORAGE_PROVIDER=s3` selects the S3
  client; anything else (including unset) selects Supabase Storage,
  the live default. `isStorageConfigured()` follows the active
  provider.
- Same key layout as S3: `uploads/<consumer>/<session>/<bureau>/<file>`,
  `uploads/<consumer>/<session>/merged/<file>`,
  `letters/<consumer>/<document>/v<version>.txt`,
  `identity/<consumer>/<kind>-<name>`,
  `correspondence/<consumer>/<agency>-<name>`. Same degradation
  contract: an upload degrades to "session-only" when storage is
  unconfigured or the PUT fails — never recorded as stored without
  a provider 200. Identity images keep their no-fallback contract
  (503 when storage is unconfigured). Letters are archived at
  signing; a storage failure never blocks signing/mailing. The
  25 MB upload cap is still enforced at the route and in
  `validateUploadFile` (tested on the Supabase path).
- `getDownloadUrlForKey` is now **async**: S3 presigns locally, but
  a Supabase signed URL needs one POST to /object/sign. Callers
  updated: the download route (`await`) and `fetchIdentityImageDataUrl`
  (already async). Signed URLs live 15 minutes on both providers.
- New summaries: `getSupabaseStorageSummary()` and
  `getActiveStorageSummary()`; `getS3StorageSummary()` kept.

**Naming note (deliberate):** the persisted contract still says
"s3" — the `StoredState` value `"s3"`, the `s3Key` record fields,
`archiveLetterToS3`, `isValidS3Key` — because those values are
already stored in session snapshots, API responses, and the wizard.
They now mean "stored in the configured object store" (Supabase
Storage by default, S3 when `STORAGE_PROVIDER=s3`), not "stored in
AWS S3". Renaming them would break stored records for no behaviour
gain.

**Wiring**

- `/api/status` now reports a **"Supabase Storage"** entry:
  CONFIGURED_UNVERIFIED when the project URL + service-role key are
  present (note names the bucket and that it is created lazily),
  NOT_CONFIGURED otherwise. The **"S3 storage (AWS)"** entry is kept
  as-is (still NOT_CONFIGURED live) and its note now says S3 is the
  later alternative.
- The download route's 409 message, the identity-images 503
  fallback, and the freeze-correspondence note now say "storage"
  instead of "S3"; the unconfigured error names the active provider
  ("Supabase Storage is not configured." / "S3 storage is not
  configured.").
- Env vars declared in `.env.example` and `render.yaml` (no values):
  `STORAGE_PROVIDER`, `SUPABASE_STORAGE_BUCKET` (default
  `credit-enforcement-documents`). The S3 vars stay declared for the
  later alternative.
- `DEPLOY.md` Step 3 updated: Supabase Storage is the live path
  (same credentials as Step 2, no separate keys, no card, bucket
  auto-created); S3/AWS is the later alternative. The "still needed"
  list no longer asks for an S3 bucket + AWS keys.

## Verification

- `npm test`: **1162/1162 pass** (1135 prior + 27 new: 18 Supabase
  Storage client, 9 file-store provider-routing).
- `npx tsc --noEmit`: exit 0.
- `npm run build`: exit 0, **93 pages**.
- Secret scan of the diff (tracked + new files): clean — only fake
  `LEAKCHECK` / `SB-FAKE-…` markers in tests and empty placeholders
  in `.env.example`; no real key, no "Inlow", no full SSN, no real
  address or phone. All fixtures stay synthetic (Jordan Lee /
  Springfield IL convention; never the Houston or Gulf Shores
  addresses or the phone number from the AWS signup).
- One test failure during the build, fixed in the test (not the
  code): the PUT-404 bucket-create test scripted 3 responses, but
  `ensureBucketExists` does a GET check before the POST create, so
  the real sequence is 4 requests (PUT 404 → GET bucket 404 → POST
  bucket → PUT retry). The test now asserts all four.

## What is real vs awaiting

- Real: the Supabase Storage client (endpoints verified against the
  docs), the file-store provider routing, the status entries, 1162
  tests.
- Awaiting: a live Storage call end-to-end. **No new secrets need
  pasting for the default path** — the Render service already has
  the project URL + service-role key, and the bucket defaults to
  `credit-enforcement-documents`. After this code deploys,
  `/api/status` should show "Supabase Storage"
  CONFIGURED_UNVERIFIED with no env change. Then upload a report
  and confirm the record comes back `"stored": "s3"` — that is the
  live proof. The first successful upload also proves the lazy
  bucket creation (the bucket does not exist until then).
- Not verified: a live Storage call of any kind — not attempted here
  (no live credentials in this environment).

## Security properties

- Objects are private by construction: the bucket is created with
  `public: false`, no public URL is ever produced, downloads are
  signed URLs that expire in 15 minutes.
- The service-role key never appears in logs, diagnostics, errors,
  URLs, or API responses — only in the server-side auth headers.
- Keys cannot escape their prefixes (sanitized file names, validated
  download keys, per-segment URL encoding).
- The bucket is never created by a read-only check (/api/status).

## Known gaps / follow-ups (not built here)

- Uploads go through the Render service as base64 in the request
  body (25 MB cap). A future optimization is a signed direct upload
  from the browser to Storage; not needed at current volume.
- Neither storage client has a DELETE operation — "Remove" unlinks
  the session record only, never deletes bytes (same as S3).
- The download route checks the session id (the app's only
  ownership check today); real consumer auth is still outstanding
  (see DEPLOY.md Step 5).
- The AWS account signup is paused at the billing step (email
  verified, root password saved in Vault). If it is ever completed,
  S3 becomes usable by setting `STORAGE_PROVIDER=s3` plus the four
  AWS env vars in Render — no code change needed.
