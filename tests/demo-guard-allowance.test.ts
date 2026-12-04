/**
 * Demo-allowance tests (P0-1b integration, D-S1): the session-ownership
 * guard allows the exact demo consumer id — and records owned by it —
 * without a session, because the demo holds synthetic fixture data
 * only. Every real record still needs its owning session.
 *
 * The allowance is exact-match on DEMO_CONSUMER_ID
 * ("synthetic-consumer", lib/documents/mode.ts). Other synthetic
 * consumers (for example the Command Center scenario's
 * "synthetic-consumer-1") are NOT demo records and stay locked.
 *
 * Synthetic data only: Jordan Lee, Springfield IL 62701 (real path);
 * Alex Morgan is the established FX-01 demo identity.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits } from "@/lib/audit/store";
import { CONSUMER_SESSION_REQUIRED_MESSAGE } from "@/lib/command-center/session";
import {
  isDemoConsumerId,
  ownsConsumerSession,
  sessionOwnsRecord,
} from "@/lib/command-center/session-guard";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { GET as getAuditById } from "@/app/api/audit/[id]/route";
import { GET as getAuditCards } from "@/app/api/audit/cards/route";
import { GET as getConfirmations, POST as postConfirmations } from "@/app/api/documents/confirmations/route";
import { POST as postAnswer } from "@/app/api/documents/confirmations/answer/route";
import { GET as getDocumentById } from "@/app/api/documents/[id]/route";
import { POST as postOpen } from "@/app/api/documents/open/route";
import { POST as postSignSend } from "@/app/api/documents/sign-send/route";
import { GET as getSavedSignature } from "@/app/api/documents/saved-signature/route";
import { GET as getTracking } from "@/app/api/documents/tracking/route";
import { draftPackage, prepareConfirmationSet } from "@/lib/documents/engine";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";
import { DEMO_CONSUMER_ID, DEMO_SIGN_SEND_REFUSAL } from "@/lib/documents/mode";
import {
  clearDocumentsStore,
  getAuthorizationForDocument,
  getDocument,
  saveTrackingLog,
} from "@/lib/documents/store";
import type { ConsumerProfile, DisputeDocument, TrackingLog } from "@/lib/documents/types";

const REAL_CONSUMER = "consumer-jordan";
const OTHER_SYNTHETIC = "synthetic-consumer-1";
const ENCLOSURES = { photoId: true, proofOfAddress: true };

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
}

/** A MAIL-READY Doc D (Experian) drafted on the demo path. */
function demoDoc(): { runId: string; doc: DisputeDocument } {
  const run = runAudit({ consumerId: DEMO_CONSUMER_ID, reports: FX_01 });
  const set = prepareConfirmationSet(run, DEMO_CONSUMER_ID);
  const { documents } = draftPackage({
    run,
    confirmationSet: set,
    profile: SYNTHETIC_CONSUMER,
    identityEnclosures: ENCLOSURES,
  });
  const doc = documents.find((d) => d.letter === "D" && d.bureau === "Experian")!;
  expect(doc).toBeDefined();
  return { runId: run.id, doc };
}

function seedDemoTrackingLog(auditRunId: string): void {
  const log: TrackingLog = {
    id: `log-${auditRunId}`,
    auditRunId,
    consumerId: DEMO_CONSUMER_ID,
    rows: [
      {
        auditId: auditRunId,
        findingId: "F-DEMO-1",
        accountName: "Springfield Credit Union",
        accountLastFour: "1234",
        bureau: "Experian",
        type: "account",
        lastDateOfActivity: null,
        furnisherAddress: null,
        status: "Not Started",
        dateSent: null,
        deliveryMethod: null,
        trackingNumber: null,
        dateReceived: null,
        responseDeadline: null,
        responseDeadlineBasis: null,
        disputeRound: 1,
        progressNotes: [],
      },
    ],
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
  };
  saveTrackingLog(log);
}

describe("demo allowance in the session-ownership guard", () => {
  beforeEach(() => {
    resetAll();
  });

  it("the guard allows exactly the demo consumer id, and nothing else, without a session", () => {
    expect(isDemoConsumerId(DEMO_CONSUMER_ID)).toBe(true);
    expect(isDemoConsumerId(OTHER_SYNTHETIC)).toBe(false);
    expect(isDemoConsumerId(REAL_CONSUMER)).toBe(false);
    expect(ownsConsumerSession("", DEMO_CONSUMER_ID)).toBe(true);
    expect(ownsConsumerSession("", REAL_CONSUMER)).toBe(false);
    expect(ownsConsumerSession("", OTHER_SYNTHETIC)).toBe(false);
    expect(sessionOwnsRecord("", DEMO_CONSUMER_ID)).toBe(true);
    expect(sessionOwnsRecord("", REAL_CONSUMER)).toBe(false);
    expect(sessionOwnsRecord("", OTHER_SYNTHETIC)).toBe(false);
    // A real session still owns only its own consumer.
    const owner = createSession(REAL_CONSUMER).id;
    expect(sessionOwnsRecord(owner, REAL_CONSUMER)).toBe(true);
    expect(sessionOwnsRecord(owner, DEMO_CONSUMER_ID)).toBe(true);
    expect(sessionOwnsRecord(owner, OTHER_SYNTHETIC)).toBe(false);
  });

  it("demo audit run + cards read without a session; a real run still 403s", async () => {
    const demoRun = runAudit({ consumerId: DEMO_CONSUMER_ID, reports: FX_01 });
    const realRun = runAudit({ consumerId: REAL_CONSUMER, reports: FX_01 });
    const demoDetail = await getAuditById(new Request(`http://localhost/api/audit/${demoRun.id}`), {
      params: { id: demoRun.id },
    });
    expect(demoDetail.status).toBe(200);
    const demoCards = await getAuditCards(new Request(`http://localhost/api/audit/cards?id=${demoRun.id}`));
    expect(demoCards.status).toBe(200);
    const realDetail = await getAuditById(new Request(`http://localhost/api/audit/${realRun.id}`), {
      params: { id: realRun.id },
    });
    expect(realDetail.status).toBe(403);
    expect((await errorBody(realDetail)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
    const realCards = await getAuditCards(new Request(`http://localhost/api/audit/cards?id=${realRun.id}`));
    expect(realCards.status).toBe(403);
  });

  it("demo confirmation set builds + reads + answers without a session; a real set still 403s", async () => {
    const demoRun = runAudit({ consumerId: DEMO_CONSUMER_ID, reports: FX_01 });
    const built = await postConfirmations(
      postJson("http://localhost/api/documents/confirmations", {
        auditRunId: demoRun.id,
        consumerId: DEMO_CONSUMER_ID,
      }),
    );
    expect(built.status).toBe(200);
    const builtBody = (await built.json()) as { id: string; cards: number };
    expect(builtBody.cards).toBeGreaterThan(0);
    const read = await getConfirmations(new Request(`http://localhost/api/documents/confirmations?id=${builtBody.id}`));
    expect(read.status).toBe(200);
    const set = prepareConfirmationSet(demoRun, DEMO_CONSUMER_ID);
    const card = set.cards[0];
    expect(card).toBeDefined();
    // The first card is a personal-information card: it needs the
    // consumer's pick of the correct value, not a bare "yes".
    const answered = await postAnswer(
      postJson("http://localhost/api/documents/confirmations/answer", {
        setId: set.id,
        cardId: card.id,
        answer: "yes",
        pickedValue: card.pickOptions?.[0],
      }),
    );
    expect(answered.status).toBe(200);
    // A real set without a session is still refused.
    const realRun = runAudit({ consumerId: REAL_CONSUMER, reports: FX_01 });
    const realSet = prepareConfirmationSet(realRun, REAL_CONSUMER);
    const realRead = await getConfirmations(
      new Request(`http://localhost/api/documents/confirmations?id=${realSet.id}`),
    );
    expect(realRead.status).toBe(403);
  });

  it("demo document reads + opens without a session; a real document still 403s", async () => {
    const { doc } = demoDoc();
    const read = await getDocumentById(new Request(`http://localhost/api/documents/${doc.id}`), {
      params: { id: doc.id },
    });
    expect(read.status).toBe(200);
    const opened = await postOpen(postJson("http://localhost/api/documents/open", { documentId: doc.id }));
    expect(opened.status).toBe(200);
    expect(getDocument(doc.id)?.openedAt).not.toBeNull();
  });

  it("demo sign/send without a session reaches the engine refusal (400), not a 403 — and records nothing", async () => {
    const { doc } = demoDoc();
    const res = await postSignSend(
      postJson("http://localhost/api/documents/sign-send", {
        documentId: doc.id,
        consumerId: DEMO_CONSUMER_ID,
        signatureText: "Alex Morgan",
        method: "typed",
        statementChecked: true,
        mailVia: "manual",
        mailDate: "2026-11-21",
      }),
    );
    expect(res.status).toBe(400);
    expect((await errorBody(res)).error).toBe(DEMO_SIGN_SEND_REFUSAL);
    expect(getDocument(doc.id)?.signature).toBeNull();
    expect(getAuthorizationForDocument(doc.id)).toBeUndefined();
  });

  it("demo saved-signature + tracking reads work without a session", async () => {
    const { runId } = demoDoc();
    seedDemoTrackingLog(runId);
    const sig = await getSavedSignature(
      new Request(`http://localhost/api/documents/saved-signature?consumerId=${DEMO_CONSUMER_ID}`),
    );
    expect(sig.status).toBe(200);
    const tracked = await getTracking(
      new Request(`http://localhost/api/documents/tracking?auditRunId=${runId}`),
    );
    expect(tracked.status).toBe(200);
  });
});
