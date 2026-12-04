/**
 * Save one confirmation answer — Master Prompt Part III §7, VI.4.
 *
 * POST { setId, cardId, answer: "yes" | "no" | "not_sure",
 *        pickedValue?, identityTheft?, questionId? } → saves the answer as it is
 * given and returns the updated review summary. "Not sure" holds the
 * item out of every document. questionId targets one supplementary
 * §7 question inside the card (S3-03); without it the answer goes
 * to the card's primary question.
 *
 * Session ownership (D-S1, P0-1b): the stored confirmation set's
 * consumer must own the session — a bare set id alone no longer
 * answers anyone's confirmation card. A request without its owning
 * session is refused with 403; a demo set (synthetic data only) is
 * answerable without a session.
 */

import { NextResponse } from "next/server";
import { sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { answerConfirmation, reviewConfirmation } from "@/lib/documents/engine";
import { getConfirmationSet } from "@/lib/documents/store";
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
  const { setId, cardId, answer, pickedValue, identityTheft, questionId, sessionId } = (body ?? {}) as {
    setId?: unknown;
    cardId?: unknown;
    answer?: unknown;
    pickedValue?: unknown;
    identityTheft?: unknown;
    questionId?: unknown;
    sessionId?: unknown;
  };
  if (typeof setId !== "string" || setId.length === 0) return badRequest("setId is required.");
  if (typeof cardId !== "string" || cardId.length === 0) return badRequest("cardId is required.");
  if (answer !== "yes" && answer !== "no" && answer !== "not_sure") return badRequest('answer must be "yes", "no", or "not_sure".');
  // The stored set's consumer must own the session — a bare set id
  // alone no longer answers anyone's confirmation card. A demo set
  // (synthetic data only) is answerable without a session.
  const set = getConfirmationSet(setId);
  if (set && !sessionOwnsRecord(typeof sessionId === "string" ? sessionId : "", set.consumerId)) return sessionRefusedResponse();
  try {
    const result = answerConfirmation(setId, cardId, answer, {
      pickedValue: typeof pickedValue === "string" ? pickedValue : undefined,
      identityTheft: (identityTheft ?? undefined) as never,
      questionId: typeof questionId === "string" ? questionId : undefined,
    });
    const set = result.set;
    const review = reviewConfirmation(setId);
    return NextResponse.json({
      id: set.id,
      ready: review.ready.length,
      held: review.held.length,
      looksAccurate: review.looksAccurate,
      progress: review.progress,
      // S3-02c: documents regenerated from the changed answer, with
      // real version numbers; documents removed because they can no
      // longer be regenerated; documents already mailed, unchanged.
      regenerated: result.regenerated,
      removed: result.removed,
      alreadyMailed: result.alreadyMailed,
      // F-S4-25: Track B / disclosure offer, when this answer
      // triggered one. Offer only — the consumer chooses.
      trackBOffer: result.trackBOffer,
    });
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : String(err));
  }
});
