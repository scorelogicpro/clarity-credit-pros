/**
 * Freeze confirmation API — Master Prompt Part IV Module 9.
 *
 * POST { requestId, consumerId, agencyId, evidence } → FREEZE
 * CONFIRMED only on accepted evidence (official written
 * confirmation, official portal confirmation, authenticated agency
 * communication, or agency documentation) with an effective date
 * and a source. A mailing receipt, an unverified email, or an
 * inference is refused.
 */

import { NextResponse } from "next/server";
import { verifyFreeze } from "@/lib/freeze/engine";
import { freezeSessionRefusal, sessionIdFromBody } from "@/lib/freeze/session";
import type { FreezeEvidence } from "@/lib/freeze/types";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.requestId !== "string" || b.requestId.length === 0) return badRequest("requestId is required.");
  if (typeof b.consumerId !== "string" || b.consumerId.length === 0) return badRequest("consumerId is required.");
  // B5 (freeze audit, wave 3): a confirmation flips a request only
  // for the owning session's consumer. The ownership compare inside
  // verifyFreeze stays as defense-in-depth.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  if (typeof b.agencyId !== "string" || b.agencyId.length === 0) return badRequest("agencyId is required.");
  if (typeof b.evidence !== "object" || b.evidence === null) return badRequest("evidence is required.");
  const result = verifyFreeze({
    requestId: b.requestId,
    consumerId: b.consumerId,
    agencyId: b.agencyId,
    evidence: b.evidence as FreezeEvidence,
  });
  if (!result.confirmed) {
    // B5: an ownership refusal (stored request belongs to a
    // different consumer/agency) is a 400; evidence refusals stay
    // 422, as before.
    return NextResponse.json({ confirmed: false, reason: result.reason }, { status: result.status ?? 422 });
  }
  return NextResponse.json({ confirmed: true, reason: result.reason });
});
