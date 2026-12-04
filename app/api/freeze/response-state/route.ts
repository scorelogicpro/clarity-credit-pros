/**
 * Agency response-state API — freeze audit §4 caveat (wave 4,
 * item 14).
 *
 * POST { consumerId, agencyId, state, requestId?, detail? } →
 * records the consumer's own report of what the agency said back
 * about a letter they mailed. The state is the consumer's report —
 * stored, not just UI state — and never presented as
 * agency-verified fact. GET ?consumerId= → the stored reports for
 * that consumer. Reply letters B/C/F/G are offered only for the
 * recorded state (see the requests route).
 */

import { NextResponse } from "next/server";
import { isAgencyResponseState, recordAgencyResponse } from "@/lib/freeze/response-state";
import { freezeSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import { listAgencyResponses } from "@/lib/freeze/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const consumerId = new URL(request.url).searchParams.get("consumerId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  return NextResponse.json({
    responses: listAgencyResponses().filter((r) => r.consumerId === consumerId),
  });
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
  if (typeof b.consumerId !== "string" || b.consumerId.length === 0) return badRequest("consumerId is required.");
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  if (typeof b.agencyId !== "string" || b.agencyId.length === 0) return badRequest("agencyId is required.");
  if (!isAgencyResponseState(b.state)) {
    return badRequest(
      "state must be one of: needs-more-identification, additional-documentation-required, denied, confirmation-number-issued.",
    );
  }
  const report = recordAgencyResponse({
    consumerId: b.consumerId,
    agencyId: b.agencyId,
    requestId: typeof b.requestId === "string" ? b.requestId : null,
    state: b.state,
    detail: typeof b.detail === "string" ? b.detail : null,
  });
  return NextResponse.json({ response: report });
});
