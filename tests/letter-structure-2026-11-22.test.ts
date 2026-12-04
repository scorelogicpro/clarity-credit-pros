/**
 * Letter structure per Master Prompt §11.2 / §11.3 D, and the audit
 * fixes found in a real 72-page letter (2026-11-22). Synthetic data.
 */
import { describe, it, expect } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { runChecks, isRealGridMark } from "@/tests/support/legacy-rules/checks";
import { buildConfirmationCards } from "@/lib/documents/confirmation";
import { draftDocuments, letterDetail, cleanLetterValue } from "@/lib/documents/drafting";
import { properName } from "@/lib/documents/profile-from-session";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";
import type { ReportDocument } from "@/lib/audit/types";

const ENCLOSURES = { photoId: true, proofOfAddress: true };
const KEYS = { photoId: "a", proofOfAddress: "b" };

describe("audit fixes", () => {
  it("a blank payment-grid month is not a reported entry", () => {
    for (const m of ["—", "–", "-", "", "ND", "N/A"]) expect(isRealGridMark(m)).toBe(false);
    for (const m of ["OK", "30", "CO", "120+"]) expect(isRealGridMark(m)).toBe(true);
  });

  it("blank months before opening raise nothing; real ones raise ONE finding per account", () => {
    const doc = (grid: Record<string, string>): ReportDocument => ({
      bureau: "Experian", reportDate: "2026-08-29", reportNumber: null, pages: [1],
      content: { accounts: [{ creditor: "Card Co", accountLastFour: "1111", status: "Open", dateOpened: "2021-04-23", paymentHistory: grid, pageNumber: 1 }] },
    } as never);
    const blank = runAudit({ consumerId: "t-grid", reports: [doc({ "2021-01": "—", "2021-02": "—", "2021-03": "—", "2021-05": "OK" })] });
    expect(blank.findings.filter((f) => f.fieldName.startsWith("payment_history"))).toHaveLength(0);
    const real = runAudit({ consumerId: "t-grid2", reports: [doc({ "2021-01": "OK", "2021-02": "OK", "2021-03": "30", "2021-05": "OK" })] });
    const grid = real.findings.filter((f) => f.fieldName === "payment_history");
    expect(grid).toHaveLength(1);
    expect(grid[0].detail).toMatch(/3 payment entries \(2021-01 through 2021-03\) before the account opened/);
    void runChecks;
  });

  it("cross-bureau differences are disputed with each bureau on its own account, never only the first bureau", () => {
    const rep = (bureau: string, status: string, limit: number | null): ReportDocument => ({
      bureau, reportDate: "2026-11-11", reportNumber: null, pages: [1],
      content: { accounts: [{ creditor: "Card Co", accountLastFour: "1111", status, dateOpened: "2021-04-23", creditLimit: limit, balance: 50, pageNumber: 1 }] },
    } as never);
    const run = runAudit({ consumerId: "t-xb", reports: [rep("Experian", "Open", 500), rep("TransUnion", "Charged off", null), rep("Equifax", "Open", 500)] });
    const xb = run.findings.filter((f) => f.section === "6.8");
    expect(xb.length).toBeGreaterThan(0);
    const accountIds = new Set(run.accounts.map((a) => a.permanentId));
    for (const f of xb) expect(accountIds.has(f.accountPermanentId!), f.accountPermanentId!).toBe(true);
    expect(new Set(xb.map((f) => f.bureau)).size).toBeGreaterThan(1);
    const keys = run.findings.map((f) => `${f.bureau}|${f.accountPermanentId ?? f.itemPermanentId}|${f.fieldName}|${f.detail}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("letter structure (§11.2, §11.3 D)", () => {
  const run = runAudit({ consumerId: "t-letter", reports: FX_01 });
  const set = buildConfirmationCards(run, "t-letter");
  const { documents } = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES, identityImageKeys: KEYS });

  it("one ITEM block per account, its findings numbered under it", () => {
    for (const d of documents.filter((x) => ["A", "B", "D", "E"].includes(x.letter))) {
      const items = d.body.match(/^ITEM \S+/gm) ?? [];
      expect(new Set(items).size, d.id).toBe(items.length);
      expect(d.body).toMatch(/FINDING 1 — /);
    }
  });

  it("Document D is organized by category", () => {
    const d = documents.find((x) => x.letter === "D")!;
    expect(d.body).toMatch(/^(DEROGATORY ACCOUNTS|LATE PAYMENTS|PUBLIC RECORDS|INQUIRIES|OTHER ACCOUNTS)$/m);
  });

  it("no internal audit commentary or raw separators reach a letter", () => {
    for (const d of documents) {
      expect(d.body).not.toMatch(/lead only|needs the underlying records|must be checked/i);
    }
    expect(letterDetail("The balance is over the credit limit. This is a lead only — an over-limit balance can be accurate — and needs the underlying records to judge.")).toBe("The balance is over the credit limit.");
    expect(cleanLetterValue("Charged off as bad debt|Profit and loss write-off")).toBe("Charged off as bad debt; Profit and loss write-off");
  });

  it("the printed name is the full legal name, in proper case", () => {
    const d = documents.find((x) => x.letter === "D")!;
    expect(d.body).toMatch(new RegExp(`\\[Signature\\]\\n${SYNTHETIC_CONSUMER.legalName}\\n`));
    expect(properName("michael q public")).toBe("Michael Q Public");
    expect(properName("JORDAN LEE-SMITH")).toBe("Jordan Lee-Smith");
    expect(properName("DeShawn McDonald")).toBe("DeShawn McDonald");
  });
});

describe("§6.8 display conventions on a real-size report", () => {
  const acct = (creditor: string, n: string, extra: Record<string, unknown>) => ({ creditor, accountLastFour: n, status: "Charged off", dateOpened: "2021-01-01", balance: 100, pageNumber: 1, ...extra });
  const rep = (bureau: string, withDofd: boolean, typeCase: string): ReportDocument => ({
    bureau, reportDate: "2026-11-11", reportNumber: null, pages: [1],
    content: { accounts: ["1111", "2222", "3333"].map((n, i) => acct(`Lender ${i}`, n, { accountType: typeCase, ...(withDofd ? { dofd: "2025-01-01" } : {}), paymentHistory: { "2024-12": "—", "2025-01": "OK" } })) },
  } as never);
  const run = runAudit({ consumerId: "t-disp", reports: [rep("Experian", false, "Credit card"), rep("Equifax", true, "Credit Card")] });

  it("a field a bureau never prints, case differences and blank grid months are not disputes", () => {
    const xb = run.findings.filter((f) => f.section === "6.8");
    expect(xb.filter((f) => f.fieldName === "date_of_first_delinquency")).toHaveLength(0);
    expect(xb.filter((f) => f.fieldName === "account_type")).toHaveLength(0);
    expect(xb.filter((f) => f.fieldName === "payment_history")).toHaveLength(0);
  });

  it("a bureau that shows no DOFD on any of several charged-off accounts is not flagged for each one", () => {
    expect(run.findings.filter((f) => f.bureau === "Experian" && f.fieldName === "date_of_first_delinquency")).toHaveLength(0);
  });
});
