/**
 * § 1022.43 direct-dispute applicability check — Master Prompt
 * Part III §8 (Regulation V, 12 CFR Part 1022).
 *
 * Run BEFORE every furnisher letter (Doc G, test 8). A furnisher
 * letter is not produced until this check is recorded. The check is
 * stored with the finding so the letter, the gate, and the audit
 * trail all read the same record.
 */

import { createHash } from "crypto";
import type { Finding } from "@/lib/audit/types";
import type { FurnisherCheck } from "./types";
import { evaluateFurnisherCheck, FURNISHER_CHECK_EXCEPTIONS } from "./furnisher-check";
import type { FurnisherCheckAnswers } from "./furnisher-check";
import { getFurnisherCheck, listFurnisherChecks, saveFurnisherCheck } from "./store";

export { getFurnisherCheck, listFurnisherChecks, saveFurnisherCheck };

export type { FurnisherCheckAnswers } from "./furnisher-check";
export { FURNISHER_CHECK_EXCEPTIONS } from "./furnisher-check";

export interface FurnisherCheckInput extends FurnisherCheckAnswers {
  finding: Finding;
}

/** Record the § 1022.43 check for one finding. The applicability
 *  rule itself lives in evaluateFurnisherCheck (client-safe, shared
 *  with the documents page preview) — this function only stamps
 *  the record. S6-26: the check is PERSISTED in the documents
 *  store, so the compliance view can show its outcome (applicable /
 *  not applicable / credit-repair-organization exception + date)
 *  instead of only the check id carried on the Doc G letter. */
export function recordFurnisherCheck(input: FurnisherCheckInput): FurnisherCheck {
  const { applicable, reasons } = evaluateFurnisherCheck(input);
  const check: FurnisherCheck = {
    id: `fc-${createHash("sha256").update(`${input.finding.id}:${new Date().toISOString()}`).digest("hex").slice(0, 12)}`,
    findingId: input.finding.id,
    furnisherName: input.furnisherName,
    furnisherAddress: input.furnisherAddress.trim(),
    coveredSubject: input.coveredSubject,
    sentToDesignatedAddress: input.sentToDesignatedAddress,
    identifiesAccount: input.identifiesAccount,
    identifiesDisputedInformation: input.identifiesDisputedInformation,
    statesBasis: input.statesBasis,
    includesSupportingDocumentation: input.includesSupportingDocumentation,
    exceptionApplies: input.exceptionApplies,
    applicable,
    reasons,
    recordedAt: new Date().toISOString(),
  };
  saveFurnisherCheck(check);
  return check;
}
