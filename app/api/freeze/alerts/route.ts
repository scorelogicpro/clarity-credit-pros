/**
 * Fraud alerts API — Master Prompt Part IV Modules 4, 10.
 *
 * POST { consumerId, bureauId, type, confirmationNumber, source,
 *        identityTheftReportOnFile, placedAt? } → records a fraud
 * alert placed at a nationwide bureau, with evidence. An extended
 * alert (7 years) requires an identity theft report on file. A fraud
 * alert is never described as a security freeze. GET → stored alerts.
 */

import { NextResponse } from "next/server";
import { fraudAlertStatus, placeFraudAlert } from "@/lib/freeze/alerts";
import { freezeSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import { listFraudAlerts, saveFraudAlert } from "@/lib/freeze/store";
import type { FraudAlertType } from "@/lib/freeze/types";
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
  // owning session sees only its own consumer's alerts.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  return NextResponse.json({
    alerts: listFraudAlerts()
      .filter((a) => a.consumerId === consumerId)
      .map((a) => ({ ...a, computedStatus: fraudAlertStatus(a) })),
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
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.consumerId !== "string" || b.consumerId.length === 0) return badRequest("consumerId is required.");
  // Wave 3: an alert is recorded only for the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  if (typeof b.bureauId !== "string" || b.bureauId.length === 0) return badRequest("bureauId is required.");
  if (b.type !== "initial" && b.type !== "extended") return badRequest("type must be initial or extended.");
  if (typeof b.confirmationNumber !== "string" || b.confirmationNumber.length === 0) return badRequest("confirmationNumber is required — an alert is never claimed as placed without evidence.");
  if (typeof b.source !== "string" || b.source.length === 0) return badRequest("source is required.");
  const result = placeFraudAlert({
    consumerId: b.consumerId,
    bureauId: b.bureauId,
    type: b.type as FraudAlertType,
    confirmationNumber: b.confirmationNumber,
    source: b.source,
    identityTheftReportOnFile: b.identityTheftReportOnFile === true,
    placedAt: typeof b.placedAt === "string" ? b.placedAt : undefined,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.reason }, { status: 422 });
  }
  saveFraudAlert(result.alert);
  return NextResponse.json({ alert: result.alert });
});
