/**
 * Freeze profile API — Master Prompt Part IV Module 3 (Tier 5,
 * F-S4-04 / F-S4-05).
 *
 * GET ?consumerId= → the stored freeze profile, or null.
 * POST { consumerId, profile, reuse? } → saves the freeze profile.
 * `profile` is a partial Module 3 intake record merged over the
 * stored profile (or a blank shell): legal/middle/last/previous
 * names, current/previous addresses, DOB, email, telephone, state,
 * SSN last four (exactly four digits — a full SSN is refused),
 * identity-theft flags, selected agencies, and the prepare/submit
 * authorizations. Authorizations are recorded as consent records in
 * the shared ledger and their ids are stamped on the profile.
 * `reuse` is the smart-intake step: { sessionId, permissions } —
 * fields the consumer permitted to reuse are copied from the
 * onboarding session and recorded in the intake-field registry, so
 * the consumer never types the same field twice.
 */

import { NextResponse } from "next/server";
import { getSession } from "@/lib/onboarding/store";
import { saveProfile } from "@/lib/freeze/engine";
import { buildIdentityDocumentChecklist } from "@/lib/freeze/deliverables";
import { applyPrefillToProfile } from "@/lib/freeze/prefill";
import { freezeSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import { mergeFreezeProfile, recordProfileAuthorizations, type FreezeProfileInput } from "@/lib/freeze/profile";
import { getFreezeProfile } from "@/lib/freeze/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const consumerId = new URL(request.url).searchParams.get("consumerId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  // B3 (freeze audit, wave 3): the full profile (name, DOB,
  // address, email, phone, SSN last-4) returns only to the owning
  // session.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  return NextResponse.json({ profile: getFreezeProfile(consumerId) ?? null });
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
  if (typeof b.profile !== "object" || b.profile === null) return badRequest("profile is required.");
  // B3 (freeze audit, wave 3): PII binds to the owning session —
  // no session, no save, and no overwriting another consumer's
  // profile.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  const input = b.profile as Record<string, unknown>;
  const merged = mergeFreezeProfile(getFreezeProfile(b.consumerId), {
    ...(input as unknown as FreezeProfileInput),
    consumerId: b.consumerId,
  });
  if (!merged.ok) return badRequest(merged.reason);
  let profile = merged.profile;
  let reused: string[] = [];
  let skipped: { module3Name: string; reason: string }[] = [];
  let documentsReady: string[] | undefined;
  // Smart intake (F-S4-05): permissioned reuse from the onboarding
  // session. The session must belong to this consumer; a field is
  // copied only when the consumer permitted it.
  if (b.reuse !== undefined && b.reuse !== null) {
    const reuse = b.reuse as Record<string, unknown>;
    if (typeof reuse.sessionId !== "string" || reuse.sessionId.length === 0) {
      return badRequest("reuse.sessionId is required for smart intake reuse.");
    }
    const session = getSession(reuse.sessionId);
    if (!session) return badRequest(`No onboarding session exists with id "${reuse.sessionId}".`);
    if (session.consumerId !== b.consumerId) {
      return badRequest("The onboarding session does not belong to this consumer.");
    }
    const permissions =
      typeof reuse.permissions === "object" && reuse.permissions !== null
        ? (reuse.permissions as Record<string, boolean>)
        : {};
    const applied = applyPrefillToProfile({ profile, consumerId: b.consumerId, session, permissions });
    profile = applied.profile;
    reused = applied.reused;
    skipped = applied.skipped;
    documentsReady = session.profile.documents_ready;
  }
  const authorized = recordProfileAuthorizations(profile);
  profile = authorized.profile;
  try {
    saveProfile(profile);
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : String(err));
  }
  // The onboarding `documents_ready` handoff (I.9) prefills the
  // Module 6 identity-document checklist; rebuild it with the
  // handoff when a session was supplied.
  if (documentsReady !== undefined) {
    buildIdentityDocumentChecklist({ consumerId: b.consumerId, profile, documentsReady });
  }
  return NextResponse.json({
    profile,
    reused,
    skipped,
    authorizations: {
      prepare: authorized.prepare,
      submit: authorized.submit,
    },
  });
});
