/**
 * Freeze requests API — Master Prompt Part IV Module 6.
 *
 * POST { consumerId, agencyId, template, profile, assessmentId,
 *        consumerProvidedDestination? } → one individualized freeze
 * request. Refuses when the eligibility outcome permits no request
 * and no consumer-provided destination exists. GET → stored requests.
 */

import { NextResponse } from "next/server";
import { generateRequest } from "@/lib/freeze/engine";
import { validateSsnLastFour } from "@/lib/freeze/profile-form";
import { isConsentActive, listConsents } from "@/lib/foundation/consent";
import { isDemoConsumerId } from "@/lib/command-center/session-guard";
import { freezeSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import { responseStatePermitsTemplate } from "@/lib/freeze/response-state";
import { listFreezeRequests } from "@/lib/freeze/store";
import type { FreezeConsumerProfile, FreezeRequestTemplate } from "@/lib/freeze/types";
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
  // owning session sees only its own consumer's requests.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  return NextResponse.json({ requests: listFreezeRequests().filter((r) => r.consumerId === consumerId) });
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
  if (typeof b.agencyId !== "string" || b.agencyId.length === 0) return badRequest("agencyId is required.");
  if (typeof b.template !== "string" || b.template.length !== 1) return badRequest("template is required (A–L).");
  if (typeof b.assessmentId !== "string" || b.assessmentId.length === 0) return badRequest("assessmentId is required.");
  if (typeof b.profile !== "object" || b.profile === null) return badRequest("profile is required.");
  // B1 (freeze audit, wave 3): letters generate only for the
  // owning session's consumer. The B4 SSN validation below stays
  // in place — session binding does not weaken it.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  const profile = b.profile as FreezeConsumerProfile;
  // B4 (freeze audit): the direct API path used to pass the caller
  // profile straight through to the letter, so a full SSN was
  // printed verbatim and persisted. The profile carries the last
  // four only — a full SSN (nine digits, dashed, or five-plus
  // digits) is refused here with a plain-words 400, never printed
  // and never persisted. The same check runs again inside
  // generateRequest (defense-in-depth). The intake path already
  // enforces this; this closes the direct-API hole without
  // changing what the intake sends.
  const ssn = validateSsnLastFour(profile.ssnLastFour);
  if (!ssn.ok) return badRequest(ssn.reason);
  if (typeof profile.dateOfBirth !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(profile.dateOfBirth.trim())) {
    return badRequest("Date of birth must be in YYYY-MM-DD format.");
  }
  // B1 (freeze audit, wave 4): Module 3 consent is route-enforced,
  // not page-only. A letter is generated only when a recorded,
  // active prepare-authorized consent row exists in the shared
  // ledger (scope `security_freeze_correspondence`, recorded by
  // the profile route's recordProfileAuthorizations). The demo
  // consumer is exempt, like the session check above — its letters
  // are synthetic samples. This runs after the SSN/DOB checks so
  // a malformed profile is still refused as a 400 first.
  const template = b.template as FreezeRequestTemplate;
  if (!isDemoConsumerId(b.consumerId)) {
    const prepared = listConsents(b.consumerId, "security_freeze_correspondence").some((r) => isConsentActive(r));
    if (!prepared) {
      return NextResponse.json(
        {
          error:
            "No recorded authorization to prepare freeze correspondence exists for this consumer. Authorize preparing freeze correspondence first — the letter is not generated without it.",
        },
        { status: 403 },
      );
    }
  }
  // C12 (freeze audit, wave 4): lift/remove letters (I/J) are
  // offered only for a freeze that was actually placed — a
  // FREEZE_CONFIRMED request must exist for this consumer and
  // agency. Otherwise template J would assert removal of a freeze
  // that may never have been placed.
  if (template === "I" || template === "J") {
    const confirmed = listFreezeRequests().some(
      (r) => r.consumerId === b.consumerId && r.agencyId === b.agencyId && r.status === "FREEZE_CONFIRMED",
    );
    if (!confirmed) {
      return NextResponse.json(
        {
          error:
            "No confirmed freeze is recorded for this agency, so a lift or removal letter would ask about a freeze that may never have been placed. Record the freeze confirmation first — lift and removal letters are meaningful only once the freeze is placed and confirmed.",
        },
        { status: 422 },
      );
    }
  }
  // Item 14 (freeze audit §4 caveat, wave 4): reply letters B/C/F/G
  // are offered only for the recorded consumer-reported response
  // state. A template whose state was never recorded is refused —
  // the buttons act on what the consumer reported, and the report
  // is stored (POST /api/freeze/response-state), not just UI state.
  if (template === "B" || template === "C" || template === "F" || template === "G") {
    if (!responseStatePermitsTemplate(b.consumerId, b.agencyId, template)) {
      return NextResponse.json(
        {
          error:
            "No agency response matching this reply letter has been recorded for this agency. Record what the agency said back first — reply letters are written for the response the consumer reported.",
        },
        { status: 422 },
      );
    }
  }
  // C1 (freeze audit, wave 4): the confirmed-enclosure set travels
  // with the request. Only documents the consumer confirmed are
  // claimed in the letter; an absent list means none confirmed.
  const confirmedEnclosures = Array.isArray(b.confirmedEnclosures)
    ? (b.confirmedEnclosures as unknown[]).filter((v): v is string => typeof v === "string")
    : [];
  const result = generateRequest({
    consumerId: b.consumerId,
    agencyId: b.agencyId,
    template: b.template as FreezeRequestTemplate,
    profile,
    assessmentId: b.assessmentId,
    consumerProvidedDestination: typeof b.consumerProvidedDestination === "string" ? b.consumerProvidedDestination : undefined,
    confirmedEnclosures,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.reason, manualAction: result.manualAction }, { status: 422 });
  }
  return NextResponse.json({ request: result.request });
});
