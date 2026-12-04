# Landing Page Redesign — Report

**Date:** 2026-11-21 (evening)
**Scope:** Replace the homepage (`/`) with the new chrome-and-glass landing page and wire it to the existing app. Per michael's instruction, no other page changes.

## What changed

| File | Change |
|---|---|
| `app/page.tsx` | New homepage (client component). Replaces the previous marketing homepage. |
| `lib/landing/SiteNav.tsx` | Homepage nav: sticky glass bar, `next/link` routing, active-route underline (`aria-current`), phone menu ≤960px (`aria-expanded`, closes on route change and Escape), per-instance SVG gradient ids. |
| `lib/landing/SiteFooter.tsx` | Homepage footer. |
| `lib/landing/landing.css` | Homepage styles. Imported only by `app/page.tsx`. |
| `public/brand/*.webp` | Six 5120px images: hero banner (AI-upscaled from the 1672px original), shield, bureau scan, evidence stack, score ring, vault. |
| `tests/marketing.test.ts`, `tests/glassmorphism.test.ts`, `tests/infographics.test.ts` | Homepage-specific assertions updated for the new page (see below). |

## Isolation — why no other page is affected

- Every homepage class is prefixed (`ce-*`, `ce-x-*`); every keyframe is prefixed (`ce-pulse`, `ce-floatA`, …). Unprefixed names such as `pulse` would have overridden Tailwind's `animate-pulse` keyframes on other pages.
- Every element-level rule (`a`, `img`, `[id]` scroll margin, reduced-motion `*`) is scoped under `.ce-home`, the homepage root. No `html`/`body` rule. Link/img/anchor rules use `:where(.ce-home)` so they carry element-only specificity and never override a component's own class (fix after first deploy: the nav CTA text had turned pink).
- `ConsumerNav` already hides itself on `/`; unchanged.
- Verified by full-page screenshots of 13 pages × 2 widths (1440, 390) before and after: 25 of 26 pixel-identical; the 26th differs only by the native date-picker's sub-pixel rendering on `/freeze` (same content).

## Wiring

All 8 "Start free scan" CTAs and the upload box → `/onboarding` (the existing wizard with inline upload and First Look). Nav → `/how-it-works`, `/#violations`, `/#trust`, `/pricing`, `/faq`. Footer → `/`, `/how-it-works`, `/pricing`, `/faq`, `/cancellation`, `/terms`, `/privacy`, `/status`. Every target route exists (`tests/ui-buttons.test.ts` passes).

## Compliance copy kept exact

- The official `LegalNotice` (`LEGAL_DISCLAIMER`) renders above the footer.
- Counsel-review notice uses the existing sentence: "Paid enrollment is currently unavailable while the plan is under counsel review. The free scan is available now."
- Pricing matches `lib/marketing/content.ts`: 3-day free trial, then $49/month, no setup fee.
- No guarantee language outside the approved "do not guarantee / no guarantee" forms.
- No testimonials, ratings, client counts or invented statistics; mock-up figures are labelled "Sample report" / "Illustrative example."

## Test changes (intent preserved)

- `marketing.test.ts` — the homepage now asserts `<SiteNav>`/`<SiteFooter>`; every other marketing page still must use `MarketingHeader`/`MarketingFooter`. The `LegalNotice` and counsel-review assertions are unchanged and pass.
- `glassmorphism.test.ts` — the homepage's scoped glass class `ce-x-rim` counts as a glass surface.
- `infographics.test.ts` — the homepage check now asserts its six 5K images exist and render, plus its in-page comparison, timeline and cost chart. The shared infographic components remain for `/how-it-works` and `/game-plan`.

## Verification

- `npx tsc --noEmit` clean. `next build` clean.
- Vitest: 1681/1683. The 2 failures are pre-existing and environmental, identical before this change: `chain-fix-round2` Defect 5 reads `/home/claude/verification/synthetic-report.txt` (outside the repo), and `session7` exit test 34 needs full git history (shallow clone).
- Browser: homepage renders with Space Grotesk/Inter, all six images load at 5120px, Violation Finder tabs work, no horizontal overflow at 390px, no failed requests.
