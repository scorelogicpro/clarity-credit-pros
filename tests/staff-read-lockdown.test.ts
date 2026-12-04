/**
 * P0-1 repair for D-S1 — staff reads and consumer reads locked.
 *
 * Staff: every /api/staff/* GET (queues, consumers, compliance,
 * admin, case, consumer-screen, staff messages, review) refuses
 * with 403 and the plain-words sign-in message before any
 * validation or data access — the same gate as the mutations,
 * now enforced by real staff sign-in (Phase 2, item 5). The
 * queues deadline sweep does not run on a denied request.
 *
 * Consumer: /api/messages and /api/command-center/preferences
 * refuse with 403 unless the request carries a session id for the
 * consumer being read or changed (the download-route ownership
 * check: session.consumerId must equal the consumerId). A wrong or
 * missing session sees nothing and changes nothing; the owning
 * session keeps working.
 *
 * Synthetic data only: Jordan Lee, Springfield IL 62701.
 */
import { describe, it, expect, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { GET as getQueues } from "@/app/api/staff/queues/route";
import { GET as getConsumers } from "@/app/api/staff/consumers/route";
import { GET as getCompliance } from "@/app/api/staff/compliance/route";
import { GET as getAdmin } from "@/app/api/staff/admin/route";
import { GET as getCase } from "@/app/api/staff/case/route";
import { GET as getConsumerScreen } from "@/app/api/staff/consumer-screen/route";
import { GET as getStaffMessages } from "@/app/api/staff/messages/route";
import { GET as getReview } from "@/app/api/staff/review/route";
import { POST as postDecisions } from "@/app/api/staff/decisions/route";
import {
  GET as getMessages,
  POST as postMessages,
} from "@/app/api/messages/route";
import {
  GET as getPreferences,
  POST as postPreferences,
} from "@/app/api/command-center/preferences/route";
import {
  STAFF_SIGN_IN_REQUIRED_MESSAGE,
} from "@/lib/staff/auth";
import {
  CONSUMER_SESSION_REQUIRED_MESSAGE,
} from "@/lib/command-center/session";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import {
  clearMessageThreads,
  listThread,
  postConsumerMessage,
} from "@/lib/staff/messages";
import { getOrDefaultPreferences } from "@/lib/command-center/preferences";
import { clearCommandCenterStore } from "@/lib/command-center/store";
import {
  clearDocumentsStore,
  listEscalations,
  saveTrackingLog,
} from "@/lib/documents/store";
import { sweepPastDeadlineEscalations } from "@/lib/staff/queues";
import type { TrackingLog } from "@/lib/documents/types";

const CONSUMER = "consumer-jordan";
const OTHER_CONSUMER = "synthetic-consumer-1";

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

/** A tracking log with one row past its response deadline, so the
 *  queues sweep would create an escalation if it ran. */
function seedPastDeadlineLog(): void {
  const log: TrackingLog = {
    id: "log-lockdown",
    auditRunId: "audit-lockdown",
    consumerId: CONSUMER,
    rows: [
      {
        auditId: "audit-lockdown",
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

describe("staff GETs refuse unauthenticated reads with 403", () => {
  beforeEach(() => {
    __clearStoreForTests();
    clearMessageThreads();
    clearDocumentsStore();
    clearCommandCenterStore();
  });

  it("all eight staff GETs → 403 with the established message, no data returned", async () => {
    const calls: [string, Promise<Response>][] = [
      ["queues", getQueues(new Request("http://localhost/api/staff/queues"))],
      ["consumers", getConsumers(new Request("http://localhost/api/staff/consumers"))],
      ["compliance", getCompliance(new Request("http://localhost/api/staff/compliance"))],
      ["admin", getAdmin(new Request("http://localhost/api/staff/admin"))],
      [
        "case",
        getCase(new Request(`http://localhost/api/staff/case?consumerId=${CONSUMER}`)),
      ],
      [
        "consumer-screen",
        getConsumerScreen(
          new Request(`http://localhost/api/staff/consumer-screen?consumerId=${CONSUMER}`),
        ),
      ],
      [
        "staff messages",
        getStaffMessages(
          new Request(`http://localhost/api/staff/messages?consumerId=${CONSUMER}`),
        ),
      ],
      ["review", getReview(new Request("http://localhost/api/staff/review?documentId=doc-1"))],
    ];
    for (const [name, promise] of calls) {
      const res = await promise;
      expect(res.status, name).toBe(403);
      const body = await errorBody(res);
      expect(body.error, name).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
      expect(body, name).not.toHaveProperty("queues");
      expect(body, name).not.toHaveProperty("consumers");
      expect(body, name).not.toHaveProperty("messages");
    }
  });

  it("403 comes before validation — missing params still 403, never 400", async () => {
    const noStaff = await getQueues(new Request("http://localhost/api/staff/queues"));
    expect(noStaff.status).toBe(403);
    expect((await errorBody(noStaff)).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);

    const noConsumer = await getCase(new Request("http://localhost/api/staff/case"));
    expect(noConsumer.status).toBe(403);
    expect((await errorBody(noConsumer)).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);

    const noDoc = await getReview(new Request("http://localhost/api/staff/review"));
    expect(noDoc.status).toBe(403);
    expect((await errorBody(noDoc)).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);

    // A staffId query parameter does not authenticate anyone —
    // the actor is the signed-in session, so a forged id still 403s.
    const bogusStaff = await getConsumers(new Request("http://localhost/api/staff/consumers?staffId=nobody"));
    expect(bogusStaff.status).toBe(403);
    expect((await errorBody(bogusStaff)).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  });

  it("a denied queues GET does not run the deadline sweep", async () => {
    seedPastDeadlineLog();
    expect(listEscalations()).toEqual([]);
    const res = await getQueues(new Request("http://localhost/api/staff/queues"));
    expect(res.status).toBe(403);
    expect((await errorBody(res)).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
    // No escalation was stored by the denied request…
    expect(listEscalations()).toEqual([]);
    // …but the seed really is sweepable, so the check is not vacuous.
    const swept = sweepPastDeadlineEscalations();
    expect(swept.created.map((c) => c.findingId)).toContain("F-LOCKDOWN-1");
    expect(listEscalations().map((e) => e.findingId)).toContain("F-LOCKDOWN-1");
  });

  it("a mutation attempt still 403s (existing behavior preserved)", async () => {
    const res = await postDecisions(
      postJson("http://localhost/api/staff/decisions", {
        staffId: "staff-cr-1",
        action: "release",
        itemKey: "finding:F-12345678",
      }),
    );
    expect(res.status).toBe(403);
    expect((await errorBody(res)).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  });

  it("every staff GET handler calls the guard before any data access or side effect", () => {
    for (const rel of [
      "queues/route.ts",
      "consumers/route.ts",
      "compliance/route.ts",
      "admin/route.ts",
      "case/route.ts",
      "consumer-screen/route.ts",
      "messages/route.ts",
      "review/route.ts",
    ]) {
      const src = fs.readFileSync(path.resolve(__dirname, `../app/api/staff/${rel}`), "utf-8");
      const getPart = src.slice(src.indexOf("async function GET"));
      const guardAt = getPart.indexOf("requireAuthenticatedStaffSession(request)");
      if (rel === "queues/route.ts") {
        // Merged auth: the token guard is the fallback after the
        // session guard, also before hydration.
        const tokenAt = getPart.indexOf("requireStaffTokenAuth(request)");
        expect(tokenAt, rel).toBeGreaterThanOrEqual(0);
        expect(tokenAt, rel).toBeLessThan(getPart.indexOf("ensureHydrated()"));
      }
      expect(guardAt, rel).toBeGreaterThanOrEqual(0);
      expect(guardAt, rel).toBeLessThan(getPart.indexOf("ensureHydrated()"));
      if (rel === "queues/route.ts") {
        expect(guardAt, rel).toBeLessThan(getPart.indexOf("sweepPastDeadlineEscalations()"));
      }
    }
  });
});

describe("consumer messages — session ownership", () => {
  let ownerSessionId: string;
  let otherSessionId: string;

  beforeEach(() => {
    __clearStoreForTests();
    clearMessageThreads();
    clearDocumentsStore();
    clearCommandCenterStore();
    ownerSessionId = createSession(CONSUMER).id;
    otherSessionId = createSession(OTHER_CONSUMER).id;
    postConsumerMessage(CONSUMER, "Hello from Jordan Lee in Springfield.");
  });

  it("GET with a missing, unknown, or other consumer's session → 403 and no thread", async () => {
    for (const [name, url] of [
      ["missing session", `http://localhost/api/messages?consumerId=${CONSUMER}`],
      ["unknown session", `http://localhost/api/messages?consumerId=${CONSUMER}&sessionId=sess_nope`],
      [
        "other consumer's session",
        `http://localhost/api/messages?consumerId=${CONSUMER}&sessionId=${otherSessionId}`,
      ],
    ] as const) {
      const res = await getMessages(new Request(url));
      expect(res.status, name).toBe(403);
      const body = await errorBody(res);
      expect(body.error, name).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
      expect(body, name).not.toHaveProperty("messages");
    }
    // Nobody's read exposed the thread.
    expect(listThread(CONSUMER).length).toBe(1);
  });

  it("GET with the owning session → 200 with that consumer's thread", async () => {
    const res = await getMessages(
      new Request(`http://localhost/api/messages?consumerId=${CONSUMER}&sessionId=${ownerSessionId}`),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { consumerId: string; messages: { body: string }[] };
    expect(body.consumerId).toBe(CONSUMER);
    expect(body.messages.map((m) => m.body)).toContain("Hello from Jordan Lee in Springfield.");
  });

  it("POST with a missing or other consumer's session → 403 and nothing is recorded", async () => {
    const missing = await postMessages(
      postJson("http://localhost/api/messages", { consumerId: CONSUMER, body: "No session." }),
    );
    expect(missing.status).toBe(403);
    expect((await errorBody(missing)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);

    const wrong = await postMessages(
      postJson("http://localhost/api/messages", {
        consumerId: CONSUMER,
        body: "Another consumer's session.",
        sessionId: otherSessionId,
      }),
    );
    expect(wrong.status).toBe(403);
    expect((await errorBody(wrong)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
    expect(listThread(CONSUMER).length).toBe(1);
  });

  it("POST with the owning session → 200 and the message is recorded", async () => {
    const res = await postMessages(
      postJson("http://localhost/api/messages", {
        consumerId: CONSUMER,
        body: "Second message from Jordan.",
        sessionId: ownerSessionId,
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { message: { body: string; sender: string } };
    expect(body.message.body).toBe("Second message from Jordan.");
    expect(body.message.sender).toBe("consumer");
    expect(listThread(CONSUMER).length).toBe(2);
  });
});

describe("consumer preferences — session ownership", () => {
  let ownerSessionId: string;
  let otherSessionId: string;

  beforeEach(() => {
    __clearStoreForTests();
    clearMessageThreads();
    clearDocumentsStore();
    clearCommandCenterStore();
    ownerSessionId = createSession(CONSUMER).id;
    otherSessionId = createSession(OTHER_CONSUMER).id;
  });

  it("GET with a missing, unknown, or other consumer's session → 403 and no preferences", async () => {
    for (const [name, url] of [
      ["missing session", `http://localhost/api/command-center/preferences?consumerId=${CONSUMER}`],
      [
        "unknown session",
        `http://localhost/api/command-center/preferences?consumerId=${CONSUMER}&sessionId=sess_nope`,
      ],
      [
        "other consumer's session",
        `http://localhost/api/command-center/preferences?consumerId=${CONSUMER}&sessionId=${otherSessionId}`,
      ],
    ] as const) {
      const res = await getPreferences(new Request(url));
      expect(res.status, name).toBe(403);
      const body = await errorBody(res);
      expect(body.error, name).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
      expect(body, name).not.toHaveProperty("preferences");
    }
  });

  it("GET with the owning session → 200 with that consumer's preferences", async () => {
    const res = await getPreferences(
      new Request(
        `http://localhost/api/command-center/preferences?consumerId=${CONSUMER}&sessionId=${ownerSessionId}`,
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { preferences: { consumerId: string; channel: string } };
    expect(body.preferences.consumerId).toBe(CONSUMER);
    expect(body.preferences.channel).toBe("unknown");
  });

  it("POST grant_text_consent with a missing or other consumer's session → 403 and consent is not granted", async () => {
    const missing = await postPreferences(
      postJson("http://localhost/api/command-center/preferences", {
        consumerId: CONSUMER,
        action: "grant_text_consent",
        source: "test",
      }),
    );
    expect(missing.status).toBe(403);
    expect((await errorBody(missing)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);

    const wrong = await postPreferences(
      postJson("http://localhost/api/command-center/preferences", {
        consumerId: CONSUMER,
        action: "grant_text_consent",
        source: "test",
        sessionId: otherSessionId,
      }),
    );
    expect(wrong.status).toBe(403);
    expect((await errorBody(wrong)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
    expect(getOrDefaultPreferences(CONSUMER).textConsent.granted).toBe(false);
  });

  it("POST with the owning session → 200: consent is recorded and a channel change applies", async () => {
    const grant = await postPreferences(
      postJson("http://localhost/api/command-center/preferences", {
        consumerId: CONSUMER,
        action: "grant_text_consent",
        source: "command-center preferences",
        sessionId: ownerSessionId,
      }),
    );
    expect(grant.status).toBe(200);
    const granted = (await grant.json()) as {
      preferences: { textConsent: { granted: boolean } };
    };
    expect(granted.preferences.textConsent.granted).toBe(true);
    expect(getOrDefaultPreferences(CONSUMER).textConsent.granted).toBe(true);

    const channel = await postPreferences(
      postJson("http://localhost/api/command-center/preferences", {
        consumerId: CONSUMER,
        channel: "email",
        sessionId: ownerSessionId,
      }),
    );
    expect(channel.status).toBe(200);
    expect(getOrDefaultPreferences(CONSUMER).channel).toBe("email");
  });

  it("POST channel change with a missing session → 403 and nothing changes", async () => {
    const res = await postPreferences(
      postJson("http://localhost/api/command-center/preferences", {
        consumerId: CONSUMER,
        channel: "email",
      }),
    );
    expect(res.status).toBe(403);
    expect((await errorBody(res)).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
    expect(getOrDefaultPreferences(CONSUMER).channel).toBe("unknown");
  });
});

describe("consumer pages pass the session and explain the no-session state", () => {
  function readPage(rel: string): string {
    return fs.readFileSync(path.resolve(__dirname, `../${rel}`), "utf-8");
  }

  it("messages page sends sessionId and shows the plain-words refusal without a session", () => {
    const src = readPage("app/messages/page.tsx");
    expect(src).toContain("sessionId=${encodeURIComponent(sid)}");
    expect(src).toContain("sessionId, setSessionId");
    expect(src).toContain("CONSUMER_SESSION_REQUIRED_MESSAGE");
    expect(src).toContain("body: trimmed, sessionId");
    expect(src).not.toContain("void load(DEMO_CONSUMER_ID)");
  });

  it("command-center and consents-settings send sessionId with preference reads and writes", () => {
    for (const rel of ["app/command-center/page.tsx", "app/consents-settings/page.tsx"]) {
      const src = readPage(rel);
      expect(src, rel).toContain("sessionId=${encodeURIComponent(sid)}");
      expect(src, rel).toContain("sessionId, setSessionId");
      expect(src, rel).toContain("setMessage(p.error)");
    }
    expect(readPage("app/command-center/page.tsx")).toContain("{ consumerId, sessionId, channel }");
    expect(readPage("app/consents-settings/page.tsx")).toContain("{ consumerId, sessionId, ...body }");
  });

  it("staff console shows the disabled state for reads too — no data, same wording", () => {
    const src = readPage("app/staff/page.tsx");
    expect(src).toContain("disabled={!staffSignedIn || busy !== null}");
    expect(src).toContain("is disabled too — no staff records are shown until then");
    expect(src).not.toContain("admin views still works");
  });
});
