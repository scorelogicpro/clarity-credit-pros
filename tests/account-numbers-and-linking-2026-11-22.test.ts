/**
 * Real-report formats (2026-11-22): Equifax prints the END of the
 * account number ("*4821", "*KQWP"), TransUnion the START
 * ("411111222233****"), Experian the start ("000987XXXXX") or the
 * whole number. Synthetic values only — the shapes mirror the three
 * bureaus' real layouts; no consumer data.
 */
import { describe, expect, it } from "vitest";
import { parsePrintedAccountNumber } from "@/lib/audit/account-number";
import { accountNumbersRelation, creditorsCompatible, linkAccountsAcrossBureaus, normalizeCreditor } from "@/lib/audit/account-linking";
import { runAudit } from "@/lib/audit/engine";
import { accountMatchKey } from "@/lib/audit/ingestion";
import { accountEndingLabel } from "@/lib/foundation/masking";
import type { AccountInput, ReportDocument } from "@/lib/audit/types";

function acct(creditor: string, printed: string | null, extra: Partial<AccountInput> = {}): AccountInput {
  const p = parsePrintedAccountNumber(printed);
  return { creditor, accountLastFour: p.lastFour, accountNumberPrefix: p.prefix, accountNumberDisplay: p.display, ...extra };
}

describe("printed account numbers", () => {
  it("every bureau shape reads; none counts as missing", () => {
    expect(parsePrintedAccountNumber("*4821")).toMatchObject({ lastFour: "4821", prefix: null });
    expect(parsePrintedAccountNumber("*KQWP")).toMatchObject({ lastFour: "KQWP" });
    expect(parsePrintedAccountNumber("512300777111****")).toMatchObject({ lastFour: null, prefix: "512300" });
    expect(parsePrintedAccountNumber("000999XXXXX")).toMatchObject({ prefix: "000999" });
    expect(parsePrintedAccountNumber("2HKAB7XXXXXXXXXXXXXXXX")).toMatchObject({ prefix: "2HKAB7" });
    expect(parsePrintedAccountNumber("ABCDEF****")).toMatchObject({ prefix: "ABCDEF" });
    expect(parsePrintedAccountNumber("901234XXXXX")).toMatchObject({ prefix: "901234" });
    expect(parsePrintedAccountNumber("371111222233")).toMatchObject({ prefix: "371111", lastFour: "2233" });
  });

  it("never keeps more than the first 6 and last 4 characters", () => {
    for (const raw of ["371111222233", "4111111111111111", "371111****2233"]) {
      const p = parsePrintedAccountNumber(raw);
      expect((p.prefix ?? "").length).toBeLessThanOrEqual(6);
      expect((p.lastFour ?? "").length).toBeLessThanOrEqual(4);
      expect(JSON.stringify(p)).not.toMatch(/\d{11,}/);
    }
  });

  it("labels say which end is shown", () => {
    expect(accountEndingLabel("4821", null)).toBe("ending 4821");
    expect(accountEndingLabel(null, "512300")).toBe("beginning 512300");
    expect(accountEndingLabel("2233", "371111")).toBe("371111…2233");
    expect(accountEndingLabel(null, null)).toMatch(/not printed/i);
  });
});

describe("creditor names across bureaus", () => {
  it("bureau abbreviations normalize to one company", () => {
    expect(creditorsCompatible("JPMCB CARD SERVICES", "JPMCB CARD")).toBe(true);
    expect(creditorsCompatible("AMEX", "AMERICAN EXPRESS")).toBe(true);
    expect(creditorsCompatible("CARMAX AUTO FINANCE", "CARMAX AUTO")).toBe(true);
    expect(creditorsCompatible("KIKOFF LENDING, LLC", "KIKOFF LENDING")).toBe(true);
    expect(creditorsCompatible("PALMERS TOYO", "PALMERS TOYOTA")).toBe(true);
    expect(creditorsCompatible("VERIZON WIRELESS", "AMERICAN EXPRESS")).toBe(false);
    expect(normalizeCreditor("THE ALIGNED COMPANY/EXTRA")).toBe("ALIGNED");
  });

  it("a conflict on the same visible end is never linked", () => {
    expect(accountNumbersRelation(acct("A", "*1111"), acct("A", "*2222"))).toBe("conflict");
    expect(accountNumbersRelation(acct("A", "371111222233"), acct("A", "371111999999****"))).toBe("agree");
    expect(accountNumbersRelation(acct("A", "*2233"), acct("A", "371111****"))).toBe("unknown");
  });
});

describe("cross-bureau linking on the real layouts", () => {
  // Two cards from one bank plus an AMEX, printed each bureau's way.
  const equifax = [
    acct("JPMCB CARD SERVICES", "*4821", { dateOpened: "2025-04-24", creditLimit: 2000, balance: 2616, status: "Charge Off" }),
    acct("JPMCB CARD SERVICES", "*2754", { dateOpened: "2024-02-10", creditLimit: 500, balance: 964, status: "Closed" }),
    acct("AMERICAN EXPRESS", "*2233", { dateOpened: "2021-04-23", creditLimit: 21400, balance: 0 }),
  ];
  const transunion = [
    acct("JPMCB CARD", "512300777111****", { dateOpened: "2025-04-24", creditLimit: 2000, balance: 2616, status: "Collection / Charge-Off" }),
    acct("JPMCB CARD", "414700666555****", { dateOpened: "2024-02-10", creditLimit: 500, balance: 964, status: "Closed" }),
    acct("AMEX", "371111222233****", { dateOpened: "2021-04-23", creditLimit: 21400, balance: 0 }),
  ];
  const experian = [
    acct("AMEX", "371111222233", { dateOpened: "2021-04-23", creditLimit: 21400, balance: null }),
    acct("JPMCB CARD", "512300XXXXXX", { dateOpened: "2025-04-24", creditLimit: 2000, balance: 2616, status: "Charge off" }),
  ];

  it("each account links across all bureaus that carry it — two cards from one bank stay separate", () => {
    const items = [
      ...equifax.map((account) => ({ bureau: "Equifax" as const, account })),
      ...transunion.map((account) => ({ bureau: "TransUnion" as const, account })),
      ...experian.map((account) => ({ bureau: "Experian" as const, account })),
    ];
    linkAccountsAcrossBureaus(items);
    const group = (a: AccountInput) => accountMatchKey(a);
    // JPMCB card opened 2025-04: Equifax *4821 = TransUnion 512300… = Experian 512300…
    expect(group(equifax[0])).toBe(group(transunion[0]));
    expect(group(equifax[0])).toBe(group(experian[1]));
    // JPMCB card opened 2024-02 is a different account.
    expect(group(equifax[1])).toBe(group(transunion[1]));
    expect(group(equifax[1])).not.toBe(group(equifax[0]));
    // AMEX: Equifax "AMERICAN EXPRESS *2233" = TransUnion "AMEX 371111…" = Experian full number.
    expect(group(equifax[2])).toBe(group(transunion[2]));
    expect(group(equifax[2])).toBe(group(experian[0]));
  });

  it("the full audit compares them as one account — no false creditor or account-number discrepancy", () => {
    const pages = [{ pageNumber: 1, readable: true }];
    const docs: ReportDocument[] = [
      { bureau: "Equifax", reportDate: "2026-11-11", reportNumber: "1111", pages, content: { accounts: equifax.map((a) => ({ ...a })) } },
      { bureau: "TransUnion", reportDate: "2026-11-11", reportNumber: "2222", pages, content: { accounts: transunion.map((a) => ({ ...a })) } },
      { bureau: "Experian", reportDate: "2026-08-29", reportNumber: "3333", pages, content: { accounts: experian.map((a) => ({ ...a })) } },
    ];
    const run = runAudit({ consumerId: "link-test", reports: docs });
    const amex = run.comparison.find((t) => /amex|american express/i.test(t.creditor))!;
    expect(amex.bureausPresent.sort()).toEqual(["Equifax", "Experian", "TransUnion"]);
    const row = (field: string) => amex.rows.find((r) => r.field === field)!;
    expect(row("creditor").verdict).toBe("permissible_difference");
    expect(row("account_number").verdict).toBe("permissible_difference");
    // A REAL difference still surfaces: the Experian balance is not reported.
    expect(row("balance").verdict).toBe("incomplete_field");
    const card = run.comparison.find((t) => t.bureausPresent.length === 3 && /jpmcb/i.test(t.creditor))!;
    expect(card).toBeDefined();
  });
});
