/**
 * Tier 7 — staff console gaps (Session 6; GAP-AUDIT-REPORT.md).
 *
 * Local build only; synthetic fixtures only (Jordan Lee / 123 Main
 * St / Springfield IL 62701 convention). Every test asserts the
 * SPEC (Part VII), never the old deviation.
 */

import { beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits } from "@/lib/audit/store";
import type { ReportDocument } from "@/lib/audit/types";
import { clearCommandCenterStore } from "@/lib/command-center/store";
import { answerCard } from "@/lib/documents/confirmation";
import { draftPackage, openDocument, prepareConfirmationSet, signAndSend } from "@/lib/documents/engine";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";
import { recordFurnisherCheck } from "@/lib/documents/furnisher";
import type { FurnisherCheckAnswers } from "@/lib/documents/furnisher-check";
import {
  clearDocumentsStore,
  getDocument,
  listEscalations,
  listTrackingLogs,
  saveResponseAudit,
  saveTrackingLog,
} from "@/lib/documents/store";
import type { DisputeDocument, ResponseAudit } from "@/lib/documents/types";
import { BUREAU_ADDRESSES } from "@/lib/documents/bureau-addresses";
import { buildScenario, SCENARIO_CONSUMER_ID } from "@/lib/command-center/fixtures";
import { createSession, saveResponse, __clearStoreForTests as clearOnboardingStore } from "@/lib/onboarding/store";
import { detectFlags } from "@/lib/onboarding/flags";
import { __resetWalkthroughSteps } from "@/lib/onboarding/walkthrough";
import { clearFreezeStore } from "@/lib/freeze/store";
import {
  clearStaffStore,
  getStaffActivityLog,
  getStaffMember,
  getStaffSettings,
  setTwoPersonRelease,
  verifyStaffActivityLog,
} from "@/lib/staff/store";
import { buildQueue, buildQueues, buildQueuesForRole, proposeStepForPastDeadlineRow, sweepPastDeadlineEscalations } from "@/lib/staff/queues";
import { buildCaseView, buildConsumerScreenView } from "@/lib/staff/cases";
import { buildReviewScreen, statementsForLine } from "@/lib/staff/review";
import { buildComplianceView, exportConsumerAuditTrail } from "@/lib/staff/compliance";
import {
  addFurnisherAddress,
  buildAdminView,
  editWalkthroughStep,
  recordAgencyVerificationEvent,
  verifyBureauAddress,
} from "@/lib/staff/admin";
import { recordCroaCheckpoint, clearCroaRecords } from "@/lib/staff/croa";
import { clearAgencyVerificationHistory, listAgencyVerificationHistory } from "@/lib/staff/agency-history";
import { clearRecordedFurnisherAddresses, listFurnisherAddresses, listRecipientAddresses } from "@/lib/staff/addresses";
import { listNotificationTemplates, updateNotificationTemplate } from "@/lib/staff/templates";
import { clearMessageThreads, listThread, postConsumerMessage, postStaffMessage } from "@/lib/staff/messages";
import { recordCorrection, releaseItem } from "@/lib/staff/release";
import { assignItem } from "@/lib/staff/store";

const ENCLOSURES = { photoId: true, proofOfAddress: true };
const TRACKING = "9407110200000000000001";

const cm = getStaffMember("staff-cm-1")!;
const cr = getStaffMember("staff-cr-1")!;
const cr2 = getStaffMember("staff-cr-2")!;
const adm = getStaffMember("staff-adm-1")!;

function fx01DocA(): { docA: DisputeDocument; lowFindingId: string } {
  clearAudits();
  clearDocumentsStore();
  const run = runAudit({ consumerId: "test-7", reports: FX_01 });
  expect(run.findings.length).toBe(4);
  const set0 = prepareConfirmationSet(run, "test-7");
  const pi = set0.cards.find((c) => c.kind === "personal_info")!;
  const set = answerCard(set0, pi.id, "yes", { pickedValue: "Alic Morgan" });
  const { documents } = draftPackage({
    run,
    confirmationSet: set,
    profile: SYNTHETIC_CONSUMER,
    identityEnclosures: ENCLOSURES,
  });
  const docA = documents.find((d) => d.letter === "A")!;
  expect(docA).toBeDefined();
  const low = run.findings.find((f) => f.confidence === "Low")!;
  expect(docA.findingIds).toContain(low.id);
  return { docA, lowFindingId: low.id };
}

async function signDocA(docA: DisputeDocument) {
  openDocument(docA.id);
  return signAndSend({
    documentId: docA.id,
    consumerId: "test-7",
    signatureText: "Alic Morgan",
    method: "typed",
    statementChecked: true,
    mailVia: "manual",
    trackingNumber: TRACKING,
    mailDate: "2026-11-17",
  });
}

/** A tracking log with one row past its computed response deadline. */
function pastDeadlineLog(): { findingId: string } {
  const { docA } = fx01DocA();
  const log = listTrackingLogs()[0];
  expect(log).toBeDefined();
  const row = log.rows[0];
  row.status = "Dispute Sent";
  row.responseDeadline = "2026-11-01";
  row.dateSent = "2026-10-01";
  saveTrackingLog(log);
  void docA;
  return { findingId: row.findingId };
}

function responseAuditFor(findingId: string, overrides: Partial<ResponseAudit> = {}): ResponseAudit {
  return {
    id: `resp-audit-t7-${findingId}`,
    responseId: `resp-t7-${findingId}`,
    issuesAddressed: [],
    issuesUnanswered: [findingId],
    evidenceCompared: "Test audit.",
    newlyReported: [],
    remainingInaccuracies: [findingId],
    dutiesSatisfied: {
      timeliness: false,
      writtenResults: false,
      updatedReport: false,
      evidenceConsidered: false,
      disputeNotation: false,
      reinsertionNotice: true,
    },
    frivolousDetermination: { claimed: false, noticeRequirementsMet: null },
    reinsertionDetected: false,
    attorneyReferralFlag: false,
    nextSteps: ["Test next step."],
    proposedDocuments: [],
    ...overrides,
  };
}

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

function collectionReport(accountLastFour = "5566"): ReportDocument {
  return {
    bureau: "Experian",
    reportDate: "2026-11-10",
    pages: [{ pageNumber: 1, readable: true }],
    content: {
      accounts: [
        {
          creditor: "Jordan Collections LLC",
          accountLastFour,
          status: "Collection",
          paymentStatus: "Collection",
          balance: 400,
          disputeNotation: true,
          furnisherAddress: "PO Box 100, Springfield, IL 62701",
        },
      ],
    },
  };
}

describe("Tier 7 — staff console gaps", () => {
  beforeEach(() => {
    clearStaffStore();
    clearDocumentsStore();
    clearAudits();
    clearFreezeStore();
    clearCommandCenterStore();
    clearOnboardingStore();
    clearMessageThreads();
    clearCroaRecords();
    clearAgencyVerificationHistory();
    clearRecordedFurnisherAddresses();
    __resetWalkthroughSteps();
    // Bureau-address verifications mutate the shared table; reset
    // so each test sees the unverified initial state.
    BUREAU_ADDRESSES.Experian.verificationDate = null;
    BUREAU_ADDRESSES.Equifax.verificationDate = null;
    BUREAU_ADDRESSES.TransUnion.verificationDate = null;
  });

  // -----------------------------------------------------------------
  // S6-12 — the "assign" action is logged
  // -----------------------------------------------------------------

  it("S6-12 — assignItem logs the assignment with actor, item, assignee, and time", () => {
    const before = getStaffActivityLog().length;
    assignItem("finding:F-TEST", "staff-cm-1", "staff-cr-1");
    const entries = getStaffActivityLog().slice(before);
    expect(entries).toHaveLength(1);
    expect(entries[0].action).toBe("item_assigned");
    expect(entries[0].actor).toBe("staff-cr-1");
    expect(entries[0].targetRecord).toBe("staff-cm-1");
    expect(entries[0].sourceRecord).toBe("finding:F-TEST");
    expect(entries[0].detail).toMatch(/assigned to staff-cm-1 by staff-cr-1/);
    expect(entries[0].createdAt).toBeTruthy();
    expect(verifyStaffActivityLog()).toBe(true);
  });

  // -----------------------------------------------------------------
  // S6-40 — two-person release for finding-level corrections
  // -----------------------------------------------------------------

  it("S6-40 — a reviewer cannot release their own finding-level correction when two-person release is enabled", () => {
    const { lowFindingId } = fx01DocA();
    setTwoPersonRelease(true, adm.id);
    recordCorrection(`finding:${lowFindingId}`, cr, {
      findingId: lowFindingId,
      target: "finding",
      field: "detail",
      value: "Corrected detail for the finding.",
    });
    expect(() => releaseItem(`finding:${lowFindingId}`, cr)).toThrow(/Two-person release is enabled/);
    const decision = releaseItem(`finding:${lowFindingId}`, cr2);
    expect(decision.decision).toBe("released");
    expect(decision.reviewerId).toBe("staff-cr-2");
  });

  it("S6-40 — two-person release applies to finding-level corrections by default, with no explicit enable (D-S2, P1-8)", () => {
    const { lowFindingId } = fx01DocA();
    expect(getStaffSettings().twoPersonReleaseEnabled).toBe(true);
    recordCorrection(`finding:${lowFindingId}`, cr, {
      findingId: lowFindingId,
      target: "finding",
      field: "detail",
      value: "Corrected detail for the finding.",
    });
    expect(() => releaseItem(`finding:${lowFindingId}`, cr)).toThrow(/Two-person release is enabled/);
    const decision = releaseItem(`finding:${lowFindingId}`, cr2);
    expect(decision.decision).toBe("released");
    expect(decision.reviewerId).toBe("staff-cr-2");
  });

  it("S6-40 — with two-person release off, the correcting reviewer may release their own finding correction", () => {
    // Two-person release defaults ON (D-S2, P1-8): the off path is
    // reached only by an administrator deliberately disabling it.
    const { lowFindingId } = fx01DocA();
    setTwoPersonRelease(false, adm.id);
    expect(() => {
      recordCorrection(`finding:${lowFindingId}`, cr, {
        findingId: lowFindingId,
        target: "finding",
        field: "detail",
        value: "Corrected detail for the finding.",
      });
    }).not.toThrow();
    const decision = releaseItem(`finding:${lowFindingId}`, cr);
    expect(decision.decision).toBe("released");
    setTwoPersonRelease(true, adm.id);
  });

  // -----------------------------------------------------------------
  // S6-05 — escalation-ready queue proposes the §12 ladder step
  // -----------------------------------------------------------------

  it("S6-05 — a past-deadline row with no response proposes a CFPB complaint step", () => {
    const { findingId } = pastDeadlineLog();
    const proposed = proposeStepForPastDeadlineRow(findingId, "Dispute Sent");
    expect(proposed?.step).toBe("cfpb_complaint");
    const rows = buildQueue("escalation_ready", new Date("2026-11-19T00:00:00Z"));
    const row = rows.find((r) => r.itemKey === `finding:${findingId}`);
    expect(row).toBeDefined();
    expect(row!.escalationStep).toBe("cfpb_complaint");
    expect(row!.detail).toMatch(/cfpb_complaint/);
  });

  it("S6-05 — the sweep creates the escalation when the deadline passes silently, once only", () => {
    const { findingId } = pastDeadlineLog();
    expect(listEscalations().filter((e) => e.findingId === findingId)).toHaveLength(0);
    const first = sweepPastDeadlineEscalations(new Date("2026-11-19T00:00:00Z"));
    expect(first.created).toHaveLength(1);
    expect(first.created[0]).toEqual({ findingId, step: "cfpb_complaint" });
    const second = sweepPastDeadlineEscalations(new Date("2026-11-19T00:00:00Z"));
    expect(second.created).toHaveLength(0);
    expect(listEscalations().filter((e) => e.findingId === findingId)).toHaveLength(1);
    // After the sweep the queue shows the stored escalation, not a duplicate row.
    const rows = buildQueue("escalation_ready", new Date("2026-11-19T00:00:00Z"));
    expect(rows.filter((r) => r.escalationStep === "cfpb_complaint")).toHaveLength(1);
  });

  it("S6-05 — response history steers the step: verified-without-substance proposes J, attorney-referral flag proposes attorney referral", () => {
    const { findingId } = pastDeadlineLog();
    saveResponseAudit(responseAuditFor(findingId, { proposedDocuments: ["J"] }));
    expect(proposeStepForPastDeadlineRow(findingId, "Response Received")?.step).toBe("verification_procedure");
    saveResponseAudit(responseAuditFor(findingId, { attorneyReferralFlag: true, proposedDocuments: ["F", "K"] }));
    expect(proposeStepForPastDeadlineRow(findingId, "Response Received")?.step).toBe("attorney_referral");
  });

  it("S6-05 — Corrected-Deleted rows are never escalated", () => {
    const { findingId } = pastDeadlineLog();
    const log = listTrackingLogs()[0];
    log.rows[0].status = "Corrected-Deleted";
    saveTrackingLog(log);
    expect(sweepPastDeadlineEscalations(new Date("2026-11-19T00:00:00Z")).created).toHaveLength(0);
    expect(buildQueue("escalation_ready", new Date("2026-11-19T00:00:00Z"))).toHaveLength(0);
    void findingId;
  });

  // -----------------------------------------------------------------
  // S6-09 — per-role prioritized queues
  // -----------------------------------------------------------------

  it("S6-09 — each role sees only the queues it can act on", async () => {
    await buildScenario();
    expect(Object.keys(buildQueuesForRole("case_manager")).sort()).toEqual([
      "freeze_manual_actions",
      "needs_human",
      "red_flags",
      "stuck_consumers",
    ]);
    expect(Object.keys(buildQueuesForRole("compliance_reviewer")).sort()).toEqual([
      "escalation_ready",
      "red_flags",
      "responses_to_audit",
      "review_before_release",
    ]);
    expect(Object.keys(buildQueuesForRole("administrator")).sort()).toEqual([
      "escalation_ready",
      "freeze_manual_actions",
      "needs_human",
      "red_flags",
      "responses_to_audit",
      "review_before_release",
      "stuck_consumers",
    ]);
    // The unfiltered builder still returns all seven.
    expect(Object.keys(buildQueues()).sort()).toHaveLength(7);
  });

  it("S6-09 — rows are sorted SLA-breach first, then oldest first", () => {
    const mkTask = (consumerId: string, createdAt: string) => {
      const session = createSession(consumerId);
      const flags = detectFlags({ text: "I have an active bankruptcy case.", stepId: "documents" });
      saveResponse(
        session,
        { stepId: "documents", text: "I have an active bankruptcy case.", quickReplies: [], skipped: false },
        session.profile,
        flags.flags,
        "Bankruptcy changes what can be disputed.",
      );
      session.caseManagerTasks[0].createdAt = createdAt;
      return session.caseManagerTasks[0].id;
    };
    // needs_human SLA is 24h: the 30-hour-old task is breached, the
    // 2-hour-old one is not. Breached (older) comes first.
    const oldTask = mkTask("test-7-old", new Date(Date.now() - 30 * 3_600_000).toISOString());
    const newTask = mkTask("test-7-new", new Date(Date.now() - 2 * 3_600_000).toISOString());
    const rows = buildQueue("needs_human");
    expect(rows.map((r) => r.itemKey)).toEqual([`task:${oldTask}`, `task:${newTask}`]);
    expect(rows[0].slaBreached).toBe(true);
    expect(rows[1].slaBreached).toBe(false);
    expect(rows[0].ageHours).toBeGreaterThan(rows[1].ageHours);
  });

  // -----------------------------------------------------------------
  // S6-10 — statement under the cursor
  // -----------------------------------------------------------------

  it("S6-10 — every body line maps to its statements, and statementsForLine returns them", () => {
    const { docA } = fx01DocA();
    const screen = buildReviewScreen(docA.id);
    expect(screen.lineStatementMap).toHaveLength(screen.bodyLines.length);
    for (const indexes of screen.lineStatementMap) {
      for (const i of indexes) {
        expect(i).toBeGreaterThanOrEqual(0);
        expect(i).toBeLessThan(screen.statements.length);
      }
    }
    // At least one line names a finding's item and maps to that
    // finding's statements.
    const linkedLine = screen.lineStatementMap.findIndex((indexes) => indexes.length > 0);
    expect(linkedLine).toBeGreaterThanOrEqual(0);
    const statements = statementsForLine(screen, linkedLine);
    expect(statements.length).toBeGreaterThan(0);
    const findingIds = new Set(statements.map((s) => s.findingId));
    expect(findingIds.size).toBe(1);
    // The linkage is on the stored record: the line prints the
    // finding's reported value, or names its item (the exhibit's
    // item id, e.g. the "ITEM AC-…" line).
    const line = screen.bodyLines[linkedLine];
    const itemId = (statements[0].source.exhibit ?? "").split("—")[1]?.trim() ?? "";
    expect(
      statements.some((s) => s.source.reportedValue !== null && line.includes(s.source.reportedValue!)) ||
        (itemId.length > 0 && line.includes(itemId)),
    ).toBe(true);
  });

  // -----------------------------------------------------------------
  // S6-16/17/19/21/23 — case-view completeness
  // -----------------------------------------------------------------

  it("S6-16/17/19/21/23 — the case view expands cards, notes, receipts, freeze authorizations, and the activity log", async () => {
    await buildScenario();
    const view = buildCaseView(SCENARIO_CONSUMER_ID, cr);
    // S6-16: per-card findings with field, reported value, class, exhibit.
    expect(view.accountCards.length).toBeGreaterThan(0);
    const cardWithFindings = view.accountCards.find((c) => c.findings.length > 0);
    expect(cardWithFindings).toBeDefined();
    for (const f of cardWithFindings!.findings) {
      expect(f.field).toBeTruthy();
      expect(f.reportedValue).toBeTruthy();
      expect(f.class).toBeTruthy();
      expect(f.exhibit).toBeTruthy();
    }
    expect(view.accountCards.every((c) => c.findingCount === c.findings.length)).toBe(true);
    // S6-17: progress notes with timestamps per tracking row.
    expect(view.trackingRows.length).toBeGreaterThan(0);
    const rowWithNotes = view.trackingRows.find((r) => r.progressNotes.length > 0);
    expect(rowWithNotes).toBeDefined();
    expect(rowWithNotes!.progressNotes[0].date).toBeTruthy();
    expect(rowWithNotes!.progressNotes[0].note).toBeTruthy();
    // S6-19: mailings carry the stored receipt.
    expect(view.mailings.length).toBeGreaterThan(0);
    const mailed = view.mailings.find((m) => m.trackingNumber);
    expect(mailed).toBeDefined();
    expect(mailed!.receipt).not.toBeNull();
    expect(mailed!.receipt!.trackingNumber).toBe(mailed!.trackingNumber);
    expect(mailed!.receipt!.detail).toBeTruthy();
    // S6-21: freeze-submission authorization rows join the ledger.
    const freezeRows = view.consentRecords.filter((r) => r.scope === "freeze_submission");
    expect(freezeRows.length).toBeGreaterThan(0);
    expect(freezeRows.every((r) => r.authorizationId !== undefined)).toBe(true);
    // S6-23: the log entries themselves, not only the count.
    expect(view.activityLog.length).toBe(view.activityCount);
    expect(view.activityLog.length).toBeGreaterThan(0);
    expect(view.activityLog.every((e) => e.hash && e.createdAt && e.actor)).toBe(true);
    const times = view.activityLog.map((e) => e.createdAt);
    expect([...times].sort()).toEqual(times);
  });

  it("S6-19 — a manual mailing records its receipt artifact on the document", async () => {
    const { docA, lowFindingId } = fx01DocA();
    releaseItem(`finding:${lowFindingId}`, cr);
    const result = await signDocA(docA);
    expect(result.mail.status).toBe("mailed_manual");
    const mailed = getDocument(docA.id)!;
    expect(mailed.mailingReceipt).toBeDefined();
    expect(mailed.mailingReceipt!.kind).toBe("manual");
    expect(mailed.mailingReceipt!.trackingNumber).toBe(TRACKING);
    expect(mailed.mailingReceipt!.mailDate).toBe("2026-11-17");
    expect(mailed.mailingReceipt!.detail).toMatch(/certified-mail receipt/);
  });

  // -----------------------------------------------------------------
  // S6-22 — message thread
  // -----------------------------------------------------------------

  it("S6-22 — consumer and staff messages form one thread, in order, and staff replies are logged", async () => {
    await buildScenario();
    const first = postConsumerMessage(SCENARIO_CONSUMER_ID, "Is my dispute on its way?");
    const reply = postStaffMessage(SCENARIO_CONSUMER_ID, cm, "Yes — it was mailed yesterday by certified mail.");
    const thread = listThread(SCENARIO_CONSUMER_ID);
    expect(thread.map((m) => m.id)).toEqual([first.id, reply.id]);
    expect(thread[0].sender).toBe("consumer");
    expect(thread[0].staffId).toBeNull();
    expect(thread[1].sender).toBe("staff");
    expect(thread[1].staffId).toBe("staff-cm-1");
    expect(getStaffActivityLog().some((e) => e.action === "staff_message_sent" && e.actor === "staff-cm-1")).toBe(true);
    expect(() => postConsumerMessage(SCENARIO_CONSUMER_ID, "   ")).toThrow(/needs text/);
    expect(() => postStaffMessage(SCENARIO_CONSUMER_ID, cm, "")).toThrow(/needs text/);
    // The case view carries the thread.
    const view = buildCaseView(SCENARIO_CONSUMER_ID, cr);
    expect(view.messageThread).toHaveLength(2);
    expect(view.messageThread[1].body).toMatch(/mailed yesterday/);
  });

  it("S6-22 — the Messages destination is a real route, not a labelled span", () => {
    expect(fs.existsSync(path.join(process.cwd(), "app/messages/page.tsx"))).toBe(true);
    expect(fs.existsSync(path.join(process.cwd(), "app/api/messages/route.ts"))).toBe(true);
    expect(fs.existsSync(path.join(process.cwd(), "app/api/staff/messages/route.ts"))).toBe(true);
    const nav = fs.readFileSync(path.join(process.cwd(), "app/components/ConsumerNav.tsx"), "utf8");
    expect(nav).toMatch(/href: "\/messages"/);
    expect(nav).not.toMatch(/not yet available/i);
  });

  // -----------------------------------------------------------------
  // S6-24 — read-only view of the consumer's screen
  // -----------------------------------------------------------------

  it("S6-24 — staff can view the consumer's Command Center read-only, with no actions enabled", async () => {
    await buildScenario();
    const screen = buildConsumerScreenView(SCENARIO_CONSUMER_ID, cr);
    expect(screen.readOnly).toBe(true);
    expect(screen.actionsEnabled).toBe(false);
    expect(screen.dashboard).not.toBeNull();
    expect(screen.dashboard!.consumerId).toBe(SCENARIO_CONSUMER_ID);
    expect(screen.dashboard!.accountCards.length).toBeGreaterThan(0);
    expect(screen.dashboard!.cards.beingDisputed + screen.dashboard!.cards.needsYourAnswer + screen.dashboard!.cards.looksAccurate)
      .toBe(screen.dashboard!.accountCards.length);
    expect(fs.existsSync(path.join(process.cwd(), "app/api/staff/consumer-screen/route.ts"))).toBe(true);
  });

  it("S6-24 — a consumer with no records has no screen to view, not an invented one", () => {
    const screen = buildConsumerScreenView("nobody-here", cr);
    expect(screen.dashboard).toBeNull();
    expect(screen.readOnly).toBe(true);
    expect(screen.note).toMatch(/no stored records/);
  });

  // -----------------------------------------------------------------
  // S6-26 — §1022.43 check outcomes
  // -----------------------------------------------------------------

  it("S6-26 — the compliance view shows the §1022.43 outcome, not only the check id", () => {
    const run = runAudit({ consumerId: "test-7", reports: [collectionReport()] });
    const finding = run.findings[0];
    expect(finding).toBeDefined();
    const applicable = recordFurnisherCheck({ finding, furnisherName: "Jordan Collections LLC", ...APPLICABLE_ANSWERS });
    expect(applicable.applicable).toBe(true);
    const cro = recordFurnisherCheck({
      finding,
      furnisherName: "Jordan Collections LLC",
      ...APPLICABLE_ANSWERS,
      exceptionApplies: "credit-repair-organization-prepared dispute",
    });
    expect(cro.applicable).toBe(false);
    // The latest check for the finding is the operative one. The
    // not-applicable outcome is recorded on a different finding
    // (a second report whose account differs, so its finding id
    // differs — finding ids are content-derived).
    const run2 = runAudit({ consumerId: "test-7b", reports: [collectionReport("5567")] });
    recordFurnisherCheck({
      finding: run2.findings[0],
      furnisherName: "Jordan Collections LLC",
      ...APPLICABLE_ANSWERS,
      coveredSubject: false,
    });
    const view = buildComplianceView();
    const byFinding = new Map(view.furnisherChecks.map((c) => [c.findingId, c]));
    expect(byFinding.get(finding.id)?.outcome).toBe("cro_exception");
    expect(byFinding.get(finding.id)?.exceptionApplies).toBe("credit-repair-organization-prepared dispute");
    expect(byFinding.get(finding.id)?.recordedAt).toBeTruthy();
    expect(byFinding.get(run2.findings[0].id)?.outcome).toBe("not_applicable");
    expect(view.furnisherChecks.every((c) => c.furnisherCheckId && c.furnisherName)).toBe(true);
  });

  // -----------------------------------------------------------------
  // S6-27 — CROA checkpoints can be recorded
  // -----------------------------------------------------------------

  it("S6-27 — a recorded CROA checkpoint shows as recorded with its evidence reference", async () => {
    await buildScenario();
    const record = recordCroaCheckpoint({
      consumerId: SCENARIO_CONSUMER_ID,
      checkpoint: "contract",
      detail: "Written contract dated 2026-11-19.",
      staff: cr,
    });
    expect(record.checkpoint).toBe("contract");
    const view = buildComplianceView();
    const row = view.croaCheckpoints.find((c) => c.consumerId === SCENARIO_CONSUMER_ID && c.checkpoint === "contract");
    expect(row?.status).toBe("recorded");
    expect(row?.detail).toMatch(/Written contract dated 2026-11-19/);
    const other = view.croaCheckpoints.find((c) => c.consumerId === SCENARIO_CONSUMER_ID && c.checkpoint === "disclosure_statement");
    expect(other?.status).toBe("not_recorded");
    // A case manager cannot record CROA checkpoints; an empty
    // detail is refused rather than recorded as verified.
    expect(() => recordCroaCheckpoint({ consumerId: SCENARIO_CONSUMER_ID, checkpoint: "contract", detail: "x", staff: cm })).toThrow(/may not record croa/);
    expect(() => recordCroaCheckpoint({ consumerId: SCENARIO_CONSUMER_ID, checkpoint: "contract", detail: "   ", staff: cr })).toThrow(/evidence reference/);
  });

  // -----------------------------------------------------------------
  // S6-30 — full audit-trail export
  // -----------------------------------------------------------------

  it("S6-30 — the export includes findings, confirmations, consents, and notifications", async () => {
    await buildScenario();
    const exported = exportConsumerAuditTrail(SCENARIO_CONSUMER_ID, cr);
    const parsed = JSON.parse(exported) as {
      entries: unknown[];
      findings: { findingId: string }[];
      confirmations: { findingId: string }[];
      consents: { scope: string }[];
      notifications: { event: string }[];
    };
    expect(parsed.entries.length).toBeGreaterThan(0);
    expect(parsed.findings.length).toBeGreaterThan(0);
    expect(parsed.findings.every((f) => f.findingId)).toBe(true);
    expect(parsed.confirmations.length).toBeGreaterThan(0);
    expect(parsed.consents.length).toBeGreaterThan(0);
    expect(parsed.consents.some((c) => c.scope === "mailing_dispute_package")).toBe(true);
    expect(parsed.notifications.length).toBeGreaterThan(0);
    expect(exported).not.toMatch(/123-45-6789/);
  });

  // -----------------------------------------------------------------
  // S6-32 — agency verification history
  // -----------------------------------------------------------------

  it("S6-32 — an agency verification event is recorded with date, source, verifier, and outcome, and shown in the admin view", () => {
    const view0 = buildAdminView();
    expect(view0.agencies.every((a) => a.verificationHistory.length === 0)).toBe(true);
    const event = recordAgencyVerificationEvent(
      {
        agencyId: "chexsystems",
        date: "2026-11-19",
        source: "https://www.chexsystems.com/",
        outcome: "verified",
        fields: ["freezePortal"],
      },
      adm,
    );
    expect(event.verifierId).toBe("staff-adm-1");
    expect(listAgencyVerificationHistory("chexsystems")).toHaveLength(1);
    const view = buildAdminView();
    const chex = view.agencies.find((a) => a.id === "chexsystems")!;
    expect(chex.verificationHistory).toHaveLength(1);
    expect(chex.verificationHistory[0]).toEqual({
      date: "2026-11-19",
      source: "https://www.chexsystems.com/",
      verifierId: "staff-adm-1",
      outcome: "verified",
      fields: ["freezePortal"],
    });
    // No source, no record; a compliance reviewer cannot record one.
    expect(() =>
      recordAgencyVerificationEvent({ agencyId: "chexsystems", date: "2026-11-19", source: "  ", outcome: "verified", fields: ["freezePortal"] }, adm),
    ).toThrow(/needs its source/);
    expect(() =>
      recordAgencyVerificationEvent({ agencyId: "chexsystems", date: "2026-11-19", source: "https://www.chexsystems.com/", outcome: "verified", fields: ["freezePortal"] }, cr),
    ).toThrow(/may not administer/);
  });

  // -----------------------------------------------------------------
  // S6-33 — admin-editable walkthrough with verification dates
  // -----------------------------------------------------------------

  it("S6-33 — the admin view carries the Tier 4 walkthrough with a recorded last-verified date per step, and an admin can edit one", () => {
    const view = buildAdminView();
    expect(view.walkthroughSteps).toHaveLength(6);
    expect(view.walkthroughSteps.every((s) => s.lastVerified === "2026-11-19")).toBe(true);
    expect(view.walkthroughSteps[0].title).toMatch(/official site/);
    const edited = editWalkthroughStep(0, { title: "Go to the official site (updated)" }, adm);
    expect(edited.verified).toBe(false);
    expect(edited.lastVerified).toBeNull();
    const verified = editWalkthroughStep(0, { lastVerified: "2026-11-19", verificationSource: "https://www.annualcreditreport.com/" }, adm);
    expect(verified.verified).toBe(true);
    expect(verified.lastVerified).toBe("2026-11-19");
    expect(() => editWalkthroughStep(0, { title: "x" }, cr)).toThrow(/may not administer/);
    expect(() => editWalkthroughStep(99, { title: "x" }, adm)).toThrow(/No walkthrough step 99/);
  });

  // -----------------------------------------------------------------
  // S6-34 — bureau/furnisher addresses with source + verification date
  // -----------------------------------------------------------------

  it("S6-34 — bureau addresses carry source and verification date; furnisher addresses come from extraction and admin records", () => {
    expect(BUREAU_ADDRESSES.Experian.source).toBe("Master Prompt Part III §11.1");
    expect(BUREAU_ADDRESSES.Experian.verificationDate).toBeNull();
    const view = buildAdminView();
    const bureaus = view.recipientAddresses.filter((a) => a.kind === "bureau");
    expect(bureaus).toHaveLength(3);
    expect(bureaus.every((a) => a.source && a.verificationDate === null)).toBe(true);
    // Report-printed furnisher address from extraction.
    runAudit({ consumerId: "test-7", reports: [collectionReport()] });
    const fromReport = listFurnisherAddresses().find((a) => a.name === "Jordan Collections LLC");
    expect(fromReport?.address).toBe("PO Box 100, Springfield, IL 62701");
    expect(fromReport?.source).toMatch(/Report-printed/);
    expect(fromReport?.verificationDate).toBeNull();
    // An administrator records a furnisher address with its source
    // and verification date; a verification date is never invented.
    const recorded = addFurnisherAddress(
      { name: "Jordan Collections LLC", address: "PO Box 100, Springfield, IL 62701", source: "Furnisher's published dispute address", verificationDate: "2026-11-19" },
      adm,
    );
    expect(recorded.verificationDate).toBe("2026-11-19");
    const verified = verifyBureauAddress({ bureau: "Experian", verificationDate: "2026-11-19", source: "Bureau's published dispute page" }, adm);
    expect(verified.verificationDate).toBe("2026-11-19");
    expect(BUREAU_ADDRESSES.Experian.verificationDate).toBe("2026-11-19");
    expect(listRecipientAddresses().some((a) => a.kind === "furnisher" && a.verificationDate === "2026-11-19")).toBe(true);
  });

  // -----------------------------------------------------------------
  // S6-35 — notification templates are real text, VI.7-validated
  // -----------------------------------------------------------------

  it("S6-35 — all 16 templates carry real VI.7-valid text, and an invalid edit is refused", () => {
    const templates = listNotificationTemplates();
    expect(templates).toHaveLength(16);
    expect(templates.every((t) => t.valid)).toBe(true);
    expect(templates.every((t) => t.body.length > 0 && t.preview.length > 0)).toBe(true);
    expect(templates.every((t) => t.body.includes("{{"))).toBe(true);
    const view = buildAdminView();
    expect(view.notificationTemplates).toHaveLength(16);
    expect(view.notificationTemplates.every((t) => typeof t.body === "string" && t.valid)).toBe(true);
    // Two sentences is not a VI.7 template body — refused, stored text unchanged.
    expect(() =>
      updateNotificationTemplate({ eventKind: "mailed", body: "Too short. Only two sentences.", preview: "Too short.", staff: adm }),
    ).toThrow(/VI.7/);
    expect(listNotificationTemplates().find((t) => t.eventKind === "mailed")!.body).toMatch(/was mailed on/);
    const edited = updateNotificationTemplate({
      eventKind: "mailed",
      body: "Your dispute to {{recipientName}} was mailed on {{mailDate}}. The tracking number is {{trackingNumber}}. We will tell you the day it is delivered, and the response clock starts then.",
      preview: "Your dispute was mailed — tracking is in your Command Center.",
      staff: adm,
    });
    expect(edited.valid).toBe(true);
    expect(() =>
      updateNotificationTemplate({ eventKind: "mailed", body: "Your dispute was mailed. It is done. Good luck.", preview: "Mailed.", staff: cr }),
    ).toThrow(/may not administer/);
  });
});
