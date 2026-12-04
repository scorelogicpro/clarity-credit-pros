# Furnisher dispute-address fix — Doc G gets a real address

## The gap

Doc G (direct furnisher dispute) passed a hardcoded placeholder —
"Address as designated by the furnisher for disputes" — as its
recipient address, so the consumer had to fill in the real address
by hand before mailing. The § 1022.43 check UI recorded a furnisher
name but no address, and extraction never captured a creditor
address from the report at all.

## The rule, verified against the Master Prompt

- Part III §8 (Regulation V, 12 CFR Part 1022): the § 1022.43
  direct-dispute applicability check runs before every furnisher
  letter, and the dispute must be sent to "the address the
  furnisher designates for disputes, or any business address if
  none is designated". The address is part of the applicability
  rule itself — a letter with no address cannot be sent.
- Part III §5 (per-account fields): "furnisher address if shown".
  Line 1467 repeats it as "furnisher address if available".
- Part III §9, Doc G: "Run the § 1022.43 applicability check
  first." The check is the gate; the address is what the letter
  is sent to.

## What was built (both halves)

### 1. Extraction — capture the address as printed, when shown

- `lib/audit/types.ts`: `AccountInput.furnisherAddress?: string` —
  the furnisher/creditor mailing address as printed on the report
  for this account, if shown. Optional; absent means the report
  shows none.
- `lib/audit/extract-model.ts`:
  - `validateAccount` accepts a string `furnisherAddress`, stores
    it trimmed; an empty/whitespace-only value stores nothing
    (absent means absent); a non-string rejects the account —
    all-or-nothing, like every other field.
  - Added to `FREE_TEXT_KEYS`, so a 9-digit run in it is rejected
    by the same full-SSN scan as any other free-text field.
  - The model prompt's account schema asks for it, and a new rule
    9 states it explicitly: captured only as printed on the report
    for that account — never guessed from the creditor name, never
    a bureau address, never invented.
- The address flows through automatically: `lib/audit/extraction.ts`
  carries the whole `AccountInput` into `run.accounts[].input`, so
  the confirmations route, the documents page, and the game plan
  all read it from the same stored extraction.

### 2. The check — one source of truth, extended

- `lib/documents/furnisher-check.ts` (client-safe, shared by the
  page preview and the server record — still the only rule):
  `FurnisherCheckAnswers` gains `furnisherAddress: string`, and
  `evaluateFurnisherCheck` now requires a non-empty address for
  applicability, with the reason "No dispute address is recorded
  for the furnisher — the letter cannot be addressed." The
  `sentToDesignatedAddress` question already asks whether the
  dispute goes to the designated address; the address field is the
  address it goes to.
- `lib/documents/types.ts` + `lib/documents/furnisher.ts`:
  `FurnisherCheck` carries the confirmed dispute address
  (recorded trimmed).

### 3. Threading — name pattern, address pattern

- `app/api/documents/confirmations/route.ts`: `cardsDetail` now
  carries `furnisherAddress` from the stored extraction, beside
  the existing `creditor` prefill — same lookup, same "prefill is
  a starting point, never a recorded fact" discipline.
- `app/documents/page.tsx`: a dispute-address field in the
  § 1022.43 section, prefilled from the report when present, with
  the hint that it is where the furnisher letter goes. The
  preview says plainly when the address is missing ("the letter
  cannot be addressed without it" — and, when the report shows
  none, where to find it: the statement or the furnisher's
  notice). `prepareLetters` sends a check only when the furnisher
  is named AND the address is present, exactly like the name rule.
- `app/api/documents/draft/route.ts`: strict validation — the
  dispute address must be a non-empty string, otherwise 400, never
  a silently dropped address. (Same 400 discipline as the name,
  the booleans, and the exception.)
- `lib/documents/drafting.ts`: Doc G passes the confirmed
  `check.furnisherAddress` to the letter header and as
  `recipientAddress`. A legacy check — applicable under the old
  rule but with no recorded address — is skipped with an honest
  reason instead of being addressed to a placeholder. The
  placeholder string now appears nowhere in `lib/` or `app/`
  (verified by grep; it survives only in tests asserting its
  absence from drafted letters).
- `lib/documents/tracking.ts` + `lib/documents/engine.ts`: when a
  Doc G is drafted, its confirmed address is carried onto the §12
  tracking row for that finding, so the log shows where the
  furnisher dispute went. Rows without a Doc G keep null.
- `lib/game-plan/plan.ts` + `app/game-plan/page.tsx`: a
  CRA+Collector / Furnisher item carries `furnisherAddress` from
  the run. The page shows the address from the report when present
  ("confirm it on the documents page") and says plainly when it is
  missing ("No address for the furnisher is shown on your report —
  enter the dispute address on the documents page, from your
  statement or the furnisher's notice, before the furnisher letter
  can be prepared"). The shared `strategyRecipientAndVehicle`
  helper is untouched — the vehicle was already correct.

## Verification

- **465/465 tests pass** (457 baseline + 8 new), `npx tsc
  --noEmit` clean, `npm run build` clean, secret scan of the diff
  clean (synthetic data only).
- New tests:
  - `tests/furnisher-check.test.ts` (+5): empty address → not
    applicable with the address reason, preview and record agree;
    whitespace-padded address recorded trimmed and applies;
    applicable check → Doc G with the real address as
    recipientAddress and in the body, placeholder absent from both;
    legacy applicable check with no address → no Doc G, honest
    skip reason; plan item carries the extracted address, null
    when the report shows none; route end-to-end — Doc G with the
    real address, tracking row carries it, three new malformed-
    address 400 cases (empty, non-string, missing); confirmations
    route prefills the address from the report, null when absent.
  - `tests/real-report-extraction.test.ts` (+3): address captured
    as printed; empty address stores nothing; non-string address
    fails validation all-or-nothing.
  - `tests/session3.test.ts`: the two existing
    `recordFurnisherCheck` calls updated with a synthetic address
    (the new required field) — behaviour unchanged.
- Existing behaviour for CRA-only findings is unchanged (FX-01
  produces no Doc G).

## Per-file changes

- New: `FURNISHER-ADDRESS-REPORT.md`
- Modified: `lib/audit/types.ts`, `lib/audit/extract-model.ts`,
  `lib/documents/furnisher-check.ts`, `lib/documents/types.ts`,
  `lib/documents/furnisher.ts`, `lib/documents/drafting.ts`,
  `lib/documents/tracking.ts`, `lib/documents/engine.ts`,
  `app/api/documents/draft/route.ts`,
  `app/api/documents/confirmations/route.ts`,
  `app/documents/page.tsx`, `lib/game-plan/plan.ts`,
  `app/game-plan/page.tsx`, `tests/furnisher-check.test.ts`,
  `tests/real-report-extraction.test.ts`, `tests/session3.test.ts`

## Residuals

1. **Reports rarely print a usable furnisher dispute address.**
   The extraction half only helps when the report actually shows
   one — in practice many reports print no creditor mailing
   address at all, and a collection account's report entry
   typically shows the collector's name with no address. The
   consumer-entered address is then the real source: the check UI
   asks for it from the statement or the furnisher's notice, and
   the page and game plan both say so plainly. Nothing is ever
   guessed or defaulted to fill the gap.
2. The address is a single free-text string, as printed — no
   structured street/city/state/ZIP split, and no validation that
   it "looks like" an address beyond non-empty. A mistyped address
   is the consumer's confirmed input, same as the furnisher name.
3. Check answers still live only in page state and are sent at
   draft time (same ephemeral pattern as the collector notice
   dates); the recorded check lives on the drafted Doc G.
   Re-preparing letters means answering the check again.
4. Doc H still renders "Address shown on the validation notice"
   as its recipient address — a different letter, out of scope
   here; its address comes from the validation notice the consumer
   holds, not from the report.
