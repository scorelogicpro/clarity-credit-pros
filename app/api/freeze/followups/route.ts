/**
 * Freeze follow-ups API — Master Prompt Part IV Module 8.
 *
 * GET ?requestId= → the Day 0 / 1 / 5 / 10 / 15 / 30 internal
 * reminder schedule for a submitted request. These are internal
 * workflow reminders, NOT statutory deadlines, and an expired
 * reminder never declares an agency noncompliant.
 *
 * POST { followupId, action: "complete" } → marks a follow-up done.
 * When the follow-up's state calls for a letter (F-S4-24, Module 16
 * deliverable 12), the template D/E follow-up correspondence is
 * generated and stored as the follow-up's correspondence.
 */

import { NextResponse } from "next/server";
import {
  assessmentForRequest,
  generateFollowupCorrespondence,
} from "@/lib/freeze/deliverables";
import type { FollowupState } from "@/lib/freeze/followup";
import { freezeRecordSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import {
  getFreezeFollowup,
  getFreezeProfile,
  getFreezeRequest,
  listFreezeFollowups,
  saveFreezeFollowups,
} from "@/lib/freeze/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

const FOLLOWUP_STATES: FollowupState[] = [
  "received",
  "needs-more-identification",
  "requires-different-method",
  "approved",
  "denied",
  "no-response",
  "confirmation-number-issued",
  "additional-documentation-required",
];

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const requestId = new URL(request.url).searchParams.get("requestId");
  if (!requestId) return badRequest("requestId query parameter is required.");
  // B7 (freeze audit, wave 3): the follow-ups belong to the
  // request's consumer — resolve the request first, then require
  // its owning session.
  const freezeRequest = getFreezeRequest(requestId);
  if (!freezeRequest) return NextResponse.json({ error: `No freeze request exists with id "${requestId}".` }, { status: 404 });
  const refusal = freezeRecordSessionRefusal(sessionIdFromQuery(request), freezeRequest.consumerId);
  if (refusal) return refusal;
  return NextResponse.json({
    followups: listFreezeFollowups().filter((f) => f.requestId === requestId),
    note: "Internal workflow reminders only — not statutory processing deadlines.",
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
  const { followupId, action, state } = (body ?? {}) as { followupId?: unknown; action?: unknown; state?: unknown };
  if (typeof followupId !== "string" || followupId.length === 0) return badRequest("followupId is required.");
  if (action !== "complete") return badRequest('action must be "complete".');
  // The follow-up's state is the agency's actual response state,
  // as determined from its correspondence. When none is supplied
  // the reminder is completed as "no-response" — the letter (if any)
  // follows from the day and the state.
  const followupState: FollowupState =
    typeof state === "string" && (FOLLOWUP_STATES as string[]).includes(state)
      ? (state as FollowupState)
      : "no-response";
  const followup = getFreezeFollowup(followupId);
  if (!followup) return NextResponse.json({ error: `No follow-up exists with id "${followupId}".` }, { status: 404 });
  const freezeRequest = getFreezeRequest(followup.requestId);
  if (!freezeRequest) return badRequest(`No freeze request exists with id "${followup.requestId}".`);
  // B7 (freeze audit, wave 3): the follow-up's request is loaded
  // first, then its owning session is required — completing a
  // follow-up for another consumer's request is refused.
  const refusal = freezeRecordSessionRefusal(sessionIdFromBody((body ?? {}) as Record<string, unknown>), freezeRequest.consumerId);
  if (refusal) return refusal;
  const profile = getFreezeProfile(freezeRequest.consumerId);
  if (!profile) return badRequest(`No stored freeze profile exists for consumer "${freezeRequest.consumerId}".`);
  const assessment = assessmentForRequest(freezeRequest);
  if (!assessment) return badRequest(`No eligibility assessment exists for request "${freezeRequest.id}".`);
  const result = generateFollowupCorrespondence({ followup, request: freezeRequest, profile, assessment, state: followupState });
  const done = {
    ...followup,
    done: true,
    doneAt: new Date().toISOString(),
    outcome: result.ok
      ? `Follow-up correspondence generated (template ${result.correspondence.template}).`
      : result.reason,
  };
  saveFreezeFollowups([done]);
  return NextResponse.json({
    followup: done,
    correspondence: result.ok ? result.correspondence : null,
    note: result.ok ? null : result.reason,
  });
});
