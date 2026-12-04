/**
 * Identity Protection Mode — Master Prompt Part IV Module 10, I.9.
 *
 * Opens when an onboarding session is flagged `identity_theft`
 * (Session 1 flag; test 16). It adds the §7 identity-theft questions
 * to the confirmation checklist and builds an Identity Protection
 * Action Plan listing every recommended step and the documentation
 * required.
 *
 * 15 U.S.C. § 1681c-2 is evaluated separately: no identity-theft
 * block request is drafted until all four elements are in hand —
 * proof of identity, an identity theft report, identification of the
 * information, and the consumer's statement that it does not relate
 * to any transaction by the consumer. An identity theft report does
 * not automatically require every specialty database to implement the
 * same restriction.
 */

import { findAuthority, mayCite } from "@/lib/legal/authorities";
import type { IdentityProtectionMode, IdentityTheftElementEvidence, IdentityTheftElements } from "./types";

/** No evidence recorded for any element. */
export const EMPTY_ELEMENT_EVIDENCE: IdentityTheftElementEvidence = {
  proofOfIdentity: null,
  identityTheftReport: null,
  identificationOfInformation: null,
  consumerStatement: null,
};

/** Normalize a partial evidence record: a blank or missing reference
 *  is no evidence (null); a recorded reference is kept trimmed. */
export function normalizeElementEvidence(
  evidence: Partial<IdentityTheftElementEvidence> | undefined,
): IdentityTheftElementEvidence {
  const out: IdentityTheftElementEvidence = { ...EMPTY_ELEMENT_EVIDENCE };
  for (const key of Object.keys(EMPTY_ELEMENT_EVIDENCE) as (keyof IdentityTheftElements)[]) {
    const value = evidence?.[key];
    out[key] = typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
  }
  return out;
}

/** Merge a mode's recorded evidence with a partial update, then
 *  force any element with no recorded evidence back to false: a
 *  checkbox alone never puts an element in hand. */
function applyElementsWithEvidence(
  elements: IdentityTheftElements,
  evidence: IdentityTheftElementEvidence,
): { elements: IdentityTheftElements; evidence: IdentityTheftElementEvidence } {
  const nextElements = { ...elements };
  for (const key of Object.keys(EMPTY_ELEMENT_EVIDENCE) as (keyof IdentityTheftElements)[]) {
    if (!evidence[key]) nextElements[key] = false;
  }
  return { elements: nextElements, evidence };
}

let modeCounter = 0;
/**
 * Hydration: advance the id counter past the highest persisted id
 * so a record created after a restart never reuses an id (which
 * would overwrite the hydrated record in memory and upsert over
 * its Postgres row).
 */
export function __advanceCounterForHydration(minimum: number): void {
  if (minimum > modeCounter) modeCounter = minimum;
}


/** The §7 identity-theft questions added to the confirmation checklist (test 16). */
export const IDENTITY_THEFT_QUESTIONS = [
  "Is this account yours?",
  "Did you open this account, or did someone open it using your information?",
  "Do you recognize this inquiry?",
  "Has someone used your information without your permission?",
  "Do you have an FTC Identity Theft Report?",
  "Do you have a police report?",
] as const;

/** The four § 1681c-2 elements, in the statute's own terms. */
export const IDENTITY_THEFT_ELEMENT_NAMES: { key: keyof IdentityTheftElements; label: string }[] = [
  { key: "proofOfIdentity", label: "Proof of identity" },
  { key: "identityTheftReport", label: "Identity theft report" },
  { key: "identificationOfInformation", label: "Identification of the information to be blocked" },
  { key: "consumerStatement", label: "Consumer's statement that the information does not relate to any transaction by the consumer" },
];

/** An element is in hand only when its checkbox is set AND its
 *  evidence is recorded. A missing checkbox or a missing evidence
 *  reference both leave the element out of hand. */
export function identityTheftElementsMissing(
  elements: IdentityTheftElements,
  evidence: IdentityTheftElementEvidence,
): (keyof IdentityTheftElements)[] {
  return (Object.keys(elements) as (keyof IdentityTheftElements)[]).filter(
    (k) => !elements[k] || !evidence[k] || evidence[k].trim().length === 0,
  );
}

/** A block request is drafted only when all four § 1681c-2 elements
 *  are in hand — checkbox set and evidence recorded for each. */
export function canDraftBlockRequest(
  elements: IdentityTheftElements,
  evidence: IdentityTheftElementEvidence,
): boolean {
  return identityTheftElementsMissing(elements, evidence).length === 0;
}

export interface OpenModeInput {
  consumerId: string;
  ftcIdentityTheftReport: boolean;
  policeReport: boolean;
  fraudulentAccountDocumentation: boolean;
  unauthorizedInquiryDocumentation: boolean;
  identityVerificationCorrespondence: boolean;
  elements: IdentityTheftElements;
  /** Evidence recorded for the elements at open time, if any.
   *  An element claimed true without its evidence is normalized to
   *  false — nothing starts in hand on a checkbox alone. */
  elementEvidence?: Partial<IdentityTheftElementEvidence>;
}

export function openIdentityProtectionMode(input: OpenModeInput): IdentityProtectionMode {
  modeCounter += 1;
  const actionPlan: IdentityProtectionMode["actionPlan"] = [
    { step: "Place security freezes at the three nationwide bureaus", documentationRequired: "Government-issued photo identification; proof of current address" },
    { step: "Place an initial fraud alert (1 year) or an extended fraud alert (7 years) where an identity theft report is on file", documentationRequired: "Bureau confirmation number for each alert" },
    { step: "Request your consumer disclosures from the specialty agencies you select", documentationRequired: "Government-issued photo identification; proof of current address" },
    { step: "Place freezes at the specialty agencies you select", documentationRequired: "Government-issued photo identification; proof of current address; the agency's own freeze procedure, verified from an official source" },
    { step: "Collect the § 1681c-2 elements for any identity-theft block request", documentationRequired: "Proof of identity; identity theft report; identification of the information; your statement that it does not relate to any transaction by you" },
    { step: "Review every account the audit found and confirm each one before any dispute is drafted", documentationRequired: "Your answers on the confirmation cards" },
  ];
  if (!input.ftcIdentityTheftReport) {
    actionPlan.push({ step: "File an FTC Identity Theft Report at IdentityTheft.gov if you have not already", documentationRequired: "Your account details and the facts of the theft, as you know them" });
  }
  if (!input.policeReport) {
    actionPlan.push({ step: "Consider a police report — some agencies ask for one with a block request", documentationRequired: "Your FTC Identity Theft Report and identification" });
  }
  const { elements, evidence } = applyElementsWithEvidence(
    input.elements,
    normalizeElementEvidence(input.elementEvidence),
  );
  const mode: IdentityProtectionMode = {
    id: `ipm-${modeCounter.toString(16).padStart(8, "0")}`,
    consumerId: input.consumerId,
    openedAt: new Date().toISOString(),
    status: "open",
    openedFromFlag: "identity_theft",
    ftcIdentityTheftReport: input.ftcIdentityTheftReport,
    policeReport: input.policeReport,
    fraudulentAccountDocumentation: input.fraudulentAccountDocumentation,
    unauthorizedInquiryDocumentation: input.unauthorizedInquiryDocumentation,
    identityVerificationCorrespondence: input.identityVerificationCorrespondence,
    elements,
    elementEvidence: evidence,
    confirmationQuestions: [...IDENTITY_THEFT_QUESTIONS],
    actionPlan,
    blockRequestEligible: canDraftBlockRequest(elements, evidence),
  };
  return mode;
}

/** Update the § 1681c-2 elements on an open mode (evidence arrives
 *  over time). Evidence may be recorded in the same call; an element
 *  set true without its evidence recorded stays false, and clearing
 *  an element's evidence unchecks it. The block-request gate is
 *  recomputed. A mode rebuilt from typed rows before a snapshot
 *  exists carries no evidence and is treated as having none. */
export function updateIdentityTheftElements(
  mode: IdentityProtectionMode,
  elements: Partial<IdentityTheftElements>,
  evidence?: Partial<IdentityTheftElementEvidence>,
): IdentityProtectionMode {
  const mergedEvidence = normalizeElementEvidence({
    ...(mode.elementEvidence ?? EMPTY_ELEMENT_EVIDENCE),
    ...(evidence ?? {}),
  });
  const { elements: nextElements, evidence: nextEvidence } = applyElementsWithEvidence(
    { ...mode.elements, ...elements },
    mergedEvidence,
  );
  const next = { ...mode, elements: nextElements, elementEvidence: nextEvidence };
  next.blockRequestEligible = canDraftBlockRequest(next.elements, next.elementEvidence);
  return next;
}

/** The § 1681c-2 authority, cited only from the verified library. */
export function blockAuthorityCitation(): string {
  if (!mayCite("fcra-1681c-2")) return "§ 1681c-2 is not in the verified authority library; no block is drafted until it is verified.";
  const a = findAuthority("fcra-1681c-2");
  return a ? a.citation : "";
}
