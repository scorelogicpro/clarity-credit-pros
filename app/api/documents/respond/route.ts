/**
 * Response API — Master Prompt Part III §12.
 *
 * POST { auditRunId, response, receivedByDeadline,
 *        writtenResultsWithReport, evidenceConsidered,
 *        stillReportedUnchanged, newlyReported?,
 *        remainingInaccuracies?, previouslyDeleted?,
 *        responseValues?, identityTheftBlockSubmitted? } → audits
 * the response against the original dispute (the eight §12
 * checks), updates every covered finding's tracking row, and
 * proposes the next escalation step per finding where one applies.
 * Steps 5–6 (newly reported / remaining inaccuracies) are COMPUTED
 * from `responseValues` — the response's updated report values
 * compared against the stored findings — when the caller supplies
 * them; caller-supplied lists are used only when no response
 * document is given.
 */

import { NextResponse } from "next/server";
import { getAudit } from "@/lib/audit/store";
import { recordResponse } from "@/lib/documents/engine";
import type { BureauResponse } from "@/lib/documents/types";
import { sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { checkRateLimit } from "@/lib/http/rate-limit";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const POST = withJsonErrors(async function POST(request: Request) {
  // FA-006: recording a bureau response mutates tracking rows, so
  // the route is rate-limited before any work is done.
  const limited = checkRateLimit(request, "sensitiveWrite");
  if (limited) return limited;
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const {
    auditRunId,
    sessionId,
    response,
    receivedByDeadline,
    writtenResultsWithReport,
    evidenceConsidered,
    stillReportedUnchanged,
    newlyReported,
    remainingInaccuracies,
    previouslyDeleted,
    responseValues,
    identityTheftBlockSubmitted,
  } = (body ?? {}) as {
    auditRunId?: unknown;
    sessionId?: unknown;
    response?: unknown;
    receivedByDeadline?: unknown;
    writtenResultsWithReport?: unknown;
    evidenceConsidered?: unknown;
    stillReportedUnchanged?: unknown;
    newlyReported?: unknown;
    remainingInaccuracies?: unknown;
    previouslyDeleted?: unknown;
    responseValues?: unknown;
    identityTheftBlockSubmitted?: unknown;
  };
  if (typeof auditRunId !== "string" || auditRunId.length === 0) return badRequest("auditRunId is required.");
  if (typeof response !== "object" || response === null) return badRequest("response is required.");
  const run = getAudit(auditRunId);
  if (!run) return NextResponse.json({ error: `No audit run ${auditRunId}.` }, { status: 404 });
  // FA-003: recording a bureau response mutates tracking rows for
  // a stored run, so it needs the run owner's session. The demo
  // consumer's runs stay recordable without a session
  // (sessionOwnsRecord's exact-match demo allowance, synthetic
  // data only).
  if (!sessionOwnsRecord(typeof sessionId === "string" ? sessionId : "", run.consumerId)) {
    return sessionRefusedResponse();
  }
  const resp = response as BureauResponse;
  if (!Array.isArray(resp.findingIds) || resp.findingIds.length === 0) return badRequest("response.findingIds must list the disputed findings the response covers.");
  const findings = run.findings.filter((f) => resp.findingIds.includes(f.id));
  if (findings.length === 0) return badRequest("None of the response's findingIds match this audit run.");
  const row = { auditId: run.id, findingId: findings[0].id, accountName: "", accountLastFour: "", bureau: findings[0].bureau, type: "", lastDateOfActivity: null, furnisherAddress: null, status: "Dispute Sent" as const, dateSent: null, deliveryMethod: null, trackingNumber: null, dateReceived: null, responseDeadline: null, responseDeadlineBasis: null, disputeRound: 1, progressNotes: [] };
  try {
    const suppliedNewly = Array.isArray(newlyReported) ? (newlyReported as string[]) : [];
    const suppliedRemaining = Array.isArray(remainingInaccuracies) ? (remainingInaccuracies as string[]) : [];
    const result = recordResponse({
      response: resp,
      findings,
      trackingRow: row,
      receivedByDeadline: receivedByDeadline === true,
      writtenResultsWithReport: writtenResultsWithReport === true,
      evidenceConsidered: evidenceConsidered === true,
      stillReportedUnchanged: stillReportedUnchanged === true,
      // S3-13: caller lists are passed only when the caller
      // actually supplied them. Empty arrays would suppress the
      // computed diff, so they are left undefined and the audit
      // computes steps 5–6 from responseValues instead.
      newlyReported: suppliedNewly.length > 0 ? suppliedNewly : undefined,
      remainingInaccuracies: suppliedRemaining.length > 0 ? suppliedRemaining : undefined,
      responseValues: (responseValues ?? undefined) as Record<string, { reportedValue?: string; status?: string; dofd?: string }> | undefined,
      previouslyDeleted: previouslyDeleted === true,
      identityTheftBlockSubmitted: identityTheftBlockSubmitted === true,
      consumerId: run.consumerId,
    });
    return NextResponse.json({ audit: result.audit, escalations: result.escalations, trackingLogId: result.trackingLog?.id ?? null });
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : String(err));
  }
});
