import type { ReactNode } from "react";
import { appBaseUrl } from "@/lib/email/template";
import { MarketingFooter, MarketingHeader } from "@/lib/marketing/components";
import { JsonLd } from "@/lib/seo/json-ld";
import { LEARN_ARTICLES, LEARN_HUB, type LearnArticle } from "./articles";
import { SHORT_VERSIONS } from "./short-versions";

/**
 * Shared frame for every /learn article: breadcrumb, the page's H1
 * (screen-reader only, like every page with a PageHero entry),
 * the article body, related reading, the product call to action, and
 * Article + BreadcrumbList JSON-LD that mirror the visible copy.
 *
 * Internal linking (content plan): every article links to the hub, at
 * least one sibling, and a commercial page with descriptive anchors.
 */
export function ArticleShell({
  article,
  h1,
  lead,
  children,
  extraLd = [],
}: {
  article: LearnArticle;
  h1: ReactNode;
  lead: string;
  children: ReactNode;
  extraLd?: object[];
}) {
  const base = appBaseUrl();
  const short = SHORT_VERSIONS[article.path];
  // Keep reading: the next four articles in library order, wrapping round.
  const at = LEARN_ARTICLES.findIndex((a) => a.path === article.path);
  const siblings = [1, 2, 3, 4].map((n) => LEARN_ARTICLES[(at + n) % LEARN_ARTICLES.length]).filter((a) => a.path !== article.path);
  const articleLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description: article.description,
    dateModified: article.updated,
    datePublished: article.updated,
    mainEntityOfPage: `${base}${article.path}`,
    image: `${base}/media/og-landing.jpg`,
    author: { "@type": "Organization", name: "Clarity Credit Pros", url: base },
    publisher: { "@type": "Organization", name: "Clarity Credit Pros", logo: { "@type": "ImageObject", url: `${base}/icon.png` } },
  };
  const crumbsLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${base}/` },
      { "@type": "ListItem", position: 2, name: "Learn", item: `${base}${LEARN_HUB.path}` },
      { "@type": "ListItem", position: 3, name: article.title, item: `${base}${article.path}` },
    ],
  };

  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-3xl px-6 py-12">
        <nav aria-label="Breadcrumb" className="text-sm text-chrome">
          <a className="underline" href="/">{"Home"}</a>
          {" / "}
          <a className="underline" href={LEARN_HUB.path}>{"Learn"}</a>
          {" / "}
          <span aria-current="page">{article.label}</span>
        </nav>
        <article className="glass-panel mt-4 p-6 sm:p-8">
          {/* The PageHero shows the visible title (aria-hidden); each page passes its own sr-only H1. */}
          {h1}
          <p className="text-lg text-chrome">{lead}</p>
          <p className="mt-2 text-xs text-chrome">
            {"Updated "}
            <time dateTime={article.updated}>{formatDate(article.updated)}</time>
          </p>
          {short ? (
            <aside aria-label="The short version" className="mt-6 rounded-lg border border-chrome/40 p-4">
              <p className="text-sm font-semibold">{`The short version (from our “${short.reel}” explainer)`}</p>
              <p className="mt-2 text-chrome">{short.text}</p>
            </aside>
          ) : null}
          {children}

          <section className="mt-10">
            <h2 className="text-2xl font-semibold">{"Keep reading"}</h2>
            <ul className="mt-3 list-disc space-y-1 pl-6">
              {siblings.map((s) => (
                <li key={s.path}>
                  <a className="text-neon underline" href={s.path}>{s.label}</a>
                </li>
              ))}
              <li>
                <a className="text-neon underline" href="/resources/credit-report-audit-checklist">
                  {"Free three-bureau credit report audit checklist"}
                </a>
              </li>
              <li>
                <a className="text-neon underline" href={LEARN_HUB.path}>{"All credit reporting guides"}</a>
              </li>
            </ul>
          </section>

          <section className="mt-10">
            <h2 className="text-2xl font-semibold">{"Have the audit done for you"}</h2>
            <p className="mt-2 text-chrome">
              {"Clarity Credit Pros reads your Experian, Equifax and TransUnion reports, checks each account for Metro 2 and FCRA reporting issues, and drafts dispute letters you approve. See "}
              <a className="text-neon underline" href="/how-it-works">{"how the three-bureau audit works"}</a>
              {" or compare "}
              <a className="text-neon underline" href="/pricing">{"Clarity Credit Pros plans and pricing"}</a>
              {"."}
            </p>
          </section>
        </article>
      </main>
      <MarketingFooter />
      <JsonLd data={[articleLd, crumbsLd, ...extraLd]} />
    </>
  );
}

/** Section heading + body, so article pages stay readable. */
export function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="mt-8">
      <h2 className="text-2xl font-semibold">{title}</h2>
      <div className="mt-2 space-y-3 text-chrome">{children}</div>
    </section>
  );
}

function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${months[m - 1]} ${d}, ${y}`;
}
