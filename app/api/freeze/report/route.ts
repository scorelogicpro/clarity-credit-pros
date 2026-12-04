/**
 * Freeze completion report API — Master Prompt Part IV Module 16.
 *
 * GET ?consumerId= → the latest stored completion report (or
 * null when none has been generated yet), with the dashboard
 * counts for the consumer's rows. The GET is read-only (wave 5,
 * audit C16): it never builds or persists a report.
 *
 * POST { consumerId } → builds the completion report from the
 * stored freeze requests and assessments, persists it to
 * `freeze_completion_reports` (F-S4-23), and returns it with the
 * counts. Generation is an explicit action, not a side effect of
 * reading. Identifies each agency separately; never states that
 * all databases are frozen while any is unconfirmed.
 */

import { NextResponse } from "next/server";
import { buildFreezeRows } from "@/lib/command-center/assemble";
import { buildCompletionReport } from "@/lib/freeze/report";
import { computeFreezeDashboard } from "@/lib/freeze/dashboard";
import { freezeSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import { getLatestFreezeCompletionReport, saveFreezeCompletionReport } from "@/lib/freeze/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const consumerId = new URL(request.url).searchParams.get("consumerId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  // Wave 3: the completion report belongs to the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  // Read-only: a GET never generates or persists a report.
  const rows = buildFreezeRows(consumerId);
  return NextResponse.json({
    report: getLatestFreezeCompletionReport(consumerId) ?? null,
    counts: computeFreezeDashboard({ rows }),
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
  // Wave 3: the completion report belongs to the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  const consumerId = b.consumerId;
  const rows = buildFreezeRows(consumerId);
  const report = buildCompletionReport({ consumerId, rows });
  saveFreezeCompletionReport(report);
  return NextResponse.json({ report, counts: computeFreezeDashboard({ rows }) });
});
