/**
 * Freeze management center — Master Prompt Part IV Module 12.
 *
 * Temporary lifts and permanent removals are separate actions.
 * Always explain the consequences before proceeding, and require
 * specific consumer approval before any change to an existing
 * restriction. Never assume the AI can directly lift or remove a
 * freeze: a lift or removal is recorded only from the consumer's
 * approval plus confirmation evidence (agency confirmation, or the
 * consumer's own recorded confirmation from the agency's own
 * channel) — mirroring confirmFreeze (test 11). Consumer approval
 * alone records the lift as "requested" only; it never becomes
 * "active" or "removed" until the evidence is recorded (confirmLift).
 *
 * A PIN is consumer-held. Only its presence is recorded — never the
 * PIN value (I.7). Any attempt to store a PIN value is refused.
 */

import type { FreezeLift, LiftEvidence, LiftEvidenceKind } from "./types";
import { storeSecret } from "@/lib/foundation/vault";

/** "consumerId:agencyId:kind" -> opaque vault reference (never a value). */
const credentialRefs = new Map<string, string>();

let liftCounter = 0;
/**
 * Hydration: advance the id counter past the highest persisted id
 * so a record created after a restart never reuses an id (which
 * would overwrite the hydrated record in memory and upsert over
 * its Postgres row).
 */
export function __advanceCounterForHydration(minimum: number): void {
  if (minimum > liftCounter) liftCounter = minimum;
}


export const TEMPORARY_LIFT_CONSEQUENCES =
  "A temporary lift lets the agency share your file again while the lift is active. New applications that need that file can proceed during the lift window. When the lift ends, the freeze goes back into place. A lift does not remove the freeze.";

export const PERMANENT_REMOVAL_CONSEQUENCES =
  "Permanent removal ends the freeze. Your file will no longer be restricted, and anyone with a permissible purpose can access it. A new freeze would require a new request. Removal is a separate action from a temporary lift.";

export interface RequestLiftInput {
  requestId: string;
  consumerId: string;
  agencyId: string;
  kind: "temporary" | "permanent";
  /** Temporary lifts carry dates. */
  liftStart?: string;
  liftEnd?: string;
  /** The consumer acknowledged the consequences in plain terms. */
  consequencesAcknowledged: boolean;
  /** Specific consumer approval (approval, date, time). */
  approvedAt: string;
  /** Agency confirmation evidence (confirmation number + source +
   *  kind). When absent, the lift is recorded as "requested" only —
   *  consumer approval alone never makes it active or removed. */
  evidence?: LiftEvidence | null;
  /** The agency's official authentication / PIN procedure was used,
   *  where the agency supports one. Only use is recorded — never a
   *  PIN value. */
  pinProcedureUsed?: boolean;
}

export type RequestLiftResult =
  | { ok: true; lift: FreezeLift; pendingEvidence: boolean }
  | { ok: false; reason: string };

/** Evidence kinds that can confirm a lift or removal. */
export const LIFT_EVIDENCE_KINDS: LiftEvidenceKind[] = [
  "official_written_confirmation",
  "official_portal_confirmation",
  "authenticated_agency_communication",
  "agency_documentation",
  "consumer_recorded_confirmation",
];

/**
 * Evaluate one piece of lift evidence. Accepted only when the kind
 * is a confirming kind AND a confirmation number AND a source are
 * recorded — mirroring evaluateFreezeEvidence (test 11).
 */
export function evaluateLiftEvidence(evidence: LiftEvidence): { accepted: boolean; reason: string } {
  if (!LIFT_EVIDENCE_KINDS.includes(evidence.kind)) {
    return { accepted: false, reason: `Unknown evidence kind "${evidence.kind}". Only official written confirmation, official portal confirmation, authenticated agency communication, agency documentation, or the consumer's recorded confirmation from the agency's own channel can confirm a lift or removal.` };
  }
  if (!evidence.confirmationNumber || evidence.confirmationNumber.trim().length === 0) {
    return { accepted: false, reason: "A lift or removal needs the agency's confirmation number. Consumer approval alone does not show the agency lifted or removed the freeze." };
  }
  if (!evidence.source || evidence.source.trim().length === 0) {
    return { accepted: false, reason: "A lift or removal needs the recorded source of the confirmation — the agency channel the confirmation came from." };
  }
  return { accepted: true, reason: "Agency confirmation evidence recorded (confirmation number and source)." };
}

export function requestLift(input: RequestLiftInput): RequestLiftResult {
  if (!input.consequencesAcknowledged) {
    return { ok: false, reason: "The consequences of lifting or removing the freeze must be acknowledged by the consumer before proceeding." };
  }
  if (!input.approvedAt) {
    return { ok: false, reason: "A lift or removal requires specific consumer approval (approval, date, time). No approval is recorded." };
  }
  if (input.kind === "temporary") {
    if (!input.liftStart || !input.liftEnd) {
      return { ok: false, reason: "A temporary lift requires a start date and an end date." };
    }
    if (new Date(input.liftEnd) <= new Date(input.liftStart)) {
      return { ok: false, reason: "The lift end date must be after the lift start date." };
    }
  }
  // A PIN value is never accepted or stored — only use of the
  // agency's PIN procedure is recorded (I.7).
  const pinValue = (input as { pinValue?: unknown }).pinValue;
  if (pinValue !== undefined && pinValue !== null) {
    return { ok: false, reason: "A PIN value must never be stored or transmitted. Only use of the agency's PIN procedure is recorded." };
  }
  // Evidence is required before a lift leaves "requested" — this is
  // the freeze-side equivalent of test 11. Partial evidence (a
  // number with no source, or an unknown kind) is refused outright,
  // not recorded as a weaker confirmation.
  if (input.evidence) {
    const evaluation = evaluateLiftEvidence(input.evidence);
    if (!evaluation.accepted) return { ok: false, reason: evaluation.reason };
  }
  liftCounter += 1;
  const lift: FreezeLift = {
    id: `flift-${liftCounter.toString(16).padStart(8, "0")}`,
    requestId: input.requestId,
    consumerId: input.consumerId,
    agencyId: input.agencyId,
    kind: input.kind,
    liftStart: input.kind === "temporary" ? input.liftStart ?? null : null,
    liftEnd: input.kind === "temporary" ? input.liftEnd ?? null : null,
    consequencesAcknowledged: true,
    approvedAt: input.approvedAt,
    confirmationNumber: input.evidence?.confirmationNumber.trim() ?? null,
    confirmationSource: input.evidence?.source.trim() ?? null,
    evidenceKind: input.evidence?.kind ?? null,
    pinProcedureUsed: input.pinProcedureUsed === true,
    status: input.evidence ? (input.kind === "temporary" ? "active" : "removed") : "requested",
  };
  return { ok: true, lift, pendingEvidence: !input.evidence };
}

/**
 * Confirm a requested lift with agency evidence — the second step
 * of the lift flow, mirroring confirmFreeze. A lift that is already
 * active, removed, or expired cannot be confirmed again, and
 * evidence that fails evaluation leaves the lift "requested".
 */
export function confirmLift(
  lift: FreezeLift,
  evidence: LiftEvidence,
): { ok: true; lift: FreezeLift } | { ok: false; reason: string } {
  if (lift.status !== "requested") {
    return { ok: false, reason: `Lift ${lift.id} is ${lift.status}, not requested — only a requested lift can be confirmed with agency evidence.` };
  }
  const evaluation = evaluateLiftEvidence(evidence);
  if (!evaluation.accepted) return { ok: false, reason: evaluation.reason };
  return {
    ok: true,
    lift: {
      ...lift,
      confirmationNumber: evidence.confirmationNumber.trim(),
      confirmationSource: evidence.source.trim(),
      evidenceKind: evidence.kind,
      status: lift.kind === "temporary" ? "active" : "removed",
    },
  };
}

/** Expire temporary lifts whose end date has passed; the freeze returns to FREEZE_CONFIRMED. */
export function expireLifts(lifts: FreezeLift[], asOf: Date = new Date()): FreezeLift[] {
  return lifts.map((lift) => {
    if (lift.kind === "temporary" && lift.status === "active" && lift.liftEnd && new Date(lift.liftEnd) <= asOf) {
      return { ...lift, status: "expired" as const };
    }
    return lift;
  });
}

/**
 * Record only that a PIN is held by the consumer. A PIN value is
 * never accepted or stored — passing one is refused outright.
 */
export function recordPinPresence(input: { pinHeldByConsumer: boolean; pinValue?: unknown }): { ok: boolean; pinHeldByConsumer: boolean; reason?: string } {
  if (input.pinValue !== undefined && input.pinValue !== null) {
    return { ok: false, pinHeldByConsumer: false, reason: "A PIN value must never be stored or transmitted. Only its presence is recorded." };
  }
  return { ok: true, pinHeldByConsumer: input.pinHeldByConsumer };
}

// --- Identity vault: agency credentials (Tier 1, S0-02) ---------------

/**
 * Store an agency portal credential or a report-provider token in the
 * identity vault and return only its opaque reference (I.5, I.7).
 * This is the vault's first real caller: the reference — never the
 * value — is what the freeze module keeps (keyed by consumer +
 * agency), and the value is decryptable only inside a document-render
 * or submission job (`decryptForJob`).
 *
 * An agency PIN VALUE is refused here, exactly as in
 * `recordPinPresence` above: a PIN is consumer-held and only its
 * presence is recorded. PIN handling is F-S4-23's tier, not this one —
 * this function stores portal credentials and provider tokens only,
 * and never half-builds PIN storage.
 */
export function registerAgencyCredential(input: {
  consumerId: string;
  agencyId: string;
  kind: "portal_credential" | "provider_token";
  value: string;
}): { ok: true; ref: string } | { ok: false; reason: string } {
  if (!input.consumerId || !input.agencyId) {
    return { ok: false, reason: "A credential needs a consumer and an agency." };
  }
  if (typeof input.value !== "string" || input.value.length === 0) {
    return { ok: false, reason: "A credential value is required." };
  }
  try {
    const stored = storeSecret(input.kind, input.consumerId, input.value);
    credentialRefs.set(`${input.consumerId}:${input.agencyId}:${input.kind}`, stored.ref);
    return { ok: true, ref: stored.ref };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/** The opaque vault reference for a registered credential, or null. The value is never returned. */
export function getAgencyCredentialRef(
  consumerId: string,
  agencyId: string,
  kind: "portal_credential" | "provider_token",
): string | null {
  return credentialRefs.get(`${consumerId}:${agencyId}:${kind}`) ?? null;
}
