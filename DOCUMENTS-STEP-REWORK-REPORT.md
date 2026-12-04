# Documents Step Rework — Report

**Date:** 2026-11-19 (evening CST)
**Scope:** Onboarding wizard, Step 3 of 7 — Documents. The step's copy described three things (government photo ID, proof of address within 60 days, credit reports) but its UI only had a credit-report upload box; identity images were checkboxes only in the wizard.

## What changed

### 1. The report upload box is gone from the wizard's Documents step
- `app/onboarding/page.tsx`: the entire "Upload a report" panel was removed — merged / three-separate tabs, drop zones, per-bureau slot list, per-page retake buttons, and the report `uploadFile` callback. Reports are uploaded on the home page now.
- The First Look card and the "Reading your report…" / failed / ready / partial-read status blocks are untouched in behaviour; the failed and partial blocks now point at the home page for re-upload instead of opening the (removed) stuck panel in the wizard.

### 2. Two identity upload boxes in the step
- `app/onboarding/page.tsx`: a driver's license box (`photo-id`) and a utility bill box (`proof-of-address`), each with a pure SVG/CSS illustration (generic card with silhouette and blank lines; generic paper bill with bolt and blank lines — no real person's document, no photo), a label, a description, and a file input.
- File inputs accept `image/jpeg,image/png,image/webp,application/pdf` and have **no `capture` attribute ever** — the picker offers Files, Photos, or camera. Each box shows upload state ("Uploading…"), the uploaded file name, "Stored securely.", and Replace / Remove buttons.
- Each upload posts to the existing `POST /api/documents/identity-images` backend (no new storage path; keys stay `identity/<consumer>/<kind>-<name>`). The response's `stored` state is shown honestly: on success, "Stored securely in private cloud storage." Identity images have **no session-only fallback** — the route answers 503 when S3 is unconfigured, and the box shows that error as-is instead of claiming storage.

### 3. Report status in the step (no box)
- When reports are uploaded: `Your reports are uploaded (3 of 3 uploaded) — they're being read.` (once read: "they've been read. Your First Look is above.").
- When none are uploaded: `No reports uploaded yet — upload them on the home page to start your audit.` with a link to `/`.

### 4. Walkthrough and "I'm stuck" helpers moved to the home page
- `lib/marketing/report-upload.tsx`: the "How to get your reports" walkthrough (6 verified steps, Back/Next, verification line, AnnualCreditReport.com link) and the "I'm stuck getting my reports" panel (phone 1-877-322-8228, mail to P.O. Box 105281, Atlanta, GA 30348-5281, and the message-the-case-team form) now live under the home-page upload entry, so the help isn't lost.
- Difference from the wizard version: the home page has no session until one is needed, so the first case-team message creates a session on demand and reuses it. The per-session walkthrough-step memory in `localStorage` was dropped with the move (no session exists on the home page to key it to); the walkthrough starts at step 1 there.

### 5. Wizard and Documents page share one stored identity-image record
- `lib/onboarding/store.ts`: new `identityImages` field on `OnboardingSession` (`{ photoId, proofOfAddress }`, each `{ s3Key, fileName } | null`), initialized in `createSession` / `shellSession` and defaulted on hydration of old snapshots. The whole-aggregate snapshot mirror carries it; no migration.
- `app/api/documents/identity-images/route.ts`: POST now records the image on the session **only on an S3 200** and returns `{ s3Key, stored: "s3", fileName }`. New `GET ?sessionId=` returns the shared record (the read both pages use on load). New `DELETE { sessionId, kind }` clears one kind from the record. The S3 object itself is **not** deleted — the S3 client has no delete operation; unreferenced, it is never read or attached again. The UI says "removed from your file", never "deleted".
- `app/api/onboarding/session/route.ts`: the session summary now includes `identityImages`.
- `app/onboarding/page.tsx`: loads the shared record on session resume; a license uploaded on the Documents page already shows as attached here.
- `app/documents/page.tsx`: loads the shared record on session load (file name shown next to "Uploaded — ready to attach."), and gains a Remove button per image.

### 6. Spoken copy updated
- `lib/onboarding/steps.ts` (documents step): headline "Your license and a bill open your file"; message now directs the customer to upload their license and bill here and notes reports come from the home page (122 words, 2 paragraphs, first paragraph 367 chars — inside the II.5 rails). Avatar script, key points updated the same way. `nextQuestion`, `inputType` (multi_select), quick replies, CTA, and `minutesRemaining` are unchanged.
- `lib/onboarding/model.ts`: the II.4 documents playbook paragraph updated for consistency ("The identity upload boxes sit directly under this message… reports are uploaded on the home page"). The II.4/II.5 contract (questions, quick replies, validation enums) is otherwise untouched.

## Files touched
- `app/onboarding/page.tsx` — report panel removed; identity boxes + report-status line added
- `lib/marketing/report-upload.tsx` — walkthrough + stuck helpers moved here
- `app/documents/page.tsx` — shared-record load, file names, Remove buttons
- `lib/onboarding/store.ts` — `identityImages` session field
- `lib/onboarding/steps.ts` — documents step copy
- `lib/onboarding/model.ts` — II.4 documents playbook paragraph
- `app/api/documents/identity-images/route.ts` — session recording, GET, DELETE, `stored` in response
- `app/api/onboarding/session/route.ts` — `identityImages` in session summary
- `tests/documents-step-rework.test.ts` — 21 new tests (new file)
- `tests/tier4.test.ts` — stuck-state test now reads `lib/marketing/report-upload.tsx` (help moved)

## Test results
- `npm test`: **1048/1048 pass** (50 files; was 1027, +21 new)
- `npx tsc --noEmit`: clean
- `npm run build`: succeeds; `/onboarding` and `/documents` build
- New tests cover: boxes render with their pictures; no "Upload a report" box in the step; report-status line when uploaded / home-page link when not; identity upload posts to the identity-images route and stores (`stored: "s3"`, key `identity/<consumer>/<kind>-<name>`); no `capture=` anywhere in the wizard, the new boxes, the home-page upload, or the Documents page; wizard + Documents page share the stored images (POST then GET returns the same record; session summary carries it; DELETE clears one kind and leaves the other); 503 + nothing recorded when S3 is unconfigured; PDF rejected by the image-only backend with a plain reason.
- Test data is synthetic only (consumer `test-identity-consumer`, files `license.jpg` / `utility-bill.png`); no real consumer data, no live S3 (mocked fetch, fake credentials).

## Deliberately left out / known limitations
- **PDFs are accepted by the file input but rejected by the backend.** The task specified accept images/PDF; the existing S3-04b backend accepts only JPEG/PNG/WebP (images are printed into dispute letters). A PDF upload fails with the plain server message "Identity images must be JPEG, PNG, or WebP." — honest, but a worse experience than accepting the PDF. If PDF scans should work, the follow-up is a PDF-to-image conversion step (or an image-only accept); not done here because it would change the S3-04b letter-printing contract.
- **Remove unlinks, does not delete bytes.** DELETE clears the session record; the S3 object remains in the private bucket, unreferenced and never read again. A true delete needs a signed S3 DELETE in `lib/integrations/s3-client.ts`, which does not exist.
- **The Documents page identity inputs still accept images only** (unchanged from before); the wizard boxes accept images/PDF per the task. The two surfaces now differ on PDF — see the PDF note above.
- **No live verification against a real S3 bucket** — S3 is still NOT_CONFIGURED in this environment, so the live path returns the honest 503 until credentials are supplied. The success path is verified with the mocked S3 fetch only.
- **Per-page report retake buttons are gone from the wizard** with the slot list; a failed page is retried by re-uploading on the home page (the partial-read banner says so).
- **Not pushed.** Committed locally only; the coordinator verifies and pushes.
