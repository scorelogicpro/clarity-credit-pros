/**
 * Command Center store — Master Prompt I.6 (shared tables), I.5.
 *
 * Persistence is Postgres (Supabase) with an in-memory fallback.
 * Every save mirrors the record to its typed table — notifications,
 * notification_deliveries, notification_preferences,
 * mail_received_records — plus a whole-record snapshot row. When
 * Supabase is not configured the mirror is a no-op and this store
 * behaves exactly as the Session 5 in-memory store. Nothing here is
 * presented as persisted to a database unless the repository reports
 * postgres mode.
 *
 * Typed-row notes:
 * - notifications.channel is the in-app channel when an in-app
 *   delivery exists, else the first delivery's channel; sent_at is
 *   set only when an in-app delivery is recorded (the stored record
 *   itself is the evidence). Text/email attempts are recorded in
 *   notification_deliveries with their provider status — never "sent"
 *   without a provider confirmation.
 * - notification_preferences.text_consent_granted_at and
 *   text_consent source have no typed column home; they live in the
 *   snapshot only.
 * - mail_received_records.resolved_by has no typed column home; it
 *   lives in the snapshot only.
 * - next_actions is NOT written: the next action is computed on read
 *   from stored records (VI.5 state machine) and is the single source
 *   of truth. Persisting the derived value would let it go stale.
 *
 * Every preference change and every notification fired is also written
 * to the Session 0 hash-chained activity log — the log is the audit
 * trail, not this store.
 *
 * Status isolation (I.6): this store never writes a dispute status or
 * a freeze status. It only reads them.
 */

import { appendAuditEntry, verifyAuditChain, type AuditEntry } from "@/lib/foundation/audit";
import type { MailReceivedRecord, NotificationPreferences, NotificationRecord } from "./types";
import { __consumerAppIdForUuid } from "@/lib/onboarding/store";
import { mirrorActivityLog, mirrorActivityLogSnapshot } from "@/lib/integrations/activity-log";
import { mirrorDelete, mirrorSnapshot, mirrorUpsert } from "@/lib/integrations/supabase-client";
import { consumerUuid, uuidFor } from "@/lib/foundation/uuid";

const notifications = new Map<string, NotificationRecord>();
const preferences = new Map<string, NotificationPreferences>();
const mailReceived = new Map<string, MailReceivedRecord>();

let activityLog: AuditEntry[] = [];

export function logCommandCenterActivity(input: Omit<AuditEntry, "id" | "createdAt" | "previousHash" | "hash">): void {
  activityLog = appendAuditEntry(activityLog, input);
  mirrorActivityLog("command-center", activityLog[activityLog.length - 1]);
  mirrorActivityLogSnapshot("command-center", activityLog);
}

export function getCommandCenterActivityLog(): AuditEntry[] {
  return activityLog;
}

export function verifyCommandCenterActivityLog(): boolean {
  return verifyAuditChain(activityLog);
}

/** Hydration: replace the in-memory log with entries loaded from Postgres (chain order). */
export function __loadActivityLog(entries: AuditEntry[]): void {
  activityLog = entries;
}

export function saveNotification(record: NotificationRecord): void {
  notifications.set(record.id, record);
  const inApp = record.deliveries.some((d) => d.channel === "in_app");
  mirrorUpsert("notifications", {
    id: uuidFor("notifications", record.id),
    app_id: record.id,
    consumer_id: consumerUuid(record.consumerId),
    event: record.event,
    channel: inApp ? "in_app" : (record.deliveries[0]?.channel ?? null),
    sent_at: inApp ? record.createdAt : null,
    event_key: record.eventKey,
    body: record.body,
    preview: record.preview,
    link: record.link,
    trigger_record: record.triggerRecord,
    digest: record.digest,
  });
  for (const delivery of record.deliveries) {
    // The notification_deliveries CHECK constraint (migration 0006)
    // allows only ('text', 'email', 'portal'): the in-app channel
    // is 'portal' in the database's vocabulary. The unmapped
    // 'in_app' value violated notification_deliveries_channel_check
    // (23514) on every notification (defect 4, 2026-11-21 — the
    // live mirrorErrors). Map it here, at the write, so the stored
    // record keeps 'in_app' and only the typed row translates.
    // Hydration (__hydrateFromRows, below) maps 'portal' back.
    mirrorUpsert("notification_deliveries", {
      id: uuidFor("notification_deliveries", `${record.id}:${delivery.channel}:${delivery.attemptedAt}`),
      app_id: `${record.id}:${delivery.channel}:${delivery.attemptedAt}`,
      consumer_id: consumerUuid(record.consumerId),
      notification_id: uuidFor("notifications", record.id),
      channel: delivery.channel === "in_app" ? "portal" : delivery.channel,
      status: delivery.status,
      reason: delivery.reason,
      created_at: delivery.attemptedAt,
    });
  }
  mirrorSnapshot("notifications", record.id, record.consumerId, record);
}

export function getNotification(id: string): NotificationRecord | undefined {
  return notifications.get(id);
}

/** One message per event: find the notification already fired for an event key. */
export function findNotificationByEventKey(consumerId: string, eventKey: string): NotificationRecord | undefined {
  return [...notifications.values()].find((n) => n.consumerId === consumerId && n.eventKey === eventKey);
}

export function listNotifications(consumerId?: string): NotificationRecord[] {
  const all = [...notifications.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return consumerId ? all.filter((n) => n.consumerId === consumerId) : all;
}

export function savePreferences(prefs: NotificationPreferences): void {
  preferences.set(prefs.consumerId, prefs);
  mirrorUpsert("notification_preferences", {
    id: uuidFor("notification_preferences", prefs.consumerId),
    app_id: prefs.consumerId,
    consumer_id: consumerUuid(prefs.consumerId),
    text_consent: prefs.textConsent.granted,
    email_consent: prefs.emailUnsubscribedAt === null,
    channel: prefs.channel,
    digest: prefs.digest,
    quiet_hours_start: prefs.quietHoursStart,
    quiet_hours_end: prefs.quietHoursEnd,
    timezone: prefs.timezone,
    text_consent_revoked_at: prefs.textConsent.revokedAt,
    email_unsubscribed_at: prefs.emailUnsubscribedAt,
  });
  mirrorSnapshot("notification_preferences", prefs.consumerId, prefs.consumerId, prefs);
}

export function getPreferences(consumerId: string): NotificationPreferences | undefined {
  return preferences.get(consumerId);
}

export function saveMailReceived(record: MailReceivedRecord): void {
  mailReceived.set(record.id, record);
  mirrorUpsert("mail_received_records", {
    id: uuidFor("mail_received_records", record.id),
    app_id: record.id,
    consumer_id: consumerUuid(record.consumerId),
    bureau: record.bureau,
    description: record.description,
    received_at: record.createdAt,
    resolved_at: record.resolvedAt,
  });
  mirrorSnapshot("mail_received_records", record.id, record.consumerId, record);
}

export function getMailReceived(id: string): MailReceivedRecord | undefined {
  return mailReceived.get(id);
}

export function listMailReceived(consumerId?: string): MailReceivedRecord[] {
  const all = [...mailReceived.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return consumerId ? all.filter((m) => m.consumerId === consumerId) : all;
}

/** Test support: clear the local-only store between test cases. */
export function clearCommandCenterStore(): void {
  notifications.clear();
  preferences.clear();
  mailReceived.clear();
  activityLog = [];
}

/**
 * Erasure (Forced Phase 1 (a)): delete every Command Center
 * record for one consumer — notifications (and their delivery
 * attempts, which live on the notification), notification
 * preferences, and mail-received records — in memory and in
 * Postgres. The typed mirror rows carry consumer_id as the
 * consumer uuid; the snapshots carry it as the app id. The
 * hash-chained Command Center activity log is NOT deleted — like
 * the shared activity_log, it is the tamper-evident trail, and
 * the erasure is recorded there as a tombstone (see
 * lib/privacy/erasure.ts). Returns per-collection counts.
 */
export function deleteCommandCenterDataForConsumer(consumerId: string): {
  notifications: number;
  preferences: number;
  mailReceived: number;
} {
  const counts = { notifications: 0, preferences: 0, mailReceived: 0 };
  for (const [id, record] of [...notifications]) {
    if (record.consumerId === consumerId) {
      notifications.delete(id);
      counts.notifications += 1;
    }
  }
  if (preferences.has(consumerId)) {
    preferences.delete(consumerId);
    counts.preferences += 1;
  }
  for (const [id, record] of [...mailReceived]) {
    if (record.consumerId === consumerId) {
      mailReceived.delete(id);
      counts.mailReceived += 1;
    }
  }
  if (counts.notifications + counts.preferences + counts.mailReceived === 0) return counts;
  const uuid = consumerUuid(consumerId);
  // consumerUuid is null only for an empty id; the uuid-keyed
  // tables hold no row for one, so skip them then.
  if (uuid !== null) {
    for (const table of ["notifications", "notification_deliveries", "notification_preferences", "mail_received_records"]) {
      mirrorDelete(table, "consumer_id", uuid);
    }
  }
  mirrorDelete("record_snapshots", "consumer_id", consumerId);
  return counts;
}

// ---------------------------------------------------------------------------
// Hydration. Snapshots (loaded last) replace the typed reconstruction
// with the whole record. The typed reconstruction below is the fallback
// when a snapshot is missing; it resolves consumer app ids through the
// onboarding-profile index. Delivery rows are joined to their
// notification by notification uuid.
// ---------------------------------------------------------------------------

/** notification row uuid -> notification app id, for joining deliveries. */
const notificationUuidIndex = new Map<string, string>();

export function __hydrateFromRows(table: string, rows: Record<string, unknown>[]): void {
  switch (table) {
    case "notifications": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = __consumerAppIdForUuid(row.consumer_id as string);
        if (!id || !consumerId || notifications.has(id)) continue;
        notificationUuidIndex.set(row.id as string, id);
        notifications.set(id, {
          id,
          consumerId,
          event: (row.event as NotificationRecord["event"]) ?? "case_team_message",
          eventKey: (row.event_key as string) ?? "",
          body: (row.body as string) ?? "",
          preview: (row.preview as string) ?? "",
          link: (row.link as string) ?? "",
          triggerRecord: (row.trigger_record as string) ?? "",
          digest: row.digest === true,
          deliveries: [],
          createdAt: (row.created_at as string) ?? new Date().toISOString(),
        });
      }
      break;
    }
    case "notification_deliveries": {
      for (const row of rows) {
        const notificationId = notificationUuidIndex.get(row.notification_id as string);
        const notification = notificationId ? notifications.get(notificationId) : undefined;
        if (!notification) continue;
        // The database calls the in-app channel 'portal' (migration
        // 0006 CHECK); the stored record calls it 'in_app'. Map it
        // back here so a hydrated record matches what saveNotification
        // stored (defect 4, 2026-11-21).
        const rawChannel = row.channel as string | undefined;
        const channel = (rawChannel === "portal" ? "in_app" : rawChannel) as NotificationRecord["deliveries"][number]["channel"];
        const attemptedAt = (row.created_at as string) ?? "";
        if (notification.deliveries.some((d) => d.channel === channel && d.attemptedAt === attemptedAt)) continue;
        notification.deliveries.push({
          channel: channel ?? "in_app",
          status: (row.status as NotificationRecord["deliveries"][number]["status"]) ?? "queued",
          attemptedAt,
          reason: (row.reason as string) ?? "",
        });
      }
      break;
    }
    case "notification_preferences": {
      for (const row of rows) {
        const consumerId = row.app_id as string | undefined;
        if (!consumerId || preferences.has(consumerId)) continue;
        preferences.set(consumerId, {
          consumerId,
          channel: (row.channel as NotificationPreferences["channel"]) ?? "unknown",
          textConsent: {
            granted: row.text_consent === true,
            // grantedAt / source have no typed column home.
            grantedAt: null,
            revokedAt: (row.text_consent_revoked_at as string | null) ?? null,
            source: null,
          },
          emailUnsubscribedAt: (row.email_unsubscribed_at as string | null) ?? null,
          digest: row.digest === true,
          quietHoursStart: (row.quiet_hours_start as string) ?? "21:00",
          quietHoursEnd: (row.quiet_hours_end as string) ?? "08:00",
          timezone: (row.timezone as string) ?? "America/Chicago",
          updatedAt: (row.created_at as string) ?? new Date().toISOString(),
        });
      }
      break;
    }
    case "mail_received_records": {
      for (const row of rows) {
        const id = row.app_id as string | undefined;
        const consumerId = __consumerAppIdForUuid(row.consumer_id as string);
        if (!id || !consumerId || mailReceived.has(id)) continue;
        mailReceived.set(id, {
          id,
          consumerId,
          bureau: (row.bureau as string | null) ?? null,
          description: (row.description as string) ?? "",
          createdAt: (row.created_at as string) ?? new Date().toISOString(),
          resolvedAt: (row.resolved_at as string | null) ?? null,
          // resolvedBy has no typed column home.
          resolvedBy: null,
        });
      }
      break;
    }
    case "record_snapshots": {
      for (const row of rows) {
        const snapshot = row.snapshot as Record<string, unknown> | undefined;
        const appId = row.app_id as string | undefined;
        if (!snapshot || !appId) continue;
        switch (row.aggregate) {
          case "notifications":
            notifications.set(appId, snapshot as unknown as NotificationRecord);
            break;
          case "notification_preferences":
            preferences.set(appId, snapshot as unknown as NotificationPreferences);
            break;
          case "mail_received_records":
            mailReceived.set(appId, snapshot as unknown as MailReceivedRecord);
            break;
          default:
            break;
        }
      }
      break;
    }
    default:
      break;
  }
}
