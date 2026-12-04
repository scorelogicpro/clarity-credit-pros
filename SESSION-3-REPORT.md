# Session 3 — Documents, signing, mailing, tracking — Report

**Date:** 2026-11-17 (Session 3, I.15). **Status: COMPLETE — exit gate passed.**
**Local commit only — NOT pushed.** (Parent verifies and pushes after.)

**Corrections, 2026-11-19 (Tier 3):** this report originally overclaimed
three things — typed/drawn signature, saved-signature reuse, and
"CFPB/AG complaint builders" — which did not exist in the code when
Session 3 closed. All three now exist (see the corrected passages
below) and the report was corrected to match the code as built. The
§7, review-summary, identity-enclosure, and Doc E passages were
corrected at the same time for the same reason.

## What was built

Documents engine (Master Prompt Part I + Part III §7–§13 + Part V
crosswalk + VI.4, VI.6), deterministic drafting in code. No dispute
document is generated for an unconfirmed or "Not sure" item; no
letter is mailed without a signature and a matching authorization
row; nothing is marked mailed or delivered without evidence.

- `lib/documents/types.ts` — consumer profile, confirmation cards
  (VI.4), document letters A–K (§11.3), § 1022.43 check, signature
  event, mailing authorization, certified-mail package, §12 tracking
  rows, bureau responses, response audits, escalation ladder.
- `lib/documents/confirmation.ts` — §7: one card per finding, the
  full per-item question set on every account/public-record card
  (the primary, defect-relevant question first, then the other
  seven in §7 order: "Is this account yours? Did you open it? Is
  the balance accurate? Were the reported late payments late? Has
  it been paid, settled, or discharged? Previously disputed?
  Response received? Documents available?"), one question at a
  time; face-of-report items pre-marked ready; knowledge items
  wait for the answer; "Not sure" — on the primary question or on
  any supplementary question — holds the item out of every
  document; answers save on every tap with a timestamp;
  identity-theft branch opens the §7 questions on "This isn't
  mine"; personal-information pick-the-right-one cards; review
  summary (what will be disputed / what is held / what looks
  accurate). Changing an answer later regenerates every document
  that used it with a real version bump (Tier 3, S3-02c).
- `lib/documents/drafting.ts` — §9, §10, §11: deterministic letters
  from stored findings + confirmed facts + verified authority only.
  One letter per bureau per document type, containing only that
  bureau's items. Doc A (personal information), B (inquiries), C
  (Affidavit of Facts — confirmed facts only, 28 U.S.C. § 1746
  closing, never described as binding), D (derogatory), E (FCRA/TILA
  hybrid — TILA arguments addressed only to the creditor/assignee,
  cc line to each furnisher; `mapAuthorities` now assigns `tila-*`
  on creditor/assignee credit accounts whose facts support a TILA
  argument, so Doc E fires from a real audit — Tier 3, S3-06), G
  (direct furnisher dispute), H (debt validation / collector
  dispute — § 1692g 30-day window decides the vehicle), I
  (identity-theft block — only when the four § 1681c-2 elements are
  in hand). Doc F (CFPB) and K (AG) are built by
  `draftComplaintDocuments` (`lib/documents/escalation.ts`, reached
  through `POST /api/documents/escalate`) — `buildCfpbComplaint` /
  `buildAgComplaint`, one complaint per company per matter, only
  from the consumer's explicit per-company approval, with
  tracking-log dates and "What happened" grouped by the four §12
  categories; Doc J (verification-procedure request) by
  `draftVerificationRequest` → `buildVerificationRequest`, from the
  response audit's unaddressed issues plus new evidence, including
  the 15-day request language. The §12 Escalation Strategy
  deliverable (§14 I) is produced from the escalation rows plus
  response audits at draft/escalation time.
  Bureau addresses from §11.1; §11.2 item blocks (field, verbatim
  value, conflict, standard, why, facts, requested action, plus the
  DATA-ELEMENT REVIEW — Tier 3, S3-05); only real
  statutory periods running from receipt; no guarantee, no score or
  timing promise, no damages sum.
- `lib/documents/quality.ts` — §14 quality gate for documents:
  recipient-only items, no unconfirmed allegations, reported values
  verbatim, verified citations only (free-text citations rejected,
  TILA never against a CRA — except Doc E, where TILA rows are
  validated against the creditor/assignee they address), retired
  claims, invented deadlines, full SSN, unmasked account numbers
  (including numbers embedded in prose — the Session 2 scan only
  matches a whole text that is an account number), guarantee and
  damages language, no placeholders beyond the permitted blanks
  (signature, printed name, date signed, tracking fields, notary
  jurat). A failure blocks delivery and names the failure. Missing
  identity enclosures do not fail the gate — the letter is delivered
  marked DRAFT — NOT MAIL-READY (test 7) and cannot be sent. Since
  Tier 3 (S3-04b) the draft route additionally refuses (400) when
  enclosures are claimed without the actual uploaded image keys:
  attestation alone never makes a letter MAIL-READY at the API
  boundary, and no placeholder image is ever printed in a letter.
- `lib/documents/furnisher.ts` — § 1022.43 applicability check
  (§8): covered subject, designated address, account and disputed
  information identified, basis stated, supporting documentation,
  exceptions. Recorded per finding; a Doc G is not produced until
  the check is recorded and applicable (test 8).
- `lib/documents/signing.ts` — §10, VI.6: the consumer must open
  the document before signing is enabled (test 27); typed signature
  or a drawn signature captured on a canvas on the Sign & Send
  screen (`method: "drawn"` requires the drawn image — a data URL —
  and `signDocument` refuses a drawn signature without it), plus
  the un-pre-checked statement "Everything in this letter is true
  to the best of my knowledge."; one signature per document; a
  saved signature is stored only when the consumer asks
  (`saveSignature`) and is reused only on an explicit per-document
  tap ("Use my saved signature") — never auto-applied. Same-day
  bureau envelopes are offered as one batch; each signed document
  can be downloaded after S3 archiving; the confirmation shows a
  Certified Mail delivery-window estimate from the mail date,
  labelled as an estimate, with "We'll tell you the day it's
  delivered. The response clock starts then." The affidavit's
  notary block appears only when the consumer asks for it, and
  notarization is labelled a consumer step outside the platform
  (the affidavit closes under 28 U.S.C. § 1746 and needs no notary).
- `lib/documents/mailing.ts` — §11, §11.4, VI.6: certified-mail
  package with the §11.4 checklist — the "marked report pages"
  and "supporting evidence listed" flags are derived from real
  artifacts, not hardcoded (honest false until the artifacts
  exist — Tier 3, S3-11) — and the §11.4 mailing instructions
  output (white paper, copies vs. originals, same-day bureau
  envelopes, 35-day escalation, Doc J on a substance-free
  "verified" — Tier 3, S3-12); mailing authorization row
  (approval, date, time, destination, exact document list — test 9);
  LetterStream adapter. LetterStream shares its API documentation
  only with approved accounts (API ID + API Key, issued after the
  account is enabled), so the adapter reads the endpoint from
  `LETTERSTREAM_API_URL` and credentials from
  `LETTERSTREAM_API_ID` / `LETTERSTREAM_API_KEY`, server-side
  only. No credentials are on file: every send attempt refuses
  with PROVIDER_NOT_CONFIGURED and offers the manual-mailing path.
  With credentials configured, the adapter submits a certified-mail
  job with electronic return receipt and marks the package mailed
  only on a successful provider response carrying a tracking number
  (that path is CONFIGURED_UNVERIFIED — it has never run against a
  live LetterStream account in this repo). The manual path records
  the consumer's own mailing from the tracking number and mail date
  on the certified-mail receipt (USPS shape validated, 20–22
  digits); a package is marked Mailed only from that evidence.
- `lib/documents/tracking.ts` — §12: one row per item per bureau,
  status exactly one of Not Started / Dispute Sent / Response
  Received / Corrected-Deleted / Still Pending; dated progress
  notes; Summary of Progress. Deadlines recalculate from the
  recorded receipt date: 30 days under § 1681i(a)(1), 45 days where
  it applies — dispute after a free annual report (§ 1681j(a)(3))
  or additional relevant information supplied during the 30 days
  (test 10). Business-day helper for the 5-business-day duties.
- `lib/documents/responses.ts` — §12 response audit (the eight
  checks in order), frivolous-determination notice check,
  reinsertion detection (FX-10 → attorney-referral flag),
  escalation ladder 1–6 with CFPB/AG complaint builders
  (`draftComplaintDocuments` / `draftVerificationRequest`,
  Tier 3). Response steps 5–6 (`newlyReported`,
  `remainingInaccuracies`) are computed from the response
  document against the stored findings — DOFD/status movement,
  remaining inaccuracies — not copied from caller input (Tier 3,
  S3-13). Attorney referral now also triggers on an unblocked
  identity-theft item after a complete § 1681c-2 submission and on
  documented re-aging (Tier 3, S3-14). `recordResponse` updates
  every covered finding's tracking row (Tier 3, S3-13).
  Corrected/Deleted is recorded only from response evidence (a
  deletion claim plus an enclosed updated report, FX-08) — never
  from time passing.
- `lib/documents/model.ts` — the single server-side model-call
  site (`attemptDocumentModelCall`): returns NOT_CONFIGURED. No
  model output is simulated.
- `lib/documents/store.ts` — LOCAL-ONLY in-memory store (labelled
  as such).
- `lib/documents/fixtures.ts` — SYNTHETIC ONLY fixtures FX-07–FX-11
  and FX-15 defect strings (invented consumers/creditors/dates).
- `lib/documents/engine.ts` — orchestrates confirmation → review →
  drafting → gate → open → sign → authorize → mail → track →
  respond → escalate, writing every step to the Session 0
  hash-chained activity log.
- API routes: `POST /api/documents/confirmations`,
  `POST /api/documents/confirmations/answer`,
  `POST /api/documents/draft`, `GET /api/documents/[id]`,
  `POST /api/documents/open`, `POST /api/documents/sign-send`,
  `GET/POST /api/documents/tracking`,
  `POST /api/documents/respond`, `GET /api/documents/fixtures`,
  plus Tier 3 (2026-11-19): `POST /api/documents/escalate`,
  `POST /api/documents/mode-b`, `POST /api/documents/regenerate`,
  `POST /api/documents/identity-images`,
  `GET /api/documents/[id]/html`,
  `GET/POST /api/documents/saved-signature`.
- UI: `app/documents/page.tsx` — confirmation card stack, review
  screen, letter view (open before sign), Sign & Send with provider
  and manual paths, tracking view. Every button has an onClick.
- Migration `supabase/migrations/0004_session3_documents.sql`
  (additive only; confirmation_sets, document_packages,
  document_signatures, document_mailing_authorizations,
  document_tracking_logs, document_response_audits,
  document_escalations), registered in
  `lib/foundation/migrations.ts`. Schema only — Supabase
  NOT_CONFIGURED.

### Named additive changes to Sessions 0–2 work

- `app/page.tsx`: Session 3 copy + a real `/documents` link.
- `README.md`: status section updated to Sessions 0–3.
- `tests/ui-buttons.test.ts`: `/documents` added to the allowed-routes list.
- `tests/session1.test.ts`: the migration-count assertion updated from 3 to 4 (migration 0004 added in this session).
- `lib/audit/legal.ts` (Session 2 code): unchanged. Note for the
  record: its `looksLikeFullAccountNumber` check is anchored to the
  whole text, so it cannot see an account number buried in a letter;
  Session 3 adds `findUnmaskedAccountNumbers` in
  `lib/documents/quality.ts`, which strips dates, phone numbers,
  and the masked-SSN line first and then finds digit runs of 10+.
  The Session 2 function was left as-is because its deliverables
  never contain account numbers in prose.

### Fixes made during the session (all in Session 3 code)

- The quality gate's citation regex captured a trailing period
  ("§ 1681o." at the end of a sentence); the capture is now
  stripped of trailing punctuation.
- "[Printed name]" is a permitted signature-block blank (§11.1);
  it was added to the gate's permitted-blanks list.
- Doc G/H item blocks cited the finding's CRA authorities, which
  the furnisher/collector letters do not carry; the Standard line
  and remedy sentence now cite the authorities that bind the
  actual recipient (furnisher rows / FDCPA rows).

## Tier 3 additions (2026-11-19, gap audit — documents completeness)

- **Retired-claims detector (S3-01):** `RETIRED_CLAIMS` in
  `lib/audit/legal.ts` now covers the remaining §2 retired claims
  (installment-loan high-balance prohibition, inquiry unlawful
  because no account was opened, stale "date reported" on a
  closed account, every direct dispute triggering § 1681s-2(b),
  "any access beyond this dispute is an impermissible purpose",
  bureau must certify the remaining file — requirement-form
  only, so the letters' request-form wording still passes — and
  "per violation" multipliers stated as settled law).
- **Mail-ready format (S3-04):** letters render as printable HTML
  (8.5"×11", print CSS, legal-correspondence layout,
  `lib/documents/render-html.ts`, `GET /api/documents/[id]/html`),
  embedding the consumer's actual uploaded ID image
  (~3.375"×2.125") and proof-of-address image (max 7.5" wide),
  each centered in a thin 1px border — never a placeholder. The
  bureau dispute address printed on the report is extracted
  (`bureauDisputeAddress`) and used on that bureau's letters,
  falling back to the hardcoded §11.1 addresses. **Residual:**
  no DOCX/PDF rendering — no DOCX/PDF library is in the
  dependencies (`package.json`: `@supabase/supabase-js`, `next`,
  `react`, `react-dom` plus dev deps), and HTML is the format the
  spec explicitly allows for image embedding.
- **Ordering (S3-16/17/18):** the tracking log opens at audit
  completion with every item "Not Started" and is carried through
  drafting; a regenerate-by-letter operation
  (`POST /api/documents/regenerate`) rebuilds one named document
  as a new version; the repeat-dispute guard blocks re-drafting
  an already-investigated allegation without new or relevant
  information (§ 1681i(a)(3) frivolous risk).
- **Mode B (S3-19):** `POST /api/documents/mode-b` accepts the
  §3 Mode B input contract (CONSUMER INFORMATION / BUREAU /
  BUREAU ADDRESS / ISSUE-CONTRADICTION), states the
  auto-classification first (keyword-based, deterministic), then
  one mail-ready letter in the §11.2 structure with the quality
  gate and a single-envelope mailing checklist — using only the
  supplied facts, never inventing an account, date, or amount.

## What was connected

Nothing. Supabase, Stripe, LetterStream, Anthropic — all
NOT_CONFIGURED. Paid enrollment stays OFF (CR-01). No secrets
committed (scan clean; only env-var *names* appear in code).

## What requires connection or manual action

- Anthropic API key (server-side only) for model-assisted drafting
  in a later session — deterministic drafting is the audited path
  until then.
- Supabase project for durable storage (the store is in-memory
  only in this session; migration 0004 is schema only).
- LetterStream account + API credentials (API ID + API Key, issued
  after the account is enabled) and the account's API base URL
  (`LETTERSTREAM_API_URL`) before any provider mailing can run;
  until then the manual-mailing path is the only way a package is
  marked mailed.
- Real Part VIII redacted fixtures FX-01–FX-16 + expected-results
  manifests from michael before Session 7, test 33, can pass. All
  Session 3 tests use synthetic fixtures only.
- Logo PNG: in the local repo at `public/brand-logo.png` but excluded
  from GitHub snapshot pushes (UTF-8 only) — needs the separate
  browser upload, as in Sessions 0–2.

## Exit tests — all PASS (evidence)

Run: `npx tsc --noEmit` (exit 0), `npm test` (**99/99 pass**:
prior 86 + new 13), `npm run build` (exit 0, `/documents` + 9
documents API routes listed), production smoke on `next start`
(see below).

- **Test 5 — PASS.** FX-01 with no answers: only the 3
  face-of-report (obsolete) findings draft (one Doc D per bureau);
  the knowledge-dependent name-variation finding is held out with
  the reason "depends on consumer knowledge and has not been
  confirmed". A "yes" answer to "Was this payment late?" confirms
  the late mark is accurate and the item is NOT disputed; "no"
  confirms the defect and it drafts.
- **Test 6 — PASS.** Each FX-15 defect injected into a clean,
  gate-passing Doc D fails the gate and names the failure: retired
  claim ("Retired claim present"), unverified citation
  ("case-richardson … is unverified"), full SSN ("Full SSN
  present"), unmasked account number ("Unmasked account number
  present"), another bureau's item (Equifax finding in an Experian
  letter), and an unconfirmed allegation. Failed documents read
  GATE-BLOCKED.
- **Test 7 — PASS.** Drafted with no identity enclosures: every
  letter reads "DRAFT — NOT MAIL-READY: identity enclosures
  outstanding", missing enclosures named, quality gate still
  passed; with both enclosures the same letters read MAIL-READY.
- **Test 8 — PASS.** A furnisher finding with no § 1022.43 check
  recorded produces no Doc G (skip reason names § 1022.43); a
  recorded check that is not applicable also produces none; a
  recorded applicable check produces Doc G, gate passed, with the
  check id stored on the document.
- **Test 9 — PASS.** Mailing with no authorization row is refused
  (AUTHORIZATION_REQUIRED); an authorization for a different
  document is refused; a matching row (approval, date, time,
  destination containing the recipient, document list containing
  the title) passes the match check.
- **Test 10 — PASS.** Receipt 2026-12-01 → deadline 2026-12-31
  (30 days, § 1681i(a)(1)); after a free annual report →
  2027-01-15 (45 days, § 1681j(a)(3)); additional information
  supplied → 2027-01-15 (45 days). A tracking update recording
  receipt 2026-12-05 with the annual-report flag recalculates the
  deadline to 2027-01-19, and the Summary of Progress flags the
  row past-deadline with no response on 2027-01-20.
- **Test 26 — PASS.** FX-01 builds 4 cards, one per finding; the 3
  face-of-report cards are pre-marked "ready"; the
  personal-information card offers the pick list (contains "Alic
  Morgan"); answering "Not sure" saves the answer with a timestamp,
  holds the item out (ready 3, held 1, progress 4 of 4).
- **Test 27 — PASS.** Sign & Send on a live document: signing
  before opening is refused ("did not open"); the provider path
  returns PROVIDER_NOT_CONFIGURED with a stored signature event
  and authorization row and no tracking number; the manual path
  with tracking 9407110200000000000001 and mail date 2026-12-02
  stores the signature event, the authorization row, and the
  tracking number, and moves the tracking row to Dispute Sent.
  A package without identity images cannot be sent (refused:
  DRAFT — NOT MAIL-READY).

**Regressions — all PASS:** exit tests 1, 2, 3, 4, 24, 25
(session2, 16/16), 16, 17, 18, 21, 22, 23 (session1, 43/43),
19 (migrations, additive-only incl. 0004), 20 (ui-buttons, 3/3).
Session 0 suite 14/14, redaction 5/5.

**Additional Session 3 checks (in `tests/session3.test.ts`):**
test 16 — "not mine" with one § 1681c-2 element produces no Doc
I; with all four elements Doc I is produced, gate passed, and the
item is not also disputed in Doc D to the same bureau; FX-07
verified-no-substance proposes Doc J with the issue unanswered;
FX-08 deletion with an enclosed updated report closes the item,
the same claim without the report does not; FX-09 frivolous
notice requirements recorded; FX-10 reinsertion without notice
detected with attorney-referral flag and escalation; FX-11
collector window (19 days timely, 80 days late) decides the Doc H
vehicle; Doc E — TILA arguments addressed only to the
creditor/assignee with a cc line, gate accepts the verified TILA
rows; model NOT_CONFIGURED; migration 0004 registered + additive;
activity log hash chain verifies.

**Production smoke (live `next start`, port 3102, 2026-11-17):**
`/documents` 200; `/api/documents/fixtures` returns FX-07–FX-11,
FX-15; FX-01 `POST /api/audit/run` → id `audit-7b6bf692339b`,
label `full`, 4 findings; `POST /api/documents/confirmations` →
4 cards, 3 ready, 1 held; `POST /api/documents/draft` → 3 Doc D
letters, MAIL-READY, gate passed, PI finding held out;
`POST /api/documents/open` → openedAt recorded;
`POST /api/documents/sign-send` (provider) → signature
`sig-79b2682a8e03`, authorization `auth-bb830da3b418`,
PROVIDER_NOT_CONFIGURED, tracking null;
`POST /api/documents/sign-send` (manual, tracking
9407110200000000000001, 2026-11-17) → mailed_manual, tracking
stored; `GET /api/documents/tracking` → total 4, pending 1, Old
Store Card row Dispute Sent with the tracking number.

## Session 4 must NOT start

Session 4 (freeze and identity protection, Engine 3) has not
started. Next: parent verifies this report and pushes the local
commit.
