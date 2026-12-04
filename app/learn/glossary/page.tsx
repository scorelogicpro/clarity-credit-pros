import type { Metadata } from "next";
import { appBaseUrl } from "@/lib/email/template";
import { ArticleShell } from "@/lib/learn/ArticleShell";
import { learnArticle } from "@/lib/learn/articles";
import { GLOSSARY } from "@/lib/learn/glossary";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

const ARTICLE = learnArticle("/learn/glossary");

export const metadata: Metadata = publicPageMetadata(ARTICLE.title, ARTICLE.description, ARTICLE.path, "article");

function slug(term: string): string {
  return term.toLowerCase().replace(/\(.*?\)/g, "").trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

export default function GlossaryPage() {
  const base = appBaseUrl();
  const termSetLd = {
    "@context": "https://schema.org",
    "@type": "DefinedTermSet",
    name: ARTICLE.title,
    url: `${base}${ARTICLE.path}`,
    hasDefinedTerm: GLOSSARY.map((t) => ({
      "@type": "DefinedTerm",
      name: t.term,
      description: t.definition,
      url: `${base}${ARTICLE.path}#${slug(t.term)}`,
    })),
  };
  const letters = Array.from(new Set(GLOSSARY.map((t) => t.term[0].toUpperCase())));

  return (
    <ArticleShell
      article={ARTICLE}
      h1={<h1 className="sr-only">{ARTICLE.title}</h1>}
      lead="The terms on your credit report, in Metro 2 files and in the Fair Credit Reporting Act, defined in plain English with the section of law behind each one."
      extraLd={[termSetLd]}
    >
      <nav aria-label="Glossary letters" className="mt-6 flex flex-wrap gap-3 text-sm">
        {letters.map((l) => (
          <a key={l} className="text-neon underline" href={`#letter-${l}`}>{l}</a>
        ))}
      </nav>
      <dl className="mt-6 space-y-5">
        {GLOSSARY.map((t, i) => {
          const first = i === 0 || GLOSSARY[i - 1].term[0].toUpperCase() !== t.term[0].toUpperCase();
          return (
            <div key={t.term} id={slug(t.term)}>
              {first && <span id={`letter-${t.term[0].toUpperCase()}`} />}
              <dt className="text-lg font-semibold">{t.term}</dt>
              <dd className="mt-1 text-chrome">{t.definition}</dd>
            </div>
          );
        })}
      </dl>
      <p className="mt-8 text-chrome">
        {"See these terms in use in "}
        <a className="text-neon underline" href="/learn/metro-2-credit-reporting">{"Metro 2 credit reporting, explained"}</a>
        {" and "}
        <a className="text-neon underline" href="/learn/compare-three-credit-reports">{"how to compare your three credit reports"}</a>
        {"."}
      </p>
    </ArticleShell>
  );
}
