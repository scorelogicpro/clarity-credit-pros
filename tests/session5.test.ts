import { describe, it, expect, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { FX_01 } from "@/lib/audit/fixtures";
import { runAudit } from "@/lib/audit/engine";
import { clearAudits, getAudit } from "@/lib/audit/store";
import { examinedItemsCount } from "@/lib/audit/types";
import {
  answerConfirmation,
  draftPackage,
  openDocument,
  prepareConfirmationSet,
  recordResponse,
  signAndSend,
} from "@/lib/documents/engine";
import { clearDocumentsStore, getConfirmationSet, getTrackingLog, saveTrackingLog } from "@/lib/documents/store";
import { updateTrackingRow } from "@/lib/documents/tracking";
import type { ConsumerProfile } from "@/lib/documents/types";
import {
  approveAndSubmitRequest,
  generateRequest,
  runEligibility,
  saveProfile,
  verifyFreeze,
} from "@/lib/freeze/engine";
import { clearFreezeStore, getFreezeRequest, saveFreezeRequest } from "@/lib/freeze/store";
import { transitionFreezeStatus } from "@/lib/freeze/verification";
import { __clearStoreForTests, createSession } from "@/lib/onboarding/store";
import { assembleInput, recordMailReceived, registerSession } from "@/lib/command-center/assemble";
import { buildDashboard, selectNextAction } from "@/lib/command-center/orchestrator";
import {
  buildDeadlineReminder,
  fireEventNotification,
  validateNotificationContent,
} from "@/lib/command-center/notifications";
import {
  getOrDefaultPreferences,
  grantTextConsent,
  handleStopReply,
  updatePreferences,
} from "@/lib/command-center/preferences";
import { clearCommandCenterStore, listNotifications } from "@/lib/command-center/store";
import { buildScenario, SCENARIO_CONSUMER_ID } from "@/lib/command-center/fixtures";
import { FORBIDDEN_MIGRATION_TOKENS, MIGRATIONS } from "@/lib/foundation/migrations";

/** Midday in the consumer's time zone, outside quiet hours (21:00–08:00). */
const MIDDAY = new Date("2026-11-17T15:00:00Z");

const PROFILE: ConsumerProfile = {
  legalName: "Alex Morgan",
  street: "100 Example Way",
  city: "Springfield",
  state: "IL",
  zip: "62701",
  phone: "555-010-1234",
  email: "alex.morgan@example.test",
  dateOfBirth: "1985-04-12",
  ssnLastFour: "1234",
};

function freezeProfile(consumerId: string) {
  return {
    consumerId,
    legalFirstName: "Alex",
    legalLastName: "Morgan",
    middleName: "J",
    previousNames: ["Alex J. Rivera"],
    currentAddress: "100 Example Way, Springfield, IL 62701",
    previousAddresses: ["200 Old Road, Springfield, IL 62701"],
    dateOfBirth: "1985-04-12",
    email: "alex.morgan@example.test",
    telephone: "555-010-1234",
    stateOfResidence: "IL",
    identityTheftOccurred: true,
    ftcIdentityTheftReport: true,
    policeReport: false,
    selectedAgencyIds: ["experian", "equifax", "transunion", "chexsystems", "sagestream"],
    reusedFields: ["legalFirstName", "legalLastName", "currentAddress", "dateOfBirth", "email", "telephone"],
    pendingApplication: true,
    timingNoticeAcknowledged: true,
    goalCategory: "home",
    ssnLastFour: "1234",
    prepareAuthorized: true,
    submitAuthorized: true,
    prepareAuthorizationId: null,
    submitAuthorizationId: null,
  };
}

function freshSession(consumerId: string) {
  const session = createSession(consumerId);
  session.profile = {
    ...session.profile,
    goal_category: "home",
    goal_summary: "Buy a home",
    target_timeline: "1_3_months",
    documents_ready: ["photo_id", "proof_of_address", "credit_reports"],
    problem_types: ["late_payments", "collections"],
    update_preference: "text",
    experience_level: "first_timer",
    sentiment: "motivated",
    notes_for_team: "",
  };
  session.uploadSlots = session.uploadSlots.map((slot) => ({
    ...slot,
    status: "uploaded",
    fileName: `FX-01-${slot.bureau}.pdf`,
    reportDate: "2026-10-01",
    pageCount: 4,
  }));
  // A completed session has its identity documents in hand: both
  // uploads are recorded, so state 6 (uploads-only, D-C1) does not
  // fire for this fixture. Tests that need "nothing uploaded" clear
  // identityImages explicitly.
  session.identityImages = {
    photoId: { s3Key: `identity/${consumerId}/photo-id-license.jpg`, fileName: "license.jpg" },
    proofOfAddress: { s3Key: `identity/${consumerId}/proof-of-address-bill.jpg`, fileName: "bill.jpg" },
  };
  session.currentStep = "complete";
  session.completed = true;
  registerSession(consumerId, session.id);
  return session;
}

function dashboardFor(consumerId: string) {
  return buildDashboard(assembleInput(consumerId));
}

function answerAllFindingCards(setId: string) {
  // Answer every card that is not a personal-information card.
  const set = getConfirmationSet(setId);
  if (!set) throw new Error(`No confirmation set ${setId}.`);
  for (const card of set.cards) {
    if (card.answer === null && card.kind !== "personal_info" && (card.disputesIf === "yes" || card.disputesIf === "no")) {
      answerConfirmation(setId, card.id, card.disputesIf);
    }
  }
}

beforeEach(() => {
  clearAudits();
  clearDocumentsStore();
  clearFreezeStore();
  __clearStoreForTests();
  clearCommandCenterStore();
});

describe("Exit test 28 — one primary action, VI.5 priority order", () => {
  it("state 9: nothing required says so plainly and names no invented date", () => {
    // A completed session with all reports and identity documents in
    // hand, and nothing else open: reports are not missing, so state 7
    // does not fire.
    freshSession("c-up-to-date");
    const action = selectNextAction(assembleInput("c-up-to-date"));
    expect(action.state).toBe(9);
    expect(action.title).toMatch(/up to date/i);
    expect(action.whatToDo).toMatch(/Nothing needs you right now/);
    expect(action.nextDate).toBeNull();
  });

  it("state 7 fires for a consumer who has not started at all", () => {
    // No session, no reports: the next action is to upload them.
    const action = selectNextAction(assembleInput("no-such-consumer"));
    expect(action.state).toBe(7);
    expect(action.href).toBe("/onboarding");
  });

  it("state 7: a missing report is the next action when nothing higher fires", () => {
    const session = freshSession("c-missing-report");
    session.uploadSlots = session.uploadSlots.map((slot, i) =>
      i === 2 ? { ...slot, status: "empty", fileName: null, reportDate: null, pageCount: null } : slot,
    );
    const action = selectNextAction(assembleInput("c-missing-report"));
    expect(action.state).toBe(7);
    expect(action.href).toBe("/onboarding");
  });

  it("state 6: missing identity documents are the next action", () => {
    const session = freshSession("c-missing-docs");
    session.profile.documents_ready = ["credit_reports"];
    // Nothing uploaded: the legacy self-report alone must not
    // satisfy state 6 (D-C1, P1-6) — clear the fixture's uploads.
    session.identityImages = { photoId: null, proofOfAddress: null };
    const action = selectNextAction(assembleInput("c-missing-docs"));
    expect(action.state).toBe(6);
    expect(action.whatToDo).toMatch(/photo ID|proof of address/);
    expect(action.whatToDo).not.toMatch(/_/);
  });

  it("state 5: a freeze request awaiting the consumer's approval is the next action (VI.5 — an approval is state 5, F-S5-10)", () => {
    const consumerId = "c-freeze-approval";
    // Reports must be in hand first: state 7 (reports missing) is
    // higher in the VI.5 order than state 5.
    freshSession(consumerId);
    saveProfile(freezeProfile(consumerId));
    const assessment = runEligibility({ consumerId, agencyId: "experian" });
    const generated = generateRequest({
      consumerId,
      agencyId: "experian",
      template: "A",
      profile: freezeProfile(consumerId),
      assessmentId: assessment.id,
      consumerProvidedDestination: "Experian online freeze portal",
    });
    expect(generated.ok).toBe(true);
    const action = selectNextAction(assembleInput(consumerId));
    expect(action.state).toBe(5);
    expect(action.title).toMatch(/approval/i);
    expect(action.href).toBe("/freeze");
  });

  it("state 5: a freeze step requiring the consumer beats reports and approvals", () => {
    const consumerId = "c-freeze-manual";
    saveProfile(freezeProfile(consumerId));
    const assessment = runEligibility({ consumerId, agencyId: "experian" });
    const generated = generateRequest({
      consumerId,
      agencyId: "experian",
      template: "A",
      profile: freezeProfile(consumerId),
      assessmentId: assessment.id,
      consumerProvidedDestination: "Experian online freeze portal",
    });
    if (!generated.ok || !generated.request) throw new Error("Freeze request should generate.");
    const submitted = approveAndSubmitRequest({
      requestId: generated.request.id,
      consumerId,
      channel: "consumer-action",
      authorizations: [
        {
          id: "auth-1",
          consumerId,
          scope: "external_submission",
          granted: true,
          grantedAt: new Date().toISOString(),
          revokedAt: null,
          destination: "Experian online freeze portal",
          documentIds: [generated.request.id],
        },
      ],
    });
    expect(submitted.ok).toBe(true);
    // The agency asks for identity verification: a real stored
    // transition (SUBMITTED -> MANUAL_ACTION_REQUIRED is allowed).
    const transition = transitionFreezeStatus("SUBMITTED", "MANUAL_ACTION_REQUIRED");
    expect(transition.ok).toBe(true);
    const request = getFreezeRequest(generated.request.id);
    if (!request) throw new Error("Freeze request missing.");
    saveFreezeRequest({ ...request, status: "MANUAL_ACTION_REQUIRED", module9Stage: "IDENTITY VERIFICATION REQUIRED" });
    const action = selectNextAction(assembleInput(consumerId));
    expect(action.state).toBe(5);
    expect(action.href).toBe("/freeze");
  });

  it("state 4: a confirmation card waiting is the next action", () => {
    const consumerId = "c-confirm-waiting";
    freshSession(consumerId);
    const run = runAudit({ consumerId, reports: FX_01, goalSummary: "Buy a home" });
    prepareConfirmationSet(run, consumerId);
    const action = selectNextAction(assembleInput(consumerId));
    expect(action.state).toBe(4);
    expect(action.href).toBe("/documents");
  });

  it("state 3: a package ready to sign is the next action", () => {
    const consumerId = "c-package-ready";
    freshSession(consumerId);
    const run = runAudit({ consumerId, reports: FX_01, goalSummary: "Buy a home" });
    const set = prepareConfirmationSet(run, consumerId);
    answerAllFindingCards(set.id);
    const { documents } = draftPackage({
      run,
      confirmationSet: set,
      profile: PROFILE,
      identityEnclosures: { photoId: true, proofOfAddress: true },
    });
    expect(documents.length).toBeGreaterThan(0);
    const action = selectNextAction(assembleInput(consumerId));
    expect(action.state).toBe(3);
    expect(action.href).toBe("/documents");
  });

  it("state 2: mail received in the post is the next action", () => {
    recordMailReceived({ consumerId: "c-got-mail", bureau: "Experian", description: "Letter from the bureau." });
    const action = selectNextAction(assembleInput("c-got-mail"));
    expect(action.state).toBe(2);
    expect(action.href).toBe("/documents");
  });

  it("state 1: a case-team request beats everything else", () => {
    const session = freshSession("c-case-team");
    session.caseManagerTasks.push({
      id: "task-1",
      sessionId: session.id,
      reason: "The case team needs a decision from you.",
      raisedAtStep: "goals",
      detail: "Please confirm whether to include the old store card.",
      createdAt: new Date().toISOString(),
      status: "open",
    });
    // Add a lower-priority state too: a missing report.
    session.uploadSlots = session.uploadSlots.map((slot, i) =>
      i === 0 ? { ...slot, status: "empty", fileName: null, reportDate: null, pageCount: null } : slot,
    );
    const action = selectNextAction(assembleInput("c-case-team"));
    expect(action.state).toBe(1);
    expect(action.title).toMatch(/case team/i);
  });

  it("priority order: package-ready beats confirmation-waiting; completing it replaces it with the next", async () => {
    const consumerId = "c-order";
    freshSession(consumerId);
    const run = runAudit({ consumerId, reports: FX_01, goalSummary: "Buy a home" });
    const set = prepareConfirmationSet(run, consumerId);
    // Leave the personal-information card waiting, answer the rest.
    answerAllFindingCards(set.id);
    const { documents } = draftPackage({
      run,
      confirmationSet: set,
      profile: PROFILE,
      identityEnclosures: { photoId: true, proofOfAddress: true },
    });
    expect(documents.length).toBeGreaterThan(0);
    expect(selectNextAction(assembleInput(consumerId)).state).toBe(3);
    // Sign and mail every drafted document: the package-ready state
    // clears and the waiting confirmation card becomes primary.
    for (const doc of documents) {
      openDocument(doc.id);
      const result = await signAndSend({
        documentId: doc.id,
        consumerId,
        signatureText: "Alex Morgan",
        method: "typed",
        statementChecked: true,
        mailVia: "manual",
        trackingNumber: `940711020000000000000${documents.indexOf(doc) + 1}`,
        mailDate: "2026-11-10",
      });
      expect(result.mail.status).toBe("mailed_manual");
    }
    const after = selectNextAction(assembleInput(consumerId));
    expect(after.state).toBe(4);
    expect(after.title).toMatch(/quick question/i);
  });

  it("state 9 next date: the earliest upcoming date across tracks, or plainly none", () => {
    freshSession("c-up-to-date-2");
    const action = selectNextAction(assembleInput("c-up-to-date-2"));
    expect(action.state).toBe(9);
    expect(action.nextDate).toBeNull();
    expect(action.whatToDo).toMatch(/no dates are scheduled/i);
  });
});

describe("Exit test 29 — notifications fire once, from real events only", () => {
  it("each notification fires once per event: firing twice returns the first record", async () => {
    const scenario = await buildScenario();
    const prefs = getOrDefaultPreferences(SCENARIO_CONSUMER_ID, "text");
    const first = await fireEventNotification({
      consumerId: SCENARIO_CONSUMER_ID,
      event: "audit_complete",
      triggerRecord: scenario.auditRunId,
      prefs,
      now: MIDDAY,
    });
    expect(first.ok).toBe(true);
    expect(first.deduplicated).toBe(true);
    expect(listNotifications(SCENARIO_CONSUMER_ID).length).toBe(scenario.notificationsFired.length);
  });

  it("a notification is refused when the stored evidence does not show the event happened", async () => {
    const consumerId = "c-no-event";
    freshSession(consumerId);
    const prefs = getOrDefaultPreferences(consumerId, "text");
    const result = await fireEventNotification({
      consumerId,
      event: "audit_complete",
      triggerRecord: "no-such-run",
      prefs,
      now: MIDDAY,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/No audit run/);
    expect(listNotifications(consumerId).length).toBe(0);
  });

  it("the validator rejects an SSN, a supplied account number, and an outcome promise", () => {
    const base = { preview: "Your audit is complete." };
    expect(
      validateNotificationContent({ ...base, body: "Your audit is complete. Your SSN 123-45-6789 was checked. See the details." }),
    ).toEqual({ ok: false, failures: expect.arrayContaining([expect.stringMatching(/Social Security number/)]) });
    expect(
      validateNotificationContent({
        ...base,
        body: "Your audit is complete. Account 123456789012 was reviewed. See the details.",
        forbiddenValues: ["123456789012"],
      }),
    ).toEqual({ ok: false, failures: expect.arrayContaining([expect.stringMatching(/forbidden identifier/)]) });
    expect(
      validateNotificationContent({ ...base, body: "Your audit is complete. We guarantee your account will be deleted. See the details." }),
    ).toEqual({ ok: false, failures: expect.arrayContaining([expect.stringMatching(/banned phrase: "guarantee"/)]) });
    expect(
      validateNotificationContent({
        ...base,
        body: "Your audit is complete. 4 findings across 3 accounts need review. Open your Command Center to see them.",
        preview: "Your audit is complete.",
      }),
    ).toEqual({ ok: true, failures: [] });
  });

  it("text is blocked without recorded consent, recorded as not sent with consent, and blocked after STOP", async () => {
    const consumerId = "c-text-consent";
    freshSession(consumerId);
    const run = runAudit({ consumerId, reports: FX_01, goalSummary: "Buy a home" });
    const set = prepareConfirmationSet(run, consumerId);
    answerAllFindingCards(set.id);
    const { documents } = draftPackage({
      run,
      confirmationSet: set,
      profile: PROFILE,
      identityEnclosures: { photoId: true, proofOfAddress: true },
    });
    const readyDoc = documents[0];

    // No consent yet: text is blocked, in-app delivery is recorded.
    const noConsent = await fireEventNotification({
      consumerId,
      event: "package_ready_to_sign",
      triggerRecord: readyDoc.id,
      prefs: getOrDefaultPreferences(consumerId, "text"),
      now: MIDDAY,
    });
    expect(noConsent.ok).toBe(true);
    expect(noConsent.notification?.deliveries.find((d) => d.channel === "text")?.status).toBe("blocked_no_text_consent");
    expect(noConsent.notification?.deliveries.find((d) => d.channel === "in_app")?.status).toBe("delivered_in_app");
    expect(noConsent.notification?.deliveries.some((d) => (d.status as string) === "sent")).toBe(false);

    // Consent recorded: the attempt is recorded as not sent, never "sent".
    grantTextConsent(consumerId, "command-center preferences", "text");
    const withConsent = await fireEventNotification({
      consumerId,
      event: "audit_complete",
      triggerRecord: run.id,
      prefs: getOrDefaultPreferences(consumerId, "text"),
      now: MIDDAY,
    });
    expect(withConsent.ok).toBe(true);
    expect(withConsent.notification?.deliveries.find((d) => d.channel === "text")?.status).toBe("not_sent_provider_not_configured");
    expect(withConsent.notification?.deliveries.some((d) => (d.status as string) === "sent")).toBe(false);

    // STOP: text ends immediately for the next event.
    handleStopReply(consumerId, "text");
    const afterStop = await fireEventNotification({
      consumerId,
      event: "confirmation_cards_waiting",
      triggerRecord: set.id,
      prefs: getOrDefaultPreferences(consumerId, "text"),
      now: MIDDAY,
    });
    expect(afterStop.ok).toBe(true);
    expect(afterStop.notification?.deliveries.find((d) => d.channel === "text")?.status).toBe("blocked_stop");
    expect(afterStop.notification?.deliveries.some((d) => (d.status as string) === "sent")).toBe(false);
  });

  it("no lock-screen preview names a creditor or a bureau", async () => {
    await buildScenario();
    const creditorNames = ["First Bank Card", "Auto Finance Co", "Old Store Card", "Credit Union Visa", "Store Card"];
    for (const n of listNotifications(SCENARIO_CONSUMER_ID)) {
      for (const name of creditorNames) expect(n.preview).not.toContain(name);
      for (const bureau of ["Experian", "Equifax", "TransUnion"]) expect(n.preview).not.toContain(bureau);
      expect(n.preview.split(/\s+/).length).toBeLessThanOrEqual(20);
    }
  });

  it("a channel the consumer did not choose is never used", async () => {
    const consumerId = "c-portal-only";
    const session = freshSession(consumerId);
    session.profile.update_preference = "portal";
    const run = runAudit({ consumerId, reports: FX_01, goalSummary: "Buy a home" });
    const result = await fireEventNotification({
      consumerId,
      event: "audit_complete",
      triggerRecord: run.id,
      prefs: getOrDefaultPreferences(consumerId, "portal"),
      now: MIDDAY,
    });
    expect(result.ok).toBe(true);
    expect(result.notification?.deliveries.find((d) => d.channel === "text")?.status).toBe("blocked_channel_not_chosen");
    expect(result.notification?.deliveries.find((d) => d.channel === "email")?.status).toBe("blocked_channel_not_chosen");
  });
});

describe("Exit test 30 — deadline reminders state the computed date, never noncompliance", () => {
  it("30-day deadline from the recorded receipt date", () => {
    const reminder = buildDeadlineReminder({ bureau: "Experian", receiptDate: "2026-11-14" });
    expect(reminder.deadline).toBe("2026-12-14");
    expect(reminder.body).toContain("2026-12-14");
    expect(reminder.body).toContain("30 days");
    expect(reminder.body).not.toMatch(/noncompliant|broke the law|missed the deadline/i);
  });

  it("45-day deadline where it applies (after a free annual report)", () => {
    const reminder = buildDeadlineReminder({
      bureau: "Equifax",
      receiptDate: "2026-11-14",
      afterFreeAnnualReport: true,
    });
    expect(reminder.deadline).toBe("2026-12-29");
    expect(reminder.body).toContain("45 days");
  });

  it("the validator rejects noncompliance wording", () => {
    const check = validateNotificationContent({
      body: "The bureau is noncompliant. It missed the deadline. See your Command Center for the next step.",
      preview: "A response window ended with no response recorded.",
    });
    expect(check.ok).toBe(false);
    expect(check.failures.join(" ")).toMatch(/noncomplian|missed the deadline/i);
  });

  it("a response-window-passed notification contains no noncompliance language", async () => {
    const consumerId = "c-window-passed";
    freshSession(consumerId);
    const run = runAudit({ consumerId, reports: FX_01, goalSummary: "Buy a home" });
    const set = prepareConfirmationSet(run, consumerId);
    answerAllFindingCards(set.id);
    const { documents, trackingLog } = draftPackage({
      run,
      confirmationSet: set,
      profile: PROFILE,
      identityEnclosures: { photoId: true, proofOfAddress: true },
    });
    const doc = documents[0];
    openDocument(doc.id);
    await signAndSend({
      documentId: doc.id,
      consumerId,
      signatureText: "Alex Morgan",
      method: "typed",
      statementChecked: true,
      mailVia: "manual",
      trackingNumber: "9407110200000000000001",
      mailDate: "2026-09-01",
    });
    // Re-read the stored log: signAndSend already updated the stored
    // rows to "Dispute Sent", and updating the stale draft-time log
    // object would overwrite those statuses back to "Not Started".
    const storedLog = getTrackingLog(trackingLog.id);
    if (!storedLog) throw new Error("Tracking log missing after mailing.");
    const row = storedLog.rows.find((r) => doc.findingIds.includes(r.findingId));
    if (!row) throw new Error("Tracking row missing for the mailed document.");
    const updated = updateTrackingRow(storedLog, row.findingId, {
      dateReceived: "2026-09-01",
      note: "Delivered by USPS Certified Mail. Response window opened.",
    });
    saveTrackingLog(updated);
    const log = getTrackingLog(trackingLog.id);
    if (!log) throw new Error("Tracking log missing after save.");
    // Deadline is 2026-10-01; the check runs on 2026-11-17.
    const result = await fireEventNotification({
      consumerId,
      event: "response_window_passed",
      triggerRecord: `${log.id}:${row.findingId}`,
      prefs: getOrDefaultPreferences(consumerId, "text"),
      now: MIDDAY,
    });
    expect(result.ok).toBe(true);
    expect(result.notification?.body).toContain("2026-10-01");
    expect(result.notification?.body).not.toMatch(/noncompliant|broke the law|missed the deadline|failed to respond/i);
  });
});

describe("Session 5 — dashboard counts are stored records, not placeholders", () => {
  it("the synthetic end-to-end scenario aggregates real stored state", async () => {
    const scenario = await buildScenario();
    expect(scenario.notificationsFired.length).toBe(10);
    const dashboard = dashboardFor(SCENARIO_CONSUMER_ID);
    // Items examined is ONE count, one definition (chain fix round
    // 2): distinct report items — accounts + inquiries + public
    // records — from the stored executive summary, the same number
    // the audit page shows. The old count read run.items (per-FIELD
    // extraction items: 319 here), so the Command Center and the
    // audit disagreed about one word. Scenario: 3 accounts + 1
    // inquiry + 0 public records = 4.
    const run = getAudit(scenario.auditRunId);
    expect(run).toBeTruthy();
    expect(dashboard.enforcement.itemsExamined).toBe(4);
    expect(dashboard.enforcement.itemsExamined).toBe(
      run ? examinedItemsCount(run.deliverables.executiveSummary) : -1,
    );
    expect(dashboard.enforcement.auditState).toBe("Full audit");
    const findingTotal = Object.values(dashboard.enforcement.findingsByClass).reduce((a, b) => a + b, 0);
    expect(findingTotal).toBe(4);
    expect(dashboard.enforcement.documentsReady).toBe(3);
    expect(dashboard.enforcement.packagesMailed).toBe(2);
    expect(dashboard.enforcement.responsesReceived).toBe(1);
    expect(dashboard.enforcement.correctedOrDeleted).toBe(1);
    // No next deadline: the only row with a recorded receipt date
    // (2026-11-14 → deadline 2026-12-14) is the corrected one, and
    // corrected rows are not open deadlines. The second mailed
    // document has no delivery recorded, so no deadline exists for it.
    expect(dashboard.enforcement.nextDeadline).toBeNull();
    expect(dashboard.enforcement.nextDeadlineDays).toBeNull();
    // Total agencies is the whole directory (Session 4's meaning):
    // 14 specialty agencies plus the three nationwide bureaus.
    expect(dashboard.protection.totalAgencies).toBe(18);
    expect(dashboard.protection.initialSupportedSet).toBe(15);
    expect(dashboard.protection.freezesConfirmed).toBe(1);
    expect(dashboard.protection.requestsSubmitted).toBe(1);
    expect(dashboard.protection.activeFraudAlerts).toBe(1);
    expect(dashboard.protection.completionRate).toBe(1);
    expect(dashboard.nextAction.state).toBe(3);
    expect(dashboard.cards.beingDisputed + dashboard.cards.needsYourAnswer + dashboard.cards.looksAccurate).toBe(3);
    expect(dashboard.activity.length).toBeGreaterThan(0);
  });

  it("empty state says so plainly, with zeros", () => {
    const dashboard = dashboardFor("no-such-consumer");
    expect(dashboard.enforcement.itemsExamined).toBe(0);
    expect(dashboard.enforcement.auditState).toBe("Not started");
    expect(dashboard.protection.freezesConfirmed).toBe(0);
    // No session, no reports: the honest next action is state 7
    // (upload the reports), not state 9.
    expect(dashboard.nextAction.state).toBe(7);
    expect(dashboard.emptyNotes).toContain("No report uploaded yet — the audit has not run.");
    expect(dashboard.emptyNotes).toContain("No dispute documents yet — documents are drafted after confirmation.");
    expect(dashboard.emptyNotes).toContain("No freeze requests yet.");
    expect(dashboard.emptyNotes).toContain("No tracking log yet — tracking opens when the first document is drafted.");
  });

  it("status isolation: a freeze change does not change dispute counts", async () => {
    const scenario = await buildScenario();
    const before = dashboardFor(SCENARIO_CONSUMER_ID);
    saveProfile(freezeProfile(SCENARIO_CONSUMER_ID));
    const assessment = runEligibility({ consumerId: SCENARIO_CONSUMER_ID, agencyId: "equifax" });
    const generated = generateRequest({
      consumerId: SCENARIO_CONSUMER_ID,
      agencyId: "equifax",
      template: "A",
      profile: freezeProfile(SCENARIO_CONSUMER_ID),
      assessmentId: assessment.id,
      consumerProvidedDestination: "Equifax online freeze portal",
    });
    if (!generated.ok) throw new Error(`Equifax request failed: ${generated.reason}.`);
    if (!generated.request) throw new Error("Equifax request missing.");
    const submitted = approveAndSubmitRequest({
      requestId: generated.request.id,
      consumerId: SCENARIO_CONSUMER_ID,
      channel: "consumer-action",
      authorizations: [
        {
          id: "auth-2",
          consumerId: SCENARIO_CONSUMER_ID,
          scope: "external_submission",
          granted: true,
          grantedAt: new Date().toISOString(),
          revokedAt: null,
          destination: "Equifax online freeze portal",
          documentIds: [generated.request.id],
        },
      ],
    });
    expect(submitted.ok).toBe(true);
    const after = dashboardFor(SCENARIO_CONSUMER_ID);
    expect(after.enforcement).toEqual(before.enforcement);
    expect(after.protection.requestsSubmitted).toBe(before.protection.requestsSubmitted + 1);
    expect(scenario.freezeRequestId).toBeTruthy();
  });

  it("a preference change affects future notifications only", async () => {
    const scenario = await buildScenario();
    const before = listNotifications(SCENARIO_CONSUMER_ID);
    expect(before.length).toBeGreaterThan(0);
    const first = before[0];
    // Change the channel after the notifications fired.
    const prefs = getOrDefaultPreferences(SCENARIO_CONSUMER_ID, "text");
    expect(prefs.channel).toBe("text");
    const updated = updatePreferences(SCENARIO_CONSUMER_ID, { channel: "email" }, "text");
    expect(updated.channel).toBe("email");
    const after = listNotifications(SCENARIO_CONSUMER_ID).find((n) => n.id === first.id);
    expect(after?.deliveries).toEqual(first.deliveries);
    expect(scenario.auditRunId).toBeTruthy();
  });

  it("migration 0006 is additive and extends the Session 5 tables only", () => {
    const sql = fs.readFileSync(path.resolve(__dirname, "../supabase/migrations/0006_session5_command_center.sql"), "utf-8");
    for (const token of FORBIDDEN_MIGRATION_TOKENS) expect(sql).not.toContain(token);
    expect(sql).toContain("create table if not exists notification_deliveries");
    expect(sql).toContain("create table if not exists mail_received_records");
    expect(sql).toContain("alter table notifications");
    expect(sql).toContain("alter table notification_preferences");
    expect(sql).toContain("alter table next_actions");
    const entry = MIGRATIONS.find((m) => m.version === "0006");
    expect(entry?.additive).toBe(true);
    expect(entry?.name).toBe("session5_command_center");
  });
});
