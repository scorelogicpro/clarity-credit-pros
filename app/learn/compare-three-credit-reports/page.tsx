import type { Metadata } from "next";
import { ArticleShell, Section } from "@/lib/learn/ArticleShell";
import { learnArticle } from "@/lib/learn/articles";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

const ARTICLE = learnArticle("/learn/compare-three-credit-reports");

export const metadata: Metadata = publicPageMetadata(ARTICLE.title, ARTICLE.description, ARTICLE.path, "article");

/** What to line up for every account, across all three reports. */
const FIELDS: { field: string; check: string }[] = [
  { field: "Personal information", check: "Name spellings, Social Security number, date of birth, current and former addresses, and employers. A variation you've never used can mean a mixed file." },
  { field: "Ownership", check: "Whether you're the individual owner, a joint owner or an authorized user. An authorized-user card reported as your own debt changes what you're responsible for." },
  { field: "Account status", check: "Current, late, closed, charged off, in collection, transferred or sold. The same account should carry the same status on every report that lists it." },
  { field: "Balance and amount past due", check: "A gap of one billing cycle is usually update timing. A balance on a paid, sold or discharged account is not." },
  { field: "Dates", check: "Date opened, date of last payment, date closed and the date of first delinquency. These control how long negative items can stay." },
  { field: "Payment history grid", check: "Month-by-month marks. A 30-day late on one bureau for a month another bureau shows as paid on time is a direct conflict from the same lender." },
  { field: "Credit limit and high credit", check: "A missing limit on a credit card can make your utilization look higher than it is." },
  { field: "Duplicates", check: "The same debt reported twice with a balance, for example by the original creditor and a collector, or twice by one collector under two account numbers." },
  { field: "Inquiries", check: "Hard inquiries are bureau-specific. Check each one against an application you actually made." },
  { field: "Public records", check: "Bankruptcies still appear. Civil judgments and tax liens were removed from the nationwide reports under the bureaus' 2017 National Consumer Assistance Plan." },
];

export default function CompareThreeCreditReportsPage() {
  return (
    <ArticleShell
      article={ARTICLE}
      h1={<h1 className="sr-only">{ARTICLE.title}</h1>}
      lead="Experian, Equifax and TransUnion each keep their own file on you, built from whatever lenders, collectors and other furnishers choose to send them. Comparing the three side by side is the fastest way to find reporting that is wrong, incomplete or inconsistent."
    >
      <Section title="Why your three reports don't match">
        <p>
          {"Lenders and collectors aren't required to report to every bureau. Many report to one or two, so an account can be missing from a report without anything being wrong. What the Fair Credit Reporting Act does require is that a furnisher who reports doesn't send information it knows or has reasonable cause to believe is inaccurate (15 U.S.C. § 1681s-2(a)(1)), and that each bureau follows reasonable procedures to assure maximum possible accuracy (§ 1681e(b))."}
        </p>
        <p>
          {"Reports also drift because furnishers send updates on their own monthly cycles and each bureau loads them on different days. A balance that's a month apart is usually timing. A late payment, status or date that conflicts across bureaus usually isn't."}
        </p>
      </Section>

      <Section title="Step 1: Pull all three reports on the same day">
        <p>
          {"Federal law gives you a free disclosure from each nationwide bureau (§ 1681j(a)), and the three bureaus now offer free reports every week at AnnualCreditReport.com. Pull all three in one sitting so update timing doesn't create differences that aren't there. Save each report as a PDF and note the date you pulled it."}
        </p>
      </Section>

      <Section title="Step 2: Line up every account across the three reports">
        <p>
          {"Make one row per account and one column per bureau. Match accounts by lender name, the last digits of the account number and the date opened, since bureaus abbreviate creditor names differently. Then compare these fields for each account:"}
        </p>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className="border border-chrome/40 p-2">{"Field"}</th>
                <th className="border border-chrome/40 p-2">{"What to check"}</th>
              </tr>
            </thead>
            <tbody>
              {FIELDS.map((f) => (
                <tr key={f.field}>
                  <td className="border border-chrome/40 p-2 align-top font-semibold">{f.field}</td>
                  <td className="border border-chrome/40 p-2 align-top">{f.check}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Step 3: Separate differences from errors">
        <p>
          {"A difference is a lead, not a conclusion. An account that appears on only one report, or a balance that's a cycle behind, is normal. Reporting is inaccurate when it's wrong or incomplete: an account that isn't yours, a late payment you didn't make, a status that doesn't match what happened, or an account reported in a way that's technically true but misleading."}
        </p>
        <p>
          {"Conflicts from the same furnisher are the strongest leads. When one lender reports the same month as late to one bureau and on time to another, at least one of those reports is inaccurate."}
        </p>
      </Section>

      <Section title="Step 4: Check the dates that control how long items stay">
        <p>
          {"Most negative items, including collections, charge-offs and late payments, can be reported for seven years (§ 1681c(a)(4) and (5)). For collections and charge-offs, that period runs from 180 days after the delinquency began (§ 1681c(c)(1)), which is why the date of first delinquency matters. Bankruptcies can be reported for up to ten years (§ 1681c(a)(1))."}
        </p>
        <p>
          {"Compare the date of first delinquency for each negative account across all three reports. When one bureau shows a later date than the others, or a collector's date is later than the original creditor's, the account may be set to stay on that report longer than the law allows."}
        </p>
      </Section>

      <Section title="Step 5: Document what you find">
        <p>
          {"For every item you flag, write down the bureau, the account, the field, what the report says, what's correct, and the proof you have: statements, payment confirmations, letters or a paid-in-full notice. Mark the page in the saved PDF. The "}
          <a className="text-neon underline" href="/resources/credit-report-audit-checklist">{"three-bureau credit report audit checklist"}</a>
          {" walks through every check above with a findings log to fill in."}
        </p>
      </Section>

      <Section title="Step 6: Dispute with the bureau, the furnisher, or both">
        <p>
          {"A bureau has 30 days from receiving your dispute to reinvestigate it, and 45 days when you send more relevant information during that period or dispute after receiving your free annual report (§ 1681i(a)(1); § 1681j(a)(3)). Within five business days it must pass your dispute and the information you sent to the furnisher (§ 1681i(a)(2)), and within five business days of finishing it must send you the results (§ 1681i(a)(6))."}
        </p>
        <p>
          {"The furnisher must then investigate, review what the bureau sent, and correct or delete what it can't verify (§ 1681s-2(b)). You can also dispute directly with the furnisher, which must investigate within the same time frame (§ 1681s-2(a)(8); 12 C.F.R. § 1022.43). Send disputes by certified mail and keep the tracking numbers; your dates run from when the dispute is received."}
        </p>
        <p>
          {"How lenders and collectors encode each of these fields is covered in "}
          <a className="text-neon underline" href="/learn/metro-2-credit-reporting">{"Metro 2 credit reporting, explained"}</a>
          {", and every term on this page is defined in the "}
          <a className="text-neon underline" href="/learn/glossary">{"credit reporting glossary"}</a>
          {"."}
        </p>
      </Section>
    </ArticleShell>
  );
}
