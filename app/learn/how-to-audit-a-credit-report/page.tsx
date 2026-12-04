import type { Metadata } from "next";
import { ArticleShell, Section } from "@/lib/learn/ArticleShell";
import { learnArticle } from "@/lib/learn/articles";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

const ARTICLE = learnArticle("/learn/how-to-audit-a-credit-report");

export const metadata: Metadata = publicPageMetadata(ARTICLE.title, ARTICLE.description, ARTICLE.path, "article");

export default function HowToAuditACreditReportPage() {
  return (
    <ArticleShell
      article={ARTICLE}
      h1={<h1 className="sr-only">{ARTICLE.title}</h1>}
      lead="A credit report audit is a line-by-line check of everything a bureau says about you, against your own records. It takes an afternoon, and it's the only way to know whether what lenders see is accurate."
    >
      <Section title="What an audit covers">
        <p>
          {"A credit report has four parts: identifying information, accounts (tradelines), inquiries, and public records. An audit checks each part for information that is wrong, incomplete, outdated or not yours. The standard is the one the law sets for the bureaus themselves: reasonable procedures to assure maximum possible accuracy (15 U.S.C. § 1681e(b))."}
        </p>
      </Section>

      <Section title="Before you start">
        <p>
          {"Get a current report from each bureau at AnnualCreditReport.com, where the three nationwide bureaus offer free reports every week (§ 1681j(a)). Save each as a PDF with the date you pulled it. Gather your own records: recent statements, payoff letters, settlement agreements, bankruptcy papers and any letters from creditors or collectors."}
        </p>
      </Section>

      <Section title="1. Identifying information">
        <p>
          {"Check every name variation, Social Security number, date of birth, address and employer. An address you never lived at or a name that isn't yours can mean another person's information is mixed into your file. Identifying information matters because it's how bureaus match accounts to you."}
        </p>
      </Section>

      <Section title="2. Every account">
        <p>
          {"For each account, confirm it's yours and that you're reported in the right role: owner, joint owner or authorized user. Then check the status, balance, amount past due, credit limit, date opened, date of last payment, date closed and the month-by-month payment history. Any late mark should match a month you actually paid late."}
        </p>
        <p>
          {"For collections and charge-offs, find the date of first delinquency. Most negative items can be reported for seven years, running from 180 days after that date (§ 1681c(a)(4), (c)(1)). A collector's date that is later than the original creditor's is a reason to look closer. "}
          <a className="text-neon underline" href="/learn/metro-2-credit-reporting">{"Metro 2 credit reporting, explained"}</a>
          {" shows which reported field holds each of these values."}
        </p>
      </Section>

      <Section title="3. Inquiries">
        <p>
          {"Hard inquiries show who pulled your report for an application. Match each one to an application you made. An inquiry you don't recognize can be a sign of identity theft. Soft inquiries, like your own checks and prescreened offers, are shown only to you."}
        </p>
      </Section>

      <Section title="4. Public records">
        <p>
          {"Bankruptcies are the main public record still reported, for up to ten years from the date of the order for relief (§ 1681c(a)(1)). Check the chapter, the filing date, the discharge or dismissal date, and that accounts included in the bankruptcy are reported that way."}
        </p>
      </Section>

      <Section title="5. Log what you find">
        <p>
          {"Write each finding down as you go: bureau, account, field, what the report says, what's correct, and the proof you have. Then compare your findings across all three reports, since an error on one report often appears differently, or not at all, on the others. "}
          <a className="text-neon underline" href="/learn/compare-three-credit-reports">{"How to compare your three credit reports"}</a>
          {" covers that step, and the "}
          <a className="text-neon underline" href="/resources/credit-report-audit-checklist">{"free three-bureau audit checklist"}</a>
          {" gives you every check above with a findings log to print."}
        </p>
      </Section>

      <Section title="What to do with your findings">
        <p>
          {"Separate real errors from normal differences, then document each one before you dispute. "}
          <a className="text-neon underline" href="/learn/identify-credit-reporting-errors">{"How to identify credit reporting errors"}</a>
          {" and "}
          <a className="text-neon underline" href="/learn/document-credit-report-errors">{"how to document credit report errors"}</a>
          {" walk through both."}
        </p>
      </Section>
    </ArticleShell>
  );
}
