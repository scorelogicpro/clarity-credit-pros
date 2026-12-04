import { LEARN_ARTICLES, LEARN_HUB } from "@/lib/learn/articles";

/**
 * Real last-modified dates for the sitemap (SEO audit P3-15,
 * 2026-11-28). Each date is the last commit that changed what the page
 * shows (its page file or the shared copy it renders), not the build
 * time. Update the date when a page's visible content changes.
 */
export const PAGE_LASTMOD: Record<string, string> = {
  "": "2026-11-26",
  "/how-it-works": "2026-11-26",
  "/pricing": "2026-11-26",
  "/faq": "2026-11-26",
  "/about": "2026-11-26",
  "/contact": "2026-11-26",
  "/privacy": "2026-11-26",
  "/terms": "2026-11-26",
  "/cancellation": "2026-11-25",
  "/resources/credit-report-audit-checklist": "2026-11-25",
  // /learn library: dates come from lib/learn/articles.ts.
  [LEARN_HUB.path]: LEARN_HUB.updated,
  ...Object.fromEntries(LEARN_ARTICLES.map((a) => [a.path, a.updated])),
};
