/**
 * P0-1b repair for D-S1 (remainder) — the consumer read endpoints
 * wave 1 did not lock.
 *
 * Every consumer read endpoint that takes a bare consumerId (or an
 * id that resolves to a consumer-owned record) now refuses with 403
 * and the shared plain-words message unless the request carries the
 * owning session id — the download-route ownership check
 * (session.consumerId must equal the record's consumerId). A wrong,
 * missing, or unknown session sees nothing and changes nothing;
 * the owning session keeps working.
 *
 * Locked here:
 * - GET /api/command-center/dashboard, GET+POST /api/command-center/notifications,
 *   GET+POST /api/command-center/consents, GET+POST /api/command-center/mail-received
 * - GET+POST /api/documents/tracking (consumerId and auditRunId forms)
 * - GET /api/regulatory/complaints
 * - GET+POST /api/documents/confirmations, POST /api/documents/confirmations/answer
 * - GET+POST+DELETE /api/documents/saved-signature
 * - POST /api/documents/sign-send, GET /api/documents/[id],
 *   POST /api/documents/open, POST /api/documents/regenerate
 * - GET /api/audit/[id], GET /api/audit/cards (the game-plan data routes)
 *
 * Synthetic data only: Jordan Lee, Springfield IL 62701.
 */
import { describe, it, expect, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits } from "@/lib/audit/store";
import { CONSUMER_SESSION_REQUIRED_MESSAGE } from "@/lib/command-center/session";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { clearCommandCenterStore, listNotifications, saveNotification, listMailReceived } from "@/lib/command-center/store";
import type { NotificationRecord } from "@/lib/command-center/types";
import { GET as getDashboard } from "@/app/api/command-center/dashboard/route";
import { GET as getNotifications, POST as postNotifications } from "@/app/api/command-center/notifications/route";
import { GET as getConsents, POST as postConsents } from "@/app/api/command-center/consents/route";
import { GET as getMailReceived, POST as postMailReceived } from "@/app/api/command-center/mail-received/route";
import { GET as getTracking, POST as postTracking } from "@/app/api/documents/tracking/route";
import { GET as getRegulatory } from "@/app/api/regulatory/complaints/route";
import { GET as getConfirmations, POST as postConfirmations } from "@/app/api/documents/confirmations/route";
import { POST as postAnswer } from "@/app/api/documents/confirmations/answer/route";
import { GET as getSavedSignature, POST as postSavedSignature, DELETE as deleteSavedSignature } from "@/app/api/documents/saved-signature/route";
import { POST as postSignSend } from "@/app/api/documents/sign-send/route";
import { GET as getDocumentById } from "@/app/api/documents/[id]/route";
import { POST as postOpen } from "@/app/api/documents/open/route";
import { POST as postRegenerate } from "@/app/api/documents/regenerate/route";
import { GET as getAuditById } from "@/app/api/audit/[id]/route";
import { GET as getAuditCards } from "@/app/api/audit/cards/route";
import { POST as postEscalate } from "@/app/api/documents/escalate/route";
import { recordConsent, getConsent, __clearConsentLedgerForTests } from "@/lib/foundation/consent";
import { draftPackage, openDocument, prepareConfirmationSet } from "@/lib/documents/engine";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";
import {
  clearDocumentsStore,
  getAuthorizationForDocument,
  getConfirmationSet,
  getDocument,
  getSavedSignature as getStoredSignature,
  listConfirmationSets,
  saveTrackingLog,
} from "@/lib/documents/store";
import type { ConsumerProfile, DisputeDocument, TrackingLog } from "@/lib/documents/types";
import { clearFreezeStore, saveFreezeComplaint } from "@/lib/freeze/store";
import type { FreezeComplaint } from "@/lib/freeze/types";

const CONSUMER = "consumer-jordan";
const OTHER_CONSUMER = "synthetic-consumer-1";
const TRACKING = "9407110200000000000001";

const JORDAN_LEE: ConsumerProfile = {
  legalName: "Jordan Lee",
  street: "456 Oak Ave",
  city: "Springfield",
  state: "IL",
  zip: "62701",
  phone: "555-987-6543",
  email: "jordan.lee@example.com",
  dateOfBirth: "1990-01-15",
  ssnLastFour: "1234",
};

function postJson(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function errorBody(res: Response): Promise<{ error?: string }> {
  return (await res.json()) as { error?: string };
}

function resetAll() {
  __clearStoreForTests();
  clearAudits();
  clearDocumentsStore();
  clearCommandCenterStore();
  clearFreezeStore();
  __clearConsentLedgerForTests();
}

/** A seeded tracking log for the consumer, in the wave-1 shape. */
function seedTrackingLog(consumerId: string, auditRunId: string): void {
  const log: TrackingLog = {
    id: `log-${auditRunId}`,
    auditRunId,
    consumerId,
    rows: [
      {
        auditId: auditRunId,
        findingId: "F-LOCKDOWN-1",
        accountName: "Springfield Credit Union",
        accountLastFour: "1234",
        bureau: "Experian",
        type: "account",
        lastDateOfActivity: null,
        furnisherAddress: null,
        status: "Dispute Sent",
        dateSent: "2026-10-01",
        deliveryMethod: "certified",
        trackingNumber: null,
        dateReceived: "2026-10-01",
        responseDeadline: "2026-11-01",
        responseDeadlineBasis: "test",
        disputeRound: 1,
        progressNotes: [],
      },
    ],
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  };
  saveTrackingLog(log);
}

/** A MAIL-READY Doc D (Experian) drafted on the real path. */
function realDoc(consumerId: string): DisputeDocument {
  const run = runAudit({ consumerId, reports: FX_01 });
  const set = prepareConfirmationSet(run, consumerId);
  const { documents } = draftPackage({
    run,
    confirmationSet: set,
    profile: JORDAN_LEE,
    identityEnclosures: { photoId: true, proofOfAddress: true },
  });
  const doc = documents.find((d) => d.letter === "D" && d.bureau === "Experian")!;
  expect(doc).toBeDefined();
  return doc;
}

describe("command-center dashboard — session ownership", () => {
  let owner: string;
  let other: string;

  beforeEach(() => {
    resetAll();
    owner = createSession(CONSUMER).id;
    other = createSession(OTHER_CONSUMER).id;
  });

  it("GET with a missing, unknown, or other consumer's session → 403 and no snapshot", async () => {
    for (const [name, url] of [
      ["missing session", `http://localhost/api/command-center/dashboard?consumerId=${CONSUMER}`],
      ["unknown session", `http://localhost/api/command-center/dashboard?consumerId=${CONSUMER}&sessionId=sess_nope`],
      ["other consumer's session", `http://localhost/api/command-center/dashboard?consumerId=${CONSUMER}&sessionId=${other}`],
    ] as const) {
      const res = await getDashboard(new Request(url));
      expect(res.status, name).toBe(403);
      const body = await errorBody(res);
      expect(body.error, name).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
      expect(body, name).not.toHaveProperty("nextAction");
      expect(body, name).not.toHaveProperty("enforcement");
    }
  });

  it("GET with the owning session → 200 with that consumer's snapshot", async () => {
    const res = await getDashboard(
      new Request(`http://localhost/api/command-center/dashboard?consumerId=${CONSUMER}&sessionId=${owner}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { consumerId: string; nextAction: { state: number } };
    expect(body.consumerId).toBe(CONSUMER);
    expect(body.nextAction).toBeDefined();
  });
});

describe("command-center notifications — session ownership", () => {
  let owner: string;
  let other: string;

  beforeEach(() => {
    resetAll();
    owner = createSession(CONSUMER).id;
    other = createSession(OTHER_CONSUMER).id;
    const seeded: NotificationRecord = {
      id: "notif-lockdown-1",
      consumerId: CONSUMER,
      event: "audit_complete",
      eventKey: `${CONSUMER}:audit_complete:seed`,
      body: "Your audit is complete. Review what was found and answer the confirmation questions next.",
      preview: "Your audit is complete.",
      link: "/audit",
      triggerRecord: "audit-seed",
      digest: false,
      deliveries: [
        { channel: "in_app", status: "delivered_in_app", attemptedAt: "2026-11-20T00:00:00.000Z", reason: "delivered in-app" },
      ],
      createdAt: "2026-11-20T00:00:00.000Z",
    };
    saveNotification(seeded);
  });

  it("GET with a missing, unknown, or other consumer's session → 403 and no notifications", async () => {
    for (const [name, url] of [
      ["missing session", `http://localhost/api/command-center/notifications?consumerId=${CONSUMER}`],
      ["unknown session", `http://localhost/api/command-center/notifications?consumerId=${CONSUMER}&sessionId=sess_nope`],
      ["other consumer's session", `http://localhost/api/command-center/notifications?consumerId=${CONSUMER}&sessionId=${other}`],
    ] as const) {
      const res = await getNotifications(new Request(url));
      expect(res.status, name).toBe(403);
      const body = await errorBody(res);
      expect(body.error, name).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
      expect(body, name).not.toHaveProperty("notifications");
    }
    expect(listNotifications(CONSUMER)).toHaveLength(1);
  });

  it("GET with the owning session → 200 with that consumer's notifications", async () => {
    const res = await getNotifications(
      new Request(`http://localhost/api/command-center/notifications?consumerId=${CONSUMER}&sessionId=${owner}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { notifications: { id: string }[] };
    expect(body.notifications.map((n) => n.id)).toContain("notif-lockdown-1");
  });

  it("POST with a missing or other consumer's session → 403 and nothing fires", async () => {
    const missing = await postNotifications(
      postJson("http://localhost/api/command-center/notifications", {
        consumerId: CONSUMER,
        event: "audit_complete",
        triggerRecord: "audit-seed",
      }),
    );
    expect(missing.status).toBe(403);
    expect((await errorBody(missing)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);

    const wrong = await postNotifications(
      postJson("http://localhost/api/command-center/notifications", {
        consumerId: CONSUMER,
        event: "audit_complete",
        triggerRecord: "audit-seed",
        sessionId: other,
      }),
    );
    expect(wrong.status).toBe(403);
    expect((await errorBody(wrong)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
    expect(listNotifications(CONSUMER)).toHaveLength(1);
  });

  it("POST with the owning session passes the session gate (an unevidenced event is refused on evidence, not identity)", async () => {
    const res = await postNotifications(
      postJson("http://localhost/api/command-center/notifications", {
        consumerId: CONSUMER,
        event: "audit_complete",
        triggerRecord: "audit-that-does-not-exist",
        sessionId: owner,
      }),
    );
    // Not 403: the owning session was accepted, and the refusal is
    // the evidence check (422), never an identity leak.
    expect(res.status).toBe(422);
    expect(listNotifications(CONSUMER)).toHaveLength(1);
  });
});

describe("command-center consents — session ownership", () => {
  let owner: string;
  let other: string;

  beforeEach(() => {
    resetAll();
    owner = createSession(CONSUMER).id;
    other = createSession(OTHER_CONSUMER).id;
  });

  it("GET with a missing, unknown, or other consumer's session → 403 and no ledger", async () => {
    recordConsent({ consumerId: CONSUMER, scope: "credit_report_upload_and_analysis", grantedAt: "2026-11-17T00:00:00.000Z" });
    for (const [name, url] of [
      ["missing session", `http://localhost/api/command-center/consents?consumerId=${CONSUMER}`],
      ["unknown session", `http://localhost/api/command-center/consents?consumerId=${CONSUMER}&sessionId=sess_nope`],
      ["other consumer's session", `http://localhost/api/command-center/consents?consumerId=${CONSUMER}&sessionId=${other}`],
    ] as const) {
      const res = await getConsents(new Request(url));
      expect(res.status, name).toBe(403);
      const body = await errorBody(res);
      expect(body.error, name).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
      expect(body, name).not.toHaveProperty("consents");
    }
  });

  it("GET with the owning session → 200 with that consumer's ledger, and revoke works only for the owner", async () => {
    const recorded = recordConsent({ consumerId: CONSUMER, scope: "credit_report_upload_and_analysis", grantedAt: "2026-11-17T00:00:00.000Z" });
    const res = await getConsents(
      new Request(`http://localhost/api/command-center/consents?consumerId=${CONSUMER}&sessionId=${owner}`),
    );
    expect(res.status).toBe(200);
    const listed = (await res.json()) as { consents: { id: string }[] };
    expect(listed.consents.map((c) => c.id)).toContain(recorded.id);

    const wrong = await postConsents(
      postJson("http://localhost/api/command-center/consents", {
        consumerId: CONSUMER,
        id: recorded.id,
        action: "revoke",
        sessionId: other,
      }),
    );
    expect(wrong.status).toBe(403);
    expect(getConsent(recorded.id)?.revokedAt).toBeNull();

    const revoked = await postConsents(
      postJson("http://localhost/api/command-center/consents", {
        consumerId: CONSUMER,
        id: recorded.id,
        action: "revoke",
        sessionId: owner,
      }),
    );
    expect(revoked.status).toBe(200);
    expect(getConsent(recorded.id)?.revokedAt).not.toBeNull();
  });
});

describe("command-center mail-received — session ownership", () => {
  let owner: string;
  let other: string;

  beforeEach(() => {
    resetAll();
    owner = createSession(CONSUMER).id;
    other = createSession(OTHER_CONSUMER).id;
  });

  it("GET with a missing, unknown, or other consumer's session → 403 and no markers", async () => {
    for (const [name, url] of [
      ["missing session", `http://localhost/api/command-center/mail-received?consumerId=${CONSUMER}`],
      ["unknown session", `http://localhost/api/command-center/mail-received?consumerId=${CONSUMER}&sessionId=sess_nope`],
      ["other consumer's session", `http://localhost/api/command-center/mail-received?consumerId=${CONSUMER}&sessionId=${other}`],
    ] as const) {
      const res = await getMailReceived(new Request(url));
      expect(res.status, name).toBe(403);
      const body = await errorBody(res);
      expect(body.error, name).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
      expect(body, name).not.toHaveProperty("markers");
    }
  });

  it("POST create with the owning session records a marker; without one it records nothing", async () => {
    const wrong = await postMailReceived(
      postJson("http://localhost/api/command-center/mail-received", {
        consumerId: CONSUMER,
        bureau: "Experian",
        sessionId: other,
      }),
    );
    expect(wrong.status).toBe(403);
    expect(listMailReceived(CONSUMER)).toHaveLength(0);

    const created = await postMailReceived(
      postJson("http://localhost/api/command-center/mail-received", {
        consumerId: CONSUMER,
        bureau: "Experian",
        sessionId: owner,
      }),
    );
    expect(created.status).toBe(200);
    const marker = (await created.json()) as { marker: { id: string; consumerId: string; resolvedAt: string | null } };
    expect(marker.marker.consumerId).toBe(CONSUMER);
    expect(marker.marker.resolvedAt).toBeNull();

    const listed = await getMailReceived(
      new Request(`http://localhost/api/command-center/mail-received?consumerId=${CONSUMER}&sessionId=${owner}`),
    );
    expect(listed.status).toBe(200);
    expect(((await listed.json()) as { markers: { id: string }[] }).markers.map((m) => m.id)).toContain(marker.marker.id);

    const wrongResolve = await postMailReceived(
      postJson("http://localhost/api/command-center/mail-received", {
        resolve: true,
        id: marker.marker.id,
        sessionId: other,
      }),
    );
    expect(wrongResolve.status).toBe(403);
    expect(listMailReceived(CONSUMER)[0]?.resolvedAt).toBeNull();

    const resolved = await postMailReceived(
      postJson("http://localhost/api/command-center/mail-received", {
        resolve: true,
        id: marker.marker.id,
        sessionId: owner,
      }),
    );
    expect(resolved.status).toBe(200);
    expect(listMailReceived(CONSUMER)[0]?.resolvedAt).not.toBeNull();
  });
});

describe("documents tracking — session ownership", () => {
  let owner: string;
  let other: string;

  beforeEach(() => {
    resetAll();
    owner = createSession(CONSUMER).id;
    other = createSession(OTHER_CONSUMER).id;
    seedTrackingLog(CONSUMER, "audit-lockdown-1");
  });

  it("GET by consumerId with a missing, unknown, or other consumer's session → 403 and no logs", async () => {
    for (const [name, url] of [
      ["missing session", `http://localhost/api/documents/tracking?consumerId=${CONSUMER}`],
      ["unknown session", `http://localhost/api/documents/tracking?consumerId=${CONSUMER}&sessionId=sess_nope`],
      ["other consumer's session", `http://localhost/api/documents/tracking?consumerId=${CONSUMER}&sessionId=${other}`],
    ] as const) {
      const res = await getTracking(new Request(url));
      expect(res.status, name).toBe(403);
      const body = await errorBody(res);
      expect(body.error, name).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
      expect(body, name).not.toHaveProperty("logs");
    }
  });

  it("GET by auditRunId with the owning session → 200; with another consumer's session → 403", async () => {
    const owned = await getTracking(
      new Request(`http://localhost/api/documents/tracking?auditRunId=audit-lockdown-1&sessionId=${owner}`),
    );
    expect(owned.status).toBe(200);
    const body = (await owned.json()) as { log: { consumerId: string } };
    expect(body.log.consumerId).toBe(CONSUMER);

    const wrong = await getTracking(
      new Request(`http://localhost/api/documents/tracking?auditRunId=audit-lockdown-1&sessionId=${other}`),
    );
    expect(wrong.status).toBe(403);
    expect((await errorBody(wrong)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);

    const missing = await getTracking(new Request(`http://localhost/api/documents/tracking?auditRunId=audit-lockdown-1`));
    expect(missing.status).toBe(403);
  });

  it("GET by consumerId with the owning session → 200 with that consumer's logs", async () => {
    const res = await getTracking(
      new Request(`http://localhost/api/documents/tracking?consumerId=${CONSUMER}&sessionId=${owner}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { logs: { log: { rows: { findingId: string }[] } }[] };
    expect(body.logs).toHaveLength(1);
    expect(body.logs[0].log.rows[0].findingId).toBe("F-LOCKDOWN-1");
  });

  it("POST with a missing or other consumer's session → 403 and the row is unchanged", async () => {
    const update = {
      auditRunId: "audit-lockdown-1",
      findingId: "F-LOCKDOWN-1",
      status: "Response Received",
      note: "Bureau answered.",
    };
    const wrong = await postTracking(postJson("http://localhost/api/documents/tracking", { ...update, sessionId: other }));
    expect(wrong.status).toBe(403);
    const missing = await postTracking(postJson("http://localhost/api/documents/tracking", update));
    expect(missing.status).toBe(403);

    const owned = await postTracking(postJson("http://localhost/api/documents/tracking", { ...update, sessionId: owner }));
    expect(owned.status).toBe(200);
    const body = (await owned.json()) as { log: { rows: { status: string; progressNotes: { note: string }[] }[] } };
    expect(body.log.rows[0].status).toBe("Response Received");
    expect(body.log.rows[0].progressNotes.map((n) => n.note)).toContain("Bureau answered.");
  });
});

describe("regulatory complaints — session ownership", () => {
  let owner: string;
  let other: string;

  beforeEach(() => {
    resetAll();
    owner = createSession(CONSUMER).id;
    other = createSession(OTHER_CONSUMER).id;
    saveFreezeComplaint({
      id: "comp-lockdown",
      consumerId: CONSUMER,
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
  });

  it("GET with a missing, unknown, or other consumer's session → 403 and no complaints", async () => {
    for (const [name, url] of [
      ["missing session", `http://localhost/api/regulatory/complaints?consumerId=${CONSUMER}`],
      ["unknown session", `http://localhost/api/regulatory/complaints?consumerId=${CONSUMER}&sessionId=sess_nope`],
      ["other consumer's session", `http://localhost/api/regulatory/complaints?consumerId=${CONSUMER}&sessionId=${other}`],
    ] as const) {
      const res = await getRegulatory(new Request(url));
      expect(res.status, name).toBe(403);
      const body = await errorBody(res);
      expect(body.error, name).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
      expect(body, name).not.toHaveProperty("freezeComplaints");
      expect(body, name).not.toHaveProperty("disputeComplaints");
    }
  });

  it("GET with the owning session → 200 with that consumer's complaints", async () => {
    const res = await getRegulatory(
      new Request(`http://localhost/api/regulatory/complaints?consumerId=${CONSUMER}&sessionId=${owner}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { freezeComplaints: { id: string }[]; disputeComplaints: unknown[] };
    expect(body.freezeComplaints.map((c) => c.id)).toContain("comp-lockdown");
    expect(body.disputeComplaints).toEqual([]);
  });
});

describe("documents confirmations — session ownership", () => {
  let owner: string;
  let other: string;

  beforeEach(() => {
    resetAll();
    owner = createSession(CONSUMER).id;
    other = createSession(OTHER_CONSUMER).id;
  });

  it("POST with a missing or other consumer's session → 403 and no set is built", async () => {
    const run = runAudit({ consumerId: CONSUMER, reports: FX_01 });
    const missing = await postConfirmations(
      postJson("http://localhost/api/documents/confirmations", { auditRunId: run.id, consumerId: CONSUMER }),
    );
    expect(missing.status).toBe(403);
    expect((await errorBody(missing)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);

    const wrong = await postConfirmations(
      postJson("http://localhost/api/documents/confirmations", {
        auditRunId: run.id,
        consumerId: CONSUMER,
        sessionId: other,
      }),
    );
    expect(wrong.status).toBe(403);
    expect(listConfirmationSets()).toEqual([]);
  });

  it("POST with the owning session → 200, and GET by set id works only for the owner", async () => {
    const run = runAudit({ consumerId: CONSUMER, reports: FX_01 });
    const res = await postConfirmations(
      postJson("http://localhost/api/documents/confirmations", {
        auditRunId: run.id,
        consumerId: CONSUMER,
        sessionId: owner,
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; cardsDetail: unknown[] };
    expect(body.cardsDetail.length).toBeGreaterThan(0);

    const wrong = await getConfirmations(
      new Request(`http://localhost/api/documents/confirmations?id=${body.id}&sessionId=${other}`),
    );
    expect(wrong.status).toBe(403);
    expect((await errorBody(wrong)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);

    const missing = await getConfirmations(new Request(`http://localhost/api/documents/confirmations?id=${body.id}`));
    expect(missing.status).toBe(403);

    const owned = await getConfirmations(
      new Request(`http://localhost/api/documents/confirmations?id=${body.id}&sessionId=${owner}`),
    );
    expect(owned.status).toBe(200);
    const ownedBody = (await owned.json()) as { set: { id: string; consumerId: string } };
    expect(ownedBody.set.id).toBe(body.id);
    expect(ownedBody.set.consumerId).toBe(CONSUMER);
  });

  it("POST answer with a missing or other consumer's session → 403 and the card is unanswered", async () => {
    const run = runAudit({ consumerId: CONSUMER, reports: FX_01 });
    const set = prepareConfirmationSet(run, CONSUMER);
    // A card still waiting for an answer (face-of-report cards are
    // pre-marked "ready" and never take a "no" the same way).
    const card = set.cards.find((c) => c.answer === null)!;
    expect(card).toBeDefined();
    const before = getConfirmationSet(set.id)?.cards.find((c) => c.id === card.id)?.answer;
    expect(before).toBeNull();

    const wrong = await postAnswer(
      postJson("http://localhost/api/documents/confirmations/answer", {
        setId: set.id,
        cardId: card.id,
        answer: "no",
        sessionId: other,
      }),
    );
    expect(wrong.status).toBe(403);
    expect((await errorBody(wrong)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
    expect(getConfirmationSet(set.id)?.cards.find((c) => c.id === card.id)?.answer).toBe(before);

    const missing = await postAnswer(
      postJson("http://localhost/api/documents/confirmations/answer", {
        setId: set.id,
        cardId: card.id,
        answer: "no",
      }),
    );
    expect(missing.status).toBe(403);
    expect(getConfirmationSet(set.id)?.cards.find((c) => c.id === card.id)?.answer).toBe(before);

    const owned = await postAnswer(
      postJson("http://localhost/api/documents/confirmations/answer", {
        setId: set.id,
        cardId: card.id,
        answer: "no",
        sessionId: owner,
      }),
    );
    expect(owned.status).toBe(200);
    expect(getConfirmationSet(set.id)?.cards.find((c) => c.id === card.id)?.answer).toBe("no");
  });
});

describe("saved signature — session ownership", () => {
  let owner: string;
  let other: string;

  beforeEach(() => {
    resetAll();
    owner = createSession(CONSUMER).id;
    other = createSession(OTHER_CONSUMER).id;
  });

  it("GET/POST/DELETE with a missing or other consumer's session → 403 and nothing is read, saved, or removed", async () => {
    const missingGet = await getSavedSignature(new Request(`http://localhost/api/documents/saved-signature?consumerId=${CONSUMER}`));
    expect(missingGet.status).toBe(403);
    const wrongGet = await getSavedSignature(
      new Request(`http://localhost/api/documents/saved-signature?consumerId=${CONSUMER}&sessionId=${other}`),
    );
    expect(wrongGet.status).toBe(403);

    const wrongPost = await postSavedSignature(
      postJson("http://localhost/api/documents/saved-signature", {
        consumerId: CONSUMER,
        signatureText: "Jordan Lee",
        method: "typed",
        sessionId: other,
      }),
    );
    expect(wrongPost.status).toBe(403);
    expect(getStoredSignature(CONSUMER)).toBeUndefined();

    const saved = await postSavedSignature(
      postJson("http://localhost/api/documents/saved-signature", {
        consumerId: CONSUMER,
        signatureText: "Jordan Lee",
        method: "typed",
        sessionId: owner,
      }),
    );
    expect(saved.status).toBe(200);
    expect(getStoredSignature(CONSUMER)?.signatureText).toBe("Jordan Lee");

    const wrongDelete = await deleteSavedSignature(
      new Request(`http://localhost/api/documents/saved-signature?consumerId=${CONSUMER}&sessionId=${other}`),
    );
    expect(wrongDelete.status).toBe(403);
    expect(getStoredSignature(CONSUMER)?.signatureText).toBe("Jordan Lee");

    const ownedGet = await getSavedSignature(
      new Request(`http://localhost/api/documents/saved-signature?consumerId=${CONSUMER}&sessionId=${owner}`),
    );
    expect(ownedGet.status).toBe(200);
    expect(((await ownedGet.json()) as { saved: { signatureText: string } }).saved.signatureText).toBe("Jordan Lee");

    const ownedDelete = await deleteSavedSignature(
      new Request(`http://localhost/api/documents/saved-signature?consumerId=${CONSUMER}&sessionId=${owner}`),
    );
    expect(ownedDelete.status).toBe(200);
    expect(getStoredSignature(CONSUMER)).toBeUndefined();
  });
});

describe("documents by id, open, regenerate, sign-send — session ownership", () => {
  let owner: string;
  let other: string;

  beforeEach(() => {
    resetAll();
    owner = createSession(CONSUMER).id;
    other = createSession(OTHER_CONSUMER).id;
  });

  it("GET /api/documents/<id> with a missing or other consumer's session → 403; owner → 200; unknown id → 404", async () => {
    const doc = realDoc(CONSUMER);
    const missing = await getDocumentById(
      new Request(`http://localhost/api/documents/${doc.id}`),
      { params: { id: doc.id } },
    );
    expect(missing.status).toBe(403);
    expect((await errorBody(missing)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);

    const wrong = await getDocumentById(
      new Request(`http://localhost/api/documents/${doc.id}?sessionId=${other}`),
      { params: { id: doc.id } },
    );
    expect(wrong.status).toBe(403);

    const unknown = await getDocumentById(
      new Request(`http://localhost/api/documents/doc_nope?sessionId=${owner}`),
      { params: { id: "doc_nope" } },
    );
    expect(unknown.status).toBe(404);

    const owned = await getDocumentById(
      new Request(`http://localhost/api/documents/${doc.id}?sessionId=${owner}`),
      { params: { id: doc.id } },
    );
    expect(owned.status).toBe(200);
    expect(((await owned.json()) as { id: string }).id).toBe(doc.id);
  });

  it("POST /api/documents/open with a missing or other consumer's session → 403 and openedAt stays null", async () => {
    const doc = realDoc(CONSUMER);
    expect(getDocument(doc.id)?.openedAt).toBeNull();

    const wrong = await postOpen(
      postJson("http://localhost/api/documents/open", { documentId: doc.id, sessionId: other }),
    );
    expect(wrong.status).toBe(403);
    expect(getDocument(doc.id)?.openedAt).toBeNull();

    const owned = await postOpen(
      postJson("http://localhost/api/documents/open", { documentId: doc.id, sessionId: owner }),
    );
    expect(owned.status).toBe(200);
    expect(getDocument(doc.id)?.openedAt).not.toBeNull();
  });

  it("POST /api/documents/regenerate with a missing or other consumer's session → 403 and the version is unchanged", async () => {
    const run = runAudit({ consumerId: CONSUMER, reports: FX_01 });
    const set = prepareConfirmationSet(run, CONSUMER);
    const escalated = await postEscalate(
      postJson("http://localhost/api/documents/escalate", {
        auditRunId: run.id,
        confirmationSetId: set.id,
        sessionId: owner,
        profile: SYNTHETIC_CONSUMER,
        approvals: [{ type: "F", companyName: "Old Store Card" }],
        desiredResolution: "Delete the inaccurate items and report the result in writing.",
      }),
    );
    expect(escalated.status).toBe(200);
    const docId = ((await escalated.json()) as { complaints: { id: string }[] }).complaints[0].id;
    expect(getDocument(docId)?.version).toBe(1);

    const wrong = await postRegenerate(
      postJson("http://localhost/api/documents/regenerate", { documentId: docId, sessionId: other }),
    );
    expect(wrong.status).toBe(403);
    expect(getDocument(docId)?.version).toBe(1);

    const owned = await postRegenerate(
      postJson("http://localhost/api/documents/regenerate", { documentId: docId, sessionId: owner }),
    );
    expect(owned.status).toBe(200);
    expect(((await owned.json()) as { version: number }).version).toBe(2);
  });

  it("POST /api/documents/sign-send with a missing or other consumer's session → 403 and nothing is signed or mailed", async () => {
    const doc = realDoc(CONSUMER);
    openDocument(doc.id);
    const base = {
      documentId: doc.id,
      consumerId: CONSUMER,
      signatureText: "Jordan Lee",
      method: "typed" as const,
      statementChecked: true,
      mailVia: "manual" as const,
      trackingNumber: TRACKING,
      mailDate: "2026-12-02",
    };
    const missing = await postSignSend(postJson("http://localhost/api/documents/sign-send", base));
    expect(missing.status).toBe(403);
    expect((await errorBody(missing)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);

    const wrong = await postSignSend(
      postJson("http://localhost/api/documents/sign-send", { ...base, sessionId: other }),
    );
    expect(wrong.status).toBe(403);
    expect(getDocument(doc.id)?.signature).toBeNull();
    expect(getAuthorizationForDocument(doc.id)).toBeUndefined();

    // A session for another consumer cannot sign this consumer's
    // letter even when it names the other consumer.
    const crossConsumer = await postSignSend(
      postJson("http://localhost/api/documents/sign-send", {
        ...base,
        consumerId: OTHER_CONSUMER,
        sessionId: owner,
      }),
    );
    expect(crossConsumer.status).toBe(403);
    expect(getDocument(doc.id)?.signature).toBeNull();

    const owned = await postSignSend(
      postJson("http://localhost/api/documents/sign-send", { ...base, sessionId: owner }),
    );
    expect(owned.status).toBe(200);
    const body = (await owned.json()) as { mail: { status: string } };
    expect(body.mail.status).toBe("mailed_manual");
    expect(getDocument(doc.id)?.signature).not.toBeNull();
    expect(getAuthorizationForDocument(doc.id)).toBeDefined();
  });
});

describe("audit detail and cards (game-plan data routes) — session ownership", () => {
  let owner: string;
  let other: string;

  beforeEach(() => {
    resetAll();
    owner = createSession(CONSUMER).id;
    other = createSession(OTHER_CONSUMER).id;
  });

  it("GET /api/audit/<id> with a missing, unknown, or other consumer's session → 403; owner → 200; unknown run → 404", async () => {
    const run = runAudit({ consumerId: CONSUMER, reports: FX_01 });
    for (const [name, url] of [
      ["missing session", `http://localhost/api/audit/${run.id}`],
      ["unknown session", `http://localhost/api/audit/${run.id}?sessionId=sess_nope`],
      ["other consumer's session", `http://localhost/api/audit/${run.id}?sessionId=${other}`],
    ] as const) {
      const res = await getAuditById(new Request(url), { params: { id: run.id } });
      expect(res.status, name).toBe(403);
      expect((await errorBody(res)).error, name).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
    }
    const unknown = await getAuditById(new Request(`http://localhost/api/audit/audit_nope?sessionId=${owner}`), {
      params: { id: "audit_nope" },
    });
    expect(unknown.status).toBe(404);
    const owned = await getAuditById(
      new Request(`http://localhost/api/audit/${run.id}?sessionId=${owner}`),
      { params: { id: run.id } },
    );
    expect(owned.status).toBe(200);
    expect(((await owned.json()) as { id: string; consumerId: string }).consumerId).toBe(CONSUMER);
  });

  it("GET /api/audit/cards with a missing or other consumer's session → 403; owner → 200 with grouped cards", async () => {
    const run = runAudit({ consumerId: CONSUMER, reports: FX_01 });
    const missing = await getAuditCards(new Request(`http://localhost/api/audit/cards?id=${run.id}`));
    expect(missing.status).toBe(403);
    const wrong = await getAuditCards(
      new Request(`http://localhost/api/audit/cards?id=${run.id}&sessionId=${other}`),
    );
    expect(wrong.status).toBe(403);
    const owned = await getAuditCards(
      new Request(`http://localhost/api/audit/cards?id=${run.id}&sessionId=${owner}`),
    );
    expect(owned.status).toBe(200);
    const body = (await owned.json()) as { auditId: string; cards: Record<string, unknown[]> };
    expect(body.auditId).toBe(run.id);
    expect(Object.values(body.cards).flat().length).toBeGreaterThan(0);
  });
});

describe("consumer pages send the session and explain the no-session state", () => {
  function readPage(rel: string): string {
    return fs.readFileSync(path.resolve(__dirname, `../${rel}`), "utf-8");
  }

  it("command-center loads nothing without a session and sends sessionId on dashboard, notifications, and mail-received", () => {
    const src = readPage("app/command-center/page.tsx");
    expect(src).toContain("sessionId=${encodeURIComponent(sid)}");
    expect(src).toContain("CONSUMER_SESSION_REQUIRED_MESSAGE");
    expect(src).not.toContain("void refresh(DEMO_CONSUMER_ID)");
    expect(src).toContain("consumerId,\n      sessionId,\n      bureau: mailBureau");
  });

  it("consents-settings loads nothing without a session and sends sessionId on consents reads and revokes", () => {
    const src = readPage("app/consents-settings/page.tsx");
    expect(src).toContain("sessionId=${encodeURIComponent(sid)}");
    expect(src).toContain("CONSUMER_SESSION_REQUIRED_MESSAGE");
    expect(src).not.toContain("void refresh(DEMO_CONSUMER_ID)");
    expect(src).toContain("{ consumerId, sessionId, id, action: \"revoke\" }");
  });

  it("tracking and regulatory load nothing without a session and send sessionId on their reads", () => {
    for (const rel of ["app/tracking/page.tsx", "app/regulatory/page.tsx"]) {
      const src = readPage(rel);
      expect(src, rel).toContain("sessionId=${encodeURIComponent(sid)}");
      expect(src, rel).toContain("sessionId, setSessionId");
      expect(src, rel).toContain("CONSUMER_SESSION_REQUIRED_MESSAGE");
      expect(src, rel).not.toContain("void refresh(DEMO_CONSUMER_ID)");
    }
  });

  it("game-plan sends sessionId on its audit and tracking loads", () => {
    const src = readPage("app/game-plan/page.tsx");
    expect(src).toContain("`/api/audit/${encodeURIComponent(auditRunId)}?sessionId=${encodeURIComponent(sid)}`");
    expect(src).toContain("`/api/documents/tracking?auditRunId=${encodeURIComponent(auditRunId)}&sessionId=${encodeURIComponent(sid)}`");
  });
});
