/**
 * Onboarding completion — Master Prompt II.6, I.9 (Tier 4, S1-17, S1-20).
 *
 * Before this tier the handoff writers were pure functions whose
 * outputs were returned in one API response and never persisted: no
 * Dispute Strategy record, no checklist record, no
 * notification-preference record was written from them, no
 * communication-history event existed, and no activity-log entry was
 * written anywhere in the onboarding flow. This module is the
 * completion path: on the transition to completed it persists every
 * handoff to its target record, writes the II.6 system event to the
 * communication history with the final profile, logs each handoff in
 * the onboarding activity log with its source and target records
 * (I.9), and opens Stage A2 (identity intake + consent).
 *
 * Target records:
 * - Dispute Strategy order -> the session's `disputeStrategy`
 *   record (mirrored in the session snapshot; deliverable F reads
 *   it when the audit orders the strategy).
 * - Supporting Documentation Checklist -> the session's
 *   `documentationChecklistRecord` (same snapshot persistence).
 * - Notification channel -> the command-center notification
 *   preferences record (the real target; `updatePreferences`).
 * - Case-manager handoff -> a case-manager task in the queue.
 * - Communication history -> `communication_history` snapshot row.
 */

import type { CapturedProfile } from "./profile";
import type { OnboardingFlags } from "./flags";
import type { OnboardingSession } from "./store";
import { saveSession } from "./store";
import {
  auditPreSort,
  caseManagerHandoff,
  disputeStrategyOrder,
  documentationChecklist,
  notificationChannel,
  type CaseManagerHandoff,
  type DisputeStrategyOrder,
  type DocumentationChecklistItem,
  type AuditPreSort,
  type NotificationChannel,
} from "./handoffs";
import { logOnboardingActivity } from "./activity-log";
import { recordCommunicationEvent } from "./communication-history";
import { updatePreferences } from "@/lib/command-center/preferences";
import { listConsents } from "@/lib/foundation/consent";

export interface CompletionHandoffs {
  disputeStrategyOrder: DisputeStrategyOrder;
  documentationChecklist: DocumentationChecklistItem[];
  auditPreSort: AuditPreSort;
  notificationChannel: NotificationChannel;
  caseManagerHandoff: CaseManagerHandoff | null;
}

/** The next action Stage A2 asks of the consumer, in plain words. */
export const STAGE_A2_NEXT_ACTION =
  "Next: complete identity intake and consent — your name, address, and permissions for the next steps.";

/**
 * Open the Stage A2 identity intake + consent step (II.6: "A
 * skipped wizard still creates the session row and opens Stage A2").
 * Idempotent: opening an already-open (or complete) intake is a
 * no-op. Returns true when this call opened it.
 */
export function openStageA2(
  session: OnboardingSession,
  openedBy: "wizard_skipped" | "wizard_completed",
): boolean {
  if (session.identityIntake.status !== "not_opened") return false;
  session.identityIntake = {
    status: "open",
    openedAt: new Date().toISOString(),
    openedBy,
    completedAt: null,
  };
  logOnboardingActivity({
    consumerId: session.consumerId,
    actor: "system",
    action: "stage_a2_opened",
    sourceRecord: `onboarding-session:${session.id}`,
    targetRecord: `identity-intake:${session.id}`,
    detail: `Stage A2 identity intake and consent opened (${openedBy}). Missing profile fields stay "unknown".`,
  });
  saveSession(session);
  return true;
}

/**
 * Stage A2 exit gate (I.8): "Required identity fields present;
 * consents recorded." Required identity fields are the mailing name
 * + address the letters screen requires; a recorded consent is the
 * credit-report upload-and-analysis consent (the upload is the
 * granting act). Date of birth and SSN last-4 are letter
 * identification fields, not A2 requirements. Completes an open
 * intake; a never-opened intake is left alone (it opens on skip or
 * completion, not here).
 */
export function updateIdentityIntakeCompletion(session: OnboardingSession): boolean {
  if (session.identityIntake.status !== "open") return false;
  const contact = session.contact;
  const identityPresent =
    Boolean(contact.mailingFirstName) &&
    Boolean(contact.mailingLastName) &&
    Boolean(contact.mailingStreet) &&
    Boolean(contact.mailingCity) &&
    Boolean(contact.mailingState) &&
    Boolean(contact.mailingZip);
  const consentRecorded =
    listConsents(session.consumerId, "credit_report_upload_and_analysis").length > 0;
  if (!identityPresent || !consentRecorded) return false;
  session.identityIntake = { ...session.identityIntake, status: "complete", completedAt: new Date().toISOString() };
  logOnboardingActivity({
    consumerId: session.consumerId,
    actor: "system",
    action: "identity_intake_completed",
    sourceRecord: `identity-intake:${session.id}`,
    targetRecord: `identity-intake:${session.id}`,
    detail: "Stage A2 exit gate met: required identity fields present and the upload-and-analysis consent is recorded.",
  });
  saveSession(session);
  return true;
}

/**
 * Run the II.6 completion path for a session that has just become
 * completed. Persists every handoff, writes the communication
 * history system event, logs each handoff, and opens Stage A2.
 * Idempotent on the records it writes: calling it twice for the
 * same session does not mint a second communication event or a
 * second case-manager handoff task (the stored records are the
 * guard). Returns the handoffs for the API response.
 */
export function completeOnboarding(
  session: OnboardingSession,
  profile: CapturedProfile,
  flags: OnboardingFlags,
): CompletionHandoffs {
  const handoffs: CompletionHandoffs = {
    disputeStrategyOrder: disputeStrategyOrder(profile),
    documentationChecklist: documentationChecklist(profile),
    auditPreSort: auditPreSort(profile),
    notificationChannel: notificationChannel(profile),
    caseManagerHandoff: caseManagerHandoff(
      profile,
      (Object.keys(flags) as (keyof OnboardingFlags)[]).filter((k) => flags[k]),
    ),
  };
  const sessionRef = `onboarding-session:${session.id}`;

  // Dispute Strategy order -> the session's dispute-strategy record.
  session.disputeStrategy = handoffs.disputeStrategyOrder;
  logOnboardingActivity({
    consumerId: session.consumerId,
    actor: "system",
    action: "dispute_strategy_recorded",
    sourceRecord: sessionRef,
    targetRecord: `dispute-strategy:${session.id}`,
    detail: `Dispute Strategy ordered by goal ${handoffs.disputeStrategyOrder.goal}; top priority ${handoffs.disputeStrategyOrder.topPriority ?? "none"}.`,
  });

  // Supporting Documentation Checklist -> the session's checklist record.
  session.documentationChecklistRecord = handoffs.documentationChecklist;
  logOnboardingActivity({
    consumerId: session.consumerId,
    actor: "system",
    action: "documentation_checklist_recorded",
    sourceRecord: sessionRef,
    targetRecord: `documentation-checklist:${session.id}`,
    detail: `Supporting Documentation Checklist prefilled: ${handoffs.documentationChecklist.filter((c) => c.ready).length} of ${handoffs.documentationChecklist.length} ready.`,
  });

  // Notification channel -> the notification-preferences record.
  if (handoffs.notificationChannel !== "unknown") {
    updatePreferences(session.consumerId, { channel: handoffs.notificationChannel });
    logOnboardingActivity({
      consumerId: session.consumerId,
      actor: "system",
      action: "notification_preference_recorded",
      sourceRecord: sessionRef,
      targetRecord: `notification-preferences:${session.consumerId}`,
      detail: `Notification channel ${handoffs.notificationChannel} recorded from the onboarding update preference.`,
    });
  }

  // Notes for the team -> a case-manager task in the queue.
  if (handoffs.caseManagerHandoff) {
    const existing = session.caseManagerTasks.find((t) => t.reason === "onboarding-completion-handoff");
    if (!existing) {
      const task = {
        id: `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        sessionId: session.id,
        reason: "onboarding-completion-handoff",
        raisedAtStep: "complete" as const,
        detail: [
          handoffs.caseManagerHandoff.notes_for_team,
          `Goal: ${handoffs.caseManagerHandoff.goal_summary}`,
          `Flags: ${handoffs.caseManagerHandoff.flags.join(", ") || "none"}`,
        ]
          .filter(Boolean)
          .join(" | "),
        createdAt: new Date().toISOString(),
        status: "open" as const,
      };
      session.caseManagerTasks.push(task);
      logOnboardingActivity({
        consumerId: session.consumerId,
        actor: "system",
        action: "case_manager_handoff_recorded",
        sourceRecord: sessionRef,
        targetRecord: `case-manager-task:${task.id}`,
        detail: "Onboarding completion handoff: notes for the team and flags to the case manager queue.",
      });
    }
  }

  // II.6: one system event to the communication history with the
  // final profile. Guarded by the stored event id: a second call
  // for the same session reuses the first event.
  if (!session.communicationEventId) {
    const event = recordCommunicationEvent({
      consumerId: session.consumerId,
      sessionId: session.id,
      summary:
        `Onboarding completed. Goal: ${profile.goal_summary || profile.goal_category}; ` +
        `timeline: ${profile.target_timeline}; updates by ${profile.update_preference}.`,
      profile,
    });
    session.communicationEventId = event.id;
    logOnboardingActivity({
      consumerId: session.consumerId,
      actor: "system",
      action: "communication_event_recorded",
      sourceRecord: sessionRef,
      targetRecord: `communication-history:${event.id}`,
      detail: "Onboarding completion system event written to the communication history with the final profile.",
    });
  }

  logOnboardingActivity({
    consumerId: session.consumerId,
    actor: "system",
    action: "onboarding_completed",
    sourceRecord: sessionRef,
    targetRecord: `onboarding-session:${session.id}`,
    detail: "Onboarding wizard completed; I.9 handoffs fired and Stage A2 opened.",
  });

  // Stage A2 opens on completion (II.6), as it does on skip.
  openStageA2(session, "wizard_completed");

  saveSession(session);
  return handoffs;
}
