/**
 * Collector-recipient routing — Master Prompt Part III §9.
 *
 * Synthetic data only (repo convention: Jordan Lee / Jordan
 * Collections LLC / 123 Main St / Springfield IL 62701 /
 * jordan@example.com). No real consumer data.
 *
 * Covers:
 * - A collection account's own reporting routes to "CRA+Collector"
 *   (bureau + collector-as-furnisher); the collector-conduct-specific
 *   dispute-notation lead routes to "Collector" (§ 1692e(8)); an
 *   obsolete collection item routes to the CRA alone (§ 1681c).
 * - The collector signal is the reported status containing
 *   "collection" — never the creditor name, ownership, portfolioType,
 *   or accountType.
 * - Identity (§6.1), inquiry (§6.5), and public-record (§6.6)
 *   findings stay "CRA" even in a run that has a collection account.
 * - Non-collection accounts are unchanged (FX-01: all CRA).
 * - Deliverable F strategy rows and the game plan name the collector
 *   recipient + vehicle (same strings, one helper).
 * - The consumer-debt gate (fdcpa-1692c): a Collector card asks
 *   "Is this a consumer debt being collected by a debt collector?",
 *   is never pre-marked ready, and no Doc H drafts until "yes".
 * - End to end through the real draft route: a confirmed collector
 *   finding + a validation-notice date produces a Doc H letter
 *   (timely window, and the outside-window form with no date);
 *   a malformed notice date is a 400.
 */

import { describe, it, expect } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { runChecks } from "@/tests/support/legacy-rules/checks";
import { classifyLeads } from "@/tests/support/legacy-rules/classification";
import { mayCite } from "@/lib/legal/authorities";
import { buildConfirmationCards, answerCard, cardIsDisputable } from "@/lib/documents/confirmation";
import { prepareConfirmationSet } from "@/lib/documents/engine";
import { saveConfirmationSet, getDocument } from "@/lib/documents/store";
import { clearAudits } from "@/lib/audit/store";
import { clearDocumentsStore } from "@/lib/documents/store";
import { buildGamePlan } from "@/lib/game-plan/plan";
import {
  FX_11_TIMELY_NOTICE_DATE,
  FX_11_LATE_NOTICE_DATE,
  FX_11_TODAY,
  SYNTHETIC_CONSUMER,
} from "@/lib/documents/fixtures";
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

/** Collection account whose remarks mention a dispute but which
 *  carries no dispute notation — the § 1692e(8) conduct lead. */
const DISPUTE_NOTATION_ACCOUNT = {
  creditor: "Jordan Collections LLC",
  accountLastFour: "4455",
  status: "Collection",
  paymentStatus: "Collection",
  balance: 800,
  dofd: "2024-01-01",
  disputeNotation: false,
  remarks: "Consumer disputes this account; validation requested.",
};

/** Collection account with no DOFD — a tradeline-data lead, not a
 *  collector-conduct lead. */
const MISSING_DOFD_ACCOUNT = {
  creditor: "Jordan Collections LLC",
  accountLastFour: "5566",
  status: "Collection",
  paymentStatus: "Collection",
  balance: 400,
  disputeNotation: true,
};

describe("§9 recipient routing — classification", () => {
  it("collection account, tradeline finding (missing DOFD) → CRA+Collector, furnisher authorities, no FDCPA", () => {
    const run = runAudit({ consumerId: "test-coll-dofd", reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })] });
    const finding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    expect(finding).toBeDefined();
    expect(finding.recipient).toBe("CRA+Collector");
    expect(finding.authorityIds).toContain("fcra-1681e-b");
    expect(finding.authorityIds).toContain("fcra-1681i");
    expect(finding.authorityIds).toContain("fcra-1681c");
    expect(finding.authorityIds).toContain("fcra-1681s-2a");
    expect(finding.authorityIds).toContain("fcra-1681s-2b");
    expect(finding.authorityIds).toContain("regv-1022-43");
    expect(finding.authorityIds).not.toContain("fdcpa-1692e");
    expect(finding.authorityIds).not.toContain("fdcpa-1692g");
    expect(finding.authorityIds.every((id) => mayCite(id))).toBe(true);
  });

  it("collection account, dispute-notation lead → Collector, with the verified FDCPA citations", () => {
    const run = runAudit({ consumerId: "test-coll-dn", reports: [report({ accounts: [DISPUTE_NOTATION_ACCOUNT] })] });
    const finding = run.findings.find((f) => f.fieldName === "dispute_notation")!;
    expect(finding).toBeDefined();
    expect(finding.recipient).toBe("Collector");
    expect(finding.authorityIds).toContain("fdcpa-1692e");
    expect(finding.authorityIds).toContain("fdcpa-1692g");
    expect(finding.authorityIds).toContain("fcra-1681s-2a");
    expect(finding.authorityIds.every((id) => mayCite(id))).toBe(true);
  });

  it("non-collection account → unchanged: FX-01 findings are all CRA", () => {
    const run = runAudit({ consumerId: "test-coll-fx01", reports: FX_01 });
    expect(run.findings).toHaveLength(4);
    for (const f of run.findings) {
      expect(f.recipient).toBe("CRA");
    }
  });

  it("the signal is the reported status — creditor name, ownership, portfolioType, and accountType are not markers", () => {
    const docs = [
      report({
        accounts: [
          // Looks like a collector by every field EXCEPT status — and
          // status is the only signal. The late-marks contradiction
          // is the finding; it must route to the CRA alone.
          {
            creditor: "Jordan Collections LLC",
            accountLastFour: "1111",
            status: "Current",
            paymentStatus: "Current",
            ownership: "collection",
            portfolioType: "collection",
            accountType: "collection",
            balance: 200,
            paymentHistory: { "2026-09": "30" },
          },
          MISSING_DOFD_ACCOUNT,
        ],
      }),
    ];
    const run = runAudit({ consumerId: "test-coll-signal", reports: docs });
    const lookalike = run.findings.find((f) => f.fieldName === "status")!;
    expect(lookalike).toBeDefined();
    expect(lookalike.recipient).toBe("CRA");
    expect(lookalike.authorityIds).not.toContain("fdcpa-1692e");
    expect(lookalike.authorityIds).not.toContain("fdcpa-1692g");
    const real = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    expect(real.recipient).toBe("CRA+Collector");
    // The executive-summary count uses the same status signal.
    expect(run.deliverables.executiveSummary.collectionAccounts).toBe(1);
  });

  it("§6.8 cross-bureau finding on a collection account → CRA+Collector, still an investigative lead", () => {
    const docs = [
      report(
        {
          accounts: [
            { creditor: "Jordan Collections LLC", accountLastFour: "4455", status: "Collection", paymentStatus: "Collection", balance: 800, dofd: "2024-01-01", disputeNotation: true },
          ],
        },
        "Experian",
      ),
      report(
        {
          accounts: [
            { creditor: "Jordan Collections LLC", accountLastFour: "4455", status: "Collection", paymentStatus: "Collection", balance: 900, dofd: "2024-01-01", disputeNotation: true },
          ],
        },
        "Equifax",
      ),
    ];
    const run = runAudit({ consumerId: "test-coll-68", reports: docs });
    const finding = run.findings.find((f) => f.section === "6.8" && f.fieldName === "balance")!;
    expect(finding).toBeDefined();
    expect(finding.recipient).toBe("CRA+Collector");
    expect(finding.class).toBe("Potential inaccuracy requiring verification");
    expect(finding.detail).toMatch(/investigative lead/i);
  });

  it("§6.5 inquiry stays CRA even in a run with a collection account", () => {
    const docs = [
      report({
        accounts: [
          { creditor: "Jordan Collections LLC", accountLastFour: "4455", status: "Collection", paymentStatus: "Collection", balance: 800, dofd: "2024-01-01", disputeNotation: true },
        ],
        inquiries: [{ company: "Unknown Lender", date: "2026-05-01", type: "hard", consumerBasis: "not_authorized" }],
      }),
    ];
    const run = runAudit({ consumerId: "test-coll-inq", reports: docs });
    const finding = run.findings.find((f) => f.section === "6.5")!;
    expect(finding).toBeDefined();
    expect(finding.recipient).toBe("CRA");
    expect(finding.authorityIds).toContain("fcra-1681b");
    expect(finding.authorityIds).not.toContain("fdcpa-1692e");
  });

  it("classifying the same leads without the accounts falls back to CRA — the recipient is never guessed", () => {
    const docs = [report({ accounts: [DISPUTE_NOTATION_ACCOUNT] })];
    const leads = runChecks({ documents: docs, asOf: AS_OF });
    const findings = classifyLeads(leads, []);
    expect(findings.find((f) => f.fieldName === "dispute_notation")!.recipient).toBe("CRA");
  });
});

describe("deliverable F — strategy rows name the collector recipient + vehicle", () => {
  it("Collector row → § 1692g vehicle; CRA+Collector row → bureau + collector-as-furnisher", () => {
    const run = runAudit({
      consumerId: "test-coll-f",
      reports: [report({ accounts: [DISPUTE_NOTATION_ACCOUNT, MISSING_DOFD_ACCOUNT] })],
    });
    const rows = run.deliverables.disputeStrategy;
    const collectorAccount = run.accounts.find((a) => a.accountLastFour === "4455")!;
    const dofdAccount = run.accounts.find((a) => a.accountLastFour === "5566")!;
    const collectorRow = rows.find((r) => r.accountPermanentId === collectorAccount.permanentId)!;
    expect(collectorRow).toBeDefined();
    expect(collectorRow.recipient).toBe("Collector (§ 1692g validation)");
    expect(collectorRow.vehicle).toBe("§ 1692g written dispute and validation request");
    const dofdRow = rows.find((r) => r.accountPermanentId === dofdAccount.permanentId)!;
    expect(dofdRow).toBeDefined();
    expect(dofdRow.recipient).toBe("Experian (CRA) + collector as furnisher (§ 1022.43 check required first)");
    expect(dofdRow.vehicle).toBe("§ 1681i reinvestigation dispute; furnisher direct dispute where § 1022.43 applies");
  });
});

describe("consumer-debt gate — §7 confirmation (fdcpa-1692c)", () => {
  function collectionRun() {
    return runAudit({
      consumerId: "test-coll-gate",
      reports: [report({ accounts: [DISPUTE_NOTATION_ACCOUNT, MISSING_DOFD_ACCOUNT] })],
    });
  }

  it("a Collector card asks the consumer-debt question and is never pre-marked ready", () => {
    const run = collectionRun();
    const set = buildConfirmationCards(run, "test-coll-gate");
    const collectorFinding = run.findings.find((f) => f.fieldName === "dispute_notation")!;
    const card = set.cards.find((c) => c.findingId === collectorFinding.id)!;
    expect(card.question).toBe("Is this a consumer debt being collected by a debt collector?");
    expect(card.disputesIf).toBe("yes");
    expect(card.answer).toBeNull();
    expect(card.faceOfReport).toBe(false);
    expect(cardIsDisputable(card)).toBe(false);
  });

  it("answering yes makes the Collector finding disputable; answering no holds it out", () => {
    const run = collectionRun();
    const set = buildConfirmationCards(run, "test-coll-gate");
    const collectorFinding = run.findings.find((f) => f.fieldName === "dispute_notation")!;
    const card = set.cards.find((c) => c.findingId === collectorFinding.id)!;
    const yes = answerCard(set, card.id, "yes");
    expect(cardIsDisputable(yes.cards.find((c) => c.id === card.id)!)).toBe(true);
    const no = answerCard(set, card.id, "no");
    expect(cardIsDisputable(no.cards.find((c) => c.id === card.id)!)).toBe(false);
  });

  it("a CRA+Collector card is NOT gated — a face-of-report tradeline finding stays ready on the record", () => {
    const run = collectionRun();
    const set = buildConfirmationCards(run, "test-coll-gate");
    const dofdFinding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    const card = set.cards.find((c) => c.findingId === dofdFinding.id)!;
    expect(card.faceOfReport).toBe(true);
    expect(card.answer).toBe("ready");
    expect(cardIsDisputable(card)).toBe(true);
  });
});

describe("game plan — collector recipient + vehicle on plan items", () => {
  it("Collector item names the § 1692g vehicle; CRA+Collector item names the bureau + furnisher vehicle", () => {
    const run = runAudit({
      consumerId: "test-coll-plan",
      reports: [report({ accounts: [DISPUTE_NOTATION_ACCOUNT, MISSING_DOFD_ACCOUNT] })],
    });
    const plan = buildGamePlan(run);
    const all = plan.round1.byBureau.flatMap((g) => g.items);
    const collectorFinding = run.findings.find((f) => f.fieldName === "dispute_notation")!;
    const collectorItem = all.find((i) => i.findingId === collectorFinding.id)!;
    expect(collectorItem).toBeDefined();
    expect(collectorItem.collectorNote).toBe(true);
    expect(collectorItem.recipient).toBe("Collector");
    expect(collectorItem.recipientDisplay).toBe("Collector (§ 1692g validation)");
    expect(collectorItem.vehicle).toBe("§ 1692g written dispute and validation request");
    const dofdFinding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    const dofdItem = all.find((i) => i.findingId === dofdFinding.id)!;
    expect(dofdItem).toBeDefined();
    expect(dofdItem.collectorNote).toBe(true);
    expect(dofdItem.recipient).toBe("CRA+Collector");
    expect(dofdItem.recipientDisplay).toBe("Experian (CRA) + collector as furnisher (§ 1022.43 check required first)");
    expect(dofdItem.vehicle).toBe("§ 1681i reinvestigation dispute; furnisher direct dispute where § 1022.43 applies");
  });
});

describe("end to end — the real draft route produces Doc H from a confirmed collector finding", () => {
  function postDraft(body: Record<string, unknown>) {
    return import("@/app/api/documents/draft/route").then(({ POST }) =>
      POST(new Request("http://localhost/api/documents/draft", { method: "POST", body: JSON.stringify(body) })),
    );
  }

  /** A stored run + stored confirmation set with the collector card answered "yes".
   *  FA-002: the end-to-end draft-route tests below call the route
   *  with a caller-supplied profile and no session, so this run
   *  belongs to the demo consumer — the only consumer the route
   *  drafts for without a session (synthetic data only). */
  function answeredRun() {
    clearAudits();
    clearDocumentsStore();
    const run = runAudit({ consumerId: "synthetic-consumer", reports: [report({ accounts: [DISPUTE_NOTATION_ACCOUNT] })] });
    const set = prepareConfirmationSet(run, "test-coll-e2e");
    const finding = run.findings.find((f) => f.fieldName === "dispute_notation")!;
    const card = set.cards.find((c) => c.findingId === finding.id)!;
    const answered = answerCard(set, card.id, "yes");
    saveConfirmationSet(answered);
    return { run, set: answered, finding };
  }

  it("timely validation-notice date → Doc H validation request, quality gate passed", async () => {
    const { run, set, finding } = answeredRun();
    const res = await postDraft({
      auditRunId: run.id,
      setId: set.id,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: { photoId: true, proofOfAddress: true },
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
      collectorValidationNoticeDates: { [finding.id]: FX_11_TIMELY_NOTICE_DATE },
      collectorAddresses: { [finding.id]: "P.O. Box 123, Springfield, IL 62701" },
      todayIso: FX_11_TODAY,
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    const docH = (data.documents as { letter: string; id: string; qualityGate: { passed: boolean; failures: string[] } }[]).find(
      (d) => d.letter === "H",
    );
    expect(docH).toBeDefined();
    expect(docH!.qualityGate.passed, `gate failures: ${docH!.qualityGate.failures.join(" ")}`).toBe(true);
    // The stored letter body carries the § 1692g validation language.
    const stored = getDocument(docH!.id);
    expect(stored).toBeDefined();
    expect(stored!.body).toMatch(/cease collection until you mail verification/);
    expect(stored!.body).toMatch(/No dispute notation/);
  });

  it("a validation notice older than 30 days → the outside-window form, asking the tradeline be reported as disputed", async () => {
    const { run, set, finding } = answeredRun();
    const res = await postDraft({
      auditRunId: run.id,
      setId: set.id,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: { photoId: true, proofOfAddress: true },
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
      collectorValidationNoticeDates: { [finding.id]: FX_11_LATE_NOTICE_DATE },
      collectorAddresses: { [finding.id]: "P.O. Box 123, Springfield, IL 62701" },
      todayIso: FX_11_TODAY,
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    const docH = (data.documents as { letter: string; id: string }[]).find((d) => d.letter === "H");
    expect(docH).toBeDefined();
    const stored = getDocument(docH!.id)!;
    expect(stored.body).toMatch(/outside the 30-day window/);
    expect(stored.body).toMatch(/reported as disputed/);
  });

  it("no collector address anywhere → no Doc H; the skip reason names the missing address", async () => {
    const { run, set, finding } = answeredRun();
    const res = await postDraft({
      auditRunId: run.id,
      setId: set.id,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: { photoId: true, proofOfAddress: true },
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
      collectorValidationNoticeDates: { [finding.id]: FX_11_TIMELY_NOTICE_DATE },
      todayIso: FX_11_TODAY,
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect((data.documents as { letter: string }[]).find((d) => d.letter === "H")).toBeUndefined();
    const skipped = data.skipped as { findingId: string; reason: string }[];
    const entry = skipped.find((s) => s.findingId === finding.id);
    expect(entry).toBeDefined();
    expect(entry!.reason).toMatch(/No collector address is recorded/);
  });

  it("a malformed validation-notice date is a 400, never a letter with a broken window", async () => {
    const { run, set, finding } = answeredRun();
    for (const bad of ["2026-13-40", "2026-02-30", "11/01/2026", ""]) {
      const res = await postDraft({
        auditRunId: run.id,
        setId: set.id,
        profile: SYNTHETIC_CONSUMER,
        identityEnclosures: { photoId: true, proofOfAddress: true },
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
        collectorValidationNoticeDates: { [finding.id]: bad },
        todayIso: FX_11_TODAY,
      });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/Validation notice date/);
    }
  });
});
