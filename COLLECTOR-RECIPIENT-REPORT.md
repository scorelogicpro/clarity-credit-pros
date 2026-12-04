# Collector-Recipient Fix — Report

**Date:** 2026-11-19 · **Scope:** audit classification (§9 recipient routing), §7 confirmation (consumer-debt gate), deliverable F, Doc H drafting path, game plan · **Tests:** 443/443 pass (427 baseline + 16 new), `tsc --noEmit` clean, `npm run build` clean · **Local build only — not pushed, not deployed.**

## The gap

`lib/audit/classification.ts::recipientFor` returned `"CRA"` for every lead — it never looked at the account. So no finding ever carried recipient `"Collector"` or `"CRA+Collector"`, deliverable F's collector vehicle was never reached, and the Doc H collector letter (which already existed in `lib/documents/drafting.ts`) was unreachable from real findings. The game plan told the consumer "the dispute goes to the bureau first; the collector's role needs confirmation" for every collection account.

## The rule implemented (and where each part comes from)

### 1. The collector signal — already in the codebase, now shared

`lib/audit/checks.ts` exports `isCollectionAccountStatus(status)`: the account's **reported status contains "collection"** (case-insensitive). This is the exact signal the §6.2 checks (`checks.ts` — missing-DOFD, scheduled-payment, kind, dispute-notation leads) and the executive-summary count (`engine.ts:132`) already used. The four inline uses in `checks.ts` and the count in `engine.ts` now call the helper — behavior-identical, one spelling of the signal.

**Never inferred from:** creditor name, ownership, portfolioType, or accountType. Those are free text with no enumerated values, and no existing code treats any of them as a collection marker. A test proves it: an account named "Jordan Collections LLC" with ownership/portfolioType/accountType all "collection" but status "Current" routes to the CRA alone, while a real collection account in the same run routes to "CRA+Collector".

### 2. §9 primary-recipient routing — `lib/audit/classification.ts`

`classifyLeads` takes an optional third parameter, the run's extracted accounts; `engine.ts` passes them. The lookup is keyed by `ExtractedAccount.permanentId`, which is the same id scheme §6 leads carry (`accountPermanentId`) and §6.8 comparison tables carry (first bureau's account id — `comparison.ts:133`), so account lookup works for §6.8 leads too. Callers that classify without accounts (existing tests) keep working and fall back to "CRA" — the recipient is never guessed from a lead alone. A test pins that fallback.

`recipientFor(section, tag, fieldName, account, isObsolete)`, most specific first, from Master Prompt Part III §9:

| Case | Recipient | §9 row |
|---|---|---|
| §6.1 personal identifiers, §6.5 inquiries, §6.6 public records | `"CRA"` | identifiers / inquiries → CRA |
| Obsolete by the report's own dates (past § 1681c period) | `"CRA"` | "Obsolete item" — only the bureau deletes under § 1681c; the collector has no reporting-period duty |
| Collection account, collector-conduct-specific lead (`fieldName === "dispute_notation"`) | `"Collector"` | the collector failing to communicate that a disputed debt is disputed — § 1692e(8). This is the only §6 lead about the collector's own conduct rather than the tradeline data |
| Collection account, any other finding | `"CRA+Collector"` | "Collection account, outside the window" — CRA dispute + furnisher dispute; the bureau keeps its § 1681i duty on the same item |
| Everything else | `"CRA"` | — |

Deliberately **not** routed to `"Collector"` at classification time: the §9 "within 30 days of validation notice" row. The notice date is consumer knowledge, not report data, so the window is decided at drafting (Doc H's existing date gate), not here. No finding is ever routed to the collector alone on tradeline data alone.

### 3. Authorities — no change to `mapAuthorities` needed

`lib/audit/legal.ts::mapAuthorities` already had the branches: `"Collector"` → `fdcpa-1692g`, `fdcpa-1692e` (plus `fcra-1681s-2a` for a `dispute_notation` finding); `"CRA+Collector"` → `fcra-1681e-b`, `fcra-1681i`, `fcra-1681s-2a`, `fcra-1681s-2b`, `regv-1022-43` (plus `fcra-1681c` for a DOFD / §6.3 finding). Routing findings through the existing branches is what now produces FDCPA citations on collector findings — all rows verified (`mayCite` asserted in tests). No new citation was invented.

### 4. Consumer-debt gate — `lib/documents/confirmation.ts`

The audit data does **not** carry the consumer/commercial distinction: `accountType` and `portfolioType` are free text with no enumerated values, and `lib/audit/ingestion.ts` validates neither. So the gate is a §7-style consumer confirmation, as the task specified:

- `questionFor` has a new **first** branch: for a finding with recipient `"Collector"`, the card asks **"Is this a consumer debt being collected by a debt collector?"** (`disputesIf: "yes"`, evidence prompt: the validation notice, or records showing a personal debt being collected by a third-party collector). First because the field-pattern branches would otherwise ask the wrong question (the old default for a dispute-notation finding was "Is this account yours?").
- A Collector card is **never pre-marked ready**, even though the defect is on the face of the report. The finding stays face-of-report confirmed; only the collector **letter** is gated. The card's `faceOfReport` is set false for this reason: `answerCard` drops every answer except "not_sure" on a face-of-report card, so a true value would leave the card "ready" and make the gate a no-op. The reasoning is documented in a comment at the site.
- `cardIsDisputable` needed no change: a "yes" answer makes the card disputable; "no" / "not_sure" / unanswered holds it out of every document.
- A `"CRA+Collector"` card is **not** gated — a face-of-report tradeline finding on a collection account stays ready on the record (tested).

### 5. Validation-notice date — documents page → draft route

The Doc H letter already accepted `collectorValidationNoticeDates` at the draft route and already applied the §1692g window; the documents page never passed it. Now:

- `app/api/documents/confirmations/route.ts`: `cardsDetail` carries `findingId` and `recipient` (looked up from the run's findings) so the page can identify collector cards.
- `app/documents/page.tsx`: at the review stage, every confirmed (`answer === "yes"`) collector card gets a date input — "Validation notice date" — with plain words explaining the 30-day window and that blank means no notice was received (the letter then takes the outside-window form). `prepareLetters` passes the non-empty dates as `collectorValidationNoticeDates` in both the real-path and demo-path bodies.
- `app/api/documents/draft/route.ts`: notice dates are now validated — strict `YYYY-MM-DD` and a real calendar date (round-trip check rejects `2026-02-30`, which `Date` would silently roll over). A malformed date is a **400**, never a letter with a broken window: previously an invalid date would have produced an "outside window" letter reading "NaN days ago" (`collectorWindow` does not validate its input). Tested with `2026-13-40`, `2026-02-30`, `11/01/2026`, and `""`.

### 6. Deliverable F — `lib/audit/deliverables.ts`

The strategy-row recipient/vehicle mapping is extracted into an exported helper, `strategyRecipientAndVehicle(recipient, bureau)`, used by deliverable F and by the game plan so the two can never drift:

- `"CRA"` → `{bureau} (CRA)` / "§ 1681i reinvestigation dispute"
- `"Furnisher"` → "Furnisher (direct dispute, § 1022.43 check required first)" / "§ 1022.43 direct dispute" (one-line correction made during the extraction: the old string said "§ 1681i reinvestigation dispute" for a furnisher letter; Doc G is the § 1022.43 direct dispute. No finding carries recipient `"Furnisher"` today, so this string is currently unreachable — the change is unobservable in any live output.)
- `"Collector"` → "Collector (§ 1692g validation)" / "§ 1692g written dispute and validation request"
- `"CRA+Collector"` → `{bureau} (CRA) + collector as furnisher (§ 1022.43 check required first)` / "§ 1681i reinvestigation dispute; furnisher direct dispute where § 1022.43 applies" (previously "{bureau} (CRA) + furnisher" with the plain § 1681i vehicle — the collector was not named)

### 7. Game plan — `lib/game-plan/plan.ts` + `app/game-plan/page.tsx`

- `isCollectionAccount` now uses the shared status signal (it previously checked ownership/portfolioType/accountType for "collection" — a different, broader heuristic; the status signal is the codebase's established one).
- `PlanItem` gains `recipient`, `recipientDisplay`, and `vehicle` (from `strategyRecipientAndVehicle` via the finding). The header comment's "known gap" is replaced with the new rule.
- The page shows "Send to: {recipientDisplay} · {vehicle}" on every item, and the collector note is now recipient-specific instead of the old "the collector's role needs confirmation":
  - `"Collector"` → the dispute goes to the collector — § 1692g validation request; confirm the consumer-debt question and record the notice date on the documents page.
  - `"CRA+Collector"` → bureau first, furnisher dispute to the collector alongside; a validation notice within 30 days (date recorded on the documents page) makes the collector letter the § 1692g validation request.
  - `"CRA"` (obsolete collection item) → the bureau deletes it under § 1681c; no collector letter is needed.

## What changed per file

| File | Change |
|---|---|
| `lib/audit/checks.ts` | New exported `isCollectionAccountStatus(status)`; 4 inline `status.includes("collection")` sites use it |
| `lib/audit/engine.ts` | Collection count uses the helper; `classifyLeads(leads, comparison, accounts)` |
| `lib/audit/classification.ts` | `recipientFor` rewritten per §9 (account + obsolete aware); `classifyLead` looks up the lead's account; `classifyLeads` takes optional `accounts` |
| `lib/audit/deliverables.ts` | New exported `strategyRecipientAndVehicle`; strategy rows use it; CRA+Collector display/vehicle names the collector; Furnisher vehicle corrected to § 1022.43 |
| `lib/documents/confirmation.ts` | Collector branch in `questionFor`; Collector cards never pre-marked ready (with the `answerCard` reasoning in comments) |
| `app/api/documents/confirmations/route.ts` | `cardsDetail` adds `findingId` + `recipient` |
| `app/documents/page.tsx` | `Card` gains `findingId`/`recipient`; review stage captures validation-notice dates per confirmed collector card; `prepareLetters` passes them |
| `app/api/documents/draft/route.ts` | Notice-date format validation → 400 on malformed dates |
| `lib/game-plan/plan.ts` | Status-signal `isCollectionAccount`; `PlanItem` gains `recipient`/`recipientDisplay`/`vehicle`; header gap comment replaced |
| `app/game-plan/page.tsx` | "Send to" line + recipient-specific collector copy |
| `tests/collector-recipient.test.ts` | **New, 15 tests** (see below) |
| `tests/audit-checks-gaps.test.ts` | +1 test: dispute-notation lead classified with its account → Collector + FDCPA; without accounts → CRA fallback |
| `tests/game-plan.test.ts` | Obsolete-collection test updated: recipient `"CRA"`, no FDCPA authorities (its premise — recipient unknowable — is gone) |
| `tests/session3.test.ts` | FX-11 test updated: the gate is now exercised — no Doc H before the "yes" answer, Doc H after it (timely + late), none on "no" |

## Tests

**443/443 pass** (baseline 427 + 16 new), `npx tsc --noEmit` clean, `npm run build` clean. New file `tests/collector-recipient.test.ts` (15 tests):

- Classification (7): missing-DOFD on a collection account → `CRA+Collector` with furnisher authorities, no FDCPA; dispute-notation → `Collector` with `fdcpa-1692e`/`fdcpa-1692g`/`fcra-1681s-2a`, all `mayCite`; FX-01 unchanged (4 findings, all `CRA`); signal discipline (name/ownership/portfolioType/accountType are not markers); §6.8 balance finding on a collection account → `CRA+Collector`, still an investigative lead; §6.5 inquiry stays `CRA` in a run with a collection account; no-accounts fallback → `CRA`.
- Deliverable F (1): `Collector` row → § 1692g vehicle; `CRA+Collector` row → bureau + collector-as-furnisher display and vehicle.
- Consumer-debt gate (3): Collector card asks the consumer-debt question, never ready; "yes" → disputable, "no" → held; `CRA+Collector` card stays ready on the record.
- Game plan (1): plan items carry `recipient`/`recipientDisplay`/`vehicle` for both collector recipients.
- End to end through the real draft route (3): timely notice date → Doc H validation request, quality gate passed, body contains "cease collection until you mail verification" and the reported value; notice older than 30 days → outside-window form with "reported as disputed"; malformed dates (`2026-13-40`, `2026-02-30`, `11/01/2026`, `""`) → 400.

All verification used synthetic fixtures only (Jordan Lee / Jordan Collections LLC / Springfield IL 62701). No real consumer data, no live session data, no real API call.

## Residual decisions / open items

1. **Doc G for the furnisher half of a `CRA+Collector` finding.** A `CRA+Collector` finding goes into the bureau letter (the § 1681i half) but its furnisher half has no letter vehicle yet: Doc G fires only for findings with recipient `"Furnisher"` **and** a recorded § 1022.43 applicability check, and the documents page never passes `furnisherChecks` — the same pattern Doc H had before this fix. The strategy row and game plan name the furnisher half; producing the Doc G letter for it needs the § 1022.43 check UI on the documents page (existing open item, not part of this fix). No finding carries recipient `"Furnisher"` today — there is no furnisher routing in classification.
2. **No `Collector` recipient arises from the §1692g window at classification time** (by design — the notice date is consumer knowledge). If a future requirement wants a timely-notice finding routed to `"Collector"` even when the defect is tradeline data, that is a product decision, not a code gap: it would need the notice date captured before classification, which the current flow does not have.
3. **Forensic `disputeStrategy` string** (`lib/audit/forensic.ts`) still reads as generic § 1681i bureau text for every account with findings, including collection accounts. It is a display string on the forensic record, not a routing decision; updating it per-recipient was left out of scope.
4. **Doc I (identity-theft block)** is likewise still unreachable from the documents page (no identity-theft UI passed to the draft route) — pre-existing, unrelated to this fix.
