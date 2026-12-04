# Wizard Illustrations Report — 2026-11-20

Every wizard screen the customer sees now has a header illustration in
the same visual family as the Documents step's driver's license /
utility bill art. Pure SVG/CSS, no photos, no external assets, no
invented figures or statistics, no outcome promises. Nothing was
pushed — local commit only, for parent verification.

## What changed

**New file — `lib/onboarding/illustrations.tsx` (12 illustrations)**

All share the Documents-step treatment: `viewBox="0 0 200 120"`,
`className="h-28 w-full"`, `role="img"` with a plain-language
`aria-label`, stroke weight 1.5, palette neon pink `#ff2d78`,
graphite `#1f2432`, chrome `#d5d9e2`, mid grey `#8a90a0`, light grey
`#c6cad6`, paper `#f4f6fa`, white. Each depicts only its step's
subject:

| Screen | Illustration | aria-label |
|---|---|---|
| Account (email landing) | Envelope with @ | Illustration of an envelope |
| Welcome | Shield + checkmark | Illustration of a shield with a checkmark |
| Goals | Target + arrow | Illustration of a target with an arrow |
| Process | Three checked steps on a rail | Illustration of three steps in a row |
| Portal | Dashboard window | Illustration of a dashboard |
| Timeline | Calendar page | Illustration of a calendar |
| Complete | Flag + checkmark | Illustration of a flag with a checkmark |
| Letters | Letter sheet + envelope | Illustration of a letter and an envelope |
| Texts | Phone + message bubble | Illustration of a phone with a text message |
| Trial | Shield + clock | Illustration of a shield with a clock |
| Notifications | Bell with badge | Illustration of a notification bell |
| Done | Checkmark in a circle | Illustration of a checkmark in a circle |

`WizardStepIllustration({ step })` maps the six core steps that need
one and returns `null` for `documents` — that step already has its
two identity illustrations. `WIZARD_ILLUSTRATIONS` is the registry
the tests enumerate.

**`app/onboarding/page.tsx` — additive only (43 lines added, 0 removed)**

- One import of the illustrations module + `DisputeProcessTimeline`
  from `lib/marketing/infographics`.
- Each illustration sits directly under its screen's `<h1>` in a
  `mt-4` wrapper; the core steps render `<WizardStepIllustration
  step={step} />` under the step headline.
- Bonus strip (optional, included — it fit naturally): the done
  screen now also shows the reused 7-step `DisputeProcessTimeline`
  under the heading "The dispute process, step by step".
- No step copy, questions, quick replies, or II.4/II.5 contract
  touched. No `capture=` attribute added or changed. No file input
  touched. No extraction-pipeline code touched.

**Deliberately left out**

- The Documents step got no new illustration — it already has its
  two (`DriversLicenseIllustration`, `UtilityBillIllustration`),
  left exactly as they are (verified by test).
- The notification bell carries a generic badge "1" (a standard
  bell-icon badge, not a statistic or outcome claim).
- No cost chart on the done screen: the 7-step timeline is the
  strip that fits a completion screen; the cost chart belongs to
  the game plan, where it already lives.

## Verification

- `npm test` — **53 files, 1106 tests, all passing** (was 1074
  before this change; the new file
  `tests/wizard-illustrations.test.ts` adds **32 tests**).
- New tests assert: every illustration renders an `<svg role="img">`
  with its aria-label and the 200×120 viewBox; `WizardStepIllustration`
  maps all six core steps and renders nothing for documents; the page
  wires one illustration per screen after its heading; the documents
  step's two illustrations are unchanged; no `capture=` attribute, no
  `<img>`, no external URLs, and the only "guarantee" wording in the
  page is the pre-existing footer disclaimer ("No guarantee of
  deletion, score change, or any outcome"); every colour in the new
  file is in the shared family palette.
- `npx tsc --noEmit` — clean (exit 0).
- `npm run build` — clean (exit 0); `/onboarding` builds at 14.3 kB.
- Secret scan of the diff (credential patterns, API keys, full SSN
  shape, bearer tokens, real names/addresses) — **clean, no matches**.
  Only synthetic naming is used (no Jordan Lee / Springfield IL
  references appear anywhere in the new code).

## Commit

Local commit on `main` (not pushed):

- `app/onboarding/page.tsx`
- `lib/onboarding/illustrations.tsx`
- `tests/wizard-illustrations.test.ts`
- `WIZARD-ILLUSTRATIONS-REPORT.md` (this file)

Note: the working tree also contained uncommitted migration-0013
files from another task (`lib/foundation/migrations.ts`,
`tests/session1.test.ts`, `tests/session6.test.ts`,
`MIGRATION-0013-REPORT.md`, `supabase/migrations/0013_*`,
`tests/migration-0013.test.ts`). They were **not** touched and were
**not** included in this commit; the full-suite run above passed
with them present.
