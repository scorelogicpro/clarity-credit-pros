import type { Metadata } from "next";
import { ArticleShell, Section } from "@/lib/learn/ArticleShell";
import { learnArticle } from "@/lib/learn/articles";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

const ARTICLE = learnArticle("/learn/what-is-credit-enforcement");

export const metadata: Metadata = publicPageMetadata(ARTICLE.title, ARTICLE.description, ARTICLE.path, "article");

export default function WhatIsCreditEnforcementPage() {
  return (
    <ArticleShell
      article={ARTICLE}
      h1={<h1 className="sr-only">{ARTICLE.title}</h1>}
      lead="Credit enforcement is the practice of holding credit bureaus and furnishers to the accuracy duties federal law already puts on them, with evidence, specific disputes and tracked deadlines."
    >
      <Section title="Accuracy is a legal duty">
        <p>
          {"Credit bureaus must follow reasonable procedures to assure maximum possible accuracy of what they report (15 U.S.C. § 1681e(b)). Companies that report to them must not send information they know or have reasonable cause to believe is inaccurate, and must correct what they find is wrong (§ 1681s-2(a)(1)-(2)). When you dispute, both have to investigate, on a clock (§ 1681i; § 1681s-2(b))."}
        </p>
        <p>
          {"Credit enforcement means using those rights deliberately: finding the specific reporting that falls short, proving it, and following each dispute through every deadline. "}
          <a className="text-neon underline" href="/learn/fcra-dispute-rights">{"Your FCRA dispute rights"}</a>
          {" sets out each duty and deadline."}
        </p>
      </Section>

      <Section title="What it is not">
        <p>
          {"It isn't a way to remove accurate, timely information. A late payment you really made can be reported for up to seven years (§ 1681c(a)(5)), and no dispute changes that. It isn't a score boost or a new credit identity, and it doesn't involve disputing everything in the hope that something falls off."}
        </p>
      </Section>

      <Section title="The four steps">
        <ol className="list-decimal space-y-2 pl-6">
          <li>
            {"Audit all three reports, line by line. "}
            <a className="text-neon underline" href="/learn/how-to-audit-a-credit-report">{"How to audit your credit report"}</a>
          </li>
          <li>
            {"Identify what's inaccurate or incomplete, and why. "}
            <a className="text-neon underline" href="/learn/identify-credit-reporting-errors">{"How to identify credit reporting errors"}</a>
          </li>
          <li>
            {"Document each error and dispute it specifically. "}
            <a className="text-neon underline" href="/learn/document-credit-report-errors">{"How to document credit report errors"}</a>
          </li>
          <li>
            {"Track every deadline and response, and escalate when a duty isn't met. "}
            <a className="text-neon underline" href="/learn/review-credit-bureau-responses">{"How to review a credit bureau's dispute results"}</a>
          </li>
        </ol>
      </Section>

      <Section title="Why the details matter">
        <p>
          {"Most reporting runs through standardized Metro 2 fields and automated dispute systems. A dispute that names the exact field, cites the rule it breaks and encloses proof gives the bureau and the furnisher something concrete to investigate. "}
          <a className="text-neon underline" href="/learn/metro-2-credit-reporting">{"Metro 2 credit reporting, explained"}</a>
          {" and the "}
          <a className="text-neon underline" href="/learn/glossary">{"credit reporting glossary"}</a>
          {" cover the vocabulary."}
        </p>
      </Section>

      <Section title="Doing it yourself or with software">
        <p>
          {"You can do every step on your own for free. Software can do the reading, drafting and deadline tracking while you make the decisions. "}
          <a className="text-neon underline" href="/learn/how-self-service-dispute-software-works">{"How self-service credit dispute software works"}</a>
          {" explains what that looks like and what to check before you use one."}
        </p>
      </Section>
    </ArticleShell>
  );
}
