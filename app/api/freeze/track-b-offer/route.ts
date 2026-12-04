/**
 * Track B / disclosure offer API — Master Prompt I.9, Engine 2 →
 * Engine 3 (Tier 5, F-S4-25).
 *
 * GET ?consumerId= → the Track B / disclosure offers for a consumer.
 * POST { offerId, choice: "accepted" | "declined" } → records the
 * consumer's choice. An accepted offer does NOT request a
 * disclosure: Module 5 retrieval is a separate, authorized step
 * the consumer takes from the Freeze Center.
 */

import { NextResponse } from "next/server";
import { recordTrackBChoice } from "@/lib/freeze/trackb-offer";
import { freezeRecordSessionRefusal, freezeSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import { getTrackBOffer, listTrackBOffers } from "@/lib/freeze/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const consumerId = new URL(request.url).searchParams.get("consumerId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  // Wave 3: the offers belong to the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  return NextResponse.json({
    offers: listTrackBOffers().filter((o) => o.consumerId === consumerId),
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
  const { offerId, choice } = (body ?? {}) as { offerId?: unknown; choice?: unknown };
  if (typeof offerId !== "string" || offerId.length === 0) return badRequest("offerId is required.");
  if (choice !== "accepted" && choice !== "declined") return badRequest('choice must be "accepted" or "declined".');
  // B7 (freeze audit, wave 3): the offer is loaded first, then its
  // owning session is required — a choice for another consumer's
  // offer is refused.
  const offer = getTrackBOffer(offerId);
  if (!offer) return NextResponse.json({ error: `No Track B offer exists with id "${offerId}".` }, { status: 404 });
  const refusal = freezeRecordSessionRefusal(
    sessionIdFromBody((body ?? {}) as Record<string, unknown>),
    offer.consumerId,
  );
  if (refusal) return refusal;
  const result = recordTrackBChoice(offerId, choice);
  if (!result.ok) return badRequest(result.reason);
  return NextResponse.json({ offer: result.offer });
});
