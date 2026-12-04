/**
 * Furnisher-half fix — Master Prompt Part III §9, §8.
 *
 * Synthetic data only (repo convention: Jordan Lee / Jordan
 * Collections LLC / 123 Main St / Springfield IL 62701 /
 * jordan@example.com). No real consumer data.
 *
 * Covers:
 * - The § 1022.43 evaluation rule, in one place: the client-safe
 *   evaluateFurnisherCheck and the server-side recordFurnisherCheck
 *   agree on every input — a check applies only when all six
 *   answers are yes and no exception applies, including the
 *   credit-repair-organization exception.
 * - The confirmed dispute address: a check with no address never
 *   applies — a letter cannot be addressed — and a drafted Doc G
 *   carries the confirmed address as its recipient address, never
 *   the old placeholder line. The address is prefilled from the
 *   furnisher address as printed on the report, when the report
 *   shows one, and the game plan says plainly when it is still
 *   needed.
 * - The furnisher half of a CRA+Collector finding: with an
 *   applicable check recorded, drafting produces a Doc G direct
 *   furnisher dispute (with the verified furnisher authorities)
 *   ALONGSIDE the Doc D bureau letter; without a check, or with a
 *   check that does not apply, no Doc G is produced and the skip
 *   reason says so honestly.
 * - A Furnisher-recipient finding behaves the same way.
 * - CRA-only findings are completely unchanged (FX-01: no Doc G).
 * - The game plan names the furnisher vehicle for CRA+Collector
 *   items (same shared helper as deliverable F).
 * - End to end through the real draft route: raw check answers are
 *   validated and recorded server-side — applicable answers produce
 *   a Doc G, a credit-repair-organization exception produces none
 *   with an honest reason, and malformed answers are 400s, never
 *   silently dropped checks.
 */

import { describe, it, expect } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { mayCite } from "@/lib/legal/authorities";
import { buildConfirmationCards } from "@/lib/documents/confirmation";
import { draftDocuments } from "@/lib/documents/drafting";
import { prepareConfirmationSet } from "@/lib/documents/engine";
import { saveConfirmationSet, getDocument, getTrackingLog } from "@/lib/documents/store";
import { clearAudits } from "@/lib/audit/store";
import { clearDocumentsStore } from "@/lib/documents/store";
import { recordFurnisherCheck } from "@/lib/documents/furnisher";
import { evaluateFurnisherCheck } from "@/lib/documents/furnisher-check";
import type { FurnisherCheckAnswers } from "@/lib/documents/furnisher-check";
import { buildGamePlan } from "@/lib/game-plan/plan";
import { createSession } from "@/lib/onboarding/store";
import { FX_01 } from "@/lib/audit/fixtures";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";
import type { AuditRun, Finding, ReportDocument } from "@/lib/audit/types";

function report(content: ReportDocument["content"], bureau: ReportDocument["bureau"] = "Experian"): ReportDocument {
  return {
    bureau,
    reportDate: "2026-11-10",
    pages: [{ pageNumber: 1, readable: true }],
    content,
  };
}

/** Collection account with no DOFD — a tradeline-data lead that
 *  routes CRA+Collector (bureau + collector-as-furnisher). */
const MISSING_DOFD_ACCOUNT = {
  creditor: "Jordan Collections LLC",
  accountLastFour: "5566",
  status: "Collection",
  paymentStatus: "Collection",
  balance: 400,
  disputeNotation: true,
};

/** The same collection account, with the furnisher address as
 *  printed on the report. */
const MISSING_DOFD_ACCOUNT_WITH_ADDRESS = {
  ...MISSING_DOFD_ACCOUNT,
  furnisherAddress: "PO Box 100, Springfield, IL 62701",
};

const ENCLOSURES = { photoId: true, proofOfAddress: true };

const APPLICABLE_ANSWERS: Omit<FurnisherCheckAnswers, "furnisherName"> = {
  furnisherAddress: "PO Box 100, Springfield, IL 62701",
  coveredSubject: true,
  sentToDesignatedAddress: true,
  identifiesAccount: true,
  identifiesDisputedInformation: true,
  statesBasis: true,
  includesSupportingDocumentation: true,
  exceptionApplies: null,
};

function answersFor(name: string, overrides: Partial<FurnisherCheckAnswers> = {}): FurnisherCheckAnswers {
  return { furnisherName: name, ...APPLICABLE_ANSWERS, ...overrides };
}

function collectionRun() {
  // FA-002: the end-to-end draft-route tests below call the route
  // with a caller-supplied profile and no session, so this run
  // belongs to the demo consumer — the only consumer the route
  // drafts for without a session (synthetic data only). The
  // direct draftDocuments tests above do not depend on the id.
  return runAudit({ consumerId: "synthetic-consumer", reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })] });
}

function dofdFinding(run: AuditRun): Finding {
  return run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
}

describe("§ 1022.43 evaluation — one rule, client preview and server record agree", () => {
  it("all six yes + no exception → applies; each single no → does not apply with a reason", () => {
    const finding = dofdFinding(collectionRun());
    const good = answersFor("Jordan Collections LLC");
    expect(evaluateFurnisherCheck(good).applicable).toBe(true);
    expect(recordFurnisherCheck({ finding, ...good }).applicable).toBe(true);
    const fields: (keyof typeof APPLICABLE_ANSWERS)[] = [
      "coveredSubject",
      "sentToDesignatedAddress",
      "identifiesAccount",
      "identifiesDisputedInformation",
      "statesBasis",
      "includesSupportingDocumentation",
    ];
    for (const field of fields) {
      const oneNo = answersFor("Jordan Collections LLC", { [field]: false });
      const preview = evaluateFurnisherCheck(oneNo);
      const recorded = recordFurnisherCheck({ finding, ...oneNo });
      expect(preview.applicable).toBe(false);
      expect(recorded.applicable).toBe(false);
      expect(preview.reasons).toEqual(recorded.reasons);
      expect(preview.reasons.length).toBeGreaterThan(0);
    }
  });

  it("the credit-repair-organization exception blocks the direct dispute, with the reason named", () => {
    const finding = dofdFinding(collectionRun());
    const cro = answersFor("Jordan Collections LLC", { exceptionApplies: "credit-repair-organization-prepared dispute" });
    const preview = evaluateFurnisherCheck(cro);
    const recorded = recordFurnisherCheck({ finding, ...cro });
    expect(preview.applicable).toBe(false);
    expect(recorded.applicable).toBe(false);
    expect(preview.reasons.join(" ")).toMatch(/credit-repair-organization-prepared dispute/);
    expect(preview.reasons).toEqual(recorded.reasons);
  });

  it("an unrecognised exception is not applicable and says so", () => {
    const finding = dofdFinding(collectionRun());
    const bad = answersFor("Jordan Collections LLC", { exceptionApplies: "too old" });
    expect(evaluateFurnisherCheck(bad).applicable).toBe(false);
    expect(evaluateFurnisherCheck(bad).reasons.join(" ")).toMatch(/not a recognised § 1022\.43 exception/);
    expect(recordFurnisherCheck({ finding, ...bad }).applicable).toBe(false);
  });

  it("no dispute address → does not apply, with a reason that names the address; preview and record agree", () => {
    const finding = dofdFinding(collectionRun());
    const noAddress = answersFor("Jordan Collections LLC", { furnisherAddress: "   " });
    const preview = evaluateFurnisherCheck(noAddress);
    const recorded = recordFurnisherCheck({ finding, ...noAddress });
    expect(preview.applicable).toBe(false);
    expect(recorded.applicable).toBe(false);
    expect(preview.reasons.join(" ")).toMatch(/No dispute address is recorded for the furnisher/);
    expect(preview.reasons).toEqual(recorded.reasons);
    expect(recorded.furnisherAddress).toBe("");
  });

  it("an address with surrounding whitespace is recorded trimmed and applies", () => {
    const finding = dofdFinding(collectionRun());
    const padded = answersFor("Jordan Collections LLC", { furnisherAddress: "  PO Box 100, Springfield, IL 62701  " });
    expect(evaluateFurnisherCheck(padded).applicable).toBe(true);
    expect(recordFurnisherCheck({ finding, ...padded }).furnisherAddress).toBe("PO Box 100, Springfield, IL 62701");
  });
});

describe("drafting — the furnisher half of a CRA+Collector finding", () => {
  it("applicable check → Doc G alongside the Doc D bureau letter, with the verified furnisher authorities", () => {
    const run = collectionRun();
    const finding = dofdFinding(run);
    expect(finding.recipient).toBe("CRA+Collector");
    const set = buildConfirmationCards(run, "test-furn");
    const check = recordFurnisherCheck({ finding, ...answersFor("Jordan Collections LLC") });
    const result = draftDocuments({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      furnisherChecks: new Map([[finding.id, check]]),
    });
    const docG = result.documents.find((d) => d.letter === "G")!;
    expect(docG).toBeDefined();
    expect(docG.recipientType).toBe("Furnisher");
    expect(docG.recipientName).toBe("Jordan Collections LLC");
    expect(docG.findingIds).toEqual([finding.id]);
    expect(docG.furnisherCheckId).toBe(check.id);
    expect(docG.authorityIds).toEqual(["fcra-1681s-2b", "fcra-1681s-2a", "regv-1022-43"]);
    expect(docG.authorityIds.every((id) => mayCite(id))).toBe(true);
    expect(docG.qualityGate.passed, `gate failures: ${docG.qualityGate.failures.join(" ")}`).toBe(true);
    expect(docG.body).toMatch(/DIRECT FURNISHER DISPUTE — 12 CFR § 1022\.43/);
    expect(docG.body).toMatch(/Jordan Collections LLC/);
    // The letter is addressed to the confirmed dispute address —
    // the placeholder line appears nowhere in it.
    expect(docG.recipientAddress).toBe("PO Box 100, Springfield, IL 62701");
    expect(docG.body).toMatch(/PO Box 100, Springfield, IL 62701/);
    expect(docG.body).not.toMatch(/Address as designated by the furnisher for disputes/);
    expect(docG.recipientAddress).not.toMatch(/Address as designated by the furnisher for disputes/);
    // The bureau half still goes out as its own letter.
    const docD = result.documents.find((d) => d.letter === "D")!;
    expect(docD).toBeDefined();
    expect(docD.findingIds).toContain(finding.id);
  });

  it("no check recorded → no Doc G, honest skip reason, bureau letter still goes out", () => {
    const run = collectionRun();
    const finding = dofdFinding(run);
    const set = buildConfirmationCards(run, "test-furn");
    const result = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    expect(result.documents.some((d) => d.letter === "G")).toBe(false);
    expect(result.skipped.find((s) => s.findingId === finding.id)?.reason).toMatch(
      /No § 1022\.43 applicability check is recorded/,
    );
    expect(result.documents.some((d) => d.letter === "D")).toBe(true);
  });

  it("a check recorded before the address existed (applicable, no address) → no Doc G, honest skip reason", () => {
    const run = collectionRun();
    const finding = dofdFinding(run);
    const set = buildConfirmationCards(run, "test-furn");
    // A legacy check: applicable under the old rule, but with no
    // recorded dispute address — the letter cannot be addressed.
    const legacy = {
      ...recordFurnisherCheck({ finding, ...answersFor("Jordan Collections LLC") }),
      furnisherAddress: undefined as unknown as string,
    };
    expect(legacy.applicable).toBe(true);
    const result = draftDocuments({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      furnisherChecks: new Map([[finding.id, legacy]]),
    });
    expect(result.documents.some((d) => d.letter === "G")).toBe(false);
    expect(result.skipped.find((s) => s.findingId === finding.id)?.reason).toMatch(
      /No dispute address is recorded for the furnisher/,
    );
    expect(result.documents.some((d) => d.letter === "D")).toBe(true);
  });

  it("check recorded but not applicable (credit-repair-organization exception) → no Doc G, reason names the exception", () => {
    const run = collectionRun();
    const finding = dofdFinding(run);
    const set = buildConfirmationCards(run, "test-furn");
    const check = recordFurnisherCheck({
      finding,
      ...answersFor("Jordan Collections LLC", { exceptionApplies: "credit-repair-organization-prepared dispute" }),
    });
    expect(check.applicable).toBe(false);
    const result = draftDocuments({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      furnisherChecks: new Map([[finding.id, check]]),
    });
    expect(result.documents.some((d) => d.letter === "G")).toBe(false);
    expect(result.skipped.find((s) => s.findingId === finding.id)?.reason).toMatch(/credit-repair-organization-prepared dispute/);
    expect(result.documents.some((d) => d.letter === "D")).toBe(true);
  });

  it("a Furnisher-recipient finding drafts Doc G with an applicable check and nothing without one", () => {
    const base = runAudit({ consumerId: "test-furn-recip", reports: FX_01 });
    const furnisherFinding: Finding = {
      id: "F-FURN0002",
      itemPermanentId: "AC-TEST0001",
      accountPermanentId: "AC-TEST0001",
      bureau: "Experian",
      section: "6.2",
      tag: "M2-STRUCT-LOGIC",
      fieldName: "balance",
      reportedValue: "$320",
      detail: "The balance is wrong and the furnisher's own statement shows a lower balance.",
      exhibit: "Experian — AC-TEST0001 — 6.2 — Exhibit #1 — p.1",
      class: "Confirmed inaccuracy",
      severity: "High",
      confidence: "High",
      confidenceReason: "The furnisher's own statement contradicts the reported value.",
      remedy: "Correct",
      correctedValue: "$210",
      authorityIds: ["fcra-1681i", "fcra-1681e-b", "fcra-1681s-2a", "fcra-1681s-2b", "regv-1022-43"],
      recipient: "Furnisher",
      needsConfirmation: false,
      faceOfReport: true,
      sourceLabel: "REPORT-SHOWN",
      confirmationState: "UNCONFIRMED",
    };
    const runF: AuditRun = { ...base, findings: [...base.findings, furnisherFinding] };
    const set = buildConfirmationCards(runF, "test-furn-recip");
    const noCheck = draftDocuments({ run: runF, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    expect(noCheck.documents.some((d) => d.letter === "G")).toBe(false);
    const check = recordFurnisherCheck({ finding: furnisherFinding, ...answersFor("Credit Union Visa") });
    const withCheck = draftDocuments({
      run: runF,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      furnisherChecks: new Map([[furnisherFinding.id, check]]),
    });
    const docG = withCheck.documents.find((d) => d.letter === "G")!;
    expect(docG).toBeDefined();
    expect(docG.recipientName).toBe("Credit Union Visa");
    expect(docG.qualityGate.passed).toBe(true);
  });

  it("CRA-only findings are completely unchanged — FX-01 produces no Doc G", () => {
    const run = runAudit({ consumerId: "test-furn-fx01", reports: FX_01 });
    expect(run.findings.every((f) => f.recipient === "CRA")).toBe(true);
    const set = buildConfirmationCards(run, "test-furn-fx01");
    const result = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    expect(result.documents.some((d) => d.letter === "G")).toBe(false);
    expect(result.documents.length).toBeGreaterThan(0);
  });
});

describe("game plan — the furnisher half of a CRA+Collector item names its vehicle", () => {
  it("CRA+Collector item shows the bureau + furnisher vehicle from the shared helper", () => {
    const run = collectionRun();
    const plan = buildGamePlan(run);
    const item = plan.round1.byBureau.flatMap((g) => g.items).find((i) => i.findingId === dofdFinding(run).id)!;
    expect(item).toBeDefined();
    expect(item.recipient).toBe("CRA+Collector");
    expect(item.recipientDisplay).toBe("Experian (CRA) + collector as furnisher (§ 1022.43 check required first)");
    expect(item.vehicle).toBe("§ 1681i reinvestigation dispute; furnisher direct dispute where § 1022.43 applies");
    // Same strings as deliverable F — one source of truth.
    const finding = dofdFinding(run);
    const row = run.deliverables.disputeStrategy.find((r) => r.accountPermanentId === finding.accountPermanentId)!;
    expect(row).toBeDefined();
    expect(row.recipient).toBe(item.recipientDisplay);
    expect(row.vehicle).toBe(item.vehicle);
  });

  it("the plan item carries the furnisher address printed on the report, and null when the report shows none", () => {
    const withAddress = runAudit({
      consumerId: "test-furn-addr",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT_WITH_ADDRESS] })],
    });
    const itemWith = buildGamePlan(withAddress)
      .round1.byBureau.flatMap((g) => g.items)
      .find((i) => i.findingId === dofdFinding(withAddress).id)!;
    expect(itemWith).toBeDefined();
    expect(itemWith.furnisherAddress).toBe("PO Box 100, Springfield, IL 62701");
    const without = collectionRun();
    const itemWithout = buildGamePlan(without)
      .round1.byBureau.flatMap((g) => g.items)
      .find((i) => i.findingId === dofdFinding(without).id)!;
    expect(itemWithout).toBeDefined();
    expect(itemWithout.furnisherAddress).toBeNull();
  });
});

describe("end to end — the real draft route records check answers and drafts Doc G", () => {
  function postDraft(body: Record<string, unknown>) {
    return import("@/app/api/documents/draft/route").then(({ POST }) =>
      POST(new Request("http://localhost/api/documents/draft", { method: "POST", body: JSON.stringify(body) })),
    );
  }

  /** A stored run + stored confirmation set; the CRA+Collector
   *  finding is face-of-report ready, so no answer is needed. */
  function storedRun() {
    clearAudits();
    clearDocumentsStore();
    const run = collectionRun();
    const set = prepareConfirmationSet(run, "test-furn-e2e");
    saveConfirmationSet(set);
    return { run, set, finding: dofdFinding(run) };
  }

  it("applicable answers → Doc G, quality gate passed, body names the furnisher and § 1022.43", async () => {
    const { run, set, finding } = storedRun();
    const res = await postDraft({
      auditRunId: run.id,
      setId: set.id,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
      furnisherCheckAnswers: [{ findingId: finding.id, ...answersFor("Jordan Collections LLC") }],
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    const docG = (data.documents as { letter: string; id: string; recipient: string; qualityGate: { passed: boolean; failures: string[] } }[]).find(
      (d) => d.letter === "G",
    );
    expect(docG).toBeDefined();
    expect(docG!.recipient).toBe("Jordan Collections LLC");
    expect(docG!.qualityGate.passed, `gate failures: ${docG!.qualityGate.failures.join(" ")}`).toBe(true);
    const stored = getDocument(docG!.id)!;
    expect(stored.body).toMatch(/DIRECT FURNISHER DISPUTE — 12 CFR § 1022\.43/);
    expect(stored.body).toMatch(/Jordan Collections LLC/);
    expect(stored.furnisherCheckId).not.toBeNull();
    // The letter is addressed to the confirmed dispute address —
    // the placeholder line appears nowhere in it — and the §12
    // tracking row for the finding carries the same address.
    expect(stored.recipientAddress).toBe("PO Box 100, Springfield, IL 62701");
    expect(stored.body).toMatch(/PO Box 100, Springfield, IL 62701/);
    expect(stored.body).not.toMatch(/Address as designated by the furnisher for disputes/);
    const log = getTrackingLog(data.trackingLogId as string)!;
    expect(log).toBeDefined();
    expect(log.rows.find((r) => r.findingId === finding.id)?.furnisherAddress).toBe("PO Box 100, Springfield, IL 62701");
    // The bureau half goes out too.
    expect((data.documents as { letter: string }[]).some((d) => d.letter === "D")).toBe(true);
  });

  it("credit-repair-organization exception → no Doc G, and the skipped reason names the exception", async () => {
    const { run, set, finding } = storedRun();
    const res = await postDraft({
      auditRunId: run.id,
      setId: set.id,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
      furnisherCheckAnswers: [
        { findingId: finding.id, ...answersFor("Jordan Collections LLC", { exceptionApplies: "credit-repair-organization-prepared dispute" }) },
      ],
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect((data.documents as { letter: string }[]).some((d) => d.letter === "G")).toBe(false);
    expect(
      (data.skipped as { findingId: string; reason: string }[]).find((s) => s.findingId === finding.id)?.reason,
    ).toMatch(/credit-repair-organization-prepared dispute/);
    expect((data.documents as { letter: string }[]).some((d) => d.letter === "D")).toBe(true);
  });

  it("no answers at all → no Doc G, bureau letter still produced", async () => {
    const { run, set } = storedRun();
    const res = await postDraft({
      auditRunId: run.id,
      setId: set.id,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect((data.documents as { letter: string }[]).some((d) => d.letter === "G")).toBe(false);
    expect((data.documents as { letter: string }[]).some((d) => d.letter === "D")).toBe(true);
  });

  it("malformed answers are 400s, never silently dropped checks", async () => {
    const { run, set, finding } = storedRun();
    const base = {
      auditRunId: run.id,
      setId: set.id,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
    };
    const badCases: { label: string; answers: unknown }[] = [
      { label: "unknown exception", answers: [{ findingId: finding.id, ...answersFor("Jordan Collections LLC", { exceptionApplies: "too old" }) }] },
      { label: "empty furnisher name", answers: [{ findingId: finding.id, ...answersFor("   ") }] },
      { label: "empty dispute address", answers: [{ findingId: finding.id, ...answersFor("Jordan Collections LLC", { furnisherAddress: "   " }) }] },
      {
        label: "non-string dispute address",
        answers: [{ findingId: finding.id, ...answersFor("Jordan Collections LLC"), furnisherAddress: 62701 }],
      },
      {
        label: "missing dispute address",
        answers: [{ findingId: finding.id, ...answersFor("Jordan Collections LLC"), furnisherAddress: undefined }],
      },
      { label: "finding not in this run", answers: [{ findingId: "F-NOSUCH", ...answersFor("Jordan Collections LLC") }] },
      {
        label: "non-boolean answer",
        answers: [{ findingId: finding.id, ...answersFor("Jordan Collections LLC"), coveredSubject: "yes" }],
      },
      { label: "not an array", answers: { findingId: finding.id } },
    ];
    for (const { label, answers } of badCases) {
      const res = await postDraft({ ...base, furnisherCheckAnswers: answers });
      expect(res.status, label).toBe(400);
      expect((await res.json()).error, label).toMatch(/Furnisher check/);
    }
  });

  it("raw answers override a supplied recorded check for the same finding — the consumer's latest word wins", async () => {
    const { run, set, finding } = storedRun();
    const stale = recordFurnisherCheck({
      finding,
      ...answersFor("Jordan Collections LLC", { includesSupportingDocumentation: false }),
    });
    expect(stale.applicable).toBe(false);
    const res = await postDraft({
      auditRunId: run.id,
      setId: set.id,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
      furnisherChecks: [stale],
      furnisherCheckAnswers: [{ findingId: finding.id, ...answersFor("Jordan Collections LLC") }],
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect((data.documents as { letter: string }[]).some((d) => d.letter === "G")).toBe(true);
  });
});

describe("confirmations route — the § 1022.43 prefill carries the furnisher address from the report", () => {
  function postConfirmations(body: Record<string, unknown>) {
    return import("@/app/api/documents/confirmations/route").then(({ POST }) =>
      POST(new Request("http://localhost/api/documents/confirmations", { method: "POST", body: JSON.stringify(body) })),
    );
  }

  it("cardsDetail prefills furnisherAddress from the report when shown, null when not", async () => {
    clearAudits();
    clearDocumentsStore();
    const session = createSession("test-furn-conf");
    const withAddress = runAudit({
      consumerId: "test-furn-conf",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT_WITH_ADDRESS] })],
    });
    const res = await postConfirmations({ auditRunId: withAddress.id, consumerId: "test-furn-conf", sessionId: session.id });
    expect(res.status).toBe(200);
    const data = await res.json();
    const card = (data.cardsDetail as { findingId: string; creditor: string | null; furnisherAddress: string | null }[]).find(
      (c) => c.findingId === dofdFinding(withAddress).id,
    )!;
    expect(card).toBeDefined();
    expect(card.creditor).toBe("Jordan Collections LLC");
    expect(card.furnisherAddress).toBe("PO Box 100, Springfield, IL 62701");

    clearAudits();
    clearDocumentsStore();
    const without = collectionRun();
    const res2 = await postConfirmations({ auditRunId: without.id, consumerId: "test-furn-conf", sessionId: session.id });
    expect(res2.status).toBe(200);
    const data2 = await res2.json();
    const card2 = (data2.cardsDetail as { findingId: string; furnisherAddress: string | null }[]).find(
      (c) => c.findingId === dofdFinding(without).id,
    )!;
    expect(card2).toBeDefined();
    expect(card2.furnisherAddress).toBeNull();
  });
});
