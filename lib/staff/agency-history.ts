/**
 * Agency verification history — Master Prompt Part VII.5.
 *
 * "Agency intelligence database — Module 1 fields, verification
 * history, UNVERIFIED flags, re-verification schedule."
 *
 * One record per verification event: which agency, when, from
 * which source, who verified it, and the outcome. Performing the
 * actual official-source verifications is external (the operator
 * researches the agency's official source); this store is the
 * capability to record and display the history. No event is ever
 * seeded or invented — an agency with no recorded event has an
 * empty history, and its fields stay UNVERIFIED until an event
 * says otherwise from a recorded source.
 */

import { requireCapability } from "./permissions";
import { logStaffActivity } from "./store";
import type { StaffMember } from "./types";

export type AgencyVerificationOutcome = "verified" | "unverified" | "failed";

export interface AgencyVerificationEvent {
  id: string;
  agencyId: string;
  /** Date the verification was performed (YYYY-MM-DD), as recorded
   *  by the verifier — never defaulted to today by the system. */
  date: string;
  /** The official source the field was verified against (e.g. the
   *  agency's official site URL or published document). */
  source: string;
  /** Who performed the verification (staff id). */
  verifierId: string;
  outcome: AgencyVerificationOutcome;
  /** Which field(s) the event covers, in the verifier's words. */
  fields: string[];
  recordedAt: string;
}

const events: AgencyVerificationEvent[] = [];
let counter = 0;

/** Record one verification event (administrator only). */
export function recordAgencyVerification(input: {
  agencyId: string;
  date: string;
  source: string;
  outcome: AgencyVerificationOutcome;
  fields: string[];
  staff: StaffMember;
}): AgencyVerificationEvent {
  requireCapability(input.staff.role, "administer");
  if (!input.agencyId || input.agencyId.trim().length === 0) throw new Error("A verification event needs an agency id.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error("A verification event needs the date it was performed (YYYY-MM-DD).");
  if (!input.source || input.source.trim().length === 0) {
    throw new Error("A verification event needs its source — the official source the field was verified against. A verification without a source is not recorded.");
  }
  if (!["verified", "unverified", "failed"].includes(input.outcome)) {
    throw new Error(`Unknown verification outcome "${input.outcome}".`);
  }
  if (!input.fields || input.fields.length === 0) throw new Error("A verification event needs the field(s) it covers.");
  counter += 1;
  const event: AgencyVerificationEvent = {
    id: `agv-${input.agencyId}-${counter}`,
    agencyId: input.agencyId,
    date: input.date,
    source: input.source.trim(),
    verifierId: input.staff.id,
    outcome: input.outcome,
    fields: [...input.fields],
    recordedAt: new Date().toISOString(),
  };
  events.push(event);
  logStaffActivity({
    consumerId: null,
    actor: input.staff.id,
    action: "agency_verification_recorded",
    sourceRecord: input.agencyId,
    targetRecord: event.id,
    detail: `Agency ${input.agencyId} verification recorded by ${input.staff.name} (${input.staff.id}): ${input.outcome} on ${input.date} from ${event.source} (${event.fields.join(", ")}).`,
  });
  return event;
}

export function listAgencyVerificationHistory(agencyId?: string): AgencyVerificationEvent[] {
  const all = [...events].sort((a, b) => a.date.localeCompare(b.date));
  return agencyId ? all.filter((e) => e.agencyId === agencyId) : all;
}

export function clearAgencyVerificationHistory(): void {
  events.length = 0;
  counter = 0;
}
