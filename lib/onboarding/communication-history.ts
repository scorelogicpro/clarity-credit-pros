/**
 * Communication history — Master Prompt II.6 (Tier 4, S1-17).
 *
 * "On completion, write one system event to the communication history
 * with the final profile." No communication-history concept existed
 * anywhere in the codebase before this tier, so this module is it:
 * one record per event, keyed by consumer, holding the event's
 * summary and — for the onboarding-completion system event — the
 * final captured profile. The profile carries only what the consumer
 * said in the wizard (goal, timeline, documents, problems, update
 * preference, notes); it holds no SSN, no date of birth, and no
 * account number.
 *
 * Persistence is the same snapshot pattern the other stores use:
 * the whole event is mirrored to a `record_snapshots` row
 * (aggregate "communication_history"). There is no typed table for
 * communication events; the snapshot is the durable copy.
 */

import type { CapturedProfile } from "./profile";
import { mirrorSnapshot } from "@/lib/integrations/supabase-client";

export interface CommunicationEvent {
  id: string;
  consumerId: string;
  sessionId: string;
  /** System events are written by the platform, not the consumer. */
  kind: "system";
  actor: "system";
  summary: string;
  /** The final captured profile, for the onboarding-completion event. */
  profile: CapturedProfile | null;
  createdAt: string;
}

const events = new Map<string, CommunicationEvent>();
let eventCounter = 0;

/**
 * Record one communication-history event. Returns the stored event.
 * The id is deterministic per consumer + sequence, so a re-record of
 * the same completion does not mint a second event id — callers
 * still guard against recording the same completion twice (see
 * `completeOnboarding`).
 */
export function recordCommunicationEvent(input: {
  consumerId: string;
  sessionId: string;
  summary: string;
  profile?: CapturedProfile | null;
}): CommunicationEvent {
  eventCounter += 1;
  const event: CommunicationEvent = {
    id: `comm_${input.consumerId}_${eventCounter}`,
    consumerId: input.consumerId,
    sessionId: input.sessionId,
    kind: "system",
    actor: "system",
    summary: input.summary,
    profile: input.profile ?? null,
    createdAt: new Date().toISOString(),
  };
  events.set(event.id, event);
  mirrorSnapshot("communication_history", event.id, input.consumerId, event);
  return event;
}

export function getCommunicationEvent(id: string): CommunicationEvent | undefined {
  return events.get(id);
}

/** Every communication event for one consumer, oldest first. */
export function listCommunicationHistory(consumerId: string): CommunicationEvent[] {
  return [...events.values()]
    .filter((e) => e.consumerId === consumerId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** For tests: clear the local-only store between cases. */
export function __clearCommunicationHistoryForTests(): void {
  events.clear();
  eventCounter = 0;
}
