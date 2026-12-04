/**
 * Confirmation cards API — Master Prompt Part III §7, VI.4.
 *
 * POST { auditRunId, consumerId } → builds the §7 confirmation
 * checklist (one card per finding) for an audit run.
 * GET ?id=<setId> → the set with its review summary.
 *
 * Session ownership (D-S1, P0-1b): the session id is the ownership
 * check, the same mechanism as the document download route
 * (doc.consumerId !== session.consumerId → 403). A request without
 * its owning session is refused with 403 and sees or builds
 * nothing — a bare consumerId or set id alone no longer opens
 * anyone's confirmation checklist. The GET form checks the stored
 * set's consumer against the session. A demo set (synthetic data
 * only) is allowed without a session.
 */

import { NextResponse } from "next/server";
import { ownsConsumerSession, sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { getAudit } from "@/lib/audit/store";
import { prepareConfirmationSet, reviewConfirmation } from "@/lib/documents/engine";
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
  const { auditRunId, consumerId, sessionId } = (body ?? {}) as { auditRunId?: unknown; consumerId?: unknown; sessionId?: unknown };
  if (typeof auditRunId !== "string" || auditRunId.length === 0) return badRequest("auditRunId is required.");
  if (typeof consumerId !== "string" || consumerId.length === 0) return badRequest("consumerId is required.");
  if (!ownsConsumerSession(typeof sessionId === "string" ? sessionId : "", consumerId)) {
    return sessionRefusedResponse();
  }
  const run = getAudit(auditRunId);
  if (!run) return NextResponse.json({ error: `No audit run ${auditRunId}. Run the audit first.` }, { status: 404 });
  const set = prepareConfirmationSet(run, consumerId, run.goalCategory ?? null);
  const review = reviewConfirmation(set.id, run);
  return NextResponse.json({
    id: set.id,
    auditRunId: set.auditRunId,
    cards: set.cards.length,
    ready: review.ready.length,
    held: review.held.length,
    looksAccurate: review.looksAccurate,
    progress: review.progress,
    cardsDetail: set.cards.map((c) => {
      const finding = run.findings.find((f) => f.id === c.findingId);
      // Creditor for the furnisher-name prefill on the § 1022.43
      // check: the furnisher of an account is the creditor that
      // reported it (for a collection account, the collector). The
      // consumer confirms or corrects the name on the page — the
      // prefill is a starting point, never a recorded fact.
      const creditor = finding?.accountPermanentId
        ? (run.accounts.find((a) => a.permanentId === finding.accountPermanentId)?.creditor ??
          run.forensicRecords.find((r) => r.accountPermanentId === finding.accountPermanentId)?.creditor ??
          null)
        : null;
      // Dispute-address prefill for the § 1022.43 check: the
      // furnisher/creditor mailing address as printed on the report
      // for this account, if the report shows one. The consumer
      // confirms or corrects it on the page — the prefill is a
      // starting point, never a recorded fact.
      const furnisherAddress = finding?.accountPermanentId
        ? (run.accounts.find((a) => a.permanentId === finding.accountPermanentId)?.input.furnisherAddress ?? null)
        : null;
      return {
        id: c.id,
        findingId: c.findingId,
        recipient: finding?.recipient ?? "CRA",
        kind: c.kind,
        bureau: c.bureau,
        defect: c.defect,
        creditor,
        furnisherAddress,
        question: c.question,
        faceOfReport: c.faceOfReport,
        answer: c.answer,
        // Personal-information pick: the values the consumer chooses
        // the correct one from ("Which is the correct name?"). This
        // field was missing here, so the page never rendered the pick
        // control — the consumer saw Yes/No instead, and Yes threw
        // "needs the consumer's pick" with no pick in sight. The
        // server still requires a pick for a "yes" (answerCard); the
        // page now shows the control the answer needs.
        pickOptions: c.pickOptions,
        // S3-03: the full §7 per-item question set (the primary
        // question first, then the supplementary questions). The
        // page asks them one at a time after the primary answer.
        questions: c.questions ?? [],
      };
    }),
  });
});

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  if (!id) return badRequest("id is required.");
  // The stored set's consumer must own the session — a bare set id
  // alone no longer opens anyone's confirmation checklist. A demo
  // set (synthetic data only) is readable without a session.
  const set = getConfirmationSet(id);
  if (!set) return NextResponse.json({ error: `No confirmation set ${id}.` }, { status: 404 });
  if (!sessionOwnsRecord(params.get("sessionId") ?? "", set.consumerId)) return sessionRefusedResponse();
  const run = getAudit(set.auditRunId);
  const review = reviewConfirmation(id, run ?? undefined);
  return NextResponse.json({ set, review: { ready: review.ready.map((c) => c.id), held: review.held.map((c) => c.id), looksAccurate: review.looksAccurate, progress: review.progress } });
});
