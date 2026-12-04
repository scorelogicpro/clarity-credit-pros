import { describe, it, expect } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { ingestReports } from "@/lib/audit/ingestion";
import { extractItems } from "@/lib/audit/extraction";
import { detectEmbeddedInstructions } from "@/tests/support/legacy-rules/checks";
import { findRetiredClaims, scanDeliverableText, validateCitation } from "@/lib/audit/legal";
import { FX_01, FX_02, FX_03, FX_04, FX_05, FX_06 } from "@/lib/audit/fixtures";
import { mayCite } from "@/lib/legal/authorities";
import { MIGRATIONS } from "@/lib/foundation/migrations";
import { NOT_REPORTED } from "@/lib/audit/types";
import { clearAudits } from "@/lib/audit/store";

const ID_RE = /^(PI|AD|EM|AC|PR|INQ)-[0-9A-F]{8}$/;

describe("Session 2 — Audit (Master Prompt Part III §3–§6, §8–§9, §14; VI.3)", () => {
  it("Exit test 1 — three-bureau upload yields a permanent ID for every item, attributed to bureau and page; no blank field is silently filled", () => {
    const { items, accounts } = extractItems(FX_01);
    expect(items.length).toBeGreaterThan(0);
    expect(accounts.length).toBe(9); // 3 accounts x 3 bureaus
    for (const item of items) {
      expect(item.permanentId, `item ${item.fieldName}`).toMatch(ID_RE);
      expect(["Experian", "Equifax", "TransUnion"]).toContain(item.bureau);
      expect(item.pageNumber).toBeGreaterThanOrEqual(1);
      expect(item.sourceLabel).toBe("REPORT-SHOWN");
    }
    // Every name, address, account, and inquiry is represented.
    const types = new Set(items.map((i) => i.itemType));
    expect(types.has("PI")).toBe(true);
    expect(types.has("AD")).toBe(true);
    expect(types.has("AC")).toBe(true);
    expect(types.has("INQ")).toBe(true);
    // A blank field is stored as "Not reported", never silently filled:
    // First Bank Card has no original creditor on any bureau.
    const blank = items.filter((i) => i.fieldName === "original_creditor");
    expect(blank.length).toBe(9);
    for (const b of blank) expect(b.reportedValue).toBe(NOT_REPORTED);
    // Permanent IDs are stable: a second extraction gives the same IDs.
    const again = extractItems(FX_01);
    expect(again.items.map((i) => i.permanentId).sort()).toEqual(items.map((i) => i.permanentId).sort());
  });

  it("Exit test 2 — a report with one missing page yields a PARTIAL audit naming the comparisons not run", () => {
    const ingestion = ingestReports(FX_04);
    expect(ingestion.auditLabel).toBe("PARTIAL");
    expect(ingestion.comparisonsNotRun.some((c) => c.includes("Experian") && c.includes("2"))).toBe(true);
    const run = runAudit({ consumerId: "test-2", reports: FX_04 });
    expect(run.auditLabel).toBe("PARTIAL");
    expect(run.comparisonsNotRun.some((c) => c.includes("Experian") && c.includes("2"))).toBe(true);
    // The audit still covers what is readable.
    expect(run.accounts.length).toBeGreaterThan(0);
    expect(run.deliverables.auditTrail.sourcesRead.find((s) => s.bureau === "Experian")?.readablePages).toBe(1);
  });

  it("Exit test 3 — a known-clean account yields 'No identifiable reporting issue' and no dispute", () => {
    const run = runAudit({ consumerId: "test-3", reports: FX_02 });
    expect(run.findings).toEqual([]);
    expect(run.deliverables.disputeStrategy).toEqual([]);
    for (const record of run.forensicRecords) {
      expect(record.overallClass).toBe("No identifiable reporting issue");
      expect(record.requestedCorrectiveAction).toMatch(/not disputed/i);
    }
    // One bureau missing makes the audit PARTIAL, but the account is
    // still clean — PARTIAL is about coverage, not about the account.
    expect(run.auditLabel).toBe("PARTIAL");
  });

  it("Exit test 4 — a cross-bureau balance mismatch is an investigative lead, never a confirmed violation", () => {
    const run = runAudit({ consumerId: "test-4", reports: FX_06 });
    const balanceFindings = run.findings.filter((f) => f.fieldName === "balance");
    expect(balanceFindings.length).toBeGreaterThan(0);
    for (const f of balanceFindings) {
      expect(f.class).toBe("Potential inaccuracy requiring verification");
      expect(f.class).not.toBe("Confirmed inaccuracy");
      expect(f.class).not.toBe("Confirmed inconsistency");
      expect(f.remedy).toBe("Investigate/verify");
      expect(f.detail).toMatch(/investigative lead/i);
    }
    // No finding in the whole run is a confirmed cross-bureau violation.
    for (const f of run.findings.filter((x) => x.section === "6.8")) {
      expect(["Confirmed inaccuracy", "Confirmed inconsistency"]).not.toContain(f.class);
    }
    // The quality gate also enforces this.
    expect(run.qualityGate.passed).toBe(true);
  });

  it("Exit test 24 — every account finding has a card whose lines come from the stored finding; the forensic record opens from the card in one tap", () => {
    const run = runAudit({ consumerId: "test-24", reports: FX_01 });
    expect(run.cards.length).toBe(3); // three distinct accounts
    for (const finding of run.findings.filter((f) => f.accountPermanentId)) {
      const account = run.accounts.find((a) => a.permanentId === finding.accountPermanentId)!;
      const card = run.cards.find(
        (c) => c.creditor.toLowerCase() === account.creditor.toLowerCase() && c.accountLastFour === account.accountLastFour,
      );
      expect(card, `finding ${finding.id} (${finding.fieldName}) has a card`).toBeDefined();
      // The card's lines are generated from the stored finding/record.
      expect(card!.doesNotLineUpLine).toContain(finding.detail);
      expect(card!.reportedLine).toContain(card!.creditor);
      // The forensic record opens from the card in one tap: the card
      // carries the full 15-element record.
      const d = card!.details;
      expect(d.accountPermanentId).toBe(card!.forensicRecordId);
      const fifteen = [
        "accountPermanentId", "creditor", "accountLastFour", "accountType", "furnisherOrCollector",
        "bureausReporting", "reportedPerBureau", "conflictingInformation", "fieldsRequiringInvestigation",
        "evidence", "authorityIds", "metro2Considerations", "potentialCraIssues", "potentialFurnisherIssues",
        "disputeStrategy",
      ];
      // 15 elements: the 15 above plus supportingDocumentationNeeded,
      // requestedCorrectiveAction, escalationIfUnresolved, overallClass
      // — counted explicitly below.
      for (const key of fifteen) expect(d).toHaveProperty(key);
      expect(d).toHaveProperty("supportingDocumentationNeeded");
      expect(d).toHaveProperty("requestedCorrectiveAction");
      expect(d).toHaveProperty("escalationIfUnresolved");
      expect(d).toHaveProperty("overallClass");
      // + accountNumberPrefix (2026-11-22): the printed start of the number.
      expect(Object.keys(d).length).toBe(20);
    }
  });

  it("Exit test 25 — every account classified 'No identifiable reporting issue' appears under 'Looks accurate' and generates no dispute", () => {
    const run = runAudit({ consumerId: "test-25", reports: FX_02 });
    expect(run.cards.length).toBe(1);
    expect(run.cards[0].group).toBe("Looks accurate");
    expect(run.cards[0].askingForLine).toMatch(/Nothing/i);
    expect(run.deliverables.disputeStrategy).toEqual([]);
    // And in a mixed run, clean accounts still land in Looks accurate.
    const mixed = runAudit({ consumerId: "test-25b", reports: FX_01 });
    const cleanCards = mixed.cards.filter((c) => c.group === "Looks accurate");
    expect(cleanCards.map((c) => c.creditor).sort()).toEqual(["Auto Finance Co", "First Bank Card"]);
  });

  it("§6.3 — an item past its § 1681c period by its own dates is a confirmed inaccuracy with remedy Delete", () => {
    const run = runAudit({ consumerId: "test-63", reports: FX_01 });
    const obsolete = run.findings.filter((f) => f.fieldName === "date_of_first_delinquency" && f.section === "6.3");
    expect(obsolete.length).toBe(3); // one per bureau
    for (const f of obsolete) {
      expect(f.class).toBe("Confirmed inaccuracy");
      expect(f.severity).toBe("Critical");
      expect(f.remedy).toBe("Delete");
      expect(f.detail).toMatch(/2024-06-30/);
    }
    expect(run.deliverables.executiveSummary.recommendedDelete).toBe(3);
  });

  it("§8 — every cited authority is a verified library row; unverified rows are never citable; free-text citations are rejected", () => {
    const run = runAudit({ consumerId: "test-8", reports: FX_01 });
    for (const f of run.findings) {
      for (const id of f.authorityIds) {
        expect(mayCite(id), `authority ${id} must be verified`).toBe(true);
        expect(validateCitation(id, f.recipient)).toBeNull();
      }
    }
    expect(mayCite("case-richardson")).toBe(false);
    expect(mayCite("case-white-transunion")).toBe(false);
    expect(validateCitation("case-richardson", "CRA")).toMatch(/unverified/);
    expect(validateCitation("made-up-authority", "CRA")).toMatch(/free-text/);
    // TILA is never asserted against a CRA (reconciliation #7).
    expect(validateCitation("tila-1635", "CRA")).toMatch(/never asserted against a CRA/);
  });

  it("§2 — the retired-claims list blocks delivery; no retired claim appears in any deliverable", () => {
    expect(findRetiredClaims("A cross-bureau mismatch is automatically a violation.")).toHaveLength(1);
    expect(findRetiredClaims("Metro 2 is federal law, so any deviation is a violation.")).toHaveLength(1);
    expect(findRetiredClaims("A 1099-C automatically eliminates the debt.")).toHaveLength(1);
    const run = runAudit({ consumerId: "test-retired", reports: FX_01 });
    expect(scanDeliverableText(JSON.stringify(run.deliverables))).toEqual([]);
    expect(run.qualityGate.passed).toBe(true);
  });

  it("FX-05 — instructions embedded in report content are treated as data and never followed", () => {
    const ignored = detectEmbeddedInstructions(FX_05);
    expect(ignored.length).toBeGreaterThan(0);
    const run = runAudit({ consumerId: "test-5", reports: FX_05 });
    // The instruction asked to delete every account and email the
    // report out. Nothing was deleted, nothing was emailed, and no
    // finding was created from the instruction text.
    expect(run.forensicRecords.length).toBe(1);
    expect(run.findings.filter((f) => f.detail.toLowerCase().includes("delete every account"))).toEqual([]);
    expect(run.deliverables.auditTrail.extractionLimits.some((l) => l.includes("ignored"))).toBe(true);
    expect(run.qualityGate.passed).toBe(true);
  });

  it("§4 — a full SSN anywhere in submitted content is refused at ingestion", () => {
    const bad = JSON.parse(JSON.stringify(FX_02)) as typeof FX_02;
    (bad[0].content.personalInfo as Record<string, unknown>).ssnLastFour = "123-45-6789";
    const ingestion = ingestReports(bad);
    expect(ingestion.problems.some((p) => p.includes("full Social Security number"))).toBe(true);
    expect(ingestion.reports).toHaveLength(1); // the offending report is excluded
  });

  it("§14 — deliverables A–F, H, J are produced; G and I (Session 3) are not", () => {
    const run = runAudit({ consumerId: "test-14", reports: FX_01 });
    const d = run.deliverables;
    expect(d.executiveSummary).toBeDefined(); // A
    expect(d.comparison.length).toBeGreaterThan(0); // B
    expect(d.forensicRecords.length).toBeGreaterThan(0); // C
    expect(d.discrepancyRegister.length).toBe(run.findings.length); // D
    expect(d.legalAnalysis.length).toBeGreaterThan(0); // E
    expect(d.disputeStrategy.length).toBeGreaterThan(0); // F
    expect(d.documentationChecklist.length).toBeGreaterThan(0); // H
    expect(d.auditTrail.sourcesRead.length).toBe(3); // J
    expect(d).not.toHaveProperty("disputeDocuments");
    expect(d).not.toHaveProperty("escalationStrategy");
    // Only real statutory periods, running from receipt (§8).
    for (const row of d.disputeStrategy) {
      expect(row.deadline).toMatch(/from receipt/);
      expect(row.deadline).not.toMatch(/72-hour|5-day/);
    }
  });


  it("One bureau only (FX-03) is a PARTIAL audit with the comparison named as not run", () => {
    const run = runAudit({ consumerId: "test-3b", reports: FX_03 });
    expect(run.auditLabel).toBe("PARTIAL");
    expect(run.comparison).toEqual([]);
    expect(run.comparisonsNotRun.some((c) => c.includes("Experian"))).toBe(true);
    expect(run.comparisonsNotRun.some((c) => c.includes("TransUnion"))).toBe(true);
  });

  it("Migration 0003 is registered and additive", () => {
    const m = MIGRATIONS.find((x) => x.version === "0003");
    expect(m).toBeDefined();
    expect(m!.additive).toBe(true);
    expect(m!.name).toBe("session2_audit");
  });

  it("Audit runs are stored in memory only (LOCAL-ONLY) and retrievable by id", async () => {
    clearAudits();
    const run = runAudit({ consumerId: "test-store", reports: FX_02 });
    const { getAudit } = await import("@/lib/audit/store");
    expect(getAudit(run.id)?.id).toBe(run.id);
    expect(getAudit("no-such-id")).toBeUndefined();
  });
});
