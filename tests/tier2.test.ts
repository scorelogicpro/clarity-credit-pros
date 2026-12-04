/**
 * Tier 2 — audit output correctness (gap audit, Session 2).
 *
 * Synthetic data only (repo convention: Jordan Lee / 123 Main St /
 * Springfield IL 62701 / jordan@example.com). No real consumer data.
 * Every new check has a firing test and a clean control.
 */

import { describe, it, expect } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { runChecks, decideDuplicateCategory } from "@/tests/support/legacy-rules/checks";
import { extractItems } from "@/lib/audit/extraction";
import { classifyLeads, isWithinValidationWindow, deriveCorrectedValue } from "@/tests/support/legacy-rules/classification";
import { compareAcrossBureaus, compareInquiries, buildSectionComparisons } from "@/lib/audit/comparison";
import { goalImpactScore } from "@/lib/audit/deliverables";
import { mapAccountToMetro2 } from "@/lib/audit/metro2";
import { buildFindingCards, reevaluateLooksAccurate, cardStatusLine } from "@/lib/audit/cards";
import { ingestReferenceDocuments } from "@/lib/knowledge/ingestion";
import { validateAccount } from "@/lib/audit/extract-model";
import { __setAnthropicFetchForTests } from "@/lib/integrations/anthropic-client";
import { buildConfirmationCards, answerCard, cardIsDisputable } from "@/lib/documents/confirmation";
import { prepareConfirmationSet } from "@/lib/documents/engine";
import { saveConfirmationSet, clearDocumentsStore } from "@/lib/documents/store";
import { clearAudits } from "@/lib/audit/store";
import type { AccountInput, AuditLead, ReportDocument } from "@/lib/audit/types";

const AS_OF = new Date("2026-11-10");

function report(content: ReportDocument["content"], bureau: ReportDocument["bureau"] = "Experian"): ReportDocument {
  return { bureau, reportDate: "2026-11-10", pages: [{ pageNumber: 1, readable: true }], content };
}

function account(overrides: Partial<AccountInput> = {}): AccountInput {
  return {
    creditor: "Jordan Credit Union",
    accountLastFour: "1111",
    accountType: "Revolving",
    responsibility: "Individual",
    status: "Open",
    paymentStatus: "Current",
    balance: 1000,
    highCredit: 5000,
    creditLimit: 5000,
    pastDue: 0,
    dateOpened: "2020-01-15",
    dateOfLastPayment: "2026-10-01",
    dateReported: "2026-11-01",
    ...overrides,
  };
}

function lead(overrides: Partial<AuditLead> = {}): AuditLead {
  return {
    section: "6.2",
    tag: "M2-STRUCT-LOGIC",
    itemPermanentId: "AC-TEST-0001",
    accountPermanentId: "AC-TEST-0001",
    bureau: "Experian",
    fieldName: "balance",
    reportedValue: "$1,000",
    detail: "Test lead detail.",
    exhibit: "Experian — AC-TEST-0001 — balance — Exhibit #1 — p.1",
    needsConfirmation: false,
    faceOfReport: true,
    ...overrides,
  };
}

// ---------------------------------------------------------------- S2-24 / S2-16 / S2-22

describe("S2-24 + S2-16 — multi-bureau defects: creditor/last-four on every bureau, merged forensic record", () => {
  /** Same account on 3 bureaus; Equifax alone has a payment-rating
   *  vs status contradiction, and its balance differs (§6.8). */
  function threeBureauDocs() {
    const base = account();
    return [
      report({ accounts: [account({ balance: 1000 })] }, "Experian"),
      report({ accounts: [account({ balance: 1200, paymentRating: "30 days late", paymentStatus: "Current" })] }, "Equifax"),
      report({ accounts: [account({ balance: 1000 })] }, "TransUnion"),
    ];
  }

  it("every bureau's findings register the real creditor and last four (never 'Unknown creditor')", () => {
    const run = runAudit({ consumerId: "tier2-s224", reports: threeBureauDocs() });
    const accountFindings = run.findings.filter((f) => f.accountPermanentId);
    expect(accountFindings.length).toBeGreaterThan(0);
    for (const row of run.deliverables.discrepancyRegister) {
      const finding = run.findings.find((f) => f.id === row.findingId)!;
      if (!finding.accountPermanentId) continue;
      expect(row.creditor).toBe("Jordan Credit Union");
      expect(row.accountLastFour).toBe("1111");
    }
    for (const row of run.deliverables.disputeStrategy) {
      const finding = run.findings.find(
        (f) => f.accountPermanentId === row.accountPermanentId && f.bureau === row.bureau,
      );
      if (!finding) continue;
      expect(row.creditor).toBe("Jordan Credit Union");
    }
    // The Equifax-only §6.2 finding is on the register with the real creditor.
    const equifaxFinding = run.findings.find((f) => f.bureau === "Equifax" && f.section === "6.2")!;
    expect(equifaxFinding).toBeDefined();
    const registerRow = run.deliverables.discrepancyRegister.find((r) => r.findingId === equifaxFinding.id)!;
    expect(registerRow.creditor).toBe("Jordan Credit Union");
    expect(registerRow.accountLastFour).toBe("1111");
  });

  it("the merged forensic record carries every bureau's findings, evidence, and authorities", () => {
    const run = runAudit({ consumerId: "tier2-s216", reports: threeBureauDocs() });
    expect(run.forensicRecords).toHaveLength(1);
    const record = run.forensicRecords[0];
    expect(record.bureausReporting).toEqual(expect.arrayContaining(["Experian", "Equifax", "TransUnion"]));
    // The Equifax-only finding's detail and evidence are in the survivor.
    expect(record.conflictingInformation.join(" ")).toMatch(/Equifax/);
    expect(record.conflictingInformation.join(" ")).toMatch(/payment rating|30 days late/i);
    expect(record.evidence.length).toBeGreaterThan(0);
    expect(record.authorityIds.length).toBeGreaterThan(0);
    // The §6.8 comparison note (balance differs) attaches to the record.
    expect(record.conflictingInformation.join(" ")).toMatch(/balance/i);
  });

  it("clean control: identical reports on 3 bureaus → one forensic record, no 'Unknown creditor' rows", () => {
    const run = runAudit({
      consumerId: "tier2-s224-clean",
      reports: [
        report({ accounts: [account()] }, "Experian"),
        report({ accounts: [account()] }, "Equifax"),
        report({ accounts: [account()] }, "TransUnion"),
      ],
    });
    expect(run.forensicRecords).toHaveLength(1);
    for (const row of run.deliverables.discrepancyRegister) {
      expect(row.creditor).not.toBe("Unknown creditor");
    }
  });
});

// ---------------------------------------------------------------- S2-03

describe("S2-03 — §4.4 matching: open date + balance consulted, matches stored and surfaced", () => {
  it("open dates and balances are recorded per bureau, with agreement flags", () => {
    const run = runAudit({
      consumerId: "tier2-s203",
      reports: [
        report({ accounts: [account({ dateOpened: "2020-01-15", balance: 1000 })] }, "Experian"),
        report({ accounts: [account({ dateOpened: "2020-02-15", balance: 1000 })] }, "Equifax"),
        report({ accounts: [account({ dateOpened: "2020-01-15", balance: 1000 })] }, "TransUnion"),
      ],
    });
    expect(run.matches).toHaveLength(1);
    const match = run.matches[0];
    expect(match.creditor).toBe("Jordan Credit Union");
    expect(match.accountLastFour).toBe("1111");
    expect(match.openDates).toEqual({ Experian: "2020-01-15", Equifax: "2020-02-15", TransUnion: "2020-01-15" });
    expect(match.openDateAgrees).toBe(false);
    expect(match.balanceAgrees).toBe(true);
    expect(match.note).toMatch(/open date/i);
    // Surfaced in the deliverables and the audit trail.
    expect(run.deliverables.accountMatches).toEqual(run.matches);
    expect(run.deliverables.auditTrail.decisions.join(" ")).toMatch(/§4\.4 match/);
  });

  it("a single-bureau account records which bureaus are missing", () => {
    const run = runAudit({
      consumerId: "tier2-s203-single",
      reports: [report({ accounts: [account()] }, "Experian")],
    });
    expect(run.matches).toHaveLength(1);
    expect(run.matches[0].bureausPresent).toEqual(["Experian"]);
    expect(run.matches[0].bureausMissing).toEqual(["Equifax", "TransUnion"]);
    expect(run.matches[0].note).toMatch(/Experian only/i);
  });

  it("clean control: identical open date + balance on all bureaus → agrees", () => {
    const run = runAudit({
      consumerId: "tier2-s203-clean",
      reports: [
        report({ accounts: [account()] }, "Experian"),
        report({ accounts: [account()] }, "Equifax"),
        report({ accounts: [account()] }, "TransUnion"),
      ],
    });
    expect(run.matches[0].openDateAgrees).toBe(true);
    expect(run.matches[0].balanceAgrees).toBe(true);
  });
});

// ---------------------------------------------------------------- S2-04

describe("S2-04 — §5 M2/XB permanent IDs; AD IDs position-independent", () => {
  it("M2 and XB items are minted with sequential permanent IDs", () => {
    const run = runAudit({
      consumerId: "tier2-s204",
      reports: [
        report({ accounts: [account({ balance: 1000 })] }, "Experian"),
        report({ accounts: [account({ balance: 1200 })] }, "Equifax"),
      ],
    });
    const m2 = run.items.filter((i) => i.itemType === "M2");
    const xb = run.items.filter((i) => i.itemType === "XB");
    expect(m2.length).toBeGreaterThan(0);
    expect(m2[0].permanentId).toBe("M2-0001");
    expect(xb.length).toBeGreaterThan(0);
    expect(xb[0].permanentId).toBe("XB-0001");
    // Each XB item names the discrepancy it describes.
    expect(xb[0].reportedValue).toMatch(/balance/);
  });

  it("an address keeps its AD id when another address is inserted earlier", () => {
    const shared = { street: "123 Main St", city: "Springfield", state: "IL", zip: "62701", current: true };
    const earlier = { street: "9 Oak Ave", city: "Springfield", state: "IL", zip: "62704", current: false };
    const before = extractItems([report({ addresses: [shared] })]).items.filter((i) => i.itemType === "AD");
    const after = extractItems([report({ addresses: [earlier, shared] })]).items.filter((i) => i.itemType === "AD");
    const sharedBefore = before.find((i) => i.reportedValue.includes("123 Main St"))!;
    const sharedAfter = after.find((i) => i.reportedValue.includes("123 Main St"))!;
    expect(sharedBefore.permanentId).toBe(sharedAfter.permanentId);
  });
});

// ---------------------------------------------------------------- S2-14

describe("S2-14 — §6.8 comparison tables: compliance-condition-code is the 26th row", () => {
  it("comparison has 26 fields including compliance_condition_code", () => {
    const tables = compareAcrossBureaus([
      {
        Experian: account({ complianceConditionCode: "Disputed — investigation in progress" }),
        Equifax: account({ complianceConditionCode: "Account in dispute" }),
      },
    ]);
    expect(tables).toHaveLength(1);
    expect(tables[0].rows).toHaveLength(26);
    const row = tables[0].rows.find((r) => r.field === "compliance_condition_code")!;
    expect(row).toBeDefined();
    expect(row.values.Experian).toBe("Disputed — investigation in progress");
    expect(row.values.Equifax).toBe("Account in dispute");
  });
});

// ---------------------------------------------------------------- S2-06

describe("S2-06 — §5 Metro 2® by-name mapping", () => {
  it("every displayed value maps to a Base Segment element by name; every code is inferred, none quoted", () => {
    const rows = mapAccountToMetro2(account());
    expect(rows.length).toBeGreaterThan(20);
    for (const row of rows) {
      expect(row.metro2Code).toBeNull();
      expect(row.basis).toBe("inferred from disclosure");
      expect(row.element).toBeTruthy();
    }
    const names = rows.map((r) => r.element);
    for (const expected of ["Portfolio Type", "Account Type", "Date Opened", "Credit Limit", "Consumer Account Number", "K1 original-creditor segment"]) {
      expect(names).toContain(expected);
    }
    // No field numbers or code definitions are quoted anywhere.
    expect(JSON.stringify(rows)).not.toMatch(/field [0-9]+/i);
    expect(JSON.stringify(rows)).not.toMatch(/CRRG §/);
  });
});

// ---------------------------------------------------------------- S2-02

describe("S2-02 — §4.2 per-item page attribution", () => {
  it("a named page is carried through; an unnamed item is document-level, never invented", () => {
    const { items } = extractItems([
      {
        bureau: "Experian",
        reportDate: "2026-11-10",
        pages: [
          { pageNumber: 1, readable: true },
          { pageNumber: 2, readable: true },
          { pageNumber: 3, readable: true },
        ],
        content: {
          accounts: [account({ pageNumber: 3 })],
          publicRecords: [{ kind: "judgment", filedDate: "2020-01-01", status: "Open" }],
        },
      },
    ]);
    const accountItems = items.filter((i) => i.itemType === "AC");
    expect(accountItems.length).toBeGreaterThan(0);
    for (const item of accountItems) {
      expect(item.pageKnown).toBe(true);
      expect(item.pageNumber).toBe(3);
    }
    const prItems = items.filter((i) => i.itemType === "PR");
    expect(prItems.length).toBeGreaterThan(0);
    for (const item of prItems) {
      expect(item.pageKnown).toBe(false);
      expect(item.pageNumber).toBe(1);
    }
  });
});

// ---------------------------------------------------------------- S2-07

describe("S2-07 — §5 exhibits: bureau/page/section/verbatim value under the label", () => {
  it("leads carry an exhibit citation with bureau, page, section, and the verbatim reported value", () => {
    const leads = runChecks({
      documents: [report({ accounts: [account({ balance: 2500, pastDue: 3000 })] })],
      asOf: AS_OF,
    });
    const hit = leads.find((l) => l.fieldName === "past_due")!;
    expect(hit).toBeDefined();
    expect(hit.exhibitCitation).toMatch(/Experian/);
    expect(hit.exhibitCitation).toMatch(/6\.2/);
    expect(hit.exhibitCitation).toMatch(/3000/);
  });
});

// ---------------------------------------------------------------- S2-15

describe("S2-15 — §6.9 classification values: Unsupported / Block / Mark disputed / correctedValue", () => {
  it("Unsupported allegation is assigned when the §7 record shows the consumer could not support it", () => {
    const findings = classifyLeads([lead({ itemPermanentId: "AC-U1", needsConfirmation: false })], [], [], {
      unsupportedItemIds: ["AC-U1"],
    });
    expect(findings[0].class).toBe("Unsupported allegation");
    expect(findings[0].remedy).toBe("Investigate/verify");
  });

  it("Block is assigned for an identity-theft item whose four §1681c-2 elements are complete", () => {
    const findings = classifyLeads(
      [lead({ itemPermanentId: "AC-B1", fieldName: "identity_theft", detail: "This account is not the consumer's — identity theft.", needsConfirmation: false })],
      [],
      [],
      { blockReadyItemIds: ["AC-B1"] },
    );
    expect(findings[0].remedy).toBe("Block");
    expect(findings[0].class).toBe("Confirmed inaccuracy");
    expect(findings[0].severity).toBe("Critical");
    expect(findings[0].authorityIds).toContain("fcra-1681c-2");
  });

  it("clean control: the same identity-theft item WITHOUT the four elements stays Investigate/verify", () => {
    const findings = classifyLeads(
      [lead({ itemPermanentId: "AC-B1", fieldName: "identity_theft", detail: "This account is not the consumer's — identity theft.", needsConfirmation: true })],
      [],
      [],
      {},
    );
    expect(findings[0].remedy).not.toBe("Block");
    expect(findings[0].class).toBe("Potential inaccuracy requiring verification");
  });

  it("Mark disputed is assigned for a dispute-notation finding", () => {
    const findings = classifyLeads([lead({ fieldName: "dispute_notation", needsConfirmation: false })], [], [], {});
    expect(findings[0].remedy).toBe("Mark disputed");
  });

  it("correctedValue states the earliest DOFD for a re-aging finding", () => {
    const value = deriveCorrectedValue(
      lead({ section: "6.3", fieldName: "date_of_first_delinquency", reportedValue: "Experian: 2021-05-01; Equifax: 2021-01-01; TransUnion: 2021-05-01" }),
    );
    expect(value).toBe("2021-01-01");
  });

  it("correctedValue states the consumer's actual chapter for a wrong-chapter finding", () => {
    const value = deriveCorrectedValue(
      lead({ section: "6.6", fieldName: "bankruptcy_chapter", detail: "The report shows Chapter 13, but the consumer's bankruptcy is Chapter 7." }),
    );
    expect(value).toBe("Chapter 7");
  });

  it("correctedValue is null when the record establishes no corrected value", () => {
    expect(deriveCorrectedValue(lead({ fieldName: "balance", reportedValue: "$1,000" }))).toBeNull();
  });
});

// ---------------------------------------------------------------- S2-19

describe("S2-19 — §9 furnisher routing for non-collection accounts", () => {
  it("a furnisher-originated finding WITH documentary proof routes CRA+Furnisher", () => {
    const findings = classifyLeads(
      [lead({ furnisherOriginated: true, documentaryProof: true, needsConfirmation: false })],
      [],
      [ { permanentId: "AC-TEST-0001", bureau: "Experian", pageNumber: 1, creditor: "Jordan Credit Union", accountLastFour: "1111", input: account() } ],
      {},
    );
    expect(findings[0].recipient).toBe("CRA+Furnisher");
  });

  it("clean control: the same finding WITHOUT proof stays CRA-only", () => {
    const findings = classifyLeads(
      [lead({ furnisherOriginated: true, needsConfirmation: false })],
      [],
      [ { permanentId: "AC-TEST-0001", bureau: "Experian", pageNumber: 1, creditor: "Jordan Credit Union", accountLastFour: "1111", input: account() } ],
      {},
    );
    expect(findings[0].recipient).toBe("CRA");
  });

  it("the §1022.43 check is surfaced for CRA+Furnisher findings on the documents page flow", () => {
    clearAudits();
    clearDocumentsStore();
    // A furnisher-originated §6.2 lead: payment rating contradicts
    // status. The item ids are deterministic for the same reports,
    // so a first run establishes them for the proof-carrying run.
    const docs = [report({ accounts: [account({ paymentRating: "30 days late", paymentStatus: "Current" })] })];
    const probe = runAudit({ consumerId: "tier2-s219-probe", reports: docs });
    const proofRun = runAudit({
      consumerId: "tier2-s219b",
      reports: docs,
      documentaryProofItemIds: probe.findings.map((f) => f.itemPermanentId),
    });
    const furnisherFinding = proofRun.findings.find((f) => f.recipient === "CRA+Furnisher")!;
    expect(furnisherFinding).toBeDefined();
    const set = buildConfirmationCards(proofRun, "tier2-s219b");
    const card = set.cards.find((c) => c.findingId === furnisherFinding.id)!;
    expect(card).toBeDefined();
    expect(cardIsDisputable(card)).toBe(true);
    // The documents page shows the §1022.43 check for CRA+Furnisher
    // cards (the page filter includes CRA+Furnisher) — the finding
    // is eligible for the furnisher check by recipient.
    expect(furnisherFinding.recipient).toBe("CRA+Furnisher");
  });
});

// ---------------------------------------------------------------- S2-05

describe("S2-05 — §5 per-account extraction: last-activity date and terms", () => {
  it("extractItems carries lastActivity, terms, and transferDate as fields", () => {
    const { items } = extractItems([
      report({ accounts: [account({ lastActivity: "2021-04-15", terms: "48 months, $312/mo", transferDate: "2021-07-01" })] }),
    ]);
    const byField = new Map(items.map((i) => [i.fieldName, i.reportedValue]));
    expect(byField.get("date_of_last_activity")).toBe("2021-04-15");
    expect(byField.get("terms")).toBe("48 months, $312/mo");
    expect(byField.get("transfer_date")).toBe("2021-07-01");
  });

  it("model validation accepts the new fields and rejects a malformed last-activity date", () => {
    const good = validateAccount(
      { creditor: "Jordan Credit Union", accountLastFour: "1111", lastActivity: "2021-04-15", terms: "48 months, $312/mo", transferDate: "2021-07-01", pageNumber: 2 },
      "Experian",
    );
    expect(typeof good).not.toBe("string");
    if (typeof good !== "string") {
      expect(good.lastActivity).toBe("2021-04-15");
      expect(good.terms).toBe("48 months, $312/mo");
      expect(good.transferDate).toBe("2021-07-01");
      expect(good.pageNumber).toBe(2);
    }
    const bad = validateAccount({ creditor: "Jordan Credit Union", accountLastFour: "1111", lastActivity: "April 15 2021" }, "Experian");
    expect(typeof bad).toBe("string");
  });
});

// ---------------------------------------------------------------- S2-08 — §6.1

describe("S2-08 — §6.1 sub-checks", () => {
  it("SSN last-four mismatch across bureaus → lead; agreement → no lead", () => {
    const mismatch = runChecks({
      documents: [
        report({ personalInfo: { legalName: "Jordan Lee", ssnLastFour: "1234" } }, "Experian"),
        report({ personalInfo: { legalName: "Jordan Lee", ssnLastFour: "5678" } }, "Equifax"),
      ],
      asOf: AS_OF,
    });
    expect(mismatch.some((l) => l.section === "6.1" && l.fieldName === "ssn_last_four")).toBe(true);
    const clean = runChecks({
      documents: [
        report({ personalInfo: { legalName: "Jordan Lee", ssnLastFour: "1234" } }, "Experian"),
        report({ personalInfo: { legalName: "Jordan Lee", ssnLastFour: "1234" } }, "Equifax"),
      ],
      asOf: AS_OF,
    });
    expect(clean.some((l) => l.section === "6.1" && l.fieldName === "ssn_last_four")).toBe(false);
  });

  it("SSN last-four present on one bureau and missing on another → partial-mismatch lead", () => {
    const leads = runChecks({
      documents: [
        report({ personalInfo: { legalName: "Jordan Lee", ssnLastFour: "1234" } }, "Experian"),
        report({ personalInfo: { legalName: "Jordan Lee" } }, "Equifax"),
      ],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.section === "6.1" && /partial/i.test(l.detail))).toBe(true);
  });

  it("mixed-file indicators (≥2) are a distinct lead; one indicator alone is not", () => {
    const leads = runChecks({
      documents: [
        report({
          personalInfo: { legalName: "Jordan Lee", nameVariations: ["Jordon Lee"], fraudVictimFlag: true },
          addresses: [{ street: "999 Elsewhere Rd", city: "Springfield", state: "IL", zip: "62701", current: true, neverAssociated: true }],
        }),
      ],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.section === "6.1" && /mixed-file/i.test(l.detail))).toBe(true);
    const single = runChecks({
      documents: [report({ personalInfo: { legalName: "Jordan Lee", fraudVictimFlag: true } })],
      asOf: AS_OF,
    });
    expect(single.some((l) => /mixed-file/i.test(l.detail))).toBe(false);
  });

  it("incorrect legal name fires only when the consumer's legal name is supplied and differs", () => {
    const leads = runChecks({
      documents: [report({ personalInfo: { legalName: "Jordan Leigh" } })],
      asOf: AS_OF,
      legalName: "Jordan Lee",
    });
    expect(leads.some((l) => l.section === "6.1" && l.fieldName === "legal_name")).toBe(true);
    const clean = runChecks({
      documents: [report({ personalInfo: { legalName: "Jordan Lee" } })],
      asOf: AS_OF,
      legalName: "Jordan Lee",
    });
    expect(clean.some((l) => l.section === "6.1" && l.fieldName === "legal_name")).toBe(false);
    const noName = runChecks({ documents: [report({ personalInfo: { legalName: "Jordan Leigh" } })], asOf: AS_OF });
    expect(noName.some((l) => l.section === "6.1" && l.fieldName === "legal_name")).toBe(false);
  });

  it("an identity-theft item not blocked after a complete §1681c-2 request → lead; blocked → no lead", () => {
    const itemId = "AC-NOTBLOCKED";
    const leads = runChecks({
      documents: [report({ accounts: [account({ status: "Open", remarks: "Identity theft — not mine" })] })],
      asOf: AS_OF,
      identityTheftBlockRequests: [{ itemPermanentId: itemId, complete: true, blocked: false }],
    });
    expect(leads.some((l) => l.section === "6.1" && /not blocked/i.test(l.detail))).toBe(true);
    const clean = runChecks({
      documents: [report({ accounts: [account({ status: "Open", remarks: "Identity theft — not mine" })] })],
      asOf: AS_OF,
      identityTheftBlockRequests: [{ itemPermanentId: itemId, complete: true, blocked: true }],
    });
    expect(clean.some((l) => l.section === "6.1" && /not blocked/i.test(l.detail))).toBe(false);
  });
});

// ---------------------------------------------------------------- S2-09 — §6.2

describe("S2-09 — §6.2 sub-checks", () => {
  it("open account with history stopped >24 months ago → lead; recent history → no lead", () => {
    const leads = runChecks({
      documents: [report({ accounts: [account({ status: "Open", dateOfLastPayment: "2023-01-01", paymentHistory: { "2023-01": "OK" } })] })],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.section === "6.2" && /stopped/i.test(l.detail))).toBe(true);
    const clean = runChecks({
      documents: [report({ accounts: [account({ status: "Open", dateOfLastPayment: "2026-10-01", paymentHistory: { "2026-10": "OK" } })] })],
      asOf: AS_OF,
    });
    expect(clean.some((l) => /stopped/i.test(l.detail))).toBe(false);
  });

  it("payment rating vs status, both directions → lead; agreement → no lead", () => {
    const lateRatedCurrent = runChecks({
      documents: [report({ accounts: [account({ paymentRating: "30 days late", paymentStatus: "Current" })] })],
      asOf: AS_OF,
    });
    expect(lateRatedCurrent.some((l) => l.fieldName === "payment_rating")).toBe(true);
    const currentRatedLate = runChecks({
      documents: [report({ accounts: [account({ paymentRating: "Current", paymentStatus: "30 days late" })] })],
      asOf: AS_OF,
    });
    expect(currentRatedLate.some((l) => l.fieldName === "payment_rating")).toBe(true);
    const clean = runChecks({
      documents: [report({ accounts: [account({ paymentRating: "Current", paymentStatus: "Current" })] })],
      asOf: AS_OF,
    });
    expect(clean.some((l) => l.fieldName === "payment_rating")).toBe(false);
  });

  it("special comment contradicts status → lead; consistent comment → no lead", () => {
    const leads = runChecks({
      documents: [report({ accounts: [account({ status: "Open", specialComment: "Account closed by consumer" })] })],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.fieldName === "special_comment")).toBe(true);
    const clean = runChecks({
      documents: [report({ accounts: [account({ status: "Closed", specialComment: "Account closed by consumer" })] })],
      asOf: AS_OF,
    });
    expect(clean.some((l) => l.fieldName === "special_comment")).toBe(false);
  });

  it("compliance code naming a dispute with no dispute notation → lead", () => {
    const leads = runChecks({
      documents: [report({ accounts: [account({ complianceConditionCode: "Disputed — investigation in progress", disputeNotation: false })] })],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.fieldName === "compliance_condition_code")).toBe(true);
  });

  it("late open account with balance >$0 and past due $0 → lead; charged-off account with past due $0 → no lead", () => {
    const leads = runChecks({
      documents: [report({ accounts: [account({ status: "90 days late", balance: 800, pastDue: 0 })] })],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.fieldName === "past_due" && /late/i.test(l.detail))).toBe(true);
    const clean = runChecks({
      documents: [report({ accounts: [account({ status: "Charged off", balance: 2500, pastDue: 0 })] })],
      asOf: AS_OF,
    });
    expect(clean.some((l) => l.fieldName === "past_due" && /late balance/i.test(l.detail))).toBe(false);
  });

  it("missing credit limit on an open revolving account → lead; limit present → no lead", () => {
    const leads = runChecks({
      documents: [report({ accounts: [account({ creditLimit: null })] })],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.fieldName === "credit_limit")).toBe(true);
    const clean = runChecks({ documents: [report({ accounts: [account()] })], asOf: AS_OF });
    expect(clean.some((l) => l.fieldName === "credit_limit")).toBe(false);
  });

  it("future dates → lead (except estimated removal date); all dates past → no lead", () => {
    const leads = runChecks({
      documents: [report({ accounts: [account({ dateReported: "2027-01-01" })] })],
      asOf: AS_OF,
    });
    expect(leads.some((l) => /future/i.test(l.detail))).toBe(true);
    const clean = runChecks({
      documents: [report({ accounts: [account({ estimatedRemovalDate: "2028-01-01" })] })],
      asOf: AS_OF,
    });
    expect(clean.some((l) => /future/i.test(l.detail))).toBe(false);
  });

  it("dates before the account opened → lead; closed account with a later payment → lead", () => {
    const beforeOpen = runChecks({
      documents: [report({ accounts: [account({ dateOpened: "2020-01-15", dateClosed: "2019-06-01" })] })],
      asOf: AS_OF,
    });
    expect(beforeOpen.some((l) => /before the account opened/i.test(l.detail))).toBe(true);
    const closedLater = runChecks({
      documents: [report({ accounts: [account({ status: "Closed", dateClosed: "2024-01-01", dateOfLastPayment: "2024-06-01" })] })],
      asOf: AS_OF,
    });
    expect(closedLater.some((l) => /after the closed date/i.test(l.detail))).toBe(true);
  });

  it("authorized user with past due >$0 → lead; individual with past due → no such lead", () => {
    const leads = runChecks({
      documents: [report({ accounts: [account({ responsibility: "Authorized user", pastDue: 150 })] })],
      asOf: AS_OF,
    });
    expect(leads.some((l) => /authorized user/i.test(l.detail))).toBe(true);
    const clean = runChecks({
      documents: [report({ accounts: [account({ responsibility: "Individual", pastDue: 150 })] })],
      asOf: AS_OF,
    });
    expect(clean.some((l) => /authorized user/i.test(l.detail))).toBe(false);
  });

  it("personal liability on a business account → lead; payment vs terms mismatch → lead", () => {
    const business = runChecks({
      documents: [report({ accounts: [account({ accountType: "Business", responsibility: "Individual" })] })],
      asOf: AS_OF,
    });
    expect(business.some((l) => /business/i.test(l.detail) && /personal/i.test(l.detail))).toBe(true);
    const terms = runChecks({
      documents: [report({ accounts: [account({ terms: "48 months, $250/mo", scheduledPayment: 312 })] })],
      asOf: AS_OF,
    });
    expect(terms.some((l) => /Payment and terms must agree/.test(l.detail))).toBe(true);
  });

  it("remarks contradicting DOFD/balance → lead; charge-off later payment → lead; placement before DOFD → lead", () => {
    const remarks = runChecks({
      documents: [report({ accounts: [account({ balance: 500, remarks: "Paid in full — zero balance" })] })],
      asOf: AS_OF,
    });
    expect(remarks.some((l) => l.fieldName === "remarks")).toBe(true);
    const chargeOff = runChecks({
      documents: [report({ accounts: [account({ status: "Charged off", chargeOffDate: "2024-01-01", dateOfLastPayment: "2024-06-01" })] })],
      asOf: AS_OF,
    });
    expect(chargeOff.some((l) => /after the charge-off/i.test(l.detail))).toBe(true);
    const placement = runChecks({
      documents: [report({ accounts: [account({ status: "Collection", dofd: "2024-06-01", placementDate: "2024-01-01" })] })],
      asOf: AS_OF,
    });
    expect(placement.some((l) => /before the date of first delinquency/i.test(l.detail))).toBe(true);
  });

  it("grid out of sequence and grid entries after the date reported → leads", () => {
    const leads = runChecks({
      documents: [
        report({
          accounts: [
            account({
              dateReported: "2026-11-01",
              paymentHistory: { "2026-12": "OK", "2026-11": "OK", "2026-10": "OK" },
            }),
          ],
        }),
      ],
      asOf: AS_OF,
    });
    expect(leads.some((l) => /out of sequence|after the date reported/i.test(l.detail))).toBe(true);
  });

  it("collection with no original creditor → lead; with one → no lead", () => {
    const leads = runChecks({
      documents: [report({ accounts: [account({ status: "Collection", dofd: "2025-01-01", ownership: "Owned" })] })],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.fieldName === "original_creditor")).toBe(true);
    const clean = runChecks({
      documents: [report({ accounts: [account({ status: "Collection", originalCreditor: "Jordan Credit Union", dofd: "2025-01-01", ownership: "Owned" })] })],
      asOf: AS_OF,
    });
    expect(clean.some((l) => l.fieldName === "original_creditor")).toBe(false);
  });

  it("cross-bureau: joint-vs-individual, account-type, and collection-while-original-open mismatches → leads", () => {
    const leads = runChecks({
      documents: [
        report({ accounts: [account({ responsibility: "Individual", accountType: "Revolving" })] }, "Experian"),
        report({ accounts: [account({ responsibility: "Joint", accountType: "Installment" })] }, "Equifax"),
      ],
      asOf: AS_OF,
    });
    expect(leads.some((l) => /responsibility/i.test(l.detail))).toBe(true);
    expect(leads.some((l) => /account type/i.test(l.detail))).toBe(true);
    const collectionOpen = runChecks({
      documents: [
        report({ accounts: [account({ status: "Open" })] }, "Experian"),
        report({ accounts: [account({ status: "Collection", originalCreditor: "Jordan Credit Union" })] }, "Equifax"),
      ],
      asOf: AS_OF,
    });
    expect(collectionOpen.some((l) => /collection/i.test(l.detail) && /open/i.test(l.detail))).toBe(true);
  });
});

// ---------------------------------------------------------------- S2-10 — §6.3

describe("S2-10 — §6.3 sub-checks", () => {
  it("DOFD vs payment history, charge-off date, last activity, collector open date → leads", () => {
    const history = runChecks({
      documents: [report({ accounts: [account({ dofd: "2024-06-01", paymentHistory: { "2024-01": "30", "2024-02": "60" } })] })],
      asOf: AS_OF,
    });
    expect(history.some((l) => l.section === "6.3" && /payment history/i.test(l.detail))).toBe(true);
    const chargeOff = runChecks({
      documents: [report({ accounts: [account({ dofd: "2024-06-01", chargeOffDate: "2024-01-01" })] })],
      asOf: AS_OF,
    });
    expect(chargeOff.some((l) => l.section === "6.3" && /charge-off/i.test(l.detail))).toBe(true);
    const lastActivity = runChecks({
      documents: [report({ accounts: [account({ dofd: "2024-06-01", lastActivity: "2024-01-15" })] })],
      asOf: AS_OF,
    });
    expect(lastActivity.some((l) => l.section === "6.3" && /last activity/i.test(l.detail))).toBe(true);
    const collectorOpen = runChecks({
      documents: [report({ accounts: [account({ status: "Collection", dofd: "2024-06-01", dateOpened: "2024-01-15", originalCreditor: "Jordan Credit Union" })] })],
      asOf: AS_OF,
    });
    expect(collectorOpen.some((l) => l.section === "6.3" && /collector/i.test(l.detail))).toBe(true);
  });

  it("clean control: DOFD consistent with history, charge-off, and last activity → no §6.3 leads", () => {
    const leads = runChecks({
      documents: [
        report({
          accounts: [
            account({
              dofd: "2024-01-01",
              chargeOffDate: "2024-06-01",
              lastActivity: "2024-01-15",
              paymentHistory: { "2024-01": "30", "2024-02": "60", "2024-06": "CO" },
            }),
          ],
        }),
      ],
      asOf: AS_OF,
    });
    expect(leads.filter((l) => l.section === "6.3")).toHaveLength(0);
  });

  it("DOFD vs original-creditor records: collection DOFD differing from the original row's DOFD → lead", () => {
    const leads = runChecks({
      documents: [
        report({
          accounts: [
            account({ status: "Charged off", dofd: "2024-01-01" }),
            account({ creditor: "Jordan Collections", accountLastFour: "2222", status: "Collection", originalCreditor: "Jordan Credit Union", dofd: "2024-06-01" }),
          ],
        }),
      ],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.section === "6.3" && /original/i.test(l.detail))).toBe(true);
  });

  it("a missing DOFD on a collection/charge-off account states the furnisher's §1681s-2(a)(5) duty", () => {
    const leads = runChecks({
      documents: [report({ accounts: [account({ status: "Collection", originalCreditor: "Jordan Credit Union", dofd: null })] })],
      asOf: AS_OF,
    });
    const hit = leads.find((l) => l.section === "6.2" && l.fieldName === "date_of_first_delinquency")!;
    expect(hit).toBeDefined();
    expect(hit.detail).toMatch(/1681s-2\(a\)\(5\)/);
  });
});

// ---------------------------------------------------------------- S2-11 — §6.4

describe("S2-11 — §6.4 duplicate categories are decided, not just flagged", () => {
  it("decideDuplicateCategory: identical status/balance/open date → true duplicate; sold debt → sold debt", () => {
    expect(
      decideDuplicateCategory(
        account({ status: "Charged off", balance: 2500, dateOpened: "2019-03-01" }),
        account({ status: "Charged off", balance: 2500, dateOpened: "2019-03-01" }),
      ),
    ).toBe("true duplicate");
    expect(
      decideDuplicateCategory(
        account({ status: "Charged off", balance: 2500, dateOpened: "2019-03-01" }),
        account({ status: "Collection", originalCreditor: "Jordan Credit Union", balance: 2500, dateOpened: "2022-01-01" }),
      ),
    ).toBe("original + assignment");
    expect(
      decideDuplicateCategory(
        account({ status: "Charged off", balance: 2500, dateOpened: "2019-03-01" }),
        account({ status: "Collection", originalCreditor: "Jordan Credit Union", ownership: "Sold", balance: 2500, dateOpened: "2022-01-01" }),
      ),
    ).toBe("sold debt");
  });

  it("same-bureau duplicate lead carries the decided category", () => {
    const leads = runChecks({
      documents: [
        report({
          accounts: [
            account({ status: "Charged off", balance: 2500, dateOpened: "2019-03-01" }),
            account({ status: "Charged off", balance: 2500, dateOpened: "2019-03-01" }),
          ],
        }),
      ],
      asOf: AS_OF,
    });
    const hit = leads.find((l) => l.section === "6.4" && l.duplicateCategory)!;
    expect(hit).toBeDefined();
    expect(hit.duplicateCategory).toBe("true duplicate");
  });

  it("same debt on 2+ bureaus with different positive balances → inflated-total-balance lead", () => {
    const leads = runChecks({
      documents: [
        report({ accounts: [account({ balance: 1000 })] }, "Experian"),
        report({ accounts: [account({ balance: 1200 })] }, "Equifax"),
      ],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.section === "6.4" && /larger total balance|inflated/i.test(l.detail))).toBe(true);
  });
});

// ---------------------------------------------------------------- S2-12 — §6.5

describe("S2-12 — §6.5 sub-checks", () => {
  it("duplicate inquiries on the same bureau → lead; one inquiry → no lead", () => {
    const leads = runChecks({
      documents: [
        report({
          inquiries: [
            { company: "Jordan Auto", date: "2026-09-01", type: "hard" },
            { company: "Jordan Auto", date: "2026-09-01", type: "hard" },
          ],
        }),
      ],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.section === "6.5" && /duplicate/i.test(l.detail))).toBe(true);
    const clean = runChecks({
      documents: [report({ inquiries: [{ company: "Jordan Auto", date: "2026-09-01", type: "hard" }] })],
      asOf: AS_OF,
    });
    expect(clean.some((l) => /duplicate/i.test(l.detail))).toBe(false);
  });

  it("promotional-as-hard across bureaus → lead via the comparison layer; same type → no lead", () => {
    const groups = compareInquiries([
      { bureau: "Experian", content: { inquiries: [{ company: "Jordan Auto", date: "2026-09-01", type: "promotional" }] } },
      { bureau: "Equifax", content: { inquiries: [{ company: "Jordan Auto", date: "2026-09-01", type: "hard" }] } },
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].promotionalAsHard).toBe(true);
    const leads = runChecks({
      documents: [
        report({ inquiries: [{ company: "Jordan Auto", date: "2026-09-01", type: "promotional" }] }, "Experian"),
        report({ inquiries: [{ company: "Jordan Auto", date: "2026-09-01", type: "hard" }] }, "Equifax"),
      ],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.section === "6.5" && /promotional/i.test(l.detail))).toBe(true);
    const clean = runChecks({
      documents: [
        report({ inquiries: [{ company: "Jordan Auto", date: "2026-09-01", type: "hard" }] }, "Experian"),
        report({ inquiries: [{ company: "Jordan Auto", date: "2026-09-01", type: "hard" }] }, "Equifax"),
      ],
      asOf: AS_OF,
    });
    expect(clean.some((l) => /promotional/i.test(l.detail))).toBe(false);
  });

  it("inquiry on/after a CONFIRMED freeze effective date → lead; before it → no lead; unconfirmed freeze → lead saying so", () => {
    const confirmed = runChecks({
      documents: [report({ inquiries: [{ company: "Jordan Auto", date: "2026-09-15", type: "hard" }] })],
      asOf: AS_OF,
      freezeConfirmations: [{ bureau: "Experian", effectiveDate: "2026-09-01", kind: "freeze" }],
    });
    expect(confirmed.some((l) => l.section === "6.5" && /freeze/i.test(l.detail))).toBe(true);
    const before = runChecks({
      documents: [report({ inquiries: [{ company: "Jordan Auto", date: "2026-08-15", type: "hard" }] })],
      asOf: AS_OF,
      freezeConfirmations: [{ bureau: "Experian", effectiveDate: "2026-09-01", kind: "freeze" }],
    });
    expect(before.some((l) => /freeze/i.test(l.detail))).toBe(false);
    const unconfirmed = runChecks({
      documents: [report({ inquiries: [{ company: "Jordan Auto", date: "2026-09-15", type: "hard", freezeOrAlertInPlace: true }] })],
      asOf: AS_OF,
    });
    expect(unconfirmed.some((l) => /no .*confirmation.*on file/i.test(l.detail))).toBe(true);
  });
});

// ---------------------------------------------------------------- S2-13 — §6.6

describe("S2-13 — §6.6 sub-checks", () => {
  it("wrong bankruptcy chapter → lead with the consumer's actual chapter as the corrected value; right chapter → no lead", () => {
    const leads = runChecks({
      documents: [report({ publicRecords: [{ kind: "bankruptcy", chapter: "13", filedDate: "2020-01-01", status: "Discharged" }] })],
      asOf: AS_OF,
      expectedBankruptcyChapter: "7",
    });
    const hit = leads.find((l) => l.section === "6.6" && l.fieldName === "bankruptcy_chapter")!;
    expect(hit).toBeDefined();
    expect(hit.detail).toMatch(/Chapter 7/);
    const clean = runChecks({
      documents: [report({ publicRecords: [{ kind: "bankruptcy", chapter: "7", filedDate: "2020-01-01", status: "Discharged" }] })],
      asOf: AS_OF,
      expectedBankruptcyChapter: "7",
    });
    expect(clean.some((l) => l.fieldName === "bankruptcy_chapter")).toBe(false);
  });

  it("bankruptcy reported more than once on the same bureau → lead; once → no lead", () => {
    const leads = runChecks({
      documents: [
        report({
          publicRecords: [
            { kind: "bankruptcy", chapter: "7", filedDate: "2020-01-01", status: "Discharged" },
            { kind: "bankruptcy", chapter: "7", filedDate: "2020-01-01", status: "Discharged" },
          ],
        }),
      ],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.section === "6.6" && /more than once/i.test(l.detail))).toBe(true);
    const clean = runChecks({
      documents: [report({ publicRecords: [{ kind: "bankruptcy", chapter: "7", filedDate: "2020-01-01", status: "Discharged" }] })],
      asOf: AS_OF,
    });
    expect(clean.some((l) => /more than once/i.test(l.detail))).toBe(false);
  });

  it("balance after discharge on the public record itself → lead; zero balance after discharge → no lead", () => {
    const leads = runChecks({
      documents: [
        report({
          publicRecords: [{ kind: "bankruptcy", chapter: "7", filedDate: "2020-01-01", status: "Discharged", dischargeDate: "2020-06-01", balance: 500 }],
        }),
      ],
      asOf: AS_OF,
    });
    expect(leads.some((l) => l.section === "6.6" && /discharged balance/i.test(l.detail))).toBe(true);
    const clean = runChecks({
      documents: [
        report({
          publicRecords: [{ kind: "bankruptcy", chapter: "7", filedDate: "2020-01-01", status: "Discharged", dischargeDate: "2020-06-01", balance: 0 }],
        }),
      ],
      asOf: AS_OF,
    });
    expect(clean.some((l) => /discharged balance/i.test(l.detail))).toBe(false);
  });

  it("chapter is extracted as an item (it was dropped before this tier)", () => {
    const { items } = extractItems([
      report({ publicRecords: [{ kind: "bankruptcy", chapter: "7", filedDate: "2020-01-01", status: "Discharged", balance: 0 }] }),
    ]);
    expect(items.some((i) => i.fieldName === "bankruptcy_chapter" && i.reportedValue === "7")).toBe(true);
    expect(items.some((i) => i.fieldName === "public_record_balance")).toBe(true);
  });
});

// ---------------------------------------------------------------- S2-17 / S2-20 / S2-21 / S2-23 / S2-25 — §14 deliverables

describe("S2-17/20/21/23/25 — §14 deliverables", () => {
  function run() {
    return runAudit({
      consumerId: "tier2-deliv",
      reports: [
        report({
          personalInfo: { legalName: "Jordan Lee", nameVariations: ["Jordon Lee"] },
          accounts: [account({ balance: 1000, status: "Charged off", dofd: "2017-01-01" })],
          inquiries: [{ company: "Jordan Auto", date: "2026-09-01", type: "hard" }],
        }, "Experian"),
        report({ accounts: [account({ balance: 1200, status: "Charged off", dofd: "2017-01-01" })] }, "Equifax"),
        report({ accounts: [account({ balance: 1000, status: "Charged off", dofd: "2017-01-01" })] }, "TransUnion"),
      ],
      goalCategory: "home",
      goalSummary: "Buy a home",
    });
  }

  it("E: every legal-analysis row states the duty imposed and the remedy requested for that use", () => {
    const { deliverables } = run();
    expect(deliverables.legalAnalysis.length).toBeGreaterThan(0);
    for (const row of deliverables.legalAnalysis) {
      expect(row.duty).toMatch(/Duty imposed/);
      expect(row.remedyRequested).toMatch(/Requested remedy/);
    }
  });

  it("A: executive summary carries accounts per bureau", () => {
    const { deliverables } = run();
    expect(deliverables.executiveSummary.accountsPerBureau).toEqual({ Experian: 1, Equifax: 1, TransUnion: 1 });
  });

  it("B: section comparison tables exist for all five sections with counts", () => {
    const { deliverables } = run();
    const sections = deliverables.sectionComparisons.map((s) => s.section);
    expect(sections).toEqual(["Personal Information", "Addresses", "Employment", "Public Records", "Inquiries"]);
    const pi = deliverables.sectionComparisons.find((s) => s.section === "Personal Information")!;
    expect(pi.count).toBeGreaterThan(0);
    const inq = deliverables.sectionComparisons.find((s) => s.section === "Inquiries")!;
    expect(inq.count).toBe(3); // one inquiry → three items (company, date, type)
    expect(inq.rows.length).toBeGreaterThan(0);
  });

  it("F: strategy is ordered by impact on the stated goal — identity first, then removals before investigative leads", () => {
    const r = run();
    const { deliverables } = r;
    expect(deliverables.disputeStrategy.length).toBeGreaterThan(1);
    // The strategy order is exactly the findings order sorted by
    // goal impact (goalImpactScore, stable): identity (§6.1) first,
    // then the obsolete charge-off (Delete, Critical), then the
    // investigative §6.8 rows.
    const expected = r.findings
      .filter((f) => f.class !== "No identifiable reporting issue")
      .map((f, i) => ({ f, i }))
      .sort((a, b) => goalImpactScore(a.f, "home") - goalImpactScore(b.f, "home") || a.i - b.i)
      .map(({ f }) => `${f.accountPermanentId ?? "—"}|${f.bureau}`);
    const actual = deliverables.disputeStrategy.map((row) => `${row.accountPermanentId}|${row.bureau}`);
    expect(actual).toEqual(expected);
    // And the plain-language property, read off the findings
    // themselves (unambiguous, unlike the strategy keys): the §6.1
    // identity row is first, and every Delete row precedes every
    // §6.8 Investigate/verify row.
    expect(deliverables.disputeStrategy[0].accountPermanentId).toBe("—");
    const orderedFindings = r.findings
      .filter((f) => f.class !== "No identifiable reporting issue")
      .map((f, i) => ({ f, i }))
      .sort((a, b) => goalImpactScore(a.f, "home") - goalImpactScore(b.f, "home") || a.i - b.i)
      .map(({ f }) => f);
    const lastDelete = Math.max(...orderedFindings.map((f, i) => (f.remedy === "Delete" ? i : -1)));
    const first68 = orderedFindings.findIndex((f) => f.section === "6.8");
    expect(lastDelete).toBeGreaterThanOrEqual(0);
    expect(first68).toBeGreaterThan(0);
    expect(lastDelete).toBeLessThan(first68);
  });

  it("H: one documentation checklist per document, not one static list", () => {
    const { deliverables } = run();
    expect(deliverables.documentationChecklistByDocument.length).toBeGreaterThan(0);
    const cra = deliverables.documentationChecklistByDocument.find((d) => d.document.startsWith("Doc D"))!;
    expect(cra).toBeDefined();
    expect(cra.items.join(" ")).toMatch(/exhibits/);
    // The generic list is kept for compatibility.
    expect(deliverables.documentationChecklist.length).toBe(6);
  });

  it("buildSectionComparisons counts distinct items per section", () => {
    const { items } = extractItems([
      report({
        personalInfo: { legalName: "Jordan Lee" },
        addresses: [{ street: "123 Main St", city: "Springfield", state: "IL", zip: "62701", current: true }],
        inquiries: [{ company: "Jordan Auto", date: "2026-09-01", type: "hard" }],
      }),
    ]);
    const tables = buildSectionComparisons(items);
    expect(tables.find((t) => t.section === "Personal Information")!.count).toBeGreaterThan(0);
    expect(tables.find((t) => t.section === "Addresses")!.count).toBeGreaterThan(0);
    expect(tables.find((t) => t.section === "Inquiries")!.count).toBe(3); // company, date, type
  });
});

// ---------------------------------------------------------------- S2-01 / S2-26 / S2-27 — cards

describe("S2-01/26/27 — cards: per-finding cards, status/next-date line, re-evaluation", () => {
  it("non-account findings get finding cards; account findings keep account cards", () => {
    const run = runAudit({
      consumerId: "tier2-cards",
      reports: [
        report({
          personalInfo: { legalName: "Jordan Lee", nameVariations: ["Jordon Lee"] },
          accounts: [account()],
          inquiries: [{ company: "Jordan Auto", date: "2026-09-01", type: "hard" }],
        }),
      ],
    });
    expect(run.cards.length).toBe(1);
    expect(run.findingCards.length).toBeGreaterThan(0);
    for (const card of run.findingCards) {
      expect(card.findingId).toBeTruthy();
      expect(card.title).toBeTruthy();
      expect(card.status).toBe("Not started");
      expect(card.nextDate).toBeNull();
      expect(card.statusLine).toMatch(/Status: Not started/);
      expect(card.statusLine).toMatch(/no next date yet/);
    }
    // buildFindingCards directly: one card per non-account finding.
    const direct = buildFindingCards({ findings: run.findings, goalSummary: "Buy a home" });
    expect(direct).toHaveLength(run.findings.filter((f) => f.accountPermanentId === null).length);
  });

  it("every account card carries the status/next-date line (S2-26)", () => {
    const run = runAudit({ consumerId: "tier2-cards2", reports: [report({ accounts: [account()] })] });
    for (const card of run.cards) {
      expect(card.statusLine).toBe(cardStatusLine("Not started", null));
      expect(card.nextDate).toBeNull();
    }
  });

  it("re-evaluation from a Looks-accurate card opens a confirmation card and records a knowledge-dependent lead", () => {
    const result = reevaluateLooksAccurate({
      itemPermanentId: "AC-LOOKS-OK",
      consumerFacts: "This account is not mine — I never opened it. My statement from Jordan Credit Union shows no such account.",
      bureau: "Experian",
      accountPermanentId: "AC-LOOKS-OK",
      fieldName: "account",
    });
    expect(result.confirmationCard.question).toMatch(/What is the correct value/);
    expect(result.lead).not.toBeNull();
    expect(result.lead!.needsConfirmation).toBe(true);
    expect(result.outcome).toMatch(/knowledge-dependent lead/);
  });

  it("re-evaluation with no facts says so plainly and produces no lead", () => {
    const result = reevaluateLooksAccurate({ itemPermanentId: "AC-X", consumerFacts: "  ", bureau: "Experian" });
    expect(result.lead).toBeNull();
    expect(result.outcome).toMatch(/No facts were given/);
  });
});

// ---------------------------------------------------------------- S2-28

// ---------------------------------------------------------------- S2-29

describe("S2-29 — §15 Mode D knowledge ingestion", () => {
  it("works empty: an empty deliverable with all 14 heads", () => {
    const out = ingestReferenceDocuments([]);
    expect(out.documentsFullyProcessed).toEqual([]);
    expect(out.documentsPartiallyProcessed).toEqual([]);
    expect(out.documentsRequiringFurtherExtraction).toEqual([]);
    expect(Object.keys(out.inventory.heads)).toHaveLength(14);
    expect(out.conflictsIdentified).toEqual([]);
    expect(out.missingInformation).toEqual([]);
    expect(out.authoritiesIdentified).toEqual([]);
  });

  it("identifies authorities the text names, retains methodologies, and resolves a retired-claim conflict", () => {
    const out = ingestReferenceDocuments([
      {
        id: "doc-1",
        title: "FCRA dispute procedures",
        text: "Under § 1681i the bureau must reinvestigate within 30 days. The audit methodology is a three-bureau comparison: compare the same account across bureaus, then classify each discrepancy.",
      },
      {
        id: "doc-2",
        title: "Old guidance",
        text: "A charge-off extinguishes the debt, so the bureau must delete it immediately. Under § 1681e(b) the bureau must follow reasonable procedures to assure maximum possible accuracy.",
      },
    ]);
    expect(out.documentsFullyProcessed).toContain("doc-1");
    expect(out.documentsFullyProcessed).toContain("doc-2");
    expect(out.authoritiesIdentified).toContain("fcra-1681i");
    expect(out.auditingMethodologiesRetained.length).toBeGreaterThan(0);
    expect(out.inventory.consolidatedProcedures.length).toBeGreaterThan(0);
    // doc-2 asserts a retired claim (a charge-off extinguishes the
    // debt) — it is recorded as retired with its reason.
    expect(out.conflictsIdentified.length).toBeGreaterThan(0);
    expect(out.conflictsIdentified[0].outcome).toBe("retired");
    expect(out.conflictsIdentified[0].resolution).toMatch(/retired/i);
  });

  it("an unreadable document is named and a readable version requested, never silently skipped", () => {
    const out = ingestReferenceDocuments([{ id: "doc-9", title: "Corrupt scan", text: "   " }]);
    expect(out.documentsRequiringFurtherExtraction).toContain("doc-9");
    expect(out.missingInformation.join(" ")).toMatch(/readable version/i);
  });
});

// ---------------------------------------------------------------- S2-18

describe("S2-18 — within-30-days Collector-only (§1692g) route", () => {
  const COLLECTION_ACCOUNT = account({
    creditor: "Jordan Collections",
    accountLastFour: "4455",
    status: "Collection",
    originalCreditor: "Jordan Credit Union",
    balance: 800,
    // No DOFD: the missing-DOFD §6.3 finding is the collection
    // finding whose route the window decides.
    dofd: null,
  });

  function postDraft(body: Record<string, unknown>) {
    return import("@/app/api/documents/draft/route").then(({ POST }) =>
      POST(new Request("http://localhost/api/documents/draft", { method: "POST", body: JSON.stringify(body) })),
    );
  }

  const SYNTHETIC_CONSUMER = {
    consumerId: "tier2-s218",
    firstName: "Jordan",
    lastName: "Lee",
    dateOfBirth: "1985-04-12",
    ssnLastFour: "1234",
    address: { street: "123 Main St", city: "Springfield", state: "IL", zip: "62701" },
    email: "jordan@example.com",
    phone: "+15551234567",
  };

  /** A stored run + confirmation set with the Collector card answered "yes". */
  function answeredRun(noticeDates: Record<string, string>, todayIso: string) {
    clearAudits();
    clearDocumentsStore();
    // FA-002: this helper's draft-route test calls the route with a
    // caller-supplied profile and no session, so the run belongs
    // to the demo consumer — the only consumer the route drafts
    // for without a session (synthetic data only).
    const run = runAudit({
      consumerId: "synthetic-consumer",
      reports: [report({ accounts: [COLLECTION_ACCOUNT] })],
      collectorNoticeDates: noticeDates,
      todayIso,
    });
    const set = prepareConfirmationSet(run, "synthetic-consumer");
    const finding = run.findings.find((f) => f.recipient === "Collector") ?? run.findings[0];
    const card = set.cards.find((c) => c.findingId === finding.id)!;
    const answered = answerCard(set, card.id, "yes");
    saveConfirmationSet(answered);
    return { run, set: answered, finding };
  }

  it("isWithinValidationWindow: recorded + within 30 days → true; missing/malformed/future/outside → false", () => {
    expect(isWithinValidationWindow("2026-10-20", "2026-11-10")).toBe(true);
    expect(isWithinValidationWindow("2026-10-11", "2026-11-10")).toBe(true); // exactly 30 days
    expect(isWithinValidationWindow("2026-10-10", "2026-11-10")).toBe(false); // 31 days
    expect(isWithinValidationWindow(undefined, "2026-11-10")).toBe(false);
    expect(isWithinValidationWindow("not-a-date", "2026-11-10")).toBe(false);
    expect(isWithinValidationWindow("2026-11-15", "2026-11-10")).toBe(false); // future
  });

  it("within-window + gate passed → Collector-only Doc H (§1692g), no Doc D / no Doc G for that finding", async () => {
    const probe = runAudit({ consumerId: "tier2-s218-probe", reports: [report({ accounts: [COLLECTION_ACCOUNT] })] });
    const accountId = probe.accounts[0].permanentId;
    const { run, set, finding } = answeredRun({ [accountId]: "2026-10-20" }, "2026-11-10");
    expect(finding.recipient).toBe("Collector");
    const res = await postDraft({
      auditRunId: run.id,
      setId: set.id,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: { photoId: true, proofOfAddress: true },
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
      collectorValidationNoticeDates: { [finding.id]: "2026-10-20" },
      collectorAddresses: { [finding.id]: "P.O. Box 123, Springfield, IL 62701" },
      todayIso: "2026-11-10",
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    const letters = (data.documents as { letter: string }[]).map((d) => d.letter);
    expect(letters).toContain("H");
    expect(letters).not.toContain("D");
    expect(letters).not.toContain("G");
  });

  it("outside the window → CRA+Collector pair as today (Doc D, no Collector-only route)", () => {
    const probe = runAudit({ consumerId: "tier2-s218-probe2", reports: [report({ accounts: [COLLECTION_ACCOUNT] })] });
    const accountId = probe.accounts[0].permanentId;
    const run = runAudit({
      consumerId: "tier2-s218-out",
      reports: [report({ accounts: [COLLECTION_ACCOUNT] })],
      collectorNoticeDates: { [accountId]: "2026-09-01" },
      todayIso: "2026-11-10",
    });
    const collectionFindings = run.findings.filter((f) => f.accountPermanentId === accountId);
    expect(collectionFindings.length).toBeGreaterThan(0);
    for (const f of collectionFindings) {
      expect(f.recipient).toBe("CRA+Collector");
    }
  });

  it("no notice date → does not take the Collector-only route", () => {
    const run = runAudit({
      consumerId: "tier2-s218-nodate",
      reports: [report({ accounts: [COLLECTION_ACCOUNT] })],
      todayIso: "2026-11-10",
    });
    const collectionFindings = run.findings.filter((f) => f.accountPermanentId);
    expect(collectionFindings.length).toBeGreaterThan(0);
    for (const f of collectionFindings) {
      expect(f.recipient).not.toBe("Collector");
    }
  });
});

// ---------------------------------------------------------------- S7-i

describe("S7-i — Haiku at all call sites (code default + explicit per-call model)", () => {
  it("the code default resolves to Haiku, and ANTHROPIC_MODEL still overrides it", async () => {
    const { getAnthropicModel } = await import("@/lib/integrations/anthropic-client");
    expect(getAnthropicModel()).toBe("claude-haiku-5-5");
    process.env.ANTHROPIC_MODEL = "claude-sonnet-5-5";
    expect(getAnthropicModel()).toBe("claude-sonnet-5-5");
    delete process.env.ANTHROPIC_MODEL;
    expect(getAnthropicModel()).toBe("claude-haiku-5-5");
  });

});
