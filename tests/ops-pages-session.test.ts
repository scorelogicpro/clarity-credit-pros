/**
 * Ops-page audit fixes — session resolution helper (lib/command-center/session.ts).
 *
 * The five ops pages resolve the consumer from the onboarding
 * ?session= id (the same mechanism /onboarding and /game-plan use:
 * GET /api/onboarding/session?id= returns the session's consumerId
 * plus the contact's phone/email). With no resolvable session all
 * five — /command-center, /tracking, /regulatory, /messages, and
 * /consents-settings (which joined the signed-out default in P1
 * Wave 2a; it kept the demo fallback through P1-7) — show a
 * signed-out empty state (G-M2): nothing loaded, no
 * synthetic-consumer default. Synthetic-consumer-1's records are
 * never the visitor's own on any page.
 */
import { describe, it, expect } from "vitest";
import {
  channelLabel,
  DEMO_CONSUMER_ID,
  DEMO_CONSUMER_NOTICE,
  DIGEST_ON_MESSAGE,
  disputeComplaintDisplay,
  LOAD_ERROR_MESSAGE,
  NO_PHONE_MESSAGE,
  resolveSessionConsumer,
  UNSUBSCRIBE_MESSAGE,
} from "@/lib/command-center/session";
import { findAgency } from "@/lib/freeze/agencies";
import { clearMessageThreads, listThread, postConsumerMessage } from "@/lib/staff/messages";
import { getPersistenceStatus } from "@/lib/integrations/status";

function fakeFetch(body: unknown, ok = true) {
  // A real Response: resolveSessionConsumer now reads the session
  // through readJsonResponse, which clones the response — a plain
  // { ok, json } stub has no clone() and would throw.
  return (async () =>
    new Response(JSON.stringify(body), {
      status: ok ? 200 : 500,
      headers: { "Content-Type": "application/json" },
    })) as unknown as typeof fetch;
}

describe("resolveSessionConsumer", () => {
  it("returns null with no ?session= — the caller shows the signed-out empty state", async () => {
    const fetchFn = fakeFetch({ consumerId: "consumer_jordan" });
    await expect(resolveSessionConsumer("", fetchFn)).resolves.toBeNull();
    await expect(resolveSessionConsumer("?foo=bar", fetchFn)).resolves.toBeNull();
  });

  it("resolves consumerId + contact phone/email from the onboarding session", async () => {
    const fetchFn = fakeFetch({
      consumerId: "consumer_jordan",
      contact: { phone: "+1 555-010-1234", email: "jordan.lee@example.test" },
    });
    await expect(resolveSessionConsumer("?session=sess_jordan", fetchFn)).resolves.toEqual({
      consumerId: "consumer_jordan",
      phone: "+1 555-010-1234",
      email: "jordan.lee@example.test",
    });
  });

  it("fetches the session id from the query string (URL-encoded)", async () => {
    let url = "";
    const fetchFn = (async (u: string) => {
      url = u;
      return new Response(JSON.stringify({ consumerId: "consumer_jordan" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;
    await resolveSessionConsumer("?session=sess%20jordan", fetchFn);
    expect(url).toBe("/api/onboarding/session?id=sess%20jordan");
  });

  it("returns null when the session fetch fails, is not ok, or carries no consumerId", async () => {
    const failing = (async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;
    await expect(resolveSessionConsumer("?session=x", failing)).resolves.toBeNull();
    await expect(resolveSessionConsumer("?session=x", fakeFetch({}, false))).resolves.toBeNull();
    await expect(resolveSessionConsumer("?session=x", fakeFetch({}))).resolves.toBeNull();
    await expect(resolveSessionConsumer("?session=x", fakeFetch({ consumerId: "" }))).resolves.toBeNull();
  });

  it("treats a missing contact phone as null (no phone on file)", async () => {
    const fetchFn = fakeFetch({ consumerId: "consumer_jordan", contact: { email: "jordan.lee@example.test" } });
    await expect(resolveSessionConsumer("?session=x", fetchFn)).resolves.toEqual({
      consumerId: "consumer_jordan",
      phone: null,
      email: "jordan.lee@example.test",
    });
  });
});

describe("ops-page shared copy", () => {
  it("demo consumer id is the fixture id and the demo label says these are not your records", () => {
    expect(DEMO_CONSUMER_ID).toBe("synthetic-consumer-1");
    expect(DEMO_CONSUMER_NOTICE).toMatch(/Demo consumer/);
    expect(DEMO_CONSUMER_NOTICE).toMatch(/not your records/);
    expect(DEMO_CONSUMER_NOTICE).toMatch(/sign-in is not built yet/);
  });

  it("digest copy says no automatic digest is scheduled yet (no scheduler exists in this repo)", () => {
    expect(DIGEST_ON_MESSAGE).toMatch(/no automatic digest is scheduled yet/);
    expect(DIGEST_ON_MESSAGE).not.toMatch(/daily digest/);
  });

  it("load-error copy is distinct from the empty-state copy", () => {
    expect(LOAD_ERROR_MESSAGE).toBe("Couldn't load your records — try Refresh");
  });

  it("channel 'unknown' renders as 'not set yet'; real channels pass through", () => {
    expect(channelLabel("unknown")).toBe("not set yet");
    for (const channel of ["text", "email", "both", "portal"]) expect(channelLabel(channel)).toBe(channel);
  });

  it("unsubscribe copy is the accurate consents-settings wording (essential reminders still arrive)", () => {
    expect(UNSUBSCRIBE_MESSAGE).toMatch(/non-essential messages/);
    expect(UNSUBSCRIBE_MESSAGE).toMatch(/Deadline reminders still arrive/);
  });

  it("no-phone copy names the consequence for texts", () => {
    expect(NO_PHONE_MESSAGE).toMatch(/no phone number on file/i);
    expect(NO_PHONE_MESSAGE).toMatch(/texts can't be sent yet/);
  });
});

describe("disputeComplaintDisplay — status derived from readiness", () => {
  it("MAIL-READY is 'ready to mail', never 'approved': approval is recorded at signing", () => {
    const d = disputeComplaintDisplay("MAIL-READY");
    expect(d.status).toBe("ready to mail");
    expect(d.approval).not.toMatch(/approved by you/);
    expect(d.approval).toMatch(/sign and authorize mailing/);
  });

  it("draft and gate-blocked complaints await approval", () => {
    expect(disputeComplaintDisplay("DRAFT — NOT MAIL-READY: identity enclosures outstanding")).toEqual({
      status: "draft",
      approval: "awaiting your approval",
    });
    expect(disputeComplaintDisplay("GATE-BLOCKED")).toEqual({
      status: "blocked — quality gate failed",
      approval: "awaiting your approval",
    });
  });
});

describe("regulatory agency names", () => {
  it("findAgency maps raw ids to human names (Jordan Lee fixture ids)", () => {
    expect(findAgency("experian")?.legalName).toBe("Experian");
    expect(findAgency("equifax")?.legalName).toBe("Equifax");
    expect(findAgency("chexsystems")?.legalName).toBe("ChexSystems");
    expect(findAgency("not-a-real-agency")).toBeUndefined();
  });
});

describe("messages API — whitespace-only body is rejected server-side", () => {
  it("postConsumerMessage throws on empty and whitespace-only bodies, and trims a real one", () => {
    clearMessageThreads();
    const consumerId = "consumer_jordan";
    expect(() => postConsumerMessage(consumerId, "")).toThrow(/needs text/);
    expect(() => postConsumerMessage(consumerId, "   \n\t  ")).toThrow(/needs text/);
    const posted = postConsumerMessage(consumerId, "  Hello from Jordan Lee.  ");
    expect(posted.body).toBe("Hello from Jordan Lee.");
    expect(listThread(consumerId)).toHaveLength(1);
    clearMessageThreads();
  });
});

describe("status persistence health", () => {
  it("getPersistenceStatus reports a mode, a mirror-error count, and a last error (or null)", () => {
    const p = getPersistenceStatus();
    expect(typeof p.mode).toBe("string");
    expect(p.mode.length).toBeGreaterThan(0);
    expect(typeof p.mirrorErrors).toBe("number");
    expect(p.mirrorErrors).toBeGreaterThanOrEqual(0);
    expect(p.lastError === null || typeof p.lastError === "string").toBe(true);
  });
});
