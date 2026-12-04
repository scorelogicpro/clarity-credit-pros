/**
 * Freeze complaints API — Master Prompt Part IV Module 11.
 *
 * POST { consumerId, agencyId, request, destination,
 *        chronologicalEvents, submissionEvidence, agencyResponse,
 *        unresolvedIssue, requestedResolution,
 *        supportingDocumentation, trigger } → drafts a regulatory
 * complaint. Drafting is not submission: the consumer must approve
 * before submission. A complaint is never drafted merely because an
 * internal reminder expired.
 */

import { NextResponse } from "next/server";
import { draftFreezeComplaint } from "@/lib/freeze/escalation";
import { freezeSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import { getFreezeProfile, listFreezeComplaints, saveFreezeComplaint as saveComplaint } from "@/lib/freeze/store";
import type { FreezeComplaint, FreezeConsumerProfile, FreezeRequest } from "@/lib/freeze/types";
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
  // owning session sees only its own consumer's complaints.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  return NextResponse.json({ complaints: listFreezeComplaints().filter((c) => c.consumerId === consumerId) });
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
  // Wave 3: a complaint is drafted only for the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  if (typeof b.agencyId !== "string" || b.agencyId.length === 0) return badRequest("agencyId is required.");
  if (typeof b.destination !== "string" || b.destination.length === 0) return badRequest("destination is required.");
  if (typeof b.unresolvedIssue !== "string" || b.unresolvedIssue.length === 0) return badRequest("unresolvedIssue is required.");
  if (typeof b.requestedResolution !== "string" || b.requestedResolution.length === 0) return badRequest("requestedResolution is required.");
  if (typeof b.trigger !== "string" || b.trigger.length === 0) return badRequest("trigger is required.");
  const result = draftFreezeComplaint({
    consumerId: b.consumerId,
    agencyId: b.agencyId,
    request: (b.request ?? null) as FreezeRequest | null,
    destination: b.destination as FreezeComplaint["destination"],
    chronologicalEvents: Array.isArray(b.chronologicalEvents) ? (b.chronologicalEvents as string[]) : [],
    submissionEvidence: typeof b.submissionEvidence === "string" ? b.submissionEvidence : "Not recorded.",
    agencyResponse: typeof b.agencyResponse === "string" ? b.agencyResponse : null,
    unresolvedIssue: b.unresolvedIssue,
    requestedResolution: b.requestedResolution,
    supportingDocumentation: Array.isArray(b.supportingDocumentation) ? (b.supportingDocumentation as string[]) : [],
    trigger: b.trigger,
    // F-S4-15: the stored freeze profile supplies the consumer
    // details; a caller-supplied profile wins when one is given.
    profile: (b.profile ?? getFreezeProfile(b.consumerId) ?? null) as FreezeConsumerProfile | null,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.reason }, { status: 422 });
  }
  saveComplaint(result.complaint);
  return NextResponse.json({ complaint: result.complaint });
});
