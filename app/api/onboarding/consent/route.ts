/**
 * Onboarding consent API — Master Prompt I.6, I.10 (Tier 1).
 *
 * The consent capture step for the onboarding/intake flow (Stage A2:
 * identity intake and consent). The wizard calls this when the
 * consumer grants a preparation consent — credit report upload and
 * analysis, identity document processing, dispute document
 * generation — each recorded as its own specific, timestamped row in
 * the single consent ledger (`consumer_authorizations`).
 *
 * Preparation consent NEVER implies submission consent: the
 * submission scopes (`mailing_dispute_package`, `external_submission`,
 * `regulatory_complaint_submission`) are accepted here only with an
 * explicit destination and document list, exactly as test 9 requires,
 * and are normally recorded at Sign & Send / submission time, not
 * during onboarding.
 *
 * POST { sessionId, consents: [{ scope, destination?, documentIds? }] }
 *   → { consents: ConsentRecord[] } (one row per granted scope).
 * GET ?sessionId= → { consents: ConsentRecord[] } for the session's consumer.
 */

import { NextResponse } from "next/server";
import { getSession, saveSession } from "@/lib/onboarding/store";
import {
  CONSENT_SCOPES,
  listConsents,
  recordConsent,
  type ConsentScope,
} from "@/lib/foundation/consent";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { updateIdentityIntakeCompletion } from "@/lib/onboarding/completion";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const session = getSession(params.get("sessionId") ?? "");
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  return NextResponse.json({ consents: listConsents(session.consumerId) });
});

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  const body = (await request.json().catch(() => null)) as {
    sessionId?: string;
    consents?: { scope?: string; destination?: string; documentIds?: string[] }[];
  } | null;
  if (!body || typeof body.sessionId !== "string" || body.sessionId.length === 0) {
    return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  }
  if (!Array.isArray(body.consents) || body.consents.length === 0) {
    return NextResponse.json({ error: "consents must be a non-empty array." }, { status: 400 });
  }
  const session = getSession(body.sessionId);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const recorded = [];
  for (const entry of body.consents) {
    if (!entry || typeof entry.scope !== "string") {
      return NextResponse.json({ error: "Each consent needs a scope." }, { status: 400 });
    }
    if (!(CONSENT_SCOPES as readonly string[]).includes(entry.scope)) {
      return NextResponse.json({ error: `Unknown consent scope: ${entry.scope}.` }, { status: 400 });
    }
    if (
      (entry.scope === "mailing_dispute_package" ||
        entry.scope === "external_submission" ||
        entry.scope === "regulatory_complaint_submission") &&
      (typeof entry.destination !== "string" ||
        entry.destination.length === 0 ||
        !Array.isArray(entry.documentIds) ||
        entry.documentIds.length === 0)
    ) {
      return NextResponse.json({
        error: `Scope ${entry.scope} is a transmission consent: it needs a destination and the exact document list (test 9). Preparation consent never implies submission consent.`,
      }, { status: 400 });
    }
    if (entry.documentIds !== undefined && !entry.documentIds.every((d) => typeof d === "string")) {
      return NextResponse.json({ error: "documentIds must be strings." }, { status: 400 });
    }
    recorded.push(
      recordConsent({
        consumerId: session.consumerId,
        scope: entry.scope as ConsentScope,
        destination: entry.destination,
        documentIds: entry.documentIds,
      }),
    );
  }
  // Stage A2 exit gate: an open identity intake completes when the
  // required identity fields are present and the upload-and-analysis
  // consent is now recorded.
  updateIdentityIntakeCompletion(session);
  saveSession(session);
  return NextResponse.json({
    consents: recorded,
    identityIntake: { status: session.identityIntake.status },
  });
});
