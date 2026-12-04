import type { MetadataRoute } from "next";
import { appBaseUrl } from "@/lib/email/template";
import { PAGE_LASTMOD } from "@/lib/seo/page-dates";

const BASE = appBaseUrl();

export default function sitemap(): MetadataRoute.Sitemap {
  return Object.entries(PAGE_LASTMOD).map(([path, date]) => ({
    url: `${BASE}${path}`,
    lastModified: date,
    changeFrequency: path === "" ? "weekly" : "monthly",
    priority: path === "" ? 1 : path === "/pricing" || path === "/how-it-works" ? 0.8 : 0.5,
  }));
}
