/**
 * Agency intelligence database — Master Prompt Part IV Module 1.
 *
 * The 14 Module 1 companies plus the three nationwide bureaus.
 *
 * HONESTY RULE (Module 1): the spec supplies company names only — no
 * freeze-processing addresses, portals, emails, fax numbers, or phone
 * numbers. Every such field is therefore seeded UNVERIFIED, and nothing
 * is invented to fill it. A field becomes verified only when official-
 * source research verifies it, with the source recorded; until then the
 * consumer-action path (Module 7 guided workflow) is the way a request
 * reaches the agency, and the consumer verifies the destination
 * themselves. The supplied names are directory data, not automatically
 * verified freeze-processing addresses.
 *
 * VERIFICATION ROUND 2026-11-21 (Phase 2, item 9): contact fields
 * and freeze offers were verified from official sources only — the
 * CFPB's 2021 List of Consumer Reporting Companies, the agencies'
 * own freeze pages, and (for the bureaus) Experian's own freeze
 * article. Each verified field records its source; the verification
 * date is 2026-11-21 throughout. Agencies whose CFPB entry carries
 * no freeze section are recorded freezeProcedure "none" (verified
 * absence, not unverified) — DataX, RentBureau, Certegy, Early
 * Warning. ARS is not in the CFPB 2021 list at all: every field
 * stays UNVERIFIED. The LexisNexis freeze portal path itself
 * (/freeze) is UNVERIFIED — the fetch was blocked — so its freeze
 * offer rests on the CFPB entry (phone + mail channels), not on a
 * portal URL. A verified freeze procedure still leaves the legal
 * basis unpinned (state law vs voluntary procedure), so eligibility
 * returns ADDITIONAL LEGAL REVIEW REQUIRED for those agencies —
 * never VOLUNTARY RESTRICTION AVAILABLE.
 *
 * Parent companies are recorded only where Part IV Module 2 states
 * them (RentBureau / Experian; SageStream and ID Analytics under
 * LexisNexis Risk Solutions). Nothing else is inferred.
 */

import type { SpecialtyAgency, VerifiedField } from "./types";

/** CFPB 2021 List of Consumer Reporting Companies (official). */
const CFPB_2021_LIST =
  "https://files.consumerfinance.gov/f/documents/cfpb_consumer-reporting-companies-list_03-2021.pdf";
/** ChexSystems' own security-freeze page. */
const CHEX_FREEZE_PAGE = "https://www.chexsystems.com/security-freeze/information";
/** Innovis' own security-freeze page. */
const INNOVIS_FREEZE_PAGE = "https://www.innovis.com/personal/securityFreeze";
/** Experian's own security-freeze article (bureau portals, phones, mailing addresses). */
const EXPERIAN_FREEZE_ARTICLE =
  "https://www.experian.com/blogs/ask-experian/credit-education/preventing-fraud/security-freeze/";
/** CFPB's own company page for SageStream (more current than the 2021 list). */
const CFPB_SAGESTREAM_PAGE =
  "https://www.consumerfinance.gov/consumer-tools/credit-reports-and-scores/consumer-reporting-companies/companies-list/sage-stream/";
/** Date every verified field below was verified from its source. */
const VERIFIED_ON = "2026-11-21";

const UNVERIFIED: VerifiedField = { value: "UNVERIFIED", verified: false, source: null };

function specialtyAgency(
  id: string,
  legalName: string,
  parentCompany: string | null,
  affiliatedDatabases: string[],
): SpecialtyAgency {
  return {
    id,
    kind: "specialty",
    legalName,
    dbaNames: [],
    parentCompany,
    affiliatedDatabases,
    officialWebsite: UNVERIFIED,
    consumerWebsite: UNVERIFIED,
    disclosurePortal: UNVERIFIED,
    freezePortal: UNVERIFIED,
    freezeMailingAddress: UNVERIFIED,
    verifiedEmail: UNVERIFIED,
    verifiedFax: UNVERIFIED,
    verifiedTelephone: UNVERIFIED,
    onlineSubmission: UNVERIFIED,
    mailSubmission: UNVERIFIED,
    faxSubmission: UNVERIFIED,
    identityVerificationRequirements: [],
    supportingDocumentRequirements: [],
    expectedProcessingTimeframe: null,
    freezeRemovalProcedure: UNVERIFIED,
    temporaryLiftProcedure: UNVERIFIED,
    freezeProcedure: "unverified",
    legalBasis: {
      kind: "unverified",
      note: "No verified freeze procedure on file. Under the Part IV Integration Notes, the federal security-freeze provision (15 U.S.C. § 1681c-1(i)) defines the covered consumer reporting agency by reference to the nationwide agencies, so for a specialty agency the freeze right may rest on state law or on the agency's own voluntary procedure. Neither has been verified for this agency.",
    },
    lastVerificationDate: null,
    sourceCitations: [],
    verificationConfidence: "unverified",
    coverageStatus: "unknown",
  };
}

function bureauAgency(id: string, legalName: string): SpecialtyAgency {
  return {
    ...specialtyAgency(id, legalName, null, []),
    kind: "bureau",
    // § 1681c-1(i) binds the nationwide consumer reporting agencies.
    // The statutory right is verified; the portal/address used to
    // exercise it is still UNVERIFIED — the spec supplies none. The
    // record stays "unverified" overall until the procedure details
    // are verified from an official source.
    freezeProcedure: "statutory",
    legalBasis: {
      kind: "federal-statutory",
      authorityId: "fcra-1681c-1",
      note: "15 U.S.C. § 1681c-1(i): security freezes at nationwide consumer reporting agencies. This authority binds nationwide CRAs; it is never cited as the basis for a demand to a specialty agency it has not been verified to bind.",
    },
    verificationConfidence: "unverified",
  };
}

function v(value: string, source: string): VerifiedField {
  return { value, verified: true, source };
}

interface VerifiedAgencyOptions {
  /** Official website, as the source prints it. */
  website?: string;
  /** Consumer website, when it differs from the official site. */
  consumerWebsite?: string;
  /** Freeze portal URL — only where an online freeze is verified. */
  portal?: string;
  /** Freeze mailing address, as the source prints it. */
  mail?: string;
  /** Verified consumer email, where the agency publishes one. */
  email?: string;
  /** Verified telephone, as the source prints it. */
  phone?: string;
  /** "verified" where the source verifies a freeze offer + at least
   *  one channel; "none" where the source verifies there is no
   *  freeze offer (CFPB entry with no freeze section). */
  procedure: "verified" | "none" | "statutory";
  /** Official sources, most specific first; each verified field
   *  records sources[0] unless noted otherwise. */
  sources: string[];
  /** Appended to the legal-basis note — used to record a verified
   *  absence ("none") or a portal caveat. */
  procedureNote?: string;
  /** Source for the phone/mail/website fields when it differs from
   *  sources[0] (e.g. a CFPB list entry behind an agency page). */
  contactSource?: string;
}

/**
 * Apply officially verified contact fields to a seeded agency
 * record. Only the fields the source actually verifies are set;
 * everything else stays UNVERIFIED. The legal basis is never
 * pinned here — a verified procedure with an unpinned basis is
 * ADDITIONAL LEGAL REVIEW REQUIRED, not a voluntary restriction.
 */
function withVerified(agency: SpecialtyAgency, opts: VerifiedAgencyOptions): SpecialtyAgency {
  const contactSource = opts.contactSource ?? opts.sources[0];
  const verified: SpecialtyAgency = {
    ...agency,
    freezeProcedure: opts.procedure,
    verificationConfidence: "verified",
    lastVerificationDate: VERIFIED_ON,
    sourceCitations: opts.sources,
  };
  if (opts.website) verified.officialWebsite = v(opts.website, contactSource);
  if (opts.consumerWebsite) verified.consumerWebsite = v(opts.consumerWebsite, contactSource);
  if (opts.portal) verified.freezePortal = v(opts.portal, opts.sources[0]);
  if (opts.mail) verified.freezeMailingAddress = v(opts.mail, contactSource);
  if (opts.email) verified.verifiedEmail = v(opts.email, opts.sources[0]);
  if (opts.phone) verified.verifiedTelephone = v(opts.phone, contactSource);
  if (opts.procedureNote) {
    verified.legalBasis = { ...agency.legalBasis, note: `${agency.legalBasis.note} ${opts.procedureNote}` };
  }
  return verified;
}

/** Owner-verified freeze directory (2026-11-22): every address,
 *  phone and link below was supplied by the owner from each agency's
 *  official page (cited per agency). Fax numbers are not verified for
 *  any secondary bureau, so none is stored. */
const OWNER_DIRECTORY = "Owner-verified freeze directory, 2026-11-22";
const NCTUE_FAQ = "https://pages.nctueconsumerportal.com/static/telco/faq.html";
const CFPB_DATAX_PAGE =
  "https://www.consumerfinance.gov/consumer-tools/credit-reports-and-scores/consumer-reporting-companies/companies-list/datax-ltd/";
const FACTORTRUST_PAGE = "https://www.transunion.com/client-support/factortrust-consumer-inquiry";
const CHEX_SECURITY_FREEZE = "https://www.chexsystems.com/security-freeze";
const CFPB_COMPANIES_PAGE_2 =
  "https://www.consumerfinance.gov/consumer-tools/credit-reports-and-scores/consumer-reporting-companies/companies-list/?page=2";
const CERTEGY_SITE = "https://www.askcertegy.com/";
const LEXISNEXIS_FREEZE = "https://consumer.risk.lexisnexis.com/freeze";
const EXPERIAN_FREEZE = "https://www.experian.com/help/credit-freeze/";

function withDirectory(
  agency: SpecialtyAgency,
  extra: Pick<SpecialtyAgency, "consumerNote"> & Partial<Pick<SpecialtyAgency, "freezeLink" | "acceptsFreezeLetters" | "freezeThrough">>,
): SpecialtyAgency {
  return { ...agency, ...extra, lastVerificationDate: "2026-11-22" };
}

/** The 15 secondary bureaus, in the owner's directory order. */
export const SPECIALTY_AGENCIES: SpecialtyAgency[] = [
  withDirectory(
    withVerified(specialtyAgency("nctue", "NCTUE (National Consumer Telecom & Utilities Exchange)", null, []), {
      portal: "https://www.nctueconsumerportal.com/",
      phone: "1-866-349-5355",
      mail: "Security Freeze, Exchange Service Center–NCTUE, P.O. Box 105561, Atlanta, GA 30348",
      procedure: "verified",
      sources: [NCTUE_FAQ],
    }),
    {
      freezeLink: { url: "https://www.nctueconsumerportal.com/", label: "Open the NCTUE freeze portal", kind: "portal" },
      consumerNote: "Holds telecom, pay-TV and utility account data. Freeze online, by phone, or by mail.",
      acceptsFreezeLetters: true,
    },
  ),
  withDirectory(
    {
      ...specialtyAgency("ars", "Advanced Resolution Services (ARS)", null, []),
      freezeProcedure: "none",
      verificationConfidence: "verified",
      sourceCitations: [OWNER_DIRECTORY],
    },
    {
      consumerNote: "ARS says it no longer accepts freeze requests. No letter is needed.",
      acceptsFreezeLetters: false,
    },
  ),
  withDirectory(
    withVerified(specialtyAgency("microbilt", "MicroBilt", null, []), {
      website: "MicroBilt.com",
      phone: "888-222-7621",
      mail: "Attn: Consumer Affairs Department, P.O. Box 440693, Kennesaw, GA 30160",
      procedure: "verified",
      sources: [OWNER_DIRECTORY, CFPB_2021_LIST],
    }),
    { consumerNote: "Freeze by mail.", acceptsFreezeLetters: true },
  ),
  withDirectory(
    withVerified(specialtyAgency("clarity-services", "Clarity Services", null, []), {
      website: "ClarityServices.com",
      phone: "1-866-390-3118",
      mail: "P.O. Box 5717, Clearwater, FL 33758",
      procedure: "verified",
      sources: [OWNER_DIRECTORY, CFPB_2021_LIST],
    }),
    { consumerNote: "Freeze by mail or phone.", acceptsFreezeLetters: true },
  ),
  withDirectory(
    withVerified(specialtyAgency("datax", "DataX", null, []), {
      website: "DataX.com",
      mail: "P.O. Box 740125, Atlanta, GA 30374",
      procedure: "verified",
      sources: [CFPB_DATAX_PAGE],
    }),
    {
      freezeLink: { url: CFPB_DATAX_PAGE, label: "See DataX freeze instructions (CFPB)", kind: "options" },
      consumerNote: "The CFPB says to request a DataX freeze by mail.",
      acceptsFreezeLetters: true,
    },
  ),
  withDirectory(
    withVerified(specialtyAgency("factortrust", "FactorTrust", "TransUnion", ["TransUnion"]), {
      website: "factortrust.com",
      mail: "FactorTrust–Freeze Requests, P.O. Box 57, Woodlyn, PA 19094",
      procedure: "verified",
      sources: [FACTORTRUST_PAGE],
    }),
    {
      freezeLink: { url: FACTORTRUST_PAGE, label: "Open FactorTrust online freeze options", kind: "options" },
      consumerNote: "Part of TransUnion. Freeze online or by mail.",
      acceptsFreezeLetters: true,
    },
  ),
  withDirectory(
    withVerified(specialtyAgency("corelogic-credco", "CoreLogic Credco", null, []), {
      website: "CoreLogic.com/Credco",
      phone: "877-532-8778",
      mail: "P.O. Box 509124, San Diego, CA 92150",
      procedure: "verified",
      sources: [OWNER_DIRECTORY, CFPB_2021_LIST],
    }),
    { consumerNote: "Freeze by mail.", acceptsFreezeLetters: true },
  ),
  withDirectory(
    withVerified(specialtyAgency("chexsystems", "ChexSystems", null, []), {
      website: "chexsystems.com",
      portal: CHEX_SECURITY_FREEZE,
      procedure: "verified",
      sources: [CHEX_SECURITY_FREEZE],
    }),
    {
      freezeLink: { url: CHEX_SECURITY_FREEZE, label: "Open the ChexSystems security freeze page", kind: "portal" },
      consumerNote: "Banking and checking-account history. Use its security freeze page for the current options; no current mailing address is verified, so no letter is made.",
      acceptsFreezeLetters: false,
    },
  ),
  withDirectory(
    withVerified(specialtyAgency("innovis", "Innovis", null, []), {
      website: "Innovis.com",
      portal: INNOVIS_FREEZE_PAGE,
      phone: "1-866-712-4546",
      mail: "Innovis Consumer Assistance, P.O. Box 530088, Atlanta, GA 30353-0088",
      procedure: "verified",
      sources: [INNOVIS_FREEZE_PAGE],
    }),
    {
      freezeLink: { url: INNOVIS_FREEZE_PAGE, label: "Open the Innovis freeze portal", kind: "portal" },
      consumerNote: "The fourth credit bureau. Freeze online, by phone, or by mail.",
      acceptsFreezeLetters: true,
    },
  ),
  withDirectory(
    withVerified(specialtyAgency("sagestream", "SageStream", "LexisNexis Risk Solutions", ["LexisNexis Risk Solutions"]), {
      website: "sagestreamllc.com",
      portal: LEXISNEXIS_FREEZE,
      mail: "LexisNexis Risk Solutions, Attn: Security Freeze, P.O. Box 105108, Atlanta, GA 30348-5108",
      procedure: "verified",
      sources: [LEXISNEXIS_FREEZE, CFPB_SAGESTREAM_PAGE],
    }),
    {
      freezeLink: { url: LEXISNEXIS_FREEZE, label: "Freeze through LexisNexis", kind: "portal" },
      consumerNote: "Owned by LexisNexis Risk Solutions: freeze it through LexisNexis — the LexisNexis letter covers it, so no separate letter is made.",
      acceptsFreezeLetters: false,
      freezeThrough: "id-analytics-lexisnexis",
    },
  ),
  withDirectory(
    withVerified(specialtyAgency("teletrack", "Teletrack", null, []), {
      website: "CoreLogic.com/teletrack",
      procedure: "verified",
      sources: [CFPB_COMPANIES_PAGE_2],
    }),
    {
      freezeLink: { url: CFPB_COMPANIES_PAGE_2, label: "See Teletrack freeze options (CFPB listing)", kind: "options" },
      consumerNote: "Use its CFPB company listing for the current freeze options; no current mailing address is verified, so no letter is made.",
      acceptsFreezeLetters: false,
    },
  ),
  withDirectory(
    withVerified(specialtyAgency("rentbureau", "RentBureau", "Experian", ["Experian"]), {
      website: "experian.com/rentbureau",
      procedure: "verified",
      sources: [OWNER_DIRECTORY],
    }),
    {
      freezeLink: { url: EXPERIAN_FREEZE, label: "Contact Experian for RentBureau", kind: "options" },
      consumerNote: "Part of Experian: contact Experian for the RentBureau report and its freeze options.",
      acceptsFreezeLetters: false,
      freezeThrough: "experian",
    },
  ),
  withDirectory(
    withVerified(specialtyAgency("certegy", "Certegy Check Services", null, []), {
      website: "AskCertegy.com",
      procedure: "verified",
      sources: [CERTEGY_SITE],
    }),
    {
      freezeLink: { url: CERTEGY_SITE, label: "Open Certegy consumer assistance", kind: "options" },
      consumerNote: "Check-writing history. Use its consumer assistance site for the current options.",
      acceptsFreezeLetters: false,
    },
  ),
  withDirectory(
    {
      ...specialtyAgency("early-warning", "Early Warning Services", null, []),
      freezeProcedure: "none",
      verificationConfidence: "verified",
      sourceCitations: [OWNER_DIRECTORY],
    },
    {
      consumerNote: "It could not be confirmed that Early Warning currently offers a security freeze. No letter is made.",
      acceptsFreezeLetters: false,
    },
  ),
  withDirectory(
    withVerified(specialtyAgency("id-analytics-lexisnexis", "LexisNexis Risk Solutions", null, ["SageStream", "ID Analytics"]), {
      website: "consumer.risk.lexisnexis.com",
      portal: LEXISNEXIS_FREEZE,
      phone: "1-800-456-1244",
      mail: "Attn: Security Freeze, P.O. Box 105108, Atlanta, GA 30348-5108",
      procedure: "verified",
      sources: [LEXISNEXIS_FREEZE],
    }),
    {
      freezeLink: { url: LEXISNEXIS_FREEZE, label: "Open the LexisNexis freeze portal", kind: "portal" },
      consumerNote: "Also covers SageStream. Freeze online, by phone, or by mail.",
      acceptsFreezeLetters: true,
    },
  ),
];

/** The three nationwide bureaus — the only entities with a verified statutory freeze right in the seed. Portals, phones, and mailing addresses verified 2026-11-21 from Experian's own freeze article. */
export const BUREAU_AGENCIES: SpecialtyAgency[] = [
  withVerified(bureauAgency("experian", "Experian"), {
    website: "experian.com",
    portal: "https://www.experian.com/help/credit-freeze/",
    phone: "888-397-3742",
    mail: "Experian Security Freeze, P.O. Box 9554, Allen, TX 75013",
    procedure: "statutory",
    sources: [EXPERIAN_FREEZE_ARTICLE],
  }),
  withVerified(bureauAgency("equifax", "Equifax"), {
    website: "equifax.com",
    portal: "https://www.equifax.com/personal/credit-report-services/credit-freeze/",
    phone: "888-298-0045",
    mail: "Equifax Information Services LLC, P.O. Box 105788, Atlanta, GA 30348-5788",
    procedure: "statutory",
    sources: [EXPERIAN_FREEZE_ARTICLE],
  }),
  withVerified(bureauAgency("transunion", "TransUnion"), {
    website: "transunion.com",
    portal: "https://www.transunion.com/credit-freeze",
    phone: "800-916-8800",
    mail: "P.O. Box 160, Woodlyn, PA 19094",
    procedure: "statutory",
    sources: [EXPERIAN_FREEZE_ARTICLE],
  }),
];

export const ALL_AGENCIES: SpecialtyAgency[] = [...BUREAU_AGENCIES, ...SPECIALTY_AGENCIES];

export function findAgency(id: string): SpecialtyAgency | undefined {
  return ALL_AGENCIES.find((a) => a.id === id);
}

/** Fields that are UNVERIFIED on an agency record (test 13). */
export function unverifiedFields(agency: SpecialtyAgency): string[] {
  const fields: [string, VerifiedField][] = [
    ["officialWebsite", agency.officialWebsite],
    ["consumerWebsite", agency.consumerWebsite],
    ["disclosurePortal", agency.disclosurePortal],
    ["freezePortal", agency.freezePortal],
    ["freezeMailingAddress", agency.freezeMailingAddress],
    ["verifiedEmail", agency.verifiedEmail],
    ["verifiedFax", agency.verifiedFax],
    ["verifiedTelephone", agency.verifiedTelephone],
    ["onlineSubmission", agency.onlineSubmission],
    ["mailSubmission", agency.mailSubmission],
    ["faxSubmission", agency.faxSubmission],
    ["freezeRemovalProcedure", agency.freezeRemovalProcedure],
    ["temporaryLiftProcedure", agency.temporaryLiftProcedure],
  ];
  return fields.filter(([, f]) => !f.verified).map(([name]) => name);
}
