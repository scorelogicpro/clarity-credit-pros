/**
 * Freeze lifts API — Master Prompt Part IV Module 12.
 *
 * POST { requestId, consumerId, agencyId, kind, liftStart?, liftEnd?,
 *        consequencesAcknowledged, approvedAt,
 *        confirmationNumber?, confirmationSource?, evidenceKind?,
 *        pinProcedureUsed? } → records a temporary lift or a
 * permanent removal. Both are separate actions from the freeze, both
 * require the consumer to acknowledge the consequences and to
 * approve specifically. Consumer approval alone records the lift as
 * "requested" only: it becomes "active" (temporary) or "removed"
 * (permanent) only with agency confirmation evidence — a
 * confirmation number + source, or the consumer's recorded
 * confirmation from the agency's own channel — mirroring
 * confirmFreeze (test 11). POST { action: "confirm", liftId,
 * confirmationNumber, confirmationSource, evidenceKind } confirms a
 * lift previously recorded as "requested". GET → stored lifts.
 */

import { NextResponse } from "next/server";
import { confirmLift, expireLifts, requestLift } from "@/lib/freeze/management";
import type { LiftEvidence } from "@/lib/freeze/types";
import { freezeRecordSessionRefusal, freezeSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import { listFreezeLifts, saveFreezeLift } from "@/lib/freeze/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const consumerId = new URL(request.url).searchParams.get("consumerId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  // B2 (freeze audit, wave 3): the unfiltered list is gone — the
  // owning session sees only its own consumer's lifts.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  return NextResponse.json({ lifts: expireLifts(listFreezeLifts().filter((l) => l.consumerId === consumerId)) });
});

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const b = (body ?? {}) as Record<string, unknown>;
  // Confirm a lift previously recorded as "requested", with agency
  // confirmation evidence (confirmation number + source + kind).
  if (b.action === "confirm") {
    if (typeof b.liftId !== "string" || b.liftId.length === 0) return badRequest("liftId is required to confirm a lift.");
    const lift = listFreezeLifts().find((l) => l.id === b.liftId);
    if (!lift) return NextResponse.json({ error: `No lift ${b.liftId}.` }, { status: 404 });
    // B7 (freeze audit, wave 3): the lift is loaded first, then
    // its owning session is required — a lift for another
    // consumer cannot be confirmed from here.
    const confirmRefusal = freezeRecordSessionRefusal(sessionIdFromBody(b), lift.consumerId);
    if (confirmRefusal) return confirmRefusal;
    const evidence = toEvidence(b);
    if (!evidence) return badRequest("Confirming a lift needs agency confirmation evidence: confirmationNumber, confirmationSource, and evidenceKind.");
    const confirmed = confirmLift(lift, evidence);
    if (!confirmed.ok) return NextResponse.json({ error: confirmed.reason }, { status: 422 });
    saveFreezeLift(confirmed.lift);
    return NextResponse.json({ lift: confirmed.lift });
  }
  if (typeof b.requestId !== "string" || b.requestId.length === 0) return badRequest("requestId is required.");
  if (typeof b.consumerId !== "string" || b.consumerId.length === 0) return badRequest("consumerId is required.");
  // Wave 3: a lift is recorded only for the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  if (typeof b.agencyId !== "string" || b.agencyId.length === 0) return badRequest("agencyId is required.");
  if (b.kind !== "temporary" && b.kind !== "permanent") return badRequest("kind must be temporary or permanent.");
  if (typeof b.approvedAt !== "string" || b.approvedAt.length === 0) return badRequest("approvedAt is required — a lift or removal needs specific consumer approval.");
  const result = requestLift({
    requestId: b.requestId,
    consumerId: b.consumerId,
    agencyId: b.agencyId,
    kind: b.kind,
    liftStart: typeof b.liftStart === "string" ? b.liftStart : undefined,
    liftEnd: typeof b.liftEnd === "string" ? b.liftEnd : undefined,
    consequencesAcknowledged: b.consequencesAcknowledged === true,
    approvedAt: b.approvedAt,
    // Agency confirmation evidence when the caller has it; without
    // it the lift is recorded as "requested" only. A bare
    // confirmationNumber with no source/kind is partial evidence and
    // is refused by requestLift (422), not recorded as a weaker
    // confirmation.
    evidence: toEvidence(b),
    pinProcedureUsed: b.pinProcedureUsed === true,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.reason }, { status: 422 });
  }
  saveFreezeLift(result.lift);
  return NextResponse.json({
    lift: result.lift,
    pendingEvidence: result.pendingEvidence,
    ...(result.pendingEvidence
      ? { message: "Recorded as requested. The lift takes effect only after agency confirmation evidence is recorded — consumer approval alone does not lift or remove a freeze." }
      : {}),
  });
});

/** Build the evidence object when the caller supplies any evidence
 *  field; null when no evidence was supplied at all. */
function toEvidence(b: Record<string, unknown>): LiftEvidence | null {
  const hasAny =
    typeof b.confirmationNumber === "string" ||
    typeof b.confirmationSource === "string" ||
    typeof b.evidenceKind === "string";
  if (!hasAny) return null;
  return {
    confirmationNumber: typeof b.confirmationNumber === "string" ? b.confirmationNumber : "",
    source: typeof b.confirmationSource === "string" ? b.confirmationSource : "",
    kind: (typeof b.evidenceKind === "string" ? b.evidenceKind : "") as LiftEvidence["kind"],
  };
}
