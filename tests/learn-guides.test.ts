/** /learn library (content plan clusters 5, 9, 13; drafted 2026-11-28). */
import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { LEARN_ARTICLES, LEARN_HUB } from "@/lib/learn/articles";
import { GLOSSARY } from "@/lib/learn/glossary";
import { PAGE_HEROES } from "@/lib/landing/page-heroes";
import { PAGE_LASTMOD } from "@/lib/seo/page-dates";
import { SHORT_VERSIONS } from "@/lib/learn/short-versions";
import { addBusinessDays, disputeDates } from "@/lib/learn/deadlines";

const root = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf-8");
const ROUTES = [LEARN_HUB.path, ...LEARN_ARTICLES.map((a) => a.path)];

describe("/learn library", () => {
  it("every route has a page file, a hero and a real sitemap date", () => {
    for (const route of ROUTES) {
      expect(fs.existsSync(path.join(root, "app", route.slice(1), "page.tsx")), route).toBe(true);
      expect(PAGE_HEROES[route], route).toBeTruthy();
      expect(PAGE_LASTMOD[route], route).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("each article sets its own canonical through publicPageMetadata as an article", () => {
    for (const a of LEARN_ARTICLES) {
      const src = read(`app${a.path}/page.tsx`);
      expect(src, a.path).toMatch(/publicPageMetadata\(ARTICLE\.title, ARTICLE\.description, ARTICLE\.path, "article"\)/);
      expect(src, a.path).toContain(`learnArticle("${a.path}")`);
    }
  });

  it("each article links to a sibling, the hub and a commercial page (content plan linking rules)", () => {
    const shell = read("lib/learn/ArticleShell.tsx");
    expect(shell).toContain("LEARN_HUB.path");
    expect(shell).toContain('href="/pricing"');
    expect(shell).toContain('href="/how-it-works"');
    for (const a of LEARN_ARTICLES) {
      const src = read(`app${a.path}/page.tsx`);
      const siblings = LEARN_ARTICLES.filter((s) => s.path !== a.path).map((s) => s.path);
      expect(siblings.some((s) => src.includes(`href="${s}"`)), a.path).toBe(true);
    }
  });

  it("the footer has a Learn column with the hub, the glossary and the checklist", () => {
    const footer = read("lib/landing/SiteFooter.tsx");
    expect(footer).toContain('aria-label="Learn"');
    for (const href of ["/learn", "/learn/glossary", "/learn/compare-three-credit-reports", "/learn/metro-2-credit-reporting", "/resources/credit-report-audit-checklist"]) {
      expect(footer).toContain(`href="${href}"`);
    }
  });

  it("the copy keeps to the content guardrails", () => {
    const all = [...LEARN_ARTICLES.map((a) => read(`app${a.path}/page.tsx`)), read("lib/learn/glossary.ts"), read("app/learn/page.tsx")].join("\n");
    expect(all).not.toMatch(/guarantee|boost your score|raise your score|increase your score|will be (removed|deleted)/i);
    expect(all).not.toMatch(/\d+(\.\d+)?\s?%/);
    expect(all).toMatch(/§ 1681i/);
    expect(all).toMatch(/§ 1681s-2/);
    expect(all).toMatch(/§ 1681e\(b\)/);
    expect(all).toMatch(/§ 1681c/);
  });

  it("every short version belongs to a real article and makes no promise", () => {
    const paths = new Set(LEARN_ARTICLES.map((a) => a.path));
    for (const [p, v] of Object.entries(SHORT_VERSIONS)) {
      expect(paths.has(p), p).toBe(true);
      // The one allowed use of the word is the narration's own disclaimer.
      const text = v.text.replace("No outcome is guaranteed.", "");
      expect(text, p).not.toMatch(/guarantee|boost your score|raise your score|increase your score|will be (removed|deleted)|CreditEnforcement\.app/i);
    }
  });

  it("the deadline calculator counts calendar and business days the way the statute does", () => {
    // Friday 2026-12-04: 5 business days is Friday 2026-12-11.
    expect(addBusinessDays("2026-12-04", 5)).toBe("2026-12-11");
    const d = disputeDates("2026-12-04", 30);
    expect(d.investigationDue).toBe("2027-01-03");
    expect(d.extendedDue).toBe("2027-01-18");
    expect(d.furnisherNotice).toBe("2026-12-11");
    // Sunday 2027-01-03 + 5 business days = Friday 2027-01-08.
    expect(d.resultsDue).toBe("2027-01-08");
    const annual = disputeDates("2026-12-04", 45);
    expect(annual.investigationDue).toBe("2027-01-18");
    expect(annual.extendedDue).toBeNull();
  });

  it("the glossary is alphabetical and every term has a definition", () => {
    const names = GLOSSARY.map((t) => t.term.toLowerCase().replace(/[^a-z0-9 ]/g, ""));
    expect(names).toEqual([...names].sort((x, y) => x.localeCompare(y)));
    for (const t of GLOSSARY) expect(t.definition.length, t.term).toBeGreaterThan(40);
  });
});
