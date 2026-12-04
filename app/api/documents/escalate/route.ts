/**
 * Escalation documents — Master Prompt Part III §12 ladder (S3-07/09/10/15).
 *
 * POST { auditRunId, confirmationSetId, profile, approvals,
 *        desiredResolution, confirmedHarm?, trackingLogId?,
 *        responseAuditId?, bureau?, newEvidence? } →
 * { complaints, verificationRequest, existing, skipped,
 *   escalationStrategy }.
 *
 * Docs F (CFPB) and K (State AG / other regulator) are generated
 * ONLY for the companies the consumer approved in `approvals` —
 * nothing is generated because an internal reminder expired — one
 * per company per matter. Doc J (verification-procedure request)
 * is generated from a response audit: its unaddressed issues plus
 * any new evidence. The response includes the consolidated
 * Escalation Strategy (Deliverable I, §14 I).
 */

import { NextResponse } from "next/server";
import { getAudit } from "@/lib/audit/store";
import { openTrackingLogForAudit } from "@/lib/documents/engine";
import { buildEscalationStrategy, draftComplaintDocuments, draftVerificationRequest, type ComplaintApproval } from "@/lib/documents/escalation";
import { getConfirmationSet, getResponseAudit, listEscalations, listTrackingLogs } from "@/lib/documents/store";
import type { ConsumerProfile } from "@/lib/documents/types";
import { sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { checkRateLimit } from "@/lib/http/rate-limit";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const POST = withJsonErrors(async function POST(request: Request) {
  // FA-006: escalation drafting is model-backed compute on a stored
  // audit, so the route is rate-limited before any work is done.
  const limited = checkRateLimit(request, "sensitiveWrite");
  if (limited) return limited;
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const { auditRunId, confirmationSetId, profile, sessionId, approvals, desiredResolution, confirmedHarm, responseAuditId, bureau, newEvidence } = (body ?? {}) as {
    auditRunId?: unknown;
    confirmationSetId?: unknown;
    profile?: unknown;
    sessionId?: unknown;
    approvals?: unknown;
    desiredResolution?: unknown;
    confirmedHarm?: unknown;
    responseAuditId?: unknown;
    bureau?: unknown;
    newEvidence?: unknown;
  };
  if (typeof auditRunId !== "string" || auditRunId.length === 0) return badRequest("auditRunId is required.");
  if (typeof confirmationSetId !== "string" || confirmationSetId.length === 0) return badRequest("confirmationSetId is required.");
  if (typeof profile !== "object" || profile === null) return badRequest("profile is required.");
  const run = getAudit(auditRunId);
  if (!run) return NextResponse.json({ error: `No audit run ${auditRunId}.` }, { status: 404 });
  const set = getConfirmationSet(confirmationSetId);
  if (!set) return NextResponse.json({ error: `No confirmation set ${confirmationSetId}.` }, { status: 404 });
  // FA-003: escalation drafts CFPB / State-AG complaints for a
  // stored run, so it needs the run owner's session. The demo
  // consumer's runs stay escalatable without a session
  // (sessionOwnsRecord's exact-match demo allowance, synthetic
  // data only).
  if (!sessionOwnsRecord(typeof sessionId === "string" ? sessionId : "", run.consumerId)) {
    return sessionRefusedResponse();
  }
  if (!Array.isArray(approvals)) return badRequest("approvals must be an array of { type: \"F\" | \"K\", companyName, regulatorName? }.");
  for (const a of approvals as Record<string, unknown>[]) {
    if (typeof a !== "object" || a === null || (a.type !== "F" && a.type !== "K") || typeof a.companyName !== "string" || a.companyName.trim().length === 0) {
      return badRequest("Each approval needs type \"F\" or \"K\" and a companyName.");
    }
    if (a.type === "K" && a.regulatorName !== undefined && typeof a.regulatorName !== "string") {
      return badRequest("regulatorName must be a string when supplied.");
    }
  }
  if (typeof desiredResolution !== "string" || desiredResolution.trim().length === 0) {
    return badRequest("desiredResolution is required.");
  }
  const trackingLog = listTrackingLogs().find((l) => l.auditRunId === run.id) ?? openTrackingLogForAudit(run, run.consumerId);
  const complaints = draftComplaintDocuments({
    run,
    confirmationSetId: set.id,
    profile: profile as ConsumerProfile,
    approvals: approvals as ComplaintApproval[],
    trackingLog,
    desiredResolution: desiredResolution.trim(),
    confirmedHarm: typeof confirmedHarm === "string" ? confirmedHarm : null,
  });
  let verificationRequest: { id: string; letter: string; readiness: string } | null = null;
  if (typeof responseAuditId === "string" && responseAuditId.length > 0) {
    const audit = getResponseAudit(responseAuditId);
    if (!audit) return NextResponse.json({ error: `No response audit ${responseAuditId}.` }, { status: 404 });
    if (typeof bureau !== "string" || !["Experian", "Equifax", "TransUnion"].includes(bureau)) {
      return badRequest("bureau must be Experian, Equifax, or TransUnion when drafting a verification request.");
    }
    const doc = draftVerificationRequest({
      run,
      confirmationSetId: set.id,
      profile: profile as ConsumerProfile,
      audit,
      bureau: bureau as "Experian" | "Equifax" | "TransUnion",
      newEvidence: typeof newEvidence === "string" ? newEvidence : null,
    });
    if (doc) verificationRequest = { id: doc.id, letter: doc.letter, readiness: doc.readiness };
  }
  const escalationStrategy = buildEscalationStrategy({
    run,
    trackingLog,
    escalations: listEscalations(),
  });
  return NextResponse.json({
    complaints: complaints.documents.map((d) => ({ id: d.id, letter: d.letter, company: d.recipientName, readiness: d.readiness, qualityGate: d.qualityGate })),
    existing: complaints.existing.map((d) => ({ id: d.id, letter: d.letter, company: d.recipientName })),
    skipped: complaints.skipped,
    verificationRequest,
    escalationStrategy,
  });
});
