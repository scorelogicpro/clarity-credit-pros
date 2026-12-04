/**
 * Audit checks coverage — Pass 1 slice (documents real-data path).
 *
 * Synthetic data only (repo convention: Jordan Lee / 123 Main St /
 * Springfield IL 62701 / jordan@example.com). No real consumer data.
 *
 * Covers:
 * - §6.6 public-record reporting period: judgment / lien past the
 *   7-year § 1681c period by filed date → lead, mapped ONLY to the
 *   verified authority fcra-1681c; within the period → no lead.
 * - Old hard inquiries stay a display NOTE, never a finding.
 * - Unauthorized / unrecognized inquiries stay needsConfirmation —
 *   never confirmed from the report alone.
 * - Collector dispute-notation lead maps only to verified
 *   authorities (fcra-1681s-2a among them; fdcpa-1692e/1692g on the
 *   Collector recipient path).
 * - ExecutiveSummary derogatory / collection / charge-off / late
 *   counts come from the real extraction.
 */

import { describe, it, expect } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { runChecks, oldInquiryNote } from "@/tests/support/legacy-rules/checks";
import { classifyLeads } from "@/tests/support/legacy-rules/classification";
import { isPastReportingPeriod, reportingPeriodEnd } from "@/lib/audit/dates";
import { mapAuthorities } from "@/lib/audit/legal";
import { mayCite } from "@/lib/legal/authorities";
import { FX_01 } from "@/lib/audit/fixtures";
import type { ReportDocument } from "@/lib/audit/types";

const AS_OF = new Date("2026-11-10");

function report(content: ReportDocument["content"], bureau: ReportDocument["bureau"] = "Experian"): ReportDocument {
  return {
    bureau,
    reportDate: "2026-11-10",
    pages: [{ pageNumber: 1, readable: true }],
    content,
  };
}

describe("§6.6 public-record reporting period (judgment / lien)", () => {
  it("judgment past 7 years by filed date → M2-TEMPORAL lead, §6.6, face of report", () => {
    const leads = runChecks({
      documents: [report({ publicRecords: [{ kind: "judgment", filedDate: "2018-01-15", status: "Open" }] })],
      asOf: AS_OF,
    });
    const hit = leads.filter((l) => l.section === "6.6" && l.fieldName === "filed_date");
    expect(hit).toHaveLength(1);
    expect(hit[0].tag).toBe("M2-TEMPORAL");
    expect(hit[0].faceOfReport).toBe(true);
    expect(hit[0].needsConfirmation).toBe(false);
    expect(hit[0].detail).toMatch(/past its 7-year § 1681c reporting period/);
    expect(hit[0].detail).toMatch(/2025-01-15/); // filed 2018-01-15 + 7 years
  });

  it("lien past 7 years by filed date → lead; classified Delete, Confirmed inaccuracy, authority fcra-1681c only", () => {
    const docs = [report({ publicRecords: [{ kind: "lien", filedDate: "2017-06-01", status: "Unpaid" }] })];
    const run = runAudit({ consumerId: "test-lien", reports: docs });
    const obsolete = run.findings.filter((f) => f.section === "6.6" && f.fieldName === "filed_date");
    expect(obsolete).toHaveLength(1);
    expect(obsolete[0].class).toBe("Confirmed inaccuracy");
    expect(obsolete[0].severity).toBe("Critical");
    expect(obsolete[0].remedy).toBe("Delete");
    expect(obsolete[0].authorityIds).toEqual(["fcra-1681c"]);
    expect(obsolete[0].authorityIds.every((id) => mayCite(id))).toBe(true);
  });

  it("judgment within 7 years → no reporting-period lead", () => {
    const leads = runChecks({
      documents: [report({ publicRecords: [{ kind: "judgment", filedDate: "2024-01-01", status: "Open" }] })],
      asOf: AS_OF,
    });
    expect(leads.filter((l) => l.section === "6.6" && l.fieldName === "filed_date")).toEqual([]);
  });

  it("bankruptcy past 10 years → lead mapped to fcra-1681c only, classified Delete", () => {
    const docs = [report({ publicRecords: [{ kind: "bankruptcy", filedDate: "2010-01-01", dischargeDate: "2010-06-01", status: "Discharged" }] })];
    const run = runAudit({ consumerId: "test-bk", reports: docs });
    const obsolete = run.findings.filter((f) => f.section === "6.6" && f.fieldName === "filed_date");
    expect(obsolete).toHaveLength(1);
    expect(obsolete[0].authorityIds).toEqual(["fcra-1681c"]);
    expect(obsolete[0].class).toBe("Confirmed inaccuracy");
    expect(obsolete[0].remedy).toBe("Delete");
  });

  it("mapAuthorities maps a §6.6 filed-date temporal lead to fcra-1681c only", () => {
    expect(mapAuthorities({ section: "6.6", tag: "M2-TEMPORAL", fieldName: "filed_date", recipient: "CRA" })).toEqual([
      "fcra-1681c",
    ]);
  });

  it("reporting-period arithmetic: judgment/lien 7y from filed date; bankruptcy 10y and charge-off unchanged", () => {
    expect(isPastReportingPeriod("judgment", null, "2018-01-15", AS_OF)).toBe(true);
    expect(isPastReportingPeriod("lien", null, "2017-06-01", AS_OF)).toBe(true);
    expect(isPastReportingPeriod("judgment", null, "2024-01-01", AS_OF)).toBe(false);
    expect(reportingPeriodEnd("judgment", null, "2018-01-15")?.toISOString().slice(0, 10)).toBe("2025-01-15");
    expect(reportingPeriodEnd("bankruptcy", null, "2010-01-01")?.toISOString().slice(0, 10)).toBe("2020-01-01");
    // Charge-off: 7 years from 180 days after DOFD (unchanged).
    expect(reportingPeriodEnd("charge-off", "2017-01-01", null)?.toISOString().slice(0, 10)).toBe("2024-06-30");
    expect(isPastReportingPeriod("judgment", null, null, AS_OF)).toBe(false);
  });
});

describe("Inquiries — §6.5", () => {
  it("hard inquiry older than two years → display note, NOT a finding", () => {
    const inquiry = { company: "Jordan Test Bank", date: "2023-01-01", type: "hard" };
    expect(oldInquiryNote(inquiry, AS_OF)).toMatch(/older than two years/);
    expect(oldInquiryNote(inquiry, AS_OF)).toMatch(/no finding is created/);
    const docs = [report({ inquiries: [inquiry] })];
    const leads = runChecks({ documents: docs, asOf: AS_OF });
    expect(leads.filter((l) => l.section === "6.5")).toEqual([]);
    const run = runAudit({ consumerId: "test-old-inq", reports: docs });
    expect(run.findings.filter((f) => f.section === "6.5")).toEqual([]);
    // The note is recorded as a display issue in the audit trail, not a dispute.
    expect(run.deliverables.auditTrail.itemsNotDisputed.some((i) => i.reason.includes("Display issue"))).toBe(true);
  });

  it("hard inquiry within two years → no old-inquiry note", () => {
    expect(oldInquiryNote({ company: "Jordan Test Bank", date: "2025-06-01", type: "hard" }, AS_OF)).toBeNull();
    expect(oldInquiryNote({ company: "Jordan Test Bank", date: "2023-01-01", type: "soft" }, AS_OF)).toBeNull();
  });

  it("unauthorized / unrecognized inquiry → needsConfirmation lead, never confirmed from the report alone", () => {
    const docs = [
      report({
        inquiries: [
          { company: "Unknown Lender", date: "2026-05-01", type: "hard", consumerBasis: "not_authorized" },
          { company: "Mystery Bank", date: "2026-04-01", type: "hard", consumerBasis: "not_recognized" },
        ],
      }),
    ];
    const leads = runChecks({ documents: docs, asOf: AS_OF });
    const inq = leads.filter((l) => l.section === "6.5");
    expect(inq).toHaveLength(2);
    for (const lead of inq) {
      expect(lead.needsConfirmation).toBe(true);
      expect(lead.faceOfReport).toBe(false);
    }
    const run = runAudit({ consumerId: "test-inq", reports: docs });
    const findings = run.findings.filter((f) => f.section === "6.5");
    expect(findings).toHaveLength(2);
    for (const f of findings) {
      expect(f.class).toBe("Potential inaccuracy requiring verification");
      expect(f.confirmationState).toBe("UNCONFIRMED");
      expect(f.authorityIds).toContain("fcra-1681b");
      expect(f.authorityIds.every((id) => mayCite(id))).toBe(true);
    }
  });
});

describe("Collector dispute notation — §6.2", () => {
  it("collector account with no dispute notation while remarks mention a dispute → lead mapped only to verified authorities, incl. fcra-1681s-2a", () => {
    const docs = [
      report({
        accounts: [
          {
            creditor: "Jordan Collections LLC",
            accountLastFour: "4455",
            status: "Collection",
            paymentStatus: "Collection",
            balance: 800,
            dofd: "2024-01-01",
            disputeNotation: false,
            remarks: "Consumer disputes this account; validation requested.",
          },
        ],
      }),
    ];
    const leads = runChecks({ documents: docs, asOf: AS_OF });
    const hit = leads.filter((l) => l.fieldName === "dispute_notation");
    expect(hit).toHaveLength(1);
    expect(hit[0].section).toBe("6.2");
    expect(hit[0].faceOfReport).toBe(true);
    const findings = classifyLeads(leads, []);
    const finding = findings.find((f) => f.fieldName === "dispute_notation")!;
    expect(finding).toBeDefined();
    expect(finding.authorityIds).toContain("fcra-1681s-2a");
    expect(finding.authorityIds.length).toBeGreaterThan(0);
    expect(finding.authorityIds.every((id) => mayCite(id))).toBe(true);
    // The Collector recipient path maps to the verified FDCPA rows —
    // no unverified row is ever cited, and no new row is invented.
    const collectorIds = mapAuthorities({ section: "6.2", tag: "M2-STRUCT-HIERARCHY", fieldName: "dispute_notation", recipient: "Collector" });
    expect(collectorIds).toContain("fdcpa-1692e");
    expect(collectorIds).toContain("fdcpa-1692g");
    expect(collectorIds).toContain("fcra-1681s-2a");
    expect(collectorIds.every((id) => mayCite(id))).toBe(true);
  });

  it("classified with its account, the dispute-notation lead routes to the Collector with the verified FDCPA citations", () => {
    const docs = [
      report({
        accounts: [
          {
            creditor: "Jordan Collections LLC",
            accountLastFour: "4455",
            status: "Collection",
            paymentStatus: "Collection",
            balance: 800,
            dofd: "2024-01-01",
            disputeNotation: false,
            remarks: "Consumer disputes this account; validation requested.",
          },
        ],
      }),
    ];
    const run = runAudit({ consumerId: "test-coll-recip", reports: docs });
    const finding = run.findings.find((f) => f.fieldName === "dispute_notation")!;
    expect(finding).toBeDefined();
    expect(finding.recipient).toBe("Collector");
    expect(finding.authorityIds).toContain("fdcpa-1692e");
    expect(finding.authorityIds).toContain("fdcpa-1692g");
    expect(finding.authorityIds).toContain("fcra-1681s-2a");
    expect(finding.authorityIds.every((id) => mayCite(id))).toBe(true);
    // Without the account context, classification cannot know the
    // account is a collection account and falls back to CRA — the
    // recipient is never guessed from the lead alone.
    const leads = runChecks({ documents: docs, asOf: AS_OF });
    const noAccount = classifyLeads(leads, []);
    expect(noAccount.find((f) => f.fieldName === "dispute_notation")!.recipient).toBe("CRA");
  });

  it("dispute notation present → no dispute-notation lead", () => {
    const docs = [
      report({
        accounts: [
          {
            creditor: "Jordan Collections LLC",
            accountLastFour: "4455",
            status: "Collection",
            paymentStatus: "Collection",
            balance: 800,
            dofd: "2024-01-01",
            disputeNotation: true,
            remarks: "Consumer disputes this account.",
          },
        ],
      }),
    ];
    const leads = runChecks({ documents: docs, asOf: AS_OF });
    expect(leads.filter((l) => l.fieldName === "dispute_notation")).toEqual([]);
  });
});

describe("Executive summary counts come from the real extraction", () => {
  it("derogatory / collection / charge-off / late counts match the extracted accounts", () => {
    const docs = [
      report({
        accounts: [
          { creditor: "Jordan Collections LLC", accountLastFour: "4455", status: "Collection", paymentStatus: "Collection", balance: 800, dofd: "2024-01-01" },
          { creditor: "Jordan Store Card", accountLastFour: "6677", status: "Charged off", paymentStatus: "Charged off", balance: 400, dofd: "2023-01-01" },
          { creditor: "Jordan Auto", accountLastFour: "8899", status: "Late", paymentStatus: "Late", balance: 5000, dateOpened: "2022-01-01", paymentHistory: { "2026-09": "30" } },
          { creditor: "Jordan Bank Card", accountLastFour: "1122", status: "Open", paymentStatus: "Current", balance: 100, dateOpened: "2023-01-01" },
        ],
        publicRecords: [{ kind: "judgment", filedDate: "2024-01-01", status: "Open" }],
        inquiries: [{ company: "Jordan Test Bank", date: "2026-01-01", type: "hard" }],
      }),
    ];
    const run = runAudit({ consumerId: "test-counts", reports: docs });
    const s = run.deliverables.executiveSummary;
    expect(s.accountsExamined).toBe(4);
    expect(s.collectionAccounts).toBe(1);
    expect(s.chargeOffAccounts).toBe(1);
    expect(s.latePaymentAccounts).toBe(1);
    expect(s.publicRecords).toBe(1);
    expect(s.inquiries).toBe(1);
  });

  it("FX-01 finding count is unchanged by the new public-record check (no public records in the fixture)", () => {
    const run = runAudit({ consumerId: "test-fx01", reports: FX_01 });
    expect(run.findings.length).toBe(4);
  });
});
