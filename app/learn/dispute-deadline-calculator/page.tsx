import type { Metadata } from "next";
import { ArticleShell, Section } from "@/lib/learn/ArticleShell";
import { learnArticle } from "@/lib/learn/articles";
import DeadlineCalculator from "@/lib/learn/DeadlineCalculator";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

const ARTICLE = learnArticle("/learn/dispute-deadline-calculator");

export const metadata: Metadata = publicPageMetadata(ARTICLE.title, ARTICLE.description, ARTICLE.path, "article");

export default function DisputeDeadlineCalculatorPage() {
  return (
    <ArticleShell
      article={ARTICLE}
      h1={<h1 className="sr-only">{ARTICLE.title}</h1>}
      lead="Every FCRA dispute deadline runs from the day the bureau received your dispute. Enter that date to see when the bureau has to notify the furnisher, finish its reinvestigation and send you the results."
    >
      <DeadlineCalculator />

      <Section title="Which date to enter">
        <p>
          {"Use the delivery date on your certified mail tracking, or the date a bureau confirms an online dispute. The clock runs from receipt, not from when you mailed it (15 U.S.C. § 1681i(a)(1)(A)). "}
          <a className="text-neon underline" href="/learn/document-credit-report-errors">{"How to document credit report errors"}</a>
          {" explains how to keep that record."}
        </p>
      </Section>

      <Section title="30 days or 45">
        <p>
          {"Thirty days is the standard period. It becomes 45 days when you dispute after receiving your free annual report under § 1681j(a) (§ 1681j(a)(3)). On a standard dispute, the bureau can take up to 15 more days if you send it additional relevant information during the 30 days, unless it has already found the item inaccurate or unverifiable within the 30 days (§ 1681i(a)(1)(B)-(C))."}
        </p>
      </Section>

      <Section title="How the dates are counted">
        <p>
          {"The 30-day and 45-day periods are calendar days. The five-day notice periods are business days; the calculator skips Saturdays and Sundays but doesn't remove federal holidays, so add a day for each holiday in the period. A dispute sent directly to a furnisher runs on the same periods (12 C.F.R. § 1022.43(e))."}
        </p>
      </Section>

      <Section title="When a deadline passes">
        <p>
          {"If a bureau doesn't finish its reinvestigation in time, it has to delete the disputed item or modify it (§ 1681i(a)(1)(A), (a)(5)(A)). Save the tracking record and the date the results arrived. "}
          <a className="text-neon underline" href="/learn/fcra-dispute-rights">{"Your FCRA dispute rights"}</a>
          {" covers what you can do when a duty isn't met, and "}
          <a className="text-neon underline" href="/learn/review-credit-bureau-responses">{"how to review a credit bureau's dispute results"}</a>
          {" covers the letter itself."}
        </p>
      </Section>
    </ArticleShell>
  );
}
