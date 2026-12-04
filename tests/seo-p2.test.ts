/**
 * SEO audit P2/P3 (2026-11-28): canonicals, Open Graph/Twitter tags,
 * sitemap lastmod, HTML revalidation and JSON-LD.
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { publicPageMetadata, OG_IMAGE } from "@/lib/marketing/route-metadata";
import { PAGE_LASTMOD } from "@/lib/seo/page-dates";
import { faqPageLd } from "@/lib/seo/json-ld";
import { FAQ_ITEMS } from "@/lib/marketing/content";
import sitemap from "@/app/sitemap";

const read = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

describe("public page metadata", () => {
  it("carries a self-referencing canonical, OG and Twitter tags with the 1200x630 image", () => {
    const m = publicPageMetadata("Pricing", "Desc", "/pricing");
    expect(m.alternates?.canonical).toBe("/pricing");
    expect(m.openGraph).toMatchObject({ url: "/pricing", siteName: "Clarity Credit Pros", title: "Pricing | Clarity Credit Pros" });
    expect((m.openGraph as { images: unknown[] }).images).toEqual([OG_IMAGE]);
    expect(OG_IMAGE.width).toBe(1200);
    expect(OG_IMAGE.height).toBe(630);
    expect(m.twitter).toMatchObject({ card: "summary_large_image" });
  });

  it.each([
    ["about", "/about"], ["contact", "/contact"], ["terms", "/terms"], ["privacy", "/privacy"],
    ["how-it-works", "/how-it-works"], ["pricing", "/pricing"], ["faq", "/faq"], ["cancellation", "/cancellation"],
  ])("app/%s passes its own path as the canonical", (dir, p) => {
    expect(read(`app/${dir}/page.tsx`)).toContain(`"${p}",\n);`);
  });

  it("the OG image file is in public/", () => {
    expect(fs.existsSync(path.join(__dirname, "..", "public", OG_IMAGE.url))).toBe(true);
  });
});

describe("sitemap", () => {
  it("uses per-page dates, not the build time", () => {
    const entries = sitemap();
    expect(entries.length).toBe(Object.keys(PAGE_LASTMOD).length);
    for (const e of entries) expect(String(e.lastModified)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(read("app/sitemap.ts")).not.toContain("new Date()");
  });
});

describe("caching and structured data", () => {
  it("root layout revalidates hourly", () => {
    expect(read("app/layout.tsx")).toContain("export const revalidate = 3600;");
  });

  it("FAQPage mirrors the visible FAQ list on /faq and /pricing", () => {
    const ld = faqPageLd();
    expect(ld.mainEntity).toHaveLength(FAQ_ITEMS.length);
    expect(ld.mainEntity[0].name).toBe(FAQ_ITEMS[0].question);
    for (const f of ["app/faq/page.tsx", "app/pricing/page.tsx"]) expect(read(f)).toContain("<JsonLd data={faqPageLd()} />");
  });

  it("home carries Organization, WebSite, SoftwareApplication and FAQPage", () => {
    const home = read("app/page.tsx");
    for (const t of ["Organization", "WebSite", "SoftwareApplication", "FAQPage"]) expect(home).toContain(`"@type": "${t}"`);
  });
});
