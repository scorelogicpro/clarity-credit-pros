# Marketing Site — Report

**Date:** 2026-11-18 (evening)
**Scope:** Post-spec go-live work — the second half of michael's "Both — site and app" decision (app first, then marketing site). Same repo, same Render service, one codebase and one deploy.
**Status:** Built, verified locally (230/230 tests, tsc clean, build 62/62), and **pushed** — snapshot `054a02a20e2c380c5597f5c6d8e4bed136a5e750`, 222 text files. (Correction: this report originally said "Not pushed"; that was true at build time and was corrected after the push.)

## Pages built

| Route | File | Contents |
|---|---|---|
| `/` | `app/page.tsx` | Marketing homepage (replaces the old status surface; status content still lives at `/status`) |
| `/pricing` | `app/pricing/page.tsx` | Free Scan $0 / Monthly $49 per month / Setup $99 one-time + $49 per month |
| `/how-it-works` | `app/how-it-works/page.tsx` | Upload → findings → plan → letters → tracking; what you get; what it is not |
| `/faq` | `app/faq/page.tsx` | The 9 live-site questions |
| `/cancellation` | `app/cancellation/page.tsx` | Cancellation Policy, verbatim |
| `/terms` | `app/terms/page.tsx` | Terms of Service, verbatim |
| `/privacy` | `app/privacy/page.tsx` | Privacy Policy, verbatim |

Shared: `lib/marketing/components.tsx` (MarketingHeader, MarketingFooter, LegalNotice, FreeScanCta, FaqList), `lib/marketing/content.ts` (all copy + pure plan-math + finder data), `lib/marketing/calculator.tsx` (plan cost calculator), `lib/marketing/violation-finder.tsx` (educational Violation Finder). Branding reuses the existing Tailwind theme (ink `#0b0d12`, neon `#ff2d78`, chrome) and the logo at `public/brand-logo.png`.

## Where each piece of copy came from

The live site was fetched 2026-11-18 23:40 UTC (`/`, `/pricing`, `/terms`, `/privacy`, `/cancellation`) and matches the scope draft's 2026-11-17 verification exactly — **the live site has not changed**, so no copy was adjusted for drift.

- **Live site, carried over:** headline, subhead, offer, bullets, problem section + FTC 2012 "1 in 4" stat, how-it-works flow, Violation Finder examples, all 12 violation types with descriptions, benefits, evidence package, FCRA/FACTA/Metro 2/CFPB authority cards, cost-calculator framing, all 9 FAQ answers, pricing figures, cancellation wording.
- **Live legal pages, carried over verbatim:** Terms, Privacy, Cancellation — including "Last updated November 9, 2026". The live pages' trailing FAQ block was NOT duplicated on the legal pages; the FAQ lives at `/faq`.
- **Scope draft (`workspace/credit-enforcement/rebuild-scope.md`):** the section list and the legal stance. No wording was taken from anywhere else.

## Honest interactive pieces

- **Plan cost calculator:** deterministic arithmetic only — `$49/mo vs $99 + $49/mo over N months (1–24)`. The setup plan is always exactly $99 more; the calculator says so. No savings promise, no outcome promise, no interest-rate estimate (the live site's loan-interest illustration was NOT carried over — the task specified plan math).
- **Violation Finder:** educational only. Choose an account type, see the example checks an audit looks for, with severity and citation. It has no report input, no finding count, no result — its only outcome is "Examples only, not results. Your actual findings depend on the accounts, dates, and balances in your report." plus a CTA to the free scan, where the real audit engine runs after upload (I.16: no simulated results).
- **Free-scan entry:** every CTA on the site leads to `/onboarding`. No new signup system, no new lead capture (the Growth OS owns leads/follow-ups). No link anywhere points at the live creditenforcement.app — the only occurrence of that domain is the `mailto:info@creditenforcement.app` contact link.

## Compliance points (enforced by tests)

- Pricing figures are exactly $49/month and $99 setup + $49/month.
- Cancellation is the 3-business-day right with a full refund — the only term. The string "14-day" (and variants) appears nowhere in `app/`, `lib/`, or `tests/`; a test scans all three.
- The legal disclaimer ("not a law firm… no legal advice… no guarantee… results vary… you review every finding and approve every letter") is rendered on every marketing page via `LegalNotice` and the footer.
- Every statute citation in marketing content maps to a VERIFIED row in `lib/legal/authorities.ts` (checked via `mayCite`); the two unverified cases are never cited. Metro-2-only items carry no statute citation.
- Paid enrollment stays OFF (CR-01): plans are shown for information, the pricing page states enrollment is unavailable while plans are under counsel review, there is no checkout and no payment collection.
- No postal address anywhere: none is on file, none was invented (a test guards against street-address patterns).

## What was NOT built (and why)

- **The live site's loan-interest cost illustration** ($25,000 loan, +2% APR, 5 years) was not carried over — the task specified plan math, and an interest illustration invites outcome reading. The calculator is plan math only.
- **No separate signup / lead capture** — by design; the Growth OS already owns leads and follow-ups.
- **No checkout, billing UI, or plan enrollment** — gated by CR-01 (counsel approval + payment provider), unchanged.
- **No changes to app routes or API behavior** — `/onboarding`, `/audit`, `/documents`, `/freeze`, `/command-center`, `/staff`, `/status`, and all API routes are untouched. One pre-existing cosmetic item remains: the onboarding session API summary still hardcodes `persistence: "local-only"` (noted in the data-layer report; the store now mirrors to Postgres).

## Addendum — 2026-11-19 pricing change + redesign (PRICING-REDESIGN-REPORT.md)

Pricing changed by michael's decision 2026-11-19: **3-day free trial, then $49/month, NO $99 setup fee** (customers pay their own mailing through LetterStream). The $99 setup plan is gone from PLANS, the calculator (now a trial calculator), the pricing page (new trial strip), the FAQ, Terms ("Plans and billing"), and how-it-works. The marketing homepage was reworked in the same pass: sticky header, hero with a **real** 3-bureau upload entry (one merged file or three separate files — uploads a real session and hands off to the wizard), process/bureau/trial infographics (pure SVG/CSS), and a brighter execution of the same black/chrome/pink-neon palette. The wizard gained progress dots, an account/email screen first, and post-core screens for letters (live preview), texts, trial, and notifications — all saving real data through POST /api/onboarding/contact.

Two items in this report are now superseded by that pass:
- The "session API summary still hardcodes `persistence: \"local-only\"`" item is **FIXED** — the summary now reports the real mode via `getPersistenceMode()`.
- The CR-01 note above is **OUTDATED**: the gate now covers the 3-day trial + $49/month arrangement, and **the counsel brief drafted for $99+$49 must be revised for the new arrangement before it goes to counsel**.

## What still needs counsel

- **Terms / Privacy / Cancellation** were carried over verbatim from the live site, but they were written for the live site, not this rebuild. Counsel should confirm they cover this codebase/service (including the Supabase/Postgres data layer, the in-memory fallback, and the fact that the vault is still local-only).
- **Contact email — RESOLVED 2026-11-18:** the live legal pages said `support@credit-enforcement.com`; michael decided the contact is `info@creditenforcement.app`, so the rebuild's legal pages now use that (LEGAL_PAGES_CONTACT). Counsel still needs to confirm the Terms/Privacy/Cancellation wording covers this rebuild.
- **Paid-enrollment gate (CR-01)** is unchanged: counsel sign-off on the $49/month + $99 setup arrangement and a `legal_approvals` record are still required before any enrollment is enabled. The counsel brief is already drafted (see MEMORY.md).

## Verification (local)

- `npx tsc --noEmit` — clean.
- `npm test` — **230/230 pass** (214 prior + 16 new in `tests/marketing.test.ts`).
- `npm run build` — **62/62 pages** (56 prior + 6 new marketing routes, all prerendered).
- Local production smoke (`npm start` + curl): `/`, `/pricing`, `/how-it-works`, `/faq`, `/cancellation`, `/terms`, `/privacy`, `/status`, `/onboarding` all 200. Homepage contains the verified headline; the only `creditenforcement.app` reference on it is the `mailto:` contact; "14-day" appears 0 times on home and pricing; Terms carries the November 9, 2026 date.
