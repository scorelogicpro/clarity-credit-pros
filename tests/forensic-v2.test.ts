/**
 * Forensic Auditor v2.0 (owner instruction, 2026-11-22): the audit is
 * the owner's prompt run by the model. These tests use a fake model
 * and synthetic reports only.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { __resetAnthropicForTests, __setAnthropicFetchForTests } from "@/lib/integrations/anthropic-client";
import { FORENSIC_AUDITOR_V2_PROMPT } from "@/lib/audit/forensic-v2/prompt";
import { buildScopes, mapScopeOutput, reportedValueOnRecord, riskScore, runForensicV2, authorityIdsFor } from "@/lib/audit/forensic-v2/run";
import { extractItems } from "@/lib/audit/extraction";
import { ingestReports } from "@/lib/audit/ingestion";
import { runAudit } from "@/lib/audit/engine";
import { runSessionAudit } from "@/lib/audit/session-run";
import { createSession, saveSession, __clearStoreForTests } from "@/lib/onboarding/store";
import type { ReportDocument } from "@/lib/audit/types";

const KEY = "test-key-forensic-v2";

function reports(): ReportDocument[] {
  const acct = (status: string, dofd: string | null) => ({
    creditor: "Card Bank",
    accountLastFour: "4821",
    status,
    dateOpened: "2019-03-01",
    dofd,
    balance: 1200,
    pastDue: 1500,
    pageNumber: 2,
  });
  return [
    { bureau: "Experian", reportDate: "2026-11-01", reportNumber: null, pages: [1, 2], content: { personalInfo: { legalName: "Jordan Lee" }, accounts: [acct("Charged off", "2020-01-15")], inquiries: [{ company: "Auto Dealer", date: "2026-05-01", type: "hard" }] } },
    { bureau: "TransUnion", reportDate: "2026-11-01", reportNumber: null, pages: [1, 2], content: { personalInfo: { legalName: "Jordan Lee" }, accounts: [acct("Charged off", "2021-06-15")] } },
  ] as never;
}

function modelReply(text: string) {
  return { ok: true, status: 200, text: async () => JSON.stringify({ content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 10 }, stop_reason: "end_turn" }) };
}

function v2Finding(over: Record<string, unknown>) {
  return {
    id: "Experian-AC-M1-1",
    module: "M1",
    evidence_tier: "CROSS-BUREAU",
    bureaus: ["Experian", "TransUnion"],
    field_label: "Date of 1st Delinquency",
    metro2_fields: ["Field 25 DOFD"],
    expected_value: "One DOFD, identical on every bureau",
    violation: "The DOFD differs by 17 months between Experian and TransUnion on the same tradeline.",
    statutes: ["15 U.S.C. § 1681e(b)", "15 U.S.C. § 1681s-2(a)(5)"],
    private_right: true,
    liable_party: "Multiple — bureaus under §1681e(b); furnisher under §1681s-2(a)(5)",
    severity: 8,
    deletion_probability: "Near Certain",
    probability_reason: "Static-field conflict the furnisher cannot reconcile.",
    fastest_path: "Bureau §611 dispute",
    dispute_reason: "DOFD reported 2020-01-15 by Experian and 2021-06-15 by TransUnion; a DOFD is static.",
    requested_outcome: "delete",
    corrected_value: "",
    documents_required: ["Original creditor delinquency records"],
    documents_missing: [],
    challenge_strategy: "Dispute with both bureaus; MOV if verified.",
    damages_exposure: "§1681n/§1681o",
    obsolescence_date: "2027-07-13",
    ...over,
  };
}

describe("the v2.0 prompt is the audit prompt", () => {
  it("is stored verbatim with every module, the schema and the consumer statement", () => {
    expect(FORENSIC_AUDITOR_V2_PROMPT).toMatch(/^# MASTER CREDIT REPORT FORENSIC AUDITOR — v2\.0/);
    for (let m = 1; m <= 14; m++) expect(FORENSIC_AUDITOR_V2_PROMPT).toContain(`### M${m}:`);
    expect(FORENSIC_AUDITOR_V2_PROMPT).toContain("FINDING SCHEMA");
    expect(FORENSIC_AUDITOR_V2_PROMPT).toContain("I am submitting this dispute on my own behalf.");
  });
});

describe("scopes and evidence verification", () => {
  it("one scope per obligation across bureaus, plus identity/inquiries", () => {
    const r = reports();
    ingestReports(r);
    const { items, accounts } = extractItems(r);
    const scopes = buildScopes(accounts, items, r);
    const tradelines = scopes.filter((s) => s.kind === "tradeline");
    expect(tradelines).toHaveLength(1);
    expect(tradelines[0].records.map((x) => x.bureau).sort()).toEqual(["Experian", "TransUnion"]);
    expect(scopes.some((s) => s.kind === "identity")).toBe(true);
  });

  it("a reported value must be on the record", () => {
    const rec = { dofd: "2020-01-15", balance: "$1,200" };
    expect(reportedValueOnRecord("2020-01-15", rec)).toBe(true);
    expect(reportedValueOnRecord("$1,200", rec)).toBe(true);
    expect(reportedValueOnRecord("NOT PROVIDED", rec)).toBe(true);
    expect(reportedValueOnRecord("2019-02-02", rec)).toBe(false);
  });

  it("maps a v2.0 finding to one finding per bureau; an unmatched value is downgraded; an unknown account is dropped", () => {
    const r = reports();
    ingestReports(r);
    const { items, accounts } = extractItems(r);
    const scope = buildScopes(accounts, items, r).find((s) => s.kind === "tradeline")!;
    const ids = Object.fromEntries(scope.records.map((x) => [x.bureau, x.account_id]));
    const out = mapScopeOutput(
      {
        findings: [
          v2Finding({ account_ids: ids, reported_values: { Experian: "2020-01-15", TransUnion: "2021-06-15" } }),
          v2Finding({ id: "x2", module: "M4", evidence_tier: "INTERNAL", bureaus: ["Experian"], field_label: "Amount Past Due", account_ids: { Experian: ids.Experian }, reported_values: { Experian: "$9,999" }, violation: "Past due exceeds the balance." }),
          v2Finding({ id: "x3", bureaus: ["Equifax"], account_ids: { Equifax: "AC-NOPE" }, reported_values: { Equifax: "x" } }),
          { module: "M99", evidence_tier: "OBSERVED", bureaus: ["Experian"], violation: "bad" },
        ],
        no_dispute_basis: [{ account: "Card Bank", bureaus: ["Experian"], reason: "accurate", aging_off_date: "2027-07-13" }],
      },
      scope,
      new Map(),
    );
    const dofd = out.findings.filter((f) => f.v2!.module === "M1");
    expect(dofd.map((f) => f.bureau).sort()).toEqual(["Experian", "TransUnion"]);
    expect(dofd[0].class).toBe("Confirmed inconsistency");
    expect(dofd[0].severity).toBe("High");
    expect(dofd[0].confidence).toBe("High");
    expect(dofd[0].remedy).toBe("Delete");
    expect(dofd[0].authorityIds).toEqual(["fcra-1681e-b"]);
    expect(dofd[0].faceOfReport).toBe(true);
    const pastDue = out.findings.find((f) => f.v2!.module === "M4")!;
    expect(pastDue.v2!.evidenceTier).toBe("CONSUMER-ASSERTED");
    expect(pastDue.needsConfirmation).toBe(true);
    expect(pastDue.v2!.verificationNote).toMatch(/could not be matched/);
    expect(out.downgraded).toBe(1);
    expect(out.dropped).toBe(2);
    expect(out.noDisputeBasis).toHaveLength(1);
  });

  it("statutes map to the authority library", () => {
    expect(authorityIdsFor(["15 U.S.C. §1681c-2 (FCRA §605B)", "FDCPA §1692e(8)", "Reg V, 12 CFR 1022.43", "12 CFR 1002.10"])).toEqual(["fcra-1681c-2", "fdcpa-1692e", "regv-1022-43", "ecoa-1691"]);
  });

  it("risk score follows the prompt's formula, arithmetic shown", () => {
    const f = (sev: number, p: "Near Certain" | "High" | "Moderate" | "Low", code: string) => ({ v2: { severityScore: sev, deletionProbability: p, findingCode: code, violation: code } }) as never;
    const { riskScore: score, riskArithmetic } = riskScore([f(8, "Near Certain", "a"), f(6, "Moderate", "b")], [{ permanentId: "AC-1", input: {} } as never]);
    // (8×1 + 6×0.5) / 1 × 10 = 110 → capped at 100
    expect(score).toBe(100);
    expect(riskArithmetic).toMatch(/11\.00 over 2 finding\(s\); ÷ 1 tradeline\(s\) × 10 = 110\.0; capped at 100 → 100/);
  });
});

describe("the session audit runs v2.0 end to end", () => {
  let calls: string[] = [];
  beforeEach(() => {
    __clearStoreForTests();
    process.env.ANTHROPIC_API_KEY = KEY;
    process.env.FORENSIC_V2 = "on";
    calls = [];
    __setAnthropicFetchForTests(async (_url, init) => {
      const body = JSON.parse(init.body) as { system: string; messages: { content: string }[]; thinking?: unknown };
      expect(body.system).toBe(FORENSIC_AUDITOR_V2_PROMPT);
      const msg = body.messages[0].content;
      calls.push(msg.slice(0, 40));
      if (msg.includes("one tradeline")) {
        const recs = JSON.parse(msg.slice(msg.indexOf("["), msg.indexOf("\n\nCONTEXT")));
        const ids = Object.fromEntries(recs.map((x: { bureau: string; account_id: string }) => [x.bureau, x.account_id]));
        return modelReply(JSON.stringify({ findings: [v2Finding({ account_ids: ids, reported_values: { Experian: "2020-01-15", TransUnion: "2021-06-15" } })], no_dispute_basis: [], debt_chain: null }));
      }
      return modelReply(JSON.stringify({ findings: [], no_dispute_basis: [], debt_chain: null }));
    });
  });
  afterEach(() => {
    __setAnthropicFetchForTests(null);
    __resetAnthropicForTests();
    process.env.FORENSIC_V2 = "off";
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("produces a forensic-auditor-v2 run whose findings feed the rest of the system, and reuses it for unchanged reports", async () => {
    const session = createSession("consumer_v2");
    session.reportDocuments = reports();
    saveSession(session);
    const run = await runSessionAudit(session);
    expect(run!.engine).toBe("forensic-auditor-v2");
    expect(run!.findings).toHaveLength(2);
    expect(run!.findings.every((f) => f.v2?.module === "M1")).toBe(true);
    expect(run!.forensicV2!.riskScore).toBeGreaterThan(0);
    expect(run!.cards.length).toBeGreaterThan(0);
    const before = calls.length;
    const again = await runSessionAudit(session);
    expect(again!.id).toBe(run!.id);
    expect(calls.length).toBe(before);
  });

  it("runForensicV2 sends the prompt as the system prompt for every scope", async () => {
    const r = reports();
    ingestReports(r);
    const { items, accounts } = extractItems(r);
    const out = await runForensicV2({ reports: r, accounts, items });
    expect(out.report.scopes).toBe(2);
    expect(out.report.failedScopes).toEqual([]);
    expect(out.findings.length).toBe(2);
    void runAudit;
  });
});

describe("v2.0 letter rules", () => {
  it("at most 6 items per letter per cycle, the rest sequenced to the next cycle; no threats in round 1; numbered items", async () => {
    const { draftDocuments, CYCLE_TWO_REASON } = await import("@/lib/documents/drafting");
    const { buildConfirmationCards } = await import("@/lib/documents/confirmation");
    const { SYNTHETIC_CONSUMER } = await import("@/lib/documents/fixtures");
    const base = reports();
    const many = Array.from({ length: 8 }, (_, i) => ({ creditor: `Lender ${i}`, accountLastFour: `10${i}0`, status: "Charged off", dateOpened: "2019-03-01", balance: 100 + i, pastDue: 500, pageNumber: 2 }));
    (base[0].content as { accounts: unknown[] }).accounts = many;
    base.pop();
    ingestReports(base);
    const { items, accounts } = extractItems(base);
    const scopes = buildScopes(accounts, items, base).filter((s) => s.kind === "tradeline");
    const findings = scopes.flatMap((scope, i) =>
      mapScopeOutput(
        { findings: [v2Finding({ id: `f${i}`, module: "M4", evidence_tier: i < 2 ? "INTERNAL" : "OBSERVED", bureaus: ["Experian"], field_label: "Amount Past Due", account_ids: { Experian: scope.records[0].account_id }, reported_values: { Experian: "$500" }, violation: "Past due exceeds the balance.", dispute_reason: "Past due $500 exceeds the balance; past due cannot exceed the balance.", requested_outcome: "correct", corrected_value: "$0", severity: 7, deletion_probability: "Moderate" })] },
        scope,
        new Map(),
      ).findings,
    );
    const run = runAudit({ consumerId: "consumer_v2_letters", reports: base, forensicV2: { findings, report: { version: "2.0", auditDate: "2026-11-22", riskScore: 0, riskArithmetic: "", noDisputeBasis: [], debtChains: [], documentsToObtain: [], modelCalls: 0, scopes: 0, failedScopes: [], droppedFindings: 0, downgradedFindings: 0 } } });
    const set = buildConfirmationCards(run, "consumer_v2_letters");
    const out = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: { photoId: true, proofOfAddress: true }, identityImageKeys: { photoId: "a", proofOfAddress: "b" } });
    const d = out.documents.find((x) => x.letter === "D")!;
    expect(d.findingIds).toHaveLength(6);
    expect(out.skipped.filter((x) => x.reason === CYCLE_TWO_REASON)).toHaveLength(2);
    expect(d.body).not.toMatch(/NOTICE AND RESERVATION OF RIGHTS|1681n|1681o/);
    expect(d.body).toMatch(/^1\. ITEM /m);
    expect(d.body).toMatch(/^6\. ITEM /m);
    expect(d.body).toContain("Past due $500 exceeds the balance");
    expect(d.body).toContain("I am submitting this dispute on my own behalf.");
    expect(d.qualityGate.passed).toBe(true);
  });
});

describe("v2.0 FINAL REPORT view and game plan", () => {
  it("builds all 10 report sections and the game plan's v2 sequence from a v2 run", async () => {
    const { buildV2ReportView } = await import("@/lib/audit/forensic-v2/report");
    const { buildGamePlan } = await import("@/lib/game-plan/plan");
    const base = reports();
    ingestReports(base);
    const { items, accounts } = extractItems(base);
    const scope = buildScopes(accounts, items, base).find((s) => s.kind === "tradeline")!;
    const rec = scope.records[0];
    const { findings } = mapScopeOutput(
      { findings: [v2Finding({ id: "x1", module: "M4", evidence_tier: "INTERNAL", bureaus: [rec.bureau], field_label: "Amount Past Due", account_ids: { [rec.bureau]: rec.account_id }, reported_values: { [rec.bureau]: Object.entries(rec).find(([k, v]) => k !== "bureau" && k !== "account_id" && /\d/.test(v))![1] }, violation: "Past due exceeds the balance.", severity: 8, deletion_probability: "High", fastest_path: "§611 bureau dispute", obsolescence_date: "2030-01-01" })] },
      scope,
      new Map(),
    );
    const run = runAudit({ consumerId: "consumer_v2_view", reports: base, forensicV2: { findings, report: { version: "2.0", auditDate: "2026-11-22", riskScore: 40, riskArithmetic: "8 × 0.75 ÷ 1 × 10 = 60", noDisputeBasis: [{ account: "Lender Z", bureaus: ["Experian"], reason: "Accurate and complete.", agingOffDate: null }], debtChains: [], documentsToObtain: [{ document: "Billing statement", unlocks: 1 }], modelCalls: 2, scopes: 2, failedScopes: [], droppedFindings: 0, downgradedFindings: 0 } } });
    const view = buildV2ReportView(run)!;
    expect(view.riskScore).toBe(40);
    expect(view.totals.all).toBe(1);
    expect(view.top10[0].rank).toBe(1);
    expect(view.matrix[0].evidenceTier).toBe("INTERNAL");
    expect(view.obsolescence[0].date).toBe("2030-01-01");
    expect(view.noDisputeBasis).toHaveLength(1);
    expect(view.documentsToObtain[0].document).toBe("Billing statement");
    expect(view.sequence.some((s) => s.track.startsWith("Phase 1–2") && s.items.length === 1)).toBe(true);
    const plan = buildGamePlan(run);
    expect(plan.v2?.riskScore).toBe(40);
    const item = plan.round1.byBureau.flatMap((g) => g.items)[0];
    expect(item.fastestPath).toBe("§611 bureau dispute");
    expect(item.cycle).toBe(1);
  });
});

describe("v2.0 evidence check — compound values", () => {
  const rec = { bureau: "Experian", account_id: "A1", balance: "$488", amount_past_due: "$488", high_credit: "$488", credit_limit: "$300", date_opened: "2024-07-12", payment_history: "2024-11:30 2024-12:60 2025-01:90", dofd: "NOT PROVIDED" };
  it("matches every stated fact, not the literal string", () => {
    expect(reportedValueOnRecord("balance $488; past due $488; high credit $488; credit limit $300", rec)).toBe(true);
    expect(reportedValueOnRecord("2024-07-12 opened; first late 2024-11", rec)).toBe(true);
    expect(reportedValueOnRecord("2024-11:30 2024-12:60 ... 2025-01:90", rec)).toBe(true);
    expect(reportedValueOnRecord("balance $488; dofd NOT PROVIDED", rec)).toBe(true);
  });
  it("still rejects a fact that is not on the record", () => {
    expect(reportedValueOnRecord("balance $4,314; past due $4,314", rec)).toBe(false);
    expect(reportedValueOnRecord("2024-11:60 2024-12:60", rec)).toBe(false);
    expect(reportedValueOnRecord("opened 2023-01-05", rec)).toBe(false);
  });
});

describe("v2.0 citations follow the recipient", () => {
  it("drops statutes that bind no leg and gives every leg its own duty", async () => {
    const { authorityIdsForRecipient } = await import("@/lib/audit/forensic-v2/run");
    const { validateFindingCitations } = await import("@/lib/audit/legal");
    const cases: [string[], "CRA" | "CRA+Furnisher" | "CRA+Collector" | "Furnisher"][] = [
      [["15 U.S.C. §1681s-2(a)", "ECOA 15 U.S.C. §1691"], "CRA"],
      [["15 U.S.C. §1692f"], "CRA+Furnisher"],
      [["15 U.S.C. §1681n", "15 U.S.C. §1681o", "§1681e(b)"], "CRA"],
      [["§1692e(8)"], "CRA+Collector"],
      [[], "Furnisher"],
    ];
    for (const [statutes, recipient] of cases) {
      const ids = authorityIdsForRecipient(statutes, recipient);
      expect(validateFindingCitations({ id: "F-x", recipient, authorityIds: ids })).toEqual([]);
    }
  });
});

describe("v2.0 reported value in letter form", () => {
  it("a quoted value with | separators is stored as the letter prints it", async () => {
    const { cleanLetterValue } = await import("@/lib/documents/drafting");
    const base = reports();
    ingestReports(base);
    const { items, accounts } = extractItems(base);
    const scope = buildScopes(accounts, items, base).find((s) => s.kind === "tradeline")!;
    const rec = scope.records[0];
    const val = Object.entries(rec).filter(([k, v]) => k !== "bureau" && k !== "account_id" && /\d/.test(v)).slice(0, 2).map(([k, v]) => `${k}: ${v}`).join(" | ");
    const { findings } = mapScopeOutput({ findings: [v2Finding({ id: "y1", bureaus: [rec.bureau], account_ids: { [rec.bureau]: rec.account_id }, reported_values: { [rec.bureau]: val } })] }, scope, new Map());
    expect(findings[0].reportedValue).not.toContain("|");
    expect(cleanLetterValue(findings[0].reportedValue)).toBe(findings[0].reportedValue);
  });
});
