/**
 * Freeze deliverables API — Master Prompt Part IV Module 16
 * (Tier 5, F-S4-24).
 *
 * GET ?consumerId= → the three Module 16 deliverables that were
 * previously missing as stored objects: the relationship/coverage
 * report (2), the Module 6 identity-document checklist (8), and
 * the follow-up correspondence (12), plus the stored completion
 * reports. The GET is read-only (wave 5, audit C16): it returns
 * only what is already stored, and never builds or persists
 * anything — a GET must not create records.
 *
 * POST { consumerId } → builds and stores any missing
 * deliverable (the relationship report and the checklist are
 * built on demand when none exists) and returns the same
 * payload as the GET. Generation is an explicit action, not a
 * side effect of reading.
 */

import { NextResponse } from "next/server";
import {
  buildIdentityDocumentChecklist,
  buildRelationshipCoverageReport,
} from "@/lib/freeze/deliverables";
import { emptyFreezeProfile } from "@/lib/freeze/profile";
import { freezeSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import {
  getFreezeProfile,
  getIdentityDocumentChecklist,
  getLatestFreezeCompletionReport,
  getRelationshipCoverageReport,
  listFollowupCorrespondence,
} from "@/lib/freeze/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

function deliverablesPayload(consumerId: string) {
  return {
    relationshipReport: getRelationshipCoverageReport(consumerId) ?? null,
    identityChecklist: getIdentityDocumentChecklist(consumerId) ?? null,
    followupCorrespondence: listFollowupCorrespondence().filter((c) => c.consumerId === consumerId),
    completionReport: getLatestFreezeCompletionReport(consumerId) ?? null,
  };
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const consumerId = new URL(request.url).searchParams.get("consumerId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  // Wave 3: the deliverables belong to the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  // Read-only: nothing is built or persisted here.
  return NextResponse.json(deliverablesPayload(consumerId));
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
  // Wave 3: the deliverables belong to the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  const consumerId = b.consumerId;
  if (!getRelationshipCoverageReport(consumerId)) buildRelationshipCoverageReport(consumerId);
  if (!getIdentityDocumentChecklist(consumerId)) {
    buildIdentityDocumentChecklist({
      consumerId,
      profile: getFreezeProfile(consumerId) ?? emptyFreezeProfile(consumerId),
    });
  }
  return NextResponse.json(deliverablesPayload(consumerId));
});
