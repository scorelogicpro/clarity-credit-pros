/**
 * Consumer-reported agency response state — freeze audit §4 caveat
 * (wave 4, item 14).
 *
 * The P2 report described the B/F/G reply letters as triggered by
 * an agency response state (`needs-more-identification` / `denied` /
 * `confirmation-number-issued`), but the page offered those buttons
 * unconditionally with no stored-state check — the trigger was the
 * consumer's report, not a recorded state.
 *
 * This module makes the report the stored state: when the consumer
 * says what the agency said back about a letter they mailed, that
 * report is recorded (consumerId, agencyId, the state, when it was
 * reported) and the reply letter for that state is offered only for
 * the recorded state. The state is the consumer's own report of
 * what the agency said — it is stored, not just UI state — and it
 * is never presented as agency-verified fact: no letter claims the
 * agency said something the consumer did not report.
 */

import { getAgencyResponse, saveAgencyResponse } from "./store";
import type { AgencyResponseReport, AgencyResponseState } from "./types";

/** The reply template each recorded response state calls for. */
export const TEMPLATE_FOR_RESPONSE_STATE: Record<AgencyResponseState, "B" | "C" | "F" | "G"> = {
  "needs-more-identification": "B",
  "additional-documentation-required": "C",
  denied: "F",
  "confirmation-number-issued": "G",
};

export const RESPONSE_STATES: AgencyResponseState[] = [
  "needs-more-identification",
  "additional-documentation-required",
  "denied",
  "confirmation-number-issued",
];

export function isAgencyResponseState(value: unknown): value is AgencyResponseState {
  return typeof value === "string" && (RESPONSE_STATES as string[]).includes(value);
}

/**
 * Record the consumer's report of what an agency said back. One
 * stored report per (consumer, agency): a newer report replaces
 * the earlier one, so the offered reply always follows the latest
 * thing the consumer reported.
 */
export function recordAgencyResponse(input: {
  consumerId: string;
  agencyId: string;
  requestId?: string | null;
  state: AgencyResponseState;
  detail?: string | null;
}): AgencyResponseReport {
  const report: AgencyResponseReport = {
    id: `fresp-${input.consumerId}:${input.agencyId}`,
    consumerId: input.consumerId,
    agencyId: input.agencyId,
    requestId: input.requestId ?? null,
    state: input.state,
    detail: input.detail?.trim() ? input.detail.trim() : null,
    reportedAt: new Date().toISOString(),
    sourceLabel: "CONSUMER-PROVIDED_INFORMATION",
  };
  saveAgencyResponse(report);
  return report;
}

/** The latest recorded response report for a consumer+agency, if any. */
export function latestAgencyResponse(consumerId: string, agencyId: string): AgencyResponseReport | undefined {
  return getAgencyResponse(consumerId, agencyId);
}

/** Whether the recorded response state for this consumer+agency calls for this reply template. */
export function responseStatePermitsTemplate(
  consumerId: string,
  agencyId: string,
  template: "B" | "C" | "F" | "G",
): boolean {
  const report = getAgencyResponse(consumerId, agencyId);
  if (!report) return false;
  return TEMPLATE_FOR_RESPONSE_STATE[report.state] === template;
}
