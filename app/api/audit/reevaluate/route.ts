/**
 * Re-evaluation API — Master Prompt Part VI.3 (S2-27).
 *
 * POST { itemPermanentId, consumerFacts, bureau, accountPermanentId?, fieldName? }
 * → the re-evaluation of a "Looks accurate" card: a confirmation
 * card opens and the item is re-evaluated on the facts the consumer
 * gives. The facts are treated as data — a consumer statement alone
 * never becomes a confirmed allegation; the returned lead is
 * knowledge-dependent (needsConfirmation) unless the facts state a
 * face-of-report contradiction.
 */

import { NextResponse } from "next/server";
import { reevaluateLooksAccurate } from "@/lib/audit/cards";
import type { Bureau } from "@/lib/onboarding/first-look";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const POST = withJsonErrors(async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const { itemPermanentId, consumerFacts, bureau, accountPermanentId, fieldName } = (body ?? {}) as {
    itemPermanentId?: unknown;
    consumerFacts?: unknown;
    bureau?: unknown;
    accountPermanentId?: unknown;
    fieldName?: unknown;
  };
  if (typeof itemPermanentId !== "string" || itemPermanentId.length === 0) {
    return badRequest("itemPermanentId is required.");
  }
  if (typeof consumerFacts !== "string" || consumerFacts.trim().length === 0) {
    return badRequest("consumerFacts is required — say what is wrong and what record shows it.");
  }
  if (bureau !== "Experian" && bureau !== "Equifax" && bureau !== "TransUnion") {
    return badRequest("bureau must be Experian, Equifax, or TransUnion.");
  }
  if (accountPermanentId !== undefined && accountPermanentId !== null && typeof accountPermanentId !== "string") {
    return badRequest("accountPermanentId must be a string when supplied.");
  }
  if (fieldName !== undefined && fieldName !== null && typeof fieldName !== "string") {
    return badRequest("fieldName must be a string when supplied.");
  }
  const result = reevaluateLooksAccurate({
    itemPermanentId,
    consumerFacts,
    bureau: bureau as Bureau,
    accountPermanentId: (accountPermanentId as string | null) ?? null,
    fieldName: (fieldName as string | undefined) ?? undefined,
  });
  return NextResponse.json(result);
});
