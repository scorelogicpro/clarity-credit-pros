# Page-Audit Fix A — Customer-Journey Pages

Fixes every PAGE-AUDIT-REPORT.md finding on the customer-journey
pages (homepage, /pricing, /faq, /cancellation, /terms, /privacy,
/onboarding, /documents, /game-plan). Local build only; not pushed.

## Blockers — done

### 1. "Profile > Billing" dead end — DONE
No /profile route exists (live 404), no billing UI, no sign-in,
Stripe NOT_CONFIGURED, paid enrollment OFF. Every instruction that
sent the customer to Profile > Billing now sends them to the email
route: cancel/manage/delete by emailing
info@creditenforcement.app, subject "Cancel my plan" for
cancellations.
- `lib/marketing/content.ts` — CANCELLATION_LINE rewritten (email
  route + "3-business-day cancellation right with a full refund");
  FAQ "Can I cancel?" rewritten the same way.
- `app/pricing/page.tsx` — cancellation line replaced with the
  3-business-day right + mailto link, subject "Cancel my plan".
- `app/cancellation/page.tsx` — heading is now "3-business-day
  cancellation right"; both instructions email-primary; date
  updated to November 19, 2026.
- `app/terms/page.tsx` — billing paragraph opens with the
  counsel-review caveat; payment-method/invoices claim removed
  ("There is no payment-method or invoice page yet — no payment is
  collected while enrollment is off."); date November 19, 2026.
- `app/privacy/page.tsx` — profile/notification and account-deletion
  instructions now email-based (delete subject "Delete my
  account"); date November 19, 2026.
- Verified: no "Profile > Billing" in any customer-journey page
  source (tests assert this).

### 2. Privacy page provider claims — DONE
`app/privacy/page.tsx` fully revised to what is actually true
today: email-only identity (no sign-in provider, no password
sign-in); no payment processing (paid enrollment off, no payment
collected, no card details collected or stored); files are read
for extraction and NOT retained in cloud storage (secure file
storage not connected; file held for the session only, then
dropped; only extracted info/metadata kept); record access via
session id only (no sign-in yet, no per-account isolation).
No providers invented.

## Confusing + cosmetic — done

### "3-day" vs "3-business-day"
Trial = 3 CALENDAR days; cancellation right = 3 BUSINESS days
with full refund. "3-business-day cancellation right" is now the
wording everywhere the right is named (homepage CANCELLATION_LINE,
/pricing, /cancellation, /terms, onboarding trial screen). The
trial screen carries a "Two different periods" paragraph keeping
the two periods visibly distinct.

### Homepage
- Counsel-review notice added under the cost calculator (same
  one-liner as /pricing): "Paid enrollment is currently
  unavailable while the plan is under counsel review. The free
  scan is available now."
- Upload validates the file BEFORE creating a session — no orphan
  session on empty submit (`lib/marketing/report-upload.tsx`;
  `go()` checks each file first, then `createSession()`).
- Storage disclosure is actually seen: the redirect carries
  `?stored=session-only|s3`, and the /onboarding landing screen
  shows the storage state ("Your report was uploaded — stored for
  this session only. Secure cloud storage is not connected yet…"
  or "stored securely").
- "e-OSCAR Logic" removed from the capabilities list (no such
  integration exists).

### Legal pages
- /cancellation, /terms, /privacy: "Last updated November 9,
  2026" → November 19, 2026 (terms dated to its actual revision).
- /terms billing copy carries the counsel-review caveat (billing
  is NOT live).

### Onboarding (O1–O14) — all done
- O1: texts-phase mock labeled "TEXT MESSAGE · NOW · EXAMPLE",
  neutral body naming no bureau and claiming no delivery.
- O2: account copy softened — "Your email is where we'll send
  your findings, your letters, and your case updates."
- O3: trial screen separates the two periods (see above).
- O4: "Mail to all 3 bureaus" reworded — "Letters prepared for
  all 3 bureaus — you mail them (certified, return receipt)";
  "LetterStream mailing with the cost shown before sending is not
  connected yet — for now, mail the letters yourself…".
- O5: done screen renders from extraction status (reading /
  failed with reason + re-upload link / ready / no reports yet)
  instead of always claiming a scan is running.
- O6: "Start my 3-day free trial" button on the done screen
  (calls `saveContact({ trial: "start" })`).
- O7: Terms/Privacy agreement text now links to /terms and
  /privacy.
- O8: step-load failure renders "This step could not be loaded."
  with a "Try loading this step again" retry button.
- O9: progress dots for current/future steps are non-button
  spans (completed steps stay buttons).
- O10: "STEP N OF 5" labels dropped (flow has 7 phases) — now
  "CREATE YOUR ACCOUNT" / "YOUR LETTERS".
- O11: letter preview DOB/SSN render from the typed values
  (masked) first, falling back to the saved contact.
- O12: "Onboarding takes about four minutes, plus the time to
  read your reports."
- O13: a bad ?session= link sets "That session link didn't work,
  so we started a fresh one."; a good resume shows the storage
  state (see Homepage).
- O14: bureau dispute addresses stay as-is — no official-source
  verification could be recorded. Preview copy is qualified
  instead: "Bureau dispute address as published — confirm it on
  the bureau's website before mailing." No verification invented.
  (`lib/documents/bureau-addresses.ts` still shows
  `verificationDate: null` for all three bureaus.)

### Documents (D1–D9) — all done
- D1: zero-findings confirm stage renders an empty state ("The
  audit found nothing to dispute…") with "See my game plan" and
  "Back to start" links.
- D2: while LetterStream is NOT_CONFIGURED, the provider button
  is replaced with an explained unavailable state ("LetterStream
  isn't connected yet, so provider mailing is unavailable —
  nothing was sent and nothing was signed…"). The engine now
  guards BEFORE signing: `signAndSend` with mailVia "provider"
  and LetterStream unconfigured throws "LetterStream is not
  connected — nothing was signed and nothing was mailed." No
  signature is recorded on a refused provider attempt (test
  proves the document stays unsigned with no authorization row).
- D3: "We'll tell you the day it's delivered" → "Check your USPS
  tracking and record the delivery date here — the response clock
  runs from delivery" (page copy + `certifiedMailDeliveryWindow`
  label in `lib/documents/mailing.ts`).
- D4: §1692g copy fixed — "You have 30 days from the validation
  notice to dispute in writing — if you do, the collector must
  stop collecting until it verifies the debt. The date on the
  notice decides which form the letter takes."
- D5: mail-class choice at send time — certified (return receipt
  requested) vs first class, wired to the manual path; cost is
  shown once LetterStream is connected (the unavailable block
  says so plainly). First class: no tracking number (supplying
  one is an error — it would be invented evidence), package via
  "USPS First-Class Mail", receipt tracking null; certified:
  tracking still required (20–22 digits). Telnyx fax: an honest
  unavailable block ("Fax sending is not connected yet — no fax
  number or account is set up, so no fax was sent."). No send is
  faked. Types widened to carry this honestly:
  `MailingReceipt.trackingNumber: string | null`,
  `MailPackage.via` now the two-literal union.
- D6: "Download signed letter" hidden until signed; signed +
  archived → enabled button + 15-minute link text; signed + not
  archived → "This letter is signed but not archived — secure
  storage (S3) is not connected yet, so there is no download
  link. Print it from the letter above instead."; unsigned →
  "Sign the letter first…".
- D7: same-day line now "Mail the same day so the clocks start
  close together; each bureau's deadline still runs from its own
  receipt date."
- D8: real-data header only once a session with reports is
  loaded (`realReady`); otherwise a neutral "Upload your reports
  there first, then come back here."
- D9: "Run the audit" has an in-flight disabled state —
  "Running the audit…" (`runningAudit` guard + try/finally).

### Game plan (G1–G3) — all done
- G1: error state has a "Try again" button (re-runs the load)
  and a "Back to onboarding" link.
- G2: while reports are "still being read", the page polls
  `/api/onboarding/extraction` every 5s until ready/failed and
  reloads itself; a "Check again" button is also present.
- G3: "the tracking page" is now named and linked precisely —
  "the tracking log on your documents page" with a link to
  `/documents?session=<id>`.

## Files changed
- `lib/marketing/content.ts`, `lib/marketing/report-upload.tsx`
- `app/page.tsx`, `app/pricing/page.tsx`, `app/cancellation/page.tsx`,
  `app/terms/page.tsx`, `app/privacy/page.tsx`
- `app/onboarding/page.tsx`, `app/documents/page.tsx`,
  `app/game-plan/page.tsx`
- `lib/documents/mailing.ts`, `lib/documents/tracking.ts`,
  `lib/documents/engine.ts`, `lib/documents/types.ts`
- `app/api/documents/sign-send/route.ts` (accepts + validates
  `mailClass`, passes it through)
- `lib/staff/types.ts` — one-word compat fix only (see Residuals)
- Tests: `tests/page-audit-fix.test.ts` (new),
  `tests/marketing.test.ts`, `tests/session3.test.ts`,
  `tests/tier3.test.ts`

## Tests
- New: `tests/page-audit-fix.test.ts` — 30 tests (copy/source
  assertions for every page change above; unit tests for
  `isLetterStreamConfigured`, first-class vs certified
  `recordManualMailing`, manual first-class `signAndSend`
  end-to-end, `markDocumentSent` mail class).
- Updated: `tests/marketing.test.ts` — cancellation assertions
  rewritten to the 3-business-day/email copy + a new describe
  (no "Profile > Billing", email route, homepage counsel notice);
  `tests/session3.test.ts` test 27 — provider path now asserts
  the throw-before-signing (no signature, no authorization);
  `tests/tier3.test.ts` — delivery-window label assertion updated.
- Full suite at commit time: **1009/1009 tests pass** (48 files).
  Baseline at Fix A start was 872; the tree grew meanwhile via
  parallel builds (extraction fix, freeze rework, under-30-days
  removal, Fix B).
- `npx tsc --noEmit`: clean. `npm run build`: clean.
- Secret scan of the diff: clean — no credential values, no full
  SSN, no real names/addresses. ("Alex Morgan" appears only as
  the established synthetic FX-01 fixture identity in tests;
  env-var names appear with no values.)

## Skipped
None in scope. O14's bureau-address verification was not
"skipped" — it cannot be recorded without an official-source
check, so the copy was qualified instead (see Residuals).

## Residuals
1. `lib/integrations/status.ts:48` treats LetterStream as
   configured on `LETTERSTREAM_API_KEY` alone, while the adapter
   and engine require ID + KEY + URL. In the partial-credentials
   edge case the documents page could show the provider button
   and the attempt would then throw honestly before signing
   (nothing signed, nothing mailed). Pre-existing inconsistency;
   the engine guard is the authoritative check.
2. O14: bureau dispute addresses remain unverified
   (`verificationDate: null` for all three). Preview copy is
   qualified; no verification was invented. Recording a real
   verification needs an official-source check (outside this
   build).
3. The provider (LetterStream) path supports certified mail
   only; first class is manual-path only until LetterStream is
   connected.
4. `lib/staff/types.ts` received a one-word type change
   (`CaseView.mailings[].receipt.trackingNumber: string` →
   `string | null`) — a direct compat consequence of the
   D5 `MailingReceipt` widening, required to keep `tsc` green.
   Fix C owns staff pages; flagging here so it is not a surprise.
5. During this build the suite briefly showed a session6
   migration-count failure (11 vs 12) — caused by Fix B's
   migration 0012 (commit b74412b), whose own test update landed
   while this build ran. Not a Fix A issue; the suite is green
   at commit time.
6. The marketing "no checkout" test bans the word "checkout" in
   page source, so the privacy copy says "no payment is
   collected" rather than "no checkout". A future denial that
   names checkout would trip that test — reword or narrow the
   test if that copy is ever needed.
