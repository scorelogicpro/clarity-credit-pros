/**
 * Cross-engine handoffs — Master Prompt I.9, II.6.
 *
 * These triggers are what make the three engines one system. Every
 * handoff writes an activity-log entry naming the source record and the
 * target record (in production; here the writers return the records to
 * be written, labelled with their source and target).
 *
 * - goal_category / goal_summary / target_timeline order the Dispute
 *   Strategy by impact on the stated goal and set command-center
 *   priorities.
 * - documents_ready prefills the Supporting Documentation Checklist
 *   (H) and the Module 6 identity-document checklist.
 * - problem_types pre-sort the audit report; they never substitute for
 *   extraction.
 * - update_preference sets the notification channel for both tracks.
 * - experience_level / sentiment affect tone of consumer-facing
 *   explanations only — never the content of a legal document.
 * - notes_for_team goes to the case manager queue.
 */

import type { CapturedProfile, ProblemType } from "./profile";

/** Impact order per goal: the items doing the most damage to that
 *  specific goal are worked first (II.4 goals step). */
const IMPACT_ORDER: Record<string, ProblemType[]> = {
  home: ["late_payments", "collections", "charge_offs", "public_records", "not_mine", "inquiries"],
  auto: ["late_payments", "charge_offs", "collections", "public_records", "inquiries", "not_mine"],
  rental: ["collections", "late_payments", "charge_offs", "public_records", "not_mine", "inquiries"],
  lower_rates: ["charge_offs", "late_payments", "collections", "public_records", "inquiries", "not_mine"],
  business_funding: ["late_payments", "collections", "charge_offs", "public_records", "inquiries", "not_mine"],
  employment: ["public_records", "collections", "late_payments", "charge_offs", "not_mine", "inquiries"],
  cleanup: ["collections", "charge_offs", "late_payments", "public_records", "not_mine", "inquiries"],
  unknown: ["collections", "late_payments", "charge_offs", "public_records", "not_mine", "inquiries"],
};

export interface DisputeStrategyOrder {
  goal: string;
  /** Problem types ordered by impact on the stated goal. */
  orderedProblemTypes: ProblemType[];
  /** The single highest-impact problem type, or null when unknown. */
  topPriority: ProblemType | null;
}

export function disputeStrategyOrder(profile: CapturedProfile): DisputeStrategyOrder {
  const order = IMPACT_ORDER[profile.goal_category] ?? IMPACT_ORDER.unknown;
  const ordered = order.filter((p) => profile.problem_types.includes(p));
  const rest = profile.problem_types.filter((p) => !ordered.includes(p));
  return {
    goal: profile.goal_category,
    orderedProblemTypes: [...ordered, ...rest],
    topPriority: ordered[0] ?? profile.problem_types[0] ?? null,
  };
}

export interface DocumentationChecklistItem {
  kind: "photo_id" | "proof_of_address" | "credit_reports" | "letters";
  label: string;
  ready: boolean;
}

export function documentationChecklist(profile: CapturedProfile): DocumentationChecklistItem[] {
  const labels: Record<DocumentationChecklistItem["kind"], string> = {
    photo_id: "Government photo ID",
    proof_of_address: "Proof of current address (dated within 60 days)",
    credit_reports: "Credit reports from all three bureaus",
    letters: "Letters from a bureau, creditor, or collector",
  };
  return (Object.keys(labels) as DocumentationChecklistItem["kind"][]).map((kind) => ({
    kind,
    label: labels[kind],
    ready: profile.documents_ready.includes(kind),
  }));
}

export interface AuditPreSort {
  /** Pre-sort only. Never substitutes for extraction (I.9). */
  sortedProblemTypes: ProblemType[];
  note: string;
}

export function auditPreSort(profile: CapturedProfile): AuditPreSort {
  return {
    sortedProblemTypes: disputeStrategyOrder(profile).orderedProblemTypes,
    note: "Pre-sort from onboarding only. The audit (Session 2) still extracts and checks every item; nothing here creates a finding.",
  };
}

export type NotificationChannel = "text" | "email" | "both" | "portal" | "unknown";

export function notificationChannel(profile: CapturedProfile): NotificationChannel {
  return profile.update_preference;
}

export interface CaseManagerHandoff {
  to: "case_manager_queue";
  notes_for_team: string;
  goal_summary: string;
  flags: string[];
}

/** Notes for the team go to the case manager queue (I.9). */
export function caseManagerHandoff(profile: CapturedProfile, flags: string[]): CaseManagerHandoff | null {
  if (!profile.notes_for_team && flags.length === 0) return null;
  return {
    to: "case_manager_queue",
    notes_for_team: profile.notes_for_team,
    goal_summary: profile.goal_summary,
    flags,
  };
}
