# Freeze Center intake rework — report

## What was wrong

The Freeze Center page opened with someone else's fake personal
information already filled in (`SYNTHETIC_PROFILE` — "Alex Morgan",
100 Example Way, Springfield IL, DOB 1985-04-12, SSN last four 1234,
alex.morgan@example.test), with prepare/submit authorizations
pre-checked, and with template A and template F letters drafted from
that canned profile. The Module 3 intake a customer actually needs
was buried below the dashboard counts, the agency directory and
filters, the agency cards, the relationship map, and the Module 12
management center.

## What the page is now

`app/freeze/page.tsx` — two things only, in order, under the title
and one plain sentence ("Freeze the secondary bureaus that hold your
data."):

1. **Your information (Module 3 intake).** Starts empty — every field
   blank, every checkbox unchecked, authorizations unset. Fields: legal
   first/last/middle name, current address, date of birth, SSN last
   four (four digits only — a full SSN is refused, never stored),
   email, telephone, state of residence; identity-theft / FTC report /
   police report / pending-application checkboxes; when a pending
   application is checked, the I.9 freeze-timing notice appears with
   its own acknowledgment checkbox; prepare and submit authorization
   checkboxes, both starting unset.
2. **Make your freeze letters.** The 14 specialty agencies
   (`SPECIALTY_AGENCIES` in `lib/freeze/agencies.ts`), loaded from
   `/api/freeze/agencies` and filtered to `kind === "specialty"` — the
   three nationwide bureaus are not in this flow. Each selected agency
   needs its freeze mailing address or portal URL, copied from that
   agency's own website; the letter says the destination came from the
   customer. "Make freeze letters" saves the profile, assesses each
   agency, generates template A from the entered profile, and shows
   each drafted letter with a Print button, plus plain-words reasons
   for any agency whose letter could not be made. Nothing is sent for
   the customer — they print and mail each letter themselves.

## What was removed from the customer page

- The `SYNTHETIC_PROFILE` constant and every use of it, including the
  `consumerId: "synthetic-consumer-1"` identity and the pre-checked
  authorizations. The page now mints a per-visit consumer id
  (`crypto.randomUUID()`, kept in `sessionStorage` for the tab) that
  identifies this visit's intake and letters only — it is not a
  person, and nothing about a real consumer is assumed from it.
- Dashboard counts block, action buttons (load dashboard/directory,
  report, submissions, correspondence, offers, deliverables), the
  seven filters, the agency cards/directory, the relationship map,
  the "Use my onboarding answers" prefill section, and the whole
  Module 12 management center (lifts, submission history,
  correspondence upload, denied-freeze assistance template F, record
  a freeze confirmation). The `capture="environment"`-style hazard
  does not apply here; the SSN input no longer has `maxLength={4}`,
  so a pasted full SSN reaches validation and is refused in plain
  words instead of being silently truncated into a last four.

## How letters get the profile

`makeLetters()` validates the intake with
`missingFreezeProfileFields()` (new, in `lib/freeze/profile-form.ts`)
and stops, naming every missing field in plain words, before anything
is sent. It then POSTs the entered profile to `/api/freeze/profile`
(the server merges and validates it, refusing a full SSN), and for
each selected agency POSTs `/api/freeze/eligibility` then
`/api/freeze/requests` with `template: "A"`, `profile: savedProfile`
(the profile the server just returned), and
`consumerProvidedDestination` (the destination the customer typed).
No letter path on this page can run from a canned profile anymore.

`lib/freeze/profile-form.ts` is new and deliberately import-free, so
the client page can use the same empty profile, SSN rule, and
completeness check as the server: `emptyFreezeProfile`,
`validateSsnLastFour`, and `missingFreezeProfileFields` moved there
verbatim from `lib/freeze/profile.ts`, which re-exports them (server
imports unchanged). The move was necessary because `profile.ts`
imports the consent ledger, which pulls in Node's `crypto` — not
importable from a client component. The timing-notice text shown on
the page is the same string as `freezeTimingNotice` in
`lib/freeze/engine.ts`; the test suite asserts the two agree, so a
change to either must change both.

## What was deliberately left

- **The management center is staff work now, not customer work.**
  Lifts, submission history, correspondence upload, denied-freeze
  assistance (template F), and recording confirmations still exist as
  APIs and `lib/freeze` modules — nothing under them was deleted —
  but they have no UI on the customer page. If staff need them, they
  belong on a staff page (the same pattern as `/staff`), not here.
- **Smart-intake prefill is gone from the customer page.** The
  "Use my onboarding answers" section (enter an onboarding session id,
  tick fields to reuse) was a third mechanism on a page that is now
  two steps; the `/api/freeze/profile/prefill` API and
  `lib/freeze/prefill.ts` are untouched and can be restored.
- **No bureau freezes in this flow.** The three nationwide bureaus
  are excluded by design (the customer asked for secondary bureaus);
  the bureau freeze path is unchanged elsewhere in the system.
- **Template F is not reachable from this page anymore.** It lived in
  the removed management center; template A is the only letter this
  page makes. F still exists in the letter engine.

## Verification

- `npm test`: **872/872 pass** (39 files) — baseline 844, plus 16 new
  tests in `tests/freeze-intake.test.ts` (empty intake, no mock data,
  intake-first order, removed sections gone, specialty-only list,
  completeness gate, letters drafted from the entered Jordan Lee
  profile with the mock absent, timing-notice agreement), plus 12
  tests from the parallel extraction build running in the same tree.
- Four assertions in `tests/tier5.test.ts` were rewritten (not
  deleted): they asserted the old page rendered the counts header,
  filters, relationship map, and management UI. They now assert the
  new page does not render those sections; the underlying dashboard,
  relationship, and management behavior is still covered by the
  neighboring lib/API tests in the same file, which are untouched.
- `npx tsc --noEmit`: clean (exit 0). Note: an earlier run showed 2
  errors in `tests/real-report-extraction.test.ts`, a file owned by
  the parallel extraction build — that build fixed them while this
  work ran; no file outside this pass was touched to make tsc pass.
- `npm run build`: clean (exit 0); `/freeze` builds. Two earlier
  build attempts failed with filesystem errors (`ENOENT` renaming /
  writing inside `.next`) while the parallel build was running
  `next build` on the same tree at the same time; a clean rebuild
  after that process finished passed.
- Secret scan of this pass's diff: clean. Added lines contain no mock
  consumer data and no credential patterns; the only mock-name
  matches in the new test file are negative assertions
  (`not.toContain("Alex Morgan")`, etc.).

## Files changed

- `app/freeze/page.tsx` — rewritten (1,023 lines → 370): intake
  first, letters second, nothing else.
- `lib/freeze/profile-form.ts` — new, client-safe intake helpers.
- `lib/freeze/profile.ts` — the three pure helpers moved out,
  re-exported from `profile-form.ts`; merge/record logic untouched.
- `tests/freeze-intake.test.ts` — new, 16 tests.
- `tests/tier5.test.ts` — four page-content assertions rewritten
  for the new page.
- `FREEZE-INTAKE-REPORT.md` — this file.
