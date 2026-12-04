import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "fs";
import path from "path";
import {
  BureauComparison,
  BureauStrip,
  CostOfCreditChart,
  defaultCostComparison,
  DisputeProcessTimeline,
  ForensicBreakdown,
  HeroStats,
  ProcessGraphic,
  TrialTimeline,
} from "../lib/marketing/infographics";
import {
  compareLoanCosts,
  formatDollars,
  formatDollarsExact,
  ILLUSTRATION_LABEL,
  LOAN_PRESETS,
} from "../lib/game-plan/cost-of-credit";
import { PROCESS_STEPS } from "../lib/game-plan/education";

function render(el: React.ReactElement): string {
  return renderToStaticMarkup(el);
}

/** Width of the <rect data-bar="…"> in rendered SVG markup. */
function barWidth(markup: string, key: string): number {
  const rect = markup.match(new RegExp(`<rect[^>]*data-bar="${key}"[^>]*>`));
  expect(rect, `bar ${key} rendered`).not.toBeNull();
  const w = rect![0].match(/width="(\d+)"/);
  expect(w, `bar ${key} has a width`).not.toBeNull();
  return Number(w![1]);
}

const DEFAULT = defaultCostComparison();

describe("CostOfCreditChart", () => {
  it("shows the verified default example figures", () => {
    const markup = render(
      createElement(CostOfCreditChart, {
        comparison: DEFAULT.comparison,
        goodAprPct: DEFAULT.goodAprPct,
        weakAprPct: DEFAULT.weakAprPct,
        principalCents: DEFAULT.principalCents,
        months: DEFAULT.months,
      }),
    );
    expect(markup).toContain("<svg");
    expect(markup).toContain("$396.02");
    expect(markup).toContain("$507.87");
    expect(markup).toContain("$6,711");
    expect(markup).toContain("$111.85");
    expect(markup).toContain("$3,761");
    expect(markup).toContain("$10,472");
    expect(markup).toContain("7% APR");
    expect(markup).toContain("18% APR");
    expect(markup).toContain("$20,000 over 60 months");
    expect(markup).toContain(ILLUSTRATION_LABEL);
  });

  it("draws bars to scale — the weak rate costs more on both measures", () => {
    const markup = render(
      createElement(CostOfCreditChart, {
        comparison: DEFAULT.comparison,
        goodAprPct: DEFAULT.goodAprPct,
        weakAprPct: DEFAULT.weakAprPct,
        principalCents: DEFAULT.principalCents,
        months: DEFAULT.months,
      }),
    );
    // Exact widths pin the scale math: monthly 39602/50787 and
    // interest 376120/1047220 of the 190px maximum.
    expect(barWidth(markup, "good-monthly")).toBe(148);
    expect(barWidth(markup, "weak-monthly")).toBe(190);
    expect(barWidth(markup, "good-interest")).toBe(68);
    expect(barWidth(markup, "weak-interest")).toBe(190);
    expect(barWidth(markup, "weak-monthly")).toBeGreaterThan(barWidth(markup, "good-monthly"));
    expect(barWidth(markup, "weak-interest")).toBeGreaterThan(barWidth(markup, "good-interest"));
  });

  it("recomputes from the calculator inputs — no hardcoded figures", () => {
    const home = compareLoanCosts({
      principalCents: LOAN_PRESETS.home.principalCents,
      months: LOAN_PRESETS.home.months,
      goodAprPct: LOAN_PRESETS.home.goodAprPct,
      weakAprPct: LOAN_PRESETS.home.weakAprPct,
    });
    const markup = render(
      createElement(CostOfCreditChart, {
        comparison: home,
        goodAprPct: LOAN_PRESETS.home.goodAprPct,
        weakAprPct: LOAN_PRESETS.home.weakAprPct,
        principalCents: LOAN_PRESETS.home.principalCents,
        months: LOAN_PRESETS.home.months,
      }),
    );
    expect(markup).toContain(formatDollarsExact(home.good.monthlyCents));
    expect(markup).toContain(formatDollarsExact(home.weak.monthlyCents));
    expect(markup).toContain(formatDollars(home.extraInterestCents));
    expect(markup).toContain("$250,000 over 360 months");
    expect(markup).not.toContain("$396.02");
    expect(markup).not.toContain("$507.87");
  });

  it("promises nothing", () => {
    const markup = render(
      createElement(CostOfCreditChart, {
        comparison: DEFAULT.comparison,
        goodAprPct: DEFAULT.goodAprPct,
        weakAprPct: DEFAULT.weakAprPct,
        principalCents: DEFAULT.principalCents,
        months: DEFAULT.months,
      }),
    );
    expect(markup.toLowerCase()).not.toContain("guarantee");
  });
});

describe("DisputeProcessTimeline", () => {
  it("renders the same 7 steps as the game-plan education, with citations", () => {
    const markup = render(createElement(DisputeProcessTimeline));
    expect(PROCESS_STEPS).toHaveLength(7);
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
    for (const step of PROCESS_STEPS) {
      expect(markup).toContain(step.title);
      expect(markup).toContain(esc(step.body.slice(0, 60)));
    }
    expect(markup).toContain("15 U.S.C. § 1681i");
    expect(markup).toContain("15 U.S.C. § 1681s-2(b)");
    expect(markup).toContain("15 U.S.C. § 1681i(a)(7)");
  });

  it("promises nothing", () => {
    const markup = render(createElement(DisputeProcessTimeline));
    expect(markup.toLowerCase()).not.toContain("guarantee");
  });
});

describe("BureauComparison", () => {
  it("covers all three bureaus and the §6.8 comparison rule", () => {
    const markup = render(createElement(BureauComparison));
    expect(markup).toContain("Experian");
    expect(markup).toContain("Equifax");
    expect(markup).toContain("TransUnion");
    for (const section of [
      "Identity &amp; addresses",
      "Employment history",
      "Accounts &amp; balances",
      "Inquiries",
      "Public records",
    ]) {
      expect(markup).toContain(section);
    }
    expect(markup).toContain("§6.8");
    expect(markup).toContain("investigative lead");
    expect(markup).toContain("never a confirmed violation on its own");
  });
});

describe("ForensicBreakdown", () => {
  it("covers §6.1–§6.8 in plain words plus Metro 2", () => {
    const markup = render(createElement(ForensicBreakdown));
    for (const section of ["§6.1", "§6.2", "§6.3", "§6.4", "§6.5", "§6.6", "§6.7", "§6.8"]) {
      expect(markup).toContain(section);
    }
    expect(markup).toContain("Personal information");
    expect(markup).toContain("Account data integrity");
    expect(markup).toContain("Re-aging");
    expect(markup).toContain("Duplicate tradelines");
    expect(markup).toContain("Inquiries");
    expect(markup).toContain("Public records");
    expect(markup).toContain("Metro 2");
  });
});

describe("upgraded existing graphics keep their figures", () => {
  it("BureauStrip still shows the three bureaus", () => {
    const markup = render(createElement(BureauStrip));
    expect(markup).toContain("Experian");
    expect(markup).toContain("Equifax");
    expect(markup).toContain("TransUnion");
    expect(markup).toContain("Checked against your report");
  });

  it("ProcessGraphic still shows the three steps", () => {
    const markup = render(createElement(ProcessGraphic));
    expect(markup).toContain("Upload your report");
    expect(markup).toContain("Review what we find");
    expect(markup).toContain("Send and track");
  });

  it("TrialTimeline shows the Clarity plan path: $0 scan, $49.99/mo MyFreeScoreNow plan, re-pull each round", () => {
    const markup = render(createElement(TrialTimeline));
    expect(markup).toContain("$0");
    expect(markup).toContain("$49.99/mo");
    expect(markup).toContain("MyFreeScoreNow");
    expect(markup).toContain("Each round");
    expect(markup).not.toContain("Free trial");
  });

  it("HeroStats still shows 3 bureaus, 12 violation types, $0 to start", () => {
    const markup = render(createElement(HeroStats));
    expect(markup).toContain(">3<");
    expect(markup).toContain(">12<");
    expect(markup).toContain("$0");
    expect(markup).toContain("bureaus checked");
    expect(markup).toContain("violation types reviewed");
    expect(markup).toContain("to start your free scan");
  });
});

describe("page placement", () => {
  function readPage(rel: string): string {
    return fs.readFileSync(path.resolve(__dirname, "../app", rel), "utf-8");
  }

  it("homepage renders the interactive experience (2026-11-25 redesign)", () => {
    // The landing page is now the cinematic, interactive credit
    // intelligence experience: hero stage, trailer, simulator, three-
    // bureau chamber, knowledge center, Command Center preview,
    // workflow, trust, reviews, pricing and final CTA. Sample data is
    // labelled as such everywhere.
    const src = readPage("page.tsx");
    for (const part of ["<Hero", "<Trailer", "<Simulator", "<Chamber", "<Knowledge", "<Examine", "<CommandPreview", "<Workflow"]) {
      expect(src, part).toContain(part);
    }
    expect(src).toContain("Your credit. Your information. Your right to understand it.");
    // Clarity Credit Pros: the inherited film showed the previous brand and was
    // removed. The tour section renders only once FILMS_READY is on, and then
    // its files must exist. The share image is always required.
    const filmsReady = /export const FILMS_READY = true/.test(fs.readFileSync(path.resolve(__dirname, "../app/components/FilmPlayer.tsx"), "utf8"));
    const required = filmsReady ? ["film-1080x1920.mp4", "film-720x1280.mp4", "film-poster.webp", "film.vtt", "og-landing.jpg"] : ["og-landing.jpg"];
    for (const f of required) {
      expect(fs.existsSync(path.resolve(__dirname, "../public/media", f)), f).toBe(true);
    }
    expect(src).toContain("{FILMS_READY && (");
    // The 5K brand masters stay in /public/brand for the other pages.
    expect(fs.existsSync(path.resolve(__dirname, "../public/brand/ce-hero-banner-5k.webp"))).toBe(true);
  });

  it("spokesperson videos: 31s on home, 35s first on signup, same vertical player", () => {
    const home = readPage("page.tsx");
    expect(home).toContain("film={SPOKESPERSON_HOME}");
    // sits directly after the hero, above the product tour
    expect(home.indexOf("<Hero />")).toBeLessThan(home.indexOf("SPOKESPERSON_HOME}"));
    expect(home.indexOf("SPOKESPERSON_HOME}")).toBeLessThan(home.indexOf("<Trailer />"));
    const signup = fs.readFileSync(path.resolve(__dirname, "../app/onboarding/experience/Experience.tsx"), "utf8");
    expect(signup).toContain("film={SPOKESPERSON_SIGNUP}");
    expect(signup.indexOf("<SignupHero />")).toBeLessThan(signup.indexOf("SPOKESPERSON_SIGNUP}"));
    expect(signup.indexOf("SPOKESPERSON_SIGNUP}")).toBeLessThan(signup.indexOf('kicker="Watch · 45 seconds"'));
    // Spokesperson sections are gated until Clarity Credit Pros videos are recorded.
    expect(home).toContain("{FILMS_READY && (");
    expect(signup).toContain("{FILMS_READY && (");
    const filmsReady = /export const FILMS_READY = true/.test(fs.readFileSync(path.resolve(__dirname, "../app/components/FilmPlayer.tsx"), "utf8"));
    if (filmsReady) {
      for (const b of ["spokesperson-home", "spokesperson-signup"]) {
        for (const f of [`${b}-1080x1920.mp4`, `${b}-720x1280.mp4`, `${b}-poster.webp`, `${b}.vtt`]) {
          expect(fs.existsSync(path.resolve(__dirname, "../public/media", f)), f).toBe(true);
        }
      }
    }
  });

  it("how-it-works renders the process timeline", () => {
    const src = readPage("how-it-works/page.tsx");
    expect(src).toContain("DisputeProcessTimeline");
    expect(src).toContain("<DisputeProcessTimeline");
  });

  it("game-plan renders the live cost chart next to the calculator", () => {
    const src = readPage("game-plan/page.tsx");
    expect(src).toContain("CostOfCreditChart");
    expect(src).toContain("<CostOfCreditChart");
    expect(src).toContain("comparison={comparison}");
  });
});
