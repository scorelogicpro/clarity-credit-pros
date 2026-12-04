# Detailed infographics — build report

**Date:** 2026-11-19 ~22:05 CST · **Repo:** `~/workspace/muse-ai-credit-enforcement-os/`
**Gap:** `lib/marketing/infographics.tsx` was 112 lines with 4 small pieces
(BureauStrip, ProcessGraphic, TrialTimeline, HeroStats); the live homepage
rendered almost no SVG. The owner asked for detailed Fortune 500-quality
graphics and infographics on the marketing page and in the app, on-brand.

## What was built (all pure SVG/CSS — no images, no new dependencies)

### New graphics — `lib/marketing/infographics.tsx`

1. **CostOfCreditChart** — a two-panel SVG bar chart (monthly payment /
   total interest), bars to scale within each pair, good rate in chrome,
   weak rate in pink. Takes a `LoanComparison` prop computed by
   `compareLoanCosts` — the chart never does loan math and never
   duplicates it. The homepage passes the default example via
   `defaultCostComparison()` (taken from `LOAN_PRESETS.auto`, never
   restated); the game-plan page passes its live calculator comparison,
   so the chart recomputes from whatever the consumer enters. Carries
   the `ILLUSTRATION_LABEL` ("Illustration only — not a quote, not a
   promise…") and a full-text `aria-label` with the same figures.
2. **DisputeProcessTimeline** — a vertical 7-step timeline rendering
   `PROCESS_STEPS` from `lib/game-plan/education.ts` verbatim: same
   titles, same plain-words bodies, same verified citations
   (15 U.S.C. § 1681i, § 1681i(a)(7), § 1681s-2(b)) as chips.
3. **BureauComparison** — three cards (Experian / Equifax / TransUnion),
   each listing the sections the audit reads from that bureau's report,
   plus a band stating the §6.8 rule: the same checks run on all three,
   then the same field is compared across bureaus — a mismatch is an
   investigative lead, never a confirmed violation on its own.
4. **ForensicBreakdown** — eight tiles, §6.1–§6.8 in plain words, plus a
   Metro 2® note (each account is mapped to the Metro 2 format
   furnishers report in). Footer: every finding is a lead until the
   audit classifies it.

### Upgrades to the existing four (figures unchanged)

- **BureauStrip** — shield-check icon per card + a footer line ("One
  audit runs the same checks on all three — then compares them field
  by field (§6.8)").
- **ProcessGraphic** — a small SVG icon per step (upload / review /
  send); the three steps and their copy are unchanged.
- **TrialTimeline** — a progress rail (Today → Day 1–3 → Day 3) above
  the three cards; figures ($0, free trial, $49/mo) unchanged.
- **HeroStats** — shield-check icon per stat; values unchanged (3
  bureaus, 12 violation types, $0 to start).

## Where each graphic lives

| Graphic | Homepage `/` | `/how-it-works` | `/game-plan` |
|---|---|---|---|
| CostOfCreditChart | Cost Calculator section, after the plan calculator ("What a higher rate costs on a loan") | — | "What your credit costs you", after the result cards, live inputs |
| DisputeProcessTimeline | How It Works section ("The dispute process itself, step by step") | After the 5-step list, same heading | — (the 7 steps already appear as education text) |
| BureauComparison | New "One audit, three reports" section after The Problem | — | — |
| ForensicBreakdown | New "What the audit checks" section after Violation Library | — | — |

## Every figure used, and where it was verified from

| Figure | Source in repo |
|---|---|
| $20,000 / 60 months, 7% ≈ $396.02/mo, 18% ≈ $507.87/mo, $6,711 more interest, $111.85/mo more | `lib/game-plan/cost-of-credit.ts` `compareLoanCosts` on `LOAN_PRESETS.auto`; the repo's own tests assert the exact cents. Chart renders whatever `compareLoanCosts` returns — nothing hardcoded. |
| $3,761 total interest at 7%; $10,472 at 18% | Same computation (monthly × months − principal). |
| 3 bureaus: Experian, Equifax, TransUnion | Every report flow; `BUREAUS` in the same file. |
| 12 violation types reviewed | `lib/marketing/content.ts` `VIOLATION_TYPES` has 12 entries (verified by counting titles 01–12). |
| 3-day free trial, $49/mo, no setup fee, $0 to start | The current deal (trial + $49/mo, no $99 setup). |
| 7 dispute-process steps + citations (§ 1681i, § 1681i(a)(7), § 1681s-2(b)) | `lib/game-plan/education.ts` `PROCESS_STEPS`, rendered verbatim. |
| Report sections per bureau: identity & addresses, employment history, accounts & balances, inquiries, public records | `lib/audit/extract-model.ts` `ReportContent` shape (personalInfo, addresses, employers, accounts, publicRecords, inquiries). |
| §6.8 mismatch = investigative lead only | `lib/audit/comparison.ts` ("cross-bureau mismatch is an investigative lead"). |
| §6.1–§6.7 areas | `lib/audit/checks.ts` section headers + `lib/audit/types.ts` §6.7 tag vocabulary (missing / format / logic / dependency / hierarchy / cross-bureau / temporal). |
| Metro 2 mapping per account | `lib/audit/metro2.ts` `mapAccountToMetro2`. |

## Left out (no verified figure available)

- **No success rate, deletion rate, score-change figure, or outcome
  statistic** appears in any graphic — none is verified in the repo,
  and the task forbids inventing one. The chart and timelines carry
  no outcome promise of any kind.
- **No per-bureau differences** in the BureauComparison cards (e.g.
  bureau-specific report contents or processing times) — the repo
  verifies only that the same sections are read from each report, so
  all three cards list the same sections. A bureau that published a
  different section set would need official-source verification first.
- **No timeline durations in the process timeline** beyond the periods
  the education steps themselves state (30 days, 45 days in the two
  named cases, 5 business days) — no invented step durations.
- The homepage's cost chart sits in the Cost Calculator section next
  to the plan calculator, per the brief — it is a loan-cost
  illustration, visually separated with its own heading and the
  illustration label, not plan pricing.

## Verification

- **New tests:** `tests/infographics.test.ts` — 15 tests, all passing.
  Render tests via `renderToStaticMarkup` (the repo's vitest include
  is `*.test.ts` only, so the tests use `createElement`, no JSX).
  Asserted: exact default figures ($396.02 / $507.87 / $6,711 /
  $111.85 / $3,761 / $10,472), exact bar widths pinning the scale
  math (monthly 148 vs 190px; interest 68 vs 190px), recomputation
  from home-preset inputs (default figures absent), all 7 process
  steps + citations, all 3 bureaus + 5 report sections + §6.8 rule,
  §6.1–§6.8 + Metro 2, the four upgraded pieces keeping their
  figures, no "guarantee" in any new graphic, and page placement
  (homepage renders all four; /how-it-works renders the timeline;
  /game-plan renders the live chart with `comparison={comparison}`).
- **Full suite: 1027/1027 passing** (1009 baseline + 15 new + 3 from
  parallel uncommitted work in the tree — see note below).
- **`npx tsc --noEmit`: clean. `npm run build`: clean** (compiled
  successfully, 93/93 static pages).
- **Secret scan of this diff: clean** (synthetic data only).
- One implementation note: `lib/marketing/infographics.tsx` now has
  an explicit `import React from "react"` with a comment — vitest's
  esbuild transforms the file's JSX with the classic runtime
  (`React.createElement`), so the binding must exist for the render
  tests. Harmless under Next.js (no `noUnusedLocals` in tsconfig).

## Parallel-work note

While this build ran, another change landed uncommitted in the same
tree (`lib/marketing/components.tsx`, `tests/marketing.test.ts`,
`public/brand-logo-header.webp` — a logo fix, not this build's). This
commit stages ONLY this build's files (verified staged diff); the
other work remains uncommitted for its owner. The 1027-test total
above includes that work's 3 tests.

## Residuals

- The chart's two panels scale independently (monthly bars scale to
  the larger monthly payment; interest bars to the larger interest
  total) — stated on the chart only implicitly by the values shown.
  A single shared scale would make the monthly bars unreadably small
  next to the interest totals, so per-pair scaling is the honest
  choice; the exact values are printed on every bar.
- SVG text is sized for the 640-wide viewBox and scales down on
  phones via `width: 100%`; on very narrow screens the smallest
  labels are small but remain legible at the rendered size — no
  fixed pixel widths that overflow.
