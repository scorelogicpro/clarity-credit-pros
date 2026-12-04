/**
 * Process education — plain-language explanation of how a dispute
 * works, what each side must do, and what happens next.
 *
 * This is general education, not legal advice. Every statutory
 * statement cites a VERIFIED row in lib/legal/authorities.ts only
 * (checked by test: every citationId here must pass mayCite).
 * Anything the verified library does not cover is worded as a
 * general next step, never as a cited right. No guarantees: no
 * promise of deletion, score change, or any outcome. No invented
 * timelines — only the statutory periods the verified rows support.
 */

export interface ProcessStep {
  title: string;
  body: string;
  /** Verified authority id, or null when the step states a general
   *  process fact rather than a statutory duty. */
  citationId: string | null;
  /** The citation as shown to the consumer, e.g. "15 U.S.C. § 1681i". */
  citationText: string | null;
}

export const PROCESS_STEPS: ProcessStep[] = [
  {
    title: "1. You dispute with the bureau that reported it",
    body: "Each dispute goes to the bureau whose report shows the item — Experian, Equifax, or TransUnion. The letter names the account, the field that is wrong, and what should happen to it, and it is sent by certified mail so there is a delivery record.",
    citationId: null,
    citationText: null,
  },
  {
    title: "2. The bureau has 30 days from receipt to investigate",
    body: "Once the bureau receives your dispute, it must complete its reinvestigation within 30 days. That period becomes 45 days if you send additional relevant information during the 30 days, or if the dispute follows a free annual report. The clock runs from the delivery date, not the day you mailed it — that is why the tracking page records the receipt date.",
    citationId: "fcra-1681i",
    citationText: "15 U.S.C. § 1681i",
  },
  {
    title: "3. The bureau tells the furnisher",
    body: "Within 5 business days of receiving your dispute, the bureau must notify the furnisher — the creditor or collector that supplied the information — and send it the relevant information you provided.",
    citationId: "fcra-1681i",
    citationText: "15 U.S.C. § 1681i",
  },
  {
    title: "4. The furnisher must investigate",
    body: "After the bureau's notice, the furnisher must investigate, review the information the bureau sent, and report back. If the information is inaccurate, incomplete, or cannot be verified, the furnisher must correct it with every bureau it reported to.",
    citationId: "fcra-1681s-2b",
    citationText: "15 U.S.C. § 1681s-2(b)",
  },
  {
    title: "5. You get the results in writing",
    body: "Within 5 business days after the reinvestigation is complete, the bureau must send you the results in writing, along with a free copy of your report if anything changed.",
    citationId: "fcra-1681i",
    citationText: "15 U.S.C. § 1681i",
  },
  {
    title: "6. “Verified” does not mean true",
    body: "If an item comes back verified, it means the bureau says the furnisher confirmed it — not that it is right. You can ask the bureau to describe the procedure it used, re-dispute with new evidence (a statement, a payoff letter, a payment record), or dispute directly with the furnisher. Your game plan's round 2 covers each of these in order.",
    citationId: "fcra-1681i",
    citationText: "15 U.S.C. § 1681i(a)(7)",
  },
  {
    title: "7. What a dispute cannot do",
    body: "A dispute can only remove or correct information that is inaccurate, incomplete, or unverifiable. Accurate information stays — even when it hurts. If an account or public record is current and accurate, this plan does not dispute it, and no one here will dispute it as if it were wrong.",
    citationId: null,
    citationText: null,
  },
];

export interface RoundTwoOutcome {
  outcome: "verified" | "deleted-or-corrected" | "no-response";
  title: string;
  intro: string;
  steps: string[];
}

export const ROUND_TWO_OUTCOMES: RoundTwoOutcome[] = [
  {
    outcome: "verified",
    title: "If an item comes back verified",
    intro: "Verified means the bureau says the furnisher confirmed the item — not that it is right. Work the steps in order.",
    steps: [
      "Ask the bureau to describe the procedure it used to verify the item (15 U.S.C. § 1681i(a)(7)). Keep the request in writing.",
      "Re-dispute with new evidence — a statement, payoff or settlement letter, or payment record that establishes the correct value. A bare repeat of the first letter is not new evidence.",
      "Dispute directly with the furnisher. Check first whether a direct dispute applies to that furnisher and that item — the direct-dispute rules have exceptions, and a letter sent to the wrong place wastes a round.",
      "Keep every response letter and mailing receipt. The tracking page records each round, so the next move is always based on the record, not on memory.",
    ],
  },
  {
    outcome: "deleted-or-corrected",
    title: "If an item is deleted or corrected",
    intro: "That is the result the dispute asked for. Confirm it, then move on to the next round.",
    steps: [
      "Check the next copy of that bureau's report to confirm the change is actually there.",
      "Keep the bureau's results letter with your records.",
      "If other bureaus still show the same item, dispute it with each of them — a correction at one bureau does not automatically fix the others.",
    ],
  },
  {
    outcome: "no-response",
    title: "If the bureau does not answer by the deadline",
    intro: "The response deadline runs from the receipt date the tracking page records. If it passes with no answer, do not assume the item was deleted.",
    steps: [
      "Follow up in writing, with the certified-mail receipt that proves when the bureau received the dispute.",
      "State the receipt date and the deadline that ran from it, and ask for the written results.",
      "Keep the follow-up and its receipt with the original dispute. The tracking page flags items past deadline with no response so none of them is forgotten.",
    ],
  },
];

/**
 * What weak credit costs, in plain words. General consequences
 * only — no invented statistics, no figures beyond the calculator
 * on this page.
 */
export const COST_OF_CREDIT_NOTES: string[] = [
  "A higher rate on the same loan means a higher monthly payment and more total interest — the calculator above shows the difference on a loan you choose.",
  "Some lenders ask for a larger deposit, or turn the application down, when the report shows unpaid collections, charge-offs, or recent late payments.",
  "Landlords and some employers also read credit reports. A report with errors can cost a housing application even when the underlying account is not yours or is wrong.",
  "Fixing the errors on the report does not guarantee a lower rate — a lender looks at income, the loan, and the market too. It removes the errors that were working against you.",
];

export const EDUCATION_DISCLAIMER =
  "Clarity Credit Pros is not a law firm and does not provide legal advice. Nothing here promises a deletion, a score change, or any outcome.";
