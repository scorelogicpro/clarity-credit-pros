/**
 * The /learn library (content plan clusters 5, 9 and 13, drafted
 * 2026-11-28). One entry per article; the hub, the sitemap dates, the
 * JSON-LD and the related-reading links all read from this list, so a
 * new article is one entry here plus its page file.
 *
 * `updated` is the date the article's visible content last changed.
 * Set it to the publish date on the day the article goes live.
 */
export interface LearnArticle {
  path: string;
  title: string;
  description: string;
  /** Short label for cards and related-reading links. */
  label: string;
  updated: string;
}

export const LEARN_HUB = {
  path: "/learn",
  title: "Learn: credit reporting, explained",
  description:
    "Plain-English guides to how credit reports are built, how to compare Experian, Equifax and TransUnion, and what the Fair Credit Reporting Act requires of bureaus and furnishers.",
  updated: "2026-11-28",
} as const;

export const LEARN_ARTICLES: LearnArticle[] = [
  {
    path: "/learn/compare-three-credit-reports",
    title: "How to compare your three credit reports",
    label: "Compare your three credit reports",
    description:
      "A field-by-field method for comparing your Experian, Equifax and TransUnion reports: why they differ, what to line up, which dates control how long items stay, and how to document what's wrong.",
    updated: "2026-11-28",
  },
  {
    path: "/learn/metro-2-credit-reporting",
    title: "Metro 2 credit reporting, explained",
    label: "Metro 2 credit reporting, explained",
    description:
      "What the Metro 2 Format is, how lenders and collectors use it to report your accounts, the fields that decide what your report says, and the inconsistencies worth checking.",
    updated: "2026-11-28",
  },
  {
    path: "/learn/glossary",
    title: "Credit reporting glossary",
    label: "Credit reporting glossary",
    description:
      "Credit reporting and Metro 2 terms in plain English, from account status codes and the date of first delinquency to reinvestigation, e-OSCAR and the FCRA sections behind each one.",
    updated: "2026-11-28",
  },
  {
    path: "/learn/how-to-audit-a-credit-report",
    title: "How to audit your credit report",
    label: "How to audit your credit report",
    description:
      "A complete credit report audit, section by section: personal information, every account, inquiries, public records and the dates that decide how long items stay, with what to log as you go.",
    updated: "2026-11-28",
  },
  {
    path: "/learn/identify-credit-reporting-errors",
    title: "How to identify credit reporting errors",
    label: "Identify credit reporting errors",
    description:
      "The kinds of credit reporting errors that show up most, from mixed files and wrong ownership to re-aged dates, duplicate debts and missing dispute flags, and how to tell an error from a normal difference.",
    updated: "2026-11-28",
  },
  {
    path: "/learn/document-credit-report-errors",
    title: "How to document credit report errors",
    label: "Document credit report errors",
    description:
      "How to build a dispute file a bureau or furnisher has to take seriously: dated reports, a findings log, the right proof for each kind of error, and a mailing record that fixes every deadline.",
    updated: "2026-11-28",
  },
  {
    path: "/learn/fcra-dispute-rights",
    title: "Your FCRA dispute rights",
    label: "Your FCRA dispute rights",
    description:
      "What the Fair Credit Reporting Act requires of bureaus under § 1681i and of furnishers under § 1681s-2 when you dispute: deadlines, notices, reinsertion limits and the right to add a statement.",
    updated: "2026-11-28",
  },
  {
    path: "/learn/review-credit-bureau-responses",
    title: "How to review a credit bureau's dispute results",
    label: "Review credit bureau dispute results",
    description:
      "What a bureau's results letter must contain, what verified, updated and deleted mean, and the next steps the FCRA gives you when a dispute comes back verified.",
    updated: "2026-11-28",
  },
  {
    path: "/learn/how-data-furnishers-report",
    title: "How data furnishers report your credit",
    label: "How data furnishers report your credit",
    description:
      "Who furnishes the information on your credit report, how and when they report it, and the accuracy, notice and investigation duties federal law puts on them.",
    updated: "2026-11-28",
  },
  {
    path: "/learn/how-self-service-dispute-software-works",
    title: "How self-service credit dispute software works",
    label: "How self-service dispute software works",
    description:
      "What self-service credit dispute software does, from reading your reports to drafting letters and tracking deadlines, what stays your decision, and what to check before you use one.",
    updated: "2026-11-28",
  },
  {
    path: "/learn/what-is-credit-enforcement",
    title: "What is credit enforcement?",
    label: "What is credit enforcement?",
    description:
      "Credit enforcement means using the accuracy rights the Fair Credit Reporting Act gives you, with evidence and deadlines, to make bureaus and furnishers report your file correctly. Here's what that involves.",
    updated: "2026-11-28",
  },
  {
    path: "/learn/dispute-deadline-calculator",
    title: "Credit dispute deadline calculator",
    label: "Dispute deadline calculator",
    description:
      "Enter the date a bureau or furnisher received your dispute and see the 30-day or 45-day investigation deadline under 15 U.S.C. § 1681i, plus the five-business-day notice dates.",
    updated: "2026-11-28",
  },
];

export function learnArticle(path: string): LearnArticle {
  const a = LEARN_ARTICLES.find((x) => x.path === path);
  if (!a) throw new Error(`Unknown /learn article: ${path}`);
  return a;
}
