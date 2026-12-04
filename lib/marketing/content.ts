/**
 * Marketing content — shared data for the public marketing site.
 *
 * Copy provenance (see MARKETING-SITE-REPORT.md):
 * - Headline, offer, violation library, FAQ, authority
 *   cards, evidence package, and legal stance are carried over from the
 *   live site https://claritycreditpros.com (fetched 2026-11-18 23:40 UTC;
 *   unchanged since the 2026-11-17 verification in the scope draft).
 * - Terms / Privacy / Cancellation wording is carried over verbatim from
 *   the live site's pages (last updated November 9, 2026).
 * - PRICING IS NO LONGER THE LIVE SITE'S: michael decided 2026-11-19
 *   that pricing is a 3-day free trial, then $49 per month, with NO
 *   $99 setup fee (customers pay their own mailing through
 *   LetterStream). The old "$99 one-time setup + $49/month" plan was
 *   removed from PLANS, the calculator, the pricing page, the FAQ, and
 *   the Terms on 2026-11-19. The counsel brief PDF (drafted for
 *   $99+$49) is now outdated and must be revised before it goes to
 *   counsel; the CR-01 gate now covers the new arrangement.
 * - Every statute citation below maps to a VERIFIED row in
 *   lib/legal/authorities.ts (checked by tests/marketing.test.ts via
 *   mayCite). Metro 2 is an industry standard, not a statute, so
 *   Metro-2-only items carry no authority id. Nothing here cites the two
 *   unverified case rows (Richardson v. Equifax, White v. TransUnion).
 *
 * Nothing in this file promises a deletion, a score change, or any
 * outcome. Paid enrollment stays OFF (CR-01): plans are shown for
 * information and every CTA leads to the free scan (/onboarding).
 */

import { mayCite } from "@/lib/legal/authorities";

/** The legal stance, shown on every marketing page. Live-site wording. */
export const LEGAL_DISCLAIMER =
  "Clarity Credit Pros is not a law firm and does not provide legal advice. " +
  "Information is for educational purposes. We do not guarantee that any item " +
  "will be corrected or removed. Results vary. You review every finding and " +
  "approve every letter before anything is sent.";

export const OPERATOR = "Score Logic Pro LLC";
export const CONTACT_EMAIL = "info@claritycreditpros.com";
/** Contact printed inside the Terms / Privacy / Cancellation pages.
 *  The live site's pages used support@credit-enforcement.com; michael
 *  decided 2026-11-18 that info@claritycreditpros.com is the contact,
 *  so the rebuild uses it here (same as CONTACT_EMAIL above). */
export const LEGAL_PAGES_CONTACT = "info@claritycreditpros.com";

export const HERO_HEADLINE =
  "Stop Arguing With The Credit Bureaus. Make Them Prove Every Negative Account.";

export const HERO_SUBHEAD =
  "Clarity Credit Pros uses AI-powered Metro 2 and FCRA compliance analysis to " +
  "identify potential reporting violations, organize your evidence, and help you " +
  "challenge inaccurate, unverifiable, and non-compliant credit reporting.";

export const FREE_SCAN_OFFER =
  "The free scan reviews your uploaded report and lists findings. You only pay " +
  "if you choose to generate dispute letters.";

export const CANCELLATION_LINE =
  "Your plan is billed and cancelled through MyFreeScoreNow under its Cancellation and Refund Policies. Disconnect Clarity Credit Pros any time from your account, or email info@claritycreditpros.com with the subject \"Cancel my plan\" — your 3-business-day cancellation right lets you cancel for any reason within 3 business days of linking.";

export const NO_CARD_LINE = "No credit card required • No score impact • You control every dispute";

/* ------------------------------------------------------------------ */
/* Pricing — Clarity Credit Pros (2026-12-04): the plan is a           */
/* MyFreeScoreNow membership, billed by MyFreeScoreNow (the payment    */
/* gateway). Monthly $49.99; quarterly, half-yearly and annual options */
/* at 10/15/20% off are chosen on MyFreeScoreNow. Clarity Credit Pros  */
/* never takes card data. The free scan stays free with no card.       */
/* Mailing is paid by the customer through LetterStream — delivery     */
/* partner costs are shown before sending, never bundled in the plan.  */
/* TRIAL_DAYS stays for the inherited Stripe path (BILLING_PROVIDER=   */
/* stripe) only; it is not a term of the MyFreeScoreNow plan.          */
/* ------------------------------------------------------------------ */

/** Stripe fallback only: length of the Stripe free trial in days. */
export const TRIAL_DAYS = 3;
/** Monthly plan price in cents (MyFreeScoreNow monthly billing option). */
export const MONTHLY_CENTS = 4999;

export interface Plan {
  id: "free" | "monthly";
  name: string;
  priceLine: string;
  monthlyCents: number;
  setupCents: number;
  bullets: string[];
  note?: string;
}

export const PLANS: Plan[] = [
  {
    id: "free",
    name: "Free Scan",
    priceLine: "$0",
    monthlyCents: 0,
    setupCents: 0,
    bullets: [
      "Upload your Experian, Equifax, or TransUnion report",
      "Metro 2 and FCRA findings listed per account",
      "No credit card, no score impact",
    ],
    note: "Dispute letters, delivery, and tracking need a plan.",
  },
  {
    id: "monthly",
    name: "Monthly Plan",
    priceLine: "$49.99 per month, billed by MyFreeScoreNow",
    monthlyCents: MONTHLY_CENTS,
    setupCents: 0,
    bullets: [
      "Three-bureau reports pulled straight into your file — no uploads",
      "Fresh reports every dispute round, re-pulled automatically",
      "Generate dispute letters you review and approve",
      "Send and track letters, with a response log",
      "Quarterly, half-yearly and annual billing at 10–20% off, chosen on MyFreeScoreNow",
      "Billed and cancelled through MyFreeScoreNow; no setup fee",
      "Mailing is paid by you through LetterStream, shown before you send",
    ],
  },
];

/** Deterministic plan math only — no outcome promises. */
export type PaidPlanId = "monthly";

/** Total cost in cents for `months` months (months clamped to 1–24)
 *  on the monthly MyFreeScoreNow billing option: $49.99 per month. */
export function planTotalCents(plan: PaidPlanId, months: number): number {
  const m = Math.min(24, Math.max(1, Math.floor(months)));
  void plan;
  return MONTHLY_CENTS * m;
}

/** Cost in cents when the plan is cancelled inside the 3-day trial. */
export function trialCancelledCents(): number {
  return 0;
}

/** Trial end date: 3 days after the start, as an ISO string. */
export function trialEndsAt(startedAt: Date): string {
  return new Date(startedAt.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000).toISOString();
}

export function formatDollars(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US")}`;
}

/* ------------------------------------------------------------------ */
/* Violation library — the 12 types from the live homepage, verbatim.  */
/* ------------------------------------------------------------------ */

export interface ViolationType {
  number: string;
  title: string;
  description: string;
  citation: string;
  /** Verified authority row id, or null for Metro-2-only items. */
  authorityId: string | null;
}

export const VIOLATION_TYPES: ViolationType[] = [
  {
    number: "01",
    title: "Date of First Delinquency Errors",
    description: "An incorrect delinquency anchor can distort aging and reporting timelines.",
    citation: "FCRA · Metro 2",
    authorityId: "fcra-1681c",
  },
  {
    number: "02",
    title: "Re-aging",
    description: "A refreshed or moved delinquency date can make an old account look newer than it is.",
    citation: "FCRA §1681c",
    authorityId: "fcra-1681c",
  },
  {
    number: "03",
    title: "Duplicate Accounts",
    description: "One obligation can appear as two tradelines after transfer, sale, or servicing changes.",
    citation: "FCRA §1681e(b)",
    authorityId: "fcra-1681e-b",
  },
  {
    number: "04",
    title: "Balance vs. Charge-Off Mismatch",
    description: "The reported balance does not reconcile with the charge-off amount or status.",
    citation: "Metro 2",
    authorityId: null,
  },
  {
    number: "05",
    title: "Wrong Account Status",
    description: "Current, closed, charged-off, and collection statuses can contradict other fields.",
    citation: "Metro 2",
    authorityId: null,
  },
  {
    number: "06",
    title: "Mixed Files",
    description: "Accounts or inquiries belonging to another consumer can appear on the wrong report.",
    citation: "FCRA §1681e(b)",
    authorityId: "fcra-1681e-b",
  },
  {
    number: "07",
    title: "Outdated Reporting",
    description: "Information may remain past the period generally permitted for reporting.",
    citation: "FCRA §1681c",
    authorityId: "fcra-1681c",
  },
  {
    number: "08",
    title: "Missing Date Opened",
    description: "Without an opening date, the account history cannot be fully validated.",
    citation: "Metro 2",
    authorityId: null,
  },
  {
    number: "09",
    title: "Incorrect ECOA Code",
    description: "The ownership code may not match who is actually responsible for the account.",
    citation: "Metro 2",
    authorityId: null,
  },
  {
    number: "10",
    title: "No Permissible Purpose Inquiry",
    description: "An inquiry may lack a documented permissible purpose for accessing the file.",
    citation: "FCRA §1681b",
    authorityId: "fcra-1681b",
  },
  {
    number: "11",
    title: "Furnisher Failed to Mark Disputed",
    description: "A disputed account may lack the required dispute notation.",
    citation: "FCRA §1681s-2",
    authorityId: "fcra-1681s-2a",
  },
  {
    number: "12",
    title: "Metro 2 Compliance Code Errors",
    description: "Special comment and compliance codes can contradict the reported account facts.",
    citation: "Metro 2",
    authorityId: null,
  },
];

/* ------------------------------------------------------------------ */
/* Violation Finder — EDUCATIONAL ONLY.                                */
/*                                                                     */
/* The finder shows the kinds of inconsistencies an enforcement-       */
/* focused audit looks for, by account type. It never claims to have   */
/* found violations in a real report and never shows simulated scan    */
/* results. Its only outcome is the disclaimer below plus a CTA to     */
/* the free scan, where the real audit engine runs after upload.       */
/* ------------------------------------------------------------------ */

export const FINDER_DISCLAIMER =
  "Examples only, not results. Your actual findings depend on the accounts, " +
  "dates, and balances in your report.";

export interface FinderCheck {
  title: string;
  severity: "HIGH" | "MEDIUM";
  description: string;
  citation: string;
  authorityId: string | null;
}

export type FinderAccountType =
  | "collection"
  | "charge-off"
  | "late-payment"
  | "inquiry"
  | "mixed-file";

export const FINDER_ACCOUNT_TYPES: { id: FinderAccountType; label: string }[] = [
  { id: "collection", label: "Collection account" },
  { id: "charge-off", label: "Charge-off account" },
  { id: "late-payment", label: "Late payment account" },
  { id: "inquiry", label: "Inquiry" },
  { id: "mixed-file", label: "Account that may not be mine" },
];

const FINDER_CHECKS: Record<FinderAccountType, FinderCheck[]> = {
  collection: [
    {
      title: "Re-aged delinquency date",
      severity: "HIGH",
      description: "A shifted delinquency date can extend how long the account appears to remain reportable.",
      citation: "FCRA §1681c(c) · Metro 2",
      authorityId: "fcra-1681c",
    },
    {
      title: "Account not marked as disputed",
      severity: "MEDIUM",
      description:
        "Once a furnisher is notified of a dispute, the account generally should carry the required dispute notation.",
      citation: "FCRA §1681s-2(a)(3)",
      authorityId: "fcra-1681s-2a",
    },
  ],
  "charge-off": [
    {
      title: "Balance vs. charge-off mismatch",
      severity: "HIGH",
      description: "The reported balance does not reconcile with the charge-off amount or status.",
      citation: "Metro 2",
      authorityId: null,
    },
    {
      title: "Date of first delinquency errors",
      severity: "HIGH",
      description: "An incorrect delinquency anchor can distort aging and reporting timelines.",
      citation: "FCRA §1681c",
      authorityId: "fcra-1681c",
    },
  ],
  "late-payment": [
    {
      title: "Wrong account status",
      severity: "MEDIUM",
      description: "Current, closed, charged-off, and collection statuses can contradict other fields.",
      citation: "Metro 2",
      authorityId: null,
    },
    {
      title: "Missing date opened",
      severity: "MEDIUM",
      description: "Without an opening date, the account history cannot be fully validated.",
      citation: "Metro 2",
      authorityId: null,
    },
  ],
  inquiry: [
    {
      title: "No permissible purpose inquiry",
      severity: "MEDIUM",
      description: "An inquiry may lack a documented permissible purpose for accessing the file.",
      citation: "FCRA §1681b",
      authorityId: "fcra-1681b",
    },
  ],
  "mixed-file": [
    {
      title: "Mixed files",
      severity: "HIGH",
      description: "Accounts or inquiries belonging to another consumer can appear on the wrong report.",
      citation: "FCRA §1681e(b)",
      authorityId: "fcra-1681e-b",
    },
  ],
};

/** The example checks an audit looks for in this account type. */
export function finderChecks(type: FinderAccountType): FinderCheck[] {
  return FINDER_CHECKS[type];
}

/** Every authority id used anywhere in marketing content must be citable. */
export function marketingAuthorityIds(): string[] {
  const ids = new Set<string>();
  for (const v of VIOLATION_TYPES) if (v.authorityId) ids.add(v.authorityId);
  for (const type of Object.keys(FINDER_CHECKS) as FinderAccountType[]) {
    for (const c of FINDER_CHECKS[type]) if (c.authorityId) ids.add(c.authorityId);
  }
  return [...ids];
}

export function allMarketingCitationsVerified(): boolean {
  return marketingAuthorityIds().every((id) => mayCite(id));
}

/* ------------------------------------------------------------------ */
/* FAQ — the 9 questions from the live site, verbatim.                 */
/* ------------------------------------------------------------------ */

export interface FaqItem {
  question: string;
  answer: string;
}

export const FAQ_ITEMS: FaqItem[] = [
  {
    question: "Who is this for?",
    answer:
      "People in the US disputing negative items on their own credit reports, such as collections, charge-offs, and late payments. It is not built for credit repair companies or attorneys managing client files, and no one disputes on your behalf.",
  },
  {
    question: "How much does it cost?",
    answer:
      "Uploading your report and seeing the findings is free, with no card. To generate, send, and track dispute letters you need a plan: a MyFreeScoreNow membership from $49.99 per month (quarterly, half-yearly and annual options are 10–20% off), billed by MyFreeScoreNow. Your three-bureau reports then import automatically every round. There is no setup fee. Mail postage is paid by you through LetterStream — costs are shown before you send. Clarity Credit Pros is paid a commission by MyFreeScoreNow when you enroll.",
  },
  {
    question: "Do you guarantee deletion?",
    answer:
      "No. We help you review and dispute potentially inaccurate / unverifiable information. Results vary.",
  },
  {
    question: "Do you dispute for me?",
    answer:
      "No. You review every finding, approve every letter, and choose how it is sent.",
  },
  {
    question: "Is this legal?",
    answer:
      "Yes. Consumers have the right to review their reports, dispute inaccurate information, and request investigations. The platform organizes that process around documentation and consumer-protection standards.",
  },
  {
    question: "Do I need a lawyer?",
    answer:
      "Not to review your report or organize documentation. Some consumers choose to consult a qualified attorney for complex matters. Clarity Credit Pros is not a law firm and does not provide legal advice.",
  },
  {
    question: "What bureaus do you support?",
    answer:
      "Experian, Equifax, and TransUnion reports, including account-level comparisons across bureaus.",
  },
  {
    question: "Will checking hurt my score?",
    answer:
      "This tool does not pull your score. Uploading your own report does not create a hard inquiry.",
  },
  {
    question: "Can I cancel?",
    answer:
      "Yes, anytime. Disconnect Clarity Credit Pros from your account or email info@claritycreditpros.com with the subject \"Cancel my plan\". Your plan is a MyFreeScoreNow membership, so its billing, cancellation and any refund follow MyFreeScoreNow's Cancellation and Refund Policies. Your 3-business-day cancellation right lets you cancel for any reason within 3 business days of linking; we disconnect you the same day.",
  },
];

/* ------------------------------------------------------------------ */
/* Authority — the four framework cards from the live homepage.        */
/* ------------------------------------------------------------------ */

export interface AuthorityCard {
  title: string;
  subtitle: string;
  description: string;
}

export const AUTHORITY_CARDS: AuthorityCard[] = [
  {
    title: "FCRA",
    subtitle: "Fair Credit Reporting Act",
    description: "Accuracy, privacy, and the right to dispute information in consumer reports.",
  },
  {
    title: "FACTA",
    subtitle: "Fair and Accurate Credit Transactions Act",
    description:
      "Amendments that strengthen accuracy, identity-theft protections, and consumer rights.",
  },
  {
    title: "Metro 2",
    subtitle: "Metro 2 Reporting Standards",
    description:
      "The industry format used to report account data consistently to the bureaus.",
  },
  {
    title: "CFPB",
    subtitle: "Consumer Financial Protection Bureau",
    description:
      "Regulatory guidance and complaint workflows for unresolved reporting concerns.",
  },
];

export const EVIDENCE_PACKAGE_ITEMS: string[] = [
  "Account-by-account audit",
  "Findings with citations",
  "Dispute letters you approve",
  "ID and proof-of-address enclosures",
  "Delivery tracking",
  "Response log",
];
