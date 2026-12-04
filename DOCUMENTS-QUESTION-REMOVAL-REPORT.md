# Documents-step question removal — report

Owner instruction 2026-11-20: on the wizard's Documents step, the question
"Which of these do you have ready right now?" (quick replies "Photo ID",
"Proof of address", "Credit reports", "Letters I received", "None yet")
sat below the driver's license and utility bill upload boxes and is not
relevant anymore. Removed completely. The license + bill boxes, the
report-status line, the First Look card, and the "Got it" CTA are untouched.

## What was removed

- `lib/onboarding/steps.ts` — documents step definition: `nextQuestion ""`,
  `inputType "none"`, `quickReplies []` (was multi_select + the five replies).
  Recorded as a spec deviation with the owner-instruction comment, in the
  same style as the 2026-11-19 under-30-days removal.
- `lib/onboarding/model.ts` — II.4 documents prompt: the QUESTION line is
  replaced with a no-question instruction ("This step asks NO question:
  next_question \"\", input_type \"none\", quick_replies []. Do not ask what
  they have ready — the upload boxes are the whole action."). The II.5
  schema description and the FINAL CHECK now carve out the no-question
  steps (documents, complete). The removed question text appears nowhere
  in `steps.ts` or `model.ts` — not even in comments (a test enforces this).
- The II.5 `documents_ready` validation enum in `model.ts` is unchanged:
  it still validates the profile field (empty array going forward).

## What consumed the answer, and what happens to it now

The documents answer fed exactly one thing: `documents_ready` in the
captured profile (`lib/onboarding/profile.ts`: `DOCUMENT_MAP` + the
`documents` case in `buildCapturedProfile`). That mapping and the
`documents_ready` field are kept — legacy sessions' recorded answers
still rebuild correctly, and the field stays in the II.5 schema, the
snapshot mirror, and the DB column. New sessions simply record `[]`.

Downstream consumers of `documents_ready`, and how each degrades:

- `lib/onboarding/model.ts` prompt context + `completeRecap` — the
  "Ready now: …" line is omitted when the array is empty. Safe.
- `lib/onboarding/handoffs.ts` `documentationChecklist` (Supporting
  Documentation Checklist, persisted by `completeOnboarding`) — all
  items show not-ready for new sessions. Safe direction: nothing is
  claimed ready that is not. (Follow-up opportunity, not done here:
  prefill it from the actual identity-image uploads.)
- Freeze checklist prefill (`lib/freeze/deliverables.ts`,
  `app/api/freeze/profile/route.ts`) — same: nothing prefills for new
  sessions. Safe direction; same follow-up opportunity.
- `lib/foundation/intake-fields.ts` registry — records a field only
  when it has a real value, so nothing is recorded for the empty answer.
- `lib/onboarding/flags.ts` — never consumed the documents answer.
- **First Look — did NOT consume the answer.** `reports_missing` comes
  from `lib/onboarding/first-look.ts` (actual reports received vs the
  three bureaus), and `firstLookLine` uses only the extraction-derived
  payload. No re-derivation was needed, and none was made.
- `lib/command-center/orchestrator.ts` state 6 ("Your identity
  documents are missing") — **this one did NOT degrade safely**: it
  computed missing identity documents from `documents_ready` alone,
  so after the question's removal it would have fired forever, telling
  the customer their documents were missing even after they uploaded
  both. **Fixed**: readiness is now the union of the legacy
  self-report and the actual uploads on the session
  (`session.identityImages.photoId` / `.proofOfAddress`, recorded only
  after an S3 200). Legacy sessions keep their old behaviour; new
  sessions are judged by what they actually uploaded.

## The "Got it" path (the part that could have broken)

Making the step `input_type "none"` on its own would have removed the
"Got it" button: the wizard renders the question + answers block (which
contains the CTA) only when `rendered.input_type !== "none"`. Two
changes keep the advance working:

1. `lib/onboarding/model.ts` `buildModelOutput` — the `input_type
   "none"` branch used to hardcode the complete step (`input.stepId !==
   "complete" || actionItems.length !== 3`), which would have rejected
   every model render of the documents step and forced the static
   fallback forever. It now checks the playbook's action-item count for
   the step (`actionItems.length !== def.actionItems.length` — complete
   still 3, documents 0), so the documents step keeps its personalized
   model render. `validateStepOutput`'s none-branch message was made
   step-agnostic (same rule, no behaviour change).
2. `app/onboarding/page.tsx` — a new branch renders the CTA (label from
   `rendered.cta_label`, `submitStep(step, [], "")`, `disabled={loading}`)
   plus the encouragement when `rendered.input_type === "none" &&
   step === "documents"`. It is keyed on the step, not on input_type
   alone: a crisis render is also `input_type "none"` and must NOT gain
   an advance button (its only ways out stay Back and Skip).

The step route needed no change: it already accepts an empty
non-skipped answer (`{quickReplies: [], text: ""}`) and advances.

## Verification

- Full suite: **1135/1135 passed** (1126 baseline + 9 new), 57 files.
- `npx tsc --noEmit` clean; `npm run build` clean.
- Secret scan of the diff: clean — no credential patterns, no full SSN,
  zero "Inlow". Synthetic Jordan Lee / Springfield IL only.
- New tests (`tests/documents-question-removal.test.ts`, 9 tests):
  - definition contract (no question, no replies, "Got it", 3 min);
  - removed question text absent from `steps.ts` + `model.ts` source;
  - rendered step (static fallback) has no question, no removed replies,
    still names license + bill;
  - **empty "Got it" submit advances to `process` (200) with
    `documents_ready: []`**;
  - model path accepts a valid no-question documents render
    (source "model", advances to `process`);
  - page CTA branch keyed on the documents step;
  - orchestrator state 6: no fire when both images uploaded; fires when
    neither uploaded; names only the still-missing kind on a half upload.
- Updated tests: `tests/session1.test.ts` (documents inputType "none"),
  `tests/documents-step-rework.test.ts` (no-question contract),
  `tests/documents-gotit-bug.test.ts` (button-gating test now also covers
  the no-question CTA branch). The gotit-bug route tests that POST a
  legacy "None yet" answer still pass — the route accepts and records
  it harmlessly (maps to no `documents_ready` kind); they remain as
  route-robustness coverage.

## Live re-check for the parent (run after push + deploy)

1. Open https://muse-ai-credit-enforcement-os.onrender.com/onboarding
   (wait for the deploy to finish first — do not test mid-deploy).
2. Walk to the Documents step (Step 3 of 7). Confirm: the license and
   bill upload boxes are there, the report-status line is there, and
   there is NO "Which of these do you have ready right now?" question
   and NO "Photo ID" / "Proof of address" / "Credit reports" /
   "Letters I received" / "None yet" buttons anywhere on the step.
3. Click "Got it" with nothing selected. Confirm it advances to Step 4
   (Process) on the first click, with no error.
4. Confirm the First Look card still appears once a report is read
   (unchanged — it never depended on the removed answer).

## Not done / follow-ups

- The freeze checklist and the handoff Supporting Documentation
  Checklist no longer prefill from onboarding for new sessions (they
  degrade to all-not-ready, which is honest but less helpful). A
  follow-up could prefill them from the actual identity-image uploads
  and extraction state, the same way state 6 now does.
- `DOCUMENT_MAP` / the `documents` case in `buildCapturedProfile` and
  the `documents_ready` profile field are deliberately kept for legacy
  sessions; removing them would break rebuilds of sessions recorded
  before this change.
