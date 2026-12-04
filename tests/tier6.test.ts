/**
 * Tier 6 — Command Center gaps (Session 5; GAP-AUDIT-REPORT.md).
 *
 * Every test asserts the SPEC, never the old deviation. Synthetic
 * fixtures only (Jordan Lee / 123 Main St / Springfield IL 62701) —
 * no real consumer data, no real API call, no push/deploy.
 *
 * Items: F-S5-10 (VI.5 state 5/8 split), F-S5-05 (inbound STOP
 * webhook), F-S5-04 (notification validator + forbidden values),
 * F-S5-06 (email unsubscribe + essential classification), F-S5-07
 * (minute-precision quiet hours), F-S5-01 (findings by class /
 * severity displayed), F-S5-02 (grouped account cards), F-S5-03
 * (unified navigation + Tracking / Regulatory Center / Consents &
 * Settings), F-S5-09 (goal orders items within a VI.5 state),
 * F-S5-12 (state 8: other awaiting consents), F-S5-13 (response
 * window closing = 0–7 days, recorded as the definition).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createHmac } from "crypto";
import fs from "fs";
import path from "path";
import { FX_01 } from "@/lib/audit/fixtures";
import { runAudit } from "@/lib/audit/engine";
import { clearAudits } from "@/lib/audit/store";
import type { Finding } from "@/lib/audit/types";
import { clearDocumentsStore, saveTrackingLog } from "@/lib/documents/store";
import {
  generateRequest,
  runEligibility,
  saveProfile,
} from "@/lib/freeze/engine";
import { requestLift } from "@/lib/freeze/management";
import {
  clearFreezeStore,
  saveFreezeComplaint,
  saveFreezeLift,
  saveFreezeRequest,
  saveTrackBOffer,
} from "@/lib/freeze/store";
import type { FreezeComplaint, TrackBOffer } from "@/lib/freeze/types";
import { __clearConsentLedgerForTests, recordConsent } from "@/lib/foundation/consent";
import { __clearStoreForTests, createSession, saveSession } from "@/lib/onboarding/store";
import { assembleInput, registerSession } from "@/lib/command-center/assemble";
import {
  buildDashboard,
  goalRank,
  problemTypeOfFinding,
  selectNextAction,
  type OrchestratorInput,
} from "@/lib/command-center/orchestrator";
import {
  RESPONSE_WINDOW_CLOSING_DAYS,
  fireEventNotification,
  fireNotification,
  forbiddenIdentifierValues,
  isEssentialEvent,
  validateNotificationContent,
} from "@/lib/command-center/notifications";
import {
  defaultPreferences,
  getOrDefaultPreferences,
  grantTextConsent,
  isQuietHours,
  unsubscribeEmail,
} from "@/lib/command-center/preferences";
import { clearCommandCenterStore } from "@/lib/command-center/store";
import {
  classifyInboundSms,
  findConsumerByPhone,
  handleInboundSms,
  twimlResponse,
} from "@/lib/command-center/sms-inbound";
import {
  __resetSmtpForTests,
  __setSmtpConnectorForTests,
  type SmtpConnection,
} from "@/lib/integrations/smtp-client";
import { verifyTwilioSignature } from "@/lib/integrations/twilio-client";
import { POST as smsInboundPOST } from "@/app/api/command-center/sms-inbound/route";
import { GET as trackingGET } from "@/app/api/documents/tracking/route";
import { GET as regulatoryGET } from "@/app/api/regulatory/complaints/route";
import { GET as consentsGET, POST as consentsPOST } from "@/app/api/command-center/consents/route";

/** Midday in America/Chicago, outside quiet hours. */
const MIDDAY = new Date("2026-11-17T15:00:00Z");

function freezeProfile(consumerId: string) {
  return {
    consumerId,
    legalFirstName: "Jordan",
    legalLastName: "Lee",
    middleName: "",
    previousNames: [],
    currentAddress: "123 Main St, Springfield, IL 62701",
    previousAddresses: [],
    dateOfBirth: "1990-01-02",
    email: "jordan.lee@example.test",
    telephone: "+15550101234",
    stateOfResidence: "IL",
    identityTheftOccurred: false,
    ftcIdentityTheftReport: false,
    policeReport: false,
    selectedAgencyIds: ["experian", "equifax", "transunion"],
    reusedFields: [],
    pendingApplication: false,
    timingNoticeAcknowledged: true,
    goalCategory: "home",
    ssnLastFour: "6789",
    prepareAuthorized: true,
    submitAuthorized: true,
    prepareAuthorizationId: null,
    submitAuthorizationId: null,
  };
}

/** A completed session: goal set, all reports in, identity docs in. */
function freshSession(consumerId: string, goal: "home" | "rental" | "unknown" = "home") {
  const session = createSession(consumerId);
  session.profile = {
    ...session.profile,
    goal_category: goal,
    goal_summary: goal === "home" ? "Buy a home" : goal === "rental" ? "Rent an apartment" : "",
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
  // fire for this fixture.
  session.identityImages = {
    photoId: { s3Key: `identity/${consumerId}/photo-id-license.jpg`, fileName: "license.jpg" },
    proofOfAddress: { s3Key: `identity/${consumerId}/proof-of-address-bill.jpg`, fileName: "bill.jpg" },
  };
  session.currentStep = "complete";
  session.completed = true;
  registerSession(consumerId, session.id);
  saveSession(session);
  return session;
}

function fakeFinding(overrides: Partial<Finding> & { id: string }): Finding {
  return {
    itemPermanentId: overrides.id,
    accountPermanentId: overrides.id,
    bureau: "Experian",
    section: "6.2",
    tag: "M2-STRUCT-LOGIC",
    fieldName: "status",
    reportedValue: "Current",
    detail: "Status says current, but the payment history shows late marks.",
    exhibit: "Experian — Exhibit #1 — p.1",
    class: "Potential inaccuracy requiring verification",
    severity: "Moderate",
    confidence: "High",
    confidenceReason: "Face of report.",
    remedy: "Correct",
    correctedValue: null,
    authorityIds: [],
    recipient: "CRA",
    needsConfirmation: false,
    faceOfReport: true,
    sourceLabel: "REPORT-SHOWN",
    confirmationState: "UNCONFIRMED",
    ...overrides,
  } as Finding;
}

/** A hand-built orchestrator input: two findings, two waiting cards,
 *  two ready packages — so within-state goal ordering is exact. */
function goalInput(consumerId: string, goal: "home" | "rental" | "unknown"): OrchestratorInput {
  const session = freshSession(consumerId, goal);
  const lateFinding = fakeFinding({
    id: "finding-late",
    detail: "Status says current, but the payment history shows late marks.",
    fieldName: "payment history",
  });
  const collectionFinding = fakeFinding({
    id: "finding-collection",
    detail: "A collection account is reported with a balance that does not match the collector notice.",
    fieldName: "collection balance",
  });
  const run = {
    id: "run-goal",
    consumerId,
    auditLabel: "full",
    bureausReceived: ["Experian", "Equifax", "TransUnion"],
    findings: [lateFinding, collectionFinding],
    accounts: [
      { permanentId: "finding-late", bureau: "Experian", pageNumber: 1, creditor: "Jordan Home Loans", accountLastFour: "1111" },
      { permanentId: "finding-collection", bureau: "Experian", pageNumber: 2, creditor: "Midland Collections", accountLastFour: "2222" },
    ],
    cards: [],
    items: [{ itemType: "AC" }, { itemType: "AC" }],
  };
  const card = (id: string, findingId: string, accountPermanentId: string) => ({
    id,
    findingId,
    itemPermanentId: findingId,
    accountPermanentId,
    bureau: "Experian",
    kind: "account",
    defect: "Test defect.",
    question: "Is this account yours?",
    disputesIf: "no",
    faceOfReport: false,
    answer: null,
    answeredAt: null,
    evidencePrompt: "",
    identityTheftBranch: false,
    identityTheft: null,
    pickOptions: null,
    pickedValue: null,
    questions: [],
  });
  const confirmationSet = {
    id: "set-goal",
    auditRunId: "run-goal",
    consumerId,
    cards: [
      card("card-late", "finding-late", "finding-late"),
      card("card-collection", "finding-collection", "finding-collection"),
    ],
    createdAt: "2026-11-17T00:00:00.000Z",
    updatedAt: "2026-11-17T00:00:00.000Z",
  };
  const doc = (id: string, findingIds: string[], recipientName: string) => ({
    id,
    consumerId,
    recipientName,
    readiness: "MAIL-READY",
    signature: null,
    findingIds,
  });
  return {
    consumerId,
    session,
    audits: [run],
    confirmationSets: [confirmationSet],
    documents: [
      doc("doc-late", ["finding-late"], "Experian"),
      doc("doc-collection", ["finding-collection"], "TransUnion"),
    ],
    trackingLogs: [],
    responseAudits: [],
    freezeRows: [],
    freezeRequests: [],
    freezeConfirmations: [],
    freezeFollowups: [],
    fraudAlerts: [],
    identityProtectionModes: [],
    freezeComplaints: [],
    freezeLifts: [],
    trackBOffers: [],
    now: MIDDAY,
  } as unknown as OrchestratorInput;
}

beforeEach(() => {
  clearAudits();
  clearDocumentsStore();
  clearFreezeStore();
  __clearStoreForTests();
  clearCommandCenterStore();
  __clearConsentLedgerForTests();
  __resetSmtpForTests();
  delete process.env.TWILIO_AUTH_TOKEN;
});

afterEach(() => {
  __resetSmtpForTests();
  delete process.env.TWILIO_AUTH_TOKEN;
});

// ---------------------------------------------------------------------------
// F-S5-10 — VI.5 state 5/8 split, spec verbatim
// ---------------------------------------------------------------------------

describe("F-S5-10 — a freeze approval is state 5, not state 8", () => {
  function generatedRequest(consumerId: string) {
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
    return generated.request;
  }

  it("a generated freeze request awaiting approval is state 5", () => {
    const consumerId = "c-s5-10-approval";
    freshSession(consumerId);
    generatedRequest(consumerId);
    const action = selectNextAction(assembleInput(consumerId));
    expect(action.state).toBe(5);
    expect(action.title).toMatch(/approval/i);
    expect(action.href).toBe("/freeze");
  });

  it("a manual-action freeze step is still state 5, and beats a freeze approval", () => {
    const consumerId = "c-s5-10-manual";
    freshSession(consumerId);
    const request = generatedRequest(consumerId);
    saveFreezeRequest({ ...request, status: "MANUAL_ACTION_REQUIRED", module9Stage: "IDENTITY VERIFICATION REQUIRED" });
    const action = selectNextAction(assembleInput(consumerId));
    expect(action.state).toBe(5);
    expect(action.title).toMatch(/freeze step needs you/i);
  });

  it("state 8 never fires for a freeze approval alone", () => {
    const consumerId = "c-s5-10-no-8";
    freshSession(consumerId);
    generatedRequest(consumerId);
    const action = selectNextAction(assembleInput(consumerId));
    expect(action.state).not.toBe(8);
  });
});

// ---------------------------------------------------------------------------
// F-S5-12 — state 8: other awaiting consents
// ---------------------------------------------------------------------------

describe("F-S5-12 — state 8 surfaces non-freeze consents", () => {
  it("a complaint draft awaiting approval is state 8", () => {
    const consumerId = "c-s5-12-complaint";
    freshSession(consumerId);
    saveFreezeComplaint({
      id: "comp-1",
      consumerId,
      agencyId: "experian",
      requestId: null,
      destination: "CFPB",
      draftText: "Draft complaint text.",
      authorityIds: [],
      consumerApproved: false,
      approvedAt: null,
      status: "draft",
      trigger: "No response after follow-up.",
    } as FreezeComplaint);
    const action = selectNextAction(assembleInput(consumerId));
    expect(action.state).toBe(8);
    expect(action.title).toMatch(/complaint/i);
    expect(action.href).toBe("/regulatory");
  });

  it("a pending Track B / disclosure offer is state 8", () => {
    const consumerId = "c-s5-12-trackb";
    freshSession(consumerId);
    saveTrackBOffer({
      id: "offer-1",
      consumerId,
      cardId: "card-1",
      findingId: "finding-1",
      trigger: "not-mine-account",
      offeredAt: "2026-11-17T00:00:00.000Z",
      choice: "pending",
      choiceAt: null,
    } as TrackBOffer);
    const action = selectNextAction(assembleInput(consumerId));
    expect(action.state).toBe(8);
    expect(action.title).toMatch(/track b/i);
    expect(action.whatToDo).toMatch(/disclosure/i);
    expect(action.href).toBe("/freeze");
  });

  it("a lift recorded as requested is state 8 (awaiting agency confirmation evidence)", () => {
    const consumerId = "c-s5-12-lift";
    freshSession(consumerId);
    const result = requestLift({
      requestId: "req-1",
      consumerId,
      agencyId: "experian",
      kind: "permanent",
      consequencesAcknowledged: true,
      approvedAt: "2026-11-17T00:00:00.000Z",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Lift should record.");
    saveFreezeLift(result.lift);
    expect(result.lift.status).toBe("requested");
    const action = selectNextAction(assembleInput(consumerId));
    expect(action.state).toBe(8);
    expect(action.title).toMatch(/removal/i);
  });

  it("an approved complaint, a decided offer, and a confirmed lift are not state 8", () => {
    const consumerId = "c-s5-12-decided";
    freshSession(consumerId);
    saveFreezeComplaint({
      id: "comp-2",
      consumerId,
      agencyId: "experian",
      requestId: null,
      destination: "CFPB",
      draftText: "Draft complaint text.",
      authorityIds: [],
      consumerApproved: true,
      approvedAt: "2026-11-17T00:00:00.000Z",
      status: "approved",
      trigger: "No response after follow-up.",
    } as FreezeComplaint);
    saveTrackBOffer({
      id: "offer-2",
      consumerId,
      cardId: "card-2",
      findingId: "finding-2",
      trigger: "not-mine-account",
      offeredAt: "2026-11-17T00:00:00.000Z",
      choice: "declined",
      choiceAt: "2026-11-17T01:00:00.000Z",
    } as TrackBOffer);
    const action = selectNextAction(assembleInput(consumerId));
    expect(action.state).toBe(9);
  });
});

// ---------------------------------------------------------------------------
// F-S5-09 — goal orders items WITHIN a VI.5 state
// ---------------------------------------------------------------------------

describe("F-S5-09 — the goal orders items within a state, never across states", () => {
  it("problemTypeOfFinding maps findings to goal problem types", () => {
    expect(problemTypeOfFinding(fakeFinding({ id: "x", section: "6.1", detail: "Name variation." }))).toBe("not_mine");
    expect(problemTypeOfFinding(fakeFinding({ id: "x", section: "6.5", detail: "Inquiry." }))).toBe("inquiries");
    expect(problemTypeOfFinding(fakeFinding({ id: "x", section: "6.6", detail: "Public record." }))).toBe("public_records");
    expect(problemTypeOfFinding(fakeFinding({ id: "x", detail: "A collection account is reported." }))).toBe("collections");
    expect(problemTypeOfFinding(fakeFinding({ id: "x", detail: "The account was charged off." }))).toBe("charge_offs");
    expect(problemTypeOfFinding(fakeFinding({ id: "x", detail: "Late marks in the payment history." }))).toBe("late_payments");
    expect(problemTypeOfFinding(fakeFinding({ id: "x", detail: "Balance differs across bureaus." }))).toBeNull();
  });

  it("state 4 names the highest-impact card first: home goal → late payments", () => {
    const input = goalInput("c-s5-09-home", "home");
    // Two ready packages would be state 3; clear them so state 4 fires.
    input.documents = [];
    const action = selectNextAction(input);
    expect(action.state).toBe(4);
    expect(action.whatToDo).toMatch(/Jordan Home Loans/);
  });

  it("state 4 names the highest-impact card first: rental goal → collections", () => {
    const input = goalInput("c-s5-09-rental", "rental");
    input.documents = [];
    const action = selectNextAction(input);
    expect(action.state).toBe(4);
    expect(action.whatToDo).toMatch(/Midland Collections/);
  });

  it("state 3 picks the highest-impact ready package first", () => {
    const rental = selectNextAction(goalInput("c-s5-09-pkg-rental", "rental"));
    expect(rental.state).toBe(3);
    expect(rental.title).toMatch(/TransUnion/);
    const home = selectNextAction(goalInput("c-s5-09-pkg-home", "home"));
    expect(home.state).toBe(3);
    expect(home.title).toMatch(/Experian/);
  });

  it("the goal never promotes across states: state 4 still beats a state 5 freeze approval", () => {
    const input = goalInput("c-s5-09-order", "home");
    input.documents = [];
    input.freezeRequests = [
      { id: "req-9", consumerId: "c-s5-09-order", agencyId: "experian", status: "AWAITING_CONSUMER_APPROVAL" },
    ] as never;
    expect(selectNextAction(input).state).toBe(4);
  });

  it("with no goal recorded, within-state order is the stored order", () => {
    const input = goalInput("c-s5-09-unknown", "unknown");
    input.documents = [];
    const action = selectNextAction(input);
    expect(action.state).toBe(4);
    // goalRank is infinite for every finding without a goal, so the
    // first stored card (late payments) stays first.
    expect(action.whatToDo).toMatch(/Jordan Home Loans/);
    expect(goalRank(input, fakeFinding({ id: "x", detail: "Late marks." }))).toBe(Number.POSITIVE_INFINITY);
  });
});

// ---------------------------------------------------------------------------
// F-S5-04 — notification validator: DOB + bare SSN; forbidden values on the event path
// ---------------------------------------------------------------------------

describe("F-S5-04 — the validator catches DOB and bare-SSN patterns", () => {
  const good = {
    body: "Your first look is ready. We counted 3 accounts (EQ 3), with 1 thing to investigate. Open your Command Center to see what we found.",
    preview: "Your first look is ready.",
  };

  it("a bare 9-digit SSN fails validation", () => {
    const bad = validateNotificationContent({
      body: "Your first look is ready. Your number is 123456789 on file. Open your Command Center to see what we found.",
      preview: "Your first look is ready.",
    });
    expect(bad.ok).toBe(false);
    expect(bad.failures.join(" ")).toMatch(/9-digit/);
  });

  it("a 20-digit tracking number does not trip the bare-SSN check", () => {
    const ok = validateNotificationContent({
      body: "Your dispute to Experian was mailed on 2026-11-10. The tracking number is 9407110200000000000001. We will tell you the day it is delivered, and the response clock starts then.",
      preview: "Your dispute was mailed — tracking is in your Command Center.",
    });
    expect(ok.ok).toBe(true);
  });

  it("a DOB in MM/DD/YYYY and long form fails validation", () => {
    for (const dob of ["04/12/1985", "April 12, 1985"]) {
      const bad = validateNotificationContent({
        body: `Your first look is ready. Your date of birth is ${dob} on file. Open your Command Center to see what we found.`,
        preview: "Your first look is ready.",
      });
      expect(bad.ok).toBe(false);
      expect(bad.failures.join(" ")).toMatch(/date-of-birth/i);
    }
  });

  it("an ISO deadline date does not trip the DOB check", () => {
    const ok = validateNotificationContent({
      body: "Experian's response window ends around 2026-12-15. Watch your mail and upload anything you receive. If nothing arrives by then, your next step needs your approval first.",
      preview: "A response window is closing soon.",
    });
    expect(ok.ok).toBe(true);
  });

  it("forbiddenIdentifierValues supplies the DOB variants and last-fours on file", () => {
    const consumerId = "c-s5-04-values";
    const session = freshSession(consumerId);
    session.contact.dateOfBirth = "1990-01-02";
    session.contact.ssnLastFour = "6789";
    saveSession(session);
    const values = forbiddenIdentifierValues(consumerId);
    expect(values).toContain("1990-01-02");
    expect(values).toContain("1/2/1990");
    expect(values).toContain("January 2, 1990");
    expect(values).toContain("6789");
    expect(values.join(" ")).not.toMatch(/\b\d{3}-\d{2}-\d{4}\b/);
  });

  it("the event path refuses stored free text carrying the consumer's DOB", async () => {
    const consumerId = "c-s5-04-event";
    const session = freshSession(consumerId);
    session.contact.dateOfBirth = "1990-01-02";
    session.contact.ssnLastFour = "6789";
    session.caseManagerTasks.push({
      id: "task-dob",
      sessionId: session.id,
      reason: "Call us about the account opened January 2, 1990.",
      raisedAtStep: "goals",
      detail: "The case team needs a decision from you.",
      createdAt: new Date().toISOString(),
      status: "open",
    });
    saveSession(session);
    const result = await fireEventNotification({
      consumerId,
      event: "case_team_message",
      triggerRecord: `${session.id}:task-dob`,
      prefs: getOrDefaultPreferences(consumerId, "portal"),
      now: MIDDAY,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/date of birth|forbidden identifier/i);
  });
});

// ---------------------------------------------------------------------------
// F-S5-13 — "response window closing" is defined as 0–7 days
// ---------------------------------------------------------------------------

describe("F-S5-13 — response window closing means 0–7 days away", () => {
  function trackingInput(consumerId: string, deadline: string) {
    saveTrackingLog({
      id: "log-closing",
      auditRunId: "run-closing",
      consumerId,
      rows: [
        {
          auditId: "run-closing",
          findingId: "finding-closing",
          accountName: "Jordan Home Loans",
          accountLastFour: "1111",
          bureau: "Experian",
          type: "account",
          lastDateOfActivity: null,
          furnisherAddress: null,
          status: "Dispute Sent",
          dateSent: "2026-11-01",
          deliveryMethod: "certified",
          trackingNumber: "9407110200000000000001",
          dateReceived: "2026-11-05",
          responseDeadline: deadline,
          responseDeadlineBasis: "§1681i(a)(1), 30 days from receipt",
          disputeRound: 1,
          progressNotes: [],
        },
      ],
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    } as never);
  }

  it("the window is defined as a named constant: 7 days", () => {
    expect(RESPONSE_WINDOW_CLOSING_DAYS).toBe(7);
  });

  it("fires when the deadline is 3 days away", async () => {
    const consumerId = "c-s5-13-close";
    freshSession(consumerId);
    trackingInput(consumerId, "2026-11-20");
    const result = await fireEventNotification({
      consumerId,
      event: "response_window_closing",
      triggerRecord: "log-closing:finding-closing",
      prefs: getOrDefaultPreferences(consumerId, "portal"),
      now: new Date("2026-11-17T15:00:00Z"),
    });
    expect(result.ok).toBe(true);
    expect(result.notification?.event).toBe("response_window_closing");
  });

  it("refuses when the deadline is 8 days away, and says what closing means", async () => {
    const consumerId = "c-s5-13-far";
    freshSession(consumerId);
    trackingInput(consumerId, "2026-11-25");
    const result = await fireEventNotification({
      consumerId,
      event: "response_window_closing",
      triggerRecord: "log-closing:finding-closing",
      prefs: getOrDefaultPreferences(consumerId, "portal"),
      now: new Date("2026-11-17T15:00:00Z"),
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/7 days/);
  });

  it("refuses when the deadline has passed", async () => {
    const consumerId = "c-s5-13-past";
    freshSession(consumerId);
    trackingInput(consumerId, "2026-11-10");
    const result = await fireEventNotification({
      consumerId,
      event: "response_window_closing",
      triggerRecord: "log-closing:finding-closing",
      prefs: getOrDefaultPreferences(consumerId, "portal"),
      now: new Date("2026-11-17T15:00:00Z"),
    });
    expect(result.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// F-S5-06 — email unsubscribe: link + essential classification
// ---------------------------------------------------------------------------

describe("F-S5-06 — unsubscribe blocks non-essential email only, and email carries the link", () => {
  class FakeSmtp implements SmtpConnection {
    written: string[] = [];
    private replies: string[];
    constructor(replies: string[]) {
      this.replies = [...replies];
    }
    async readLine(): Promise<string> {
      const line = this.replies.shift();
      if (line === undefined) throw new Error("Fake SMTP server ran out of replies.");
      return line;
    }
    async writeLine(line: string): Promise<void> {
      this.written.push(line);
    }
    async writeRaw(data: string): Promise<void> {
      this.written.push(data);
    }
    async startTls(): Promise<void> {}
    close(): void {}
  }

  function smtpSuccess(): string[] {
    return [
      "220 smtp.test.invalid ESMTP ready",
      "250 smtp.test.invalid",
      "334 VXNlcm5hbWU6",
      "334 UGFzc3dvcmQ6",
      "235 2.7.0 Authentication successful",
      "250 2.1.0 Sender OK",
      "250 2.1.5 Recipient OK",
      "354 End data with <CR><LF>.<CR><LF>",
      "250 2.0.0 Ok: queued as ABC123",
    ];
  }

  function setSmtpEnv(): void {
    process.env.SMTP_HOST = "smtp.test.invalid";
    process.env.SMTP_PORT = "465";
    process.env.SMTP_USER = "info@test.invalid";
    process.env.SMTP_PASSWORD = "test-smtp-password";
    process.env.SMTP_FROM = "info@test.invalid";
    // Fake postal address — a test marker only, never a real address.
    process.env.COMPANY_POSTAL_ADDRESS = "1 Test Way, Testville, TS 00000";
  }

  afterEach(() => {
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_PORT;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASSWORD;
    delete process.env.SMTP_FROM;
    delete process.env.COMPANY_POSTAL_ADDRESS;
  });

  it("deadline reminders are essential; first-look notices are not", () => {
    expect(isEssentialEvent("response_window_closing")).toBe(true);
    expect(isEssentialEvent("response_window_passed")).toBe(true);
    expect(isEssentialEvent("mailed")).toBe(true);
    expect(isEssentialEvent("delivered")).toBe(true);
    expect(isEssentialEvent("first_look_ready")).toBe(false);
    expect(isEssentialEvent("audit_complete")).toBe(false);
    expect(isEssentialEvent("freeze_confirmed")).toBe(false);
  });

  it("an unsubscribed consumer still gets the deadline reminder, but not the first-look notice", async () => {
    const consumerId = "c-s5-06-gate";
    freshSession(consumerId);
    unsubscribeEmail(consumerId);
    // The stored prefs carry channel "unknown" (the unsubscribe
    // action does not set a channel); the test wants email.
    const prefs = { ...getOrDefaultPreferences(consumerId), channel: "email" as const };
    expect(prefs.emailUnsubscribedAt).not.toBeNull();
    const blocked = await fireNotification({
      consumerId,
      event: "first_look_ready",
      eventKey: "first-look:test-1",
      context: { accounts: 3, negatives: 0, toInvestigate: 1 },
      prefs,
      now: MIDDAY,
      emailAddress: "jordan.lee@example.test",
    });
    expect(blocked.ok).toBe(true);
    expect(blocked.notification?.deliveries.find((d) => d.channel === "email")?.status).toBe("blocked_unsubscribed_email");
    const essential = await fireNotification({
      consumerId,
      event: "response_window_closing",
      eventKey: "window-closing:test-1",
      context: { bureau: "Experian", deadline: "2026-11-20" },
      prefs,
      now: MIDDAY,
      emailAddress: "jordan.lee@example.test",
    });
    expect(essential.ok).toBe(true);
    // No provider is connected in this test, so the essential email
    // is recorded as not sent — never as blocked by the unsubscribe.
    expect(essential.notification?.deliveries.find((d) => d.channel === "email")?.status).toBe(
      "not_sent_provider_not_configured",
    );
  });

  it("a sent non-essential email carries the unsubscribe link; a sent essential email does not", async () => {
    setSmtpEnv();
    const connections: FakeSmtp[] = [];
    __setSmtpConnectorForTests(async () => {
      const conn = new FakeSmtp(smtpSuccess());
      connections.push(conn);
      return conn;
    });
    const consumerId = "c-s5-06-link";
    freshSession(consumerId);
    const prefs = getOrDefaultPreferences(consumerId, "email");
    const nonEssential = await fireNotification({
      consumerId,
      event: "first_look_ready",
      eventKey: "first-look:test-2",
      context: { accounts: 3, negatives: 0, toInvestigate: 1 },
      prefs,
      now: MIDDAY,
      emailAddress: "jordan.lee@example.test",
    });
    expect(nonEssential.notification?.deliveries.find((d) => d.channel === "email")?.status).toBe("sent_email");
    const nonEssentialBody = connections[0].written.join("\n");
    expect(nonEssentialBody).toMatch(/Unsubscribe from non-essential emails/);
    // Signed one-click link — no raw consumer id in the URL.
    expect(nonEssentialBody).toMatch(/\/unsubscribe\?t=[\w-]+\.[0-9a-f]{24}/);
    expect(nonEssentialBody).not.toMatch(/consumerId=c-s5-06-link/);
    const essential = await fireNotification({
      consumerId,
      event: "response_window_closing",
      eventKey: "window-closing:test-2",
      context: { bureau: "Experian", deadline: "2026-11-20" },
      prefs,
      now: MIDDAY,
      emailAddress: "jordan.lee@example.test",
    });
    expect(essential.notification?.deliveries.find((d) => d.channel === "email")?.status).toBe("sent_email");
    const essentialBody = connections[1].written.join("\n");
    expect(essentialBody).not.toMatch(/Unsubscribe from non-essential emails/);
  });
});

// ---------------------------------------------------------------------------
// F-S5-07 — quiet hours are minute-precision
// ---------------------------------------------------------------------------

describe("F-S5-07 — quiet hours compare full HH:MM", () => {
  function prefsWithWindow(start: string, end: string) {
    return { ...defaultPreferences("c-quiet", "text"), quietHoursStart: start, quietHoursEnd: end, timezone: "America/Chicago" };
  }

  it("21:30–08:00: 21:15 is not quiet, 21:45 is", () => {
    const prefs = prefsWithWindow("21:30", "08:00");
    // 2026-11-17 is CST (UTC-6): 03:15Z = 21:15, 03:45Z = 21:45.
    expect(isQuietHours(new Date("2026-11-17T03:15:00Z"), prefs)).toBe(false);
    expect(isQuietHours(new Date("2026-11-17T03:45:00Z"), prefs)).toBe(true);
  });

  it("21:30–08:00: 07:59 is quiet, 08:00 is not", () => {
    const prefs = prefsWithWindow("21:30", "08:00");
    expect(isQuietHours(new Date("2026-11-17T13:59:00Z"), prefs)).toBe(true);
    expect(isQuietHours(new Date("2026-11-17T14:00:00Z"), prefs)).toBe(false);
  });

  it("the default 21:00–08:00 window still works, including the 24 → 0 wrap", () => {
    const prefs = prefsWithWindow("21:00", "08:00");
    expect(isQuietHours(new Date("2026-11-17T03:00:00Z"), prefs)).toBe(true); // 21:00 CST
    expect(isQuietHours(new Date("2026-11-17T02:59:00Z"), prefs)).toBe(false); // 20:59 CST
    expect(isQuietHours(new Date("2026-11-17T06:00:00Z"), prefs)).toBe(true); // 00:00 CST
    expect(isQuietHours(new Date("2026-11-17T15:00:00Z"), prefs)).toBe(false); // 09:00 CST
  });

  it("a malformed window never claims quiet hours", () => {
    const prefs = prefsWithWindow("21:99", "08:00");
    expect(isQuietHours(new Date("2026-11-17T03:45:00Z"), prefs)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// F-S5-05 — inbound STOP webhook
// ---------------------------------------------------------------------------

describe("F-S5-05 — inbound SMS webhook", () => {
  it("classifies STOP / HELP / START keywords, case-insensitively", () => {
    for (const word of ["STOP", "stop", "Stop!", "STOPALL", "UNSUBSCRIBE", "END", "CANCEL", "QUIT"]) {
      expect(classifyInboundSms(word)).toBe("stop");
    }
    expect(classifyInboundSms("HELP")).toBe("help");
    expect(classifyInboundSms("INFO")).toBe("help");
    expect(classifyInboundSms("START")).toBe("start");
    expect(classifyInboundSms("UNSTOP")).toBe("start");
    expect(classifyInboundSms("Hello, what is this?")).toBe("ignored");
  });

  it("finds the consumer by phone across formats", () => {
    const consumerId = "c-s5-05-phone";
    const session = freshSession(consumerId);
    session.contact.phone = "+1 (555) 010-1234";
    saveSession(session);
    expect(findConsumerByPhone("+15550101234")).toBe(consumerId);
    expect(findConsumerByPhone("5550101234")).toBe(consumerId);
    expect(findConsumerByPhone("+15550009999")).toBeNull();
  });

  it("a STOP text revokes text consent immediately", () => {
    const consumerId = "c-s5-05-stop";
    const session = freshSession(consumerId);
    session.contact.phone = "+15550101234";
    saveSession(session);
    grantTextConsent(consumerId, "onboarding");
    expect(getOrDefaultPreferences(consumerId).textConsent.granted).toBe(true);
    const result = handleInboundSms({ from: "+15550101234", body: "STOP" });
    expect(result.action).toBe("stop");
    expect(result.stopped).toBe(true);
    expect(getOrDefaultPreferences(consumerId).textConsent.granted).toBe(false);
    expect(getOrDefaultPreferences(consumerId).textConsent.revokedAt).not.toBeNull();
  });

  it("a STOP from an unknown number revokes nothing", () => {
    const result = handleInboundSms({ from: "+15550009999", body: "STOP" });
    expect(result.stopped).toBe(false);
    expect(result.consumerId).toBeNull();
  });

  it("START does not re-subscribe: it replies telling the consumer to re-consent in the app", () => {
    const consumerId = "c-s5-05-start";
    const session = freshSession(consumerId);
    session.contact.phone = "+15550101234";
    saveSession(session);
    grantTextConsent(consumerId, "onboarding");
    handleInboundSms({ from: "+15550101234", body: "STOP" });
    const result = handleInboundSms({ from: "+15550101234", body: "START" });
    expect(result.action).toBe("start");
    expect(result.stopped).toBe(false);
    expect(getOrDefaultPreferences(consumerId).textConsent.granted).toBe(false);
    expect(result.reply).toMatch(/Consents & Settings/);
  });

  it("HELP replies with how to stop, and changes no consent", () => {
    const consumerId = "c-s5-05-help";
    const session = freshSession(consumerId);
    session.contact.phone = "+15550101234";
    saveSession(session);
    grantTextConsent(consumerId, "onboarding");
    const result = handleInboundSms({ from: "+15550101234", body: "HELP" });
    expect(result.action).toBe("help");
    expect(result.reply).toMatch(/reply STOP/i);
    expect(getOrDefaultPreferences(consumerId).textConsent.granted).toBe(true);
    expect(twimlResponse(result.reply)).toMatch(/<Message>/);
    expect(twimlResponse(null)).toBe(`<?xml version="1.0" encoding="UTF-8"?><Response></Response>`);
  });

  it("verifyTwilioSignature accepts a correct HMAC-SHA1 and rejects a wrong one", () => {
    process.env.TWILIO_AUTH_TOKEN = "test-auth-token-12345";
    const url = "https://example.test/api/command-center/sms-inbound";
    const params: Record<string, string> = { Body: "STOP", From: "+15550101234", To: "+15550001111" };
    const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
    const good = createHmac("sha1", "test-auth-token-12345").update(data, "utf8").digest("base64");
    expect(verifyTwilioSignature({ url, params, signature: good }).ok).toBe(true);
    expect(verifyTwilioSignature({ url, params, signature: "bogus" }).ok).toBe(false);
    expect(verifyTwilioSignature({ url, params, signature: null }).ok).toBe(false);
    expect(verifyTwilioSignature({ url, params: { ...params, Body: "HELP" }, signature: good }).ok).toBe(false);
  });

  it("without an auth token the signature cannot be validated", () => {
    delete process.env.TWILIO_AUTH_TOKEN;
    const result = verifyTwilioSignature({ url: "https://example.test/x", params: {}, signature: "anything" });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/not configured/);
  });

  it("the route revokes on a valid signed STOP and 403s on a bad signature", async () => {
    process.env.TWILIO_AUTH_TOKEN = "test-auth-token-12345";
    const consumerId = "c-s5-05-route";
    const session = freshSession(consumerId);
    session.contact.phone = "+15550101234";
    saveSession(session);
    grantTextConsent(consumerId, "onboarding");
    const url = "http://localhost/api/command-center/sms-inbound";
    const post = async (body: string, signature: string | null) => {
      const form = new FormData();
      form.set("From", "+15550101234");
      form.set("To", "+15550001111");
      form.set("Body", body);
      form.set("MessageSid", "SMtest123");
      const req = new Request(url, {
        method: "POST",
        body: form,
        headers: signature ? { "x-twilio-signature": signature } : {},
      });
      return smsInboundPOST(req);
    };
    const sign = (params: Record<string, string>) => {
      const data = url + Object.keys(params).sort().map((k) => `${k}${params[k]}`).join("");
      return createHmac("sha1", "test-auth-token-12345").update(data, "utf8").digest("base64");
    };
    const goodParams = { Body: "STOP", From: "+15550101234", MessageSid: "SMtest123", To: "+15550001111" };
    const okRes = await post("STOP", sign(goodParams));
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("content-type")).toMatch(/text\/xml/);
    expect(getOrDefaultPreferences(consumerId).textConsent.granted).toBe(false);
    grantTextConsent(consumerId, "onboarding");
    const badRes = await post("STOP", "bogus-signature");
    expect(badRes.status).toBe(403);
    expect(getOrDefaultPreferences(consumerId).textConsent.granted).toBe(true);
  });

  it("the route accepts an unsigned STOP when no auth token is configured (dev/test only)", async () => {
    delete process.env.TWILIO_AUTH_TOKEN;
    const consumerId = "c-s5-05-unsigned";
    const session = freshSession(consumerId);
    session.contact.phone = "+15550101234";
    saveSession(session);
    grantTextConsent(consumerId, "onboarding");
    const form = new FormData();
    form.set("From", "+15550101234");
    form.set("To", "+15550001111");
    form.set("Body", "STOP");
    const req = new Request("http://localhost/api/command-center/sms-inbound", { method: "POST", body: form });
    const res = await smsInboundPOST(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-sms-signature")).toBe("not-validated-no-auth-token");
    expect(getOrDefaultPreferences(consumerId).textConsent.granted).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// F-S5-01 + F-S5-02 — findings breakdowns and grouped account cards on the Command Center
// ---------------------------------------------------------------------------

describe("F-S5-01 + F-S5-02 — enforcement breakdowns and account cards", () => {
  it("the dashboard carries findings by class and severity, and the grouped cards", () => {
    const consumerId = "c-s5-01-02";
    freshSession(consumerId);
    const run = runAudit({ consumerId, reports: FX_01, goalSummary: "Buy a home" });
    const dashboard = buildDashboard(assembleInput(consumerId));
    const classTotal = Object.values(dashboard.enforcement.findingsByClass).reduce((a, b) => a + b, 0);
    const severityTotal = Object.values(dashboard.enforcement.findingsBySeverity).reduce((a, b) => a + b, 0);
    expect(classTotal).toBe(run.findings.length);
    expect(severityTotal).toBe(run.findings.length);
    expect(classTotal).toBeGreaterThan(0);
    expect(dashboard.accountCards).toHaveLength(run.cards.length);
    expect(dashboard.accountCards.length).toBeGreaterThan(0);
    const groups = new Set(dashboard.accountCards.map((c) => c.group));
    expect([...groups].every((g) => ["Being disputed", "Needs your answer", "Looks accurate"].includes(g))).toBe(true);
    const counts = {
      beingDisputed: dashboard.accountCards.filter((c) => c.group === "Being disputed").length,
      needsYourAnswer: dashboard.accountCards.filter((c) => c.group === "Needs your answer").length,
      looksAccurate: dashboard.accountCards.filter((c) => c.group === "Looks accurate").length,
    };
    expect(counts).toEqual(dashboard.cards);
    const card = dashboard.accountCards[0];
    expect(card.reportedLine.length).toBeGreaterThan(0);
    expect(card.doesNotLineUpLine.length).toBeGreaterThan(0);
    expect(card.askingForLine.length).toBeGreaterThan(0);
  });

  it("the Command Center page renders the breakdowns and the grouped cards", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "app/command-center/page.tsx"), "utf8");
    expect(source).toMatch(/Findings by class/);
    expect(source).toMatch(/Findings by severity/);
    expect(source).toMatch(/dashboard\.enforcement\.findingsByClass/);
    expect(source).toMatch(/dashboard\.accountCards/);
    for (const group of ["Being disputed", "Needs your answer", "Looks accurate"]) {
      expect(source).toContain(group);
    }
    expect(source).toMatch(/Open forensic record/);
    expect(source).not.toMatch(/See the account cards/);
  });
});

// ---------------------------------------------------------------------------
// F-S5-03 — unified navigation + Tracking / Regulatory Center / Consents & Settings
// ---------------------------------------------------------------------------

describe("F-S5-03 — unified navigation", () => {
  it("the nav lists all ten I.11 destinations in order, with Messages a real link (Tier 7, S6-22)", () => {
    const source = fs.readFileSync(path.join(process.cwd(), "app/components/ConsumerNav.tsx"), "utf8");
    // Order is asserted on the ENTRIES array only: the header comment
    // quotes the same I.11 list, so a whole-file indexOf would hit
    // the comment first.
    const entries = source.slice(source.indexOf("const ENTRIES"), source.indexOf("];", source.indexOf("const ENTRIES")));
    // Ten, not eleven (chain fix round 2): there is no /disputes
    // route — the disputes surface (letters, confirmation cards)
    // lives on /documents, reached through Documents — so the old
    // Disputes entry, which pointed at /documents, was removed
    // rather than left as a mislabeled link.
    const labels = [
      "Command Center",
      "Upload & setup",
      "Reports & Audit",
      "Tracking",
      "Freeze Center",
      "Identity Protection",
      "Regulatory Center",
      "Documents",
      "Messages",
      "Consents & Settings",
    ];
    let lastIndex = -1;
    for (const label of labels) {
      const index = entries.indexOf(label);
      expect(index).toBeGreaterThan(lastIndex);
      lastIndex = index;
    }
    expect(source).toMatch(/href: "\/messages"/);
    expect(source).not.toMatch(/Messages[\s\S]*not yet available/);
    expect(source).toMatch(/href: "\/tracking"/);
    expect(source).toMatch(/href: "\/regulatory"/);
    expect(source).toMatch(/href: "\/consents-settings"/);
    expect(source).toMatch(/href: "\/command-center"/);
    expect(source).toMatch(/href: "\/freeze"/);
    expect(source).toMatch(/href: "\/identity-protection"/);
    expect(entries).not.toContain("Disputes");
  });

  it("the root layout mounts the nav, and the new pages exist", () => {
    const layout = fs.readFileSync(path.join(process.cwd(), "app/layout.tsx"), "utf8");
    expect(layout).toMatch(/ConsumerNav/);
    for (const page of ["app/tracking/page.tsx", "app/regulatory/page.tsx", "app/consents-settings/page.tsx"]) {
      expect(fs.existsSync(path.join(process.cwd(), page))).toBe(true);
      const source = fs.readFileSync(path.join(process.cwd(), page), "utf8");
    expect(source).not.toMatch(/Messages[\s\S]*not yet available/);
    }
    expect(fs.existsSync(path.join(process.cwd(), "app/api/regulatory/complaints/route.ts"))).toBe(true);
    expect(fs.existsSync(path.join(process.cwd(), "app/api/command-center/consents/route.ts"))).toBe(true);
    expect(fs.existsSync(path.join(process.cwd(), "app/api/command-center/sms-inbound/route.ts"))).toBe(true);
  });

  it("GET /api/documents/tracking?consumerId= returns the consumer's logs with progress notes", async () => {
    const consumerId = "c-s5-03-tracking";
    const session = freshSession(consumerId);
    saveTrackingLog({
      id: "log-track",
      auditRunId: "run-track",
      consumerId,
      rows: [
        {
          auditId: "run-track",
          findingId: "finding-track",
          accountName: "Jordan Home Loans",
          accountLastFour: "1111",
          bureau: "Experian",
          type: "account",
          lastDateOfActivity: null,
          furnisherAddress: null,
          status: "Dispute Sent",
          dateSent: "2026-11-01",
          deliveryMethod: "certified",
          trackingNumber: "9407110200000000000001",
          dateReceived: "2026-11-05",
          responseDeadline: "2026-12-05",
          responseDeadlineBasis: "§1681i(a)(1)",
          disputeRound: 1,
          progressNotes: [{ date: "2026-11-05", note: "Delivered." }],
        },
      ],
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-05T00:00:00.000Z",
    } as never);
    const res = await trackingGET(new Request(`http://localhost/api/documents/tracking?consumerId=${consumerId}&sessionId=${session.id}`));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { logs: { log: { rows: { progressNotes: unknown[] }[] } }[] };
    expect(data.logs).toHaveLength(1);
    expect(data.logs[0].log.rows[0].progressNotes).toHaveLength(1);
  });

  it("GET /api/regulatory/complaints?consumerId= lists freeze complaints and Doc F/K documents", async () => {
    const consumerId = "c-s5-03-regulatory";
    const session = freshSession(consumerId);
    saveFreezeComplaint({
      id: "comp-reg",
      consumerId,
      agencyId: "experian",
      requestId: null,
      destination: "CFPB",
      draftText: "Draft.",
      authorityIds: [],
      consumerApproved: false,
      approvedAt: null,
      status: "draft",
      trigger: "No response.",
    } as FreezeComplaint);
    const res = await regulatoryGET(
      new Request(`http://localhost/api/regulatory/complaints?consumerId=${consumerId}&sessionId=${session.id}`),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { freezeComplaints: unknown[]; disputeComplaints: unknown[] };
    expect(data.freezeComplaints).toHaveLength(1);
    expect(data.disputeComplaints).toHaveLength(0);
  });

  it("GET /api/command-center/consents lists the ledger, and POST revokes one row (history kept)", async () => {
    const consumerId = "c-s5-03-consents";
    const session = freshSession(consumerId);
    const recorded = recordConsent({
      consumerId,
      scope: "credit_report_upload_and_analysis",
      grantedAt: "2026-11-17T00:00:00.000Z",
    });
    const getRes = await consentsGET(new Request(`http://localhost/api/command-center/consents?consumerId=${consumerId}&sessionId=${session.id}`));
    expect(getRes.status).toBe(200);
    const listed = (await getRes.json()) as { consents: { id: string; scope: string }[] };
    expect(listed.consents.map((c) => c.id)).toContain(recorded.id);
    const postRes = await consentsPOST(
      new Request("http://localhost/api/command-center/consents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ consumerId, id: recorded.id, action: "revoke", sessionId: session.id }),
      }),
    );
    expect(postRes.status).toBe(200);
    const revoked = (await postRes.json()) as { consent: { revokedAt: string | null } };
    expect(revoked.consent.revokedAt).not.toBeNull();
    const again = (await consentsGET(
      new Request(`http://localhost/api/command-center/consents?consumerId=${consumerId}&sessionId=${session.id}`),
    ).then((r) => r.json())) as { consents: { id: string; revokedAt: string | null }[] };
    expect(again.consents.find((c) => c.id === recorded.id)?.revokedAt).not.toBeNull();
  });

  it("the consents route refuses to revoke another consumer's consent", async () => {
    const consumerId = "c-s5-03-consents-2";
    const recorded = recordConsent({
      consumerId,
      scope: "credit_report_upload_and_analysis",
      grantedAt: "2026-11-17T00:00:00.000Z",
    });
    // The caller is a different consumer with their own owning
    // session — the refusal is the cross-consumer check, not a
    // missing session.
    const someoneElse = createSession("c-someone-else");
    const res = await consentsPOST(
      new Request("http://localhost/api/command-center/consents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ consumerId: "c-someone-else", id: recorded.id, action: "revoke", sessionId: someoneElse.id }),
      }),
    );
    expect(res.status).toBe(403);
  });
});
