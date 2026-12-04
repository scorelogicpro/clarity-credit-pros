import type { Metadata } from "next";

/**
 * Per-route titles and descriptions (SEO audit P1-1, 2026-11-25).
 * Every public page carries its own title and description; app pages
 * (signed-in tools that render an empty shell for visitors) carry a
 * title and are kept out of search (P1-2).
 *
 * SEO audit P2-6/P2-7 (2026-11-28): every public page also carries a
 * self-referencing canonical plus Open Graph and Twitter tags with the
 * shared 1200x630 preview image. URLs are relative and resolve against
 * metadataBase in app/layout.tsx.
 */
export const BRAND = "Clarity Credit Pros";

export const OG_IMAGE = {
  url: "/media/og-landing.jpg",
  width: 1200,
  height: 630,
  alt: "Three credit reports compared field by field in the Clarity Credit Pros analysis view",
} as const;

export function publicPageMetadata(
  title: string,
  description: string,
  path: string,
  type: "website" | "article" = "website",
): Metadata {
  const full = `${title} | ${BRAND}`;
  return {
    title: full,
    description,
    alternates: { canonical: path },
    openGraph: {
      type,
      url: path,
      siteName: BRAND,
      title: full,
      description,
      images: [OG_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      title: full,
      description,
      images: [OG_IMAGE.url],
    },
  };
}

export function appPageMetadata(title: string): Metadata {
  return {
    title: `${title} | ${BRAND}`,
    robots: { index: false, follow: false },
  };
}
