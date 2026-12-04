/**
 * Freeze submissions API — Master Prompt Part IV Module 7 (Tier 5,
 * F-S4-17).
 *
 * GET ?consumerId= → the consumer's freeze submissions in
 * submission order (newest first), with the stored authorization
 * row id, channel, and postal package when the submission was by
 * post.
 */

import { NextResponse } from "next/server";
import { freezeSessionRefusal, sessionIdFromQuery } from "@/lib/freeze/session";
import { listFreezeSubmissions } from "@/lib/freeze/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const consumerId = new URL(request.url).searchParams.get("consumerId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  // Wave 3: the submissions belong to the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  return NextResponse.json({
    submissions: listFreezeSubmissions()
      .filter((s) => s.consumerId === consumerId)
      .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)),
  });
});
