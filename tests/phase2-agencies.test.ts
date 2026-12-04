/**
 * Phase 2 item 9 — 14 specialty agencies + Alabama freeze law,
 * verified from official sources only (2026-11-21).
 *
 * Sources (recorded in the data file, not invented here):
 * - CFPB 2021 List of Consumer Reporting Companies
 *   (files.consumerfinance.gov/.../cfpb_consumer-reporting-companies-list_03-2021.pdf)
 * - ChexSystems' own freeze page, Innovis' own freeze page,
 *   Experian's own freeze article (bureaus), CFPB's own
 *   SageStream company page.
 * - Ala. Code § 8-35-2, Code of Alabama (read back at Justia).
 *
 * Anything unverified is marked UNVERIFIED, not omitted: ARS is
 * not in the CFPB 2021 list, and the LexisNexis /freeze path
 * itself could not be read back.
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect } from "vitest";
import { ALL_AGENCIES, findAgency } from "@/lib/freeze/agencies";
import { assessEligibility } from "@/lib/freeze/eligibility";
import { VERIFIED_STATE_FREEZE_LAW, assessStateFreezeLaw } from "@/lib/freeze/state-law";

const CONSUMER = "consumer-jordan";

describe("item 9 — agency freeze procedures verified from official sources", () => {
  it("every verified field carries its official source (an official page, or the owner-verified directory) and a verification date", () => {
    for (const agency of ALL_AGENCIES) {
      for (const [name, field] of Object.entries({
        officialWebsite: agency.officialWebsite,
        freezePortal: agency.freezePortal,
        freezeMailingAddress: agency.freezeMailingAddress,
        verifiedEmail: agency.verifiedEmail,
        verifiedTelephone: agency.verifiedTelephone,
      })) {
        if (field.verified) {
          expect(field.source, `${agency.id}.${name}`).toMatch(/^https:\/\/|^Owner-verified freeze directory, 2026-11-22$/);
        }
      }
      if (agency.verificationConfidence === "verified") {
        expect(agency.lastVerificationDate, agency.id).toMatch(/^2026-11-2[12]$/);
        expect(agency.sourceCitations.length, agency.id).toBeGreaterThan(0);
      }
      // No secondary bureau has a verified fax.
      if (agency.kind === "specialty") expect(agency.verifiedFax.verified, agency.id).toBe(false);
    }
  });

  it("the three bureaus have verified portals, phones, and mailing addresses, and the explanation says so", () => {
    for (const id of ["experian", "equifax", "transunion"]) {
      const agency = findAgency(id)!;
      expect(agency.freezeProcedure).toBe("statutory");
      expect(agency.freezePortal.verified).toBe(true);
      expect(agency.verifiedTelephone.verified).toBe(true);
      expect(agency.freezeMailingAddress.verified).toBe(true);
      const assessment = assessEligibility({ consumerId: CONSUMER, agencyId: id });
      expect(assessment.outcome).toBe("STATUTORY FREEZE RIGHT VERIFIED");
      expect(assessment.explanation).toMatch(/verified from an official source/);
      expect(assessment.explanation).not.toMatch(/still UNVERIFIED/);
    }
    expect(findAgency("experian")!.freezePortal.value).toBe("https://www.experian.com/help/credit-freeze/");
    expect(findAgency("equifax")!.verifiedTelephone.value).toBe("888-298-0045");
    expect(findAgency("transunion")!.freezeMailingAddress.value).toContain("Woodlyn");
  });

  it("ChexSystems and Innovis link to their own freeze pages", () => {
    const chex = findAgency("chexsystems")!;
    expect(chex.freezePortal.value).toBe("https://www.chexsystems.com/security-freeze");
    expect(chex.freezeLink?.url).toBe("https://www.chexsystems.com/security-freeze");
    expect(chex.acceptsFreezeLetters).toBe(false);
    const innovis = findAgency("innovis")!;
    expect(innovis.freezePortal.value).toBe("https://www.innovis.com/personal/securityFreeze");
    expect(innovis.freezeMailingAddress.value).toBe("Innovis Consumer Assistance, P.O. Box 530088, Atlanta, GA 30353-0088");
    expect(innovis.verifiedTelephone.value).toBe("1-866-712-4546");
  });

  it("owner directory 2026-11-22: the mailing addresses freeze letters are sent to", () => {
    const mail = (id: string) => findAgency(id)!.freezeMailingAddress.value;
    expect(mail("nctue")).toBe("Security Freeze, Exchange Service Center–NCTUE, P.O. Box 105561, Atlanta, GA 30348");
    expect(mail("microbilt")).toBe("Attn: Consumer Affairs Department, P.O. Box 440693, Kennesaw, GA 30160");
    expect(mail("clarity-services")).toBe("P.O. Box 5717, Clearwater, FL 33758");
    expect(mail("datax")).toBe("P.O. Box 740125, Atlanta, GA 30374");
    expect(mail("factortrust")).toBe("FactorTrust–Freeze Requests, P.O. Box 57, Woodlyn, PA 19094");
    expect(mail("corelogic-credco")).toBe("P.O. Box 509124, San Diego, CA 92150");
    expect(mail("id-analytics-lexisnexis")).toBe("Attn: Security Freeze, P.O. Box 105108, Atlanta, GA 30348-5108");
    expect(findAgency("nctue")!.freezeLink?.url).toBe("https://www.nctueconsumerportal.com/");
    expect(findAgency("id-analytics-lexisnexis")!.freezeLink?.url).toBe("https://consumer.risk.lexisnexis.com/freeze");
    expect(findAgency("id-analytics-lexisnexis")!.verifiedTelephone.value).toBe("1-800-456-1244");
    expect(findAgency("factortrust")!.freezeLink?.url).toBe("https://www.transunion.com/client-support/factortrust-consumer-inquiry");
  });

  it("ARS and Early Warning take no freeze letters; SageStream goes through LexisNexis, RentBureau through Experian", () => {
    for (const id of ["ars", "early-warning"]) {
      const agency = findAgency(id)!;
      expect(agency.freezeProcedure, id).toBe("none");
      expect(agency.acceptsFreezeLetters, id).toBe(false);
      expect(assessEligibility({ consumerId: CONSUMER, agencyId: id }).outcome).toBe("NO VERIFIED FREEZE PROCEDURE");
    }
    expect(findAgency("ars")!.consumerNote).toMatch(/no longer accepts freeze requests/);
    expect(findAgency("sagestream")!.freezeThrough).toBe("id-analytics-lexisnexis");
    expect(findAgency("rentbureau")!.freezeThrough).toBe("experian");
  });

  it("a verified procedure with an unpinned legal basis is ADDITIONAL LEGAL REVIEW REQUIRED, never VOLUNTARY", () => {
    const assessment = assessEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    expect(assessment.outcome).toBe("ADDITIONAL LEGAL REVIEW REQUIRED");
    expect(assessment.authorityIds).toEqual([]);
  });
});

describe("item 9 — Alabama freeze law", () => {
  it("Alabama is VERIFIED with Ala. Code § 8-35-2 from the official Code, and every other state is UNVERIFIED", () => {
    expect(Object.keys(VERIFIED_STATE_FREEZE_LAW)).toEqual(["AL"]);
    const al = assessStateFreezeLaw("AL");
    expect(al.result).toBe("VERIFIED");
    if (al.result === "VERIFIED") {
      expect(al.statute).toBe("Ala. Code § 8-35-2");
      expect(al.source).toContain("alison.legislature.state.al.us");
      expect(al.verifiedOn).toBe("2026-11-21");
    }
    for (const state of ["IL", "CA", "TX", "NY", "GA", "FL"]) {
      expect(assessStateFreezeLaw(state).result, state).toBe("UNVERIFIED");
    }
    expect(assessStateFreezeLaw("al").result).toBe("VERIFIED");
    expect(assessStateFreezeLaw("").result).toBe("UNVERIFIED");
  });
});
