/**
 * Identity Protection Mode API — Master Prompt Part IV Module 10.
 *
 * POST { consumerId, identityTheft, profile } → opens Identity
 * Protection Mode from the identity_theft flag, with the §7
 * identity-theft questions and the action plan. Opening is
 * idempotent: when an open mode already exists for the consumer, the
 * existing mode is returned instead of a fresh one. GET ?consumerId= →
 * the open mode for a consumer, if one exists. No block request is
 * drafted until the § 1681c-2 elements are in hand.
 */

import { NextResponse } from "next/server";
import { openModeForFlag } from "@/lib/freeze/engine";
import { updateIdentityTheftElements } from "@/lib/freeze/mode";
import { freezeRecordSessionRefusal, freezeSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import { getIdentityProtectionMode, listIdentityProtectionModes, saveIdentityProtectionMode } from "@/lib/freeze/store";
import type { FreezeConsumerProfile, IdentityTheftElementEvidence, IdentityTheftElements } from "@/lib/freeze/types";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const consumerId = new URL(request.url).searchParams.get("consumerId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  // Wave 3: the mode belongs to the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  return NextResponse.json({ mode: getIdentityProtectionMode(consumerId) ?? null });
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
  // Wave 3: the mode opens only for the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  if (typeof b.profile !== "object" || b.profile === null) return badRequest("profile is required.");
  const mode = openModeForFlag({
    consumerId: b.consumerId,
    identityTheft: b.identityTheft === true,
    profile: b.profile as FreezeConsumerProfile,
  });
  if (!mode) {
    return NextResponse.json({ mode: null, note: "Identity Protection Mode opens only from the identity_theft flag." });
  }
  return NextResponse.json({ mode });
});

/**
 * PATCH { consumerId, modeId, elements, evidence? } → records § 1681c-2
 * elements as evidence arrives. The block-request gate is recomputed.
 * An element counts as in hand only when its checkbox is set AND its
 * evidence reference is recorded; a tick without evidence is refused
 * (the element stays false) and named in the response note.
 */
export const PATCH = withJsonErrors(async function PATCH(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.modeId !== "string" || b.modeId.length === 0) return badRequest("modeId is required.");
  if (typeof b.elements !== "object" || b.elements === null) return badRequest("elements is required.");
  const evidence = (b.evidence ?? {}) as Record<string, unknown>;
  if (typeof evidence !== "object" || evidence === null || Array.isArray(evidence)) {
    return badRequest("evidence must be an object.");
  }
  for (const [key, value] of Object.entries(evidence)) {
    if (value !== null && typeof value !== "string") {
      return badRequest(`evidence.${key} must be a string reference or null.`);
    }
  }
  const mode = listIdentityProtectionModes().find((m) => m.id === b.modeId);
  if (!mode) return NextResponse.json({ error: `No Identity Protection Mode ${b.modeId}.` }, { status: 404 });
  // B6/B7 (freeze audit, wave 3): the mode is loaded first, then
  // its owning session is required — the PATCH carries no
  // consumerId of its own, so the stored mode is the authority on
  // who may change it.
  const refusal = freezeRecordSessionRefusal(sessionIdFromBody(b), mode.consumerId);
  if (refusal) return refusal;
  const updated = updateIdentityTheftElements(
    mode,
    b.elements as Partial<IdentityTheftElements>,
    evidence as Partial<IdentityTheftElementEvidence>,
  );
  saveIdentityProtectionMode(updated);
  const refused = (Object.keys(b.elements) as (keyof IdentityTheftElements)[]).filter(
    (k) => (b.elements as Partial<IdentityTheftElements>)[k] === true && updated.elements[k] === false,
  );
  return NextResponse.json({
    mode: updated,
    ...(refused.length > 0
      ? {
          note: `Evidence is required before an element counts as in hand — ${refused.join(", ")} still need${refused.length === 1 ? "s" : ""} an evidence reference.`,
        }
      : {}),
  });
});
