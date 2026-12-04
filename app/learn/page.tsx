import type { Metadata } from "next";
import { appBaseUrl } from "@/lib/email/template";
import { LEARN_ARTICLES, LEARN_HUB } from "@/lib/learn/articles";
import { MarketingFooter, MarketingHeader } from "@/lib/marketing/components";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";
import { JsonLd } from "@/lib/seo/json-ld";

export const metadata: Metadata = publicPageMetadata(LEARN_HUB.title, LEARN_HUB.description, LEARN_HUB.path);

export default function LearnHubPage() {
  const base = appBaseUrl();
  const listLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: LEARN_HUB.title,
    description: LEARN_HUB.description,
    url: `${base}${LEARN_HUB.path}`,
    hasPart: LEARN_ARTICLES.map((a) => ({ "@type": "Article", headline: a.title, url: `${base}${a.path}` })),
  };
  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-3xl px-6 py-12">
        <div className="glass-panel p-6 sm:p-8">
          <h1 className="sr-only">{LEARN_HUB.title}</h1>
          <p className="text-lg text-chrome">{LEARN_HUB.description}</p>
          <ul className="mt-8 space-y-6">
            {LEARN_ARTICLES.map((a) => (
              <li key={a.path}>
                <h2 className="text-xl font-semibold">
                  <a className="text-neon underline" href={a.path}>{a.title}</a>
                </h2>
                <p className="mt-1 text-chrome">{a.description}</p>
              </li>
            ))}
            <li>
              <h2 className="text-xl font-semibold">
                <a className="text-neon underline" href="/resources/credit-report-audit-checklist">
                  {"Three-bureau credit report audit checklist"}
                </a>
              </h2>
              <p className="mt-1 text-chrome">
                {"A free, printable checklist for comparing your Experian, Equifax and TransUnion reports line by line, with a findings log."}
              </p>
            </li>
          </ul>
          <p className="mt-10 text-chrome">
            {"Want the audit done for you? "}
            <a className="text-neon underline" href="/how-it-works">{"See how Clarity Credit Pros audits all three reports"}</a>
            {"."}
          </p>
        </div>
      </main>
      <MarketingFooter />
      <JsonLd data={listLd} />
    </>
  );
}
