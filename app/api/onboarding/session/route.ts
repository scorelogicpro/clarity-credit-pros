/**
 * Onboarding session API — Master Prompt II.2, II.6.
 *
 * POST: create a session (a skipped wizard still creates the session
 * row; Stage A2 opens when the wizard is skipped or completed, and
 * missing profile fields stay "unknown").
 * GET ?id=: resume — returns the session at its saved step, so a
 * consumer who leaves resumes at the same step on any device.
 *
 * Persistence is Postgres (Supabase) when configured, with an
 * in-memory fallback — the summary reports the real mode via
 * getPersistenceMode(), not a hardcoded value.
 */

import { NextResponse } from "next/server";
import { createSession, getSession, revokeSession, rotateSession } from "@/lib/onboarding/store";
import { checkRateLimit } from "@/lib/http/rate-limit";
import { uploadProgress } from "@/lib/onboarding/upload";
import { getPersistenceMode } from "@/lib/integrations/supabase-client";
import { maskSsnLastFour } from "@/lib/foundation/masking";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function sessionSummary(session: NonNullable<ReturnType<typeof getSession>>) {
  // The contact's SSN last-4 leaves the server masked only
  // (•••-••-1234): the raw digits never reach the browser. The
  // wizard's live preview already renders the masked form.
  const contact = session.contact
    ? {
        ...session.contact,
        ssnLastFour: session.contact.ssnLastFour ? maskSsnLastFour(session.contact.ssnLastFour) : null,
      }
    : null;
  return {
    sessionId: session.id,
    consumerId: session.consumerId,
    currentStep: session.currentStep,
    completed: session.completed,
    profile: session.profile,
    flags: session.flags,
    skippedSteps: session.skippedSteps,
    answeredSteps: Object.keys(session.responses),
    caseManagerTasks: session.caseManagerTasks,
    uploadProgress: uploadProgress(session),
    uploadSlots: session.uploadSlots,
    firstLook: session.firstLook,
    // Stage A2 identity intake + consent (II.6, Tier 4 S1-20):
    // opens when the wizard is skipped or completed; the page shows
    // the next action from it.
    identityIntake: session.identityIntake,
    // Stored identity images (S3-04b): the shared record the
    // wizard's documents step and the Documents page both read, so
    // a license uploaded in one place shows as attached in the
    // other. Old sessions predate the field — default to empty.
    identityImages: session.identityImages ?? { photoId: null, proofOfAddress: null },
    firstLookTiming: session.firstLookTiming,
    modelCallsAttempted: session.modelCallsAttempted,
    contact,
    // The audit run id, when one has run for this session. The
    // documents page (and the game plan) read it to load the stored
    // run instead of re-running the audit — a re-run would mint a
    // new run id and orphan the tracking log keyed to the old one.
    auditRunId: session.auditRunId,
    // FA-007: the session's expiry, so the client can warn before
    // it lapses; enforcement is server-side in getSession.
    expiresAt: session.expiresAt,
    persistence: getPersistenceMode(),
  };
}

export const POST = withJsonErrors(async function POST(request: Request) {
  // FA-006: minting is rate-limited — a fresh bearer id every call
  // is the cheapest enumeration surface in the app.
  const limited = checkRateLimit(request, "sessionMint");
  if (limited) return limited;
  await ensureHydrated();
  const body = (await request.json().catch(() => null)) as { action?: unknown; sessionId?: unknown } | null;
  // FA-007 rotation: POST { action: "rotate", sessionId } re-issues
  // the session under a fresh id (fresh TTL) and revokes the old
  // id. The freeze background-binding flow mints via the plain
  // POST below and is untouched.
  if (body?.action === "rotate") {
    if (typeof body.sessionId !== "string" || body.sessionId.length === 0) {
      return NextResponse.json({ error: "sessionId is required to rotate a session." }, { status: 400 });
    }
    const rotated = rotateSession(body.sessionId);
    if (!rotated) return NextResponse.json({ error: "Session not found." }, { status: 404 });
    return NextResponse.json(sessionSummary(rotated), { status: 201 });
  }
  const session = createSession();
  return NextResponse.json(sessionSummary(session), { status: 201 });
});

export const GET = withJsonErrors(async function GET(request: Request) {
  // FA-006: resume-by-id is the session-guessing surface, so it
  // is rate-limited too. An expired or revoked id reads as
  // "Session not found." (getSession enforces the lifecycle).
  const limited = checkRateLimit(request, "sessionRead");
  if (limited) return limited;
  await ensureHydrated();
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing session id." }, { status: 400 });
  const session = getSession(id);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  return NextResponse.json(sessionSummary(session));
});

/**
 * DELETE ?id= — FA-007 revocation, the consumer-facing "end
 * session" action. The id itself is the bearer, so presenting it
 * is the authorization: revoking your own session ends it
 * everywhere (and the mirrored revokedAt keeps it ended across a
 * restart). An unknown, expired, or already-revoked id is a 404.
 */
export const DELETE = withJsonErrors(async function DELETE(request: Request) {
  const limited = checkRateLimit(request, "sessionRead");
  if (limited) return limited;
  await ensureHydrated();
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing session id." }, { status: 400 });
  if (!revokeSession(id)) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  return NextResponse.json({ revoked: true, sessionId: id });
});
