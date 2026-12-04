/**
 * Review queues — Master Prompt Part VII.1.
 *
 * One prioritized work list per role, built ONLY from real stored
 * state in Sessions 0–5. Each row links to the record, shows age, a
 * service-level timer, the consumer's goal and deadline, and the
 * assigned reviewer. Nothing in a queue is sent until released
 * (VII.6); the queues themselves only surface work — they never
 * change a dispute or freeze status.
 *
 * Sources:
 * - Needs human: open case-manager tasks from onboarding (II.6).
 * - Review before release: Low-confidence findings (Session 2),
 *   first use of a document type for a consumer (Session 3),
 *   ADDITIONAL LEGAL REVIEW REQUIRED outcomes recorded by staff,
 *   and documents whose gate passed but whose readiness is not
 *   MAIL-READY (the gate-passed-with-warning case).
 * - Red flags: onboarding flags (Session 1).
 * - Responses to audit: stored response audits and tracking rows
 *   with status "Response Received" (Session 3).
 * - Escalation-ready: stored escalations and tracking rows past a
 *   computed statutory date (Session 3, §12 ladder).
 * - Freeze manual actions: freeze requests in MANUAL_ACTION_REQUIRED
 *   and due freeze follow-ups (Session 4).
 * - Stuck consumers: no progress past a gate for the configured
 *   interval (default 7 days), with the gate named.
 */

import { listAudits } from "@/lib/audit/store";
import { listConfirmationSets, listDocuments, listEscalations, listResponseAudits, listTrackingLogs, saveEscalation } from "@/lib/documents/store";
import { proposePastDeadlineEscalation } from "@/lib/documents/responses";
import type { EscalationStep } from "@/lib/documents/types";
import { listFreezeFollowups, listFreezeRequests } from "@/lib/freeze/store";
import { listSessions } from "@/lib/onboarding/store";
import { getAssignment, getReleaseFor, getStaffSettings, listLegalReviewOutcomes } from "./store";
import { hasRelease } from "./release";
import type { ReviewQueueItem, ReviewQueueKind } from "./types";
import { REVIEW_QUEUE_KINDS } from "./types";

function hoursBetween(fromIso: string, to: Date): number {
  return Math.max(0, (to.getTime() - new Date(fromIso).getTime()) / 3_600_000);
}

function addHours(iso: string, hours: number): string {
  return new Date(new Date(iso).getTime() + hours * 3_600_000).toISOString();
}

function goalFor(consumerId: string): { goal: string; deadline: string } {
  const session = listSessions().find((s) => s.consumerId === consumerId);
  if (!session) return { goal: "unknown", deadline: "unknown" };
  return {
    goal: session.profile.goal_summary || session.profile.goal_category || "unknown",
    deadline: session.profile.target_timeline || "unknown",
  };
}

function row(partial: Omit<ReviewQueueItem, "ageHours" | "slaDueAt" | "slaBreached" | "assignedReviewerId">, now: Date): ReviewQueueItem {
  const slaHours = getStaffSettings().slaHours[partial.queue] ?? 48;
  const slaDueAt = addHours(partial.createdAt, slaHours);
  return {
    ...partial,
    ageHours: Math.round(hoursBetween(partial.createdAt, now) * 10) / 10,
    slaDueAt,
    slaBreached: now.getTime() > new Date(slaDueAt).getTime(),
    assignedReviewerId: getAssignment(partial.itemKey),
  };
}

function buildNeedsHuman(now: Date): ReviewQueueItem[] {
  const items: ReviewQueueItem[] = [];
  for (const session of listSessions()) {
    const { goal, deadline } = goalFor(session.consumerId);
    for (const task of session.caseManagerTasks) {
      if (task.status !== "open") continue;
      items.push(row({
        id: `q-needs-human-${task.id}`,
        queue: "needs_human",
        consumerId: session.consumerId,
        itemKey: `task:${task.id}`,
        itemType: "task",
        title: `Needs human — ${task.reason}`,
        detail: task.detail || `Flag raised at step "${task.raisedAtStep}".`,
        createdAt: task.createdAt,
        consumerGoal: goal,
        consumerDeadline: deadline,
      }, now));
    }
  }
  return items;
}

function buildReviewBeforeRelease(now: Date): ReviewQueueItem[] {
  const items: ReviewQueueItem[] = [];
  // Low-confidence findings (test 31). A finding with a staff
  // release logged has left the queue — it is no longer awaiting
  // review. (Fixed in Session 6 testing: the first version listed
  // released findings forever.)
  for (const run of listAudits()) {
    const { goal, deadline } = goalFor(run.consumerId);
    for (const finding of run.findings) {
      if (finding.confidence !== "Low") continue;
      if (hasRelease(`finding:${finding.id}`)) continue;
      items.push(row({
        id: `q-review-${finding.id}`,
        queue: "review_before_release",
        consumerId: run.consumerId,
        itemKey: `finding:${finding.id}`,
        itemType: "finding",
        title: `Low-confidence finding — ${finding.fieldName}`,
        detail: `Confidence Low: ${finding.confidenceReason}`,
        gate: "Low-confidence finding — staff release required before it leaves the platform",
        createdAt: run.createdAt,
        consumerGoal: goal,
        consumerDeadline: deadline,
      }, now));
    }
  }
  // First use of a document type for a consumer. A document with a
  // staff release logged has left the queue.
  const seen = new Set<string>();
  for (const doc of [...listDocuments()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const key = `${doc.consumerId}:${doc.letter}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (getReleaseFor(`document:${doc.id}`)) continue;
    const { goal, deadline } = goalFor(doc.consumerId);
    items.push(row({
      id: `q-review-first-${doc.id}`,
      queue: "review_before_release",
      consumerId: doc.consumerId,
      itemKey: `document:${doc.id}`,
      itemType: "document",
      title: `First use of Doc ${doc.letter} for this consumer`,
      detail: `${doc.title} — first letter of this type for the consumer; review before release.`,
      createdAt: doc.createdAt,
      consumerGoal: goal,
      consumerDeadline: deadline,
    }, now));
  }
  // ADDITIONAL LEGAL REVIEW REQUIRED outcomes (test 31).
  for (const outcome of listLegalReviewOutcomes()) {
    if (outcome.clearedByDecisionId) continue;
    const { goal, deadline } = goalFor(outcome.consumerId);
    items.push(row({
      id: `q-review-legal-${outcome.itemKey}`,
      queue: "review_before_release",
      consumerId: outcome.consumerId,
      itemKey: outcome.itemKey,
      itemType: outcome.itemKey.startsWith("document:") ? "document" : "finding",
      title: "ADDITIONAL LEGAL REVIEW REQUIRED",
      detail: outcome.reason,
      gate: "ADDITIONAL LEGAL REVIEW REQUIRED — staff release required before it leaves the platform",
      createdAt: outcome.recordedAt,
      consumerGoal: goal,
      consumerDeadline: deadline,
    }, now));
  }
  // Gate passed, but readiness is not MAIL-READY: the gate-passed
  // with-a-warning case (VII.1). The warning is the outstanding
  // readiness reason, stored on the document.
  for (const doc of listDocuments()) {
    if (!doc.qualityGate.passed || doc.readiness === "MAIL-READY") continue;
    const { goal, deadline } = goalFor(doc.consumerId);
    items.push(row({
      id: `q-review-warn-${doc.id}`,
      queue: "review_before_release",
      consumerId: doc.consumerId,
      itemKey: `document:${doc.id}`,
      itemType: "document",
      title: `Doc ${doc.letter} passed the gate with a warning`,
      detail: `Quality gate passed, but readiness is "${doc.readiness}".`,
      createdAt: doc.createdAt,
      consumerGoal: goal,
      consumerDeadline: deadline,
    }, now));
  }
  return items;
}

function buildRedFlags(now: Date): ReviewQueueItem[] {
  const items: ReviewQueueItem[] = [];
  for (const session of listSessions()) {
    const { goal, deadline } = goalFor(session.consumerId);
    const flags: [string, boolean][] = [
      ["active lawsuit", session.flags.active_lawsuit],
      ["bankruptcy", session.flags.bankruptcy],
      ["identity theft", session.flags.identity_theft],
      ["time-sensitive deadline", session.flags.time_sensitive_deadline],
    ];
    for (const [label, on] of flags) {
      if (!on) continue;
      items.push(row({
        id: `q-redflag-${session.id}-${label.replace(/ /g, "-")}`,
        queue: "red_flags",
        consumerId: session.consumerId,
        itemKey: `consumer:${session.consumerId}`,
        itemType: "consumer",
        title: `Red flag — ${label}`,
        detail: `Onboarding flag "${label}" is set for this consumer.`,
        createdAt: session.updatedAt,
        consumerGoal: goal,
        consumerDeadline: deadline,
      }, now));
    }
  }
  return items;
}

function buildResponsesToAudit(now: Date): ReviewQueueItem[] {
  const items: ReviewQueueItem[] = [];
  for (const audit of listResponseAudits()) {
    // Response audits carry no consumer id; scope through the
    // tracking log whose progress notes name the audit id (Session 5
    // pattern). Fall back to the audit id itself when unscoped.
    const log = listTrackingLogs().find((l) =>
      l.rows.some((r) => r.progressNotes.some((n) => n.note.includes(audit.id))),
    );
    const consumerId = log?.consumerId ?? "unknown";
    const { goal, deadline } = goalFor(consumerId);
    items.push(row({
      id: `q-response-${audit.id}`,
      queue: "responses_to_audit",
      consumerId,
      itemKey: `response:${audit.id}`,
      itemType: "response",
      title: "Bureau / furnisher response audited",
      detail: audit.remainingInaccuracies.length > 0
        ? `${audit.remainingInaccuracies.length} inaccurac(ies) remain after the response.`
        : "Response audited; no inaccuracies remain.",
      createdAt: log?.createdAt ?? new Date().toISOString(),
      consumerGoal: goal,
      consumerDeadline: deadline,
    }, now));
  }
  for (const log of listTrackingLogs()) {
    const { goal, deadline } = goalFor(log.consumerId);
    for (const r of log.rows) {
      if (r.status !== "Response Received") continue;
      items.push(row({
        id: `q-response-row-${r.findingId}`,
        queue: "responses_to_audit",
        consumerId: log.consumerId,
        itemKey: `response:${r.findingId}`,
        itemType: "response",
        title: `Response received — ${r.accountName} (${r.bureau})`,
        detail: `Response received for finding ${r.findingId}; audit the response against the original finding.`,
        createdAt: log.updatedAt,
        consumerGoal: goal,
        consumerDeadline: deadline,
      }, now));
    }
  }
  return items;
}

function buildEscalationReady(now: Date): ReviewQueueItem[] {
  const items: ReviewQueueItem[] = [];
  for (const esc of listEscalations()) {
    const log = listTrackingLogs().find((l) => l.rows.some((r) => r.findingId === esc.findingId));
    const consumerId = log?.consumerId ?? "unknown";
    const { goal, deadline } = goalFor(consumerId);
    items.push(row({
      id: `q-escalation-${esc.id}`,
      queue: "escalation_ready",
      consumerId,
      itemKey: `escalation:${esc.id}`,
      itemType: "finding",
      title: `Escalation-ready — ${esc.step}`,
      detail: esc.reason,
      escalationStep: esc.step,
      createdAt: esc.createdAt,
      consumerGoal: goal,
      consumerDeadline: deadline,
    }, now));
  }
  for (const log of listTrackingLogs()) {
    const { goal, deadline } = goalFor(log.consumerId);
    for (const r of log.rows) {
      if (!r.responseDeadline || r.status === "Corrected-Deleted") continue;
      if (new Date(r.responseDeadline).getTime() >= now.getTime()) continue;
      // A stored escalation already names this finding's step — the
      // row above covers it; do not list the same finding twice.
      if (listEscalations().some((e) => e.findingId === r.findingId)) continue;
      // S6-05: compute the §12 ladder step from the tracking row +
      // response history, so a past-deadline row always proposes a
      // step even when no escalation was ever stored for it.
      const proposed = proposeStepForPastDeadlineRow(r.findingId, r.status);
      items.push(row({
        id: `q-escalation-past-${r.findingId}`,
        queue: "escalation_ready",
        consumerId: log.consumerId,
        itemKey: `finding:${r.findingId}`,
        itemType: "finding",
        title: `Past the computed response date — ${r.accountName} (${r.bureau})`,
        detail: proposed
          ? `Response deadline ${r.responseDeadline} passed with status "${r.status}". §12 ladder step proposed: ${proposed.step} — ${proposed.reason}`
          : `Response deadline ${r.responseDeadline} passed with status "${r.status}". No §12 ladder step can be proposed from the stored record (a response was received and its audit proposes no next step).`,
        escalationStep: proposed?.step,
        createdAt: log.updatedAt,
        consumerGoal: goal,
        consumerDeadline: deadline,
      }, now));
    }
  }
  return items;
}

/**
 * S6-05: the §12 ladder step for one past-deadline tracking row,
 * computed from the response history stored for its finding.
 * - A response audit flagging attorney referral (reinsertion
 *   without notice, missed deadline with reporting continued,
 *   unblocked identity-theft item, documented re-aging) proposes
 *   attorney_referral.
 * - A response audited as verified-without-substance proposes the
 *   § 1681i(a)(7) verification-procedure request.
 * - Otherwise a deadline that passed with no response proposes a
 *   CFPB complaint (Doc F).
 * Pure: it computes the step, it does not store an escalation —
 * see sweepPastDeadlineEscalations for the storing half.
 */
export function proposeStepForPastDeadlineRow(
  findingId: string,
  status: string,
): { step: EscalationStep; reason: string } | null {
  const audits = listResponseAudits().filter(
    (a) => a.issuesUnanswered.includes(findingId) || a.issuesAddressed.includes(findingId),
  );
  const attorneyReferral = audits.some((a) => a.attorneyReferralFlag);
  const verifiedWithoutSubstance = audits.some((a) => a.proposedDocuments.includes("J"));
  const responseReceived = status === "Response Received";
  const esc = proposePastDeadlineEscalation({
    findingId,
    attorneyReferral,
    verifiedWithoutSubstance,
    responseReceived,
  });
  if (!esc) return null;
  return { step: esc.step, reason: esc.reason };
}

/**
 * S6-05: create the escalation when a computed response deadline
 * passes silently — not only when a response is recorded
 * (recordResponse is the only previous caller of proposeEscalation).
 * Idempotent: a finding with a stored escalation is skipped, and
 * Corrected-Deleted rows are never escalated. Returns the
 * escalations created on this sweep. Callers: the queues API route
 * (so the queue a reviewer opens already carries the stored
 * escalation) and any deadline sweep job.
 */
export function sweepPastDeadlineEscalations(now = new Date()): { created: { findingId: string; step: EscalationStep }[] } {
  const created: { findingId: string; step: EscalationStep }[] = [];
  for (const log of listTrackingLogs()) {
    for (const r of log.rows) {
      if (!r.responseDeadline || r.status === "Corrected-Deleted") continue;
      if (new Date(r.responseDeadline).getTime() >= now.getTime()) continue;
      if (listEscalations().some((e) => e.findingId === r.findingId)) continue;
      const proposed = proposeStepForPastDeadlineRow(r.findingId, r.status);
      if (!proposed) continue;
      const esc = proposePastDeadlineEscalation({
        findingId: r.findingId,
        attorneyReferral: proposed.step === "attorney_referral",
        verifiedWithoutSubstance: proposed.step === "verification_procedure",
        responseReceived: r.status === "Response Received",
      });
      if (!esc) continue;
      saveEscalation(esc);
      created.push({ findingId: r.findingId, step: esc.step });
    }
  }
  return { created };
}

function buildFreezeManualActions(now: Date): ReviewQueueItem[] {
  const items: ReviewQueueItem[] = [];
  for (const req of listFreezeRequests()) {
    if (req.status !== "MANUAL_ACTION_REQUIRED") continue;
    const { goal, deadline } = goalFor(req.consumerId);
    items.push(row({
      id: `q-freeze-manual-${req.id}`,
      queue: "freeze_manual_actions",
      consumerId: req.consumerId,
      itemKey: `freeze_request:${req.id}`,
      itemType: "freeze_request",
      title: `Freeze manual action — ${req.agencyId}`,
      detail: "The agency requires a human step; the request cannot proceed automatically.",
      createdAt: req.createdAt,
      consumerGoal: goal,
      consumerDeadline: deadline,
    }, now));
  }
  for (const f of listFreezeFollowups()) {
    if (f.done || new Date(f.dueAt).getTime() > now.getTime()) continue;
    const { goal, deadline } = goalFor(f.consumerId);
    items.push(row({
      id: `q-freeze-followup-${f.id}`,
      queue: "freeze_manual_actions",
      consumerId: f.consumerId,
      itemKey: `freeze_request:${f.requestId}`,
      itemType: "freeze_request",
      title: `Freeze follow-up due — day ${f.day}`,
      detail: f.action,
      createdAt: f.dueAt,
      consumerGoal: goal,
      consumerDeadline: deadline,
    }, now));
  }
  return items;
}

export function buildQueue(kind: ReviewQueueKind, now = new Date()): ReviewQueueItem[] {
  let rows: ReviewQueueItem[];
  switch (kind) {
    case "needs_human":
      rows = buildNeedsHuman(now);
      break;
    case "review_before_release":
      rows = buildReviewBeforeRelease(now);
      break;
    case "red_flags":
      rows = buildRedFlags(now);
      break;
    case "responses_to_audit":
      rows = buildResponsesToAudit(now);
      break;
    case "escalation_ready":
      rows = buildEscalationReady(now);
      break;
    case "freeze_manual_actions":
      rows = buildFreezeManualActions(now);
      break;
    case "stuck_consumers":
      rows = buildStuckConsumersSync(now);
      break;
    default:
      rows = [];
  }
  // S6-09: rows are prioritized — SLA-breach first, then oldest
  // (greatest age) first. Store-insertion order is never the
  // priority order.
  return [...rows].sort((a, b) => {
    if (a.slaBreached !== b.slaBreached) return a.slaBreached ? -1 : 1;
    return b.ageHours - a.ageHours;
  });
}

export function buildQueues(now = new Date()): Record<ReviewQueueKind, ReviewQueueItem[]> {
  const out = {} as Record<ReviewQueueKind, ReviewQueueItem[]>;
  for (const kind of REVIEW_QUEUE_KINDS) out[kind] = buildQueue(kind, now);
  return out;
}

/**
 * S6-09 (VII.1): one prioritized work list per role. The queues a
 * role sees are the ones it can act on under the I.7 capability
 * matrix (lib/staff/permissions.ts):
 * - case_manager: needs_human, red_flags, freeze_manual_actions,
 *   stuck_consumers — work it can assign, hold, request input on,
 *   and resolve. It cannot release, so review_before_release (whose
 *   rows exist to be released) is not its work list; responses and
 *   escalations are compliance work.
 * - compliance_reviewer: review_before_release, responses_to_audit,
 *   escalation_ready, red_flags — the release and audit work.
 * - administrator: all seven queues.
 * Rows inside each queue are prioritized by buildQueue (SLA breach,
 * then age). A role never sees a release action it cannot perform:
 * the console hides release buttons for roles without the release
 * capability (app/staff/page.tsx).
 */
export const ROLE_QUEUES: Record<import("./types").StaffRole, ReviewQueueKind[]> = {
  case_manager: ["needs_human", "red_flags", "freeze_manual_actions", "stuck_consumers"],
  compliance_reviewer: ["review_before_release", "responses_to_audit", "escalation_ready", "red_flags"],
  administrator: [...REVIEW_QUEUE_KINDS],
};

export function buildQueuesForRole(
  role: import("./types").StaffRole,
  now = new Date(),
): Record<ReviewQueueKind, ReviewQueueItem[]> {
  const out = {} as Record<ReviewQueueKind, ReviewQueueItem[]>;
  for (const kind of ROLE_QUEUES[role]) out[kind] = buildQueue(kind, now);
  return out;
}

function buildStuckConsumersSync(now: Date): ReviewQueueItem[] {
  const items: ReviewQueueItem[] = [];
  const intervalMs = getStaffSettings().stuckIntervalDays * 24 * 3_600_000;
  const cutoff = new Date(now.getTime() - intervalMs);
  for (const set of listConfirmationSets()) {
    const waiting = set.cards.filter((c) => c.answer === null);
    if (waiting.length === 0) continue;
    if (new Date(set.createdAt).getTime() > cutoff.getTime()) continue;
    const { goal, deadline } = goalFor(set.consumerId);
    items.push(row({
      id: `q-stuck-confirm-${set.id}`,
      queue: "stuck_consumers",
      consumerId: set.consumerId,
      itemKey: `consumer:${set.consumerId}`,
      itemType: "consumer",
      title: `Stuck — ${waiting.length} confirmation card(s) waiting`,
      detail: `No confirmation answer for ${waiting.length} card(s) in over ${getStaffSettings().stuckIntervalDays} days.`,
      gate: "confirmation",
      createdAt: set.createdAt,
      consumerGoal: goal,
      consumerDeadline: deadline,
    }, now));
  }
  for (const session of listSessions()) {
    if (session.completed) continue;
    if (new Date(session.updatedAt).getTime() > cutoff.getTime()) continue;
    const { goal, deadline } = goalFor(session.consumerId);
    items.push(row({
      id: `q-stuck-onboarding-${session.id}`,
      queue: "stuck_consumers",
      consumerId: session.consumerId,
      itemKey: `consumer:${session.consumerId}`,
      itemType: "consumer",
      title: "Stuck — onboarding not completed",
      detail: `Onboarding has not progressed past step "${session.currentStep}" in over ${getStaffSettings().stuckIntervalDays} days.`,
      gate: "onboarding",
      createdAt: session.updatedAt,
      consumerGoal: goal,
      consumerDeadline: deadline,
    }, now));
  }
  for (const log of listTrackingLogs()) {
    const { goal, deadline } = goalFor(log.consumerId);
    for (const r of log.rows) {
      if (r.status !== "Still Pending" || !r.responseDeadline) continue;
      if (new Date(r.responseDeadline).getTime() >= now.getTime()) continue;
      items.push(row({
        id: `q-stuck-response-${r.findingId}`,
        queue: "stuck_consumers",
        consumerId: log.consumerId,
        itemKey: `consumer:${log.consumerId}`,
        itemType: "consumer",
        title: `Stuck — no response past the deadline (${r.accountName})`,
        detail: `Tracking row for finding ${r.findingId} is "Still Pending" past its response deadline ${r.responseDeadline}.`,
        gate: "response_deadline",
        createdAt: log.updatedAt,
        consumerGoal: goal,
        consumerDeadline: deadline,
      }, now));
    }
  }
  return items;
}
