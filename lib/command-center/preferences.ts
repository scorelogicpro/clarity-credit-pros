/**
 * Notification preferences — Master Prompt I.9, VI.7.
 *
 * The channel comes from the onboarding `update_preference` handoff
 * (Session 1): text, email, both, portal, or unknown. It is changeable
 * here; a change affects FUTURE notifications only — notifications
 * already fired keep the deliveries recorded when they fired.
 *
 * Text delivery additionally requires recorded express text consent
 * (47 U.S.C. § 227). A STOP reply revokes consent immediately and ends
 * text messages. Email carries an unsubscribe for non-essential
 * messages. Quiet hours are respected in the consumer's time zone.
 */

import type { NotificationChannel } from "@/lib/onboarding/handoffs";
import {
  getPreferences,
  logCommandCenterActivity,
  savePreferences,
} from "./store";
import {
  DEFAULT_QUIET_HOURS_END,
  DEFAULT_QUIET_HOURS_START,
  DEFAULT_TIMEZONE,
  type NotificationPreferences,
} from "./types";

export function defaultPreferences(
  consumerId: string,
  channel: NotificationChannel = "unknown",
): NotificationPreferences {
  const now = new Date().toISOString();
  return {
    consumerId,
    channel,
    textConsent: { granted: false, grantedAt: null, revokedAt: null, source: null },
    emailUnsubscribedAt: null,
    digest: false,
    quietHoursStart: DEFAULT_QUIET_HOURS_START,
    quietHoursEnd: DEFAULT_QUIET_HOURS_END,
    timezone: DEFAULT_TIMEZONE,
    updatedAt: now,
  };
}

/** Load stored preferences, or the defaults for this consumer. */
export function getOrDefaultPreferences(
  consumerId: string,
  channel: NotificationChannel = "unknown",
): NotificationPreferences {
  return getPreferences(consumerId) ?? defaultPreferences(consumerId, channel);
}

export interface PreferencePatch {
  channel?: NotificationChannel;
  digest?: boolean;
  quietHoursStart?: string;
  quietHoursEnd?: string;
  timezone?: string;
}

/** Change preferences. Affects future notifications only. */
export function updatePreferences(
  consumerId: string,
  patch: PreferencePatch,
  channelFromOnboarding: NotificationChannel = "unknown",
): NotificationPreferences {
  const current = getOrDefaultPreferences(consumerId, channelFromOnboarding);
  const updated: NotificationPreferences = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  savePreferences(updated);
  logCommandCenterActivity({
    consumerId,
    actor: "consumer",
    action: "notification_preferences_updated",
    sourceRecord: `preferences:${consumerId}`,
    targetRecord: `preferences:${consumerId}`,
    detail: `Notification preferences updated: channel ${updated.channel}, digest ${updated.digest ? "on" : "off"}, quiet hours ${updated.quietHoursStart}–${updated.quietHoursEnd} ${updated.timezone}. Applies to future notifications only.`,
  });
  return updated;
}

/** Record express text consent (47 U.S.C. § 227). */
export function grantTextConsent(
  consumerId: string,
  source: string,
  channelFromOnboarding: NotificationChannel = "unknown",
): NotificationPreferences {
  const current = getOrDefaultPreferences(consumerId, channelFromOnboarding);
  const updated: NotificationPreferences = {
    ...current,
    textConsent: { granted: true, grantedAt: new Date().toISOString(), revokedAt: null, source },
    updatedAt: new Date().toISOString(),
  };
  savePreferences(updated);
  logCommandCenterActivity({
    consumerId,
    actor: "consumer",
    action: "text_consent_granted",
    sourceRecord: `preferences:${consumerId}`,
    targetRecord: `preferences:${consumerId}`,
    detail: `Express text consent recorded (source: ${source}).`,
  });
  return updated;
}

/**
 * A STOP reply ends text messages immediately (test 29). The
 * revocation is stored; every later text attempt is blocked.
 */
export function handleStopReply(
  consumerId: string,
  channelFromOnboarding: NotificationChannel = "unknown",
): NotificationPreferences {
  const current = getOrDefaultPreferences(consumerId, channelFromOnboarding);
  const updated: NotificationPreferences = {
    ...current,
    textConsent: { ...current.textConsent, granted: false, revokedAt: new Date().toISOString() },
    updatedAt: new Date().toISOString(),
  };
  savePreferences(updated);
  logCommandCenterActivity({
    consumerId,
    actor: "consumer",
    action: "text_consent_revoked_stop",
    sourceRecord: `preferences:${consumerId}`,
    targetRecord: `preferences:${consumerId}`,
    detail: "STOP reply received. Text consent revoked immediately; no further text messages will be sent.",
  });
  return updated;
}

/** Unsubscribe email for non-essential messages (VI.7). */
export function unsubscribeEmail(
  consumerId: string,
  channelFromOnboarding: NotificationChannel = "unknown",
): NotificationPreferences {
  const current = getOrDefaultPreferences(consumerId, channelFromOnboarding);
  const updated: NotificationPreferences = {
    ...current,
    emailUnsubscribedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  savePreferences(updated);
  logCommandCenterActivity({
    consumerId,
    actor: "consumer",
    action: "email_unsubscribed",
    sourceRecord: `preferences:${consumerId}`,
    targetRecord: `preferences:${consumerId}`,
    detail: "Email unsubscribed for non-essential messages.",
  });
  return updated;
}

/** True when the current time falls inside the consumer's quiet hours.
 *
 * Minute precision (F-S5-07): the consumer-local time and the
 * configured window are both compared as minutes since midnight
 * (HH:MM), so 21:30–08:00 means 21:30, not 21:00. The `Intl`
 * timezone handling is unchanged, including the 24 → 0 wrap. */
export function isQuietHours(now: Date, prefs: NotificationPreferences): boolean {
  let minutes: number;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: prefs.timezone,
      hour: "numeric",
      minute: "numeric",
      hour12: false,
    }).formatToParts(now);
    const hourPart = parts.find((p) => p.type === "hour");
    const minutePart = parts.find((p) => p.type === "minute");
    const hour = hourPart ? Number(hourPart.value) % 24 : now.getUTCHours();
    const minute = minutePart ? Number(minutePart.value) : now.getUTCMinutes();
    minutes = hour * 60 + minute;
  } catch {
    minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  }
  const parse = (value: string): number | null => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
    if (!match) return null;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
    return hour * 60 + minute;
  };
  const start = parse(prefs.quietHoursStart);
  const end = parse(prefs.quietHoursEnd);
  if (start === null || end === null) return false;
  if (start === end) return false;
  // Overnight window, e.g. 21:30–08:00.
  if (start > end) return minutes >= start || minutes < end;
  return minutes >= start && minutes < end;
}
