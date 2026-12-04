import type { Metadata } from "next";
import { ArticleShell, Section } from "@/lib/learn/ArticleShell";
import { learnArticle } from "@/lib/learn/articles";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

const ARTICLE = learnArticle("/learn/fcra-dispute-rights");

export const metadata: Metadata = publicPageMetadata(ARTICLE.title, ARTICLE.description, ARTICLE.path, "article");

/** What a bureau must do after you dispute, in order, under § 1681i. */
const BUREAU_DUTIES: { when: string; duty: string; cite: string }[] = [
  { when: "Within 5 business days", duty: "Notify the furnisher of your dispute and send it all the relevant information you provided.", cite: "§ 1681i(a)(2)" },
  { when: "Within 5 business days, if it calls the dispute frivolous", duty: "Tell you in writing why, and what information it needs to investigate.", cite: "§ 1681i(a)(3)" },
  { when: "Throughout", duty: "Review and consider all relevant information you submit.", cite: "§ 1681i(a)(4)" },
  { when: "Within 30 days of receiving the dispute", duty: "Finish a reasonable reinvestigation, or delete the item. Extended by up to 15 days if you send more relevant information during the 30 days, unless the item is already found inaccurate or unverifiable.", cite: "§ 1681i(a)(1)" },
  { when: "When information is inaccurate, incomplete or can't be verified", duty: "Promptly delete or modify it, and notify the furnisher.", cite: "§ 1681i(a)(5)(A)" },
  { when: "Within 5 business days of finishing", duty: "Send you the written results and, if anything changed, a free updated report.", cite: "§ 1681i(a)(6)" },
];

/** What a furnisher must do, under § 1681s-2 and Regulation V. */
const FURNISHER_DUTIES: { duty: string; cite: string }[] = [
  { duty: "Not report information it knows or has reasonable cause to believe is inaccurate.", cite: "§ 1681s-2(a)(1)" },
  { duty: "Correct and update information it finds is incomplete or inaccurate, and stop reporting what it hasn't corrected.", cite: "§ 1681s-2(a)(2)" },
  { duty: "Report an account as disputed when you dispute its accuracy directly with the furnisher.", cite: "§ 1681s-2(a)(3)" },
  { duty: "Report the month and year an account first went delinquent, within 90 days of reporting it as charged off or in collection.", cite: "§ 1681s-2(a)(5)" },
  { duty: "Tell you within 30 days after it first reports negative information about you to a bureau.", cite: "§ 1681s-2(a)(7)" },
  { duty: "Investigate a dispute you send directly, and report the results to you within the same time a bureau has.", cite: "§ 1681s-2(a)(8); 12 C.F.R. § 1022.43" },
  { duty: "After a bureau forwards your dispute: investigate, review what the bureau sent, report the results to it, and modify, delete or block what is inaccurate, incomplete or unverifiable.", cite: "§ 1681s-2(b)" },
];

export default function FcraDisputeRightsPage() {
  return (
    <ArticleShell
      article={ARTICLE}
      h1={<h1 className="sr-only">{ARTICLE.title}</h1>}
      lead="The Fair Credit Reporting Act gives you the right to dispute anything on your credit report you believe is inaccurate or incomplete, and puts specific, dated duties on the bureau and the company that reported it."
    >
      <Section title="Your right to dispute">
        <p>
          {"If you dispute the completeness or accuracy of any item in your file directly with a credit bureau, the bureau must reinvestigate free of charge (15 U.S.C. § 1681i(a)(1)(A)). You can dispute by mail, online or by phone, and you can dispute with the furnisher directly instead of, or as well as, the bureau."}
        </p>
      </Section>

      <Section title="What the bureau must do (§ 1681i)">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className="border border-chrome/40 p-2">{"When"}</th>
                <th className="border border-chrome/40 p-2">{"Duty"}</th>
                <th className="border border-chrome/40 p-2">{"Section"}</th>
              </tr>
            </thead>
            <tbody>
              {BUREAU_DUTIES.map((d) => (
                <tr key={d.cite}>
                  <td className="border border-chrome/40 p-2 align-top font-semibold">{d.when}</td>
                  <td className="border border-chrome/40 p-2 align-top">{d.duty}</td>
                  <td className="border border-chrome/40 p-2 align-top whitespace-nowrap">{d.cite}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          {"The period is 45 days instead of 30 when you dispute after receiving your free annual report (§ 1681j(a)(3)). Work out the dates for your own dispute with the "}
          <a className="text-neon underline" href="/learn/dispute-deadline-calculator">{"dispute deadline calculator"}</a>
          {"."}
        </p>
      </Section>

      <Section title="Limits on putting deleted items back">
        <p>
          {"A deleted item can't be reinserted unless the furnisher certifies that it is complete and accurate. If it is reinserted, the bureau must tell you in writing within five business days, with the furnisher's name and address and your right to add a statement (§ 1681i(a)(5)(B)). The bureau must also have procedures to keep deleted information from reappearing (§ 1681i(a)(5)(C))."}
        </p>
      </Section>

      <Section title="What the results letter must include">
        <p>
          {"The written results must state that the reinvestigation is complete, include a copy of your report as it now reads, and tell you that you can ask for a description of how the bureau investigated, including the name, address and phone number of any furnisher it contacted. It must also tell you about your right to add a statement and to have the results sent to recent recipients of your report (§ 1681i(a)(6)(B)). A description you ask for must reach you within 15 days of your request (§ 1681i(a)(7))."}
        </p>
      </Section>

      <Section title="Your statement of dispute">
        <p>
          {"If the reinvestigation doesn't resolve your dispute, you can file a brief statement of the dispute. The bureau may limit it to 100 words if it helps you write a clear summary. It must include the statement, or a clear summary of it, in every later report that contains the disputed information (§ 1681i(b)-(c))."}
        </p>
        <p>
          {"After a deletion, or when you file a statement, you can ask the bureau to notify anyone who received your report for employment in the past two years, or for any other purpose in the past six months (§ 1681i(d))."}
        </p>
      </Section>

      <Section title="What the furnisher must do (§ 1681s-2)">
        <ul className="list-disc space-y-2 pl-6">
          {FURNISHER_DUTIES.map((d) => (
            <li key={d.cite}>
              {d.duty}
              <span className="whitespace-nowrap">{` (${d.cite})`}</span>
            </li>
          ))}
        </ul>
        <p>
          {"How furnishers report and when a direct dispute applies are covered in "}
          <a className="text-neon underline" href="/learn/how-data-furnishers-report">{"how data furnishers report your credit"}</a>
          {"."}
        </p>
      </Section>

      <Section title="If a bureau or furnisher doesn't comply">
        <p>
          {"The FCRA lets you sue a bureau or furnisher that willfully fails to comply, for actual damages or statutory damages of $100 to $1,000, plus punitive damages, costs and attorney's fees (§ 1681n). Negligent noncompliance allows actual damages, costs and fees (§ 1681o). For furnishers, these claims run under § 1681s-2(b), after a bureau forwards your dispute; the duties in § 1681s-2(a) are enforced by regulators (§ 1681s-2(c)-(d)). A claim must be brought within two years of discovering the violation and within five years of the violation itself (§ 1681p)."}
        </p>
        <p>
          {"You can also file a complaint with the Consumer Financial Protection Bureau at consumerfinance.gov/complaint. When a dispute comes back verified, "}
          <a className="text-neon underline" href="/learn/review-credit-bureau-responses">{"how to review a credit bureau's dispute results"}</a>
          {" covers your next steps."}
        </p>
      </Section>
    </ArticleShell>
  );
}
