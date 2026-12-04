# Glassmorphic Redesign — Visual Report

> Scope renamed: this is the site-wide glassmorphic redesign (the
> original brief called it the wizard visual pass; the work grew to
> the whole site per the brief, plus the reference correction below).

## What changed

The entire site was converted from the dark theme to a **light
glassmorphic system** following the owner's reference image
(light glassmorphic dashboard) and the "more defined buttons"
correction. No copy, figures, verified facts, logic, or data flow
was changed — this is a visual-system pass only.

### The light/dark re-base (reference correction — read first)

The first pass built the spec's Deep Graphite #1E1E28 page base.
The owner then sent the reference image and corrected that: the
look is **light**, and Deep Graphite is for **text**, not the page
background. The dark base was re-based before shipping:

- **Page background:** pale ice-blue / soft pink / pearl gradient
  (`#FDEFF6 → #EAF7FF → #F2F4F7`) with a pink ambient glow at the
  top and an ice-blue glow low on the page — `app/globals.css`.
- **Panels:** white frosted glass (`rgba(255,255,255,0.65–0.85)`),
  30px backdrop blur, chrome border, inner top reflection,
  volumetric shadow, 28px corners.
- **Typography:** graphite `#1E1E28` headlines/body, silver-gray
  secondary text, fluorescent pink `#FF3CAC` accents. White text
  appears only on saturated pink buttons or dark elements — never
  as default text on light glass.
- **Deliberate readability tunes** (noted, not hidden):
  - Tailwind `chrome` is `#6B7280`, not the spec's `#C0C7D1` —
    the spec silver is too light for secondary text on white
    glass. The spec value stays as `--chrome-silver` in CSS for
    highlights/borders.
  - Tailwind `neonSoft` is `#DB2777` (deeper pink) where used as
    text; the spec's `#FF66D9` stays as `--hot-pink-glow` for
    fills and glows.
  - `--glass-border` is a chrome tone (`rgba(192,199,209,0.6)`)
    instead of the spec's white `rgba(255,255,255,0.25)`, so panel
    edges read against the light background.
  - Warning surfaces `bg-amber-950` → `bg-amber-100`; light
    `text-emerald-300`/`text-amber-300` → `text-emerald-700` /
    `text-amber-700`; `text-zinc-300/400` → `text-zinc-600/500`.
- **Brand:** kept CREDIT ENFORCEMENT by Score Logic Pro LLC and
  the existing logo. The reference image's `SCORELOGIC PRO`
  wordmark was **not** used. The floating glass pill navbar style
  was taken from the image, in our brand.
- **The reference's numbers were NOT copied:** `847 Active Cases`,
  `$2.1M Recovered Value`, `98% Automation Score` are mock data in
  a style mockup. Nothing like them was hardcoded anywhere.
  Dashboards still show only real stored state (e.g. the homepage
  HeroStats are the pre-existing honest figures: 3 bureaus, 12
  violation types, $0 to start).

### More defined buttons (reference correction)

The reference's `Launch Audit` button was too faint — pale pink
glass with white text. Every button site-wide is now
unmistakable:

- **Primary** (`.glass-btn-primary`): saturated fluorescent pink
  gradient fill (`#FF3CAC → #FF66D9`), white label, layered pink
  glow + depth shadow, hover lift + brighter glow, press-down
  scale on `:active`.
- **Secondary** (`.glass-btn`): light glass, graphite label,
  defined 1.5px pink-tinted border, visible depth shadow, clear
  hover/press states.
- **Safety net:** any bordered `<button>` / `<a>` that was not
  given an explicit glass button class still gets the defined
  secondary-button treatment from CSS (`button[class*="border"]`,
  excluding `.glass-btn-primary` so primaries keep their fill).
  Explicit Tailwind utilities still win where the markup sets
  them, so existing variants keep their colors.
- All micro-interactions are 150ms (under the 200ms cap).

### Design system (single source of truth)

`app/globals.css` holds the spec `:root` variables verbatim
(`--neon-pink: #FF3CAC`, `--hot-pink-glow: #FF66D9`,
`--ice-blue: #DDF8FF`, `--chrome-silver: #C0C7D1`,
`--pearl-gray: #E5E7EB`, `--blur: 30px`, `--radius: 28px`,
`--pink-glow`, `--glass-shadow`) plus the shared utilities:
`.glass-panel`, `.glass-card`, `.glass-panel--bright`,
`.glass-bar`, `.glass-nav`, `.glass-nav-active`, `.glass-btn`,
`.glass-btn-primary`, `.glass-input`, `.glass-chip`,
`.glass-sweep` (animated light sweep), `.glass-float`,
`.glass-step-head`, animated glass particles (`body::after`),
and a global `:focus-visible` neon-pink ring.
`tailwind.config.js` carries the matching palette (ink/graphite
`#1E1E28`, neon `#FF3CAC`, ice `#DDF8FF`, pearl `#E5E7EB`),
`glass` radius 24/28/32px, `glass` blur 30px, spec pink-glow
shadows, and `glass-float` / `glass-sweep` animations.

## Files touched

- **Design system:** `app/globals.css` (rewritten, ~340 lines),
  `tailwind.config.js` (palette/radius/blur/shadows/animations),
  `app/layout.tsx` (body: graphite text on the light base; no
  dark `bg-ink`, no `text-white`).
- **Navigation:** `app/components/ConsumerNav.tsx` (floating
  glass nav, neon-pink active item), `lib/marketing/components.tsx`
  (marketing header → `glass-nav`, footer → `glass-bar`, nav
  links hover neon pink; CTA is the primary glass button).
- **Converted pages (class-level glass pass, 368 lines):**
  `app/page.tsx`, `app/onboarding/page.tsx`,
  `app/documents/page.tsx`, `app/game-plan/page.tsx`,
  `app/freeze/page.tsx`, `app/command-center/page.tsx`,
  `app/staff/page.tsx`, `app/audit/page.tsx`,
  `app/identity-protection/page.tsx`, `app/tracking/page.tsx`,
  `app/regulatory/page.tsx`, `app/consents-settings/page.tsx`,
  `app/messages/page.tsx`, `app/status/page.tsx`,
  `app/pricing/page.tsx`, `app/how-it-works/page.tsx`,
  `app/faq/page.tsx`, `app/terms/page.tsx`, `app/privacy/page.tsx`,
  `app/cancellation/page.tsx`.
- **Shared marketing:** `lib/marketing/calculator.tsx`,
  `lib/marketing/infographics.tsx` (hero stat cards float;
  bureau/timeline/cost graphics sit on glass panels),
  `lib/marketing/report-upload.tsx`, `lib/marketing/violation-finder.tsx`.
- **Tests:** new `tests/glassmorphism.test.ts` (18 tests); one
  expectation updated in `tests/staff-interim-auth.test.ts` (the
  staff export `<pre>` is now a glass panel, not `bg-zinc-900`).

Token mapping used by the conversion (mechanical, then hand-fixed):
`bg-panel` / `bg-panelBright` / `bg-zinc-800` / `bg-zinc-900` /
`bg-ink` → `glass-panel`; `bg-black` (dark inputs) →
`glass-input`; `bg-neon` / `bg-pink-500` / `bg-pink-600` →
`glass-btn-primary`; `bg-pink-500/10` → `bg-neon/10`;
`border-pink-500*` → `border-neon*`; `border-white/10|15|20` →
`border-white/25`; bare `rounded` → `rounded-[28px]`,
`rounded-lg/xl` → `rounded-[28px]`, `rounded-2xl/3xl` →
`rounded-[32px]`. Three conversion-script defects were caught and
repaired: `rounded-full` had been rewritten as
`rounded-[28px]-full`, `rounded-lg/2xl` double-prefixed, and
`bg-neonSoft` / `hover:bg-neonSoft` had been mangled — all
verified fixed by grep.

## Wizard

- All 7 steps + progress dots + First Look use the glass system.
  First Look is the bright variant with a light sweep
  (`glass-panel--bright glass-sweep`); step headlines carry
  `.glass-step-head`; the progress dots keep their neon fill and
  ring (offset now white, not graphite).
- **Documents step (child 1, commit `c6f2cd7`):** the new
  driver's-license + utility-bill upload boxes are glass panels
  with the same dashed chrome dropzones inside; the "Stored
  securely" line is now a readable dark green. No `capture=`
  attribute was added anywhere (verified by grep).
- **Live letter preview is intentionally NOT glass:** the paper
  letter preview stays white paper with dark text — a letter
  should look like a letter. Same for the lock-screen notification
  mock, which is glass.
- SVG illustrations (license/bill pictures, marketing
  infographics) are untouched and render on glass panels.

## Does the wizard read bright within the dark palette?

There is no dark palette anymore — that was the reference
correction. The wizard reads **bright**: light gradient page,
white frosted glass panels, graphite headlines, pink accents.
Within that light system, Deep Graphite survives as the text
color and dark accent, so the brand's graphite/pink/chrome
identity is intact without a dark page base.

## Pages / components converted vs. left out

**Converted:** every page listed under "Files touched" above
(marketing + all app pages), the marketing header/footer, the
consumer nav, the wizard (all steps, progress, First Look), and
all shared marketing components.

**Left out / intentionally unchanged:**

- The live letter preview's white-paper surface (readability of
  the letter itself; see above).
- Text-style row/accordion buttons (e.g. expandable case rows in
  the Command Center, audit finding rows) — these are list rows,
  not calls to action; giving them button chrome would be noise.
  Bordered action buttons are covered by the safety net.
- The staff console's read-only-until-sign-in behavior and all
  copy, figures, and logic — out of scope for a visual pass.

Nothing was found that *could not* be converted — no page or
component was left on the old dark surfaces.

## Verification

- **Full suite:** `npm test` — **1066 passed / 1066 (51 files)**,
  including the 18 new `tests/glassmorphism.test.ts` tests
  (tokens exist in built CSS; blur 30px; radius 24–32px; neon
  pink `#FF3CAC`; glass classes on the wizard + all 20 main
  pages; no guarantee copy added — the pre-existing "No guarantee
  of deletion…" disclaimer is the only match and is allowed by
  the test; no reference mock statistics anywhere).
- **Typecheck:** `npx tsc --noEmit` — clean (one fix needed along
  the way: `/s` regex flags in the new test, unsupported by the
  repo's pre-ES2018 TS target).
- **Build:** `npm run build` — clean; all 20 routes + API routes
  built (static except API).
- **Secret scan:** diff scanned for `sk-ant-`, `sk-proj-`,
  `AKIA…`, `ghp_…`, private-key headers, `api_key`/`password`
  assignments — **clean, no matches**.
- **Visual spot-check (production build served locally):**
  `/`, `/onboarding`, `/pricing`, `/command-center`,
  `/documents`, `/game-plan`, `/freeze`, `/staff`, `/status`
  all returned **200**. Built CSS contains `#FF3CAC` (×6),
  `blur(var(--blur))` (×5), `#1E1E28` (×5), `.glass-btn-primary`
  (×10), `.glass-sweep` (×4), `28px` (×5). Note: the onboarding
  page is a client component, so its step content renders
  client-side; the served HTML shell was checked for the glass
  classes and the page returned 200. No live browser session was
  used (subagent has no live browser); a human visual pass in a
  real browser is still worth doing before go-live.
- **Usability kept:** text stays graphite/readable gray on light
  glass (no white-on-light text remains — asserted by test);
  focus rings are a visible neon-pink outline; buttons are
  tappable with hover/press states; reduced-motion backstop kept
  (global rule + existing `motion-reduce:` variants); no animation
  blocks interaction (particles and sweeps are `pointer-events:
  none` / decorative).

## Commit

Committed locally only — **nothing pushed** (coordinator verifies
and pushes). Pre-existing untracked `public/brand-logo-header.webp`
was left untouched (it predates this task).
