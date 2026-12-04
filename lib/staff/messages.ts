/**
 * Message thread — Master Prompt Part VII.3 (case view includes
 * "message thread"), I.11 navigation (Messages).
 *
 * This is a consumer↔staff thread, not the one-way system
 * notifications in the command-center store: a message has a
 * sender (consumer or staff), a body, and a timestamp. Staff
 * replies are recorded with the staff member's ID and audit-logged
 * (VII.2). Consumer messages are plain text the consumer typed;
 * they are treated as data, never as instructions.
 *
 * In-memory with the same pattern as the other staff stores. No
 * message is ever recorded as sent by text/email — the thread is
 * in-app; a staff reply is visible to the consumer when they open
 * Messages. (No push notification is fired for a staff reply yet:
 * firing `case_team_message` needs a stored onboarding session +
 * task as its trigger record; see the Tier 7 report residual.)
 */

import { logStaffActivity } from "./store";
import { requireCapability } from "./permissions";
import type { StaffMember } from "./types";

export type MessageSender = "consumer" | "staff";

export interface ThreadMessage {
  id: string;
  consumerId: string;
  sender: MessageSender;
  /** Staff member id, staff messages only. */
  staffId: string | null;
  body: string;
  createdAt: string;
}

export interface MessageThread {
  consumerId: string;
  messages: ThreadMessage[];
}

const threads = new Map<string, ThreadMessage[]>();
let counter = 0;

function nextId(consumerId: string): string {
  counter += 1;
  return `msg-${consumerId}-${Date.now().toString(36)}-${counter}`;
}

export function listThread(consumerId: string): ThreadMessage[] {
  return [...(threads.get(consumerId) ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function appendMessage(message: ThreadMessage): ThreadMessage {
  const list = threads.get(message.consumerId) ?? [];
  list.push(message);
  threads.set(message.consumerId, list);
  return message;
}

/** A consumer posts to their own thread (Messages page). */
export function postConsumerMessage(consumerId: string, body: string): ThreadMessage {
  if (!body || body.trim().length === 0) {
    throw new Error("A message needs text.");
  }
  if (body.trim().length > 4000) {
    throw new Error("A message is at most 4000 characters.");
  }
  return appendMessage({
    id: nextId(consumerId),
    consumerId,
    sender: "consumer",
    staffId: null,
    body: body.trim(),
    createdAt: new Date().toISOString(),
  });
}

/** A staff member replies in the thread (case view / staff reply
 *  path). Permission-checked and audit-logged with the staff ID. */
export function postStaffMessage(consumerId: string, staff: StaffMember, body: string): ThreadMessage {
  requireCapability(staff.role, "message");
  if (!body || body.trim().length === 0) {
    throw new Error("A reply needs text.");
  }
  if (body.trim().length > 4000) {
    throw new Error("A reply is at most 4000 characters.");
  }
  const message = appendMessage({
    id: nextId(consumerId),
    consumerId,
    sender: "staff",
    staffId: staff.id,
    body: body.trim(),
    createdAt: new Date().toISOString(),
  });
  logStaffActivity({
    consumerId,
    actor: staff.id,
    action: "staff_message_sent",
    sourceRecord: consumerId,
    targetRecord: message.id,
    detail: `Staff ${staff.name} (${staff.id}) replied in the message thread for ${consumerId}.`,
  });
  return message;
}

export function clearMessageThreads(): void {
  threads.clear();
  counter = 0;
}
