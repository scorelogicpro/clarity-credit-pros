/**
 * Freeze eligibility API — Master Prompt Part IV Module 4.
 *
 * POST { consumerId, agencyId, stateOfResidence?, ... } → one
 * eligibility outcome per agency, with authority. Never presents
 * AI-generated legal analysis as a definitive legal opinion.
 */

import { NextResponse } from "next/server";
import { runEligibility } from "@/lib/freeze/engine";
import { freezeSessionRefusal, sessionIdFromBody } from "@/lib/freeze/session";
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
  if (typeof b.consumerId !== "string" || b.consumerId.length === 0) return badRequest("consumerId is required.");
  // Wave 3: eligibility is assessed only for the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  if (typeof b.agencyId !== "string" || b.agencyId.length === 0) return badRequest("agencyId is required.");
  // C9 (freeze audit, wave 4): verification is server-recorded
  // only. A bare client boolean — procedureVerifiedFromOfficial-
  // Source, coveredCraVerified, or voluntaryProcedureVerified —
  // is refused with a 400, never accepted: a client assertion must
  // not flip any outcome to VOLUNTARY RESTRICTION AVAILABLE.
  // Recorded choice: refuse, not silently ignore, so a caller
  // that asserts verification learns the assessment did not use
  // it. Server-recorded verification is currently none, so
  // outcomes stay NO VERIFIED PROCEDURE.
  if (
    "procedureVerifiedFromOfficialSource" in b ||
    "coveredCraVerified" in b ||
    "voluntaryProcedureVerified" in b
  ) {
    return badRequest(
      "Verification is recorded server-side only, with its official source. A client assertion cannot verify a freeze procedure — supply no verification flags; the assessment uses only server-recorded verification.",
    );
  }
  const assessment = runEligibility({
    consumerId: b.consumerId,
    agencyId: b.agencyId,
    stateOfResidence: typeof b.stateOfResidence === "string" ? b.stateOfResidence : undefined,
    identityVerificationOutstanding: b.identityVerificationOutstanding === true,
  });
  return NextResponse.json({ assessment });
});
