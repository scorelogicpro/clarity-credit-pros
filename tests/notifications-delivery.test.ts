/**
 * Notification delivery wiring tests — DEPLOY.md Step 3 (email + SMS).
 *
 * fireNotification is exercised directly (no stored event needed):
 * with providers configured and fake transports injected, a real
 * outcome is recorded — "sent_email" only on SMTP 250 acceptance,
 * "sent_text" only on Twilio HTTP 201 with a Message SID. Every gate
 * (digest, quiet hours, unsubscribe, text consent / STOP) still runs
 * before any send, and a missing address blocks the attempt instead
 * of guessing one. No test opens a real socket, calls a live API, or
 * contains a real credential.
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { fireNotification } from "@/lib/command-center/notifications";
import { clearCommandCenterStore } from "@/lib/command-center/store";
import { defaultPreferences } from "@/lib/command-center/preferences";
import {
  __resetSmtpForTests,
  __setSmtpConnectorForTests,
  type SmtpConnection,
} from "@/lib/integrations/smtp-client";
import {
  __resetTwilioForTests,
  __setTwilioFetchForTests,
} from "@/lib/integrations/twilio-client";
import type { NotificationPreferences } from "@/lib/command-center/types";

// 09:00 in America/Chicago — outside the default 21:00–08:00 quiet hours.
const MIDDAY = new Date("2026-11-17T15:00:00Z");
// 02:00 in America/Chicago — inside quiet hours.
const NIGHT = new Date("2026-11-17T08:00:00Z");

const FAKE_HOST = "smtp.test.invalid";
const FAKE_USER = "info@test.invalid";
const FAKE_PASSWORD = "test-smtp-password-LEAK-CHECK-12345";
const FAKE_EMAIL = "consumer@example.test";
const FAKE_SID = "ACtestSidLEAKCHECK000000000000000001";
const FAKE_TOKEN = "test-auth-token-LEAK-CHECK-54321";
const FAKE_FROM_NUMBER = "+15550001111";
const FAKE_PHONE = "+15550002222";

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

function installTwilio201(sid = "SMaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"): void {
  __setTwilioFetchForTests(async () => ({
    ok: true,
    status: 201,
    text: async () => JSON.stringify({ sid, status: "queued" }),
  }));
}

function emailPrefs(overrides: Partial<NotificationPreferences> = {}): NotificationPreferences {
  return { ...defaultPreferences("c-delivery", "email"), ...overrides };
}

function textPrefs(overrides: Partial<NotificationPreferences> = {}): NotificationPreferences {
  const prefs = defaultPreferences("c-delivery", "text");
  prefs.textConsent = { granted: true, grantedAt: "2026-11-17T00:00:00.000Z", revokedAt: null, source: "test" };
  return { ...prefs, ...overrides };
}

let counter = 0;

function fire(
  prefs: NotificationPreferences,
  options: { emailAddress?: string; phoneNumber?: string; now?: Date } = {},
) {
  counter += 1;
  return fireNotification({
    consumerId: "c-delivery",
    event: "audit_complete",
    eventKey: `delivery-test:${counter}`,
    context: { beingDisputed: 1, needsAnswer: 0, looksAccurate: 2 },
    prefs,
    now: options.now ?? MIDDAY,
    emailAddress: options.emailAddress,
    phoneNumber: options.phoneNumber,
  });
}

describe("quiet hours gate (regression: isQuietHours used to always return false)", () => {
  it("02:00 in America/Chicago is inside the 21:00–08:00 window; 09:00 is outside", async () => {
    const { isQuietHours } = await import("@/lib/command-center/preferences");
    const prefs = defaultPreferences("c-delivery", "email");
    expect(isQuietHours(new Date("2026-11-17T08:00:00Z"), prefs)).toBe(true);
    expect(isQuietHours(new Date("2026-11-17T15:00:00Z"), prefs)).toBe(false);
  });
});

describe("notification delivery wiring", () => {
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
  });

  afterEach(() => {
    for (const name of ALL_ENV) {
      if (savedEnv[name] === undefined) delete process.env[name];
      else process.env[name] = savedEnv[name]!;
    }
    __resetSmtpForTests();
    __resetTwilioForTests();
    clearCommandCenterStore();
  });

  it("email: configured + address + SMTP 250 records sent_email", async () => {
    setSmtpEnv();
    const { connections } = installSmtpSuccess();
    const result = await fire(emailPrefs(), { emailAddress: FAKE_EMAIL });
    expect(result.ok).toBe(true);
    const email = result.notification?.deliveries.find((d) => d.channel === "email");
    expect(email?.status).toBe("sent_email");
    expect(email?.reason).toContain("250 2.0.0 Ok");
    expect(connections).toHaveLength(1);
    // The sent message carries the notification subject and body.
    const data = connections[0].written.join("\n");
    expect(data).toContain("Subject: Your audit is complete.");
    expect(data).toContain("1 accounts are being disputed");
  });

  it("email: configured but no address on file records blocked_no_email_on_file and never connects", async () => {
    setSmtpEnv();
    let connects = 0;
    __setSmtpConnectorForTests(async () => {
      connects += 1;
      return new FakeSmtp(smtpSuccess());
    });
    const result = await fire(emailPrefs());
    expect(result.ok).toBe(true);
    expect(result.notification?.deliveries.find((d) => d.channel === "email")?.status).toBe("blocked_no_email_on_file");
    expect(connects).toBe(0);
  });

  it("email: unconfigured records not_sent_provider_not_configured and never connects", async () => {
    let connects = 0;
    __setSmtpConnectorForTests(async () => {
      connects += 1;
      return new FakeSmtp(smtpSuccess());
    });
    const result = await fire(emailPrefs(), { emailAddress: FAKE_EMAIL });
    expect(result.ok).toBe(true);
    expect(result.notification?.deliveries.find((d) => d.channel === "email")?.status).toBe(
      "not_sent_provider_not_configured",
    );
    expect(connects).toBe(0);
  });

  it("email: SMTP auth failure records failed_email, never sent", async () => {
    setSmtpEnv();
    __setSmtpConnectorForTests(async () => {
      return new FakeSmtp([
        "220 smtp.test.invalid ESMTP ready",
        "250 smtp.test.invalid",
        "334 VXNlcm5hbWU6",
        "334 UGFzc3dvcmQ6",
        "535 5.7.8 Authentication credentials invalid",
      ]);
    });
    const result = await fire(emailPrefs(), { emailAddress: FAKE_EMAIL });
    expect(result.ok).toBe(true);
    const email = result.notification?.deliveries.find((d) => d.channel === "email");
    expect(email?.status).toBe("failed_email");
    expect(email?.reason).toMatch(/authentication failed/i);
    expect(result.notification?.deliveries.some((d) => d.status === "sent_email")).toBe(false);
    expect(JSON.stringify(result)).not.toContain(FAKE_PASSWORD);
  });

  it("email: digest, quiet hours, and unsubscribe all run before any send", async () => {
    setSmtpEnv();
    let connects = 0;
    __setSmtpConnectorForTests(async () => {
      connects += 1;
      return new FakeSmtp(smtpSuccess());
    });
    const digest = await fire(emailPrefs({ digest: true }), { emailAddress: FAKE_EMAIL });
    expect(digest.notification?.deliveries.find((d) => d.channel === "email")?.status).toBe("queued_digest");
    const quiet = await fire(emailPrefs(), { emailAddress: FAKE_EMAIL, now: NIGHT });
    expect(quiet.notification?.deliveries.find((d) => d.channel === "email")?.status).toBe("queued_quiet_hours");
    const unsub = await fire(emailPrefs({ emailUnsubscribedAt: "2026-11-17T00:00:00.000Z" }), {
      emailAddress: FAKE_EMAIL,
    });
    expect(unsub.notification?.deliveries.find((d) => d.channel === "email")?.status).toBe(
      "blocked_unsubscribed_email",
    );
    expect(connects).toBe(0);
  });

  it("text: configured + consent + phone + Twilio 201 records sent_text with the SID", async () => {
    setTwilioEnv();
    installTwilio201();
    const result = await fire(textPrefs(), { phoneNumber: FAKE_PHONE });
    expect(result.ok).toBe(true);
    const text = result.notification?.deliveries.find((d) => d.channel === "text");
    expect(text?.status).toBe("sent_text");
    expect(text?.reason).toContain("SMaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(JSON.stringify(result)).not.toContain(FAKE_TOKEN);
  });

  it("text: configured but no phone on file records blocked_no_phone_on_file", async () => {
    setTwilioEnv();
    let calls = 0;
    __setTwilioFetchForTests(async () => {
      calls += 1;
      return { ok: true, status: 201, text: async () => JSON.stringify({ sid: "SMxxx" }) };
    });
    const result = await fire(textPrefs());
    expect(result.ok).toBe(true);
    expect(result.notification?.deliveries.find((d) => d.channel === "text")?.status).toBe("blocked_no_phone_on_file");
    expect(calls).toBe(0);
  });

  it("text: malformed phone records failed_text and never calls Twilio", async () => {
    setTwilioEnv();
    let calls = 0;
    __setTwilioFetchForTests(async () => {
      calls += 1;
      return { ok: true, status: 201, text: async () => JSON.stringify({ sid: "SMxxx" }) };
    });
    const result = await fire(textPrefs(), { phoneNumber: "555-010-1234" });
    expect(result.ok).toBe(true);
    const text = result.notification?.deliveries.find((d) => d.channel === "text");
    expect(text?.status).toBe("failed_text");
    expect(text?.reason).toMatch(/not valid E\.164/);
    expect(calls).toBe(0);
  });

  it("text: unconfigured records not_sent_provider_not_configured and never calls Twilio", async () => {
    let calls = 0;
    __setTwilioFetchForTests(async () => {
      calls += 1;
      return { ok: true, status: 201, text: async () => JSON.stringify({ sid: "SMxxx" }) };
    });
    const result = await fire(textPrefs(), { phoneNumber: FAKE_PHONE });
    expect(result.ok).toBe(true);
    expect(result.notification?.deliveries.find((d) => d.channel === "text")?.status).toBe(
      "not_sent_provider_not_configured",
    );
    expect(calls).toBe(0);
  });

  it("text: Twilio 400 records failed_text, never sent", async () => {
    setTwilioEnv();
    __setTwilioFetchForTests(async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ code: 21211, message: "fake" }),
    }));
    const result = await fire(textPrefs(), { phoneNumber: FAKE_PHONE });
    expect(result.ok).toBe(true);
    expect(result.notification?.deliveries.find((d) => d.channel === "text")?.status).toBe("failed_text");
    expect(result.notification?.deliveries.some((d) => d.status === "sent_text")).toBe(false);
  });

  it("text: STOP still blocks before any send", async () => {
    setTwilioEnv();
    let calls = 0;
    __setTwilioFetchForTests(async () => {
      calls += 1;
      return { ok: true, status: 201, text: async () => JSON.stringify({ sid: "SMxxx" }) };
    });
    const prefs = textPrefs();
    prefs.textConsent = { granted: false, grantedAt: null, revokedAt: "2026-11-17T00:00:00.000Z", source: "STOP" };
    const result = await fire(prefs, { phoneNumber: FAKE_PHONE });
    expect(result.ok).toBe(true);
    expect(result.notification?.deliveries.find((d) => d.channel === "text")?.status).toBe("blocked_stop");
    expect(calls).toBe(0);
  });

  it("a notification is never recorded sent without SMTP 250 / Twilio 201 evidence", async () => {
    setSmtpEnv();
    setTwilioEnv();
    // Both providers configured, but the SMTP server refuses the
    // recipient and Twilio returns a 400: nothing may read as sent.
    __setSmtpConnectorForTests(async () => {
      return new FakeSmtp([
        "220 smtp.test.invalid ESMTP ready",
        "250 smtp.test.invalid",
        "334 VXNlcm5hbWU6",
        "334 UGFzc3dvcmQ6",
        "235 2.7.0 Authentication successful",
        "250 2.1.0 Sender OK",
        "550 5.1.1 Recipient rejected",
      ]);
    });
    __setTwilioFetchForTests(async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ code: 21211, message: "fake" }),
    }));
    const prefs = { ...textPrefs(), channel: "both" as const };
    const result = await fire(prefs, { emailAddress: FAKE_EMAIL, phoneNumber: FAKE_PHONE });
    expect(result.ok).toBe(true);
    const statuses = (result.notification?.deliveries ?? []).map((d) => d.status);
    expect(statuses).toContain("failed_email");
    expect(statuses).toContain("failed_text");
    expect(statuses.some((s) => s === "sent_email" || s === "sent_text")).toBe(false);
  });
});
