import type { MetadataRoute } from "next";
import { appBaseUrl } from "@/lib/email/template";


const BASE = appBaseUrl();

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/ingest/", "/command-center", "/documents", "/tracking", "/audit", "/freeze", "/consents-settings", "/messages", "/game-plan", "/staff", "/onboarding", "/sign-in", "/identity-protection", "/regulatory", "/status"],
    },
    sitemap: `${BASE}/sitemap.xml`,
  };
}
