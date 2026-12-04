/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // PostHog reverse proxy: analytics go to /ingest on our own origin.
  skipTrailingSlashRedirect: true,
  // The campaign page merged into the landing page; query strings
  // (UTMs, ce_r) carry through the redirect.
  async redirects() {
    return [{ source: "/start", destination: "/", permanent: true }];
  },
  async rewrites() {
    const eu = process.env.NEXT_PUBLIC_POSTHOG_REGION === "eu";
    const host = eu ? "eu.i.posthog.com" : "us.i.posthog.com";
    const assets = eu ? "eu-assets.i.posthog.com" : "us-assets.i.posthog.com";
    return [
      { source: "/ingest/static/:path*", destination: `https://${assets}/static/:path*` },
      { source: "/ingest/array/:path*", destination: `https://${assets}/array/:path*` },
      { source: "/ingest/:path*", destination: `https://${host}/:path*` },
    ];
  },
  // No secrets, keys, or full identifiers are ever sent to the browser.
  // Server-only integrations (Supabase / Stripe / LetterStream / Anthropic)
  // are Awaiting Integration in Session 0; see lib/integrations/status.ts.
};

export default nextConfig;
