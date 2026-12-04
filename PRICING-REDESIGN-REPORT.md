# Pricing + Redesign Report — 2026-11-19

## What michael decided

1. **Pricing: 3-day free trial + $49/month, NO $99 setup fee.** Customers pay
   their own mailing through LetterStream instead.
2. **Design: same current color scheme, made bright** (black / chrome /
   pink-neon, brighter and more luminous).
3. **App similar to the Cresla reference screenshots, but better** — step-based
   onboarding with progress dots, one question at a time, live letter
   preview, phone-number-for-texts, 3-day trial paywall, notification step.
   Credit Enforcement's own brand and words; the report-upload flow;
   no IdentityIQ, no Cresla branding or copy.
4. This pass folds in the queued work: the marketing-page UX rework, the
   Fortune 500 graphics/infographics, and the 3-bureau upload entry on the
   marketing page.

## Pricing — changed everywhere

- `lib/marketing/content.ts`: PLANS is now free + monthly only. Monthly is
  `"$0 for 3 days, then $49 per month"`, `monthlyCents` 4900, `setupCents` 0.
  New exports: `TRIAL_DAYS = 3`, `MONTHLY_CENTS = 4900`,
  `planTotalCents("monthly", months)` ($49 × months, clamped 1–24),
  `trialCancelledCents()` ($0), `trialEndsAt(start)` (start + 3 days).
  FAQ "How much does it cost?" now says 3-day free trial, $49/month,
  no setup fee, mailing paid by the customer through LetterStream.
- `lib/marketing/calculator.tsx`: rewritten as a trial calculator —
  trial card ($0, cancel before day 3) vs after-trial card ($49/mo × months
  slider). No setup comparison, no outcome promises.
- `app/pricing/page.tsx`: two plans, new trial strip ("NO CHARGE TODAY ·
  CANCEL BEFORE DAY 3 — Try free for 3 days. $0 today.").
- `app/terms/page.tsx`: "Plans and billing" now reads 3-day free trial,
  then $49/month, no setup fee, cancel in the trial = $0.
- `app/how-it-works/page.tsx`: step 3 copy updated to the trial pricing.
- `DEPLOY.md` Step 4: CR-01 now covers the new arrangement; the counsel
  brief is flagged as outdated (see below).
- No `$99` remains in any rendered marketing content (comments documenting
  the history are the only matches). Verified by test.

## Theme — same palette, bright

- `tailwind.config.js`: brighter `panel` (#171b26), new `panelBright`
  (#1f2432), brighter `chrome` (#d5d9e2), `neonSoft` (#ff5c96), `glow` /
  `glowSm` shadows.
- `app/globals.css`: luminous pink radial halo at the top of every page,
  body text #eef1f6, pink text selection. Same hues, brighter execution.

## Marketing homepage — reworked

- `lib/marketing/components.tsx`: `MarketingHeader` is now sticky
  (`bg-ink/90 backdrop-blur`) with a glowing free-scan CTA.
- `lib/marketing/infographics.tsx` (new): `BureauStrip` (Experian /
  Equifax / TransUnion), `ProcessGraphic` (Upload → Review → Send &
  track), `TrialTimeline` (Today $0 → Day 1–3 free trial → Day 3 $49/mo),
  `HeroStats` (3 bureaus, 12 violation types, $0 to start). Pure SVG/CSS,
  no images; every figure is a verified fact.
- `lib/marketing/report-upload.tsx` (new): a REAL upload entry — one
  merged file, or three separate files. Creates a real onboarding session,
  uploads the file(s) to it (bytes to S3 when configured, otherwise
  session-only, and the UI says which), then redirects to
  `/onboarding?session=<id>`. Never asks for bureau credentials.
- `app/page.tsx`: two-column hero (copy + stats left, upload right),
  bureau strip, process graphic replacing the plain step list, trial
  timeline above the calculator, brighter cards throughout.

## Merged 3-bureau upload — server

- `lib/onboarding/upload.ts`: `UploadRecord` gains `merged: boolean`
  (false for single uploads). `recordMergedUpload(slots, input)` validates
  once and returns one record per bureau sharing the file, marking all
  three slots uploaded ("3 of 3 uploaded").
- `lib/integrations/file-store.ts`: `buildMergedUploadKey` →
  `uploads/<consumer>/<session>/merged/<file>` (can never collide with a
  per-bureau key); `storeMergedUploadBytes` stores the bytes once, "s3"
  only on an S3 200.
- `app/api/onboarding/upload/route.ts`: `merged: true` branch (no bureau
  required). Shared decode/validation and a shared `finishUpload` tail
  (extraction merge + First Look + save). Honest limit, stated in code:
  **bureau segmentation for the §6.8 three-bureau comparison is NOT
  built** — the merged file is stored and all slots are marked, but
  per-bureau extraction still comes from separate data.

## Wizard — restyled + post-core screens

`app/onboarding/page.tsx` — the seven core model steps are behaviourally
unchanged (same II.4 prompt + II.5 validation, same step API, same
tap-to-answer / Back / Skip). What changed:

- **Progress dots** replace the progress bar (7 dots; completed = solid
  neon, current = glowing ring; tapping a completed dot goes back).
- **Bright theme** throughout (panelBright cards, glow on primary buttons).
- **`?session=` resume**: a session started on the marketing page is
  resumed via GET instead of always creating a new one.
- **Documents step**: merged / three-separate toggle; merged path uploads
  with `merged: true`.
- **Account screen first** (email only): saves via the contact API, then
  the core steps. No password / Apple / Google buttons — real account
  sign-in does not exist yet and dead buttons would violate I.16.
- **Post-core screens** (in order; each skips itself when its data is
  already saved, so returning consumers never re-answer):
  - **Letters** — first/last name, street, city, state, ZIP + a **live
    letter preview** (white letter card, consumer's own typed values,
    bureau tabs switching the recipient between Experian P.O. Box 4500
    Allen TX, Equifax P.O. Box 740256 Atlanta GA, TransUnion P.O. Box
    2000 Chester PA — from `lib/documents/bureau-addresses.ts`, the
    single source also used by the drafting engine). Labelled as a
    format preview: real letters are drafted from confirmed findings
    and signed before sending.
  - **Texts** — phone number + explicit consent checkbox ("Yes, text me
    my updates… Reply STOP to opt out"). Saving with consent records
    express text consent on the command center preferences (source
    "onboarding phone screen") — the same record the notification
    engine checks.
  - **Trial** — paywall: "NO CHARGE TODAY · CANCEL BEFORE DAY 3",
    $0 today then $49/month, Today / Day 1–3 / Day 3 timeline, feature
    list, "Try free for 3 days" starts the trial (startedAt now, endsAt
    +3 days). No payment is collected — billing stays OFF (CR-01).
    "I'll decide later" skips without starting. A started trial can be
    cancelled from the same screen.
  - **Notifications** — lock-screen mock with example notification cards
    (labelled as examples) and Removed / Score / Delivered / Next step
    chips. "Allow notifications" / "Maybe later" both save the choice.
- **Done screen**: recap, trial status (ends date / cancelled), where
  updates go, portal + add-reports actions.

## Contact API — new

- `app/api/onboarding/contact/route.ts` (POST): saves consumer-typed
  contact data onto the session — email, phone (+ optional express text
  consent), mailing name/address (all six validated together), trial
  start/cancel, notificationsAllowed. Validates every field and rejects
  bad input with a plain reason; nothing is invented.
- `lib/onboarding/store.ts`: `SessionContact` on the session
  (`contact: SessionContact`), `emptyContact()`, `validateEmail`,
  `validatePhone` (10-digit US → +1…, 10–15 digits otherwise),
  `validateMailingAddress` (2-letter state, 5-digit ZIP). The field
  lives in the `record_snapshots` whole-aggregate row only — **no
  migration needed**; hydration defaults it for older snapshots.
- `app/api/onboarding/session/route.ts`: the summary now returns
  `contact` and the **real persistence mode** via `getPersistenceMode()`
  — this fixes the known open item where it hardcoded
  `persistence: "local-only"`.
- `lib/documents/bureau-addresses.ts` (new): client-safe home for
  `BUREAU_ADDRESSES`; `lib/documents/drafting.ts` now imports and
  re-exports it (it previously defined the constant next to a Node
  `crypto` import, which cannot go into the client bundle).

## What was NOT built

- **No password / Apple / Google sign-in** — no real auth exists yet.
- **No checkout / payment collection** — CR-01 gate; the trial screen
  records trial state only.
- **No merged-file bureau segmentation** for §6.8 (stated above).
- **No profile-photo step** — no community/profile photos in this
  product; identity enclosures already live in the documents step.
- **No annual/monthly toggle** on the trial screen — the only plan is
  monthly; adding a toggle would invent a plan.
- **No browser push-permission request** — updates go by text/email.

## Verification (local)

- `npm test` — **329/329 pass** (314 prior + 15 new/changed:
  `tests/pricing-trial.test.ts` 14 new — trial math, merged upload,
  contact validation, bureau-address single source — plus updated
  `tests/marketing.test.ts` pricing/FAQ assertions).
- `npx tsc --noEmit` — clean.
- `npm run build` — clean (63 pages; /onboarding 9.02 kB).
- Local production smoke (`npm start` + curl): `/api/health` 200,
  `/`, `/pricing`, `/onboarding` 200; homepage contains the upload
  entry; pricing page contains the trial strip and **zero `$99`**.
- Live route checks against the production build:
  - POST `/api/onboarding/upload` `{merged: true}` → 3 records
    (`merged: true`, one per bureau), all slots uploaded,
    `"3 of 3 uploaded"`, stored `"session-only"` (S3 not configured
    locally — honest), First Look stays pending (no extraction rows,
    no placeholder).
  - POST `/api/onboarding/contact` bad email → 400 "Enter a valid
    email address."; email `Test@Example.com` → stored
    `test@example.com`; phone `(555) 555-0100` → `+15555550100`,
    `textConsent: true`.
  - Trial start → `startedAt 2026-11-19T17:07:38Z`,
    `endsAt 2026-11-22T17:07:38Z` (exactly 3 days).
  - GET `/api/onboarding/session?id=…` → contact + `persistence:
    "memory"` (real mode) + upload progress.
  - GET `/api/command-center/preferences?consumerId=…` after the phone
    save → `textConsent.granted: true`, source "onboarding phone
    screen" — the notification engine's consent record.

## What still needs michael / counsel

- **Counsel brief is outdated.** It was drafted for the $99 setup +
  $49/month arrangement. It must be **revised for the 3-day free trial
  + $49/month arrangement before it goes to counsel** (PDF-only at
  `workspace/goals/credit-enforcement-growth-os-go-live/files/counsel-brief-dispute-plan/`;
  no editable source on file, so it cannot be regenerated in this
  build). CR-01 still gates paid enrollment until counsel approves the
  new arrangement and the approval is recorded.
- After this lands: LetterStream (customer pays postage; first class or
  certified with return receipt at send time) and Telnyx fax.
- Still open from before: info@ mailbox password for this service
  (email NOT_CONFIGURED); AWS bucket + IAM + 4 Render env values
  (S3 NOT_CONFIGURED); real redacted Part VIII fixtures (test 33);
  real staff/consumer auth; specialty-agency freeze verification;
  Score Logic Pro postal address.

## Push status

Local only — NOT pushed or deployed. The parent verifies and pushes
per the established pattern.
