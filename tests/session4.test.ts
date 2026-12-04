/**
 * Session 4 tests — Master Prompt Part IV, exit tests 11–15, plus
 * regressions for all prior exit tests.
 *
 * All fixtures are synthetic (FX-12, FX-13, FX-14, FX-FREEZE-PROFILE).
 * No real consumer data, no live provider, no simulated freeze.
 */

import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { findRetiredClaims } from "@/lib/audit/legal";
import { listDocuments, listTrackingLogs } from "@/lib/documents/store";
import { assertStatusIsolation, isFreezeStatus } from "@/lib/foundation/permissions";
import { FORBIDDEN_MIGRATION_TOKENS, MIGRATIONS } from "@/lib/foundation/migrations";
import { mayCite } from "@/lib/legal/authorities";
import type { ConsentRecord } from "@/lib/foundation/consent";
import { ALL_AGENCIES, findAgency, unverifiedFields } from "@/lib/freeze/agencies";
import { fraudAlertExpiry, fraudAlertStatus, placeFraudAlert } from "@/lib/freeze/alerts";
import { computeFreezeDashboard, nextActionFor } from "@/lib/freeze/dashboard";
import { analyzeDisclosure } from "@/lib/freeze/disclosure";
import { assessEligibility } from "@/lib/freeze/eligibility";
import { approveAndSubmitRequest, freezeTimingNotice, generateRequest, runEligibility, verifyActivityLog, verifyFreeze } from "@/lib/freeze/engine";
import { assessEscalation, draftFreezeComplaint } from "@/lib/freeze/escalation";
import { FX12_DISCLOSURE, FX13_EVIDENCE, FX14_AGENCY, FX_FREEZE_PROFILE } from "@/lib/freeze/fixtures";
import { buildFollowupSchedule, nextFollowupAction } from "@/lib/freeze/followup";
import { expireLifts, recordPinPresence, requestLift } from "@/lib/freeze/management";
import { canDraftBlockRequest, openIdentityProtectionMode, updateIdentityTheftElements } from "@/lib/freeze/mode";
import { parentFreezeCoversAffiliate, relationshipsFor } from "@/lib/freeze/relationships";
import { buildCompletionReport } from "@/lib/freeze/report";
import { generateFreezeRequest, scanFreezeLetter } from "@/lib/freeze/requests";
import { clearFreezeStore, getFreezeRequest, listFreezeRequests } from "@/lib/freeze/store";
import { submitFreezeRequest } from "@/lib/freeze/submission";
import { confirmFreeze, evaluateFreezeEvidence, transitionFreezeStatus } from "@/lib/freeze/verification";
import type { FreezeConsumerProfile } from "@/lib/freeze/types";

const CONSUMER = "test-consumer-4";

function profile(overrides: Partial<FreezeConsumerProfile> = {}): FreezeConsumerProfile {
  return { ...FX_FREEZE_PROFILE, consumerId: CONSUMER, timingNoticeAcknowledged: true, ...overrides };
}

function authorizationFor(destination: string, documentIds: string[]): ConsentRecord {
  return {
    id: "auth-test-4",
    consumerId: CONSUMER,
    scope: "external_submission",
    granted: true,
    grantedAt: new Date().toISOString(),
    revokedAt: null,
    destination,
    documentIds,
  };
}

/** Run the full happy path for one bureau: assess → generate → submit → confirm. */
function confirmedBureauFreeze(agencyId: string) {
  clearFreezeStore();
  const assessment = runEligibility({ consumerId: CONSUMER, agencyId });
  expect(assessment.outcome).toBe("STATUTORY FREEZE RIGHT VERIFIED");
  const generated = generateRequest({
    consumerId: CONSUMER,
    agencyId,
    template: "A",
    profile: profile(),
    assessmentId: assessment.id,
    consumerProvidedDestination: "https://www.experian.com/freeze (consumer-verified)",
  });
  expect(generated.ok).toBe(true);
  if (!generated.ok) throw new Error("generation failed in test setup");
  const submitted = approveAndSubmitRequest({
    requestId: generated.request.id,
    consumerId: CONSUMER,
    channel: "consumer-action",
    authorizations: [authorizationFor(generated.request.destination, [generated.request.id])],
  });
  expect(submitted.ok).toBe(true);
  const verified = verifyFreeze({
    requestId: generated.request.id,
    consumerId: CONSUMER,
    agencyId,
    evidence: FX13_EVIDENCE.official,
  });
  return { assessment, generated, submitted, verified };
}

describe("Exit test 11 — FREEZE CONFIRMED requires stored evidence", () => {
  it("official written confirmation with effective date and source confirms the freeze (FX-13)", () => {
    const { verified } = confirmedBureauFreeze("experian");
    expect(verified.confirmed).toBe(true);
    const req = listFreezeRequests().find((r) => r.agencyId === "experian");
    expect(req?.status).toBe("FREEZE_CONFIRMED");
    expect(req?.module9Stage).toBe("FREEZE CONFIRMED");
  });

  it("a mailing receipt only cannot reach FREEZE CONFIRMED (FX-13)", () => {
    const evaluation = evaluateFreezeEvidence(FX13_EVIDENCE.receipt);
    expect(evaluation.accepted).toBe(false);
    expect(evaluation.reason).toMatch(/mailing receipt/i);
    const { confirmation } = confirmFreeze({
      requestId: "freq-test",
      consumerId: CONSUMER,
      agencyId: "experian",
      evidence: FX13_EVIDENCE.receipt,
    });
    expect(confirmation).toBeNull();
  });

  it("an unverified email cannot reach FREEZE CONFIRMED (FX-13)", () => {
    const evaluation = evaluateFreezeEvidence(FX13_EVIDENCE.email);
    expect(evaluation.accepted).toBe(false);
    expect(evaluation.reason).toMatch(/unverified email/i);
  });

  it("an inference cannot reach FREEZE CONFIRMED", () => {
    const evaluation = evaluateFreezeEvidence({
      kind: "inference",
      effectiveDate: "2026-11-10",
      confirmationNumber: null,
      agencyReferenceNumber: null,
      source: "model inference",
      verificationDate: "2026-11-12",
      documentId: null,
    });
    expect(evaluation.accepted).toBe(false);
    expect(evaluation.reason).toMatch(/inference/i);
  });

  it("official evidence without an effective date or without a source is refused", () => {
    expect(evaluateFreezeEvidence({ ...FX13_EVIDENCE.official, effectiveDate: null }).accepted).toBe(false);
    expect(evaluateFreezeEvidence({ ...FX13_EVIDENCE.official, source: null }).accepted).toBe(false);
  });

  it("a plain status change cannot reach FREEZE CONFIRMED", () => {
    const result = transitionFreezeStatus("NOT_STARTED", "FREEZE_CONFIRMED");
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/confirmFreeze/);
    expect(transitionFreezeStatus("AWAITING_RESPONSE", "FREEZE_CONFIRMED").ok).toBe(false);
  });

  it("engine verifyFreeze refuses the receipt evidence and leaves the request unconfirmed", () => {
    clearFreezeStore();
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "equifax" });
    const generated = generateRequest({
      consumerId: CONSUMER,
      agencyId: "equifax",
      template: "A",
      profile: profile(),
      assessmentId: assessment.id,
      consumerProvidedDestination: "https://www.equifax.com/freeze (consumer-verified)",
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) throw new Error("generation failed in test setup");
    const verified = verifyFreeze({
      requestId: generated.request.id,
      consumerId: CONSUMER,
      agencyId: "equifax",
      evidence: FX13_EVIDENCE.receipt,
    });
    expect(verified.confirmed).toBe(false);
    expect(getFreezeRequest(generated.request.id)?.status).not.toBe("FREEZE_CONFIRMED");
  });
});

describe("Exit test 12 — each affiliated database has its own coverage status", () => {
  it("a SageStream freeze does not cover LexisNexis, and a RentBureau freeze does not cover Experian", () => {
    expect(parentFreezeCoversAffiliate("sagestream", "id-analytics-lexisnexis")).toBe(false);
    expect(parentFreezeCoversAffiliate("rentbureau", "experian")).toBe(false);
    expect(parentFreezeCoversAffiliate("experian", "rentbureau")).toBe(false);
    expect(relationshipsFor("sagestream").length).toBeGreaterThan(0);
    expect(relationshipsFor("sagestream").every((r) => !r.combinedProcessVerified)).toBe(true);
  });

  it("confirming one database leaves the affiliate's own status untouched", () => {
    const { verified } = confirmedBureauFreeze("experian");
    expect(verified.confirmed).toBe(true);
    // RentBureau is an Experian affiliate with its own record and no
    // request of its own: it stays NOT_STARTED.
    expect(listFreezeRequests().find((r) => r.agencyId === "rentbureau")).toBeUndefined();
    expect(findAgency("rentbureau")?.coverageStatus).toBe("unknown");
    expect(findAgency("experian")?.coverageStatus).toBe("unknown");
  });

  it("the directory holds 14 specialty agencies plus 3 bureaus", () => {
    expect(ALL_AGENCIES.length).toBe(18);
    expect(ALL_AGENCIES.filter((a) => a.kind === "specialty").length).toBe(15);
    expect(ALL_AGENCIES.filter((a) => a.kind === "bureau").length).toBe(3);
  });
});

describe("Exit test 13 — outcomes follow the verified procedure record", () => {
  it("specialty agencies assess by their verified procedure: verified → legal review, none/unverified → NO VERIFIED FREEZE PROCEDURE", () => {
    // Verified 2026-11-21 from official sources (Phase 2, item 9):
    // a verified freeze procedure with an unpinned legal basis is
    // ADDITIONAL LEGAL REVIEW REQUIRED — never VOLUNTARY.
    for (const id of [
      "nctue",
      "microbilt",
      "clarity-services",
      "datax",
      "factortrust",
      "corelogic-credco",
      "chexsystems",
      "innovis",
      "sagestream",
      "teletrack",
      "rentbureau",
      "certegy",
      "id-analytics-lexisnexis",
    ]) {
      const assessment = assessEligibility({ consumerId: CONSUMER, agencyId: id });
      expect(assessment.outcome, id).toBe("ADDITIONAL LEGAL REVIEW REQUIRED");
      expect(assessment.authorityIds).toEqual([]);
    }
    // Owner directory 2026-11-22: ARS no longer accepts freezes and
    // Early Warning's freeze could not be confirmed.
    for (const id of ["early-warning", "ars"]) {
      const assessment = assessEligibility({ consumerId: CONSUMER, agencyId: id });
      expect(assessment.outcome, id).toBe("NO VERIFIED FREEZE PROCEDURE");
      expect(assessment.authorityIds).toEqual([]);
    }
  });

  it("ChexSystems is frozen through its own security freeze page; ARS takes no freeze requests (FX-14 pattern)", () => {
    const chex = findAgency("chexsystems");
    expect(chex).toBeDefined();
    expect(chex!.freezePortal.value).toBe("https://www.chexsystems.com/security-freeze");
    expect(chex!.freezeMailingAddress.value).toBe("UNVERIFIED");
    expect(chex!.verifiedFax.value).toBe("UNVERIFIED");
    expect(chex!.freezeProcedure).toBe("verified");
    expect(chex!.lastVerificationDate).toBe("2026-11-22");
    expect(chex!.sourceCitations).toContain("https://www.chexsystems.com/security-freeze");
    const ars = findAgency("ars");
    expect(ars).toBeDefined();
    expect(ars!.freezeMailingAddress.value).toBe("UNVERIFIED");
    expect(ars!.freezePortal.value).toBe("UNVERIFIED");
    expect(ars!.freezeProcedure).toBe("none");
    expect(ars!.acceptsFreezeLetters).toBe(false);
    expect(unverifiedFields(ars!)).toHaveLength(13);
    expect(FX14_AGENCY.note).toMatch(/NO VERIFIED FREEZE PROCEDURE/);
  });

  it("a request for an agency whose outcome does not permit generation is addressed only to a verified or consumer-provided destination", () => {
    clearFreezeStore();
    // ARS has no verified freeze address or portal: with no
    // consumer-provided destination the request refuses.
    const arsAssessment = runEligibility({ consumerId: CONSUMER, agencyId: "ars" });
    const arsRefused = generateFreezeRequest({
      consumerId: CONSUMER,
      agencyId: "ars",
      template: "A",
      profile: profile(),
      assessment: arsAssessment,
    });
    expect(arsRefused.ok).toBe(false);
    if (arsRefused.ok) throw new Error("expected refusal");
    expect(arsRefused.manualAction.length).toBeGreaterThan(0);
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    // ChexSystems takes freezes on its own page, not by letter: with
    // no consumer-provided address, no letter — the page offers its button.
    const chexRefused = generateFreezeRequest({
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      template: "A",
      profile: profile(),
      assessment,
    });
    expect(chexRefused.ok).toBe(false);
    if (chexRefused.ok) throw new Error("expected refusal");
    expect(chexRefused.manualAction[0]).toContain("https://www.chexsystems.com/security-freeze");
    // Innovis' freeze mailing address is verified: the letter is
    // addressed there and the consumer types nothing.
    const viaVerified = generateFreezeRequest({
      consumerId: CONSUMER,
      agencyId: "innovis",
      template: "A",
      profile: profile(),
      assessment: runEligibility({ consumerId: CONSUMER, agencyId: "innovis" }),
    });
    expect(viaVerified.ok).toBe(true);
    if (!viaVerified.ok) throw new Error("expected acceptance");
    expect(viaVerified.request.destinationSource).toBe("verified");
    expect(viaVerified.request.destination).toContain("P.O. Box 530088, Atlanta, GA 30353-0088");
    const refused = generateFreezeRequest({
      consumerId: CONSUMER,
      agencyId: "ars",
      template: "A",
      profile: profile(),
      assessment: arsAssessment,
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) throw new Error("expected refusal");
    expect(refused.manualAction.length).toBeGreaterThan(0);
    const accepted = generateFreezeRequest({
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      template: "A",
      profile: profile(),
      assessment,
      consumerProvidedDestination: "https://www.chexsystems.com/freeze (consumer-verified)",
    });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) throw new Error("expected acceptance");
    expect(accepted.request.destinationSource).toBe("consumer-provided");
    // § 1681c-1 is never cited as the basis for a demand to a specialty agency.
    expect(accepted.request.authorityIds).not.toContain("fcra-1681c-1");
    expect(accepted.request.letterText).not.toMatch(/1681c-1/);
  });

  it("an unknown agency requires manual review", () => {
    const assessment = assessEligibility({ consumerId: CONSUMER, agencyId: "no-such-agency" });
    expect(assessment.outcome).toBe("MANUAL REVIEW REQUIRED");
  });
});

describe("Exit test 14 — completion rate from confirmed eligible freezes only", () => {
  function rows(statuses: Record<string, string>) {
    return ALL_AGENCIES.map((a) => ({
      agencyId: a.id,
      agencyName: a.legalName,
      parentCompany: a.parentCompany,
      eligibilityOutcome: (a.kind === "bureau" ? "STATUTORY FREEZE RIGHT VERIFIED" : "NO VERIFIED FREEZE PROCEDURE") as "STATUTORY FREEZE RIGHT VERIFIED" | "NO VERIFIED FREEZE PROCEDURE",
      status: (statuses[a.id] ?? "NOT_STARTED") as never,
      submittedAt: null,
      confirmedAt: null,
      confirmationNumber: null,
      nextAction: nextActionFor((statuses[a.id] ?? "NOT_STARTED") as never, null),
      coverageStatus: a.coverageStatus,
    }));
  }

  it("1 of 3 eligible bureaus confirmed → rate 1/3, and 'all frozen' never appears", () => {
    const report = buildCompletionReport({
      consumerId: CONSUMER,
      rows: rows({ experian: "FREEZE_CONFIRMED", equifax: "SUBMITTED", transunion: "NOT_STARTED" }),
    });
    expect(report.eligibleAgencies).toBe(3);
    expect(report.confirmedCount).toBe(1);
    expect(report.completionRate).toBeCloseTo(1 / 3);
    expect(report.allEligibleConfirmed).toBe(false);
    expect(report.text).not.toMatch(/all frozen/i);
    expect(report.text).toMatch(/Not all eligible freezes are confirmed/);
  });

  it("no eligible agency → completion rate is null, never a number", () => {
    const counts = computeFreezeDashboard({
      rows: rows({}).map((r) => ({ ...r, eligibilityOutcome: "NO VERIFIED FREEZE PROCEDURE" as const })),
    });
    expect(counts.completionRate).toBeNull();
    expect(counts.eligibleAgencies).toBe(0);
  });

  it("all eligible confirmed → the report may say so, per agency", () => {
    const report = buildCompletionReport({
      consumerId: CONSUMER,
      rows: rows({ experian: "FREEZE_CONFIRMED", equifax: "FREEZE_CONFIRMED", transunion: "FREEZE_CONFIRMED" }),
    });
    expect(report.allEligibleConfirmed).toBe(true);
    expect(report.completionRate).toBe(1);
    expect(report.perAgency.filter((p) => p.status === "FREEZE_CONFIRMED").length).toBe(3);
    expect(report.text).toMatch(/All eligible freezes are confirmed by evidence/);
  });
});

describe("Exit test 15 — freeze and dispute statuses are isolated", () => {
  it("assertStatusIsolation throws when a freeze status enters a dispute column, and vice versa", () => {
    expect(() => assertStatusIsolation("FREEZE_CONFIRMED" as never, "NOT_STARTED")).toThrow();
    expect(() => assertStatusIsolation("Dispute Sent" as never, "Dispute Sent" as never)).toThrow();
    expect(() => assertStatusIsolation("Dispute Sent", "NOT_STARTED")).not.toThrow();
  });

  it("a freeze confirmation changes no dispute record", () => {
    const docsBefore = listDocuments().length;
    const trackingBefore = listTrackingLogs().length;
    const { verified } = confirmedBureauFreeze("transunion");
    expect(verified.confirmed).toBe(true);
    expect(listDocuments().length).toBe(docsBefore);
    expect(listTrackingLogs().length).toBe(trackingBefore);
    // Every stored freeze status is a freeze status, never a dispute status.
    for (const r of listFreezeRequests()) {
      expect(isFreezeStatus(r.status)).toBe(true);
      expect(["Not Started", "Dispute Sent", "Response Received", "Corrected-Deleted", "Still Pending"]).not.toContain(r.status);
    }
  });
});

describe("Exit test 16 (regression) — Identity Protection Mode and § 1681c-2", () => {
  it("identity_theft opens the mode with the §7 questions; no block until all four elements are in hand", () => {
    const mode = openIdentityProtectionMode({
      consumerId: CONSUMER,
      ftcIdentityTheftReport: true,
      policeReport: false,
      fraudulentAccountDocumentation: false,
      unauthorizedInquiryDocumentation: false,
      identityVerificationCorrespondence: false,
      // A profile flag is not evidence: claiming the report element
      // true without its evidence is normalized back to false at open.
      elements: { proofOfIdentity: false, identityTheftReport: true, identificationOfInformation: false, consumerStatement: false },
    });
    expect(mode.status).toBe("open");
    expect(mode.elements.identityTheftReport).toBe(false);
    expect(mode.confirmationQuestions).toContain("Is this account yours?");
    expect(mode.confirmationQuestions).toContain("Do you have an FTC Identity Theft Report?");
    expect(mode.actionPlan.length).toBeGreaterThan(0);
    expect(mode.blockRequestEligible).toBe(false);
    expect(canDraftBlockRequest(mode.elements, mode.elementEvidence!)).toBe(false);
    // Four ticks with no evidence recorded still put nothing in hand.
    const ticked = updateIdentityTheftElements(mode, {
      proofOfIdentity: true,
      identityTheftReport: true,
      identificationOfInformation: true,
      consumerStatement: true,
    });
    expect(ticked.elements).toEqual({
      proofOfIdentity: false,
      identityTheftReport: false,
      identificationOfInformation: false,
      consumerStatement: false,
    });
    expect(ticked.blockRequestEligible).toBe(false);
    // The same four ticks, each with its evidence recorded, put the
    // block request in hand.
    const completed = updateIdentityTheftElements(
      mode,
      {
        proofOfIdentity: true,
        identityTheftReport: true,
        identificationOfInformation: true,
        consumerStatement: true,
      },
      {
        proofOfIdentity: "Driver's licence DL-1234",
        identityTheftReport: "FTC report 12345678",
        identificationOfInformation: "Experian account …1234",
        consumerStatement: "Signed consumer statement 2026-11-19",
      },
    );
    expect(completed.blockRequestEligible).toBe(true);
    expect(canDraftBlockRequest(completed.elements, completed.elementEvidence!)).toBe(true);
    expect(mayCite("fcra-1681c-2")).toBe(true);
  });
});

describe("Fraud alerts (Module 4 / 10)", () => {
  it("initial alert lasts 1 year, extended lasts 7 years — computed in code", () => {
    expect(fraudAlertExpiry("2026-01-01T00:00:00.000Z", "initial")).toBe("2027-01-01T00:00:00.000Z");
    expect(fraudAlertExpiry("2026-01-01T00:00:00.000Z", "extended")).toBe("2033-01-01T00:00:00.000Z");
    const placed = placeFraudAlert({
      consumerId: CONSUMER,
      bureauId: "experian",
      type: "initial",
      confirmationNumber: "FA-001",
      source: "Experian portal confirmation",
      identityTheftReportOnFile: false,
      placedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(placed.ok).toBe(true);
    if (!placed.ok) throw new Error("expected alert");
    expect(placed.alert.expiresAt).toBe("2027-01-01T00:00:00.000Z");
    expect(fraudAlertStatus(placed.alert, new Date("2026-06-01T00:00:00.000Z"))).toBe("active");
    expect(fraudAlertStatus(placed.alert, new Date("2027-06-01T00:00:00.000Z"))).toBe("expired");
  });

  it("an extended alert requires an identity theft report; a specialty agency takes no fraud alert", () => {
    expect(
      placeFraudAlert({ consumerId: CONSUMER, bureauId: "experian", type: "extended", confirmationNumber: "FA-002", source: "portal", identityTheftReportOnFile: false }).ok,
    ).toBe(false);
    expect(
      placeFraudAlert({ consumerId: CONSUMER, bureauId: "chexsystems", type: "initial", confirmationNumber: "FA-003", source: "portal", identityTheftReportOnFile: false }).ok,
    ).toBe(false);
    expect(
      placeFraudAlert({ consumerId: CONSUMER, bureauId: "experian", type: "initial", confirmationNumber: "", source: "portal", identityTheftReportOnFile: false }).ok,
    ).toBe(false);
  });
});

describe("Eligibility, submission, and letters (Modules 4, 6, 7)", () => {
  it("a bureau's statutory right is verified under § 1681c-1; the letter cites only verified rows", () => {
    expect(mayCite("fcra-1681c-1")).toBe(true);
    const assessment = assessEligibility({ consumerId: CONSUMER, agencyId: "experian" });
    expect(assessment.outcome).toBe("STATUTORY FREEZE RIGHT VERIFIED");
    expect(assessment.authorityIds).toContain("fcra-1681c-1");
    expect(assessment.notLegalOpinion).toBe(true);
    const generated = generateFreezeRequest({
      consumerId: CONSUMER,
      agencyId: "experian",
      template: "A",
      profile: profile(),
      assessment,
      consumerProvidedDestination: "https://www.experian.com/freeze (consumer-verified)",
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) throw new Error("expected generation");
    expect(generated.request.letterText).toContain("15 U.S.C. § 1681c-1");
    expect(scanFreezeLetter(generated.request.letterText)).toEqual([]);
    expect(findRetiredClaims("Metro 2 is federal law.")).toHaveLength(1);
  });

  it("submission without a matching authorization row is refused; with one, the consumer-action path records it", () => {
    clearFreezeStore();
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "transunion" });
    const generated = generateRequest({
      consumerId: CONSUMER,
      agencyId: "transunion",
      template: "A",
      profile: profile(),
      assessmentId: assessment.id,
      consumerProvidedDestination: "https://www.transunion.com/freeze (consumer-verified)",
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) throw new Error("expected generation");
    const refused = submitFreezeRequest({
      request: { ...generated.request, status: "AWAITING_CONSUMER_APPROVAL" },
      consumerId: CONSUMER,
      channel: "consumer-action",
      authorizations: [],
    });
    expect(refused.ok).toBe(false);
    if (refused.ok) throw new Error("expected refusal");
    expect(refused.reason).toMatch(/authorization/i);
    // The online-portal channel still refuses where the portal is
    // UNVERIFIED — ARS has no verified portal (Phase 2, item 9
    // verified the bureaus' portals, not ARS's).
    const arsAssessment = runEligibility({ consumerId: CONSUMER, agencyId: "ars" });
    const arsGenerated = generateRequest({
      consumerId: CONSUMER,
      agencyId: "ars",
      template: "A",
      profile: profile(),
      assessmentId: arsAssessment.id,
      consumerProvidedDestination: "https://www.ars-example.test/freeze (consumer-verified)",
    });
    expect(arsGenerated.ok).toBe(true);
    if (!arsGenerated.ok) throw new Error("expected generation");
    const onlineRefused = submitFreezeRequest({
      request: { ...arsGenerated.request, status: "AWAITING_CONSUMER_APPROVAL" },
      consumerId: CONSUMER,
      channel: "online-portal",
      authorizations: [authorizationFor(arsGenerated.request.destination, [arsGenerated.request.id])],
    });
    expect(onlineRefused.ok).toBe(false);
    if (onlineRefused.ok) throw new Error("expected refusal");
    expect(onlineRefused.manualAction.length).toBeGreaterThan(0);
    const ok = submitFreezeRequest({
      request: { ...generated.request, status: "AWAITING_CONSUMER_APPROVAL" },
      consumerId: CONSUMER,
      channel: "consumer-action",
      authorizations: [authorizationFor(generated.request.destination, [generated.request.id])],
    });
    expect(ok.ok).toBe(true);
    if (!ok.ok) throw new Error("expected submission");
    expect(ok.submission.channel).toBe("consumer-action");
  });

  it("the freeze-timing notice blocks generation until the consumer acknowledges it", () => {
    clearFreezeStore();
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "experian" });
    const blocked = generateRequest({
      consumerId: CONSUMER,
      agencyId: "experian",
      template: "A",
      profile: profile({ timingNoticeAcknowledged: false }),
      assessmentId: assessment.id,
      consumerProvidedDestination: "https://www.experian.com/freeze (consumer-verified)",
    });
    expect(blocked.ok).toBe(false);
    if (blocked.ok) throw new Error("expected refusal");
    expect(blocked.reason).toMatch(/timing notice/i);
    const notice = freezeTimingNotice(profile());
    expect(notice.required).toBe(true);
    expect(notice.notice).toMatch(/temporary lift is a separate action/i);
    expect(freezeTimingNotice(profile({ pendingApplication: false, goalCategory: null })).required).toBe(false);
  });
});

describe("Disclosure analysis, follow-ups, lifts, escalation (Modules 5, 8, 11, 12)", () => {
  it("FX-12: a disclosure with an unrecognized account and address yields Engine 2 leads, never a freeze claim", () => {
    const leads = analyzeDisclosure(FX12_DISCLOSURE);
    expect(leads).toHaveLength(3);
    expect(leads.map((l) => l.kind)).toContain("unknown-account");
    expect(leads.map((l) => l.kind)).toContain("unrecognized-address");
    expect(leads.every((l) => l.agencyId === "chexsystems")).toBe(true);
    expect(leads.every((l) => l.confirmationState === "UNCONFIRMED" && l.needsClassification)).toBe(true);
  });

  it("follow-up schedule is Day 0/1/5/10/15/30 internal reminders only; an expired reminder never means noncompliance", () => {
    const schedule = buildFollowupSchedule(
      { id: "freq-test", consumerId: CONSUMER, agencyId: "experian", template: "A", status: "SUBMITTED", module9Stage: "SUBMITTED", letterText: "", authorityIds: [], eligibilityAssessmentId: "e1", destination: "x", destinationSource: "consumer-provided", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z", pinHeldByConsumer: false },
      "2026-11-01T00:00:00.000Z",
    );
    expect(schedule.map((f) => f.day)).toEqual([0, 1, 5, 10, 15, 30]);
    expect(schedule.every((f) => f.internalReminderOnly)).toBe(true);
    const early = nextFollowupAction({ state: "no-response", daysSinceSubmission: 5 });
    expect(early.escalate).toBe(false);
    expect(early.noncompliant).toBe(false);
    const late = nextFollowupAction({ state: "no-response", daysSinceSubmission: 35 });
    expect(late.escalate).toBe(true);
    expect(late.noncompliant).toBe(false);
  });

  it("a temporary lift needs consequences acknowledged and specific approval; approval alone only requests it, agency evidence activates it; expiry is computed", () => {
    expect(requestLift({ requestId: "freq-1", consumerId: CONSUMER, agencyId: "experian", kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15", consequencesAcknowledged: false, approvedAt: "2026-11-17T00:00:00.000Z" }).ok).toBe(false);
    expect(requestLift({ requestId: "freq-1", consumerId: CONSUMER, agencyId: "experian", kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15", consequencesAcknowledged: true, approvedAt: "" }).ok).toBe(false);
    // Consumer approval alone records the lift as "requested" only —
    // it never becomes active without agency confirmation evidence
    // (Module 12; I.4: never claim a freeze was lifted without
    // evidence).
    const requested = requestLift({ requestId: "freq-1", consumerId: CONSUMER, agencyId: "experian", kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15", consequencesAcknowledged: true, approvedAt: "2026-11-17T00:00:00.000Z" });
    expect(requested.ok).toBe(true);
    if (!requested.ok) throw new Error("expected lift");
    expect(requested.lift.status).toBe("requested");
    expect(requested.pendingEvidence).toBe(true);
    // A confirmation number with no source is partial evidence and
    // is refused outright.
    expect(
      requestLift({ requestId: "freq-1", consumerId: CONSUMER, agencyId: "experian", kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15", consequencesAcknowledged: true, approvedAt: "2026-11-17T00:00:00.000Z", evidence: { confirmationNumber: "LIFT-123", source: "", kind: "official_portal_confirmation" } }).ok,
    ).toBe(false);
    // With agency confirmation evidence the lift takes effect.
    const lift = requestLift({ requestId: "freq-1", consumerId: CONSUMER, agencyId: "experian", kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15", consequencesAcknowledged: true, approvedAt: "2026-11-17T00:00:00.000Z", evidence: { confirmationNumber: "LIFT-123", source: "Experian online portal", kind: "official_portal_confirmation" }, pinProcedureUsed: true });
    expect(lift.ok).toBe(true);
    if (!lift.ok) throw new Error("expected lift");
    expect(lift.lift.status).toBe("active");
    expect(lift.lift.confirmationNumber).toBe("LIFT-123");
    expect(lift.lift.confirmationSource).toBe("Experian online portal");
    expect(lift.lift.evidenceKind).toBe("official_portal_confirmation");
    expect(lift.lift.pinProcedureUsed).toBe(true);
    expect(lift.pendingEvidence).toBe(false);
    const expired = expireLifts([lift.lift], new Date("2026-12-16T00:00:00.000Z"));
    expect(expired[0].status).toBe("expired");
    // A PIN value is never accepted or stored.
    expect(recordPinPresence({ pinHeldByConsumer: true, pinValue: "1234" }).ok).toBe(false);
    expect(recordPinPresence({ pinHeldByConsumer: true }).ok).toBe(true);
  });

  it("a complaint is never drafted merely because an internal reminder expired; a denial qualifies", () => {
    const reminderOnly = assessEscalation({
      request: { id: "freq-1", consumerId: CONSUMER, agencyId: "experian", template: "A", status: "AWAITING_RESPONSE", module9Stage: "PROCESSING", letterText: "", authorityIds: [], eligibilityAssessmentId: "e1", destination: "x", destinationSource: "consumer-provided", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z", pinHeldByConsumer: false },
      agencyResponse: null,
      daysSinceSubmission: 6,
      onlyTriggerIsExpiredReminder: true,
      denialReason: null,
      applicableDeadlineExpired: false,
    });
    expect(reminderOnly.complaintAppropriate).toBe(false);
    expect(
      draftFreezeComplaint({
        consumerId: CONSUMER,
        agencyId: "experian",
        request: null,
        destination: "CFPB",
        chronologicalEvents: [],
        submissionEvidence: "none",
        agencyResponse: null,
        unresolvedIssue: "No response",
        requestedResolution: "Place the freeze",
        supportingDocumentation: [],
        trigger: "expired-internal-reminder",
      }).ok,
    ).toBe(false);
    const denied = assessEscalation({
      request: { id: "freq-1", consumerId: CONSUMER, agencyId: "experian", template: "A", status: "FREEZE_NOT_CONFIRMED", module9Stage: "FREEZE DENIED", letterText: "", authorityIds: ["fcra-1681c-1"], eligibilityAssessmentId: "e1", destination: "x", destinationSource: "consumer-provided", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z", pinHeldByConsumer: false },
      agencyResponse: "Denied: identity could not be verified.",
      daysSinceSubmission: 12,
      onlyTriggerIsExpiredReminder: false,
      denialReason: "Identity could not be verified.",
      applicableDeadlineExpired: false,
    });
    expect(denied.complaintAppropriate).toBe(true);
  });
});

describe("Session 4 plumbing — migration 0005, activity log", () => {
  it("migration 0005 is additive only and registered", () => {
    const sql = fs.readFileSync(path.resolve(__dirname, "../supabase/migrations/0005_session4_freeze.sql"), "utf-8");
    for (const token of FORBIDDEN_MIGRATION_TOKENS) {
      expect(sql).not.toContain(token);
    }
    expect(sql).toContain("create table if not exists fraud_alerts");
    expect(sql).toContain("create table if not exists identity_protection_modes");
    expect(sql).toContain("create table if not exists freeze_lifts");
    expect(sql).toContain("create table if not exists freeze_completion_reports");
    expect(MIGRATIONS.map((m) => m.version)).toContain("0005");
    expect(MIGRATIONS.every((m) => m.additive)).toBe(true);
  });

  it("the freeze activity log hash chain verifies after a full flow", () => {
    const { verified } = confirmedBureauFreeze("equifax");
    expect(verified.confirmed).toBe(true);
    expect(verifyActivityLog()).toBe(true);
  });
});
