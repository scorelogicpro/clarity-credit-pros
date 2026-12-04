/**
 * Forced Phase 1 (c) — the digest is strictly daily.
 *
 * The old schedule was a rolling 15-minute batch: every flush
 * sent a digest for whatever had queued since the last one, so a
 * consumer could get several digests a day. The cron is now once
 * daily at a fixed hour, America/Chicago (render.yaml), and the
 * flush keys each digest send on sent_on, the Chicago calendar
 * date — a second flush the same day (cron retry, manual POST)
 * leaves newly queued messages for tomorrow instead of sending
 * a second digest.
 *
 * Synthetic data only. No live provider is called: the flush
 * runs with an injected fake transport.
 */

import { describe, it, expect, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  chicagoDateString,
  digestAlreadySent,
  fireNotification,
  flushQueuedNotifications,
} from "@/lib/command-center/notifications";
import { clearCommandCenterStore, savePreferences } from "@/lib/command-center/store";
import { defaultPreferences } from "@/lib/command-center/preferences";
import {
  __clearStoreForTests,
  createSession,
  saveSession,
} from "@/lib/onboarding/store";
import type { NotificationPreferences } from "@/lib/command-center/types";

const CONSUMER = "c-digest-daily";
const EMAIL = "digest-consumer@example.test";

// 09:00 America/Chicago — outside the default 21:00–08:00 quiet hours.
const DAY_ONE_9AM = new Date("2026-11-17T15:00:00Z");
const DAY_ONE_NOON = new Date("2026-11-17T18:00:00Z");
const DAY_TWO_9AM = new Date("2026-11-18T15:00:00Z");

function digestPrefs(): NotificationPreferences {
  return { ...defaultPreferences(CONSUMER, "email"), digest: true };
}

const fakeTransport = (sent: { emails: number }) => ({
  sendText: async () => ({ ok: true as const, messageSid: "SMfake", providerResponse: "ok (fake)" }),
  sendEmail: async () => {
    sent.emails += 1;
    return { ok: true as const, providerResponse: "250 Ok (fake)" };
  },
});

let counter = 0;
async function queueDigestMessage(now: Date): Promise<void> {
  counter += 1;
  const result = await fireNotification({
    consumerId: CONSUMER,
    event: "audit_complete",
    eventKey: `digest-test:${counter}`,
    context: { beingDisputed: 1, needsAnswer: 0, looksAccurate: 2 },
    prefs: digestPrefs(),
    now,
    emailAddress: EMAIL,
  });
  expect(result.ok).toBe(true);
  expect(result.notification?.deliveries.find((d) => d.channel === "email")?.status).toBe("queued_digest");
}

beforeEach(() => {
  clearCommandCenterStore();
  __clearStoreForTests();
  counter = 0;
  const session = createSession(CONSUMER);
  session.contact.email = EMAIL;
  saveSession(session);
  savePreferences(digestPrefs());
});

describe("strictly daily digest (sent_on key)", () => {
  it("one digest per Chicago day per channel: a second flush the same day sends nothing, the next day sends again", async () => {
    const sent = { emails: 0 };
    await queueDigestMessage(DAY_ONE_9AM);

    const first = await flushQueuedNotifications({ now: DAY_ONE_9AM, transport: fakeTransport(sent) });
    expect(first.delivered.filter((e) => e.channel === "email")).toHaveLength(1);
    expect(sent.emails).toBe(1);
    expect(digestAlreadySent(CONSUMER, "email", "2026-11-17")).toBe(true);

    // More messages queue after the digest went out — a second
    // flush the SAME Chicago day must not send a second digest.
    await queueDigestMessage(DAY_ONE_NOON);
    const second = await flushQueuedNotifications({ now: DAY_ONE_NOON, transport: fakeTransport(sent) });
    expect(second.delivered).toHaveLength(0);
    expect(sent.emails).toBe(1);
    expect(second.stillQueued.some((e) => /already sent/.test(e.detail) && /2026-11-17/.test(e.detail))).toBe(true);

    // Next Chicago day: the queued messages go out as one digest.
    const third = await flushQueuedNotifications({ now: DAY_TWO_9AM, transport: fakeTransport(sent) });
    expect(third.delivered.filter((e) => e.channel === "email")).toHaveLength(1);
    expect(sent.emails).toBe(2);
    expect(digestAlreadySent(CONSUMER, "email", "2026-11-18")).toBe(true);
  });

  it("sent_on is the America/Chicago date, not UTC: a digest sent at 23:59 Chicago does not block 00:30 Chicago", () => {
    expect(chicagoDateString(new Date("2026-11-17T05:59:00Z"))).toBe("2026-11-16");
    expect(chicagoDateString(new Date("2026-11-17T06:00:00Z"))).toBe("2026-11-17");
    expect(chicagoDateString(new Date("2026-11-17T15:00:00Z"))).toBe("2026-11-17");
  });
});

describe("render.yaml digest cron", () => {
  it("the cron entry is live, daily, and the 15-minute rolling batch is gone", () => {
    const yaml = fs.readFileSync(path.resolve(__dirname, "../render.yaml"), "utf-8");
    expect(yaml).toContain("name: clarity-credit-pros-notification-flush");
    expect(yaml).toContain('schedule: "0 14 * * *"');
    expect(yaml).not.toContain('"*/15 * * * *"');
    expect(yaml).not.toContain("DEFERRED by the parent");
    expect(yaml).toMatch(/type: cron\s*\n\s*name: clarity-credit-pros-notification-flush/);
  });
});
