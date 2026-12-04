/**
 * Forced Phase 1 (a) — user-initiated erasure (FA-016).
 *
 * eraseConsumerData deletes the consumer's sessions, audit runs,
 * derived letters, freeze records, notifications, staff review
 * records, and stored file bytes — in memory and in the Postgres
 * mirrors — and records the erasure as an audit-log tombstone
 * with an honest confirmation-email outcome.
 *
 * Storage and SMTP are both unconfigured in the test environment,
 * so this test asserts the honest outcomes: storage objects are
 * reported "failed" (not reachable), and the email is recorded
 * "not_sent_provider_not_configured" — never claimed as sent or
 * deleted.
 *
 * Synthetic data only (repo convention: Jordan Lee / Springfield
 * IL). No live provider is called.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { eraseConsumerData } from "@/lib/privacy/erasure";
import { POST as postErasure } from "@/app/api/privacy/erasure/route";
import { runAudit } from "@/lib/audit/engine";
import { clearAudits, getAudit } from "@/lib/audit/store";
import type { ReportDocument } from "@/lib/audit/types";
import { clearCommandCenterStore, listNotifications, savePreferences } from "@/lib/command-center/store";
import { defaultPreferences } from "@/lib/command-center/preferences";
import { fireNotification } from "@/lib/command-center/notifications";
import { clearDocumentsStore, listDocuments } from "@/lib/documents/store";
import { answerCard } from "@/lib/documents/confirmation";
import { draftPackage, prepareConfirmationSet } from "@/lib/documents/engine";
import type { ConsumerProfile } from "@/lib/documents/types";
import { clearFreezeStore, getFreezeProfile, listFreezeCorrespondence, saveFreezeCorrespondence, saveFreezeProfile, saveFreezeRequest } from "@/lib/freeze/store";
import { __clearOnboardingActivityLogForTests, getOnboardingActivityLog } from "@/lib/onboarding/activity-log";
import {
  __clearStoreForTests,
  createSession,
  getSession,
  saveSession,
} from "@/lib/onboarding/store";
import { recordCollectedField, __clearIntakeRegistryForTests, getCollectedFields } from "@/lib/foundation/intake-fields";
import { clearStaffStore, listReviewDecisions, saveReviewDecision } from "@/lib/staff/store";
import { clearCroaRecords } from "@/lib/staff/croa";

const CONSUMER = "consumer-erasure";
const OTHER = "consumer-erasure-other";
const EMAIL = "jordan.lee@example.com";

const PROFILE: ConsumerProfile = {
  legalName: "Jordan Lee",
  street: "123 Main St",
  city: "Springfield",
  state: "IL",
  zip: "62701",
  phone: "555-987-6543",
  email: EMAIL,
  dateOfBirth: "1990-01-15",
  ssnLastFour: "1234",
};

const ACCOUNT = (lastFour: string) => ({
  creditor: "Jordan Collections LLC",
  accountLastFour: lastFour,
  status: "Collection",
  paymentStatus: "Collection",
  balance: 400,
  disputeNotation: true,
});

function report(content: ReportDocument["content"]): ReportDocument {
  return { bureau: "Experian", reportDate: "2026-11-10", pages: [{ pageNumber: 1, readable: true }], content };
}

function seedConsumer(consumerId: string, email: string): { sessionId: string; runId: string } {
  // Each consumer gets a distinct last-four so the derived
  // document ids (content-hashed) do not collide across
  // consumers with otherwise identical data.
  const lastFour = consumerId === CONSUMER ? "5566" : "7788";
  const session = createSession(consumerId);
  session.contact.email = email;
  session.uploadRecords = [
    {
      bureau: "Experian",
      fileName: "report.pdf",
      fileType: "application/pdf",
      fileSizeBytes: 1234,
      reportDate: "2026-11-10",
      reportNumberLastFour: null,
      uploadedAt: "2026-11-17T00:00:00.000Z",
      stored: "stored",
      s3Key: `uploads/${consumerId}/${session.id}/Experian/report.pdf`,
      merged: false,
    },
  ];
  session.identityImages.photoId = { s3Key: `identity/${consumerId}/photo-id.jpg`, fileName: "photo-id.jpg" };
  saveSession(session);

  const run = runAudit({ consumerId, reports: [report({ accounts: [ACCOUNT(lastFour)] })], todayIso: "2026-11-20" });
  const set = prepareConfirmationSet(run, consumerId);
  const finding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
  const card = set.cards.find((c) => c.findingId === finding.id)!;
  const answered = answerCard(set, card.id, "yes");
  const { documents } = draftPackage({
    run,
    confirmationSet: answered,
    profile: PROFILE,
    identityEnclosures: { photoId: true, proofOfAddress: true },
  });
  expect(documents.length).toBeGreaterThan(0);

  saveFreezeProfile({
    consumerId,
    legalFirstName: "Jordan",
    legalLastName: "Lee",
    previousNames: [],
    currentAddress: "123 Main St, Springfield, IL 62701",
    previousAddresses: [],
    dateOfBirth: "1990-01-15",
    email,
    telephone: "+15559876543",
    stateOfResidence: "IL",
    ssnLastFour: "1234",
    identityTheftOccurred: false,
    ftcIdentityTheftReport: false,
    policeReport: false,
    selectedAgencyIds: ["experian"],
    reusedFields: [],
    pendingApplication: false,
    timingNoticeAcknowledged: false,
    goalCategory: null,
    prepareAuthorized: false,
    submitAuthorized: false,
    prepareAuthorizationId: null,
    submitAuthorizationId: null,
  });
  saveFreezeRequest({
    id: `freq-${consumerId}`,
    consumerId,
    agencyId: "experian",
    template: "A",
    status: "NOT_STARTED",
    module9Stage: "NOT STARTED",
    letterText: "Synthetic freeze request letter.",
    authorityIds: [],
    eligibilityAssessmentId: `assess-${consumerId}`,
    destination: "Experian, P.O. Box 4500, Allen, TX 75013",
    destinationSource: "verified",
    pinHeldByConsumer: false,
    createdAt: "2026-11-17T00:00:00.000Z",
    updatedAt: "2026-11-17T00:00:00.000Z",
  });
  saveFreezeCorrespondence({
    id: `fcorr-${consumerId}`,
    consumerId,
    agencyId: "experian",
    fileName: "letter.pdf",
    s3Key: `correspondence/${consumerId}/experian-letter.pdf`,
    description: "Agency letter",
    receivedAt: "2026-11-17T00:00:00.000Z",
  });

  savePreferences({ ...defaultPreferences(consumerId, "email"), digest: false });
  recordCollectedField(consumerId, "email", `onboarding-contact:${session.id}`, "onboarding");
  saveReviewDecision({
    id: `dec-${consumerId}`,
    itemKey: `item-${consumerId}`,
    itemType: "document",
    consumerId,
    decision: "held",
    reviewerId: "staff-adm-1",
    reviewerName: "Administrator One",
    reason: "Held for test",
    documentVersion: null,
    createdAt: "2026-11-17T00:00:00.000Z",
  });
  return { sessionId: session.id, runId: run.id };
}

beforeEach(() => {
  __clearStoreForTests();
  clearAudits();
  clearDocumentsStore();
  clearFreezeStore();
  clearCommandCenterStore();
  clearStaffStore();
  clearCroaRecords();
  __clearIntakeRegistryForTests();
  __clearOnboardingActivityLogForTests();
});

function postReq(body: unknown): Request {
  return new Request("http://localhost/api/privacy/erasure", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("eraseConsumerData", () => {
  it("deletes the consumer's sessions, audit, letters, freeze records, notifications, and staff records — and nothing else's", async () => {
    const { runId, sessionId } = seedConsumer(CONSUMER, EMAIL);
    const other = seedConsumer(OTHER, "other@example.test");
    await fireNotification({
      consumerId: CONSUMER,
      event: "audit_complete",
      eventKey: "erasure-test:1",
      context: { beingDisputed: 1, needsAnswer: 0, looksAccurate: 0 },
      prefs: defaultPreferences(CONSUMER, "email"),
      now: new Date("2026-11-17T15:00:00Z"),
      emailAddress: EMAIL,
    });
    expect(listNotifications(CONSUMER)).toHaveLength(1);
    expect(listDocuments().filter((d) => d.consumerId === CONSUMER).length).toBeGreaterThan(0);
    expect(getCollectedFields(CONSUMER).length).toBeGreaterThan(0);

    const result = await eraseConsumerData(CONSUMER);

    expect(result.sessions).toBe(1);
    expect(result.audits).toBe(1);
    expect(result.documents.documents).toBeGreaterThan(0);
    expect(result.documents.confirmationSets).toBe(1);
    expect(result.freeze.profiles).toBe(1);
    expect(result.freeze.requests).toBe(1);
    expect(result.freeze.correspondence).toBe(1);
    expect(result.commandCenter.notifications).toBe(1);
    expect(result.commandCenter.preferences).toBe(1);
    expect(result.staff.reviewDecisions).toBe(1);
    expect(result.intakeFields).toBe(1);
    expect(result.tombstone).toBe(true);

    // Nothing of this consumer remains.
    expect(getSession(sessionId)).toBeUndefined();
    expect(listDocuments().filter((d) => d.consumerId === CONSUMER)).toHaveLength(0);
    expect(getAudit(runId)).toBeUndefined();
    expect(getFreezeProfile(CONSUMER)).toBeUndefined();
    expect(listFreezeCorrespondence().filter((c) => c.consumerId === CONSUMER)).toHaveLength(0);
    expect(listNotifications(CONSUMER)).toHaveLength(0);
    expect(listReviewDecisions().filter((d) => d.consumerId === CONSUMER)).toHaveLength(0);
    expect(getCollectedFields(CONSUMER)).toHaveLength(0);

    // The other consumer is untouched.
    expect(getAudit(other.runId)).toBeDefined();
    expect(getSession(other.sessionId)).toBeDefined();

    // Storage: unconfigured in tests, so the objects are
    // reported as failed-to-delete, never as deleted.
    expect(result.storage.length).toBe(3);
    expect(result.storage.every((s) => s.status === "failed")).toBe(true);
    expect(result.storage.every((s) => /not configured/i.test(s.detail ?? ""))).toBe(true);

    // Email: SMTP is NOT_CONFIGURED in tests, so the outcome is
    // recorded honestly — never claimed as sent.
    expect(result.email.status).toBe("not_sent_provider_not_configured");
    expect(result.email.detail).toMatch(/not sent/i);

    // Tombstone: one erasure_completed entry, counts only, no
    // personal data (no email address, no name).
    const tombstones = getOnboardingActivityLog().filter((e) => e.action === "erasure_completed");
    expect(tombstones).toHaveLength(1);
    expect(tombstones[0].consumerId).toBe(CONSUMER);
    expect(tombstones[0].detail).toMatch(/1 session\(s\)/);
    expect(tombstones[0].detail).toMatch(/not_sent_provider_not_configured/);
    expect(tombstones[0].detail).not.toContain(EMAIL);
    expect(tombstones[0].detail).not.toContain("Jordan");
  });

  it("a second erasure is a no-op that still succeeds (idempotent)", async () => {
    seedConsumer(CONSUMER, EMAIL);
    await eraseConsumerData(CONSUMER);
    const again = await eraseConsumerData(CONSUMER);
    expect(again.sessions).toBe(0);
    expect(again.audits).toBe(0);
    expect(again.documents.documents).toBe(0);
    expect(again.storage).toHaveLength(0);
    expect(again.email.status).toBe("blocked_no_email_on_file");
    expect(again.tombstone).toBe(true);
  });
});

describe("POST /api/privacy/erasure", () => {
  it("requires a session, erases only that session's consumer, and refuses the demo consumer", async () => {
    const { sessionId, runId } = seedConsumer(CONSUMER, EMAIL);
    const unknown = await postErasure(postReq({ sessionId: "sess-does-not-exist" }));
    expect(unknown.status).toBe(403);
    expect(getAudit(runId)).toBeDefined();

    const demoSession = createSession("synthetic-consumer");
    saveSession(demoSession);
    const demo = await postErasure(postReq({ sessionId: demoSession.id }));
    expect(demo.status).toBe(403);

    const res = await postErasure(postReq({ sessionId }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sessions: number; audits: number; tombstone: boolean };
    expect(body.sessions).toBe(1);
    expect(body.audits).toBe(1);
    expect(body.tombstone).toBe(true);
    expect(getAudit(runId)).toBeUndefined();
    expect(getSession(sessionId)).toBeUndefined();
  });
});
