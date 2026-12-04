/**
 * § 1022.43 direct-dispute applicability evaluation — Master Prompt
 * Part III §8 (Regulation V, 12 CFR Part 1022).
 *
 * This module is CLIENT-SAFE: it has no Node imports, so the
 * documents page can compute the same live "applies / does not
 * apply" preview the server computes when it records the check.
 * The rule lives here exactly once — lib/documents/furnisher.ts
 * (recordFurnisherCheck, server-side) calls this same function, so
 * the preview and the recorded check can never disagree.
 *
 * The rule: a direct furnisher dispute applies only when every one
 * of these holds —
 *  - the dispute concerns a covered subject (liability, account
 *    terms, performance/history, or other information bearing on
 *    creditworthiness);
 *  - it is sent to the address the furnisher designates for
 *    disputes (or any business address where none is designated) —
 *    and that address is recorded, because a letter with no
 *    address cannot be sent;
 *  - it identifies the account and the specific information
 *    disputed, states the basis, and includes supporting
 *    documentation;
 *  - no § 1022.43 exception applies — including the
 *    credit-repair-organization exception (a dispute prepared by a
 *    credit repair organization is not a direct dispute).
 * Anything else records a check that does not apply, with the
 * reasons, and no Doc G letter is ever produced from it.
 */

/** The consumer's answers to the § 1022.43 check questions. */
export interface FurnisherCheckAnswers {
  furnisherName: string;
  /** The confirmed dispute address — the address the furnisher
   *  designates for disputes, as printed on the report or
   *  statement, or a business address where none is designated.
   *  Prefilled from the extracted furnisher address when the
   *  report shows one; the consumer confirms or corrects it.
   *  An empty address means no letter can be addressed. */
  furnisherAddress: string;
  /** The dispute concerns a covered subject. */
  coveredSubject: boolean;
  /** Sent to the address the furnisher designates for disputes, or
   *  any business address if none is designated. */
  sentToDesignatedAddress: boolean;
  identifiesAccount: boolean;
  identifiesDisputedInformation: boolean;
  statesBasis: boolean;
  includesSupportingDocumentation: boolean;
  /** One of the § 1022.43 exceptions, or null. */
  exceptionApplies: string | null;
}

/** The six § 1022.43 exceptions. */
export const FURNISHER_CHECK_EXCEPTIONS: readonly string[] = [
  "identifying information",
  "inquiries",
  "public-record-derived information",
  "fraud alerts",
  "information from another furnisher",
  "credit-repair-organization-prepared dispute",
];

/** Evaluate the § 1022.43 check from the consumer's answers. */
export function evaluateFurnisherCheck(answers: FurnisherCheckAnswers): { applicable: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!answers.furnisherAddress || answers.furnisherAddress.trim().length === 0)
    reasons.push("No dispute address is recorded for the furnisher — the letter cannot be addressed.");
  if (!answers.coveredSubject) reasons.push("The dispute does not concern a covered subject under § 1022.43.");
  if (!answers.sentToDesignatedAddress)
    reasons.push("The dispute is not sent to the furnisher's designated dispute address (or any business address where none is designated).");
  if (!answers.identifiesAccount) reasons.push("The dispute does not identify the account.");
  if (!answers.identifiesDisputedInformation) reasons.push("The dispute does not identify the specific information disputed.");
  if (!answers.statesBasis) reasons.push("The dispute does not state the basis for the dispute.");
  if (!answers.includesSupportingDocumentation) reasons.push("Supporting documentation is not included.");
  if (answers.exceptionApplies) {
    if (!FURNISHER_CHECK_EXCEPTIONS.includes(answers.exceptionApplies)) {
      reasons.push(`"${answers.exceptionApplies}" is not a recognised § 1022.43 exception.`);
    } else {
      reasons.push(`§ 1022.43 exception applies: ${answers.exceptionApplies}. A direct furnisher dispute is not available for this item.`);
    }
  }
  const applicable =
    typeof answers.furnisherAddress === "string" &&
    answers.furnisherAddress.trim().length > 0 &&
    answers.coveredSubject &&
    answers.sentToDesignatedAddress &&
    answers.identifiesAccount &&
    answers.identifiesDisputedInformation &&
    answers.statesBasis &&
    answers.includesSupportingDocumentation &&
    answers.exceptionApplies === null;
  if (applicable)
    reasons.push(
      "Direct dispute under § 1022.43 applies: covered subject, designated address, account and disputed information identified, basis stated, supporting documentation included, no exception applies.",
    );
  return { applicable, reasons };
}
