/**
 * Assembler — Master Prompt I.11.
 *
 * Builds the Command Center input from the Session 0–4 stores. It
 * only READS stored state; it never invents a status, a date, a score,
 * or an outcome, and it never writes a dispute or freeze status (I.6
 * status isolation).
 *
 * The onboarding session is looked up by consumer id: the in-memory
 * onboarding store has no list function, so sessions are tracked here
 * by id when the Command Center learns of them (the seed route and
 * the onboarding session route both register the session id for the
 * consumer). When no session is registered, onboarding state is
 * reported as "not started".
 */

import { createHash } from "crypto";
import { listAudits } from "@/lib/audit/store";
import {
  getResponseAudit,
  listConfirmationSets,
  listDocuments,
  listTrackingLogs,
} from "@/lib/documents/store";
import type { TrackingLog } from "@/lib/documents/types";
import { ALL_AGENCIES } from "@/lib/freeze/agencies";
import { computeFreezeDashboard, type AgencyDashboardRow } from "@/lib/freeze/dashboard";
import {
  getFreezeConfirmationByRequest,
  listDisclosureRequests,
  listEligibilityAssessments,
  listFreezeComplaints,
  listFreezeConfirmations,
  listFreezeFollowups,
  listFreezeLifts,
  listFreezeRequests,
  listFraudAlerts,
  listFreezeSubmissions,
  listIdentityProtectionModes,
  listTrackBOffers,
} from "@/lib/freeze/store";
import { getSession, type OnboardingSession } from "@/lib/onboarding/store";
import { getMailReceived, logCommandCenterActivity, saveMailReceived } from "./store";
import type { OrchestratorInput } from "./orchestrator";
import type { MailReceivedRecord } from "./types";

/** Session ids registered for each consumer (in-memory, Session 5). */
const sessionsByConsumer = new Map<string, string>();

export function registerSession(consumerId: string, sessionId: string): void {
  sessionsByConsumer.set(consumerId, sessionId);
}

export function getRegisteredSession(consumerId: string): OnboardingSession | null {
  const sessionId = sessionsByConsumer.get(consumerId);
  if (!sessionId) return null;
  return getSession(sessionId) ?? null;
}

/** Build one agency dashboard row per agency in the Module 1 set. */
export function buildFreezeRows(consumerId: string): AgencyDashboardRow[] {
  const assessments = listEligibilityAssessments().filter((a) => a.consumerId === consumerId);
  const requests = listFreezeRequests().filter((r) => r.consumerId === consumerId);
  const submissions = listFreezeSubmissions().filter((s) => s.consumerId === consumerId);
  const disclosures = listDisclosureRequests().filter((d) => d.consumerId === consumerId);
  return ALL_AGENCIES.map((agency) => {
    const assessment = assessments.find((a) => a.agencyId === agency.id);
    const request = [...requests]
      .filter((r) => r.agencyId === agency.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const confirmation = request ? getFreezeConfirmationByRequest(request.id) : undefined;
    const submission = request
      ? [...submissions]
          .filter((s) => s.requestId === request.id)
          .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))[0]
      : undefined;
    const disclosure = [...disclosures]
      .filter((d) => d.agencyId === agency.id)
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))[0];
    return {
      agencyId: agency.id,
      agencyName: agency.legalName,
      parentCompany: agency.parentCompany,
      eligibilityOutcome: assessment?.outcome ?? null,
      status: request?.status ?? "NOT_STARTED",
      submittedAt: submission?.submittedAt ?? null,
      confirmedAt: confirmation?.confirmedAt ?? null,
      confirmationNumber: confirmation?.evidence.confirmationNumber ?? null,
      nextAction: request
        ? `Freeze request ${request.status.toLowerCase().replace(/_/g, " ")}.`
        : "No freeze request yet.",
      coverageStatus: agency.coverageStatus,
      disclosureStatus: disclosure?.status ?? "not-requested",
    };
  });
}

/**
 * Response audits carry no consumer id of their own. Scope them
 * through this consumer's tracking logs: recordResponse writes a
 * dated progress note naming the audit id on the row it audited.
 */
export function responseAuditsForConsumer(consumerId: string, logs: TrackingLog[]) {
  const ids = new Set<string>();
  for (const log of logs.filter((l) => l.consumerId === consumerId)) {
    for (const row of log.rows) {
      for (const note of row.progressNotes) {
        const m = /Response audit (\S+):/.exec(note.note);
        if (m) ids.add(m[1]);
      }
    }
  }
  return [...ids]
    .map((id) => getResponseAudit(id))
    .filter((a): a is NonNullable<typeof a> => Boolean(a));
}

/**
 * The owning session for one request (defect 6, 2026-11-21): the
 * session id the caller already verified (the dashboard route's
 * ownsConsumerSession check) is the session for this consumer —
 * never the registration map alone. The map is only ever written
 * by the fixtures/seed path, so a real consumer's session was
 * never registered and assembleInput fell back to null: the
 * dashboard then reported "0 of 3 reports" and "Audit: Not
 * started" for a consumer who had just uploaded. A session id
 * for another consumer, or an unknown id, yields null here and
 * the registered session is the fallback.
 */
function ownedSession(consumerId: string, sessionId?: string): OnboardingSession | null {
  if (!sessionId) return null;
  const session = getSession(sessionId);
  return session && session.consumerId === consumerId ? session : null;
}

export function assembleInput(consumerId: string, now?: Date, sessionId?: string): OrchestratorInput {
  const session = ownedSession(consumerId, sessionId) ?? getRegisteredSession(consumerId);
  const trackingLogs = listTrackingLogs().filter((l) => l.consumerId === consumerId);
  return {
    consumerId,
    session,
    audits: listAudits().filter((a) => a.consumerId === consumerId),
    confirmationSets: listConfirmationSets().filter((s) => s.consumerId === consumerId),
    documents: listDocuments().filter((d) => d.consumerId === consumerId),
    trackingLogs,
    responseAudits: responseAuditsForConsumer(consumerId, trackingLogs),
    freezeRows: buildFreezeRows(consumerId),
    freezeRequests: listFreezeRequests().filter((r) => r.consumerId === consumerId),
    freezeConfirmations: listFreezeConfirmations().filter((c) => c.consumerId === consumerId),
    freezeFollowups: listFreezeFollowups().filter((f) => f.consumerId === consumerId),
    fraudAlerts: listFraudAlerts().filter((a) => a.consumerId === consumerId),
    identityProtectionModes: listIdentityProtectionModes().filter((m) => m.consumerId === consumerId),
    freezeComplaints: listFreezeComplaints().filter((c) => c.consumerId === consumerId),
    freezeLifts: listFreezeLifts().filter((l) => l.consumerId === consumerId),
    trackBOffers: listTrackBOffers().filter((o) => o.consumerId === consumerId),
    now,
  };
}

/** Protection counts, for callers that only need the Module 13 numbers. */
export function protectionCounts(consumerId: string) {
  return computeFreezeDashboard({ rows: buildFreezeRows(consumerId) });
}

/**
 * Record that mail arrived (VI.5 state 2): the consumer tells the
 * Command Center a response or letter came in the mail, and the next
 * best action becomes uploading it. The record is resolved when a
 * response is recorded for the consumer afterwards, or when the
 * consumer marks it uploaded on the Command Center.
 */
export function recordMailReceived(input: {
  consumerId: string;
  bureau?: string | null;
  description?: string;
}): MailReceivedRecord {
  const record: MailReceivedRecord = {
    id: `mail_${createHash("sha256").update(`${input.consumerId}:${Date.now()}:${Math.random()}`).digest("hex").slice(0, 16)}`,
    consumerId: input.consumerId,
    bureau: input.bureau ?? null,
    description: input.description ?? "Response or letter received in the mail.",
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    resolvedBy: null,
  };
  saveMailReceived(record);
  logCommandCenterActivity({
    consumerId: input.consumerId,
    actor: "consumer",
    action: "mail_received_recorded",
    sourceRecord: `consumer:${input.consumerId}`,
    targetRecord: record.id,
    detail: `Mail received recorded${record.bureau ? ` from ${record.bureau}` : ""}. Next best action is now uploading it.`,
  });
  return record;
}

export function resolveMailReceived(id: string): MailReceivedRecord | null {
  const record = getMailReceived(id);
  if (!record || record.resolvedAt) return record ?? null;
  const resolved: MailReceivedRecord = {
    ...record,
    resolvedAt: new Date().toISOString(),
    resolvedBy: "consumer",
  };
  saveMailReceived(resolved);
  logCommandCenterActivity({
    consumerId: record.consumerId,
    actor: "consumer",
    action: "mail_received_resolved",
    sourceRecord: id,
    targetRecord: id,
    detail: "Mail-received marker resolved by the consumer (response uploaded).",
  });
  return resolved;
}
