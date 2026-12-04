import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

const ROOT = path.resolve(__dirname, "..");
const CSS = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf-8");
const TAILWIND = fs.readFileSync(path.join(ROOT, "tailwind.config.js"), "utf-8");

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf-8");
}

function filesUnder(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) filesUnder(full, out);
    else if (/\.tsx$/.test(entry.name)) out.push(full);
  }
  return out;
}

/**
 * Glassmorphic redesign (2026-11-19) — LIGHT re-base per the
 * reference correction: pale ice-blue / soft pink / pearl gradient
 * page, white frosted glass panels, Deep Graphite #1E1E28 for TEXT
 * (not the page background), fluorescent pink accents, silver-gray
 * secondary text. Blur 30px, radius 28px, pink glow, chrome
 * highlights. Buttons must be unmistakable: saturated pink primary
 * fill or a clearly defined glass button — never pale pink glass
 * with white text.
 *
 * No copy changes: no "guarantee" wording is added, no statistics
 * from the style reference (847 cases, $2.1M, 98%) are hardcoded
 * anywhere, and all test data stays synthetic (Jordan Lee /
 * Springfield IL).
 */
describe("Glassmorphic design system — tokens", () => {
  it("spec variables exist in globals.css (home-page values, 2026-11-22)", () => {
    expect(CSS).toContain("--neon-pink: #ff3d9a");
    expect(CSS).toContain("--blur: 30px");
    expect(CSS).toContain("--radius: 26px");
    expect(CSS).toContain("--rim: linear-gradient(135deg, #ffffff 0%, #b9bbc7 22%");
  });

  it("glass utilities exist: panel, buttons, nav, input, sweep, particles", () => {
    for (const util of [
      ".glass-panel",
      ".glass-card",
      ".glass-btn",
      ".glass-btn-primary",
      ".glass-nav",
      ".glass-nav-active",
      ".glass-bar",
      ".glass-input",
      ".glass-chip",
      ".glass-sweep",
      ".glass-float",
      ".glass-step-head",
    ]) {
      expect(CSS, `missing utility ${util}`).toContain(util);
    }
  });

  it("glass panel uses 30px backdrop blur and 24–32px radius", () => {
    expect(CSS).toContain("blur(var(--blur))");
    expect(CSS).toMatch(/border-radius: var\(--radius\)/);
    expect(CSS).toContain("--radius: 26px");
  });

  it("primary button is a saturated pink fill with a glow, not pale glass", () => {
    const primary = CSS.slice(CSS.indexOf(".glass-btn-primary {"));
    expect(primary).toContain("linear-gradient(135deg, #FF3CAC");
    expect(primary).toContain("color: #ffffff");
    expect(primary).toContain("var(--pink-glow)");
  });

  it("secondary glass button has a graphite label and a defined pink border", () => {
    const btn = CSS.slice(CSS.indexOf(".glass-btn {"), CSS.indexOf(".glass-btn:hover"));
    expect(btn).toContain("color: #1E1E28");
    expect(btn).toContain("rgba(255, 60, 172, 0.55)");
  });

  it("micro-interactions stay under 200ms", () => {
    const durations = [...CSS.matchAll(/transition:[^;]*?(\d+)ms/g)].map((m) => Number(m[1]));
    expect(durations.length).toBeGreaterThan(0);
    for (const d of durations) expect(d).toBeLessThanOrEqual(200);
  });

  it("reduced-motion backstop is kept", () => {
    expect(CSS).toContain("@media (prefers-reduced-motion: reduce)");
    expect(CSS).toContain("animation-duration: 0.01ms !important");
  });
});

describe("Glassmorphic design system — LIGHT re-base", () => {
  it("page base is the light ice-blue / pink / pearl gradient, not Deep Graphite", () => {
    // Deep Graphite #1E1E28 is the TEXT color, never the page base.
    // (No /s flag: the repo tsconfig targets pre-ES2018.)
    const bodyBlock = CSS.slice(CSS.indexOf("body {"), CSS.indexOf("}", CSS.indexOf("body {")) + 1);
    // Matches the home page: light-grey chrome ground (#d9dae0).
    expect(bodyBlock).toContain("background-color: #d9dae0");
    expect(bodyBlock).toContain("color: #15161b");
    expect(bodyBlock).not.toContain("background-color: #1E1E28");
  });

  it("panels are white frosted glass, not dark surfaces", () => {
    expect(CSS).toContain("rgba(255, 255, 255, 0.85)");
    expect(CSS).not.toContain("background-color: #0b0d12");
    // No dark panel fills left in the design system.
    const panelBlock = CSS.slice(CSS.indexOf(".glass-panel {"));
    expect(panelBlock.slice(0, panelBlock.indexOf("}"))).not.toContain("#1E1E28");
  });

  it("tailwind palette matches the light system: graphite text, readable chrome", () => {
    expect(TAILWIND).toContain('ink: "#1E1E28"');
    expect(TAILWIND).toContain('graphite: "#1E1E28"');
    expect(TAILWIND).toContain('neon: "#FF3CAC"');
    // Chrome darkened from #C0C7D1 so secondary text reads on white glass.
    expect(TAILWIND).toContain('chrome: "#6B7280"');
    expect(TAILWIND).toContain('glass: "28px"');
    expect(TAILWIND).toContain('glass: "30px"');
  });

  it("root layout uses graphite text on the light base, no dark bg", () => {
    const layout = read("app/layout.tsx");
    expect(layout).toContain("text-graphite");
    expect(layout).not.toContain("bg-ink");
    expect(layout).not.toContain("text-white");
  });

  it("no white text sits on a light glass surface", () => {
    const bad: string[] = [];
    for (const file of filesUnder(path.join(ROOT, "app")).concat(filesUnder(path.join(ROOT, "lib")))) {
      const src = fs.readFileSync(file, "utf-8");
      for (const line of src.split("\n")) {
        if (
          line.includes("text-white") &&
          !line.includes("glass-btn-primary") &&
          !line.includes("bg-neon ") &&
          !line.includes("text-white/60")
        ) {
          bad.push(`${path.relative(ROOT, file)}: ${line.trim().slice(0, 120)}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("Glassmorphic design system — applied across the site", () => {
  const PAGES = [
    "app/page.tsx",
    "app/onboarding/page.tsx",
    "app/documents/page.tsx",
    "app/game-plan/page.tsx",
    "app/freeze/page.tsx",
    "app/command-center/page.tsx",
    "app/staff/page.tsx",
    "app/audit/page.tsx",
    "app/identity-protection/page.tsx",
    "app/tracking/page.tsx",
    "app/regulatory/page.tsx",
    "app/consents-settings/page.tsx",
    "app/messages/page.tsx",
    "app/status/page.tsx",
    "app/pricing/page.tsx",
    "app/how-it-works/page.tsx",
    "app/faq/page.tsx",
    "app/terms/page.tsx",
    "app/privacy/page.tsx",
    "app/cancellation/page.tsx",
  ];

  it("glass classes render on the wizard and every main app page", () => {
    // Pages that render no glass class of their own must render a
    // shared glass component (marketing header/footer, FAQ list,
    // free-scan CTA) — the glass still reaches the page.
    const sharedGlass = read("lib/marketing/components.tsx");
    expect(sharedGlass).toMatch(/glass-panel|glass-btn|glass-nav|glass-bar/);
    for (const page of PAGES) {
      const src = read(page);
      // The homepage's landing redesign uses its own scoped glass
      // system (lib/landing/landing.css: ce-glass rims on every card).
      const own = /glass-panel|glass-btn|glass-card|glass-input|ce-x-rim|cx-panel/.test(src);
      const viaShared =
        /MarketingHeader|MarketingFooter|FaqList|FreeScanCta|LegalNotice/.test(src);
      expect(own || viaShared, `${page}: no glass surface`).toBe(true);
    }
  });

  it("every page but home and staff gets the home page's nav and footer", () => {
    const layout = read("app/layout.tsx");
    expect(layout).toContain("<SiteChromeTop />");
    expect(layout).toContain("<SiteChromeBottom />");
    expect(layout).toContain('import "@/lib/landing/landing.css"');
    const chrome = read("app/components/SiteChrome.tsx");
    expect(chrome).toContain("SiteNav");
    expect(chrome).toContain("SiteFooter");
    expect(read("app/components/ConsumerNav.tsx")).toContain("ce-appbar");
    expect(read("app/components/ConsumerNav.tsx")).toContain("glass-nav-active");
    expect(read("lib/landing/SiteNav.tsx")).toContain("by Score Logic Pro LLC");
  });

  it("the Documents step license + utility-bill boxes use the glass system", () => {
    const src = read("app/onboarding/page.tsx");
    // The upload-box shell (driver's license + utility bill) is glass.
    expect(src).toContain("glass-panel p-4");
    // The dropzone keeps its dashed chrome border inside the glass.
    expect(src).toContain("border-dashed");
    expect(src).not.toContain("capture=");
  });

  it("no dark-base surfaces survive in app or lib sources", () => {
    const bad: string[] = [];
    for (const file of filesUnder(path.join(ROOT, "app")).concat(filesUnder(path.join(ROOT, "lib")))) {
      const src = fs.readFileSync(file, "utf-8");
      for (const token of ["bg-panelBright", "bg-panel ", "bg-zinc-900", "bg-zinc-800", "bg-ink", "bg-black", "bg-pink-500"]) {
        if (src.includes(token)) bad.push(`${path.relative(ROOT, file)}: ${token}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("no mock statistics from the style reference are hardcoded", () => {
    const all = filesUnder(path.join(ROOT, "app"))
      .concat(filesUnder(path.join(ROOT, "lib")))
      .map((f) => fs.readFileSync(f, "utf-8"))
      .join("\n");
    expect(all).not.toContain("847 Active Cases");
    expect(all).not.toContain("$2.1M Recovered");
    expect(all).not.toContain("98% Automation");
    expect(all).not.toContain("847");
  });

  it("no guarantee copy was added by the redesign", () => {
    // The pre-existing disclaimer ("No guarantee of deletion, score
    // change, or any outcome") is settled copy, not a promise the
    // redesign added. Anything else mentioning a guarantee fails.
    const lines = filesUnder(path.join(ROOT, "app"))
      .concat(filesUnder(path.join(ROOT, "lib")))
      .flatMap((f) => fs.readFileSync(f, "utf-8").split("\n"))
      .filter((l) => /guarantee/i.test(l));
    const unexpected = lines.filter(
      (l) => !/no guarantee|not a guarantee|cannot guarantee|do not guarantee|no longer guarantee/i.test(l),
    );
    expect(unexpected).toEqual([]);
  });

  it("documents + game-plan panels are glass, not near-invisible borders (G-D1, P1 Wave 2a)", () => {
    // G-D1: /documents (19 panels) and /game-plan (20 panels) used
    // hand-rolled `border-white/25` divs with no blur — a 25%-white
    // border on white glass over the pale gradient is near-invisible.
    // Panels are `glass-panel` now, the same shared tokens as the
    // rest of the app. Buttons keep their border (the globals.css
    // safety net styles them) and inputs keep `glass-input`, so
    // only panel elements are asserted here.
    for (const page of ["app/documents/page.tsx", "app/game-plan/page.tsx"]) {
      const src = read(page);
      expect(src).toContain("glass-panel p-4");
      // No panel element (section/article/div/li/p, same-line
      // className) still carries the bare border. (The tag match
      // needs a word boundary so `<pre` is not read as `<p`.)
      expect(src).not.toMatch(/<(section|article|div|li|p)[\s>][^>]*border border-white\/25/);
      // No panel element carries it on a continuation-line
      // className either: scan upward from each remaining hit to
      // its enclosing element. The only hits left are buttons,
      // links, inputs/canvas/select (glass-input or the button
      // safety net), button ternaries, and the white-paper letter
      // preview (which mirrors the wizard's `border border-white/25
      // bg-white` surface).
      const TAG_RE =
        /<(section|article|div|li|p|button|a|input|textarea|label|span|canvas|select)(?![a-zA-Z])/g;
      const lines = src.split("\n");
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i].includes("border border-white/25")) continue;
        if (lines[i].includes("bg-white")) continue;
        let tag: string | null = null;
        for (let j = i; j >= Math.max(0, i - 12) && tag === null; j--) {
          const matches = [...lines[j].matchAll(TAG_RE)];
          if (matches.length > 0) tag = matches[matches.length - 1][1];
        }
        expect(tag, `${page}:${i + 1} — enclosing element not found`).not.toBeNull();
        expect(["section", "article", "div", "li", "p"], `${page}:${i + 1} <${tag}>`).not.toContain(tag);
      }
    }
  });

  it("documents letter preview is white paper like the wizard's (G-D2, P1 Wave 2a)", () => {
    const src = read("app/documents/page.tsx");
    // The wizard's live preview is `bg-white … text-neutral-800
    // shadow-glow`; the documents "Read the letter" <pre> renders
    // on the same white-paper surface now, not on glass.
    expect(src).toContain("bg-white p-5 text-xs text-neutral-800 shadow-glow");
    expect(src).toContain("max-h-96 overflow-auto whitespace-pre-wrap");
    expect(src).toContain('border border-neon/40 glass-panel p-4');
  });
});
