/**
 * Freeze submission API — Master Prompt Part IV Module 7.
 *
 * POST { requestId, consumerId, channel, authorizations,
 *        mailingEvidence? } → approves and submits a drafted request.
 * Every external transmission requires a matching authorization row.
 * Channels with no verified destination refuse and offer the guided
 * consumer-action path. A submission receipt is stored as a receipt,
 * never as proof of a freeze.
 */

import { NextResponse } from "next/server";
import { approveAndSubmitRequest } from "@/lib/freeze/engine";
import { freezeSessionRefusal, sessionIdFromBody } from "@/lib/freeze/session";
import { getFreezeProfile, getFreezeRequest } from "@/lib/freeze/store";
import type { ConsentRecord } from "@/lib/foundation/consent";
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
  // Wave 3: a request is submitted only for the owning session's
  // consumer, and only when the request itself belongs to that
  // consumer — the engine never compared the two.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  const storedRequest = getFreezeRequest(b.requestId);
  if (!storedRequest) return NextResponse.json({ error: `No freeze request exists with id "${b.requestId}".` }, { status: 404 });
  if (storedRequest.consumerId !== b.consumerId) {
    return NextResponse.json({ error: "That freeze request belongs to a different consumer." }, { status: 403 });
  }
  if (typeof b.channel !== "string" || b.channel.length === 0) return badRequest("channel is required.");
  if (!Array.isArray(b.authorizations)) return badRequest("authorizations is required.");
  const result = approveAndSubmitRequest({
    requestId: b.requestId,
    consumerId: b.consumerId,
    channel: b.channel as "online-portal" | "secure-upload" | "email" | "fax" | "postal" | "consumer-action",
    authorizations: b.authorizations as ConsentRecord[],
    mailingEvidence: (b.mailingEvidence ?? undefined) as { trackingNumber: string | null; mailedAt: string } | undefined,
    // F-S4-11: the stored profile assembles the postal package.
    profile: getFreezeProfile(b.consumerId),
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.reason, manualAction: result.manualAction }, { status: 422 });
  }
  return NextResponse.json({ submission: result.submission, note: result.note });
});
