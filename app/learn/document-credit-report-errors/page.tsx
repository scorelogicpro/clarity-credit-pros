import type { Metadata } from "next";
import { ArticleShell, Section } from "@/lib/learn/ArticleShell";
import { learnArticle } from "@/lib/learn/articles";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

const ARTICLE = learnArticle("/learn/document-credit-report-errors");

export const metadata: Metadata = publicPageMetadata(ARTICLE.title, ARTICLE.description, ARTICLE.path, "article");

/** Proof that fits each kind of error. */
const PROOF: { error: string; proof: string }[] = [
  { error: "Late payment you didn't make", proof: "Bank or card statements showing the payment date, or the creditor's payment confirmation." },
  { error: "Balance on a paid or settled account", proof: "Payoff letter, paid-in-full letter or settlement agreement, plus proof of the final payment." },
  { error: "Account included in bankruptcy", proof: "The discharge order and the schedule listing the account." },
  { error: "Wrong ownership", proof: "The account agreement, a letter from the creditor, or the court order that assigned the debt." },
  { error: "Account or inquiry that isn't yours", proof: "An identity theft report from IdentityTheft.gov, plus proof of identity and address." },
  { error: "Re-aged or obsolete item", proof: "The original creditor's statements or letters showing when you first fell behind." },
  { error: "Wrong personal information", proof: "Government ID and a recent utility bill or bank statement showing your name and address." },
];

export default function DocumentCreditReportErrorsPage() {
  return (
    <ArticleShell
      article={ARTICLE}
      h1={<h1 className="sr-only">{ARTICLE.title}</h1>}
      lead="A dispute is only as strong as its file. A bureau has to review and consider the relevant information you send (15 U.S.C. § 1681i(a)(4)), so what you send decides what it has to look at."
    >
      <Section title="Start with dated copies of your reports">
        <p>
          {"Save each bureau's report as a PDF with the date you pulled it. Mark the page and the account for every error. If an item later changes or reappears, the dated copy shows what the report said and when."}
        </p>
      </Section>

      <Section title="Keep a findings log">
        <p>
          {"One row per error: bureau, creditor or collector, the last digits of the account number, the field that's wrong, what the report says, what's correct, and the documents that prove it. The log becomes the outline of each dispute letter and your record of what you've raised. The "}
          <a className="text-neon underline" href="/resources/credit-report-audit-checklist">{"three-bureau audit checklist"}</a>
          {" includes a blank log with these columns."}
        </p>
      </Section>

      <Section title="Match the proof to the error">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className="border border-chrome/40 p-2">{"Error"}</th>
                <th className="border border-chrome/40 p-2">{"Proof that fits"}</th>
              </tr>
            </thead>
            <tbody>
              {PROOF.map((p) => (
                <tr key={p.error}>
                  <td className="border border-chrome/40 p-2 align-top font-semibold">{p.error}</td>
                  <td className="border border-chrome/40 p-2 align-top">{p.proof}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          {"Send copies, never originals. Black out all but the last four digits of account numbers on anything that isn't the account in dispute."}
        </p>
      </Section>

      <Section title="Write one dispute per item">
        <p>
          {"Name the account, the exact field you dispute, what the report says, why it's inaccurate or incomplete, and what the correct information is. List every document you enclose. A specific dispute gives the bureau less room to treat it as frivolous, which it may do only with written notice within five business days saying what it needs (§ 1681i(a)(3))."}
        </p>
      </Section>

      <Section title="Fix the dates with a mailing record">
        <p>
          {"The bureau's 30-day clock runs from when it receives your dispute (§ 1681i(a)(1)). Send it by certified mail with tracking and keep the receipt, the tracking printout and a copy of exactly what you sent. Log the delivery date, then work out every deadline with the "}
          <a className="text-neon underline" href="/learn/dispute-deadline-calculator">{"dispute deadline calculator"}</a>
          {"."}
        </p>
      </Section>

      <Section title="Keep everything that comes back">
        <p>
          {"Save the bureau's results letter, the updated report it sends, and any letter from the furnisher. "}
          <a className="text-neon underline" href="/learn/review-credit-bureau-responses">{"How to review a credit bureau's dispute results"}</a>
          {" explains what each response means and what you can do next."}
        </p>
      </Section>
    </ArticleShell>
  );
}
