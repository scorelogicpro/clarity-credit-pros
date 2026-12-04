import type { Metadata } from "next";
import { ArticleShell, Section } from "@/lib/learn/ArticleShell";
import { learnArticle } from "@/lib/learn/articles";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

const ARTICLE = learnArticle("/learn/how-data-furnishers-report");

export const metadata: Metadata = publicPageMetadata(ARTICLE.title, ARTICLE.description, ARTICLE.path, "article");

export default function HowDataFurnishersReportPage() {
  return (
    <ArticleShell
      article={ARTICLE}
      h1={<h1 className="sr-only">{ARTICLE.title}</h1>}
      lead="Credit bureaus don't create the information on your report. Lenders, card issuers, servicers and collectors send it to them. Those companies are called furnishers, and federal law sets rules for what they send."
    >
      <Section title="Who furnishes information">
        <p>
          {"Banks and card issuers, auto lenders, mortgage and student loan servicers, credit unions, collection agencies and debt buyers. Some utilities, phone companies and landlords report too. Reporting is voluntary: a furnisher can report to all three nationwide bureaus, to one, or to none, which is one reason your three reports differ."}
        </p>
      </Section>

      <Section title="How and when they report">
        <p>
          {"Most furnishers send a full update for every account once a month, on their own cycle, in the Metro 2 Format published by the Consumer Data Industry Association. Each update carries the account's status, balance, payment history and key dates. "}
          <a className="text-neon underline" href="/learn/metro-2-credit-reporting">{"Metro 2 credit reporting, explained"}</a>
          {" walks through those fields."}
        </p>
        <p>
          {"When an account is sold or transferred, the original creditor should report it as transferred with a zero balance, and the new owner reports it from then on. A collector reports its own collection account, separate from the original creditor's account."}
        </p>
      </Section>

      <Section title="Their accuracy duties">
        <p>
          {"A furnisher may not report information it knows or has reasonable cause to believe is inaccurate (15 U.S.C. § 1681s-2(a)(1)(A)). One that regularly furnishes information must correct and update anything it finds incomplete or inaccurate (§ 1681s-2(a)(2)). Regulation V requires written policies and procedures for the accuracy and integrity of what it reports (12 C.F.R. § 1022.42)."}
        </p>
        <p>
          {"For a delinquent account placed for collection or charged off, the furnisher must report the month and year the delinquency began, within 90 days (§ 1681s-2(a)(5)). That date sets the seven-year reporting period."}
        </p>
      </Section>

      <Section title="Notices they must give you">
        <p>
          {"A financial institution must tell you in writing no later than 30 days after it first reports negative information about you, such as a late payment or default (§ 1681s-2(a)(7)). If you dispute an account directly with a furnisher, it must report the account as disputed from then on (§ 1681s-2(a)(3))."}
        </p>
        <p>
          {"Debt collectors have an added limit: they may not report a debt to a bureau before contacting you about it (12 C.F.R. § 1006.30(a))."}
        </p>
      </Section>

      <Section title="Disputing directly with a furnisher">
        <p>
          {"You can send a dispute straight to the furnisher at the address it gives for disputes, or the address on your statements. It must investigate and report the results to you within the same time a bureau has (§ 1681s-2(a)(8); 12 C.F.R. § 1022.43(e)). The direct-dispute rule doesn't cover disputes about your identifying information, inquiries, or public records, or disputes it reasonably believes come from a credit repair organization (12 C.F.R. § 1022.43(b))."}
        </p>
        <p>
          {"A furnisher can treat a direct dispute as frivolous only by telling you within five business days why, and what information it needs (12 C.F.R. § 1022.43(f))."}
        </p>
      </Section>

      <Section title="When a bureau forwards your dispute">
        <p>
          {"After a bureau passes on your dispute, the furnisher must investigate, review all the relevant information the bureau sent, report the results to the bureau, and modify, delete or permanently block reporting of anything inaccurate, incomplete or unverifiable (§ 1681s-2(b)). Bureaus pass most disputes to furnishers through e-OSCAR, an automated system that sends a dispute code and your attached documents."}
        </p>
        <p>
          {"Both paths, and what happens if a furnisher doesn't comply, are set out in "}
          <a className="text-neon underline" href="/learn/fcra-dispute-rights">{"your FCRA dispute rights"}</a>
          {"."}
        </p>
      </Section>
    </ArticleShell>
  );
}
