/**
 * Audit ingestion API — Master Prompt Part III §4.
 *
 * POST { consumerId, reports } → the §4 ingestion result: which bureau
 * each report belongs to, each report's date and masked report number,
 * page readability, and — when anything is missing or unreadable — the
 * PARTIAL label and the comparisons that could not be run, named.
 * No audit work runs here; this is the intake check before a run.
 */

import { NextResponse } from "next/server";
import { ingestReports } from "@/lib/audit/ingestion";
import type { ReportDocument } from "@/lib/audit/types";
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
  const { consumerId, reports } = (body ?? {}) as { consumerId?: unknown; reports?: unknown };
  if (typeof consumerId !== "string" || consumerId.length === 0) {
    return badRequest("consumerId is required.");
  }
  if (!Array.isArray(reports) || reports.length === 0) {
    return badRequest("reports must be a non-empty array of structured report documents.");
  }
  for (const [i, report] of reports.entries()) {
    const r = report as Partial<ReportDocument>;
    if (!r || typeof r.bureau !== "string" || typeof r.reportDate !== "string" || !Array.isArray(r.pages) || typeof r.content !== "object") {
      return badRequest(`reports[${i}] is not a valid report document (bureau, reportDate, pages, content are required).`);
    }
  }
  const result = ingestReports(reports as ReportDocument[]);
  if (result.problems.some((p) => p.includes("full Social Security number"))) {
    return NextResponse.json({ ...result, error: "A full Social Security number was supplied. Only the last four may be supplied." }, { status: 422 });
  }
  return NextResponse.json(result);
});
