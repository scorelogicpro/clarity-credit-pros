/**
 * Onboarding step API — Master Prompt II.2, II.4, II.5, II.6, I.9.
 *
 * POST { sessionId, stepId, quickReplies?, text?, skipped?, renderOnly? }
 * - Sanitizes the consumer text first (sanitize.ts): delimiter tags
 *   stripped, sensitive identifiers removed, never repeated.
 * - Detects red flags (flags.ts); needs_human creates a case-manager
 *   task immediately (store.ts). An identity_theft flag that fires
 *   for the first time opens Identity Protection Mode
 *   (identity-mode.ts, test 16).
 * - Saves the answer after every step, rebuilds the cumulative profile,
 *   and renders the step server-side (model.ts). Anthropic is
 *   NOT_CONFIGURED, so the render uses the static step-correct fallback
 *   and makes no model call.
 * - The step render is personalized by the session contact's first
 *   name when present (clientName; II.4 — never an email, never "None"
 *   when a name is known).
 * - Collected profile fields are recorded in the shared intake-field
 *   registry (intake-fields.ts, test 18) so Engines 2/3 reuse them
 *   with permission instead of re-asking.
 * - Back navigation: when the answer for a step is unchanged, the cached
 *   render is returned and no model call is attempted (II.2).
 * - A skipped step advances to the next step; skipping never blocks,
 *   and opens Stage A2 (identity intake + consent, II.6).
 * - Optimistic fallback (P1-1, F-2): a submit renders the answered
 *   step from the static fallback and advances at once — no model
 *   call on the advance path. POST { ..., modelRefresh: true }
 *   re-renders the current (or already-answered) step WITH the
 *   model call — one model call per step, at display time instead
 *   of submit time — and the wizard swaps the model render in when
 *   it validates, keeping the static text otherwise.
 * - POST to the "complete" step finishes the session and returns the
 *   recap plus the I.9 handoffs — persisted to their target records
 *   by completeOnboarding (completion.ts), which also writes the II.6
 *   communication-history system event and opens Stage A2.
 *
 * GET ?sessionId=&stepId= — return the cached render for a step the
 * consumer already answered (back navigation). No model call.
 */

import { NextResponse } from "next/server";
import { getSession, saveResponse, saveSession, setRendered, getRendered } from "@/lib/onboarding/store";
import { sanitizeConsumerText } from "@/lib/onboarding/sanitize";
import { detectFlags } from "@/lib/onboarding/flags";
import { buildCapturedProfile, documentsReadyFromUploads, STEP_PROFILE_KEYS, type StepAnswer } from "@/lib/onboarding/profile";
import { renderStep, type FirstLookPayload } from "@/lib/onboarding/model";
import { completeOnboarding, openStageA2, STAGE_A2_NEXT_ACTION } from "@/lib/onboarding/completion";
import {
  auditPreSort,
  caseManagerHandoff,
  disputeStrategyOrder,
  documentationChecklist,
  notificationChannel,
} from "@/lib/onboarding/handoffs";
import { maybeOpenIdentityProtectionMode } from "@/lib/onboarding/identity-mode";
import { ONBOARDING_FIELD_MAP, recordCollectedField } from "@/lib/foundation/intake-fields";
import { STEP_ORDER, nextStepId, type StepId } from "@/lib/onboarding/steps";
import { ensureHydrated } from "@/lib/integrations/hydration";

function firstLookPayload(session: NonNullable<ReturnType<typeof getSession>>): FirstLookPayload | null {
  if (session.firstLook?.status === "ready") return session.firstLook.payload;
  return null;
}

/**
 * What this session actually has uploaded, from the upload state
 * (chain fix round 2): reports in the slots, license / utility bill
 * in the identity images. Passed to every render so the recap, the
 * model's input data, and the stored render all agree with reality
 * instead of claiming nothing is uploaded.
 */
function documentsReady(session: NonNullable<ReturnType<typeof getSession>>) {
  return documentsReadyFromUploads({
    uploadSlots: session.uploadSlots,
    identityImages: session.identityImages,
  });
}

function stageA2Summary(session: NonNullable<ReturnType<typeof getSession>>): {
  status: string;
  nextAction: string | null;
} {
  return {
    status: session.identityIntake.status,
    nextAction: session.identityIntake.status === "open" ? STAGE_A2_NEXT_ACTION : null,
  };
}

export async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const session = getSession(params.get("sessionId") ?? "");
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const stepId = params.get("stepId") ?? "";
  const rendered = getRendered(session, stepId);
  if (!rendered) return NextResponse.json({ error: "No saved render for that step yet." }, { status: 404 });
  return NextResponse.json({ stepId, rendered, modelCallsAttempted: session.modelCallsAttempted });
}

/**
 * POST with a JSON-only guarantee (live bug 2026-11-20): any uncaught
 * throw inside the handler used to reach the consumer as Next.js's
 * HTML 500 page, which the wizard's unconditional res.json() showed
 * as a raw `Unexpected token '<'` parser error. A throw now answers
 * JSON 500 with a plain-words message, so the wizard can show it and
 * the customer can retry or skip.
 */
export async function POST(request: Request) {
  try {
    return await postStep(request);
  } catch (err) {
    console.error("POST /api/onboarding/step failed", err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "Something went wrong on our side. Try again." }, { status: 500 });
  }
}

async function postStep(request: Request) {
  await ensureHydrated();
  const body = (await request.json().catch(() => null)) as {
    sessionId?: string;
    stepId?: string;
    quickReplies?: string[];
    text?: string;
    skipped?: boolean;
    renderOnly?: boolean;
    modelRefresh?: boolean;
  } | null;
  if (!body || !body.sessionId || !body.stepId) {
    return NextResponse.json({ error: "sessionId and stepId are required." }, { status: 400 });
  }
  const session = getSession(body.sessionId);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const stepId = body.stepId as StepId;
  if (!STEP_ORDER.includes(stepId)) {
    return NextResponse.json({ error: `Unknown step: ${body.stepId}.` }, { status: 400 });
  }
  // Render-only: show a step before any answer is saved (first load).
  // Nothing is recorded and no model call is attempted.
  if (body.renderOnly === true) {
    const rendered = await renderStep(
      {
        stepId,
        previousResponses: Object.fromEntries(
          Object.values(session.responses).map((r) => [r.stepId, { quickReplies: r.quickReplies, text: r.text }]),
        ),
        latestInput: "",
        quickReplies: [],
        firstLook: firstLookPayload(session),
        // The contact's first name, when the consumer has given one
        // (II.4: first name only, once, near the top; never an email).
        clientName: session.contact.mailingFirstName ?? undefined,
        documentsReady: documentsReady(session),
        // Render-only previews never call the model (II.2).
        allowModelCall: false,
      },
      session.profile,
      session.flags,
    );
    return NextResponse.json({
      stepId,
      currentStep: session.currentStep,
      rendered,
      profile: session.profile,
      flags: session.flags,
      modelCallsAttempted: session.modelCallsAttempted,
      renderOnly: true,
      stageA2: stageA2Summary(session),
    });
  }
  // Model refresh (P1-1, F-2 optimistic fallback): re-render the
  // current (or already-answered) step WITH the model call, without
  // saving an answer. The wizard calls this in the background after
  // showing the step's static fallback, and swaps the model render
  // in when it validates. The submit path below deliberately does
  // NOT call the model: one model call per step still happens, at
  // display time instead of submit time, so a step advance is never
  // gated on a ~9s call. A failed call falls back to the same static
  // render the step already shows.
  if (body.modelRefresh === true) {
    const isCurrentRefresh = session.currentStep === stepId;
    const isAnsweredRefresh = Boolean(session.responses[stepId]);
    if (!isCurrentRefresh && !isAnsweredRefresh) {
      return NextResponse.json({ error: "That step has not been reached yet." }, { status: 400 });
    }
    const refreshed = await renderStep(
      {
        stepId,
        previousResponses: Object.fromEntries(
          Object.values(session.responses).map((r) => [r.stepId, { quickReplies: r.quickReplies, text: r.text }]),
        ),
        latestInput: "",
        quickReplies: [],
        firstLook: firstLookPayload(session),
        // The contact's first name, when the consumer has given one
        // (II.4: first name only, once, near the top; never an email).
        clientName: session.contact.mailingFirstName ?? undefined,
        documentsReady: documentsReady(session),
        // Model call allowed here (the default): this is the step's
        // one model call, moved off the advance path.
      },
      session.profile,
      session.flags,
    );
    session.modelCallsAttempted += refreshed.modelCalls;
    // Always cached into the session renders map (setRendered
    // also mirrors onto the response record when one exists), so
    // back navigation reads the model render.
    setRendered(session, stepId, refreshed);
    saveSession(session);
    return NextResponse.json({
      stepId,
      currentStep: session.currentStep,
      rendered: refreshed,
      profile: session.profile,
      flags: session.flags,
      modelCallsAttempted: session.modelCallsAttempted,
      modelRefresh: true,
      stageA2: stageA2Summary(session),
    });
  }
  // Only the current step, or an already-answered step (back / edit),
  // may be submitted. The wizard cannot jump ahead to unvisited steps.
  const isCurrent = session.currentStep === stepId;
  const isAnswered = Boolean(session.responses[stepId]);
  if (!isCurrent && !isAnswered) {
    return NextResponse.json({ error: "That step has not been reached yet." }, { status: 400 });
  }

  const sanitized = sanitizeConsumerText(body.text ?? "");
  const quickReplies = (body.quickReplies ?? []).map((q) => sanitizeConsumerText(q).text);
  const answer: StepAnswer = {
    stepId,
    quickReplies,
    text: sanitized.text,
    skipped: body.skipped === true,
  };

  // Back navigation with an unchanged answer: return the cached render
  // and do not call the model again (II.2).
  const previous = session.responses[stepId];
  const unchanged =
    previous &&
    !answer.skipped &&
    previous.text === answer.text &&
    previous.quickReplies.join("|") === answer.quickReplies.join("|") &&
    previous.rendered;
  if (unchanged && previous.rendered) {
    return NextResponse.json({
      stepId,
      currentStep: session.currentStep,
      rendered: previous.rendered,
      profile: session.profile,
      flags: session.flags,
      modelCallsAttempted: session.modelCallsAttempted,
      fromCache: true,
      stageA2: stageA2Summary(session),
    });
  }

  const allAnswers = Object.values(session.responses)
    .filter((r) => r.stepId !== stepId)
    .map((r) => ({ stepId: r.stepId, quickReplies: r.quickReplies, text: r.text, skipped: r.skipped }));
  allAnswers.push(answer);
  const profile = buildCapturedProfile(allAnswers);
  // Ground truth, not answers: documents_ready comes from what was
  // actually uploaded (chain fix round 2) — the documents step asks
  // no question, so answers alone always say nothing is ready.
  profile.documents_ready = documentsReady(session);
  const detection = detectFlags({
    text: sanitized.text,
    quickReplies,
    stepId,
  });
  // Flags are the deterministic detection above.
  const flags = detection.flags;

  // Flags before this save: identity_theft opens the mode only the
  // first time it fires (test 16).
  const previousFlags = { ...session.flags };
  const { answerChanged, caseManagerTaskCreated } = saveResponse(
    session,
    answer,
    profile,
    flags,
    detection.flagSentence,
  );
  void answerChanged;

  // Shared intake registry (test 18): record the profile fields this
  // step collected, so Engines 2/3 reuse them with permission
  // instead of re-asking. Only fields with a real value are recorded.
  for (const key of STEP_PROFILE_KEYS[stepId] ?? []) {
    const registryKey = ONBOARDING_FIELD_MAP[key];
    if (!registryKey) continue;
    const value = (profile as unknown as Record<string, unknown>)[key];
    const collected =
      Array.isArray(value) ? value.length > 0 : typeof value === "string" ? value.length > 0 && value !== "unknown" : value !== "unknown";
    if (collected) {
      recordCollectedField(session.consumerId, registryKey, `onboarding-session:${session.id}:${stepId}`, "onboarding");
    }
  }

  // Identity theft flag: open Identity Protection Mode the first
  // time it fires (test 16). No block request is drafted — the
  // § 1681c-2 elements are all false at open.
  const identityMode = maybeOpenIdentityProtectionMode(session, profile, flags, previousFlags);

  // A skipped step opens Stage A2 (II.6).
  if (answer.skipped) openStageA2(session, "wizard_skipped");

  if (sanitized.hadSensitiveIdentifier) {
    // The identifier was removed, never repeated. The consumer is told
    // (in the response note) to use secure upload instead (II.4 rail 5).
  }

  const rendered = await renderStep(
    {
      stepId,
      previousResponses: Object.fromEntries(
        allAnswers.map((a) => [a.stepId, { quickReplies: a.quickReplies, text: a.text }]),
      ),
      latestInput: sanitized.text,
      quickReplies,
      firstLook: firstLookPayload(session),
      flagSentence: detection.flagSentence,
      clientName: session.contact.mailingFirstName ?? undefined,
      documentsReady: documentsReady(session),
      // P1-1 (F-2): no model call on submit. The advance used to
      // wait on the model's ~9s render of the step just answered —
      // a render the consumer barely sees before moving on. The
      // static fallback answers immediately; the step's one model
      // call happens at display time via modelRefresh above, and
      // the wizard swaps it in when it validates.
      allowModelCall: false,
    },
    profile,
    flags,
  );
  session.modelCallsAttempted += rendered.modelCalls;
  setRendered(session, stepId, rendered);

  // Crisis: stay on the step with the care response; do not advance.
  if (detection.crisis) {
    return NextResponse.json({
      stepId,
      currentStep: session.currentStep,
      rendered,
      profile,
      flags,
      caseManagerTaskCreated,
      modelCallsAttempted: session.modelCallsAttempted,
      stageA2: stageA2Summary(session),
      note: sanitized.hadSensitiveIdentifier
        ? "A sensitive identifier was removed from your answer. Use secure upload for IDs and account numbers."
        : undefined,
    });
  }

  // Advance (unless this was an edit of an earlier step, or the wizard
  // is complete). Skipping never blocks.
  const wasCompleted = session.completed;
  let currentStep = session.currentStep;
  if (isCurrent && !session.completed) {
    if (stepId === "complete") {
      session.completed = true;
    } else {
      const next = nextStepId(stepId);
      if (next) {
        currentStep = next;
        session.currentStep = next;
      }
    }
  }
  // Persist the step advance / completion (saveResponse mirrored the
  // answer; the mutations above happened after it).
  saveSession(session);

  const finished = session.completed || stepId === "complete";
  // Completion runs once, on the transition to completed: the I.9
  // handoffs are persisted to their target records, the II.6 system
  // event is written to the communication history, and Stage A2
  // opens. A re-POST of an already-completed session reads the
  // stored handoff records back instead of re-firing them.
  let handoffs: ReturnType<typeof completeOnboarding> | null = null;
  if (finished && !wasCompleted && session.completed) {
    handoffs = completeOnboarding(session, profile, flags);
  }
  const flagNames = (Object.keys(flags) as (keyof typeof flags)[]).filter((k) => flags[k]);
  return NextResponse.json({
    stepId,
    currentStep,
    rendered,
    profile,
    flags,
    caseManagerTaskCreated,
    modelCallsAttempted: session.modelCallsAttempted,
    completed: finished,
    ...(finished
      ? {
          recap: rendered.recap,
          handoffs: handoffs ?? {
            // Re-POST of an already-completed session: read the stored
            // records back (or compute the same pure view for a
            // pre-Tier-4 session that has no stored records).
            disputeStrategyOrder: session.disputeStrategy ?? disputeStrategyOrder(profile),
            documentationChecklist: session.documentationChecklistRecord ?? documentationChecklist(profile),
            auditPreSort: auditPreSort(profile),
            notificationChannel: notificationChannel(profile),
            caseManagerHandoff: caseManagerHandoff(profile, flagNames),
          },
        }
      : {}),
    ...(identityMode ? { identityProtectionModeId: identityMode.id } : {}),
    stageA2: stageA2Summary(session),
    note: sanitized.hadSensitiveIdentifier
      ? "A sensitive identifier was removed from your answer. Use secure upload for IDs and account numbers."
      : undefined,
  });
}
