import type { Metadata } from "next";
import { OG_IMAGE } from "@/lib/marketing/route-metadata";
import "@/lib/landing/landing.css";
// Self-hosted brand fonts (no render-blocking third-party request).
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource/space-grotesk/latin-500.css";
import "@fontsource/space-grotesk/latin-600.css";
import "./globals.css";
import "./motion.css";
import "./theme-dark.css";
import ConsumerNav from "./components/ConsumerNav";
import { appBaseUrl } from "@/lib/email/template";
import JourneyBar from "./components/JourneyBar";
import SignedOutGate from "./components/SignedOutGate";
import { SiteChromeBottom, SiteChromeTop } from "./components/SiteChrome";
import PageHero from "./components/PageHero";
import Analytics from "./components/Analytics";
import MotionLayer from "./components/MotionLayer";

export const metadata: Metadata = {
  // Absolute canonical and Open Graph URLs on every page.
  metadataBase: new URL(appBaseUrl()),
  title: "Clarity Credit Pros | AI Credit Report Audit & Disputes",
  description:
    "AI-powered Metro 2 and FCRA compliance analysis for Experian, Equifax, and TransUnion reports. Free scan, findings per account, dispute letters you approve.",
  // Default share preview for any page that sets none of its own (P2-7).
  openGraph: { type: "website", siteName: "Clarity Credit Pros", images: [OG_IMAGE] },
  twitter: { card: "summary_large_image", images: [OG_IMAGE.url] },
};

// SEO audit P3-16 (2026-11-28): static HTML revalidates hourly instead
// of carrying a 1-year s-maxage, so metadata and copy fixes reach any
// shared cache within the hour of a deploy.
export const revalidate = 3600;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preload" href="/fonts/space-grotesk-latin-700-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/inter-latin-400-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/inter-latin-600-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body className="ce-site min-h-screen text-graphite antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 glass-btn px-4 py-2 text-sm"
        >
          Skip to main content
        </a>
        <SiteChromeTop />
        <ConsumerNav />
        <SignedOutGate />
        <JourneyBar />
        <PageHero />
        <div id="page-content">{children}</div>
        <SiteChromeBottom />
        <Analytics />
        <MotionLayer />
      </body>
    </html>
  );
}
