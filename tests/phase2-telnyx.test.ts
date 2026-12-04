/**
 * Phase 2 item 2 — Telnyx fax: send + receipt adapter, number
 * assignment, webhook signature verification.
 *
 * No test ever calls the live Telnyx API: sends, searches, and
 * orders run against an injected fake fetch, and the webhook
 * verifier is tested with a freshly generated Ed25519 keypair
 * (never a real key). Telnyx's API shape is the published one
 * (developers.telnyx.com, read 2026-11-21): POST /v2/faxes with
 * connection_id/from/to/media_url answers 202 with data.id;
 * GET /v2/available_phone_numbers searches inventory;
 * POST /v2/number_orders buys a number; webhooks are Ed25519
 * signed over `${timestamp}.${rawBody}`.
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { generateKeyPairSync, sign as cryptoSign } from "crypto";
import {
  __resetTelnyxForTests,
  __setTelnyxFetchForTests,
  getTelnyxFaxStatus,
  listTelnyxFaxEvents,
  orderFaxNumber,
  searchAvailableFaxNumbers,
  sendFax,
  telnyxHealth,
  verifyTelnyxSignature,
} from "@/lib/integrations/telnyx-client";
import { POST as telnyxWebhook } from "@/app/api/telnyx/webhook/route";

const TELNYX_ENV = ["TELNYX_API_KEY", "TELNYX_FAX_CONNECTION_ID", "TELNYX_FAX_FROM_NUMBER", "TELNYX_PUBLIC_KEY"] as const;

function setTelnyxEnv(): void {
  process.env.TELNYX_API_KEY = "fake-telnyx-api-key";
  process.env.TELNYX_FAX_CONNECTION_ID = "fake-connection-id";
  process.env.TELNYX_FAX_FROM_NUMBER = "+15550001111";
}

describe("Telnyx health check", () => {
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    saved = {};
    for (const name of TELNYX_ENV) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    __resetTelnyxForTests();
  });

  afterEach(() => {
    for (const name of TELNYX_ENV) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name]!;
    }
    __resetTelnyxForTests();
  });

  it("reports MISSING_CREDENTIAL without credentials and names what is missing", () => {
    const health = telnyxHealth();
    expect(health.state).toBe("MISSING_CREDENTIAL");
    expect(health.missing).toEqual(["TELNYX_API_KEY", "TELNYX_FAX_CONNECTION_ID", "TELNYX_FAX_FROM_NUMBER"]);
    expect(health.faxNumberAssigned).toBe(false);
    expect(JSON.stringify(health)).not.toContain("fake-telnyx-api-key");
  });

  it("reports CONFIGURED_UNVERIFIED with credentials — never verified until a real fax and webhook succeed", () => {
    setTelnyxEnv();
    const health = telnyxHealth();
    expect(health.state).toBe("CONFIGURED_UNVERIFIED");
    expect(health.missing).toEqual([]);
    expect(health.faxNumberAssigned).toBe(true);
    expect(health.webhookPublicKeyConfigured).toBe(false);
    expect(health.note).toMatch(/CONFIGURED_UNVERIFIED/);
  });
});

describe("Telnyx fax send", () => {
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    saved = {};
    for (const name of TELNYX_ENV) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    __resetTelnyxForTests();
  });

  afterEach(() => {
    for (const name of TELNYX_ENV) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name]!;
    }
    __resetTelnyxForTests();
  });

  it("refuses MISSING_CREDENTIAL without credentials and never touches the network", async () => {
    let calls = 0;
    __setTelnyxFetchForTests(async () => {
      calls += 1;
      return { ok: true, status: 202, text: async () => JSON.stringify({ data: { id: "fax-1" } }) };
    });
    const result = await sendFax({ to: "+15550002222", mediaUrl: "https://example.test/letter.pdf" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("MISSING_CREDENTIAL");
    expect(calls).toBe(0);
  });

  it("refuses a bad recipient number and a missing document without calling Telnyx", async () => {
    setTelnyxEnv();
    let calls = 0;
    __setTelnyxFetchForTests(async () => {
      calls += 1;
      return { ok: true, status: 202, text: async () => JSON.stringify({ data: { id: "fax-1" } }) };
    });
    const badNumber = await sendFax({ to: "not-a-number", mediaUrl: "https://example.test/letter.pdf" });
    expect(badNumber.ok).toBe(false);
    if (!badNumber.ok) expect(badNumber.error.code).toBe("INVALID_RECIPIENT");
    const noDocument = await sendFax({ to: "+15550002222" });
    expect(noDocument.ok).toBe(false);
    if (!noDocument.ok) expect(noDocument.error.code).toBe("INVALID_DOCUMENT");
    expect(calls).toBe(0);
  });

  it("queues a fax only on HTTP 202 with a fax id", async () => {
    setTelnyxEnv();
    let seenBody = "";
    __setTelnyxFetchForTests(async (url, init) => {
      expect(url).toBe("https://api.telnyx.com/v2/faxes");
      expect(init.headers.authorization).toBe("Bearer fake-telnyx-api-key");
      seenBody = init.body ?? "";
      return { ok: true, status: 202, text: async () => JSON.stringify({ data: { id: "fax-abc123" } }) };
    });
    const result = await sendFax({ to: "+15550002222", mediaUrl: "https://example.test/letter.pdf" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.faxId).toBe("fax-abc123");
      expect(result.providerResponse).toContain("202");
    }
    const parsed = JSON.parse(seenBody) as Record<string, string>;
    expect(parsed.connection_id).toBe("fake-connection-id");
    expect(parsed.from).toBe("+15550001111");
    expect(parsed.to).toBe("+15550002222");
    expect(parsed.media_url).toBe("https://example.test/letter.pdf");
  });

  it("a 401 is permanent and a 500 retries then fails", async () => {
    setTelnyxEnv();
    __setTelnyxFetchForTests(async () => ({ ok: false, status: 401, text: async () => "unauthorized" }));
    const auth = await sendFax({ to: "+15550002222", mediaUrl: "https://example.test/letter.pdf" });
    expect(auth.ok).toBe(false);
    if (!auth.ok) {
      expect(auth.error.code).toBe("TELNYX_AUTH_FAILED");
      expect(auth.error.transient).toBe(false);
    }
    let calls = 0;
    __setTelnyxFetchForTests(async () => {
      calls += 1;
      return { ok: false, status: 500, text: async () => "error" };
    });
    const server = await sendFax({ to: "+15550002222", mediaUrl: "https://example.test/letter.pdf" });
    expect(server.ok).toBe(false);
    if (!server.ok) expect(server.error.transient).toBe(true);
    expect(calls).toBe(3);
  });
});

describe("Telnyx number assignment", () => {
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    saved = {};
    for (const name of TELNYX_ENV) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    __resetTelnyxForTests();
  });

  afterEach(() => {
    for (const name of TELNYX_ENV) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name]!;
    }
    __resetTelnyxForTests();
  });

  it("search refuses without an API key and lists numbers with one", async () => {
    const noKey = await searchAvailableFaxNumbers({ areaCode: "312" });
    expect(noKey.ok).toBe(false);
    if (!noKey.ok) expect(noKey.error.code).toBe("MISSING_CREDENTIAL");
    setTelnyxEnv();
    __setTelnyxFetchForTests(async (url) => {
      expect(url).toContain("api.telnyx.com/v2/available_phone_numbers");
      expect(url).toContain("filter%5Bcountry_code%5D=US");
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            data: [
              { phone_number: "+13125550100", features: ["voice", "sms"], monthly_price: 1 },
              { phone_number: "+13125550101", features: ["voice"] },
            ],
          }),
      };
    });
    const result = await searchAvailableFaxNumbers({ areaCode: "312", limit: 2 });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.numbers).toHaveLength(2);
      expect(result.numbers[0].phoneNumber).toBe("+13125550100");
      expect(result.numbers[0].monthlyPrice).toBe(1);
    }
  });

  it("ordering a number returns the order id and refuses without an API key", async () => {
    const noKey = await orderFaxNumber({ phoneNumber: "+13125550100" });
    expect(noKey.ok).toBe(false);
    if (!noKey.ok) expect(noKey.error.code).toBe("MISSING_CREDENTIAL");
    setTelnyxEnv();
    __setTelnyxFetchForTests(async (url, init) => {
      expect(url).toBe("https://api.telnyx.com/v2/number_orders");
      const body = JSON.parse(init.body ?? "{}") as { phone_numbers: { phone_number: string }[] };
      expect(body.phone_numbers[0].phone_number).toBe("+13125550100");
      return {
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ data: { id: "order-1", phone_numbers: [{ phone_number: "+13125550100" }] } }),
      };
    });
    const result = await orderFaxNumber({ phoneNumber: "+13125550100" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.orderId).toBe("order-1");
      expect(result.phoneNumbers).toEqual(["+13125550100"]);
    }
  });
});

describe("Telnyx webhook signature + receipt", () => {
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    saved = {};
    for (const name of TELNYX_ENV) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    __resetTelnyxForTests();
  });

  afterEach(() => {
    for (const name of TELNYX_ENV) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name]!;
    }
    __resetTelnyxForTests();
  });

  /** A fresh Ed25519 keypair per test — never a real Telnyx key. */
  function freshKeypair(): { publicKeyB64: string; sign: (timestamp: string, rawBody: string) => string } {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const jwk = publicKey.export({ format: "jwk" });
    const publicKeyB64 = Buffer.from(jwk.x ?? "", "base64url").toString("base64");
    return {
      publicKeyB64,
      sign: (timestamp: string, rawBody: string) =>
        cryptoSign(null, Buffer.from(`${timestamp}.${rawBody}`, "utf8"), privateKey).toString("base64"),
    };
  }

  it("verifies a good Ed25519 signature and rejects a tampered body, a stale timestamp, and a missing key", () => {
    const { publicKeyB64, sign } = freshKeypair();
    const body = JSON.stringify({ data: { event_type: "fax.delivered", payload: { id: "fax-1" } } });
    const timestamp = String(Math.floor(Date.now() / 1000));
    process.env.TELNYX_PUBLIC_KEY = publicKeyB64;
    expect(verifyTelnyxSignature({ rawBody: body, signature: sign(timestamp, body), timestamp }).ok).toBe(true);
    expect(verifyTelnyxSignature({ rawBody: `${body} `, signature: sign(timestamp, body), timestamp }).ok).toBe(false);
    const stale = String(Math.floor(Date.now() / 1000) - 3600);
    expect(verifyTelnyxSignature({ rawBody: body, signature: sign(stale, body), timestamp: stale }).ok).toBe(false);
    expect(verifyTelnyxSignature({ rawBody: body, signature: null, timestamp }).ok).toBe(false);
    delete process.env.TELNYX_PUBLIC_KEY;
    const noKey = verifyTelnyxSignature({ rawBody: body, signature: sign(timestamp, body), timestamp });
    expect(noKey.ok).toBe(false);
    expect(noKey.reason).toMatch(/TELNYX_PUBLIC_KEY is not configured/);
  });

  it("the webhook route records fax.delivered and fax.failed, and refuses a bad signature with 401", async () => {
    const { publicKeyB64, sign } = freshKeypair();
    process.env.TELNYX_PUBLIC_KEY = publicKeyB64;
    const deliveredBody = JSON.stringify({
      data: { event_type: "fax.delivered", occurred_at: "2026-11-21T12:00:00Z", payload: { id: "fax-9", failure_reason: null } },
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const bad = await telnyxWebhook(
      new Request("https://test.invalid/api/telnyx/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "telnyx-signature-ed25519": "not-a-real-signature", "telnyx-timestamp": timestamp },
        body: deliveredBody,
      }),
    );
    expect(bad.status).toBe(401);
    expect(listTelnyxFaxEvents()).toHaveLength(0);
    const good = await telnyxWebhook(
      new Request("https://test.invalid/api/telnyx/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "telnyx-signature-ed25519": sign(timestamp, deliveredBody), "telnyx-timestamp": timestamp },
        body: deliveredBody,
      }),
    );
    expect(good.status).toBe(200);
    const goodData = (await good.json()) as { recorded: boolean; status: string; signatureVerified: boolean };
    expect(goodData.recorded).toBe(true);
    expect(goodData.status).toBe("fax.delivered");
    expect(goodData.signatureVerified).toBe(true);
    expect(getTelnyxFaxStatus("fax-9")).toBe("fax.delivered");

    const failedBody = JSON.stringify({
      data: { event_type: "fax.failed", occurred_at: "2026-11-21T12:05:00Z", payload: { id: "fax-9", failure_reason: "no_answer" } },
    });
    const ts2 = String(Math.floor(Date.now() / 1000));
    const failed = await telnyxWebhook(
      new Request("https://test.invalid/api/telnyx/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "telnyx-signature-ed25519": sign(ts2, failedBody), "telnyx-timestamp": ts2 },
        body: failedBody,
      }),
    );
    expect(failed.status).toBe(200);
    expect(getTelnyxFaxStatus("fax-9")).toBe("fax.failed");
    expect(listTelnyxFaxEvents("fax-9")[1].failureReason).toBe("no_answer");
  });

  it("the webhook route accepts unsigned events while no public key is configured — and says so", async () => {
    const body = JSON.stringify({
      data: { event_type: "fax.queued", occurred_at: "2026-11-21T12:00:00Z", payload: { id: "fax-7" } },
    });
    const res = await telnyxWebhook(
      new Request("https://test.invalid/api/telnyx/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { recorded: boolean; signatureVerified: boolean; signatureNote: string };
    expect(data.recorded).toBe(true);
    expect(data.signatureVerified).toBe(false);
    expect(data.signatureNote).toMatch(/accepted unsigned/);
    expect(getTelnyxFaxStatus("fax-7")).toBe("fax.queued");
  });
});
