# S3 file storage — build report

Date: 2026-11-19. Status: **built + verified locally. Not pushed, not
deployed, no AWS resource created, no real AWS call made.** No AWS
credentials and no bucket exist on file.

## What was built

**`lib/integrations/s3-client.ts` (new)** — S3 over plain `fetch`
with AWS Signature Version 4 signing implemented in this file
(crypto via Node's built-in `crypto`). NO AWS SDK dependency — the
same precedent as the Anthropic client (plain fetch) and the SMTP
client (raw net/tls). Operations: PUT, GET, DELETE, HEAD, and
presigned GET URLs. Region from env, default `us-east-2`.

- Signing is correct and verified: the SigV4 implementation
  reproduces the AWS-published test suite vector
  (`get-vanilla-query-order-key-case`) **exactly** — same canonical
  request and same signature
  `b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500`
  (see `tests/s3-client.test.ts`). My first guess at the IAM worked
  example's expected signature did not match; the suite vector is
  the authority, and the implementation matches it.
- PUT requests `x-amz-server-side-encryption: AES256` and sends
  `x-amz-content-sha256` (hex of the body); GET/HEAD/DELETE use the
  empty-payload hash; presigned URLs use `UNSIGNED-PAYLOAD`.
- 15s timeout per attempt; 5xx/timeout/network are transient and
  retried (max 3 attempts); 4xx fail immediately; 403 maps to
  `S3_AUTH_FAILED`. 200 is the only success evidence for PUT/GET
  (200/204 for DELETE; HEAD 404 means "does not exist", a successful
  answer, not an error).
- The secret key is used only inside the HMAC computation. It never
  appears in any returned object, diagnostic, URL, header, or error
  message. Fake-fetch injection for tests (`__setS3FetchForTests`).

**`lib/integrations/file-store.ts` (new)** — the byte store behind
the existing metadata.

- Keys are built only here: uploads live under
  `uploads/<consumer>/<session>/<bureau>/<file>`, letters under
  `letters/<consumer>/<document>/v<version>.txt`. File names are
  sanitized (no separators, no `..`); download keys are validated
  against the same two prefixes.
- `storeUploadBytes`: validates type/size (25 MB cap, PDF/images
  only), PUTs to S3 when configured, and degrades to `"session-only"`
  on any failure — the metadata record is still saved and the
  document is never lost.
- `archiveLetterToS3`: PUTs a signed letter's body; returns ok ONLY
  on an S3 200. The caller records `s3Key` / `s3StoredAt` only on ok.
- `getDownloadUrlForKey`: presigned GET URL, 15 minutes.

**Wiring**

- Upload route (`app/api/onboarding/upload/route.ts`) now accepts
  optional base64 `fileData`; the onboarding page sends the file
  bytes and shows the real storage outcome ("stored securely in
  private cloud storage" vs "held for this session only"). Metadata-only
  uploads still work and stay "session-only".
- `UploadRecord` gained `stored: "session-only" | "s3"` and
  `s3Key: string | null`.
- `DisputeDocument` gained `s3Key` / `s3StoredAt` (null until signed
  and archived). The engine archives the letter body in `signAndSend`
  after signing + authorization; a failure or an unconfigured S3
  never blocks signing or mailing. Drafts that are never signed are
  not archived — their body lives in the Postgres snapshot. The key
  has no typed Postgres column; the whole-record snapshot carries it
  (same pattern as the consumer profile).
- New download route `GET /api/documents/[id]/download?sessionId=…`:
  checks the session's consumer owns the document, requires the
  letter to have an `s3Key` (409 otherwise), and returns a presigned
  URL. No raw bytes are proxied and no public S3 URL is produced.
- `/api/status` (still force-dynamic) now reports an "S3 storage
  (AWS)" entry; the Supabase entry is renamed "Supabase (Postgres,
  RLS, Auth)" — storage is S3's job now. All "Supabase Storage"
  mentions in code comments and UI copy updated to S3.
- Env vars declared in `.env.example` and `render.yaml` (no values);
  `DEPLOY.md` Step 3 updated.

## Verification

- `npm test`: **314/314 pass** (286 prior + 28 new: 17 S3 client,
  11 file-store).
- `npx tsc --noEmit`: exit 0.
- `npm run build`: exit 0, **63 pages** (62 prior + 1 download route).
- Secret scan of the diff: clean — only fake `LEAK-CHECK` /
  `AKIDEXAMPLE` markers in tests and empty placeholders in
  `.env.example`; no real key, no `AKIA` value.

## What is real vs awaiting

- Real: the S3 client (SigV4 verified against the AWS suite),
  the file-store wiring, the upload/download routes, the status
  entry, 314 tests.
- Awaiting: an AWS bucket and IAM credentials. Until both exist, S3
  reports `NOT_CONFIGURED`, uploads stay "session-only", and letters
  stay in the Postgres snapshot.
- Not verified: a live S3 call end-to-end — needs the bucket +
  credentials, not attempted here.

## Security properties

- Objects are private by construction: no public ACL, no public
  URL, server-side encryption requested on every PUT.
- Downloads are presigned URLs that expire in 15 minutes; the URL
  carries the access key id in the Credential parameter (normal for
  presigned URLs) and never the secret.
- Keys cannot escape their prefixes (sanitized file names, validated
  download keys).
- The secret never appears in logs, diagnostics, errors, or API
  responses.

## Steps michael must take in AWS

1. **Create the bucket** (AWS Console → S3 → Create bucket):
   - Name: `credit-enforcement-documents` (suggested; must be
     globally unique — if taken, add a suffix, e.g.
     `credit-enforcement-documents-2026`).
   - Region: **US East (Ohio) us-east-2**.
   - **Block all public access**: on (all four boxes checked).
   - **Default encryption**: on (SSE-S3 / AES-256).
   - Versioning: optional; leave off unless you want it.
   - No public bucket policy, no public ACL — ever.
2. **Create an IAM user for the app** (IAM → Users → Create user,
   e.g. `muse-os-s3`):
   - Attach a policy allowing **only this bucket**, e.g.:
     `s3:PutObject`, `s3:GetObject`, `s3:DeleteObject`,
     `s3:ListBucket` on `arn:aws:s3:::credit-enforcement-documents`
     and `arn:aws:s3:::credit-enforcement-documents/*`.
     (Least privilege: the app never needs to create/delete buckets
     or list other buckets.)
   - Create an **access key** for the user (programmatic access) and
     copy the Access Key ID + Secret Access Key. The secret is shown
     once — save it somewhere safe.
3. **Paste four values into Render** (service
   `muse-ai-credit-enforcement-os` → Environment), after the code
   is deployed:
   - `AWS_REGION=us-east-2`
   - `AWS_ACCESS_KEY_ID=<the key id>`
   - `AWS_SECRET_ACCESS_KEY=<the secret>`
   - `S3_BUCKET=credit-enforcement-documents` (or the actual name)
4. Verify: `/api/status` should show "S3 storage (AWS)"
   `CONFIGURED_UNVERIFIED`. Then upload a report and confirm the
   record comes back `"stored": "s3"`.

## Known gaps / follow-ups (not built here)

- Uploads go through the Render service as base64 in the request
  body (25 MB cap). A future optimization is presigned direct upload
  from the browser to S3; not needed at current volume.
- Identity images (photo ID / proof of address) are still recorded
  as checkboxes only — no bytes are uploaded for them, so they are
  not stored in S3. If image bytes are ever uploaded, they should go
  through the same file-store with an `identity/` prefix.
- The download route checks the session id (the app's only
  ownership check today); real consumer auth is still outstanding
  (see DEPLOY.md Step 5).
