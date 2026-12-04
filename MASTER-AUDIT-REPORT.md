# MASTER AUDIT REPORT — Credit Enforcement MUSE OS (Phase 1, read-only)

- **Date:** 2026-11-20 23:14 CST – 2026-11-21 05:21 UTC
- **Repo:** `~/workspace/muse-ai-credit-enforcement-os/`, branch `main`
- **HEAD audited:** `549b204` — "Wizard logo uses the optimized 53KB header WebP, not the 499KB original"
- **Method:** read-only coordinator audit. Seven child auditors (one per area) inspected code, not reports; every finding below carries `file:line` evidence from HEAD `549b204`. Live HTTP checks by curl only (status codes, timings, served HTML). No live browser was available to this audit — anything needing one is listed in §11 as "needs browser verification" and is **not** claimed as verified. No application code was changed by this audit, nothing was pushed, and the full test suite was not re-run (see §12 for the suite state as observed).
- **Concurrent-work caveat:** a fix build (live upload HTTP 400 + wizard report-upload restore + 10s latency) ran concurrently. At audit start the tree was clean at `549b204`; by audit end `git status` showed 11 modified files + 1 new test file, uncommitted, from that build. Findings below are against committed HEAD `549b204` unless marked "fixed in working tree". The upload-400 fix was verified in the uncommitted diff by area E (E-01) but was **not** committed, deployed, or live-verified by this audit.
- **Child reports (working papers):** `/tmp/master-audit/a-routes.md`, `b-wizard-uploads.md`, `c-audit-documents.md`, `d-ops.md`, `e-data-auth.md`, `f-ai-perf.md`, `g-design-mock-errors.md`.

## Verdict

The application is substantially built and honest about its limits, and the audit found **zero Blockers**. The rules engines (audit classification, drafting gates, notification gates, freeze evidence rules) are sound and genuinely enforced. The material problems are concentrated in four places: (1) **wiring gaps** — correct rules whose inputs never arrive on the real UI path (§1692g Collector-only route, audit inputs, second-pass-adjacent hooks); (2) **latency** — the wizard step advance is synchronously gated on a ~9.4s model call, ~40% of which fail validation and fall back to static text anyway; (3) **auth-shaped holes** — staff/consumer read endpoints take a client-supplied id with no authentication while only mutations are locked; and (4) **copy that has gone stale since storage went live** — the privacy page says files are not kept in cloud storage and promises permanent erasure that has no implementation. Three items the owner already reported (no report upload in the wizard, the Supabase 400, the 10s screens) were in-progress in the concurrent fix build and are tracked in §3, not duplicated as findings.

## Severity counts

| Severity | Count |
|---|---|
| Blocker | 0 |
| Major | 35 |
| Minor | 45 |
| Cosmetic | 14 |
| **Total findings** | **94** |
| In-progress items (concurrent fix build, §3) | 3 |

Per area: A routes 2/6/3 · B wizard+uploads 8/11/3 · C audit+documents 5/9/2 · D ops 4/5/1 · E data+auth 6/6/2 · F AI+perf 4/5/2 · G design+mock+errors 6/3/1 (Major/Minor/Cosmetic). Counts are per-area as reported; §8 notes the overlaps, so the deduplicated unique-issue count is slightly lower (~90).

## Top 10 findings

| # | ID | Severity | Finding | Evidence |
|---|---|---|---|---|
| 1 | D-S1 | Major | Staff read endpoints (case/queues/review/consumers) and consumer message/preference endpoints take a client-supplied id with **no authentication** — masked case data, message threads, queues, and preference changes (including granting text consent) are publicly reachable by guessing a consumerId. Only mutations are locked. | `lib/staff/store.ts:51-63`, `lib/staff/guards.ts:86-90`, `app/api/staff/case/route.ts:17-29`, `app/api/messages/route.ts:18-44`, `app/api/command-center/preferences/route.ts:36+` |
| 2 | E-01 / B-IP-2 | Major (fix in tree, unverified live) | Live identity/report uploads fail with Supabase HTTP 400 because "Bucket not found" arrives as HTTP 400 with `statusCode: "404"` in the body, while lazy bucket creation only fired on HTTP 404 — so the bucket was never created. Fixed in the uncommitted working tree (body-parsed detection + retry); still needs a live first-upload check after deploy. | `lib/integrations/supabase-storage-client.ts` (classifyStatus / putObject); live screenshot 2026-11-20 23:09 CST |
| 3 | B-IP-1 / B-M-1 | Major (fix in progress) | No credit-report upload exists in the wizard at HEAD; every "Add my other reports" / "Upload my reports" button routes to the documents step, which has no upload — a dead end inside the wizard. Only the homepage upload exists. | `app/onboarding/page.tsx` (~298: only identity inputs); `lib/marketing/report-upload.tsx` |
| 4 | F-1 / F-2 | Major | ~40% of live wizard model calls fail II.5 validation on marginal word-count misses (153/150, 155/150 words; headline 11/10) after ~9.4s and ~8,300 input tokens, then fall back to static text anyway. And every step advance is synchronously gated on one model call (~9–10s/step, ~90–100s over the wizard). | Live `/api/status` 2026-11-21 05:17 UTC (10 calls, 4 failures, `lastCallMs: 9418`); `app/onboarding/page.tsx:790-824`, `app/api/onboarding/step/route.ts:233-248`, `lib/onboarding/model.ts:825-891` |
| 5 | C-M1 | Major | The §1692g 30-day Collector-only route is unreachable in the real flow: the audit runs before the validation-notice date is collected, and nothing re-classifies afterwards. Within-window consumers get Doc D (+ Doc G) instead of Collector-only Doc H with cease-collection language. | `app/documents/page.tsx:295-300`, `app/api/audit/run/route.ts:138-147`, `app/documents/page.tsx:1061-1110`, `lib/audit/classification.ts:60-68,129-145,171-175` |
| 6 | C-M3 | Major | `signAndSend` persists the signature + mailing authorization **before** the send outcome is known — except the unconfigured-provider case, which is guarded. A configured-provider refusal or manual-validation failure leaves orphaned signature/authorization records on a never-mailed version. | `lib/documents/engine.ts:430-520` (sign/save at :430-460, provider attempt :481-508, manual throw :510-520) |
| 7 | A-MA1 | Major | The `/documents` demo path can draft/sign letters under the synthetic "Alex Morgan, 123 Main St, Springfield IL" identity. Labelled as synthetic and opt-in, but sign/send is not blocked the way downloads are. | `app/documents/page.tsx:74-85,610,859-895` |
| 8 | D-C2 | Major | Digest / quiet-hours messages queue forever: the flush endpoint is well built, but nothing in the repo ever calls it — no scheduler anywhere. A consumer who turns digest on waits indefinitely. | `lib/command-center/notifications.ts:852-1216`, `app/api/command-center/notifications/flush/route.ts:14-21`, `lib/command-center/session.ts:38-39` |
| 9 | E-03 / E-11 | Major | Privacy page is now false in two places: it says files "are not kept in cloud storage — secure file storage is not connected yet" (Supabase Storage is live), and it promises permanent account erasure ("permanently erases your reports, findings, disputes, documents, and activity history") for which **no implementation exists** — stored objects cannot be deleted through the app at all. | `app/privacy/page.tsx:72-76,95`; no `deleteAccount` route/handler; no DELETE in `lib/integrations/supabase-storage-client.ts` |
| 10 | C-M2 | Major | The session audit path drops most `RunAuditInput` fields — `legalName`, `freezeConfirmations`, `blockReadyItemIds`, `documentaryProofItemIds`, `unsupportedItemIds` are never passed by any caller. So the §6.1 name check, Block remedy, CRA+Furnisher routing, and Unsupported class are all unreachable on the live path. | `app/api/audit/run/route.ts:138-147`; `lib/audit/checks.ts:198-202`, `lib/audit/classification.ts:177-178,218-226,283-293` |

## 3. In-progress items (concurrent fix build — audited around, not duplicated)

| # | Item | State at HEAD `549b204` | Audit note |
|---|---|---|---|
| IP-1 | Restore the credit-report upload in the wizard | No report file input exists in the wizard; only the homepage upload (`lib/marketing/report-upload.tsx`) | Owner instruction 2026-11-20 23:09 CST reverses the 2026-11-19 23:42 removal. Buttons routing to the documents step dead-end until it lands (B-M-1). |
| IP-2 | Fix the Supabase Storage HTTP 400 on uploads | Bucket-missing arrives as HTTP 400; lazy creation only fired on HTTP 404; bucket `credit-enforcement-documents` did not exist | Root cause verified against Supabase's own error docs/source (E-01). Fix verified in the uncommitted diff; needs a live first-upload check after deploy. |
| IP-3 | Cut the ~10s per-screen wait | Wizard step advance ~9.4s (model call); extraction sequential; hydration ~47 sequential loads on first request per process | Fix build is attempting a keep-alive change; effect unmeasured by this audit (F-2/F-3/F-4). |

## 4. Area A — Routes, pages, links

20 pages, 76 API routes enumerated. No orphan page, no 404 route, no referenced path that does not exist; every internal href resolves. `/profile`, `/billing`, `/settings`, `/login`, `/register`, `/sign-in`, `/dashboard` do not exist and are never linked. No Stripe/checkout path. Rendered copy: zero `$99`, `14-day money-back`, or `support@` (all hits are code comments only); contact email is `info@creditenforcement.app` everywhere; no invented postal address rendered. No dead buttons / no-op handlers found (zero grep hits); every disabled button has an explanatory title. LetterStream/Telnyx are honestly labelled not-connected with a working manual certified/first-class mail path.

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| MA1 | Major | Demo path on `/documents` drafts/signs letters under synthetic "Alex Morgan, Springfield IL" — labelled, opt-in, but sign/send not blocked as downloads are. Recommend blocking sign/send in demo or stamping demo letters "SAMPLE — NOT FOR MAILING". | `app/documents/page.tsx:74-85,610,759-760,863-864,892` |
| MA2 | Major | `/staff` is fully read-only by design (`staffSignedIn = false`, all mutating buttons disabled, server 403s). Documented interim control, not a regression — but the console cannot do staff work until real staff sign-in is built, and no `/login` route exists to build toward. | `app/staff/page.tsx:133,345-363,509,616-621,695`; `lib/staff/auth.ts:24-27,36-38` |
| M1 | Minor | Mislabelled help link in `/onboarding` extraction-failure state: "Get help getting your reports" points to `href="/"` (home has the upload entry but no getting-reports help). Retarget to `/how-it-works` or relabel. | `app/onboarding/page.tsx:1190-1194` |
| M2 | Minor | "Run the audit on my reports" correctly disabled with no report read, but it is the greyed primary CTA on `/documents` with only a link beside it. | `app/documents/page.tsx:805-812` |
| M3 | Minor | Two upload surfaces (home vs onboarding); wizard copy tells failed-extraction users to "Upload the file again on the home page" — verify in browser the home upload resumes the same session rather than starting a fresh one. | `app/onboarding/page.tsx:1185-1187`; `app/page.tsx:82` |
| M4 | Minor | Trial copy "No charge, no card" / "Cancel before the end of day 3 and you pay $0" is a billing-behaviour claim not verifiable from static code. Needs browser/legal check. | `app/onboarding/page.tsx:1702,1758-1775` |
| M5 | Minor | `/command-center` "Open your game plan" links bare `/game-plan` without `?session=` (page warns it will bounce back). Pass the session through as `/documents` does. | `app/command-center/page.tsx:526,530-531` |
| M6 | Minor | `/cancellation` reachable only from the marketing footer; no in-app link from the onboarding trial phase, pricing, or consents-settings, though all three describe the right. | `lib/marketing/components.tsx:24` |
| C1 | Cosmetic | Demo-consumer fallback on 5 pages (`/command-center`, `/tracking`, `/regulatory`, `/messages`, `/consents-settings`) defaults to `synthetic-consumer-1` with the amber banner — by design pre-sign-in, correctly labelled. | `lib/command-center/session.ts:32-37` |
| C2 | Cosmetic | `/game-plan` absent from ConsumerNav (reachable via Command Center / Documents only). | `app/components/ConsumerNav.tsx:27-38` |
| C3 | Cosmetic | Forbidden strings (`$99`, `support@credit-enforcement.com`) survive in code comments only — harmless, but a future copy-paste could resurrect them. | `lib/marketing/content.ts:13-17,42,66` |

## 5. Area B — Onboarding wizard, uploads, extraction

The wizard core is solid: 7 steps honour II.4/II.5 with a validated static fallback behind one Haiku call per step (30s timeout, 4096-token cap); First Look reads stored extraction only (pending, never placeholder); extraction polls every 3s with plain-words ready/failed/partial states; the JSON-only step route + safe-json client fix the 2026-11-20 parser bug; last-4-only / full-SSN refusal is enforced at prompt, validation, and contact layers; `capture=` is absent everywhere; the 25 MB report cap is enforced client- and server-side. Gaps are concentrated in uploads, not wizard logic.

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| M-1 | Major | "Add my other reports" / "Upload my reports" buttons lead to a step with no upload (blocked on IP-1). | `app/onboarding/page.tsx` (First Look card, complete, done screens → `goToCoreDocuments()`) |
| M-2 | Major | Stale comments claim merged-file §6.8 segmentation is "NOT built" while the extractor already prompt-splits merged files; the split has never been proven on a real merged report. Correct the comments; prove with one real merged upload. | `lib/onboarding/upload.ts` (`UploadRecord.merged` comment); `lib/audit/extraction-pipeline.ts` (success-path comment); `lib/audit/extract-model.ts:622-627` |
| M-3 | Major | Identity images reject HEIC (iPhone default) and >10 MB only after a full base64 upload — no client pre-check, no HEIC guidance. The 10 MB identity cap differs from the 25 MB report cap and is never shown in the UI. | `app/onboarding/page.tsx` (`IdentityUploadBox`); `lib/integrations/file-store.ts:273` |
| M-4 | Major | Homepage report upload still uses bare `res.json()` — the exact parser-error bug class fixed in the wizard — and validates size but not type client-side, so a wrong-type file is fully base64-encoded before the server rejects it. Use `postJson`/`readJsonResponse`; add a client type check. | `lib/marketing/report-upload.tsx` (`uploadOne`) |
| M-5 | Major | Extraction polling silently abandons a read if the server ever reports `"idle"` mid-read: polling stops, no error, no retry, First Look never appears. | `app/onboarding/page.tsx` (polling effect); `app/api/onboarding/extraction/route.ts` |
| M-6 | Major | Re-upload has no idempotency: every homepage submit creates a new session; within a session `uploadRecords` appends with no dedup key; concurrent re-uploads race (last finisher wins); the legacy extraction path merges without `replaceBureaus`, so a corrected re-upload keeps the old row (first-wins merge). | `app/api/onboarding/upload/route.ts`; `lib/onboarding/upload.ts:279` (`mergeExtractionRows`) |
| M-7 | Major | Freeze correspondence upload is API-only — no UI anywhere to reach it. Wire it into the freeze page or flag the route unreleased. | `app/api/freeze/correspondence/route.ts`; `app/freeze/page.tsx` (370 lines, no file input) |
| M-8 | Major | First Look `cross_bureau_compared` is true whenever 2+ bureaus have rows, whether or not anything matched — the comparison result is computed and discarded (`void`). | `lib/onboarding/first-look.ts` (`runFirstLookComparison`) |
| m-1 | Minor | Progress dots mislead: every completed dot's `onClick` calls `goBack()` (one step back), not jump-to-that-step. | `app/onboarding/page.tsx` (progress dots) |
| m-2 | Minor | Documents-page identity upload has no busy state — double-tap can fire two uploads for the same kind. Mirror the wizard's per-box `uploading` state. | `app/documents/page.tsx` (`uploadIdentityImage`) |
| m-3 | Minor | Documents page uses bare `res.json()` in 10 places — same bug class as M-4. (Counted under G-E4's 48 repo-wide; listed here for the page.) | `app/documents/page.tsx:202,384,413,485,582,613,628,654,691` |
| m-4 | Minor | `reportDate` conflates detected date with extraction date: today's date is stored as `reportDate` when the model returns none, then displayed as "report dated …". Needs a separate `extractedAt` / `reportDateSource` field. | `lib/audit/extract-model.ts` (`documentsFromMerged`) |
| m-5 | Minor | No per-file upload progress anywhere (status text only); the 25 MB base64 encode is a synchronous `btoa` loop with no progress events. | `lib/marketing/report-upload.tsx:uploadOne` |
| m-6 | Minor | Upload route trusts the declared MIME type only — a renamed non-PDF/non-image with `type: application/pdf` passes validation and reaches the extractor. Add a magic-byte sniff (`%PDF` / image headers). | `lib/onboarding/upload.ts` (`validateUploadFile`) |
| m-7 | Minor | Crisis step keeps a Skip button (server correctly holds the step; tapping Skip re-renders the crisis message — harmless but confusing). Hide Skip on the crisis render. | `app/onboarding/page.tsx` |
| m-8 | Minor | "s3" naming throughout (`stored: "s3"`, `s3Key`) while the live provider is Supabase Storage. Functionally fine (documented in `file-store.ts`); rename at a natural refactor point. | `lib/integrations/file-store.ts:20-25` |
| m-9 | Minor | `detectPageCount` is regex-fragile (counts `/Type /Page` in latin1; linearized PDFs can double-count). Display-only; pdf-lib does the real chunking. | `lib/onboarding/upload.ts` (`detectPageCount`) |
| m-10 | Minor | Merged upload applies one consumer-supplied report date/number to all three bureaus. Display-only. | `lib/onboarding/upload.ts:157` (`recordMergedUpload`) |
| m-11 | Minor | Wizard resume sets `identityStored = "s3"` on mere presence of images — assumes cloud storage. Derive from the stored record instead. | `app/onboarding/page.tsx` (resume block) |
| c-1 | Cosmetic | `lib/onboarding/upload.ts` header still promises drag-and-drop — picker only in code. Correct the comment or implement it. | `lib/onboarding/upload.ts` (header) |
| c-2 | Cosmetic | Notifications lock-screen mock includes a "Score" chip (labelled "Examples", but invites a score-expectation reading). Drop the chip. | `app/onboarding/page.tsx:1820-1835` |
| c-3 | Cosmetic | Trial screen bullet "Letters prepared for all 3 bureaus — you mail them" sits next to copy that LetterStream "is not connected yet" — both true, juxtaposition misreads easily. One clarifying clause. | `app/onboarding/page.tsx` (trial screen) |

Drag-and-drop: none exists anywhere in `app/` or `lib/` (no `onDrop`/`onDragOver` handlers) despite the upload header promising it and the master prompt requiring it — see §9 (DOCX/TXT + drag-and-drop assessment).

## 6. Area C — Audit engine, documents / signing / mailing / tracking, game plan

The rules engine, gates, and letter safeguards are in unusually good shape: cross-bureau mismatches are downgraded to Potential in three places plus a quality-gate check; Metro 2 is by-name only with `metro2Code: null`; citations are verified-rows-only (Richardson/White never citable, TILA never vs CRA except Doc E); Doc G/H refuse to invent addresses; the release gate is version-bound so a rejected letter can never be mailed byte-identical; downloads are 15-minute presigned with a session-ownership check. The gaps are wiring gaps, not rule gaps.

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| M1 | Major | §1692g 30-day Collector-only route unreachable in the real flow (see Top 10 #5). Fix: collect the validation-notice date before the audit, or re-run classification with the dates (`parseCollectorNoticeDates` already exists in the audit route — the ordering is the bug). | `app/documents/page.tsx:295-300,1061-1110`; `app/api/audit/run/route.ts:138-147`; `lib/audit/classification.ts:60-68,129-145,171-175` |
| M2 | Major | Session audit path drops most `RunAuditInput` fields (see Top 10 #10). | `app/api/audit/run/route.ts:138-147` |
| M3 | Major | `signAndSend` records signature + mailing authorization before the send outcome is known (see Top 10 #6). Fix: validate manual inputs and attempt the provider send before persisting the signature, or roll both back on a refused send. | `lib/documents/engine.ts:430-520` |
| M4 | Major | `cardIsDisputable` ignores finding class, so a face-of-report Unsupported finding would be drafted; the "never alleged" guarantee holds only because nothing can ever mark an item unsupported (see M2). Fix: return `false` for class `Unsupported allegation` (defence in depth) and wire the §7 "could not support" answer into `unsupportedItemIds`. | `lib/documents/confirmation.ts:417-424,248-260`; `lib/documents/drafting.ts:559-563`; `lib/documents/quality.ts:96-108` |
| M5 | Major | Game plan loads a stored audit run without checking whether extraction is newer — after a re-upload it can show a stale plan (old findings, sequencing, counts). The documents page re-runs the audit on each visit; the game plan does not. | `app/game-plan/page.tsx:242-250` |
| m1 | Minor | Deliverable D labels non-account findings "Unknown creditor" (including §6.1 personal-information, §6.5 inquiry, §6.6 public-record findings, which have no creditor). Show "—" / the bureau instead. | `lib/audit/deliverables.ts:150-160` |
| m2 | Minor | Bureau dispute addresses are unverified (`verificationDate: null` for all three; sourced only from the master prompt). Letters are addressed to them anyway; the consumer-facing letter gives no hint. Needs a real verification pass before relying on them for mailing. | `lib/documents/bureau-addresses.ts:29-33` |
| m3 | Minor | "35 days" escalation line in mailing instructions has no cited basis and sits oddly against the 30/45-day receipt-based deadline — a consumer following it could escalate before the statutory window closes. | `lib/documents/mailing.ts:111`; cf. `lib/documents/tracking.ts:38-55` |
| m4 | Minor | No USPS tracking link on the documents page (plain-text tracking number); the link exists only on `/tracking`. | `app/documents/page.tsx:1457-1465`; `app/tracking/page.tsx:163` |
| m5 | Minor | Doc H recipient-name fallback prints the literal word "Collector" if the account lookup ever fails. Unreachable in practice (Collector findings always carry an account), but a placeholder name, not a name. | `lib/documents/drafting.ts:630-632` |
| m6 | Minor | Non-US phone numbers can false-trip the unmasked-account-number gate (only US forms are stripped before scanning), blocking an otherwise valid letter. Fail-closed (no leak), just a blocked letter. | `lib/documents/profile-from-session.ts:57-64`; `lib/documents/quality.ts:35-48` |
| m7 | Minor | Staff re-draft reconstructs the Doc G §1022.43 check with all answers hardcoded `true` instead of re-reading the stored check record — a corrected check would not flow into the re-draft. | `lib/staff/release.ts:375-395` |
| m8 | Minor | Stale comment: cost-of-credit header says "about $6,700 more interest"; the computed value shown is $6,711 (verified by recomputation). Comment only; the page is correct. | `lib/game-plan/cost-of-credit.ts:10-13` |
| m9 | Minor | Calculator/chart render with any ready plan, including a zero-finding plan (generic illustrative presets, not plan data). Consistent with "Illustration only" labelling — recorded, not a defect. | `lib/game-plan/cost-of-credit.ts:88-96` |
| c1 | Cosmetic | "Mail by USPS Certified Mail (LetterStream)" heading shows even when LetterStream is unconnected; body copy underneath honestly says unavailable. Heading could imply availability at a glance. | `app/documents/page.tsx:1338-1345` |
| c2 | Cosmetic | Comparison verdict named `material_inaccuracy` reads as a confirmed finding (note + classification downgrade are honest). Rename to `needs_documentation` or similar. | `lib/audit/comparison.ts:94-99` |

Verified passing in this area: findings derive from real stored `ReportDocuments` only (no fixture import in engine/extraction-pipeline); FX-01 demo explicitly gated (`lib/documents/mode.ts:29-44`); §6.1–§6.8 checks present; obsolescence by report dates only; inquiry rules (lead only on not_authorized/not_recognized; hard inquiry >2y is a display note); §14 quality gate incl. phone/E.164 handling; full-SSN refusal at ingestion and extraction; consumer-debt gate (Collector cards never pre-ready); furnisher check UI + strict draft-route validation; signing requires open-before-sign + statement checkbox; LetterStream refuses unconfigured before signing; manual certified requires 20–22-digit USPS tracking, first class rejects any tracking; Telnyx fax is an honest unavailable block; tracking deadlines recompute 30/45 days from receipt date; cost calculator math recomputed independently ($396.02 vs $507.87/mo, $6,710.67 → $6,711) with "Illustration only" labels; game-plan empty/loading/error states distinct and correct.

## 7. Area D — Freeze, Command Center / notifications, staff console, ops pages

Freeze is honest end to end (14 + 3 agencies, all procedures UNVERIFIED, consumer-supplied destinations, evidence-gated confirmations/lifts, real pdf-lib PDF). The notification engine's validation/dedupe/gates are correctly implemented and never claim a send that did not happen. The staff mutation lockdown is airtight at both UI and API layers. Ops pages auto-load with proper loading/error/empty states and demo banners (except Identity Protection, which correctly refuses to show a demo).

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| C1 | Major | State 6 still counts the removed self-report: readiness is the **union** of legacy `session.profile.documents_ready` and actual uploads. A pre-removal session whose owner once clicked "ready" can satisfy state 6 without ever uploading. New sessions never report ready, so the hole affects pre-removal sessions only. Fix: drop the `documents_ready` half, or require corroboration by an upload. | `lib/command-center/orchestrator.ts:369-378` |
| C2 | Major | Digest / quiet-hours messages queue forever (see Top 10 #8). | `lib/command-center/notifications.ts:852-1216`; `app/api/command-center/notifications/flush/route.ts:14-21` |
| S1 | Major | Staff/consumer read endpoints unauthenticated (see Top 10 #1). | `lib/staff/store.ts:51-63`; `lib/staff/guards.ts:86-90`; `app/api/staff/case/route.ts:17-29`; `app/api/messages/route.ts:18-44` |
| S2 | Major | Two-person release is opt-in and defaults OFF, and its toggle is behind the 403'd admin endpoint — so it cannot currently be enabled, and even after real staff sign-in lands it will be off unless someone remembers to enable it. Fix: default `twoPersonReleaseEnabled` to `true` (or enforce unconditionally per VII.6) when sign-in is built. | `lib/staff/release.ts:239-251`; `lib/staff/store.ts:85,101-118`; `app/api/staff/admin/route.ts:46-55` |
| F1 | Minor | Freeze fixtures served in production with no guard (`GET /api/freeze/fixtures` — no `NODE_ENV === "production"` refusal), unlike the Command Center seed POST which 403s in production. Low impact (labelled synthetic, nothing in the consumer flow consumes it) — align the guard. | `app/api/freeze/fixtures/route.ts:1-18`; cf. `app/api/command-center/fixtures/route.ts:27-31` |
| F2 | Minor | Freeze letter templates B and F–L have no user-facing path: the Freeze Center UI only generates template A; the follow-up engine only generates C/D/E. B/F–L are reachable only by direct API call. Surface them where the workflow calls for them (denial → F, lift/removal → I/J) or document as API-only. | `lib/freeze/requests.ts:108-170`; `app/freeze/page.tsx:193`; `lib/freeze/deliverables.ts:140-153` |
| C3 | Minor | Quiet-hours times stored without format validation — a malformed save silently disables quiet hours (`isQuietHours` fails closed to `false`). Validate at the preferences API, reject bad values with 400. | `lib/command-center/preferences.ts:65-85,180-200` |
| O1 | Minor | Staff replies to the Messages thread are impossible (button disabled, POST 403s) and un-notified (no push fired for a staff reply yet) — the thread is currently consumer-post-only; do not present it as two-way until both land. | `lib/staff/messages.ts` (header); `app/staff/page.tsx` |
| O2 | Minor | Staff queue GET has a write side effect: `GET /api/staff/queues` runs `sweepPastDeadlineEscalations()` before returning, creating stored escalations on a read. Intended (S6-05), but a GET that mutates stored state is surprising and non-idempotent; move the sweep to the flush/scheduler path when one exists. | `app/api/staff/queues/route.ts:25-30`; `lib/staff/queues.ts:343-406` |
| C4 | Cosmetic | In-app "delivery" is evidenced by the stored record itself (`delivered_in_app`, "Stored and listed in the authenticated portal") — accurate given no consumer sign-in yet, but "delivered" overstates it for a portal nobody has signed into. Revisit when consumer auth lands. | `lib/command-center/notifications.ts:477-481` |

Verified passing in this area: freeze intake is personal-info → freeze-letters only, starts empty, zero synthetic profile in the consumer flow; exactly 14 specialty agencies + 3 bureaus counted separately (`lib/freeze/agencies.ts:86-124`); fraud alerts 1 yr / 7 yrs with identity-theft-report gate; lifts need agency evidence; six §7 questions on the real confirmation checklist; postal package assembly refuses without a profile; notification content validation (SSN/DOB/forbidden values, 3 sentences, preview ≤ 20 words), dedupe by event key, per-channel gates, STOP revokes, attempts recorded `not_sent_provider_not_configured` never "sent"; digest copy honestly says no scheduler exists; quiet-hours inputs wired (overnight windows handled); goal ordering within-state only; staff assign logging, §12 ladder on past-deadline rows, audit-trail export (code), masked case view (`•••-••-1234`); no 3-day / 3-business-day conflation and no "Profile > Billing" implication anywhere in D scope; unsubscribe is non-essential-only and honest.

## 8. Area E — Supabase data layer, migrations, RLS, storage, auth reality

Data layer is sound: server-side service-role client, repository adapter, deterministic UUIDv5, once-per-process merge-only hydration (46 `loadTable` calls), in-memory fallback, and the session summary reports the real persistence mode via `getPersistenceMode()` — not hardcoded. RLS is extensive on paper (290 net policies) but bypassed by design for the server; the code states this plainly and the policies are fail-closed without Supabase Auth.

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| E-01 | Major | Live upload HTTP 400 (see Top 10 #2). Fixed in the uncommitted working tree: `classifyStatus` now parses the failure body (`isBucketNotFoundBody` — HTTP 400 with "Bucket not found"/`statusCode` 404 in the body → `SUPABASE_STORAGE_BUCKET_NOT_FOUND`) and `putObject` retries with bucket creation on either 404 shape; `detail` plumbing is server-side only. Residuals: `detail` not traced through every store function; a spurious bucket-create + retry is possible if an unrelated 400 message happens to contain "bucket not found" (harmless — create answers 409 → success). Still needs a live first-upload check after deploy. | `lib/integrations/supabase-storage-client.ts:178-200,208ff,535,556,569,594-601` (working tree); `lib/integrations/file-store.ts:218-335` |
| E-02 | Major | Live `persistence.mode: "postgres"` proves configuration presence, not a live Postgres round-trip: `getPersistenceMode()` returns `"postgres"` iff the adapter is non-null (env vars set + `createClient()` does not throw) — no network call. A deployment with valid-looking env vars pointing at an unreachable/wrong project would still report `postgres` until a mirror/hydration actually fails. Recommend a one-shot live probe at status time, or label the mode as config-derived. | `lib/integrations/supabase-client.ts:135-158` |
| E-03 | Major | Privacy page Security section is now false (see Top 10 #9). Fix: rewrite to match the live provider (private bucket, 15-min signed URLs, session-consumer download check, no public URLs); keep session-only fallback wording only for the unconfigured case. | `app/privacy/page.tsx:72-76`; `lib/integrations/file-store.ts:213-230` |
| E-04 | Major | Vault secrets die on process restart (ciphertext in-memory only; only the opaque ref is mirrored to Postgres). Nothing calls `decryptForJob` today, so nothing breaks yet — but the first document-render/submission job needing a stored secret will fail after any restart until durable ciphertext persistence (the stated follow-up) lands. Tracked follow-up; do not present the vault as durable storage. | `lib/foundation/vault.ts:38-44,~100,158-172` |
| E-05 | Major | Migrations 0011–0013 unapplied cannot be confirmed or refuted from live `/api/status`: the fetched snapshot showed `mode: postgres, mirrorErrors: 0, lastError: null`, but the counter is per-process and the status route never hydrates — consistent with both "applied" and "no hydration has run yet in this process". The SQL is correct and additive and matches the loader's expectations exactly (verified table by table: 0011 `created_at` on `staff_release_settings`; 0012 `app_id` on the 3 tables 0008 missed; 0013 `created_at` on `staff_assignments`, `document_signatures`, `document_response_audits`). Confirm via the Supabase dashboard (`information_schema.columns`) or by hydrating then re-reading status on one instance. | `supabase/migrations/0011_*`, `0012_*`, `0013_*`; `lib/foundation/migrations.ts`; `lib/integrations/hydration.ts`; `MIGRATION-0013-REPORT.md` (live 42703 history) |
| E-11 | Major | Privacy page promises permanent account erasure with no implementation (see Top 10 #9). Either build the deletion path or soften the promise to "email us and we will delete…" with an owner-operated procedure. Needs owner verification of whether any manual deletion procedure exists outside the repo. | `app/privacy/page.tsx:95`; grep `deleteAccount` (privacy page only) |
| E-06 | Minor | `selectAll` defaults to ordering by `created_at`, so any future hydrated table without that column fails the same way 0011/0013 did. Regression tests now derive affected tables from `hydration.ts`; no code change needed beyond noting the default. | `lib/integrations/supabase-client.ts:103,110` |
| E-07 | Minor | `VAULT_CONFIGURED` is evaluated once at import; `isVaultConfigured()` reads live. Latent only (only the function is used by `storeSecret`/`decryptForJob`). | `lib/foundation/vault.ts:40-42,47-50` |
| E-08 | Minor | Migration 0006's two `CREATE POLICY` statements have no existence guard — re-running 0006 fails; same unguarded pattern repo-wide (0001: 2, 0002: 3, 0009: 288, which guards only the 5 replaced policies with `DROP POLICY IF EXISTS` first). No idempotent re-run path for any policy migration. | `supabase/migrations/0006_session5_command_center.sql:82,86`; `0009_*` |
| E-09 | Minor | Storage client docstring says PUT; the code uses POST (correct — Supabase object upload is POST). Fix the comments/labels ("PUT object") when the 400 fix is committed. | `lib/integrations/supabase-storage-client.ts` (header, `:556`); `lib/integrations/file-store.ts:~210` |
| E-10 | Minor | Privacy page "account" language overstates what exists ("Account details", "actions in your account", "while your account is open") — identity is an email + a session id. Reword to "session"/"your information". | `app/privacy/page.tsx:36,40,95` |
| E-12 | Minor | Terms page implies a sign-in exists: "Keep your sign-in secure and tell us about any unauthorized use." Reword to the session/email reality ("Keep your session link private…"). | `app/terms/page.tsx:51` |
| E-13 | Cosmetic | `decryptForJob` has no live callers; the vault has never decrypted in production (by design — letters use last-4 only). First caller should be added deliberately, with a test. | `lib/foundation/vault.ts:158-172` (grep: zero live callers) |
| E-14 | Cosmetic | RLS "consumer own-rows" guarantee rests on predicates, not role grants (only 4 of 288 0009 policies name a role, `TO authenticated`). Correct and fail-closed today; a future Auth provisioning must keep consumer ids equal to `auth.uid()` or the policies silently deny. Already stated in the 0009 header; recorded so a future Auth change carries the constraint. | `supabase/migrations/0009_*:401-404` |

Auth reality (stated plainly): **no real customer sign-in exists** — no register/login flow by design; zero `supabase.auth` / `signUp` / `signInWith` calls anywhere in `app/` or `lib/`; the `/api/status` integration name "Supabase (Postgres, RLS, Auth)" names a product area, not a wired-up feature. Consumer identity is session-based (`?session=`); the download route's only ownership check is the session id (`doc.consumerId !== session.consumerId` → 403). The staff console's interim read-only control is airtight on mutations (`requireAuthenticatedStaffSession()` always throws; UI hard-codes `staffSignedIn = false`) but read GETs are open (D-S1). Bureau credentials are never accepted (upload route rejects a bureau username/password outright). Storage ownership is app-level session-consumer checks only — **there are no Storage RLS policies in the repo**; anyone holding a valid session id for the owning consumer can download. No DELETE exists in the Supabase Storage client; S3 `deleteObject` is dead code (zero callers); `file-store.ts` has no remove function.

## 9. Area F — AI integration + performance (measured)

**AI gateway is sound:** plain-fetch Messages API, key server-side only with no leak in code or in the live `/api/status` payload, Haiku default (`claude-haiku-5-5`) with `ANTHROPIC_MODEL` override, 30s timeout (approved deviation from the spec's 8s — the TLS connection alone takes ~7–8s from Render), 4096-token onboarding cap, 16384-token / 120s extraction cap, PDF/image content blocks working. The §14 audit second-pass review is genuinely consumed and gate-blocking. The documents/freeze/command-center hooks honestly do not consume model text and have **no production caller today** (tests only) — so no live cost, but their documented `void` fire-and-forget pattern is a hazard for future wiring.

### 9.1 Call sites (all `callAnthropic` sites)

| # | Call site | Consumed? | Notes |
|---|---|---|---|
| 1 | Onboarding `attemptModelCall` (`lib/onboarding/model.ts:825-891`) | Yes | II.4 prompt + II.5 all-or-nothing validation; static fallback on failure; cached render on unchanged back-nav (no call); `renderOnly` never calls. |
| 2 | Audit diagnostic `attemptAuditModelCall` (`lib/audit/model.ts:47-84`) | No — by design, diagnostic only | No production caller (tests only). |
| 3 | Audit second-pass `reviewDeliverablesWithModel` (`lib/audit/model.ts:129-199`, via `runAuditWithSecondPassReview`, `lib/audit/engine.ts:343-360`) | **Yes — gate-blocking** | Issues must name a real finding id or are dropped; genuine issues append to the quality gate and block delivery. Model failure degrades to deterministic-only, never simulates a pass. |
| 4 | Extraction `extractChunkOnce` (`lib/audit/extract-model.ts:793-847`) | Yes | All-or-nothing validation; nothing stored on failure; diagnostic recorded. |
| 5 | Documents `attemptDocumentModelCall` (`lib/documents/model.ts:40-78`) | No — text NOT consumed | Header is explicit; no production caller (tests only). Wiring it in as `void` would spend a real call for nothing; awaiting it would add up to 30s per confirmation build. |
| 6 | Freeze `attemptFreezeModelCall` (`lib/freeze/model.ts:39-77`) | No — text NOT consumed | Same explicit header; no production caller. |
| 7 | Command Center `attemptCommandCenterModelCall` (`lib/command-center/model.ts:39-77`) | No — text NOT consumed | Same explicit header; no production caller. |
| 8 | Staff `attemptStaffModelCall` (`lib/staff/model.ts:13-18`) | N/A — stub, never calls Anthropic | Correct as documented. |

### 9.2 Live measurements (independent re-measurement, 2026-11-21 05:17 UTC, warm instance)

Parent measured 17 pages warm at TTFB 0.30–0.71s. Area F independently re-measured 12 endpoints at TTFB **0.28–0.69s**, all 200, agreeing. **Page serving is not the bottleneck.**

| Endpoint | Code | TTFB | Total | Bytes |
|---|---|---|---|---|
| `/` | 200 | 0.471 / 0.323 (2nd pass) | 0.624 / 0.490 | 133,864 |
| `/onboarding` | 200 | 0.405 / 0.390 | 0.454 / 0.440 | 9,551 |
| `/pricing` | 200 | 0.319 | 0.386 | 31,404 |
| `/how-it-works` | 200 | 0.685 | 0.758 | 35,689 |
| `/game-plan` | 200 | 0.358 | 0.402 | 7,380 |
| `/documents` | 200 | 0.365 | 0.370 | 6,784 |
| `/freeze` | 200 | 0.365 | 0.413 | 9,444 |
| `/command-center` | 200 | 0.359 | 0.361 | 8,353 |
| `/api/health` | 200 | 0.282 | 0.282 | 116 |
| `/api/status` | 200 | 0.368 / 0.356 | 0.410 / 0.398 | 2,843 |
| `/brand-logo-header.webp` | 200 | 0.381 | 0.424 | 53,196 |
| `/brand-logo.png` | 200 | 0.460 | 0.815 | 499,132 |

Cold start was **not** observed (keep-alive cron every 10 min kept the instance warm). Expected first-hit cost after >~15 min idle on the free plan: **30–60s+** (Render spin-up + Node/Next.js boot + first-request hydration), from `render.yaml` free-tier sleep + prior verified notes. The keep-alive cron is a mitigation, not a guarantee — if it lapses, the next real visitor pays the cold start.

Live `/api/status` anthropic section at measurement time: model `claude-haiku-5-5`, `callsAttempted: 10`, `lastCallMs: 9418`, `failures: 4` — all four `invalid_response` (II.5 word-count misses). Input prompts run ~8,300 tokens per wizard step (charter + runtime prompt + step definitions, re-sent every step).

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| F-1 | Major | ~40% of live wizard model calls fail II.5 validation on marginal word-count misses and fall back to static text — the user waits ~9s for nothing (see Top 10 #4). Levers: widen the message cap (e.g. 150→170 words) or tighten the prompt's length instruction; shorten the ~8,300-token system prompt. | Live `/api/status` 2026-11-21 05:17 UTC; `lib/onboarding/model.ts:825-891` |
| F-2 | Major | Wizard step advance is synchronously gated on one model call (~9–10s/step) with no optimistic UI, no streaming, and no way to skip the call for a step whose static fallback would do. Over a ~10-step wizard that is ~90–100s of cumulative waiting. Lever: render the static fallback immediately and swap in the model render when it arrives (or run the call in the background). | `app/onboarding/page.tsx:790-824`; `app/api/onboarding/step/route.ts:233-248`; live `lastCallMs: 9418` |
| F-3 | Major | Report extraction is strictly sequential: 5-page chunks, one model call each (up to 2 with repair retry), no parallelism. 31-page report ≈ 70–140s wall clock; 22-page ≈ 50–100s. User watches "reading" the whole run (3s polling, ~25–45 polls). Lever: `Promise.all` with a small concurrency limit (e.g. 3) — chunks are independent, merge dedupes afterwards. | `lib/audit/extract-model.ts:1021-1043` (`for…await`), `:866-877`, `:112-125`; `app/api/onboarding/upload/route.ts:156,219`; `app/onboarding/page.tsx:769-776` |
| F-4 | Major | First request per process pays full hydration: ~47 sequential Supabase table loads + sequential seed upserts, on top of a free-plan cold start of 30–60s+. Every Render sleep/restart re-pays it on the first real API hit. `/api/health` and `/api/status` skip hydration by design, so they look fast while the first real request is slow — a misleading pair of signals. Lever: parallelise the independent `loadTable` calls; guarantee warmth (Starter $7/mo removes the cold start entirely). | `lib/integrations/hydration.ts:193-350,75-95`; `render.yaml:5-6` |
| F-5 | Minor | Audit responses synchronously await the second-pass model review (up to +30s) even though the deterministic audit is already complete; the review's only consumer is the quality gate. Lever: run it asynchronously after returning the deterministic result, or only when the caller asks. | `lib/audit/engine.ts:343-360`; `app/api/audit/run/route.ts:138,184,208` |
| F-6 | Minor | Documents/freeze/command-center model hooks are honest dead code with a hazardous documented pattern (see §9.1 rows 5–7). Either delete the hooks or consume their text; do not wire them in as `void`. | `lib/documents/model.ts:12-24`; `lib/freeze/model.ts:11-23`; `lib/command-center/model.ts:11-23` |
| F-7 | Minor | Client waterfalls are fully sequential: wizard resume fetches session → extraction → first-look → extraction again → step render; documents and game-plan pages fetch session then extraction then (conditionally) run. No `Promise.all`; the wizard fetches extraction status twice on resume. ~1.5–2s of serial latency before first paint of step content on top of page load. Lever: `Promise.all` the session + extraction-status fetches; drop the duplicate. | `app/onboarding/page.tsx:600-770`; `app/documents/page.tsx:225-300`; `app/game-plan/page.tsx:209-280` |
| F-8 | Minor | `render.yaml` still documents the Anthropic default as `claude-sonnet-5-5`; code default is Haiku since 2026-11-18. Stale comment will mislead the next person to set `ANTHROPIC_MODEL`. | `render.yaml` vs `lib/integrations/anthropic-client.ts:40` |
| F-9 | Minor | Audit page still serves the 499 KB `brand-logo.png` (`priority`) while every other page uses the 53 KB WebP; live: PNG total 0.815s / 499,132 B vs WebP 0.424s / 53,196 B. One-line fix at `app/audit/page.tsx:227`. | `app/audit/page.tsx:227` vs `app/onboarding/page.tsx:867` |
| F-10 | Cosmetic | `polyfills-…js` (112,594 B) ships on every page; homepage JS totals ~471 KB uncompressed across 11 chunks. Not a measured bottleneck (warm TTFB 0.32–0.47s). | Live chunk sizes; `.next/static/chunks/` |
| F-11 | Cosmetic | No `next.config` performance tuning (only `reactStrictMode: true`; no bundle analyser, no image-format config). Nothing measured demands it today. | `next.config.*` |

`/api/status` is `force-dynamic` with regression test `tests/status-route.test.ts` — verified, and live behaviour confirms it (values change between requests). No direct curl check of `api.anthropic.com` was run (approval expired); all Anthropic evidence is from code + live `/api/status` diagnostics + prior verified notes.

### 9.3 File-format assessment (master prompt asks for DOCX and TXT in addition to PDF/images)

Current state: report upload accepts `.pdf,.png,.jpg,.jpeg,.webp` (homepage) and images only for identity. **What adding DOCX/TXT would need (assessment only — not built in this phase):**
- **TXT:** trivial to ingest — plain text bytes decode directly; the extraction prompt already handles text; needs an accept-list change, a magic-byte/UTF-8 check (replacing the MIME-type trust in B-m-6), and chunking by characters/lines instead of pdf-lib page splits (the 5-page chunker is PDF-specific; a text chunker by ~token budget would be needed).
- **DOCX:** needs a parser — `.docx` is a ZIP of XML; the repo has no DOCX reader. Options: add a dependency (e.g. `mammoth`, text-only extraction — no new native deps) or shell out (not available on Render free). Text extraction only (no layout, no embedded images) is the honest scope; the model prompt would receive extracted text like the TXT path. Also needs: file-type validation by ZIP magic bytes + `[Content_Types].xml` presence, size cap handling (a .docx can expand well beyond its file size in text), and tests with synthetic .docx fixtures.
- **Both:** the extraction pipeline's `extractReportFromBytes` branches on PDF vs image today; a text branch would slot in beside them. Bureau attribution for TXT/DOCX relies entirely on the model prompt (no page structure to split on), so merged-file §6.8 separation would be prompt-only and weaker than the PDF path. No schema change needed (ReportDocument already carries extracted text).
- **Drag-and-drop** (also required by the master prompt) does not exist anywhere in the app today — no `onDrop`/`onDragOver` handlers in `app/` or `lib/` — despite the upload header comment promising it. Adding it is a client-only change on the two upload components (homepage report upload + wizard identity/report boxes), with the same accept/size validation as the picker path.

## 10. Area G — Design consistency, mock/simulated data, error handling

**Design direction (CLOSED owner decision, 2026-11-20 23:15 CST): KEEP the light glassmorphism pink look. The master prompt's navy-blue palette is OUT — it was not evaluated, not priced, and must not be proposed again.** Audited against the settled direction only: pale pink/ice-blue/pearl gradient, white frosted panels, 30px blur minimum, 24–32px radius, chrome borders with pink glow, graphite text, Neon Pink #FF3CAC, defined buttons. The system level is correct (tokens, `.glass-panel`, nav, buttons; zero dark page backgrounds, zero square corners, zero white-on-light text — all `text-white` sits on pink primary buttons). Wizard illustrations cover all 7 steps (documents step has license+bill art); infographics are present on `/`, `/how-it-works`, `/game-plan`.

| ID | Sev | Finding | Evidence |
|---|---|---|---|
| G-D1 | Major | `/documents` (52×) and `/game-plan` (26×) use **zero** `.glass-panel` — hand-rolled `border-white/25` divs with no blur. A 25%-white border on white glass over the pale gradient is near-invisible, so card edges are effectively undefined; 109 such hits repo-wide. Buttons are rescued by the `globals.css` safety net; divs are not. | `app/documents/page.tsx`; `app/game-plan/page.tsx`; `app/globals.css:210-240` (safety net); `lib/marketing/infographics.tsx`, `lib/marketing/report-upload.tsx` (same pattern) |
| G-D2 | Major | Documents "Read the letter" preview renders in a `<pre>` on glass, not white paper — while the wizard live preview (`bg-white`, `app/onboarding/page.tsx:1515`) and printable HTML (`lib/documents/render-html.ts:92`) are correctly white. Give the preview a white-paper surface like the wizard's. | `app/documents/page.tsx:1267-1271` |
| G-E1 | Major | Demo audit loader (`loadAuditAndConfirmations`, demo path) has no try/catch; a failed fetch is a silent dead end — the button appears to do nothing, no message, no retry. (The sibling real-path loader IS wrapped.) Wrap like the real path. | `app/documents/page.tsx:330-360` (vs `:300-327`) |
| G-E2 | Major | Card-answer POSTs are unguarded and optimistic; a failed save is silent data loss. `answerCurrent` applies the answer to local state optimistically — if the POST never lands, the UI shows the answer as recorded while the server never stored it. Wrap in try/catch, surface a plain-words message, do not mark answered until the server confirms (or roll back + retry). | `app/documents/page.tsx:377-404,406-421` (`setCards` at `:421`) |
| G-E3 | Major | Freeze `printLetter` has no try/catch; a failed letter fetch is silent — user clicks print and nothing happens. (The `window.open`-blocked case IS handled.) Wrap with a plain-words message. | `app/freeze/page.tsx:108-124` (`await res.json()` at `:110`) |
| G-E4 | Major | safe-JSON protection exists only in the wizard; **48 raw `.json()` calls elsewhere** (documents 19, game-plan 6, audit 5, freeze 5, command-center 4, identity-protection 4, consents-settings 3, messages 2, staff 2, regulatory 1, tracking 1, homepage report-upload 4). Most sit inside `try/catch` that converts the throw into a generic message — but any call missed by a `try` (G-E1–G-E3) breaks outright, and specific JSON errors degrade to generic ones. Route all client fetches through `readJsonResponse`/`postJson`. | `lib/http/safe-json.ts` (imported by exactly one file: `app/onboarding/page.tsx:68`) |
| G-M1 | Minor | Three synthetic-fixture GET endpoints are ungated in production (`/api/audit/fixtures`, `/api/documents/fixtures`, `/api/freeze/fixtures`) — direct URL fetch returns labelled synthetic data. Unlike the command-center seed POST, which 403s in production. Apply the same gate. | `app/api/audit/fixtures/route.ts`; `app/api/documents/fixtures/route.ts`; `app/api/freeze/fixtures/route.ts`; cf. `app/api/command-center/fixtures/route.ts:28-33` |
| G-M2 | Minor | Four dashboard-ish pages default to the synthetic consumer id (`synthetic-consumer-1`) with only an amber label between the visitor and fixture records. Mitigated (empty in production, labelled, banner shown) but still a synthetic default identity instead of a signed-out empty state. | `lib/command-center/session.ts:32,35-36`; `app/command-center/page.tsx:142,182-190,273`; `app/tracking/page.tsx:61,86-93,110`; `app/regulatory/page.tsx:55,82-89`; `app/messages/page.tsx:108` |
| G-E5 | Minor | 17+ API routes can still answer HTML 500; only POST `/api/onboarding/step` has the JSON-only guarantee (GET on the same route is unwrapped). Apply the step-POST wrapper pattern to all handlers, highest-risk first (those awaiting `ensureHydrated()`). | `app/api/onboarding/step/route.ts:88-95` (wrapped) vs 23 files with no `catch` incl. `app/api/audit/[id]/route.ts`, `app/api/documents/[id]/download/route.ts`, `app/api/onboarding/extraction/route.ts`, `app/api/onboarding/session/route.ts`, `app/api/status/route.ts` |
| §1.4 | Cosmetic | Off-token colors: SVG art palette drift (`#ff2d78` vs token `#FF3CAC`, `#1f2432` vs `#1E1E28`); `text-zinc-500/600` instead of `text-chrome`; amber as a de-facto semantic palette (consistent for warnings, but outside the tokens); bare legal/FAQ pages (no glass panels — readable, arguably fine, lowest priority). | `lib/onboarding/illustrations.tsx:26-30`; `lib/marketing/infographics.tsx:48-51,356`; `app/messages/page.tsx:100,104,119,122`; `app/staff/page.tsx` |

**Mock/simulated data — clean where it matters:** reference-image stats 847 / $2.1M / 98% appear **nowhere** in `app/` + `lib/`; zero "Lorem"; no score promises. FX-01 / "Alex Morgan" stays behind its explicit demo button with labelling (gate verified at `lib/documents/mode.ts:39`); the fixture runner refuses to score synthetic placeholders as real (`lib/fixture-runner/runner.ts:14-15,149-152`). Cost-of-credit defaults are computed, user-adjustable, labelled illustration only. Freeze intake starts from `emptyFreezeProfile` with no mock profile. Command Center copy states "Everything below comes from stored records only… nothing here is a placeholder, a score, or a promise."

**Error handling — verified good:** no `alert(` anywhere in `app/` + `lib/`; no `console.error`-only handling (the single `console.error` is paired with a JSON 500 response); no raw parser strings reach the user ("Unexpected token" / "is not valid JSON" appear only in code comments and server-side library messages); wizard step-load failure has in-place retry; upload failures have inline retry; extraction failure/partial read states name the unreadable pages and the retry; every empty state carries a next action — **no dead ends found**.

## 11. Cross-area overlaps (dedupe notes)

- **Raw `.json()` / HTML-500 class:** B-M-4 + B-m-3 and G-E4 + G-E5 are the same bug class counted from different angles. G-E4's 48-call count is the canonical repo-wide figure; B's entries are the page-level instances. Fix once (route all client fetches through `lib/http/safe-json.ts`; apply the JSON-only wrapper to API routes), not per page.
- **Digest/quiet-hours never delivered:** D-C2 and the Command Center row in area D are the same finding (one entry above).
- **Demo sign/send vs demo gate:** A-MA1 (sign/send not blocked in demo) and G's mock sweep (demo gate verified, labelling present) are complementary, not contradictory — the gate keeps synthetic data out of the real path; the hole is what the demo path itself permits.
- **Staff read-only vs staff reads open:** A-MA2 (mutations locked) and D-S1 (reads open) are two sides of the same interim control — the write side was locked, the read side was not.
- **Upload 400:** E-01 and B-IP-2 are the same in-progress item (fix in working tree).
- **10s screens:** F-2/F-3/F-4 and B-IP-3 are the same in-progress item (keep-alive attempt unmeasured).
- **State 6:** D-C1 is the residual of the 2026-11-20 question removal (the fix unioned uploads with the legacy self-report instead of replacing it).
- **Privacy copy:** E-03/E-10/E-11/E-12 are the complete set; area A's privacy check passed the billing line but did not catch the storage sentence — E's reading governs.

## 12. Prioritized repair list

### P0 — Fix before real customers (safety / correctness / live-broken)

| # | Repair | IDs | Owner/external input needed? |
|---|---|---|---|
| 1 | Land + live-verify the upload-400 fix (deploy the working-tree change; first real upload must create the bucket and return stored) | E-01, B-IP-2 | No — code only; live proof is one real upload |
| 2 | Restore the credit-report upload in the wizard (in progress) | B-IP-1, B-M-1 | No — code only |
| 3 | Authenticate staff/consumer read endpoints, or take the staff console off the public surface until sign-in exists (same interim control as the POSTs) | D-S1 | **Yes — owner decision:** real staff sign-in design (see §13); interim mitigation is code-only |
| 4 | Block sign/send in the `/documents` demo, or stamp demo letters "SAMPLE — NOT FOR MAILING" | A-MA1 | No — code only |
| 5 | Do not persist signature/authorization until the send outcome is known (validate manual inputs + attempt provider send first, or roll back on refusal) | C-M3 | No — code only |
| 6 | Rewrite the privacy page: storage is live (private bucket, signed URLs, session-consumer check); soften or implement the erasure promise | E-03, E-11, E-10 | **Yes — owner:** whether any manual deletion procedure exists outside the repo; counsel should confirm the rewritten privacy wording |
| 7 | Fix the three silent-failure handlers (demo audit load, card answers with optimistic state, freeze print) + route all client fetches through safe-json + JSON-only wrappers on API routes | G-E1, G-E2, G-E3, G-E4, G-E5, B-M-4, B-m-3 | No — code only |
| 8 | Collect the validation-notice date before the audit (or re-run classification with the dates) so the §1692g Collector-only route can fire | C-M1 | No — code only |
| 9 | Thread the session's legal name, freeze confirmations, and §7 proof/unsupported records into the audit run; make `cardIsDisputable` return false for Unsupported | C-M2, C-M4 | No — code only |
| 10 | Rebuild the game plan when extraction is newer than the stored run | C-M5 | No — code only |

### P1 — Fix soon (correctness, performance, honesty)

| # | Repair | IDs |
|---|---|---|
| 11 | Cut the wizard model-call waste: loosen/tighten the II.5 word budgets (153/150-word misses) and/or shorten the ~8,300-token prompt; render the static fallback immediately and swap in the model render when it arrives | F-1, F-2 |
| 12 | Parallelise extraction chunks (concurrency ~3) and the hydration table loads; parallelise the client waterfalls (session + extraction-status) | F-3, F-4, F-7 |
| 13 | Schedule the digest/quiet-hours flush (e.g. every 15 min + once daily) or disable the digest toggle until a schedule exists; note the flush needs the consumer's email/phone, which no consumer record stores | D-C2 |
| 14 | Apply migrations 0011 + 0012 + 0013 to live Supabase (SQL Editor, in order, per MIGRATION-0013-REPORT.md) and confirm via dashboard or hydrate-then-recheck | E-05 |
| 15 | Add upload idempotency (per-upload generation token; dedup `uploadRecords` by bureau + file hash; `replaceBureaus` on the legacy extraction path); fix extraction polling's idle-abandonment; add client type/size pre-checks + HEIC guidance on identity images; add magic-byte sniffing | B-M-6, B-M-5, B-M-3, B-m-6 |
| 16 | Make `.glass-panel` the panel on `/documents` and `/game-plan` (replace the 52 + 26 `border-white/25` divs); give the documents letter preview a white-paper surface | G-D1, G-D2 |
| 17 | State 6 readiness from actual uploads only (drop the legacy `documents_ready` half) | D-C1 |
| 18 | Gate the three synthetic-fixture GET endpoints in production like the command-center seed POST; replace the synthetic-consumer dashboard default with a signed-out empty state (or keep the banner and record the decision) | G-M1, G-M2, A-C1 |
| 19 | Default two-person release ON (or enforce unconditionally) when staff sign-in is built | D-S2 |
| 20 | Fix the First Look `cross_bureau_compared` flag (true only when ≥1 account key exists in ≥2 bureaus) and the stale merged-segmentation comments; prove the merged split with one real merged upload | B-M-8, B-M-2 |

### P2 — Polish / debt (safe to schedule after P0–P1)

| # | Repair | IDs |
|---|---|---|
| 21 | Move the second-pass review off the audit response path (async amend) | F-5 |
| 22 | Delete or consume the three unused model hooks (documents/freeze/command-center); fix the stale `render.yaml` Sonnet comment | F-6, F-8 |
| 23 | Wire freeze correspondence upload into the freeze page; surface freeze templates B/F–L where the workflow calls for them | B-M-7, D-F2 |
| 24 | Finish the logo swap on the audit page (PNG → WebP); align SVG hex + zinc/amber colors to tokens; glass the bare legal/FAQ pages | F-9, G-§1.4 |
| 25 | Small copy/UX: mislabelled help link, dropped `?session=` on the game-plan link, footer-only `/cancellation`, progress-dot jumps, crisis Skip button, "Unknown creditor" label, Doc H "Collector" fallback, non-US phone gate trip, "35 days" line, USPS link on the documents tracking list, Terms "sign-in" line, vault `selectAll` default, 0006 policy guards, docstring PUT→POST | A-M1, A-M5, A-M6, B-m-1, B-m-7, C-m1, C-m5, C-m6, C-m3, C-m4, E-12, E-06, E-08, E-09 |
| 26 | Vault: durable Postgres ciphertext persistence (known follow-up); one-shot live Postgres probe at `/api/status` time (or label the mode config-derived) | E-04, E-02 |
| 27 | DOCX/TXT upload support + drag-and-drop (see §9.3 assessment) — new work, not a repair | — |

## 13. Open decisions (owner / external input required)

| # | Decision | Status | What is needed |
|---|---|---|---|
| 1 | **Design palette: navy vs pink glass** | **CLOSED — KEEP pink glass, navy is OUT** (owner, 2026-11-20 23:15 CST). Recorded in MEMORY.md. Do not re-propose a navy re-skin. | Nothing. Audit §10 against the settled direction only. |
| 2 | **Real customer sign-in** (master prompt Phase 6 asks to test register/authenticate) | OPEN | The app has no real sign-in by design; identity is session-based. Owner decision: build real customer auth (Supabase Auth — note E-14: consumer ids must equal `auth.uid()` or the 290 RLS policies silently deny), or keep session-based identity and accept its limits (session id as the ownership check; D-S1 read exposure; no profile/billing UI). Until decided, the P0 interim mitigation for D-S1 is code-only. |
| 3 | **Real staff sign-in** (S6-43, bucket (b)) | OPEN | Staff accounts + enforced sign-in on `/staff` and `/api/staff/*`. Until built, the console stays read-only (A-MA2) and two-person release cannot be enabled (D-S2). |
| 4 | **Migrations 0011–0013 to live Supabase** | OPEN — needs owner go-ahead + dashboard access | Apply via the Supabase SQL Editor in order 0011 → 0012 → 0013 (MIGRATION-0013-REPORT.md has the exact steps + verification queries). Parent offered to walk through it with the owner; not yet accepted. |
| 5 | **Render Starter $7/mo** | OPEN — needs explicit yes (money change) | Ends cold starts (30–60s+) permanently; the 10-min keep-alive cron mitigates meanwhile. |
| 6 | **Counsel brief Rev2** | OPEN — with the owner to send | Owner sends it to counsel; on approval sends approver name/firm + date for recording. Paid enrollment stays OFF (CR-01) until then; Stripe stays NOT_CONFIGURED. |
| 7 | **LetterStream + Telnyx** | OPEN — needs accounts + credentials | LetterStream account + API ID/KEY/URL + one live certified-mail submission; Telnyx API key + fax-capable number. Until then, provider mailing/fax stay honestly unavailable and the manual path is the only mail route. |
| 8 | **Real Part VIII fixtures FX-01–FX-16** (test 33 NOT_RUN) | OPEN — needs owner-supplied fixtures | Real redacted fixtures + reviewer manifests + consent/ownership records. Synthetic placeholders must never be scored as real. |
| 9 | **Score Logic Pro LLC postal address** | OPEN — none on file | Needed for email footers (and the privacy-page rewrite in P0 #6). Never invent one. |
| 10 | **SMTP_PASSWORD for MUSE OS email** | OPEN — needs owner to paste into the MUSE OS Render env | Email (SMTP) stays NOT_CONFIGURED until then; sends record `blocked_no_email_on_file` / never sent. |
| 11 | **Report-pull provider** (S1-15, bucket (b)) | OPEN | Choice + API credentials + hosted-flow details + one-time vs standing refresh decision. |
| 12 | **Official-source verification of the 14 specialty agencies** (F-S4-01/02/07/10/13, F-S5-11) + verified state freeze law (Alabama named) + §1681a determinations | OPEN — external input | Until verified, all agency procedures stay UNVERIFIED (honest) and freeze letters use consumer-supplied destinations. |
| 13 | **AWS account / S3** | PAUSED — owner choice | AWS signup paused at the billing step (card not accepted); Supabase Storage is the live provider and S3 is the later alternative (`STORAGE_PROVIDER=s3`). Resume only if the owner wants the AWS path. Free-plan note: the AWS account, if created on Free (6 months), closes automatically after 6 months / credits unless upgraded. |

## 14. Needs browser verification (consolidated — none of these were verified by this audit)

1. Live first upload after the 400 fix deploys (bucket creation + stored result) — E-01 / IP-2.
2. Wizard report-upload restore end to end (IP-1) + the "Add my other reports" tap flow (B-M-1).
3. Per-step advance timing as felt on a phone during the ~9–10s model call (loading state vs frozen UI) — F-2.
4. End-to-end extraction "reading" experience on a real upload; first-ever live extraction against a real report (chunking, partial-page banner, First Look counts); one real merged-file upload (does the model split it into 3 per-bureau documents?) — B-M-2, F-3.
5. iPhone HEIC photo through the license/bill boxes (what the picker offers, what error appears) — B-M-3.
6. Cold-start first-hit timing after >15 min idle — F-4.
7. Demo sign/send flow on `/documents` (what the synthetic-letter send screen shows; whether a demo letter can be marked mailed) — A-MA1.
8. `DEMO_CONSUMER_NOTICE` banner visibility on the 5 dashboard pages; how invisible `border-white/25` panels render on `/documents` and `/game-plan`; the documents letter-preview appearance — A-C1, G-D1, G-D2.
9. All 7 wizard illustrations painting; cost-calculator "Illustration only" label rendering on `/game-plan` — G-§1.1, A.
10. Staff GETs responding publicly on the live deployment (D-S1); audit-trail export render/download (button disabled live); digest toggle live visibility (D-C2); whether any live session still carries `documents_ready` (D-C1).
11. Home-page upload resuming vs restarting a session after a failed extraction; trial "no card" claim and trial-cancel flow end to end; `/cancellation` footer reachability — A-M3, A-M4, A-M6.
12. Stale-plan behaviour live after a re-upload (game plan shows the old audit) — C-M5.
13. Within-window collection finding getting no Doc H in a live walkthrough — C-M1.
14. Freeze correspondence UI absence on any route — B-M-7.

## 15. Appendix

### Suite / test state as observed

- This audit did **not** re-run the test suite (per task: audit, not rebuild). Last verified state at HEAD `549b204`: **1163/1163 tests passing, `tsc` clean, build clean** (parent verification, 2026-11-20 20:16–20:21 CST). The concurrent fix build's uncommitted test changes (`tests/supabase-storage-client.test.ts`, `tests/file-store.test.ts`, `tests/anthropic-keepalive.test.ts` (new), `tests/documents-step-rework.test.ts`, `tests/upload-picker.test.ts`) were **not run by this audit**.
- Test 33 remains **NOT_RUN** — no real redacted Part VIII fixtures exist; all 16 manifests are `SYNTHETIC_PLACEHOLDER`, 0/16 scored. Tests 1–32 verified PASS in the 2026-11-19 gap audit; test 34 PASS. Never mark test 33 PASS on synthetic data.

### Live `/api/status` snapshot (2026-11-21 05:17 UTC, warm instance)

Persistence `mode: postgres, mirrorErrors: 0, lastError: null` (per-process counter — proves nothing about migrations 0011–0013, see E-05). Integrations: Supabase Postgres CONFIGURED_UNVERIFIED · Supabase Storage CONFIGURED_UNVERIFIED · Stripe NOT_CONFIGURED (CR-01) · LetterStream NOT_CONFIGURED · Anthropic CONFIGURED_UNVERIFIED (10 calls, 4 failures, `lastCallMs: 9418`) · Identity vault CONFIGURED_UNVERIFIED · Email (SMTP) NOT_CONFIGURED · SMS (Twilio) CONFIGURED_UNVERIFIED · S3 NOT_CONFIGURED (later alternative). `/api/health` ok.

### What is working (verified, no action)

- All 20 pages + 76 API routes render/reachable; no 404s, no dead buttons, no orphan routes.
- Wizard II.4/II.5 contract, static fallback, First Look (stored extraction only), JSON-only step route, safe-json client, last-4-only / full-SSN refusal at every layer.
- Audit rules + gates (cross-bureau lead-only, verified citations only, Doc G/H address discipline, version-bound release gate), tracking deadlines from receipt date, 15-min presigned downloads with session-ownership check.
- Freeze honesty (14 + 3, all procedures UNVERIFIED, evidence-gated lifts, real pdf-lib PDF), notification validation/dedupe/gates that never claim an unsent send, staff mutation lockdown.
- Data layer (service-role server-side client, UUIDv5, merge-only hydration, in-memory fallback, real persistence-mode reporting), real AES-256-GCM vault, key server-side only everywhere (Anthropic, Supabase service-role, Twilio, SMTP).
- Design system at token level (glass panels, nav, defined buttons, no dark backgrounds, no white-on-light text); illustrations on all 7 wizard steps; infographics on `/`, `/how-it-works`, `/game-plan`; mock stats 847 / $2.1M / 98% appear nowhere.
- Pricing/legal copy: no $99, no 14-day guarantee, no `support@` in rendered copy; contact is `info@creditenforcement.app` everywhere; paid enrollment OFF holds (no checkout path).
