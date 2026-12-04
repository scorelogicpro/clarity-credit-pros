/**
 * Phase 2 item 4 — Twilio STOP webhook: inbound STOP is received
 * and honored; START re-grants consent.
 *
 * The handler is exercised two ways: directly (handleTwilioInboundMessage)
 * and through the route (POST /api/twilio/inbound), which must
 * answer 200 with empty TwiML for every inbound message — a STOP
 * must never trigger a retry or a reply text. No test sends a real
 * SMS and no real Twilio credential is used: TWILIO_AUTH_TOKEN is
 * unset, so signatures cannot validate and the handler says so in
 * its outcome (dev/test only).
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { clearCommandCenterStore } from "@/lib/command-center/store";
import { getOrDefaultPreferences, grantTextConsent } from "@/lib/command-center/preferences";
import { handleTwilioInboundMessage } from "@/lib/integrations/twilio-inbound";
import { createSession, saveSession } from "@/lib/onboarding/store";
import { POST as twilioInbound } from "@/app/api/twilio/inbound/route";

const WEBHOOK_URL = "https://test.invalid/api/twilio/inbound";

function seedConsumer(consumerId: string, phone: string): void {
  const session = createSession(consumerId);
  session.contact.phone = phone;
  saveSession(session);
  grantTextConsent(consumerId, "test setup");
}

describe("Twilio STOP webhook", () => {
  let savedToken: string | undefined;

  beforeEach(() => {
    savedToken = process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_AUTH_TOKEN;
    clearCommandCenterStore();
  });

  afterEach(() => {
    if (savedToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
    else process.env.TWILIO_AUTH_TOKEN = savedToken;
    clearCommandCenterStore();
  });

  it("a STOP reply revokes text consent immediately and matches by phone digits", () => {
    seedConsumer("test-twilio-stop-1", "555-010-1234");
    expect(getOrDefaultPreferences("test-twilio-stop-1").textConsent.granted).toBe(true);
    const outcome = handleTwilioInboundMessage({
      url: WEBHOOK_URL,
      params: { From: "+1 (555) 010-1234", To: "+15550009999", Body: "stop" },
      signature: null,
    });
    expect(outcome.matched).toBe(true);
    expect(outcome.action).toBe("stop");
    expect(outcome.signatureVerified).toBe(false); // TWILIO_AUTH_TOKEN unset: cannot validate
    expect(outcome.note).toMatch(/STOP reply received/);
    expect(getOrDefaultPreferences("test-twilio-stop-1").textConsent.granted).toBe(false);
    expect(getOrDefaultPreferences("test-twilio-stop-1").textConsent.revokedAt).not.toBeNull();
  });

  it("STOPALL, UNSUBSCRIBE, CANCEL, END, and QUIT all revoke consent", () => {
    for (const [i, word] of ["STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"].entries()) {
      const consumerId = `test-twilio-stop-word-${i}`;
      seedConsumer(consumerId, `555-010-22${i}0`);
      const outcome = handleTwilioInboundMessage({
        url: WEBHOOK_URL,
        params: { From: `+155501022${i}0`, Body: word },
        signature: null,
      });
      expect(outcome.action).toBe("stop");
      expect(getOrDefaultPreferences(consumerId).textConsent.granted).toBe(false);
    }
  });

  it("a START reply re-grants express text consent", () => {
    seedConsumer("test-twilio-start-1", "555-010-4321");
    handleTwilioInboundMessage({
      url: WEBHOOK_URL,
      params: { From: "+15550104321", Body: "STOP" },
      signature: null,
    });
    expect(getOrDefaultPreferences("test-twilio-start-1").textConsent.granted).toBe(false);
    const outcome = handleTwilioInboundMessage({
      url: WEBHOOK_URL,
      params: { From: "+15550104321", Body: "START" },
      signature: null,
    });
    expect(outcome.action).toBe("start");
    const prefs = getOrDefaultPreferences("test-twilio-start-1");
    expect(prefs.textConsent.granted).toBe(true);
    expect(prefs.textConsent.source).toBe("twilio START reply");
  });

  it("an unmatched number changes nothing and leaks no detail; a non-keyword is ignored", () => {
    seedConsumer("test-twilio-unmatched-1", "555-010-7777");
    const unmatched = handleTwilioInboundMessage({
      url: WEBHOOK_URL,
      params: { From: "+15550109999", Body: "STOP" },
      signature: null,
    });
    expect(unmatched.matched).toBe(false);
    expect(unmatched.action).toBe("unmatched");
    expect(getOrDefaultPreferences("test-twilio-unmatched-1").textConsent.granted).toBe(true);
    const ignored = handleTwilioInboundMessage({
      url: WEBHOOK_URL,
      params: { From: "+15550107777", Body: "Hello, is this working?" },
      signature: null,
    });
    expect(ignored.matched).toBe(true);
    expect(ignored.action).toBe("ignored");
    expect(getOrDefaultPreferences("test-twilio-unmatched-1").textConsent.granted).toBe(true);
  });

  it("the route answers 200 with empty TwiML and honors STOP end to end", async () => {
    seedConsumer("test-twilio-route-1", "555-010-8888");
    const form = new URLSearchParams({ From: "+15550108888", To: "+15550009999", Body: "STOP" });
    const res = await twilioInbound(
      new Request(WEBHOOK_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/xml");
    expect(await res.text()).toBe('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
    expect(getOrDefaultPreferences("test-twilio-route-1").textConsent.granted).toBe(false);
  });
});
