/**
 * Wizard illustrations tests (2026-11-20).
 *
 * Every wizard screen the customer sees has a pure SVG header
 * illustration in the same visual family as the Documents step's
 * driver's license / utility bill art — no photos, no external
 * assets, no invented figures, no outcome promises. The documents
 * step keeps exactly its two existing illustrations.
 *
 * Rendering is checked with renderToStaticMarkup (the same pattern
 * as tests/infographics.test.ts); wiring into app/onboarding/page.tsx
 * is checked by source assertions (the page is a client component
 * and is not rendered in unit tests).
 *
 * Synthetic data only — no real consumer data, no real names or
 * addresses anywhere in the illustrations.
 */

import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "fs";
import path from "path";
import {
  AccountIllustration,
  CompleteIllustration,
  DoneIllustration,
  GoalsIllustration,
  LettersIllustration,
  NotificationsIllustration,
  PortalIllustration,
  ProcessIllustration,
  TextsIllustration,
  TimelineIllustration,
  TrialIllustration,
  WelcomeIllustration,
  WizardStepIllustration,
  WIZARD_ILLUSTRATIONS,
} from "../lib/onboarding/illustrations";
import type { StepId } from "../lib/onboarding/steps";

const ROOT = path.resolve(__dirname, "..");

function render(el: React.ReactElement): string {
  return renderToStaticMarkup(el);
}

function src(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

/** Component under test, keyed by its aria-label. */
const COMPONENTS: Record<string, React.ComponentType> = {
  "Illustration of a shield with a checkmark": WelcomeIllustration,
  "Illustration of a target with an arrow": GoalsIllustration,
  "Illustration of three steps in a row": ProcessIllustration,
  "Illustration of a dashboard": PortalIllustration,
  "Illustration of a calendar": TimelineIllustration,
  "Illustration of a flag with a checkmark": CompleteIllustration,
  "Illustration of an envelope": AccountIllustration,
  "Illustration of a letter and an envelope": LettersIllustration,
  "Illustration of a phone with a text message": TextsIllustration,
  "Illustration of a shield with a clock": TrialIllustration,
  "Illustration of a notification bell": NotificationsIllustration,
  "Illustration of a checkmark in a circle": DoneIllustration,
};

describe("wizard illustrations render", () => {
  it("covers all 12 illustrations in the registry", () => {
    expect(WIZARD_ILLUSTRATIONS).toHaveLength(12);
    for (const entry of WIZARD_ILLUSTRATIONS) {
      expect(COMPONENTS[entry.label], `component for ${entry.name}`).toBeDefined();
    }
  });

  for (const entry of WIZARD_ILLUSTRATIONS) {
    it(`${entry.name} renders an SVG with its aria-label`, () => {
      const markup = render(createElement(COMPONENTS[entry.label]));
      expect(markup).toContain("<svg");
      expect(markup).toContain(`aria-label="${entry.label}"`);
      expect(markup).toContain('role="img"');
      // Same family as the Documents-step art: 200x120 viewBox.
      expect(markup).toContain('viewBox="0 0 200 120"');
    });
  }

  it("uses only the shared palette — no photos, no external assets, no promises", () => {
    const illustrations = src("lib/onboarding/illustrations.tsx");
    expect(illustrations).not.toMatch(/<img/i);
    expect(illustrations).not.toMatch(/https?:\/\//);
    expect(illustrations).not.toMatch(/guarantee/i);
    expect(illustrations).not.toMatch(/<image/i);
    // No SSN-shaped value and no real-person naming anywhere.
    expect(illustrations).not.toMatch(/\d{3}-\d{2}-\d{4}/);
    // Every fill/stroke colour is one of the shared family hexes.
    const colours = new Set(
      [...illustrations.matchAll(/#[0-9a-fA-F]{6}/g)].map((m) => m[0].toLowerCase()),
    );
    // The token pinks/graphite (#FF3CAC / #1E1E28), not the drifted
    // #ff2d78 / #1f2432 (G-§1.4, P2).
    const family = new Set(["#ff3cac", "#1e1e28", "#d5d9e2", "#8a90a0", "#c6cad6", "#f4f6fa", "#ffffff"]);
    for (const c of colours) {
      expect(family.has(c), `colour ${c} is in the shared family`).toBe(true);
    }
  });
});

describe("WizardStepIllustration maps the core steps", () => {
  const expected: Record<Exclude<StepId, "documents">, string> = {
    welcome: "Illustration of a shield with a checkmark",
    goals: "Illustration of a target with an arrow",
    process: "Illustration of three steps in a row",
    portal: "Illustration of a dashboard",
    timeline: "Illustration of a calendar",
    complete: "Illustration of a flag with a checkmark",
  };
  for (const [step, label] of Object.entries(expected)) {
    it(`${step} renders its illustration`, () => {
      const markup = render(createElement(WizardStepIllustration, { step: step as StepId }));
      expect(markup).toContain(`aria-label="${label}"`);
    });
  }
  it("documents renders nothing — its two identity illustrations stay", () => {
    expect(render(createElement(WizardStepIllustration, { step: "documents" }))).toBe("");
  });
});

describe("wizard page wires one illustration per screen", () => {
  const page = src("app/onboarding/page.tsx");

  it("imports the illustrations module and the done-screen timeline", () => {
    // 2026-11-22: the flat SVGs are replaced on screen by 3D renders.
    expect(page).toContain("@/lib/onboarding/renders");
    expect(page).toContain("DisputeProcessTimeline");
    expect(page).toContain("@/lib/marketing/infographics");
  });

  it("core steps render the per-step illustration under the headline", () => {
    expect(page).toContain("<WizardStepRender step={step} />");
    // Placed after the step headline, before the avatar button.
    const headline = page.indexOf("{rendered.headline}");
    const illustration = page.indexOf("<WizardStepRender step={step} />");
    const avatar = page.indexOf("Listen to this step");
    expect(headline).toBeGreaterThan(-1);
    expect(illustration).toBeGreaterThan(headline);
    expect(avatar).toBeGreaterThan(illustration);
  });

  /** Each post-core / landing screen shows its illustration after its heading. */
  const screens: Array<[string, string]> = [
    ["Create your account", '<StepRender name="account"'],
    ["Put your name on your letters", '<StepRender name="letters" />'],
    ["Never miss an update on your credit.", '<StepRender name="texts" />'],
    ["Try free for 3 days.", '<StepRender name="trial" />'],
    ["Don&apos;t miss your credit report updates.", '<StepRender name="notifications" />'],
    ["You&apos;re all set.", '<StepRender name="done" />'],
  ];
  for (const [heading, usage] of screens) {
    it(`${heading} screen shows ${usage}`, () => {
      const h = page.indexOf(heading);
      const u = page.indexOf(usage);
      expect(h, `heading "${heading}"`).toBeGreaterThan(-1);
      expect(u, usage).toBeGreaterThan(-1);
      expect(u, `${usage} follows its heading`).toBeGreaterThan(h);
    });
  }

  it("done screen reuses the 7-step dispute timeline strip", () => {
    const done = page.indexOf("You&apos;re all set.");
    const strip = page.indexOf("<DisputeProcessTimeline />");
    expect(strip).toBeGreaterThan(done);
  });

  it("documents step shows the 3D license and utility bill renders", () => {
    expect(page).toContain("function DriversLicenseIllustration()");
    expect(page).toContain("function UtilityBillIllustration()");
    expect(page).toContain("<DriversLicenseIllustration />");
    expect(page).toContain("<UtilityBillIllustration />");
    expect(page).toContain('<StepRender name="license" small />');
    expect(page).toContain('<StepRender name="utility" small />');
  });

  it("adds no capture attribute, no new external assets, no guarantee copy", () => {
    expect(page).not.toMatch(/capture\s*=/);
    // Only the site's own 3D renders (/brand/*.webp) — never an external image.
    for (const m of page.matchAll(/<img[\s\S]*?src="([^"]+)"/gi)) {
      expect(m[1]).toMatch(/^\/brand\/[a-z0-9-]+\.webp$/);
    }
    expect(page).not.toMatch(/https?:\/\//);
    // The only "guarantee" wording is the pre-existing footer
    // disclaimer ("No guarantee of deletion, score change, or any
    // outcome") — no new promise copy was added.
    const matches = page.match(/guarantee/gi) ?? [];
    expect(matches).toHaveLength(1);
    expect(page).toMatch(/No guarantee of deletion, score\s+change, or any outcome/);
  });
});


describe("3D renders replace the flat drawings (2026-11-22)", () => {
  it("every render file exists and has alt text", async () => {
    const { STEP_RENDERS } = await import("@/lib/onboarding/renders");
    for (const [name, r] of Object.entries(STEP_RENDERS)) {
      expect(fs.existsSync(path.resolve(__dirname, "..", "public" + r.src)), name).toBe(true);
      expect(r.alt.length, name).toBeGreaterThan(10);
    }
  });
});
