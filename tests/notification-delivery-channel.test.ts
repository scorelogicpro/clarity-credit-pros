/**
 * Defect 4 — notification_deliveries channel check (2026-11-21).
 *
 * Live evidence: mirrorErrors 2 — the Supabase upsert into
 * notification_deliveries violated check constraint
 * notification_deliveries_channel_check (23514). Root cause: the
 * database allows only ('text', 'email', 'portal') for that
 * column (migration 0006), but the in-app delivery was mirrored
 * with channel "in_app" — the in-app name in the code, the portal
 * name in the database's vocabulary.
 *
 * The fix is at the write, in lib/command-center/store.ts:
 * saveNotification maps "in_app" to "portal" when mirroring a
 * delivery row, and hydration maps "portal" back to "in_app", so
 * the stored record is unchanged and the round trip preserves it.
 * No migration is needed: the database's vocabulary stands.
 *
 * The fake adapter below captures mirror rows; flushPendingMirrors
 * awaits the queue. No live database is touched.
 *
 * Run: npx vitest run tests/notification-delivery-channel.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  flushPendingMirrors,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import {
  __hydrateFromRows,
  clearCommandCenterStore,
  getNotification,
  saveNotification,
} from "@/lib/command-center/store";
import {
  createSession,
  saveSession,
  __clearStoreForTests,
  __hydrateFromRows as __hydrateOnboardingFromRows,
} from "@/lib/onboarding/store";
import { consumerUuid } from "@/lib/foundation/uuid";
import type { NotificationRecord } from "@/lib/command-center/types";

/** Capturing fake adapter: records every mirrored row. */
function capturingAdapter(captured: { table: string; row: Record<string, unknown> }[]): RepositoryAdapter {
  return {
    upsert: async (table, row) => {
      captured.push({ table, row });
    },
    deleteEq: async () => {},
    selectAll: async () => [],
    selectEq: async () => [],
  };
}

const CONSUMER_ID = "test-consumer-4";
const ATTEMPTED_AT = "2026-11-21T00:00:00.000Z";

function testRecord(): NotificationRecord {
  return {
    id: "notif_test4",
    consumerId: CONSUMER_ID,
    event: "first_look_ready",
    eventKey: "first-look:test",
    body: "Your first look is ready. We counted 1 account (EQ 1), with 0 things to investigate. Open your Command Center to see what we found.",
    preview: "Your first look is ready.",
    link: "/command-center",
    triggerRecord: "first-look:test",
    digest: false,
    deliveries: [
      { channel: "in_app", status: "delivered_in_app", attemptedAt: ATTEMPTED_AT, reason: "Stored and listed in the authenticated portal." },
      { channel: "text", status: "blocked_no_text_consent", attemptedAt: ATTEMPTED_AT, reason: "No recorded express text consent for this consumer." },
    ],
    createdAt: ATTEMPTED_AT,
  };
}

beforeEach(() => {
  __clearStoreForTests();
  clearCommandCenterStore();
});

afterEach(() => {
  __resetRepositoryForTests();
  __clearStoreForTests();
  clearCommandCenterStore();
});

describe("notification_deliveries mirror — in_app is portal in the database", () => {
  it("mirrors the in-app delivery as channel portal, never in_app", async () => {
    const captured: { table: string; row: Record<string, unknown> }[] = [];
    __setRepositoryAdapterForTests(capturingAdapter(captured));
    saveNotification(testRecord());
    await flushPendingMirrors();
    const deliveryRows = captured.filter((c) => c.table === "notification_deliveries");
    expect(deliveryRows).toHaveLength(2);
    const channels = deliveryRows.map((c) => c.row.channel as string).sort();
    expect(channels).toEqual(["portal", "text"]);
    // The stored record itself is unchanged — only the typed row
    // translates.
    expect(getNotification("notif_test4")?.deliveries[0].channel).toBe("in_app");
  });

  it("hydration maps portal back to in_app, so the round trip preserves the delivery", async () => {
    const captured: { table: string; row: Record<string, unknown> }[] = [];
    __setRepositoryAdapterForTests(capturingAdapter(captured));
    // A session registers the consumer uuid mapping hydration needs.
    const session = createSession(CONSUMER_ID);
    saveSession(session);
    saveNotification(testRecord());
    await flushPendingMirrors();
    const notificationRows = captured
      .filter((c) => c.table === "notifications")
      .map((c) => c.row);
    const deliveryRows = captured
      .filter((c) => c.table === "notification_deliveries")
      .map((c) => c.row);
    expect(notificationRows).toHaveLength(1);
    expect(deliveryRows).toHaveLength(2);
    // Simulate a restart: clear the store, rehydrate from the rows.
    // The consumer uuid mapping comes from the onboarding_profiles
    // pass, exactly as a real hydration does.
    clearCommandCenterStore();
    __hydrateOnboardingFromRows("onboarding_profiles", [
      { app_id: CONSUMER_ID, consumer_id: consumerUuid(CONSUMER_ID) },
    ]);
    __hydrateFromRows("notifications", notificationRows);
    __hydrateFromRows("notification_deliveries", deliveryRows);
    const hydrated = getNotification("notif_test4");
    expect(hydrated).toBeDefined();
    const channels = (hydrated?.deliveries ?? []).map((d) => d.channel).sort();
    expect(channels).toEqual(["in_app", "text"]);
  });
});
