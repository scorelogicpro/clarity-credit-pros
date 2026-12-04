import type { Metadata } from "next";
import { ArticleShell, Section } from "@/lib/learn/ArticleShell";
import { learnArticle } from "@/lib/learn/articles";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

const ARTICLE = learnArticle("/learn/metro-2-credit-reporting");

export const metadata: Metadata = publicPageMetadata(ARTICLE.title, ARTICLE.description, ARTICLE.path, "article");

/** Base Segment fields that decide most of what a tradeline says. */
const FIELDS: { field: string; meaning: string }[] = [
  { field: "Portfolio Type", meaning: "The kind of credit: line of credit (C), installment (I), mortgage (M), open (O) or revolving (R)." },
  { field: "Date Opened", meaning: "When the account was opened. Used to match the same account across bureaus." },
  { field: "Credit Limit / Highest Credit", meaning: "The limit on a revolving account, or the highest balance ever owed. A blank limit can inflate utilization." },
  { field: "Account Status", meaning: "A two-character code for where the account stands this month, such as current, past due, charged off or paid." },
  { field: "Payment History Profile", meaning: "Up to 24 months of payment marks, newest first. This is the late-payment grid on your report." },
  { field: "Special Comment", meaning: "Context such as an account closed at the consumer's request, a settlement for less than the full balance, or a transfer." },
  { field: "Compliance Condition Code", meaning: "Flags a consumer dispute under the FCRA, for example XB while a dispute is open and XC when it's resolved and the consumer still disagrees." },
  { field: "Current Balance / Amount Past Due", meaning: "What's owed now and how much of it is late, as of the Date of Account Information." },
  { field: "Original Charge-off Amount", meaning: "The amount written off as a loss when the account was charged off." },
  { field: "Date of Account Information", meaning: "The date the rest of the record describes. Reporting older than this date is stale." },
  { field: "Date of First Delinquency", meaning: "The month and year the delinquency that led to collection or charge-off began. It sets the seven-year reporting clock." },
  { field: "Date Closed / Date of Last Payment", meaning: "When the account closed and when the last payment was received." },
  { field: "ECOA Code", meaning: "Your relationship to the account: individual (1), joint (2), authorized user (3), or deceased (X), among others." },
  { field: "Consumer Information Indicator", meaning: "Bankruptcy filing, discharge or dismissal status for that consumer on that account." },
];

/** A few Account Status codes, the ones most reports turn on. */
const STATUS_CODES: [string, string][] = [
  ["11", "Current"],
  ["13", "Paid or closed, zero balance"],
  ["71", "30 to 59 days past due"],
  ["78", "60 to 89 days past due"],
  ["80", "90 to 119 days past due"],
  ["97", "Unpaid balance reported as a loss (charge-off)"],
  ["64", "Paid in full, was a charge-off"],
];

/** Inconsistencies worth checking; each is a lead to verify, not a finding. */
const CHECKS: string[] = [
  "The Account Status says current, but the Payment History Profile shows recent late marks, or the other way round.",
  "The Date of First Delinquency is later than the first missed payment the history shows, or differs between bureaus for the same account.",
  "A debt shows a balance with both the original creditor and a collector or debt buyer after it was sold or transferred.",
  "An account you disputed directly with the lender is reported without a dispute flag in the Compliance Condition Code.",
  "The ECOA Code reports you as an individual or joint owner on a card where you were only an authorized user.",
  "A closed or paid account still reports a balance, a past-due amount or new late marks after the closing date.",
  "A credit card reports no Credit Limit, so the bureau measures your utilization against the highest balance instead.",
];

export default function Metro2CreditReportingPage() {
  return (
    <ArticleShell
      article={ARTICLE}
      h1={<h1 className="sr-only">{ARTICLE.title}</h1>}
      lead="Metro 2 is the data format lenders, collectors and other furnishers use to send your account information to the credit bureaus. Every line on your credit report started as a Metro 2 record, so knowing its fields tells you what to check and why a report says what it says."
    >
      <Section title="What the Metro 2 Format is">
        <p>
          {"The Metro 2 Format is the industry standard for reporting consumer credit to Equifax, Experian, TransUnion and Innovis. The Consumer Data Industry Association (CDIA) maintains it and publishes the rules in its Credit Reporting Resource Guide, which it updates every year. Furnishers usually send one file a month with a record for every account they report."}
        </p>
        <p>
          {"Metro 2 is a format, not a law. The legal duties sit in the Fair Credit Reporting Act and Regulation V, which require furnishers to have reasonable written policies for the accuracy and integrity of what they report (12 C.F.R. § 1022.42). Reporting that breaks the format's own rules is often how inaccurate reporting shows up."}
        </p>
      </Section>

      <Section title="How a Metro 2 file is built">
        <p>
          {"Each file opens with a Header Record identifying the furnisher and closes with a Trailer Record of totals. In between, every account gets a Base Segment, the core record with the fields below. Appended segments add detail when it applies: J1 and J2 for other consumers on the account, K1 for the original creditor's name, K2 when a portfolio was bought or sold, K3 for mortgage information, K4 for special payment terms, L1 when an account number changes, and N1 for employment."}
        </p>
      </Section>

      <Section title="The fields that decide what your report says">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className="border border-chrome/40 p-2">{"Field"}</th>
                <th className="border border-chrome/40 p-2">{"What it means"}</th>
              </tr>
            </thead>
            <tbody>
              {FIELDS.map((f) => (
                <tr key={f.field}>
                  <td className="border border-chrome/40 p-2 align-top font-semibold">{f.field}</td>
                  <td className="border border-chrome/40 p-2 align-top">{f.meaning}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Account Status codes you'll see most">
        <ul className="list-disc space-y-1 pl-6">
          {STATUS_CODES.map(([code, meaning]) => (
            <li key={code}>
              <strong>{code}</strong>
              {`: ${meaning}`}
            </li>
          ))}
        </ul>
        <p>
          {"Your report shows these as words, not codes, but each bureau translates the same code, so a status that reads differently across your three reports for the same month is worth a closer look."}
        </p>
      </Section>

      <Section title="What the law requires of the data">
        <p>
          {"A furnisher can't report information it knows or has reasonable cause to believe is inaccurate (15 U.S.C. § 1681s-2(a)(1)). It must correct and update information it learns is incomplete or inaccurate (§ 1681s-2(a)(2)), flag an account you dispute with it as disputed (§ 1681s-2(a)(3)), and report the month and year a delinquency began within 90 days of reporting an account as charged off or placed for collection (§ 1681s-2(a)(5)). The bureau, in turn, must follow reasonable procedures to assure maximum possible accuracy (§ 1681e(b))."}
        </p>
      </Section>

      <Section title="How a dispute travels through Metro 2">
        <p>
          {"When you dispute with a bureau, it sends your dispute to the furnisher through e-OSCAR, the industry's online dispute system, as an Automated Credit Dispute Verification (ACDV). The furnisher reviews it and answers by verifying the account as reported, changing fields, or deleting it, and the bureau updates your file from that answer. The FCRA requires the furnisher to investigate and review the information the bureau sends, not just confirm its own records (§ 1681s-2(b)), and requires the bureau to send you the results within five business days of finishing (§ 1681i(a)(6))."}
        </p>
      </Section>

      <Section title="Metro 2 inconsistencies worth checking">
        <ul className="list-disc space-y-2 pl-6">
          {CHECKS.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <p>
          {"Each of these is a lead to check against your statements and the other two reports, not a finding on its own. "}
          <a className="text-neon underline" href="/learn/compare-three-credit-reports">{"How to compare your three credit reports"}</a>
          {" shows how to line them up, and the "}
          <a className="text-neon underline" href="/learn/glossary">{"credit reporting glossary"}</a>
          {" defines each field and code in plain English."}
        </p>
      </Section>
    </ArticleShell>
  );
}
