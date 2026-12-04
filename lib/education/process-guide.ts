/**
 * Plain-language process guide (2026-11-22, owner instruction): what
 * happens after the driver's license, utility bill and credit reports
 * are uploaded, what the audit checks and what its results mean, and
 * how the dispute game plan runs — with freezing the secondary
 * bureaus as step 1. One source for the onboarding wizard, the audit
 * page and the game plan, so the three never tell different stories.
 */

import type { CardGroup, FindingClass, FindingRemedy, FindingSeverity } from "@/lib/audit/types";

export interface GuideStage {
  id: "documents" | "reading" | "linking" | "first-look" | "audit" | "game-plan";
  title: string;
  /** What is happening, in plain words. */
  body: string;
  /** What the consumer does at this stage (null: nothing). */
  yourPart: string | null;
}

export const AFTER_UPLOAD_STAGES: GuideStage[] = [
  {
    id: "documents",
    title: "Your ID and proof of address are saved",
    body:
      "Your driver's license and utility bill are stored encrypted. They are printed as enclosures with every dispute letter, because a bureau must be able to confirm the letter comes from you before it investigates. Nothing is sent anywhere yet.",
    yourPart: null,
  },
  {
    id: "reading",
    title: "Reading your credit reports, page by page",
    body:
      "Each report is read page by page. Every account, balance, date, credit limit, payment-history month, status and remark is captured exactly as printed, along with every inquiry, public record, name, address and employer. The bar below counts the pages as they are read. A dense page is read again on its own, so no page is skipped. Account numbers are copied as the bureau prints them, but only the first 6 or last 4 characters are ever kept.",
    yourPart: "Nothing — keep this page open or come back later; the reading continues either way.",
  },
  {
    id: "linking",
    title: "Lining up each account across the three bureaus",
    body:
      "The same account often looks different on each report: \"AMEX\" on one, \"AMERICAN EXPRESS\" on another, the start of the number on TransUnion and the end of it on Equifax. Each account is matched across Experian, Equifax and TransUnion by creditor, the printed part of the number, the open date and the amounts, so the three versions can be compared field by field.",
    yourPart: null,
  },
  {
    id: "first-look",
    title: "Your First Look",
    body:
      "A quick count appears as soon as the first report is read: how many accounts were found, how many are negative, and how many need a closer look. It is a preview, not the audit.",
    yourPart: "Read it — it shows what was found on each report.",
  },
  {
    id: "audit",
    title: "The full audit",
    body:
      "Every account is checked field by field against the Metro 2® reporting format and the Fair Credit Reporting Act: dates that do not add up, balances or past-due amounts after a charge-off, an account re-aged to stay on your report longer, items past the reporting period (15 U.S.C. § 1681c), the three bureaus reporting the same account differently (15 U.S.C. § 1681e(b)), missing dispute notations (§ 1681s-2(a)(3)), and inquiries with no permissible purpose (§ 1681b). Every finding names the account, the field, what the report says, why it is wrong and what to ask for.",
    yourPart: "Answer any question an item needs (for example, \"Is this account yours?\").",
  },
  {
    id: "game-plan",
    title: "Your dispute game plan",
    body:
      "The plan puts everything in order. Step 1 is freezing the secondary bureaus. Step 2 fixes the identity section of each report. Step 3 sends the round 1 dispute letters, one per bureau, strongest items first. Round 2 follows when the bureaus answer. Each step says what it does, why it comes in that order and what you need.",
    yourPart: "Review the plan, then approve the letters.",
  },
];

/** Step 1 of every game plan: freeze the secondary bureaus. */
export const SECONDARY_FREEZE_STEP = {
  title: "Step 1 — Freeze the secondary bureaus",
  why:
    "Experian, Equifax and TransUnion are not the only companies that keep a file on you. Specialty consumer reporting agencies — Innovis, LexisNexis/SageStream, ChexSystems, Clarity, MicroBilt, Teletrack, CoreLogic Credco and others — sell reports to lenders, banks, landlords and the big three themselves. Freezing them first closes those files to new lenders while your disputes are pending, so nobody can open credit in your name with a report pulled from them, and the files that feed the big three stop changing under you. Freezes at the specialty agencies are generally free; the Freeze Center shows each agency's own terms.",
  whatHappens: [
    "The Freeze Center opens with your name, address, date of birth and SSN last four already filled in from what you entered here.",
    "Each agency gets its own freeze request — online where the agency offers it, by mail where it does not — with your ID and utility bill enclosed.",
    "Each agency sends a confirmation, and most send a PIN or password for lifting the freeze later. Keep them. (The three nationwide bureaus must freeze within one business day of an online or phone request and three business days of a mail request — 15 U.S.C. § 1681c-1(i); the specialty agencies set their own timelines.)",
    "Record each confirmation in the Freeze Center. Your dispute letters go out once the freezes are requested; you do not have to wait for every confirmation.",
  ],
  cta: "Open the Freeze Center",
} as const;

export const CLASS_EXPLAINED: Record<FindingClass, string> = {
  "Confirmed inaccuracy":
    "The report itself proves the information is wrong — for example, a date that cannot be right next to another date on the same account. This is the strongest kind of finding.",
  "Confirmed inconsistency":
    "The bureaus report the same account differently, so at least one of them is wrong. The bureau must follow reasonable procedures to report accurately (15 U.S.C. § 1681e(b)).",
  "Potential inaccuracy requiring verification":
    "Something on the report does not look right, but it needs a record (a statement, a payoff letter) or your answer to confirm it.",
  "Incomplete reporting":
    "A required piece of information is missing — for example, a dispute notation or a date of first delinquency. Incomplete reporting is inaccurate reporting.",
  "Unsupported allegation":
    "Nothing on the report backs this up yet. It is listed so it is not lost, but it is not disputed until there is support for it.",
  "No identifiable reporting issue":
    "Nothing was found wrong. Accurate information stays on the report, and it is not disputed.",
};

export const REMEDY_EXPLAINED: Record<FindingRemedy, string> = {
  Delete: "The item should come off the report entirely.",
  Correct: "The item stays, but the wrong field must be fixed.",
  Block: "The item results from identity theft and must be blocked (15 U.S.C. § 1681c-2).",
  "Mark disputed": "The item must show that you dispute it.",
  "Investigate/verify": "The bureau must investigate and verify the item with the furnisher, or delete it if it cannot.",
};

export const SEVERITY_EXPLAINED: Record<FindingSeverity, string> = {
  Critical: "Directly damages your score or your file's accuracy; goes first.",
  High: "A clear reporting violation with real impact.",
  Moderate: "A real problem with smaller impact.",
  Low: "Minor, but still worth fixing.",
};

export const GROUP_EXPLAINED: Record<CardGroup, string> = {
  "Being disputed": "These accounts have findings strong enough to dispute now. They go into your round 1 letters.",
  "Needs your answer": "These accounts may have a problem, but only you can confirm it (is it yours, was it paid, when). Answer the question and the item joins your letters.",
  "Looks accurate": "Nothing was found wrong with these accounts. If you know something is wrong, tell us what and why and the account is checked again.",
};
