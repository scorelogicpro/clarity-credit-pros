/**
 * Freeze completion report as a PDF download — Master Prompt Part IV
 * Module 16 (Tier 5, F-S4-22).
 *
 * GET ?consumerId= → the stored completion report rendered as a real
 * PDF (`application/pdf`, Content-Disposition: attachment). The
 * report is generated and persisted by POST /api/freeze/report first
 * (the store holds the latest report for this consumer).
 */

import { NextResponse } from "next/server";
import { renderCompletionReportPdf } from "@/lib/freeze/report-pdf";
import { freezeSessionRefusal, sessionIdFromQuery } from "@/lib/freeze/session";
import { getLatestFreezeCompletionReport } from "@/lib/freeze/store";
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
  const report = getLatestFreezeCompletionReport(consumerId);
  if (!report) {
    // M3 (wave 5): the 404 never echoes the caller-supplied
    // consumer id — it confirms nothing about the id.
    return NextResponse.json(
      { error: "No completion report stored for this consumer. Generate it first via POST /api/freeze/report." },
      { status: 404 },
    );
  }
  const bytes = await renderCompletionReportPdf(report);
  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="freeze-completion-report-${consumerId}.pdf"`,
    },
  });
});
