import type { Metadata } from "next";
import { ArticleShell, Section } from "@/lib/learn/ArticleShell";
import { learnArticle } from "@/lib/learn/articles";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

const ARTICLE = learnArticle("/learn/identify-credit-reporting-errors");

export const metadata: Metadata = publicPageMetadata(ARTICLE.title, ARTICLE.description, ARTICLE.path, "article");

/** Error types, each with what it looks like on a report. */
const ERRORS: { kind: string; looksLike: string }[] = [
  { kind: "Mixed file", looksLike: "Accounts, addresses or inquiries that belong to someone with a similar name, Social Security number or address." },
  { kind: "Identity theft", looksLike: "Accounts or inquiries you never opened or applied for. These have their own remedy: a block under § 1681c-2 once you file an identity theft report." },
  { kind: "Wrong ownership", looksLike: "An account reported as yours alone when you were a joint owner or only an authorized user, or a joint account still reported after a court assigned it to someone else." },
  { kind: "Wrong status", looksLike: "An account reported late, charged off or in collection when it was paid on time, paid in full, settled or included in a bankruptcy." },
  { kind: "Wrong payment history", looksLike: "Late marks for months you paid on time, or late marks that continue after the account was paid, closed or sold." },
  { kind: "Wrong balance", looksLike: "A balance or past-due amount on an account that was paid, settled, sold or discharged. A one-month lag is normal; a balance that never updates isn't." },
  { kind: "Duplicate debt", looksLike: "The same debt showing a balance twice: from the original creditor and a collector, from two collectors, or from one collector under two account numbers." },
  { kind: "Re-aged dates", looksLike: "A date of first delinquency later than when you actually fell behind, which keeps the item on your report past the seven years § 1681c allows." },
  { kind: "Obsolete information", looksLike: "Negative items older than seven years, or a bankruptcy older than ten (§ 1681c(a))." },
  { kind: "Incomplete reporting", looksLike: "A closed account shown as open, a missing credit limit, or an account you disputed directly with the furnisher reported without a dispute flag (§ 1681s-2(a)(3))." },
  { kind: "Reinserted information", looksLike: "An item deleted after a dispute that reappears without the written notice the bureau must send within five business days (§ 1681i(a)(5)(B))." },
];

export default function IdentifyCreditReportingErrorsPage() {
  return (
    <ArticleShell
      article={ARTICLE}
      h1={<h1 className="sr-only">{ARTICLE.title}</h1>}
      lead="A credit reporting error is information that is inaccurate or incomplete. Most fall into a handful of patterns, and knowing them makes an audit much faster."
    >
      <Section title="Error or normal difference?">
        <p>
          {"Not every surprise is an error. An account missing from one bureau, or a balance a month behind, is usually how reporting works: furnishers choose which bureaus to report to and send updates on their own schedules. Information is inaccurate when it's wrong, and incomplete when leaving something out makes it misleading. Both are what the bureaus' accuracy duty (15 U.S.C. § 1681e(b)) and the furnishers' duty (§ 1681s-2(a)(1)-(2)) cover."}
        </p>
        <p>
          {"Accurate, timely negative information is not an error. A late payment you really made can be reported for up to seven years."}
        </p>
      </Section>

      <Section title="The errors that show up most">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className="border border-chrome/40 p-2">{"Error"}</th>
                <th className="border border-chrome/40 p-2">{"What it looks like"}</th>
              </tr>
            </thead>
            <tbody>
              {ERRORS.map((e) => (
                <tr key={e.kind}>
                  <td className="border border-chrome/40 p-2 align-top font-semibold">{e.kind}</td>
                  <td className="border border-chrome/40 p-2 align-top">{e.looksLike}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="The fastest way to find them">
        <p>
          {"Compare the same account across all three reports. When one lender reports a month as late to one bureau and on time to another, at least one report is wrong. "}
          <a className="text-neon underline" href="/learn/compare-three-credit-reports">{"How to compare your three credit reports"}</a>
          {" sets out the field-by-field method, and the "}
          <a className="text-neon underline" href="/learn/glossary">{"credit reporting glossary"}</a>
          {" defines each field."}
        </p>
      </Section>

      <Section title="Once you've found one">
        <p>
          {"Write down exactly which field is wrong, what it should say and what proves it. A dispute that names the account, the field and the correction, with documents, gives the bureau and the furnisher something specific to investigate. "}
          <a className="text-neon underline" href="/learn/document-credit-report-errors">{"How to document credit report errors"}</a>
          {" shows how to build that file."}
        </p>
      </Section>
    </ArticleShell>
  );
}
