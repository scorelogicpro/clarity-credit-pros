/**
 * Tracking log API — Master Prompt Part III §12.
 *
 * GET ?auditRunId=<id> → the tracking log with its Summary of
 * Progress (total · corrected/deleted · pending · still inaccurate ·
 * past deadline with no response).
 * GET ?consumerId=<id> → every tracking log for the consumer, with
 * a Summary of Progress per log (F-S5-03: Tracking as its own view).
 * POST { auditRunId, findingId, ...update } → change a row's status,
 * add a dated note, recalculate deadlines. Delivery dates are the
 * receipt dates the response deadline is computed from.
 *
 * Session ownership (D-S1, P0-1b): the session id is the ownership
 * check, the same mechanism as the document download route
 * (doc.consumerId !== session.consumerId → 403). A request without
 * its owning session is refused with 403 and sees or changes
 * nothing — a bare consumerId or auditRunId alone no longer opens
 * anyone's tracking log. The auditRunId form checks the stored
 * log's consumer against the session. A demo log (synthetic data
 * only) is allowed without a session.
 */

import { NextResponse } from "next/server";
import { ownsConsumerSession, sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { listDocuments, listTrackingLogs, saveDocument, saveTrackingLog } from "@/lib/documents/store";
import { refreshLetterStreamTracking } from "@/lib/documents/mailing";
import { summaryOfProgress, updateTrackingRow } from "@/lib/documents/tracking";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const consumerId = params.get("consumerId");
  if (consumerId) {
    if (!ownsConsumerSession(params.get("sessionId") ?? "", consumerId)) return sessionRefusedResponse();
    // LetterStream letters get their USPS tracking number once printed
    // and mailed; check (throttled to every 4 hours per letter).
    await refreshLetterStreamTracking(
      listDocuments().filter((d) => d.consumerId === consumerId && d.letterStream && !d.trackingNumber),
      saveDocument,
    ).catch(() => []);
    const logs = listTrackingLogs().filter((l) => l.consumerId === consumerId);
    return NextResponse.json({
      logs: logs.map((log) => ({ log, summary: summaryOfProgress(log) })),
    });
  }
  const auditRunId = params.get("auditRunId");
  if (!auditRunId) return badRequest("auditRunId or consumerId is required.");
  const log = listTrackingLogs().find((l) => l.auditRunId === auditRunId);
  if (!log) return NextResponse.json({ error: `No tracking log for audit run ${auditRunId}.` }, { status: 404 });
  // Demo allowance: a demo log (synthetic data only) is readable
  // without a session; a real log needs its owning session.
  if (!sessionOwnsRecord(params.get("sessionId") ?? "", log.consumerId)) return sessionRefusedResponse();
  return NextResponse.json({ log, summary: summaryOfProgress(log) });
});

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const { auditRunId, findingId, status, dateSent, deliveryMethod, trackingNumber, dateReceived, afterFreeAnnualReport, additionalInfoSupplied, note, disputeRound, sessionId } = (body ?? {}) as {
    auditRunId?: unknown;
    findingId?: unknown;
    status?: unknown;
    dateSent?: unknown;
    deliveryMethod?: unknown;
    trackingNumber?: unknown;
    dateReceived?: unknown;
    afterFreeAnnualReport?: unknown;
    additionalInfoSupplied?: unknown;
    note?: unknown;
    disputeRound?: unknown;
    sessionId?: unknown;
  };
  if (typeof auditRunId !== "string" || auditRunId.length === 0) return badRequest("auditRunId is required.");
  if (typeof findingId !== "string" || findingId.length === 0) return badRequest("findingId is required.");
  if (typeof note !== "string" || note.length === 0) return badRequest("note is required.");
  // The stored log's consumer must own the session — a bare
  // auditRunId alone no longer changes anyone's tracking row. A
  // demo log (synthetic data only) is changeable without a session.
  const log = listTrackingLogs().find((l) => l.auditRunId === auditRunId);
  if (!log) return NextResponse.json({ error: `No tracking log for audit run ${auditRunId}.` }, { status: 404 });
  if (!sessionOwnsRecord(typeof sessionId === "string" ? sessionId : "", log.consumerId)) return sessionRefusedResponse();
  const validStatuses = ["Not Started", "Dispute Sent", "Response Received", "Corrected-Deleted", "Still Pending"];
  if (status !== undefined && !validStatuses.includes(status as string)) return badRequest(`status must be one of: ${validStatuses.join(" / ")}.`);
  const updated = updateTrackingRow(log, findingId as string, {
    status: status as never,
    dateSent: typeof dateSent === "string" ? dateSent : undefined,
    deliveryMethod: typeof deliveryMethod === "string" ? deliveryMethod : undefined,
    trackingNumber: typeof trackingNumber === "string" ? trackingNumber : undefined,
    dateReceived: typeof dateReceived === "string" ? dateReceived : undefined,
    afterFreeAnnualReport: afterFreeAnnualReport === true,
    additionalInfoSupplied: additionalInfoSupplied === true,
    note,
    disputeRound: typeof disputeRound === "number" ? disputeRound : undefined,
  });
  saveTrackingLog(updated);
  return NextResponse.json({ log: updated, summary: summaryOfProgress(updated) });
});
