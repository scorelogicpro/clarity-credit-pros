/**
 * Twilio client tests — DEPLOY.md Step 3 (SMS delivery).
 *
 * The Twilio Messages API client is tested against a fake fetch
 * (never the live API): the gate refuses without credentials, HTTP
 * 201 with a Message SID is the only success evidence, 429/5xx are
 * transient and retried (max 3 attempts) while other 4xx fail
 * immediately, and the Auth Token never appears in any returned
 * object, diagnostic, or error message. No test contains a real
 * credential; the fake values below are markers used only to prove
 * they never leak.
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  __resetTwilioForTests,
  __setTwilioFetchForTests,
  sendText,
} from "@/lib/integrations/twilio-client";

// Fake credential markers — never real values; used only to prove
// the Auth Token never leaks into a returned object or error message.
const FAKE_SID = "ACtestSidLEAKCHECK000000000000000001";
const FAKE_TOKEN = "test-auth-token-LEAK-CHECK-54321";
const FAKE_FROM = "+15550001111";
const FAKE_TO = "+15550002222";

const TWILIO_ENV = ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM_NUMBER"] as const;

function setTwilioEnv(): void {
  process.env.TWILIO_ACCOUNT_SID = FAKE_SID;
  process.env.TWILIO_AUTH_TOKEN = FAKE_TOKEN;
  process.env.TWILIO_FROM_NUMBER = FAKE_FROM;
}

function twilioOkResponse(sid: string) {
  return {
    ok: true,
    status: 201,
    text: async () => JSON.stringify({ sid, status: "queued", to: FAKE_TO, from: FAKE_FROM }),
  };
}

function twilioErrorResponse(status: number) {
  return {
    ok: false,
    status,
    text: async () => JSON.stringify({ code: 20000 + status, message: "fake error body — never surfaced" }),
  };
}

describe("Twilio client", () => {
  let savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    savedEnv = {};
    for (const name of TWILIO_ENV) {
      savedEnv[name] = process.env[name];
      delete process.env[name];
    }
    __resetTwilioForTests();
  });

  afterEach(() => {
    for (const name of TWILIO_ENV) {
      if (savedEnv[name] === undefined) delete process.env[name];
      else process.env[name] = savedEnv[name]!;
    }
    __resetTwilioForTests();
  });

  it("refuses without credentials and never calls fetch", async () => {
    let calls = 0;
    __setTwilioFetchForTests(async () => {
      calls += 1;
      return twilioOkResponse("SMxxx");
    });
    const result = await sendText({ to: FAKE_TO, body: "Your first look is ready." });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(calls).toBe(0);
  });

  it("refuses a malformed phone number without calling fetch", async () => {
    setTwilioEnv();
    let calls = 0;
    __setTwilioFetchForTests(async () => {
      calls += 1;
      return twilioOkResponse("SMxxx");
    });
    for (const bad of ["555-010-1234", "12345", "+1", "", "++15550002222"]) {
      const result = await sendText({ to: bad, body: "Hi." });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("INVALID_RECIPIENT");
        expect(result.error.transient).toBe(false);
      }
    }
    expect(calls).toBe(0);
  });

  it("succeeds only on HTTP 201 with a Message SID, with Basic auth and a form body", async () => {
    setTwilioEnv();
    const seen: { url: string; init: { method: string; headers: Record<string, string>; body: string } }[] = [];
    __setTwilioFetchForTests(async (url, init) => {
      seen.push({ url, init });
      return twilioOkResponse("SMaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    });
    const result = await sendText({ to: FAKE_TO, body: "Your first look is ready." });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.messageSid).toBe("SMaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
      expect(result.providerResponse).toContain("201");
    }
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe(
      `https://api.twilio.com/2010-04-01/Accounts/${FAKE_SID}/Messages.json`,
    );
    expect(seen[0].init.method).toBe("POST");
    expect(seen[0].init.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(seen[0].init.headers.authorization).toBe(
      `Basic ${Buffer.from(`${FAKE_SID}:${FAKE_TOKEN}`, "utf8").toString("base64")}`,
    );
    const body = new URLSearchParams(seen[0].init.body);
    expect(body.get("From")).toBe(FAKE_FROM);
    expect(body.get("To")).toBe(FAKE_TO);
    expect(body.get("Body")).toBe("Your first look is ready.");
    // The Auth Token never appears in any returned object.
    expect(JSON.stringify(result)).not.toContain(FAKE_TOKEN);
  });

  it("a 201 without a SID is a failure, not a success", async () => {
    setTwilioEnv();
    __setTwilioFetchForTests(async () => ({
      ok: true,
      status: 201,
      text: async () => JSON.stringify({ status: "queued" }),
    }));
    const result = await sendText({ to: FAKE_TO, body: "Hi." });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.transient).toBe(false);
      expect(result.error.message).toMatch(/without a Message SID/);
    }
  });

  it("a 401 is an auth failure: permanent, never retried, token never leaked", async () => {
    setTwilioEnv();
    let calls = 0;
    __setTwilioFetchForTests(async () => {
      calls += 1;
      return twilioErrorResponse(401);
    });
    const result = await sendText({ to: FAKE_TO, body: "Hi." });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("TWILIO_AUTH_FAILED");
      expect(result.error.transient).toBe(false);
    }
    expect(calls).toBe(1);
    expect(JSON.stringify(result)).not.toContain(FAKE_TOKEN);
  });

  it("a 400 is permanent and never retried", async () => {
    setTwilioEnv();
    let calls = 0;
    __setTwilioFetchForTests(async () => {
      calls += 1;
      return twilioErrorResponse(400);
    });
    const result = await sendText({ to: FAKE_TO, body: "Hi." });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.transient).toBe(false);
    expect(calls).toBe(1);
  });

  it("a 429 retries (max 3 attempts) and then succeeds", async () => {
    setTwilioEnv();
    let calls = 0;
    __setTwilioFetchForTests(async () => {
      calls += 1;
      if (calls < 3) return twilioErrorResponse(429);
      return twilioOkResponse("SMbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb");
    });
    const result = await sendText({ to: FAKE_TO, body: "Hi." });
    expect(result.ok).toBe(true);
    expect(calls).toBe(3);
  });

  it("a 500 that never clears fails after 3 attempts", async () => {
    setTwilioEnv();
    let calls = 0;
    __setTwilioFetchForTests(async () => {
      calls += 1;
      return twilioErrorResponse(500);
    });
    const result = await sendText({ to: FAKE_TO, body: "Hi." });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.transient).toBe(true);
    expect(calls).toBe(3);
  });

  it("a hanging fetch is abandoned at the timeout and retried, then fails transient", async () => {
    setTwilioEnv();
    let calls = 0;
    __setTwilioFetchForTests(() => {
      calls += 1;
      return new Promise(() => undefined);
    });
    const result = await sendText({ to: FAKE_TO, body: "Hi." }, { timeoutMs: 50 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("TWILIO_TIMEOUT");
      expect(result.error.transient).toBe(true);
    }
    expect(calls).toBe(3);
  });
});
