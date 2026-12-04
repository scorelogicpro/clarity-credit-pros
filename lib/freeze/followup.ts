/**
 * Follow-up engine — Master Prompt Part IV Module 8.
 *
 * Day 0 / 1 / 5 / 10 / 15 / 30 are internal workflow reminders, NOT
 * representations of statutory processing deadlines. The engine
 * calculates actual legal deadlines using applicable law and agency
 * procedures — and never automatically declares an agency
 * noncompliant solely because an internal reminder has expired
 * (reconciliation #11, #18).
 */

import type { FreezeFollowup, FreezeRequest } from "./types";

const FOLLOWUP_DAYS: FreezeFollowup["day"][] = [0, 1, 5, 10, 15, 30];

const FOLLOWUP_ACTIONS: Record<FreezeFollowup["day"], string> = {
  0: "Request approved and submitted.",
  1: "Verify submission receipt or delivery status.",
  5: "Check for an agency acknowledgment, if the channel supports it.",
  10: "Review unresolved requests and identify missing information.",
  15: "Prepare an appropriate follow-up if no response has been received and the applicable timeframe supports it.",
  30: "Escalate unresolved matters for legal and procedural review.",
};

/** Build the Day 0–30 internal reminder schedule for a submitted request. */
export function buildFollowupSchedule(request: FreezeRequest, submittedAt: string): FreezeFollowup[] {
  const base = new Date(submittedAt).getTime();
  return FOLLOWUP_DAYS.map((day, i) => ({
    id: `ffup-${request.id}-${day}`,
    requestId: request.id,
    consumerId: request.consumerId,
    day,
    dueAt: new Date(base + day * 24 * 60 * 60 * 1000).toISOString(),
    action: FOLLOWUP_ACTIONS[day],
    internalReminderOnly: true as const,
    done: false,
    doneAt: null,
    outcome: i === 0 ? "Request approved and submitted." : null,
  }));
}

export type FollowupState =
  | "received"
  | "needs-more-identification"
  | "requires-different-method"
  | "approved"
  | "denied"
  | "no-response"
  | "confirmation-number-issued"
  | "additional-documentation-required";

/**
 * Determine the next action from the agency's actual state. An
 * expired internal reminder alone never produces a noncompliance
 * finding or a complaint.
 */
export function nextFollowupAction(input: {
  state: FollowupState;
  daysSinceSubmission: number;
}): { action: string; escalate: boolean; noncompliant: false } {
  switch (input.state) {
    case "received":
      return { action: "Submission received. Wait for the agency acknowledgment and check again on the next reminder day.", escalate: false, noncompliant: false };
    case "needs-more-identification":
      return { action: "Send the identity verification the agency asked for (template B).", escalate: false, noncompliant: false };
    case "requires-different-method":
      return { action: "Resubmit through the method the agency requires. Record the new submission with its receipt.", escalate: false, noncompliant: false };
    case "approved":
      return { action: "Freeze approved. Record the confirmation with its effective date and source — approval is not confirmation until the evidence is stored.", escalate: false, noncompliant: false };
    case "denied":
      return { action: "Record the denial and its stated reason. Prepare template F (improper denial) or escalate for review.", escalate: true, noncompliant: false };
    case "confirmation-number-issued":
      return { action: "Record the confirmation number and ask for written confirmation with the effective date.", escalate: false, noncompliant: false };
    case "additional-documentation-required":
      return { action: "Send the additional documentation the agency asked for (template C).", escalate: false, noncompliant: false };
    case "no-response":
      if (input.daysSinceSubmission >= 30) {
        return { action: "No response after 30 days. Prepare a follow-up (template E) and escalate for legal and procedural review. Do not declare the agency noncompliant on the reminder alone.", escalate: true, noncompliant: false };
      }
      return { action: "No response yet. Keep to the reminder schedule; do not declare the agency noncompliant on an internal reminder alone.", escalate: false, noncompliant: false };
    default:
      return { action: "Review the request and determine its state from the agency's actual response.", escalate: false, noncompliant: false };
  }
}
