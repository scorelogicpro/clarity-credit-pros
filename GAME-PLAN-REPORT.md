# Game Plan + Education — Pass 2 Report

**Date:** 2026-11-19 ~18:50 CST
**Scope:** the consumer's sequenced dispute strategy, process education, and cost-of-credit education, all built from their REAL audit run. Local build only — not pushed, not deployed.
**Verification:** 427/427 tests pass (412 baseline + 15 new), `npx tsc --noEmit` clean, `npm run build` clean (64/64 pages, `/game-plan` compiles). Secret scan clean; synthetic fixtures only.

## What was built

### 1. Game plan page — `/game-plan?session=<id>` (`app/game-plan/page.tsx`)
- Loads the session, then its stored audit run (`GET /api/audit/[id]`). If no run exists but the reports are read, one button runs the audit and builds the plan (`POST /api/audit/run { sessionId }`). If the stored run is gone (the audit store is in-memory), the same button rebuilds it from the session's stored report documents.
- No session → plain "open from your onboarding session" state. No reports read → plain "upload your reports first" state (extraction `reading`/`failed` shown with the failure reason). **Never synthetic data, never a demo plan.**
- **Round 1:** identity errors first (name variations, wrong addresses — a wrong identity section can mean a mixed file), then the strongest findings, grouped by bureau (one letter per bureau per round, matching the drafting flow). Each item names the creditor, account last-4, bureau, the violation in plain words, the remedy (Delete/Correct/Block/Mark disputed), class/severity/confidence, its deadline basis, and its live tracking status (from `GET /api/documents/tracking`) — or "Not started".
- **Round 2 and beyond:** per-outcome playbook — verified (ask for the method of verification § 1681i(a)(7), re-dispute with new evidence, direct furnisher dispute with the § 1022.43 check noted), deleted-or-corrected (confirm on the next report; other bureaus need their own dispute), no response past deadline (follow up in writing with the certified-mail receipt).
- **Inquiries:** only unauthorized/unrecognized hard inquiries are disputable, and only after the consumer confirms them (they stay "needs your answer" until then). Legitimate hard inquiries are explained as not removable, with the 2-year window. Soft/promotional/account-review inquiries are not disputes at all.
- **Public records:** obsolete items (bankruptcy past 10 years, judgment/lien past 7 years by the report's own dates) are disputed for deletion; a current, accurate record is explicitly not disputed — "accurate items are never disputed as if inaccurate."
- Links out: "Review and sign letters" → `/documents?session=…`, "Track responses" → `/command-center`.

### 2. Plan builder — `lib/game-plan/plan.ts` (read-only over the AuditRun)
- `buildGamePlan(run)` derives everything from the run: findings (class/severity/remedy), §6.8 comparison via the existing deliverables, `deliverables.disputeStrategy` (F) for deadline bases, `executiveSummary` (A) for counts. **No finding is re-derived.** Cross-bureau mismatches stay investigative leads (the classifier already enforces this); knowledge-dependent leads stay "needs your answer."
- Inquiries and public records are grouped from the extracted items using the order extraction.ts guarantees (company/date/type; kind/status/filed/discharged), with a documented fallback for a §6.6 finding whose item id does not match (a record with no filed date is keyed by index in extraction but by "unknown" in the check). Anything unreadable is reported in `plan.warnings`, never silently assigned.
- **Collector honesty:** `isCollectionAccount` flags collection accounts (ownership/portfolioType/accountType). The plan says the dispute goes to the bureau first and the collector's role needs confirmation — it never presents a direct collector letter as the move.

### 3. Process education — `lib/game-plan/education.ts` (on the game-plan page)
- 7 plain-language steps: dispute with the bureau → 30-day reinvestigation from receipt (45 days if extra info is supplied during the 30 days, or after a free annual report) → bureau notifies the furnisher within 5 business days → furnisher investigates → written results within 5 business days of completion → "verified does not mean true" → what a dispute cannot do.
- Every statutory statement cites a **verified** row only (`fcra-1681i`, `fcra-1681s-2b`); test asserts every `citationId` passes `mayCite`. No legal advice, no guarantee of deletion/score change/outcome, no invented timelines. Test asserts no outcome is promised anywhere in the copy.
- **Decision:** education lives on the game-plan page only. `/how-it-works` stays the public overview; the game plan is the one home for personalized education tied to the consumer's real audit.

### 4. Cost-of-credit education — `lib/game-plan/cost-of-credit.ts` + calculator on the page
- Deterministic amortization math, computed in code from consumer-entered inputs (loan type auto/home/personal, amount, term, both APRs editable). Never a stored score, never a predicted rate.
- **Default example matches the spokesperson scripts exactly:** $20,000 / 60 months at 7% ≈ $396/mo vs 18% ≈ $508/mo, $6,711 more interest (scripts say "≈ $6,700"). Exact values asserted in tests (39602 / 50787 / 671100 cents).
- Every display carries: "Illustration only — not a quote, not a promise. Your actual rate depends on the lender, the loan, and the market."
- Goal tie-in: the wizard's recorded `goal_category` picks the preset (home → home loan, auto → car loan, anything else → the default car example); the recorded `goal_summary` is shown as "Your goal: …".
- Plain-words consequences (deposits, denials, lost housing opportunities) with **no invented statistics**.

### 5. Wiring
- `app/api/onboarding/session/route.ts`: `sessionSummary` now returns `auditRunId`. **This also fixes a Pass 1 bug:** the documents page already read `session.auditRunId` to decide "your reports already have an audit", but the API never returned it, so that check could never fire. A stored run is now loaded instead of re-run — a re-run would mint a new run id and orphan the tracking log keyed to the old one.
- `app/documents/page.tsx`: "See my game plan" link in the "Your reports are ready" box and in the letters stage.
- `app/command-center/page.tsx`: "Your game plan" section before Notifications, linking to `/game-plan` (no session there, so the page explains it opens from the onboarding session).
- `tests/ui-buttons.test.ts`: `/game-plan` added to the route allow-list (the established pattern for new routes).

## Per-file change list
- NEW `lib/game-plan/plan.ts` — plan builder (read-only over AuditRun).
- NEW `lib/game-plan/cost-of-credit.ts` — loan math, presets, goal mapping.
- NEW `lib/game-plan/education.ts` — process steps, round-2 playbook, cost notes, disclaimer.
- NEW `app/game-plan/page.tsx` — the page (summary, round 1, round 2, inquiries, public records, education, calculator, links).
- NEW `tests/game-plan.test.ts` — 15 tests.
- EDIT `app/api/onboarding/session/route.ts` — return `auditRunId`.
- EDIT `app/documents/page.tsx` — two "See my game plan" links.
- EDIT `app/command-center/page.tsx` — "Your game plan" section.
- EDIT `tests/ui-buttons.test.ts` — `/game-plan` in the route allow-list.
- NEW `GAME-PLAN-REPORT.md` — this file.

## Tests (15 new, all passing)
- FX-01 end to end: identity (name variation) first, then 3 Confirmed-inaccuracy Critical Delete items grouped Experian/Equifax/TransUnion; round-1 total 4; the Car Dealer hard inquiry needs the consumer's answer (not assumed authorized); clean run (FX-02) has an empty round 1.
- Inquiries: unauthorized/unrecognized → disputable + needs confirmation, never in round 1 as account items; soft/promotional/account-review → not disputable.
- Public records: bankruptcy past 10 years → Delete; current judgment with no finding → not disputable.
- Collection account past its reporting period → `collectorNote: true`, Confirmed inaccuracy / Delete, no guessed recipient.
- Calculator: exact script example (39602 / 50787 / 671100 cents); zero-APR edge; presets and goal mapping.
- Education: all citation ids verified; no promised outcome; 30-day step cites `fcra-1681i` and states the 45-day cases.
- Session API: `auditRunId` returned when stored, null otherwise.

## Open decisions (not invented around)
1. **Collector recipient (known gap, carried from Pass 1):** `classification.ts::recipientFor` returns `"CRA"` for every lead, so no finding carries a reliable collector recipient and the deliverable-F `vehicle` for collector findings is never reached. The plan presents collection accounts honestly (bureau first; collector role needs confirmation). Fixing `recipientFor` to distinguish collectors — and which authority ids a direct collector letter may cite — needs a decision: the FDCPA rows exist and are verified (`fdcpa-1692g` etc.), but the classifier has no signal for "this account is a collection" at classification time beyond the account input. Do not guess; decide whether to thread the account's ownership/portfolioType into classification.
2. **Escalation content:** the plan's round-2 "no response" outcome does not name specific agencies (CFPB/FTC/state attorney general) because no verified legal row covers them. If counsel wants those named, add the rows to the legal library first (verified only), then the copy can cite them.
3. **§6.6 fallback:** a public record with no filed date is keyed differently in extraction vs. checks; the plan attaches a "not mine" finding to it by kind as a fallback. If extraction is ever changed to key by a stable record id, this fallback can be removed.
4. **Audit-run lifetime:** runs live in the audit store (in-memory + Postgres mirror). If a run id survives but the run does not, the page rebuilds from the session's stored report documents — that path is built and honest, but a cold process with no mirror will rebuild rather than restore. Not a data-loss risk (report documents persist on the session), just a re-run.
