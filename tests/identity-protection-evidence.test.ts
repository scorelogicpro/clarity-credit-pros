/**
 * Identity Protection — § 1681c-2 evidence requirement (page-audit
 * Blockers 2 and 4, 2026-11-19).
 *
 * Every § 1681c-2 element counts as in hand only when its checkbox
 * is set AND its evidence reference is recorded. A checkbox alone
 * never flips eligibility, and no profile flag pre-ticks an element.
 * All data is synthetic (Jordan Lee).
 */

import { describe, expect, it } from "vitest";
import {
  canDraftBlockRequest,
  identityTheftElementsMissing,
  normalizeElementEvidence,
  openIdentityProtectionMode,
  updateIdentityTheftElements,
} from "@/lib/freeze/mode";
import type { IdentityTheftElementEvidence, IdentityTheftElements } from "@/lib/freeze/types";

const CONSUMER = "test-consumer-ip-evidence";

const ALL_FALSE: IdentityTheftElements = {
  proofOfIdentity: false,
  identityTheftReport: false,
  identificationOfInformation: false,
  consumerStatement: false,
};

const ALL_TRUE: IdentityTheftElements = {
  proofOfIdentity: true,
  identityTheftReport: true,
  identificationOfInformation: true,
  consumerStatement: true,
};

const ALL_EVIDENCE: IdentityTheftElementEvidence = {
  proofOfIdentity: "Driver's licence DL-1234",
  identityTheftReport: "FTC report 12345678",
  identificationOfInformation: "Experian account …1234",
  consumerStatement: "Signed consumer statement 2026-11-19",
};

function openMode(elements: IdentityTheftElements = ALL_FALSE, elementEvidence?: Partial<IdentityTheftElementEvidence>) {
  return openIdentityProtectionMode({
    consumerId: CONSUMER,
    ftcIdentityTheftReport: false,
    policeReport: false,
    fraudulentAccountDocumentation: false,
    unauthorizedInquiryDocumentation: false,
    identityVerificationCorrespondence: false,
    elements,
    elementEvidence,
  });
}

describe("§ 1681c-2 elements require evidence, not just a checkbox", () => {
  it("all four ticks with no evidence leave nothing in hand", () => {
    const mode = openMode();
    const updated = updateIdentityTheftElements(mode, ALL_TRUE);
    expect(updated.elements).toEqual(ALL_FALSE);
    expect(updated.blockRequestEligible).toBe(false);
    expect(canDraftBlockRequest(updated.elements, updated.elementEvidence!)).toBe(false);
    expect(identityTheftElementsMissing(updated.elements, updated.elementEvidence!)).toEqual([
      "proofOfIdentity",
      "identityTheftReport",
      "identificationOfInformation",
      "consumerStatement",
    ]);
  });

  it("a tick with its evidence recorded puts that element in hand, and only that one", () => {
    const mode = openMode();
    const updated = updateIdentityTheftElements(mode, { proofOfIdentity: true }, { proofOfIdentity: "Driver's licence DL-1234" });
    expect(updated.elements.proofOfIdentity).toBe(true);
    expect(updated.elements.identityTheftReport).toBe(false);
    expect(updated.elementEvidence!.proofOfIdentity).toBe("Driver's licence DL-1234");
    expect(updated.blockRequestEligible).toBe(false);
  });

  it("all four ticks, each with evidence, make a block request draftable", () => {
    const mode = openMode();
    const updated = updateIdentityTheftElements(mode, ALL_TRUE, ALL_EVIDENCE);
    expect(updated.elements).toEqual(ALL_TRUE);
    expect(updated.elementEvidence).toEqual(ALL_EVIDENCE);
    expect(updated.blockRequestEligible).toBe(true);
    expect(canDraftBlockRequest(updated.elements, updated.elementEvidence!)).toBe(true);
  });

  it("evidence recorded first, then a tick in a later call, still counts", () => {
    const mode = openMode();
    const withEvidence = updateIdentityTheftElements(mode, {}, ALL_EVIDENCE);
    expect(withEvidence.blockRequestEligible).toBe(false);
    const ticked = updateIdentityTheftElements(withEvidence, ALL_TRUE);
    expect(ticked.blockRequestEligible).toBe(true);
    expect(ticked.elementEvidence).toEqual(ALL_EVIDENCE);
  });

  it("clearing an element's evidence unchecks it and revokes eligibility", () => {
    const mode = openMode();
    const eligible = updateIdentityTheftElements(mode, ALL_TRUE, ALL_EVIDENCE);
    expect(eligible.blockRequestEligible).toBe(true);
    const cleared = updateIdentityTheftElements(eligible, {}, { identityTheftReport: null });
    expect(cleared.elements.identityTheftReport).toBe(false);
    expect(cleared.elementEvidence!.identityTheftReport).toBeNull();
    expect(cleared.blockRequestEligible).toBe(false);
    // The other three elements and their evidence are untouched.
    expect(cleared.elements.proofOfIdentity).toBe(true);
    expect(cleared.elementEvidence!.proofOfIdentity).toBe("Driver's licence DL-1234");
  });

  it("a whitespace-only evidence reference is no evidence", () => {
    const mode = openMode();
    const updated = updateIdentityTheftElements(mode, { proofOfIdentity: true }, { proofOfIdentity: "   " });
    expect(updated.elements.proofOfIdentity).toBe(false);
    expect(updated.elementEvidence!.proofOfIdentity).toBeNull();
    expect(updated.blockRequestEligible).toBe(false);
  });

  it("normalizeElementEvidence trims a recorded reference and nulls blanks", () => {
    expect(normalizeElementEvidence({ proofOfIdentity: "  FTC-123  ", identityTheftReport: " " })).toEqual({
      proofOfIdentity: "FTC-123",
      identityTheftReport: null,
      identificationOfInformation: null,
      consumerStatement: null,
    });
  });
});

describe("no free pre-tick at open", () => {
  it("an FTC report flag on the profile does not pre-tick the report element", () => {
    const mode = openIdentityProtectionMode({
      consumerId: CONSUMER,
      ftcIdentityTheftReport: true,
      policeReport: false,
      fraudulentAccountDocumentation: false,
      unauthorizedInquiryDocumentation: false,
      identityVerificationCorrespondence: false,
      elements: { ...ALL_FALSE, identityTheftReport: true },
    });
    expect(mode.elements.identityTheftReport).toBe(false);
    expect(mode.elementEvidence!.identityTheftReport).toBeNull();
    expect(mode.blockRequestEligible).toBe(false);
  });

  it("elements claimed true at open with their evidence recorded stay true", () => {
    const mode = openMode(ALL_TRUE, ALL_EVIDENCE);
    expect(mode.elements).toEqual(ALL_TRUE);
    expect(mode.blockRequestEligible).toBe(true);
  });
});
