/**
 * Case view — Master Prompt Part VII.3.
 *
 * One consumer on one screen: journey position on both tracks,
 * account cards with the forensic record expanded, tracking log
 * with progress notes, every document and version, every mailing
 * and receipt, every freeze with its evidence, consent ledger,
 * message thread, activity log. Staff can view the consumer's
 * screen read-only.
 *
 * Identifiers are masked by default (I.7). Unmasking is a logged,
 * role-restricted action (VII.6) — and there is nothing to unmask
 * from the local store: full identifiers live only in the vault,
 * and the stores hold last-four values only. The unmask request is
 * still recorded, and the response says so plainly.
 */

import { listAudits } from "@/lib/audit/store";
import { assembleInput } from "@/lib/command-center/assemble";
import { buildDashboard } from "@/lib/command-center/orchestrator";
import { listNotifications } from "@/lib/command-center/store";
import { getActivityLog as documentsActivityLog } from "@/lib/documents/engine";
import { listDocuments, listTrackingLogs } from "@/lib/documents/store";
import { listFreezeConfirmations, listFreezeRequests, listFreezeSubmissions } from "@/lib/freeze/store";
import { maskSsnLastFour } from "@/lib/foundation/masking";
import { listSessions } from "@/lib/onboarding/store";
import { getActivityLog as freezeActivityLog } from "@/lib/freeze/engine";
import { requireCapability } from "./permissions";
import { getDocumentReview, getStaffActivityLog, logStaffActivity, logUnmask } from "./store";
import { listThread } from "./messages";
import type { CaseView, ConsumerScreenView, StaffMember } from "./types";

function trackAStage(consumerId: string): string {
  const session = listSessions().find((s) => s.consumerId === consumerId);
  const run = listAudits().find((r) => r.consumerId === consumerId);
  const docs = listDocuments().filter((d) => d.consumerId === consumerId);
  const mailed = docs.some((d) => d.trackingNumber);
  if (mailed) return "A9 — Mailing / tracking";
  if (docs.length > 0) return "A7 — Documents drafted";
  if (run) return "A4–A5 — Audit complete, account cards open";
  if (session?.completed) return "A1 — Onboarding complete";
  if (session) return `A1 — Onboarding at step "${session.currentStep}"`;
  return "A0 — Account created";
}

function trackBStage(consumerId: string): string {
  const requests = listFreezeRequests().filter((r) => r.consumerId === consumerId);
  if (requests.length === 0) return "B0 — No freeze work started";
  if (requests.some((r) => r.status === "FREEZE_CONFIRMED")) return "B — Freeze confirmed";
  return `B — Freeze work open (${requests.length} request(s))`;
}

export function buildCaseView(consumerId: string, staff: StaffMember): CaseView {
  requireCapability(staff.role, "view_case");
  const session = listSessions().find((s) => s.consumerId === consumerId);
  const run = listAudits().find((r) => r.consumerId === consumerId);
  const docs = listDocuments().filter((d) => d.consumerId === consumerId);
  const logs = listTrackingLogs().filter((l) => l.consumerId === consumerId);
  const requests = listFreezeRequests().filter((r) => r.consumerId === consumerId);
  const confirmations = listFreezeConfirmations().filter((c) => c.consumerId === consumerId);

  const profile = docs[0]?.consumer ?? null;
  // The audit engine keeps no separate activity log — the audit run
  // itself is the record. Documents and freeze activity logs are
  // hash-chained (Session 0); the staff log adds console actions.
  // S6-23: the entries themselves are returned, not only the count.
  const activityLog = [
    ...documentsActivityLog().filter((e) => e.consumerId === consumerId),
    ...freezeActivityLog().filter((e) => e.consumerId === consumerId),
    ...getStaffActivityLog().filter((e) => e.consumerId === consumerId),
  ]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((e) => ({
      id: e.id,
      actor: e.actor,
      action: e.action,
      sourceRecord: e.sourceRecord ?? "",
      targetRecord: e.targetRecord ?? "",
      detail: e.detail,
      createdAt: e.createdAt,
      hash: e.hash,
    }));
  const activityCount = activityLog.length;

  return {
    consumerId,
    legalName: profile?.legalName ?? session?.profile.goal_summary ?? "Unknown consumer",
    ssnLastFourMasked: profile ? maskSsnLastFour(profile.ssnLastFour) : "•••-••-••••",
    goal: session?.profile.goal_summary || session?.profile.goal_category || "unknown",
    targetTimeline: session?.profile.target_timeline || "unknown",
    trackAStage: trackAStage(consumerId),
    trackBStage: trackBStage(consumerId),
    // S6-16: per-card findings with field, reported value, class,
    // and exhibit reference — the forensic record expanded from the
    // stored audit run.
    accountCards: (run?.cards ?? []).map((c) => ({
      id: c.accountPermanentId,
      title: `${c.creditor} — ${c.accountType} — ending ${c.accountLastFour}`,
      group: c.group,
      findingCount: run?.findings.filter((f) => f.accountPermanentId === c.accountPermanentId).length ?? 0,
      findings: (run?.findings ?? [])
        .filter((f) => f.accountPermanentId === c.accountPermanentId)
        .map((f) => ({
          findingId: f.id,
          field: f.fieldName,
          reportedValue: f.reportedValue,
          class: f.class,
          exhibit: f.exhibit,
        })),
    })),
    // S6-17: progress notes (with timestamps) per tracking row.
    trackingRows: logs.flatMap((l) =>
      l.rows.map((r) => ({
        findingId: r.findingId,
        status: r.status,
        responseDeadline: r.responseDeadline,
        trackingNumber: r.trackingNumber,
        progressNotes: r.progressNotes.map((n) => ({ date: n.date, note: n.note })),
      })),
    ),
    documents: docs.map((d) => ({
      id: d.id,
      letter: d.letter,
      title: d.title,
      version: d.version,
      readiness: d.readiness,
      reviewState: getDocumentReview(d.id)?.state ?? "awaiting_review",
    })),
    // S6-19: the stored receipt where one exists (provider response
    // or manual-mailing confirmation, recorded at mailing time).
    mailings: docs
      .filter((d) => d.trackingNumber || d.mailDate)
      .map((d) => ({
        documentId: d.id,
        trackingNumber: d.trackingNumber,
        mailDate: d.mailDate,
        receipt: d.mailingReceipt
          ? {
              kind: d.mailingReceipt.kind,
              trackingNumber: d.mailingReceipt.trackingNumber,
              mailDate: d.mailingReceipt.mailDate,
              providerJobId: d.mailingReceipt.providerJobId,
              recordedAt: d.mailingReceipt.recordedAt,
              detail: d.mailingReceipt.detail,
            }
          : null,
      })),
    freezes: requests.map((r) => ({
      agencyId: r.agencyId,
      status: r.status,
      evidence: confirmations.find((c) => c.requestId === r.id)
        ? `Confirmed ${confirmations.find((c) => c.requestId === r.id)?.confirmedAt ?? ""} — source: ${confirmations.find((c) => c.requestId === r.id)?.evidence.source ?? "not recorded"}`
        : null,
    })),
    // The consent ledger itself (I.6 consumer_authorizations) is
    // schema-only until Supabase is connected; the recorded
    // authorizations below are the real stored rows that exist
    // locally: mailing authorizations and freeze-submission
    // authorization references (S6-21 — the freeze rows join
    // listFreezeSubmissions' authorization ids).
    consentRecords: [
      ...docs
        .filter((d) => d.mailingAuthorization)
        .map((d) => ({
          scope: "mailing_dispute_package",
          destination: d.mailingAuthorization!.destination,
          documentIds: d.mailingAuthorization!.documentList,
          recordedAt: d.mailingAuthorization!.date,
          authorizationId: d.mailingAuthorization!.id,
        })),
      ...listFreezeSubmissions()
        .filter((s) => s.consumerId === consumerId)
        .map((s) => ({
          scope: "freeze_submission",
          destination: s.destination,
          documentIds: s.documentIds,
          recordedAt: s.submittedAt,
          authorizationId: s.authorizationId || null,
        })),
    ],
    notifications: listNotifications(consumerId).map((n) => ({ id: n.id, event: n.event, createdAt: n.createdAt })),
    // S6-22: the consumer↔staff message thread (not the one-way
    // system notifications above).
    messageThread: listThread(consumerId),
    activityCount,
    activityLog,
    fullIdentifiersAvailable: false,
  };
}

/**
 * S6-24 (VII.3): "Staff can view the consumer's screen read-only."
 * The consumer's own Command Center rendering (Tier 6 grouped cards
 * + counts, next best action, track summaries, recent activity),
 * returned with no actions enabled. Staff cannot act from it: the
 * view carries `readOnly: true, actionsEnabled: false`, and there
 * is no staff action that takes a dashboard as input. When the
 * consumer has no records yet the dashboard is null and the note
 * says so — an empty screen, never an invented one.
 */
export function buildConsumerScreenView(consumerId: string, staff: StaffMember): ConsumerScreenView {
  requireCapability(staff.role, "view_case");
  const hasRecords =
    listSessions().some((s) => s.consumerId === consumerId) ||
    listAudits().some((r) => r.consumerId === consumerId) ||
    listDocuments().some((d) => d.consumerId === consumerId);
  if (!hasRecords) {
    return {
      consumerId,
      readOnly: true,
      actionsEnabled: false,
      note: "This consumer has no stored records yet, so there is no consumer screen to view.",
      dashboard: null,
    };
  }
  return {
    consumerId,
    readOnly: true,
    actionsEnabled: false,
    note: "Read-only view of the consumer's Command Center. No action can be taken from this view — staff actions run only from the staff console.",
    dashboard: buildDashboard(assembleInput(consumerId)),
  };
}

/**
 * Unmask request (VII.6). Logged and role-restricted. The local
 * store holds last-four values only — full identifiers live only in
 * the vault (I.7) — so the response returns the masked record and
 * states plainly that there is nothing further to unmask here.
 */
export function requestUnmask(consumerId: string, staff: StaffMember, reason: string): { masked: CaseView; note: string } {
  requireCapability(staff.role, "unmask");
  if (!reason || reason.trim().length === 0) {
    throw new Error("Unmasking requires a recorded reason.");
  }
  const at = new Date().toISOString();
  logUnmask({ consumerId, staffId: staff.id, reason: reason.trim(), at });
  logStaffActivity({
    consumerId,
    actor: staff.id,
    action: "unmask_requested",
    sourceRecord: consumerId,
    targetRecord: consumerId,
    detail: `Unmask requested by ${staff.name} (${staff.id}): ${reason.trim()}. Local store holds last-four values only; full identifiers are vault-only.`,
  });
  return {
    masked: buildCaseView(consumerId, staff),
    note: "Full identifiers are stored only in the vault (I.7). The local store holds last-four values only, so there is nothing further to unmask here.",
  };
}
