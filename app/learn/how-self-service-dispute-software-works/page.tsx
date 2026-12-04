import type { Metadata } from "next";
import { ArticleShell, Section } from "@/lib/learn/ArticleShell";
import { learnArticle } from "@/lib/learn/articles";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

const ARTICLE = learnArticle("/learn/how-self-service-dispute-software-works");

export const metadata: Metadata = publicPageMetadata(ARTICLE.title, ARTICLE.description, ARTICLE.path, "article");

/** What to check before using any dispute software. */
const CHECKS: string[] = [
  "It tells you what it will and won't do. No one can lawfully promise to remove accurate, timely information.",
  "You see and approve every letter before it goes out, and every letter is about a real dispute you can explain.",
  "Each dispute names the account, the field and the reason, not a generic template sent for every account.",
  "It shows the full price up front, including any postage, before you commit.",
  "It doesn't ask you to create a new credit identity or to use any number other than your own Social Security number.",
  "You keep copies of everything it sends and receives on your behalf.",
];

export default function HowSelfServiceDisputeSoftwareWorksPage() {
  return (
    <ArticleShell
      article={ARTICLE}
      h1={<h1 className="sr-only">{ARTICLE.title}</h1>}
      lead="Self-service dispute software does the reading, drafting and tracking of a credit dispute for you, while you stay the one who decides what to dispute. Here's what that looks like step by step."
    >
      <Section title="Self-service versus a credit repair company">
        <p>
          {"Anyone can dispute their own credit report for free (15 U.S.C. § 1681i(a)(1)(A)). A credit repair company does it on your behalf, for a fee. Self-service software sits in between: it gives you the tools to run your own disputes, and you make every decision and approve every letter."}
        </p>
      </Section>

      <Section title="1. Reading your reports">
        <p>
          {"You upload the reports you got from Experian, Equifax and TransUnion. The software reads each account and lines the same account up across bureaus, the same comparison described in "}
          <a className="text-neon underline" href="/learn/compare-three-credit-reports">{"how to compare your three credit reports"}</a>
          {"."}
        </p>
      </Section>

      <Section title="2. Flagging possible errors">
        <p>
          {"It checks each account against the rules that govern reporting: conflicting payment history across bureaus, balances on accounts reported as paid or transferred, dates that don't line up, and fields that break Metro 2 reporting conventions. Each flag should cite the rule it rests on, so you can judge it yourself. "}
          <a className="text-neon underline" href="/learn/identify-credit-reporting-errors">{"How to identify credit reporting errors"}</a>
          {" lists the patterns to look for."}
        </p>
      </Section>

      <Section title="3. Drafting dispute letters">
        <p>
          {"For each item you choose to dispute, it drafts a letter that names the account, the field and why it's inaccurate or incomplete, and lists the proof you're enclosing. You review and edit it. You don't have to dispute anything it flags."}
        </p>
      </Section>

      <Section title="4. Sending and tracking">
        <p>
          {"Some tools print letters for you to mail; others send them by certified mail and record delivery. From the delivery date, the software tracks the 30-day reinvestigation period and the notice deadlines, the same dates the "}
          <a className="text-neon underline" href="/learn/dispute-deadline-calculator">{"dispute deadline calculator"}</a>
          {" works out."}
        </p>
      </Section>

      <Section title="5. Logging responses">
        <p>
          {"When results come back, you log what changed at each bureau and decide on the next step. "}
          <a className="text-neon underline" href="/learn/review-credit-bureau-responses">{"How to review a credit bureau's dispute results"}</a>
          {" explains each kind of response."}
        </p>
      </Section>

      <Section title="What to check before you use one">
        <ul className="list-disc space-y-2 pl-6">
          {CHECKS.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        <p>
          {"The FTC's guidance on credit repair, at consumer.ftc.gov, sets out the warning signs of credit repair scams."}
        </p>
      </Section>
    </ArticleShell>
  );
}
