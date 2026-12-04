/** Every page carries the home page's hero, with its own 3D render. */
import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { PAGE_HEROES } from "@/lib/landing/page-heroes";

const root = path.resolve(__dirname, "..");

describe("home-style hero on every page", () => {
  it("covers every consumer and marketing page", () => {
    for (const route of ["/command-center", "/onboarding", "/audit", "/game-plan", "/tracking", "/freeze", "/identity-protection",
      "/regulatory", "/documents", "/messages", "/consents-settings", "/pricing", "/how-it-works", "/faq", "/terms", "/privacy", "/cancellation", "/status", "/resources/credit-report-audit-checklist", "/about", "/contact"]) {
      expect(PAGE_HEROES[route], route).toBeTruthy();
      expect(fs.existsSync(path.join(root, "app", route.slice(1), "page.tsx")), route).toBe(true);
    }
  });

  it("every hero image exists in public/brand", () => {
    for (const [route, hero] of Object.entries(PAGE_HEROES)) {
      expect(fs.existsSync(path.join(root, "public", hero.image)), `${route} → ${hero.image}`).toBe(true);
    }
  });

  it("the layout mounts the hero above the page content", () => {
    const layout = fs.readFileSync(path.join(root, "app/layout.tsx"), "utf-8");
    expect(layout.indexOf("<PageHero />")).toBeLessThan(layout.indexOf('<div id="page-content">'));
  });

  it("one visible title per page: the page's own h1 is screen-reader only", () => {
    for (const route of Object.keys(PAGE_HEROES).filter((r) => r !== "/onboarding")) {
      const src = fs.readFileSync(path.join(root, "app", route.slice(1), "page.tsx"), "utf-8");
      expect(src, route).toMatch(/<h1 className="sr-only">/);
    }
  });
});
