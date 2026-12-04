import { beforeEach, describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits } from "@/lib/audit/store";
import { answerCard } from "@/lib/documents/confirmation";
import { draftPackage, openDocument, prepareConfirmationSet, signAndSend } from "@/lib/documents/engine";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";
import { runDocumentQualityGate } from "@/lib/documents/quality";
import { clearDocumentsStore, getDocument, saveConfirmationSet, saveDocument } from "@/lib/documents/store";
import type { DisputeDocument } from "@/lib/documents/types";
import { createSession, saveResponse } from "@/lib/onboarding/store";
import { detectFlags } from "@/lib/onboarding/flags";
import { buildScenario, SCENARIO_CONSUMER_ID } from "@/lib/command-center/fixtures";
import { assembleInput } from "@/lib/command-center/assemble";
import { buildDashboard } from "@/lib/command-center/orchestrator";
import { MIGRATIONS, FORBIDDEN_MIGRATION_TOKENS } from "@/lib/foundation/migrations";
import { generateRequest, runEligibility } from "@/lib/freeze/engine";
import { FX_FREEZE_PROFILE } from "@/lib/freeze/fixtures";
import { clearFreezeStore } from "@/lib/freeze/store";
import { clearStaffStore, getDocumentReview, getStaffActivityLog, getStaffMember, getStaffSettings, setTwoPersonRelease, verifyStaffActivityLog } from "@/lib/staff/store";
import { buildQueues } from "@/lib/staff/queues";
import { buildCaseView, requestUnmask } from "@/lib/staff/cases";
import { buildReviewScreen, releaseDocument, rejectDocument } from "@/lib/staff/review";
import { buildComplianceView, exportConsumerAuditTrail } from "@/lib/staff/compliance";
import { addAuthority, buildAdminView, retireAuthority, runFixtureSuite, verifyAuthority } from "@/lib/staff/admin";
import { attemptStaffModelCall } from "@/lib/staff/model";
import {
  assertCanLeaveDocument,
  holdItem,
  markDocumentRedrafted,
  markLegalReviewRequired,
  recordCorrection,
  releaseItem,
  rejectItem,
  requestConsumerInput,
  resolveNeedsHumanTask,
} from "@/lib/staff/release";
import { assertFreezeConfirmationEvidence, assertGatePassedForApproval, assertMailingEvidence, refusePreferenceOverride } from "@/lib/staff/guards";
import { can } from "@/lib/staff/permissions";

const ENCLOSURES = { photoId: true, proofOfAddress: true };
const TRACKING = "9407110200000000000001";

const cm = getStaffMember("staff-cm-1")!;
const cr = getStaffMember("staff-cr-1")!;
const cr2 = getStaffMember("staff-cr-2")!;
const adm = getStaffMember("staff-adm-1")!;

/**
 * FX-01 run with the knowledge-dependent personal-information card
 * answered "yes" (consumer picks "Alic Morgan"), so drafting
 * produces a Doc A personal-information letter whose findingIds
 * include the one Low-confidence finding. Returns the Doc A letter
 * and the Low-confidence finding id.
 */
function fx01DocA(): { docA: DisputeDocument; lowFindingId: string } {
  clearAudits();
  clearDocumentsStore();
  const run = runAudit({ consumerId: "test-6", reports: FX_01 });
  expect(run.findings.length).toBe(4);
  const set0 = prepareConfirmationSet(run, "test-6");
  const pi = set0.cards.find((c) => c.kind === "personal_info")!;
  const set = answerCard(set0, pi.id, "yes", { pickedValue: "Alic Morgan" });
  saveConfirmationSet(set);
  const { documents } = draftPackage({
    run,
    confirmationSet: set,
    profile: SYNTHETIC_CONSUMER,
    identityEnclosures: ENCLOSURES,
  });
  const docA = documents.find((d) => d.letter === "A")!;
  expect(docA).toBeDefined();
  expect(docA.readiness).toBe("MAIL-READY");
  const low = run.findings.find((f) => f.confidence === "Low")!;
  expect(docA.findingIds).toContain(low.id);
  return { docA, lowFindingId: low.id };
}

async function signDocA(docA: DisputeDocument) {
  openDocument(docA.id);
  return signAndSend({
    documentId: docA.id,
    consumerId: "test-6",
    signatureText: "Alic Morgan",
    method: "typed",
    statementChecked: true,
    mailVia: "manual",
    trackingNumber: TRACKING,
    mailDate: "2026-11-17",
  });
}

describe("Session 6 — Staff console (Part VII)", () => {
  // The staff store is global and in-memory: clear it before every
  // test so each test's releases, holds, and legal-review outcomes
  // are its own and no test depends on run order.
  beforeEach(() => clearStaffStore());

  // -----------------------------------------------------------------
  // Exit test 31 — nothing in a review queue leaves before release
  // -----------------------------------------------------------------

  it("Exit test 31 — a Low-confidence finding blocks mailing until a staff release is logged with the reviewer's ID", async () => {
    const { docA, lowFindingId } = fx01DocA();
    // Before any release, the gate refuses — and no signature or
    // authorization is created by the refused attempt.
    expect(getDocument(docA.id)?.signature).toBeNull();
    await expect(signDocA(docA)).rejects.toThrow(/RELEASE_REQUIRED.*Low-confidence/);
    expect(getDocument(docA.id)?.signature).toBeNull();
    expect(() => assertCanLeaveDocument(docA)).toThrow(/Low-confidence finding/);

    // A case manager cannot release; only a compliance reviewer (or
    // administrator) can.
    expect(can("case_manager", "release")).toBe(false);
    expect(() => releaseItem(`finding:${lowFindingId}`, cm)).toThrow(/may not release/);

    // The release is logged with the reviewer's ID.
    const before = getStaffActivityLog().length;
    const decision = releaseItem(`finding:${lowFindingId}`, cr);
    expect(decision.decision).toBe("released");
    expect(decision.reviewerId).toBe("staff-cr-1");
    const entries = getStaffActivityLog().slice(before);
    expect(entries.some((e) => e.action === "item_released" && e.actor === "staff-cr-1")).toBe(true);
    expect(verifyStaffActivityLog()).toBe(true);

    // After the release, the same document mails.
    const result = await signDocA(docA);
    expect(result.mail.status).toBe("mailed_manual");
    expect(getDocument(docA.id)?.trackingNumber).toBe(TRACKING);
  });

  it("Exit test 31 — an ADDITIONAL LEGAL REVIEW REQUIRED outcome blocks mailing until a release clears it", async () => {
    const { docA, lowFindingId } = fx01DocA();
    markLegalReviewRequired(`finding:${lowFindingId}`, "test-6", cr, "Name variation needs counsel's read on § 1681i.");
    await expect(signDocA(docA)).rejects.toThrow(/ADDITIONAL LEGAL REVIEW REQUIRED/);
    // The release clears the outcome (clearedByDecisionId set).
    const decision = releaseItem(`finding:${lowFindingId}`, cr);
    expect(decision.decision).toBe("released");
    const result = await signDocA(docA);
    expect(result.mail.status).toBe("mailed_manual");
  });

  it("Exit test 31 — a needs_human task cannot be resolved until a staff release for the task is logged", async () => {
    const session = createSession("test-6-task");
    const flags = detectFlags({ text: "I have an active bankruptcy case.", stepId: "documents" });
    expect(flags.flags.needs_human).toBe(true);
    const saved = saveResponse(
      session,
      { stepId: "documents", text: "I have an active bankruptcy case.", quickReplies: [], skipped: false },
      session.profile,
      flags.flags,
      "Bankruptcy changes what can be disputed.",
    );
    expect(saved.caseManagerTaskCreated).toBe(true);
    const task = session.caseManagerTasks[0];
    expect(task.status).toBe("open");

    // The task appears in the real needs-human queue.
    const queues = buildQueues();
    expect(queues.needs_human.some((q) => q.itemKey === `task:${task.id}`)).toBe(true);

    // Resolution is refused until a release is logged.
    expect(() => resolveNeedsHumanTask(task.id, cm)).toThrow(/RELEASE_REQUIRED/);
    releaseItem(`task:${task.id}`, cr);
    const resolved = resolveNeedsHumanTask(task.id, cm);
    expect(resolved.taskId).toBe(task.id);
    expect(resolved.releasedBy).toBe("staff-cr-1");
    expect(session.caseManagerTasks[0].status).toBe("resolved");
    expect(buildQueues().needs_human.some((q) => q.itemKey === `task:${task.id}`)).toBe(false);
  });

  // -----------------------------------------------------------------
  // Exit test 32 — side-by-side review; rejection returns to drafting
  // -----------------------------------------------------------------

  it("Exit test 32 — the review screen shows each statement beside its source exhibit, confirmed fact, and authority", () => {
    const { docA } = fx01DocA();
    const screen = buildReviewScreen(docA.id);
    expect(screen.documentId).toBe(docA.id);
    expect(screen.letter).toBe("A");
    expect(screen.gatePassed).toBe(true);
    expect(screen.bodyLines.length).toBeGreaterThan(0);
    // One statement group per finding in the document: the reported
    // value, the conflict, and the remedy beside the exhibit; the
    // consumer-confirmed fact with its timestamp; one authority
    // statement per cited row, with its verification date.
    expect(screen.statements.length).toBeGreaterThanOrEqual(docA.findingIds.length);
    for (const findingId of docA.findingIds) {
      expect(screen.statements.some((s) => s.findingId === findingId)).toBe(true);
    }
    for (const s of screen.statements) {
      // Every statement carries the exhibit and the reported value.
      expect(s.source.exhibit).toBeTruthy();
      expect(s.source.reportedValue).toBeTruthy();
    }
    const confirmation = screen.statements.find((s) => s.kind === "confirmation")!;
    expect(confirmation).toBeDefined();
    expect(confirmation.source.confirmedFact).toBeTruthy();
    expect(confirmation.source.confirmedAt).toBeTruthy();
    const authorities = screen.statements.filter((s) => s.kind === "authority");
    expect(authorities.length).toBeGreaterThan(0);
    for (const s of authorities) {
      expect(s.source.authorityCitation).toBeTruthy();
      expect(s.source.authorityVerificationDate).toBeTruthy();
    }
  });

  it("Exit test 32 — a rejection returns the document to drafting with the reason stored, and it cannot leave until re-drafted and released", async () => {
    const { docA, lowFindingId } = fx01DocA();
    // Release the Low-confidence finding first, so the only thing
    // blocking release after the rejection is the rejection itself.
    releaseItem(`finding:${lowFindingId}`, cr);
    expect(() => rejectDocument(docA.id, cr, "")).toThrow(/reason is required/);
    const decision = rejectDocument(docA.id, cr, "Paragraph 2 names the wrong account.");
    expect(decision.decision).toBe("rejected");
    expect(decision.reason).toBe("Paragraph 2 names the wrong account.");
    // The reason is stored on the review record, and the document is
    // back in drafting.
    expect(getDocumentReview(docA.id)?.state).toBe("in_drafting");
    expect(getDocumentReview(docA.id)?.reason).toBe("Paragraph 2 names the wrong account.");
    const screen = buildReviewScreen(docA.id);
    expect(screen.reviewState).toBe("in_drafting");

    // A rejected document cannot be signed/sent or released.
    await expect(signDocA(docA)).rejects.toThrow(/returned to drafting/);
    expect(() => releaseDocument(docA.id, cr)).toThrow(/in drafting/);

    // Re-draft (recorded), then release the document — and only
    // then does it mail.
    markDocumentRedrafted(docA.id, cr2);
    const released = releaseDocument(docA.id, cr2);
    expect(released.decision).toBe("released");
    const result = await signDocA(docA);
    expect(result.mail.status).toBe("mailed_manual");
  });

  it("Exit test 32 — request consumer input creates a confirmation card for the finding", () => {
    const { lowFindingId } = fx01DocA();
    const card = requestConsumerInput(lowFindingId, cm, "Is Alic Morgan your correct legal name?", "yes");
    expect(card.findingId).toBe(lowFindingId);
    expect(card.answer).toBeNull();
    expect(card.question).toBe("Is Alic Morgan your correct legal name?");
  });

  // -----------------------------------------------------------------
  // Guards (VII.6)
  // -----------------------------------------------------------------

  it("Guards — staff cannot approve a gate-failed letter, mail without evidence, confirm a freeze without evidence, or override preferences", () => {
    const { docA } = fx01DocA();
    // Gate-failed letter: take the drafted Doc A and re-run the §14
    // gate on a body carrying an unmasked account number. The gate
    // fails, and the staff guard refuses approval and release.
    const run = runAudit({ consumerId: "test-6", reports: FX_01 });
    const tampered: DisputeDocument = { ...docA, body: `${docA.body}\nAccount number: 1234567890123.` };
    const { gate, readiness } = runDocumentQualityGate(tampered, {
      findings: run.findings,
      disputableFindingIds: new Set(docA.findingIds),
    });
    expect(gate.passed).toBe(false);
    expect(readiness).toBe("GATE-BLOCKED");
    saveDocument({ ...tampered, qualityGate: gate, readiness });
    expect(() => assertGatePassedForApproval(docA.id)).toThrow(/failed the quality gate/);
    expect(() => releaseDocument(docA.id, cr)).toThrow(/quality gate/);

    // Not mail-ready letter: draft without identity enclosures.
    clearDocumentsStore();
    const set0 = prepareConfirmationSet(run, "test-6");
    const pi = set0.cards.find((c) => c.kind === "personal_info")!;
    const set = answerCard(set0, pi.id, "yes", { pickedValue: "Alic Morgan" });
    saveConfirmationSet(set);
    const { documents } = draftPackage({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: { photoId: false, proofOfAddress: false },
    });
    const draft = documents.find((d) => d.letter === "A")!;
    expect(draft.readiness).toBe("DRAFT — NOT MAIL-READY: identity enclosures outstanding");
    expect(() => releaseDocument(draft.id, cr)).toThrow(/not mail-ready/);

    // Mailed without evidence is refused.
    expect(() => assertMailingEvidence(docA.id, null, null)).toThrow(/without mailing evidence/);
    expect(() => assertMailingEvidence(docA.id, TRACKING, null)).toThrow(/without mailing evidence/);

    // Freeze confirmed without official evidence is refused: an
    // unconfirmed freeze request has no stored confirmation.
    clearFreezeStore();
    const assessment = runEligibility({ consumerId: "test-6", agencyId: "experian" });
    expect(assessment.outcome).toBe("STATUTORY FREEZE RIGHT VERIFIED");
    const generated = generateRequest({
      consumerId: "test-6",
      agencyId: "experian",
      template: "A",
      profile: { ...FX_FREEZE_PROFILE, consumerId: "test-6", timingNoticeAcknowledged: true },
      assessmentId: assessment.id,
      consumerProvidedDestination: "https://www.experian.com/freeze (consumer-verified)",
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) throw new Error("freeze request generation failed in test setup");
    expect(() => assertFreezeConfirmationEvidence(generated.request.id)).toThrow(/no stored confirmation/);

    // A consumer's consent / notification preferences cannot be overridden.
    expect(() => refusePreferenceOverride(cm, "test-6", "text consent")).toThrow(/cannot override/);
  });

  it("Guards — permissions: case manager cannot release, reject, or unmask; consumer and AI agent have no console access", () => {
    expect(can("case_manager", "release")).toBe(false);
    expect(can("case_manager", "reject")).toBe(false);
    expect(can("case_manager", "unmask")).toBe(false);
    expect(can("case_manager", "view_queues")).toBe(true);
    expect(can("case_manager", "assign")).toBe(true);
    expect(can("compliance_reviewer", "release")).toBe(true);
    expect(can("compliance_reviewer", "unmask")).toBe(true);
    expect(can("administrator", "administer")).toBe(true);
    expect(can("consumer", "view_queues")).toBe(false);
    expect(can("ai_agent", "view_queues")).toBe(false);
    expect(() => rejectItem("finding:x", cm, "no")).toThrow(/may not reject/);
  });

  it("Guards — two-person release: on by default, a reviewer cannot release their own correction", () => {
    // Two-person release is ON by default (D-S2, P1-8): the reviewer
    // who recorded the correction is refused, and a second reviewer
    // may release the document after re-draft.
    expect(getStaffSettings().twoPersonReleaseEnabled).toBe(true);
    const { docA, lowFindingId } = fx01DocA();
    recordCorrection(`document:${docA.id}`, cr2, { findingId: lowFindingId, target: "finding", field: "detail", value: "Corrected: the reported value matches the exhibit." });
    markDocumentRedrafted(docA.id, cr);
    expect(() => releaseItem(`document:${docA.id}`, cr2)).toThrow(/Two-person release/);
    const decision = releaseItem(`document:${docA.id}`, cr);
    expect(decision.decision).toBe("released");

    // An administrator may deliberately disable it: then the same
    // reviewer who recorded the correction may release.
    setTwoPersonRelease(false, adm.id);
    const { docA: docA2, lowFindingId: lowFindingId2 } = fx01DocA();
    recordCorrection(`document:${docA2.id}`, cr, { findingId: lowFindingId2, target: "finding", field: "detail", value: "Corrected: the reported value matches the exhibit." });
    markDocumentRedrafted(docA2.id, cr2);
    const releasedOff = releaseItem(`document:${docA2.id}`, cr);
    expect(releasedOff.decision).toBe("released");
    setTwoPersonRelease(true, adm.id);
  });

  it("Guards — unmasking is logged and role-restricted; the case view is masked by default", async () => {
    const scenario = await buildScenario();
    const view = buildCaseView(SCENARIO_CONSUMER_ID, cr);
    expect(view.consumerId).toBe(SCENARIO_CONSUMER_ID);
    // Masked: last four only, no full SSN anywhere.
    expect(view.ssnLastFourMasked).toMatch(/•••-••-\d{4}/);
    expect(JSON.stringify(view)).not.toMatch(/123-45-6789/);
    expect(view.fullIdentifiersAvailable).toBe(false);
    expect(view.accountCards.length).toBeGreaterThan(0);
    expect(view.documents.length).toBeGreaterThan(0);
    expect(view.freezes.length).toBeGreaterThan(0);

    // Case manager cannot unmask; a compliance reviewer can, and the
    // event is logged with the reason. Full identifiers are
    // vault-only, so the unmask returns the masked view with a note.
    expect(() => requestUnmask(SCENARIO_CONSUMER_ID, cm, "Need to verify identity.")).toThrow(/may not unmask/);
    const before = getStaffActivityLog().length;
    const result = requestUnmask(SCENARIO_CONSUMER_ID, cr, "Verifying identity against the exhibit.");
    expect(result.masked.consumerId).toBe(SCENARIO_CONSUMER_ID);
    expect(result.note).toMatch(/vault/);
    expect(getStaffActivityLog().slice(before).some((e) => e.action === "unmask_requested" && e.actor === "staff-cr-1")).toBe(true);
    expect(verifyStaffActivityLog()).toBe(true);
    void scenario;
  });

  // -----------------------------------------------------------------
  // Queues, compliance, admin, model
  // -----------------------------------------------------------------

  it("Queues — all seven queues are built from real stored state, with age, SLA, goal, and deadline", async () => {
    await buildScenario();
    const queues = buildQueues();
    expect(Object.keys(queues).sort()).toEqual([
      "escalation_ready",
      "freeze_manual_actions",
      "needs_human",
      "red_flags",
      "responses_to_audit",
      "review_before_release",
      "stuck_consumers",
    ]);
    // The scenario's Low-confidence finding is in review-before-release.
    expect(queues.review_before_release.length).toBeGreaterThan(0);
    const low = queues.review_before_release.find((q) => q.itemType === "finding");
    expect(low).toBeDefined();
    expect(low!.gate).toMatch(/Low-confidence/);
    expect(typeof low!.ageHours).toBe("number");
    expect(low!.slaDueAt).toBeTruthy();
    expect(low!.consumerGoal).toBe("Buy a home");
    expect(low!.consumerDeadline).toBe("1_3_months");
    // The two mailed Doc D letters are not in review-before-release.
    expect(queues.review_before_release.every((q) => q.itemType !== "document" || q.detail !== "mailed")).toBe(true);
  });

  it("Compliance — gate failures, retired-claims hits, § 1022.43, CROA, consent defects, and a masked export", async () => {
    await buildScenario();
    const view = buildComplianceView();
    expect(view.gateFailuresByType).toBeDefined();
    expect(view.retiredClaimsHits).toBeDefined();
    expect(Array.isArray(view.furnisherChecks)).toBe(true);
    // CROA checkpoints are honestly "not_recorded": no CROA record
    // exists locally, and none is invented.
    expect(view.croaCheckpoints.every((c) => c.status === "not_recorded")).toBe(true);
    expect(view.consentDefects).toBeDefined();
    expect(view.notificationLog.length).toBeGreaterThan(0);
    expect(view.notificationLog.every((n) => typeof n.consentBasis === "string" && n.consentBasis.length > 0)).toBe(true);

    const exported = exportConsumerAuditTrail(SCENARIO_CONSUMER_ID, cr);
    const parsed = JSON.parse(exported) as { consumerId: string; entries: unknown[] };
    expect(parsed.consumerId).toBe(SCENARIO_CONSUMER_ID);
    expect(parsed.entries.length).toBeGreaterThan(0);
    expect(exported).not.toMatch(/123-45-6789/);
  });

  it("Admin — authority add/verify/retire, roles matrix, fixture runner", () => {
    const view = buildAdminView();
    expect(view.authorities.length).toBeGreaterThan(0);
    expect(view.agencies.length).toBe(18);
    expect(view.roles.some((r) => r.role === "consumer" && r.consoleAccess === false)).toBe(true);
    expect(view.fixtureRunAvailable).toBe(true);

    const added = addAuthority(
      {
        id: "fcra-test-1681x",
        kind: "statute",
        citation: "15 U.S.C. § 1681x (test row)",
        substance: "Test-only authority row added by the Session 6 test.",
        binds: "nationwide CRAs",
        source: "Session 6 test",
      },
      adm,
    );
    expect(added.verified).toBe(false);
    // Verification is an administration action (VII.5).
    const verified = verifyAuthority("fcra-test-1681x", adm, "2026-11-17");
    expect(verified.verified).toBe(true);
    expect(verified.verificationDate).toBe("2026-11-17");
    const retired = retireAuthority("fcra-test-1681x", adm, "Test row no longer needed.");
    expect(retired.verified).toBe(false);
    expect(() => addAuthority({ id: "x", kind: "statute", citation: "y", substance: "z", binds: "b", source: "s" }, cm)).toThrow(/may not administer/);

    const run = runFixtureSuite(true);
    expect(run.manifests).toBe(16);
    expect(run.results.length).toBe(16);
    // The placeholder manifests report audit as NOT_RUN (Session 7
    // runner fix: the reason now names the missing reviewer-written
    // manifest, not the stale "audit engine not built" label).
    // Running without reviewer confirmation reports the same honest
    // NOT_RUN, not a score.
    expect(run.results.every((r) => r.audit.startsWith("NOT_RUN"))).toBe(true);
    const unconfirmed = runFixtureSuite(false);
    expect(unconfirmed.manifests).toBe(16);
    expect(unconfirmed.results.every((r) => r.audit.startsWith("NOT_RUN"))).toBe(true);
  });

  it("Model — the single server-side model-call site refuses while Anthropic is NOT_CONFIGURED", () => {
    const result = attemptStaffModelCall("summarize_case");
    expect(result.status).toBe("NOT_CONFIGURED");
    expect(result.modelCalls).toBe(0);
  });

  it("Migration 0007 — additive only, and the log holds 12 migrations", () => {
    const sql = fs
      .readFileSync(path.resolve(__dirname, "../supabase/migrations/0007_session6_staff.sql"), "utf-8")
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n")
      .toUpperCase();
    for (const token of FORBIDDEN_MIGRATION_TOKENS) {
      expect(sql).not.toContain(token);
    }
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS STAFF_MEMBERS");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS STAFF_ASSIGNMENTS");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS STAFF_UNMASK_EVENTS");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS STAFF_LEGAL_REVIEW_OUTCOMES");
    // Tier 1 adds migrations 0009 (consent scope CHECK + RLS policies)
    // and 0010 (legal seed), the extraction fix adds 0011
    // (staff_release_settings created_at), and page-audit fix B adds
    // 0012 (app_id on the three repository-written tables 0008 missed),
    // and the mirror-error class fix adds 0013 (created_at on the
    // three hydrated tables 0001/0004/0007 missed), and P2-6 adds
    // 0014 (vault_secrets durable ciphertext), and Forced Phase 1
    // (f) adds 0016 (legal_approvals), so the log now holds 15.
    expect(MIGRATIONS.length).toBe(17); // + 0019 (Clarity Credit Pros: MyFreeScoreNow report pulls)
    expect(MIGRATIONS.every((m) => m.additive)).toBe(true);
  });

  // -----------------------------------------------------------------
  // Regressions — prior exit tests still pass
  // -----------------------------------------------------------------

  it("Regression — tests 19/20: migrations additive, staff route exists", () => {
    expect(MIGRATIONS.every((m) => m.additive)).toBe(true);
    expect(fs.existsSync(path.resolve(__dirname, "../app/staff/page.tsx"))).toBe(true);
    expect(fs.existsSync(path.resolve(__dirname, "../app/api/staff/queues/route.ts"))).toBe(true);
  });

  it("Regression — tests 1, 2, 3, 4, 24, 25: FX-01 audit still finds 4 findings with legal mapping and permanent IDs", () => {
    clearAudits();
    const run = runAudit({ consumerId: "test-6-reg", reports: FX_01 });
    expect(run.auditLabel).toBe("full");
    expect(run.findings.length).toBe(4);
    expect(run.findings.every((f) => f.id.startsWith("F-"))).toBe(true);
    expect(run.findings.every((f) => f.authorityIds.length > 0)).toBe(true);
    // 3 accounts on each of 3 bureau reports = 9 extracted rows,
    // 3 distinct creditors.
    expect(run.accounts.length).toBe(9);
    expect(new Set(run.accounts.map((a) => a.creditor)).size).toBe(3);
  });

  it("Regression — tests 16, 17, 18, 21, 22, 23: onboarding session saves and flags still raise a real task", () => {
    const session = createSession("test-6-reg-onb");
    expect(session.currentStep).toBe("welcome");
    const flags = detectFlags({ text: "I am being sued and have a court date.", stepId: "goals" });
    expect(flags.flags.active_lawsuit).toBe(true);
    expect(flags.flags.needs_human).toBe(true);
  });

  it("Regression — tests 5, 6, 7, 8, 9, 10, 26, 27: drafting, gate, and manual sign-send still work after a release", async () => {
    const { docA, lowFindingId } = fx01DocA();
    releaseItem(`finding:${lowFindingId}`, cr);
    const result = await signDocA(docA);
    expect(result.mail.status).toBe("mailed_manual");
    expect(result.signature).toBeDefined();
    expect(result.authorization).toBeDefined();
  });

  it("Regression — tests 11, 12, 13, 14, 15: freeze requests and evidence still aggregate from stored state", async () => {
    const scenario = await buildScenario();
    const view = buildCaseView(SCENARIO_CONSUMER_ID, cr);
    expect(view.freezes.length).toBeGreaterThan(0);
    expect(view.freezes.some((f) => f.evidence !== null)).toBe(true);
    expect(view.accountCards.length).toBeGreaterThan(0);
    expect(view.documents.length).toBeGreaterThan(0);
    void scenario;
  });

  it("Regression — tests 28, 29, 30: Command Center still aggregates real stored state", async () => {
    await buildScenario();
    const dashboard = buildDashboard(assembleInput(SCENARIO_CONSUMER_ID));
    const findingsTotal = Object.values(dashboard.enforcement.findingsBySeverity).reduce((a, b) => a + b, 0);
    expect(findingsTotal).toBe(4);
    // Items examined is the reconciled count (chain fix round 2):
    // distinct report items — 3 accounts + 1 inquiry + 0 public
    // records = 4 — from the stored executive summary, not the old
    // per-field run.items count (319: every account field was an
    // "item", so the Command Center and the audit disagreed).
    expect(dashboard.enforcement.itemsExamined).toBe(4);
    expect(dashboard.enforcement.documentsReady).toBeGreaterThanOrEqual(0);
    expect(dashboard.nextAction.state).toBeGreaterThanOrEqual(1);
    expect(dashboard.nextAction.state).toBeLessThanOrEqual(8);
  });

  it("Regression — hold: a held document cannot leave until released, and a release clears the hold", () => {
    const { docA, lowFindingId } = fx01DocA();
    holdItem(`document:${docA.id}`, cr, "Waiting on counsel.");
    expect(() => assertCanLeaveDocument(docA)).toThrow(/on hold/);
    releaseItem(`document:${docA.id}`, cr);
    // The hold is cleared; the Low-confidence finding still blocks
    // until it is released too.
    expect(() => assertCanLeaveDocument(docA)).toThrow(/Low-confidence/);
    releaseItem(`finding:${lowFindingId}`, cr);
    expect(() => assertCanLeaveDocument(docA)).not.toThrow();
  });
});
