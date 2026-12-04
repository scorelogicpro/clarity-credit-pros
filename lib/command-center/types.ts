/**
 * Command Center and notifications — Master Prompt Part I (I.8, I.9,
 * I.11), Part VI.5 (Next Best Action) and VI.7 (Notifications).
 *
 * The Command Center shows ONLY real stored state from Sessions 0–4.
 * Every number is a count of stored records, computed in code from
 * the stores — never a hardcoded figure. Where a piece of state does
 * not exist yet, the dashboard says so plainly ("Not started",
 * "No report uploaded yet") instead of a placeholder value.
 *
 * Persistence is LOCAL-ONLY in Session 5: in-memory stores, clearly
 * labelled as such. Supabase is NOT_CONFIGURED, so the `notifications`
 * / `notification_preferences` / `next_actions` tables from migration
 * 0001 (plus the Session 5 additions in migration 0006) are schema
 * only until a Supabase project is connected. Record shapes match
 * those tables field for field.
 */

import type { NotificationChannel } from "@/lib/onboarding/handoffs";
import type { AccountCard } from "@/lib/audit/types";

/** VI.5 priority states, in order. State 9 is a real state. */
export type NextActionState = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export interface NextAction {
  state: NextActionState;
  /** One primary action — the only primary button on the screen. */
  title: string;
  /** What to do, in one sentence. */
  whatToDo: string;
  /** How long it takes, in one sentence. */
  howLong: string;
  /** Why it matters, in one sentence. */
  whyItMatters: string;
  /** Real route the primary button opens. */
  href: string;
  /** Button label. */
  label: string;
  /** State 9 only: the next computed date and what happens then, or
   *  null when no date is scheduled. */
  nextDate: string | null;
  nextDateLabel: string | null;
}

/** I.11 enforcement summary — every count is a query on stored records. */
export interface EnforcementSummary {
  itemsExamined: number;
  findingsByClass: Record<string, number>;
  findingsBySeverity: Record<string, number>;
  documentsReady: number;
  packagesMailed: number;
  responsesReceived: number;
  correctedOrDeleted: number;
  pending: number;
  /** Rows past their computed response deadline with no response. */
  pastDeadline: number;
  /** Earliest upcoming computed response deadline, or null. */
  nextDeadline: string | null;
  nextDeadlineDays: number | null;
  /** "No report uploaded yet" when there is no audit run. */
  /** Plain language for the consumer UI: never a bare code. */
  auditState: "Not started" | "Partial audit" | "Full audit";
  reportsReceived: number;
}

/** I.11 / Module 13 protection summary — counts from stored records. */
export interface ProtectionSummary {
  totalAgencies: number;
  initialSupportedSet: number;
  /** The directory split (F-S4-19): specialty agencies and bureaus
   *  are counted separately, never folded into one total. */
  specialtyAgencies: number;
  bureauAgencies: number;
  freezesConfirmed: number;
  requestsSubmitted: number;
  awaitingResponse: number;
  manualActions: number;
  /** Null when no agency is eligible — a rate over zero is not a number. */
  completionRate: number | null;
  eligibleAgencies: number;
  /** Fraud alerts currently active, from stored records. */
  activeFraudAlerts: number;
  /** Identity Protection Mode open, or null. */
  identityProtectionModeOpen: boolean;
}

export interface ActivityItem {
  id: string;
  /** ISO date (YYYY-MM-DD) the item happened. */
  date: string;
  kind:
    | "onboarding"
    | "audit"
    | "confirmation"
    | "document"
    | "mailing"
    | "response"
    | "freeze"
    | "alert"
    | "notification";
  text: string;
  href: string | null;
}

export interface DashboardSnapshot {
  consumerId: string;
  generatedAt: string;
  nextAction: NextAction;
  enforcement: EnforcementSummary;
  protection: ProtectionSummary;
  /** Account cards grouped (VI.3), from the latest audit run. */
  cards: {
    beingDisputed: number;
    needsYourAnswer: number;
    looksAccurate: number;
  };
  /** The grouped account cards themselves (I.11 layout order (2),
   *  F-S5-02): the latest audit run's `run.cards`, rendered on the
   *  Command Center — not counts plus a link. */
  accountCards: AccountCard[];
  /** Recent activity, newest first, from stored records only. */
  activity: ActivityItem[];
  /** Plain-language state lines for empty sections — never placeholders. */
  emptyNotes: string[];
}

/** VI.7 notification events. `report_read_empty` (defect 2,
 *  2026-11-21): a completed read found no accounts, inquiries,
 *  public records, or items under review — the alert that replaces
 *  the first_look_ready success message, which must never report
 *  all-zero counts as a success. */
export type NotificationEventKind =
  | "first_look_ready"
  | "report_read_empty"
  | "reports_still_missing"
  | "audit_complete"
  | "confirmation_cards_waiting"
  | "package_ready_to_sign"
  | "mailed"
  | "delivered"
  | "response_window_closing"
  | "response_received"
  | "item_corrected_or_deleted"
  | "response_window_passed"
  | "freeze_submitted"
  | "freeze_confirmed"
  | "freeze_needs_you"
  | "case_team_message";

export type DeliveryChannel = "text" | "email" | "in_app";

/**
 * One delivery attempt per channel. A notification is NEVER recorded
 * as "sent" without evidence: "sent_email" requires the SMTP server's
 * 250 acceptance of the DATA payload, and "sent_text" requires
 * Twilio's HTTP 201 with a Message SID. Anything else is a typed
 * failure or a block — never "sent". In-app delivery is evidenced by
 * the stored record itself, listed in the portal.
 */
export type DeliveryStatus =
  | "delivered_in_app"
  | "queued"
  | "queued_digest"
  | "queued_quiet_hours"
  | "not_sent_provider_not_configured"
  | "blocked_no_text_consent"
  | "blocked_stop"
  | "blocked_unsubscribed_email"
  | "blocked_channel_not_chosen"
  | "sent_email"
  | "failed_email"
  | "blocked_no_email_on_file"
  | "sent_text"
  | "failed_text"
  | "blocked_no_phone_on_file";

export interface DeliveryAttempt {
  channel: DeliveryChannel;
  status: DeliveryStatus;
  attemptedAt: string;
  reason: string;
}

export interface NotificationRecord {
  id: string;
  consumerId: string;
  event: NotificationEventKind;
  /** Dedupe key: one message per event (test 29). */
  eventKey: string;
  /** In-app body: three short sentences — what happened, what it
   *  means, what happens next. May name a creditor or agency: it is
   *  shown only inside the authenticated app. */
  body: string;
  /** Lock-screen preview: no creditor or agency names, no identifiers,
   *  no tracking number. */
  preview: string;
  link: string;
  /** The stored record that triggered this notification. */
  triggerRecord: string;
  digest: boolean;
  deliveries: DeliveryAttempt[];
  createdAt: string;
}

/**
 * Notification preferences — the channel comes from the onboarding
 * `update_preference` handoff (Session 1, I.9) and is changeable.
 * Text delivery additionally requires recorded express text consent
 * (47 U.S.C. § 227); a STOP reply revokes it immediately.
 */
export interface NotificationPreferences {
  consumerId: string;
  channel: NotificationChannel;
  textConsent: {
    granted: boolean;
    grantedAt: string | null;
    /** Set by a STOP reply; ends text messages immediately. */
    revokedAt: string | null;
    source: string | null;
  };
  /** Email unsubscribe for non-essential messages (VI.7). */
  emailUnsubscribedAt: string | null;
  /** Digest replaces individual messages (VI.7). */
  digest: boolean;
  /** Quiet hours, respected in the consumer's time zone (VI.7). */
  quietHoursStart: string;
  quietHoursEnd: string;
  timezone: string;
  updatedAt: string;
}

export const DEFAULT_QUIET_HOURS_START = "21:00";
export const DEFAULT_QUIET_HOURS_END = "08:00";
export const DEFAULT_TIMEZONE = "America/Chicago";

/** A consumer-recorded "mail arrived" marker (VI.5 state 2). */
export interface MailReceivedRecord {
  id: string;
  consumerId: string;
  bureau: string | null;
  description: string;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: "response_recorded" | "consumer" | null;
}
