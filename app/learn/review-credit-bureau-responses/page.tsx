import type { Metadata } from "next";
import { ArticleShell, Section } from "@/lib/learn/ArticleShell";
import { learnArticle } from "@/lib/learn/articles";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

const ARTICLE = learnArticle("/learn/review-credit-bureau-responses");

export const metadata: Metadata = publicPageMetadata(ARTICLE.title, ARTICLE.description, ARTICLE.path, "article");

/** The results a bureau reports, and what each one means. */
const OUTCOMES: { result: string; means: string }[] = [
  { result: "Deleted", means: "The item is gone from that bureau's file. It can come back only if the furnisher certifies it as accurate, and then the bureau must tell you within five business days (§ 1681i(a)(5)(B))." },
  { result: "Updated or modified", means: "Some part of the item changed. Check exactly which fields changed, and whether the change fixes what you disputed or only part of it." },
  { result: "Verified as reported", means: "The furnisher told the bureau the information is accurate. Nothing changed." },
  { result: "Frivolous or irrelevant", means: "The bureau didn't investigate. It must say why and what it needs, within five business days of receiving your dispute (§ 1681i(a)(3))." },
  { result: "No response in time", means: "If the bureau doesn't finish within 30 days (45 in some cases), the item has to be deleted (§ 1681i(a)(1), (a)(5)(A))." },
];

export default function ReviewCreditBureauResponsesPage() {
  return (
    <ArticleShell
      article={ARTICLE}
      h1={<h1 className="sr-only">{ARTICLE.title}</h1>}
      lead="A bureau's results letter tells you what it did with your dispute. Reading it against what you sent, and against the updated report, shows whether the dispute is resolved and what you can do next."
    >
      <Section title="Check the dates first">
        <p>
          {"Results must reach you within five business days after the reinvestigation ends (15 U.S.C. § 1681i(a)(6)(A)), and the reinvestigation itself must end within 30 days of the bureau receiving your dispute (§ 1681i(a)(1)). Compare the date on the letter with your delivery record. The "}
          <a className="text-neon underline" href="/learn/dispute-deadline-calculator">{"dispute deadline calculator"}</a>
          {" gives you each date from the day your dispute was received."}
        </p>
      </Section>

      <Section title="What each result means">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className="border border-chrome/40 p-2">{"Result"}</th>
                <th className="border border-chrome/40 p-2">{"What it means"}</th>
              </tr>
            </thead>
            <tbody>
              {OUTCOMES.map((o) => (
                <tr key={o.result}>
                  <td className="border border-chrome/40 p-2 align-top font-semibold">{o.result}</td>
                  <td className="border border-chrome/40 p-2 align-top">{o.means}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Read the updated report, not just the letter">
        <p>
          {"Line the item up field by field against your dated copy from before the dispute: status, balance, dates, payment history and remarks. A letter that says updated can mean a corrected late mark, or just a new balance date. Then check the other two bureaus, because a correction at one bureau doesn't change the others."}
        </p>
      </Section>

      <Section title="When it comes back verified">
        <ol className="list-decimal space-y-2 pl-6">
          <li>
            {"Ask for the method of verification. The bureau must describe how it reinvestigated, with the furnisher's name, address and phone number if it has them, within 15 days of your request (§ 1681i(a)(7))."}
          </li>
          <li>
            {"Dispute again with new information. A bureau may treat a repeat dispute as frivolous if it brings nothing new (§ 1681i(a)(3)), so send the proof that wasn't in the first dispute. "}
            <a className="text-neon underline" href="/learn/document-credit-report-errors">{"How to document credit report errors"}</a>
            {" matches proof to each kind of error."}
          </li>
          <li>
            {"Dispute directly with the furnisher, which has its own duty to investigate (§ 1681s-2(a)(8); 12 C.F.R. § 1022.43)."}
          </li>
          <li>
            {"Add a statement of dispute to your file, which must appear with the item in later reports (§ 1681i(b)-(c))."}
          </li>
          <li>
            {"File a complaint with the Consumer Financial Protection Bureau at consumerfinance.gov/complaint. Bureaus and furnishers respond to the complaint through the CFPB."}
          </li>
        </ol>
        <p>
          {"The full list of what bureaus and furnishers owe you is in "}
          <a className="text-neon underline" href="/learn/fcra-dispute-rights">{"your FCRA dispute rights"}</a>
          {"."}
        </p>
      </Section>

      <Section title="Watch for reinsertion">
        <p>
          {"Keep pulling your reports for a few months after a deletion. An item that reappears without a written notice within five business days of reinsertion breaks § 1681i(a)(5)(B). Save the report that shows it back."}
        </p>
      </Section>
    </ArticleShell>
  );
}
