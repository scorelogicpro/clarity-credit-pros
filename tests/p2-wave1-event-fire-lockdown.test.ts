/**
 * P2-8 — event-fire notification lockdown (Wave 1, Child F).
 *
 * `fireEventNotification` takes NO caller-supplied address anymore:
 * delivery addresses resolve only from the consumer's stored
 * onboarding session contact (`resolveConsumerContact`), the same
 * treatment the flush got in P1 Wave 2b. These tests prove it
 * functionally, with the providers "connected" through the same
 * fake SMTP/Twilio injection the delivery suite uses — so a
 * blocked attempt means the address was missing, not the provider:
 *
 * - An attacker-supplied email/phone delivers nothing: with no
 *   stored address the attempts record `blocked_no_*_on_file`,
 *   the fake SMTP server sees zero connections and the fake
 *   Twilio fetch is never called.
 * - With a stored contact the notification IS delivered to the
 *   stored address when the caller supplies nothing.
 * - With a stored contact AND attacker-supplied addresses, the
 *   send still goes to the stored address only — the supplied
 *   addresses are ignored, not merely unused when nothing is
 *   stored.
 * - The same holds at the route level: POSTing attacker addresses
 *   to /api/command-center/notifications sends nothing to them.
 *
 * No test opens a real socket, calls a live API, or contains a
 * real credential. Synthetic fixture identity only (Jordan Lee).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits } from "@/lib/audit/store";
import { fireEventNotification } from "@/lib/command-center/notifications";
import { clearCommandCenterStore } from "@/lib/command-center/store";
import {
  getOrDefaultPreferences,
  grantTextConsent,
  updatePreferences,
} from "@/lib/command-center/preferences";
import {
  __resetSmtpForTests,
  __setSmtpConnectorForTests,
  type SmtpConnection,
} from "@/lib/integrations/smtp-client";
import {
  __resetTwilioForTests,
  __setTwilioFetchForTests,
} from "@/lib/integrations/twilio-client";
import {
  createSession,
  saveSession,
  __clearStoreForTests as clearOnboardingStore,
} from "@/lib/onboarding/store";

// 09:00 in America/Chicago — outside the default 21:00–08:00 quiet hours.
const MIDDAY = new Date("2026-11-17T15:00:00Z");

const STORED_EMAIL = "jordan.lee@example.test";
const STORED_PHONE = "+15550101234";
const ATTACKER_EMAIL = "attacker@example.test";
const ATTACKER_PHONE = "+15550999999";

const FAKE_HOST = "smtp.test.invalid";
const FAKE_USER = "info@test.invalid";
const FAKE_PASSWORD = "test-smtp-password-LEAK-CHECK-12345";
const FAKE_SID = "ACtestSidLEAKCHECK000000000000000001";
const FAKE_TOKEN = "test-auth-token-LEAK-CHECK-54321";
const FAKE_FROM_NUMBER = "+15550001111";

const ALL_ENV = [
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "SMTP_FROM",
  "SMTP_STARTTLS",
  "COMPANY_POSTAL_ADDRESS",
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_FROM_NUMBER",
] as const;

function src(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf8");
}

function setSmtpEnv(): void {
  process.env.SMTP_HOST = FAKE_HOST;
  process.env.SMTP_PORT = "465";
  process.env.SMTP_USER = FAKE_USER;
  process.env.SMTP_PASSWORD = FAKE_PASSWORD;
  process.env.SMTP_FROM = FAKE_USER;
  // Fake postal address — a test marker only, never a real address.
  process.env.COMPANY_POSTAL_ADDRESS = "1 Test Way, Testville, TS 00000";
}

function setTwilioEnv(): void {
  process.env.TWILIO_ACCOUNT_SID = FAKE_SID;
  process.env.TWILIO_AUTH_TOKEN = FAKE_TOKEN;
  process.env.TWILIO_FROM_NUMBER = FAKE_FROM_NUMBER;
}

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

function installSmtpSuccess(): { connections: FakeSmtp[] } {
  const connections: FakeSmtp[] = [];
  __setSmtpConnectorForTests(async () => {
    const conn = new FakeSmtp(smtpSuccess());
    connections.push(conn);
    return conn;
  });
  return { connections };
}

/** Fake Twilio 201 that records every request body (form-encoded, with `To`). */
function installTwilio201Capturing(): { calls: string[] } {
  const calls: string[] = [];
  __setTwilioFetchForTests(async (_url, init) => {
    calls.push(init.body);
    return {
      ok: true,
      status: 201,
      text: async () => JSON.stringify({ sid: "SMaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", status: "queued" }),
    };
  });
  return { calls };
}

/** Connect both providers through the fakes, so a blocked attempt
 *  means "no address", never "no provider". */
function installProviders(): { connections: FakeSmtp[]; twilioCalls: string[] } {
  setSmtpEnv();
  setTwilioEnv();
  const { connections } = installSmtpSuccess();
  const { calls: twilioCalls } = installTwilio201Capturing();
  return { connections, twilioCalls };
}

/** Seed the consumer's stored onboarding session contact — the
 *  only address source the event-fire path may use. Nulls mean no
 *  address is stored for this consumer. */
function seedSession(consumerId: string, email: string | null, phone: string | null) {
  const session = createSession(consumerId);
  session.contact.email = email;
  session.contact.phone = phone;
  saveSession(session);
  return session;
}

function prefsBoth(consumerId: string) {
  updatePreferences(consumerId, { channel: "both", digest: false });
  grantTextConsent(consumerId, "p2-event-fire-lockdown test");
  return getOrDefaultPreferences(consumerId);
}

type FireEventInput = Parameters<typeof fireEventNotification>[0];

/** Fire audit_complete for a fresh audit run, optionally with
 *  attacker-supplied addresses (cast past the type, which no
 *  longer accepts them — exactly what a hostile caller would do). */
async function fireAuditComplete(
  consumerId: string,
  withAttackerAddresses: boolean,
) {
  const run = runAudit({ consumerId, reports: FX_01 });
  const base = {
    consumerId,
    event: "audit_complete" as const,
    triggerRecord: run.id,
    prefs: prefsBoth(consumerId),
    now: MIDDAY,
  };
  const input = (
    withAttackerAddresses
      ? { ...base, emailAddress: ATTACKER_EMAIL, phoneNumber: ATTACKER_PHONE }
      : base
  ) as unknown as FireEventInput;
  return fireEventNotification(input);
}

describe("P2-8 — event-fire notification lockdown", () => {
  let savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    savedEnv = {};
    for (const name of ALL_ENV) {
      savedEnv[name] = process.env[name];
      delete process.env[name];
    }
    __resetSmtpForTests();
    __resetTwilioForTests();
    clearCommandCenterStore();
    clearAudits();
    clearOnboardingStore();
  });

  afterEach(() => {
    for (const name of ALL_ENV) {
      if (savedEnv[name] === undefined) delete process.env[name];
      else process.env[name] = savedEnv[name]!;
    }
    __resetSmtpForTests();
    __resetTwilioForTests();
    clearCommandCenterStore();
    clearAudits();
    clearOnboardingStore();
  });

  it("an attacker-supplied address delivers nothing when no address is stored", async () => {
    const consumerId = "c-p2-fire-attacker";
    seedSession(consumerId, null, null);
    const { connections, twilioCalls } = installProviders();

    const result = await fireAuditComplete(consumerId, true);
    expect(result.ok).toBe(true);
    const deliveries = result.notification?.deliveries ?? [];
    // In-app delivery is recorded; both out-of-band channels are
    // blocked for want of a stored address — not sent, not queued
    // for a later retry to an attacker address.
    expect(deliveries.find((d) => d.channel === "email")?.status).toBe("blocked_no_email_on_file");
    expect(deliveries.find((d) => d.channel === "text")?.status).toBe("blocked_no_phone_on_file");
    expect(deliveries.some((d) => d.status === "sent_email" || d.status === "sent_text")).toBe(false);
    // The providers were connected and would have sent — prove no
    // send was even attempted to the attacker addresses.
    expect(connections).toHaveLength(0);
    expect(twilioCalls).toHaveLength(0);
  });

  it("a stored session contact delivers when the caller supplies no address", async () => {
    const consumerId = "c-p2-fire-stored";
    seedSession(consumerId, STORED_EMAIL, STORED_PHONE);
    const { connections, twilioCalls } = installProviders();

    const result = await fireAuditComplete(consumerId, false);
    expect(result.ok).toBe(true);
    const deliveries = result.notification?.deliveries ?? [];
    expect(deliveries.find((d) => d.channel === "email")?.status).toBe("sent_email");
    expect(deliveries.find((d) => d.channel === "text")?.status).toBe("sent_text");
    expect(connections).toHaveLength(1);
    expect(connections[0].written.join("\n")).toContain(`RCPT TO:<${STORED_EMAIL}>`);
    expect(twilioCalls).toHaveLength(1);
    expect(new URLSearchParams(twilioCalls[0]).get("To")).toBe(STORED_PHONE);
  });

  it("attacker-supplied addresses are ignored even when a stored contact exists", async () => {
    const consumerId = "c-p2-fire-override";
    seedSession(consumerId, STORED_EMAIL, STORED_PHONE);
    const { connections, twilioCalls } = installProviders();

    const result = await fireAuditComplete(consumerId, true);
    expect(result.ok).toBe(true);
    const deliveries = result.notification?.deliveries ?? [];
    expect(deliveries.find((d) => d.channel === "email")?.status).toBe("sent_email");
    expect(deliveries.find((d) => d.channel === "text")?.status).toBe("sent_text");
    // The send went to the stored contact only: the attacker
    // addresses appear nowhere in what the providers were asked
    // to send.
    expect(connections).toHaveLength(1);
    const smtpWritten = connections[0].written.join("\n");
    expect(smtpWritten).toContain(`RCPT TO:<${STORED_EMAIL}>`);
    expect(smtpWritten).not.toContain(ATTACKER_EMAIL);
    expect(twilioCalls).toHaveLength(1);
    expect(new URLSearchParams(twilioCalls[0]).get("To")).toBe(STORED_PHONE);
    expect(twilioCalls[0]).not.toContain(encodeURIComponent(ATTACKER_PHONE));
  });

  it("the route ignores attacker-supplied addresses — nothing is sent to them", async () => {
    const consumerId = "c-p2-fire-route";
    const session = seedSession(consumerId, null, null);
    const { connections, twilioCalls } = installProviders();
    const run = runAudit({ consumerId, reports: FX_01 });
    prefsBoth(consumerId);

    const { POST } = await import("@/app/api/command-center/notifications/route");
    const res = await POST(
      new Request("http://localhost/api/command-center/notifications", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          consumerId,
          event: "audit_complete",
          triggerRecord: run.id,
          sessionId: session.id,
          emailAddress: ATTACKER_EMAIL,
          phoneNumber: ATTACKER_PHONE,
        }),
      }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      notification?: { deliveries: { channel: string; status: string }[] };
    };
    expect(data.ok).toBe(true);
    const deliveries = data.notification?.deliveries ?? [];
    // The route takes no `now`, so the fire runs at wall-clock
    // time: at midday the attempts record blocked_no_*_on_file
    // (no stored address); inside quiet hours they queue first
    // instead. Either way nothing is delivered — and the zero
    // provider calls below prove nothing was even attempted to
    // the attacker addresses.
    expect(["blocked_no_email_on_file", "queued_quiet_hours"]).toContain(
      deliveries.find((d) => d.channel === "email")?.status,
    );
    expect(["blocked_no_phone_on_file", "queued_quiet_hours"]).toContain(
      deliveries.find((d) => d.channel === "text")?.status,
    );
    expect(deliveries.some((d) => d.status === "sent_email" || d.status === "sent_text")).toBe(false);
    expect(connections).toHaveLength(0);
    expect(twilioCalls).toHaveLength(0);
  });

  it("the event-fire path carries no caller-supplied address (source-level, mirroring the flush test)", () => {
    const route = src("app/api/command-center/notifications/route.ts");
    expect(route).not.toContain("emailAddress:");
    expect(route).not.toContain("phoneNumber:");
    expect(route).toContain("Lockdown (P2-8");

    const lib = src("lib/command-center/notifications.ts");
    expect(lib).toContain("Lockdown (P2-8");
    // The fireEventNotification input type itself carries no address
    // fields at all.
    const sigStart = lib.indexOf("export async function fireEventNotification");
    expect(sigStart).toBeGreaterThan(-1);
    const signature = lib.slice(sigStart, lib.indexOf("}): Promise<FireResult>", sigStart));
    expect(signature).not.toContain("emailAddress");
    expect(signature).not.toContain("phoneNumber");
    // Inside the function, the only address hand-off is the
    // stored-contact resolution — never a caller-supplied value.
    const body = lib.slice(sigStart, lib.indexOf("switch (event)", sigStart));
    expect(body).not.toContain("input.emailAddress");
    expect(body).not.toContain("input.phoneNumber");
    expect(body).toContain("resolveConsumerContact(consumerId)");
    expect(body).toContain("emailAddress: storedContact?.email");
    expect(body).toContain("phoneNumber: storedContact?.phone");

    // The one production caller that used to pass addresses no
    // longer does: it passed the same stored-contact values the
    // lookup now returns.
    const firstLookFire = src("lib/onboarding/first-look-fire.ts");
    expect(firstLookFire).not.toContain("emailAddress:");
    expect(firstLookFire).not.toContain("phoneNumber:");
  });
});
