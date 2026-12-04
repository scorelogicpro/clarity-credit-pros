# Furnisher-half fix — § 1022.43 check UI (Doc G)

## The rule and its provenance

Master Prompt Part III §9 (dispute strategy & recipient routing):

| Finding | Primary recipient | Vehicle |
|---|---|---|
| Furnisher-originated error with documentary proof | CRA dispute first or concurrently; furnisher direct dispute where § 1022.43 applies | § 1681i + § 1022.43 |
| Collection account, outside the window | CRA dispute + furnisher dispute; a request for documentation is voluntary and is labeled as such | § 1681i / § 1022.43 |

Part III §8 / `regv-1022-43` (verified row, Regulation V, 12 CFR § 1022.43): "Direct disputes — check applicability before every furnisher letter, including the credit-repair-organization exception."

The check applies only when all six hold: covered subject; sent to the furnisher's designated dispute address (or any business address where none is designated); identifies the account; identifies the specific information disputed; states the basis; includes supporting documentation — and no § 1022.43 exception applies. The six exceptions: identifying information, inquiries, public-record-derived information, fraud alerts, information from another furnisher, credit-repair-organization-prepared dispute.

## The gap (before this build)

The collector fix (9ac1b36) closed the collector half: collection accounts route CRA+Collector and Doc H works via the consumer-debt gate. The furnisher half was still unreachable: `draftDocuments` built a Doc G only for findings whose recipient was exactly `"Furnisher"`, and no finding ever carries that recipient today — CRA+Collector findings went into the Doc D bureau letter only. The documents page never passed `furnisherChecks` at all.

## What was built

**1. The check, in one place (`lib/documents/furnisher-check.ts`, new, client-safe).**
`evaluateFurnisherCheck(answers)` + `FURNISHER_CHECK_EXCEPTIONS` + `FurnisherCheckAnswers`. No Node imports, so the documents page computes the same live "applies / does not apply" preview the server computes. `lib/documents/furnisher.ts::recordFurnisherCheck` now calls this same function and only stamps the record — the preview and the recorded check can never disagree. Its input type and behaviour are unchanged (session3 test 8 still passes unmodified).

**2. Drafting (`lib/documents/drafting.ts`) — the one-line core fix.**
The furnisher list is now `recipient === "Furnisher" || recipient === "CRA+Collector"`. A CRA+Collector finding gets BOTH letters: the bureau half stays in the Doc D CRA letter, and the furnisher half gets a Doc G. The Doc G loop is unchanged: without a recorded applicable check it skips with an honest reason ("No § 1022.43 applicability check is recorded" / "The recorded § 1022.43 check does not apply: …"). No letter is ever produced without a recorded applicable check. Non-furnisher findings are untouched.

**3. Draft route (`app/api/documents/draft/route.ts`) — raw answers recorded server-side.**
Accepts `furnisherCheckAnswers?: Array<{findingId, furnisherName, six booleans, exceptionApplies}>` alongside the existing `furnisherChecks` array. Each answer is validated strictly and a bad one is a 400, never a silently dropped check: finding must be in this run; furnisher name non-empty; six answers booleans; exception null or one of the six recognised exceptions. Valid answers are recorded with `recordFurnisherCheck` and merged into the checks map; answers override a supplied recorded check for the same finding (the consumer's latest word wins).

**4. Documents page (`app/documents/page.tsx`) — the check UI.**
At the review stage, next to the collector-notice section, a "Direct furnisher disputes — § 1022.43 check" section appears for every disputable card with recipient CRA+Collector or Furnisher. Per item: furnisher-name field (prefilled from the creditor that reported the account — for a collection account, the collector — the consumer confirms or corrects it), the six questions in plain words as checkboxes, an exception dropdown (including "This dispute was prepared by a credit repair organization"), and a live result line from the shared evaluator: "Direct dispute applies — a furnisher letter (Document G) will be prepared…" or "Does not apply: <reasons>". Answers are only sent when the furnisher is named — an unnamed check is never recorded, so no Doc G can be produced from it. A named check that does not apply is still sent: the server records it as not applicable and the draft result carries the reason in `skipped`.

**5. Confirmations route (`app/api/documents/confirmations/route.ts`) — cards carry what the UI needs.**
`cardsDetail` now includes `defect` and `creditor` (from the run's accounts / forensic records by `accountPermanentId`, else null). This also fixes a latent crash the collector section introduced: the page already read `c.defect` for collector-notice labels, but `cardsDetail` never sent it, so rendering that section with a confirmed Collector card would throw on `undefined.length`.

**6. Game plan (`app/game-plan/page.tsx`) — the furnisher half is no longer silent, and no longer misdirected.**
The CRA+Collector note previously told the consumer to record a validation-notice date — but no Doc H is ever produced for a CRA+Collector finding, so that date did nothing. It now directs the consumer to the § 1022.43 check on the documents page and says plainly that without it only the bureau dispute goes out. A new note covers future Furnisher-recipient items. The vehicle itself was already correct via the shared `strategyRecipientAndVehicle` helper (deliverable F and the game plan use the same strings — verified by test); no helper change was needed.

## Verification

- **457/457 tests pass** (443 baseline + 14 new in `tests/furnisher-check.test.ts`), `npx tsc --noEmit` clean, `npm run build` clean.
- New tests cover: evaluation parity between preview and recorded check (each single "no", the credit-repair-organization exception, an unrecognised exception); CRA+Collector + applicable check → Doc G (verified authorities `fcra-1681s-2b`, `fcra-1681s-2a`, `regv-1022-43`, all `mayCite`) alongside Doc D, quality gate passed; no check → no Doc G with the honest skip reason; non-applicable check → no Doc G with the exception named; Furnisher-recipient finding, both ways; FX-01 unchanged (no Doc G); game-plan vehicle matches deliverable F; real draft route end to end (applicable answers → Doc G with the furnisher named in the body; exception → no Doc G with the reason in `skipped`; no answers → no Doc G; five malformed-answer cases → 400; answers override a stale recorded check).
- Secret scan of the diff: clean. Synthetic fixtures only (Jordan Lee / Jordan Collections LLC / 123 Main St / Springfield IL 62701).

## Per-file changes

- `lib/documents/furnisher-check.ts` (new) — client-safe § 1022.43 evaluation, exceptions, answers type.
- `lib/documents/furnisher.ts` — `recordFurnisherCheck` delegates to the shared evaluator; types re-exported.
- `lib/documents/drafting.ts` — furnisher list includes CRA+Collector.
- `app/api/documents/draft/route.ts` — `furnisherCheckAnswers` validated and recorded server-side.
- `app/api/documents/confirmations/route.ts` — `cardsDetail` adds `defect` + `creditor`.
- `app/documents/page.tsx` — § 1022.43 check UI with live preview; answers sent at draft time.
- `app/game-plan/page.tsx` — CRA+Collector note now points at the check; Furnisher note added.
- `tests/furnisher-check.test.ts` (new) — 14 tests.
- `FURNISHER-CHECK-REPORT.md` (this file).

## Residuals

1. **The furnisher's designated dispute address is still a placeholder line.** Doc G's recipient address renders as "Address as designated by the furnisher for disputes" (`lib/documents/drafting.ts`), and the check's `sentToDesignatedAddress` answer is the consumer's confirmation that they will send it there. The letter does not carry a real address: the report, statement, or validation notice is the source (§11.1: "Furnishers and collectors: the dispute address shown on the report, statement, or…"), and no address is extracted from any of those sources today. Until an address source exists (extraction of the dispute address from the report/statement, or a consumer-entered address field on the check UI), the consumer must fill in the address from their own documents before mailing. This is honest in the current letter — it does not print a wrong address — but it is the one remaining manual step for a Doc G letter.
2. **Forensic `disputeStrategy` display string** still reads as generic § 1681i text for collection accounts (display only, not routing) — carried over from the collector fix's residuals; unchanged by this build.
3. **No Collector routing from the § 1692g window at classification time** — by design (collector fix residual); the notice date is consumer knowledge, handled at drafting.
4. The § 1022.43 check answers live only in the documents page's state and are sent at draft time (same ephemeral pattern as the collector validation-notice dates). They are not persisted as a standalone record; the recorded `FurnisherCheck` lives on the drafted Doc G (`furnisherCheckId`) and in the draft call. If a consumer re-prepares letters, they answer the check again.
