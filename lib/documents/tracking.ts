/**
 * Tracking log — Master Prompt Part III §12; VI.6, VI.7.
 *
 * One row per item per bureau. Status is exactly one of: Not
 * Started / Dispute Sent / Response Received / Corrected-Deleted /
 * Still Pending. Every update changes the status, adds a dated
 * progress note, recalculates deadlines, and reprints the full table
 * with a Summary of Progress. The log stays open for the life of the
 * engagement.
 *
 * Deadlines (test 10): the reinvestigation period runs from the
 * bureau's receipt date. § 1681i(a)(1): 30 days, extendable to 45
 * days when the consumer supplies additional relevant information
 * during the 30 days. § 1681j(a)(3): a dispute filed after a free
 * annual report carries a 45-day period. The log recalculates the
 * response deadline from the recorded receipt date and applies the
 * 45-day period where it applies — never from an assumed date, and
 * never as an invented deadline.
 */

import { createHash } from "crypto";
import type { AuditRun, Finding } from "@/lib/audit/types";
import type { DisputeDocument, TrackingLog, TrackingRow } from "./types";

export interface DeadlineInput {
  /** ISO date the bureau received the dispute (delivery date). */
  receiptDate: string;
  /** Dispute filed after a free annual report (§ 1681j(a)(3)). */
  afterFreeAnnualReport?: boolean;
  /** Consumer supplied additional relevant information during the
   *  30-day period (§ 1681i(a)(1)). */
  additionalInfoSupplied?: boolean;
}

/** Compute the response deadline from the recorded receipt date. */
export function computeResponseDeadline(input: DeadlineInput): { deadline: string; basis: string; days: 30 | 45 } {
  const receipt = new Date(input.receiptDate + "T00:00:00Z");
  const applies45 = Boolean(input.afterFreeAnnualReport || input.additionalInfoSupplied);
  const days: 30 | 45 = applies45 ? 45 : 30;
  const deadline = new Date(receipt);
  deadline.setUTCDate(deadline.getUTCDate() + days);
  const basis = input.afterFreeAnnualReport
    ? "45 days from receipt — dispute filed after a free annual report, 15 U.S.C. § 1681j(a)(3)"
    : input.additionalInfoSupplied
      ? "45 days from receipt — additional relevant information supplied during the 30-day period, 15 U.S.C. § 1681i(a)(1)"
      : "30 days from receipt, 15 U.S.C. § 1681i(a)(1)";
  return { deadline: deadline.toISOString().slice(0, 10), basis, days };
}

/** Add business days (Mon–Fri), for the 5-business-day duties:
 *  furnisher notice (§ 1681i(a)(2)) and written results after
 *  completion (§ 1681i(a)(6)). */
export function addBusinessDays(startIso: string, days: number): string {
  const d = new Date(startIso + "T00:00:00Z");
  let added = 0;
  while (added < days) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) added += 1;
  }
  return d.toISOString().slice(0, 10);
}

function itemTypeFor(finding: Finding): string {
  if (finding.section === "6.5") return "inquiry";
  if (finding.section === "6.6") return "public record";
  if (finding.section === "6.1") return "personal information";
  if (/charge-?off/i.test(finding.detail) || /charge-?off/i.test(finding.fieldName)) return "charge-off";
  if (/collection/i.test(finding.detail)) return "collection";
  if (/late/i.test(finding.detail)) return "late payment";
  return "derogatory remark";
}

/** Open the tracking log for an audit run: every item "Not Started"
 *  (§13 step 6). `furnisherAddresses` carries the confirmed dispute
 *  address for findings a Doc G was drafted for (finding id →
 *  address) — a row for a furnisher dispute shows the address the
 *  letter went to; every other row keeps null. */
export function openTrackingLog(run: AuditRun, consumerId: string, furnisherAddresses?: Map<string, string>): TrackingLog {
  const rows: TrackingRow[] = run.findings.map((finding) => {
    const account = run.accounts.find((a) => a.permanentId === finding.accountPermanentId);
    return {
      auditId: run.id,
      findingId: finding.id,
      accountName: account?.creditor ?? "Personal information",
      accountLastFour: account?.accountLastFour ?? null,
      bureau: finding.bureau,
      type: itemTypeFor(finding),
      lastDateOfActivity: account?.input.dateOfLastPayment ?? null,
      furnisherAddress: furnisherAddresses?.get(finding.id) ?? null,
      status: "Not Started",
      dateSent: null,
      deliveryMethod: null,
      trackingNumber: null,
      dateReceived: null,
      responseDeadline: null,
      responseDeadlineBasis: null,
      disputeRound: 1,
      progressNotes: [{ date: new Date().toISOString().slice(0, 10), note: "Tracking opened. Item not started." }],
    };
  });
  const now = new Date().toISOString();
  return {
    id: `track-${createHash("sha256").update(`${run.id}:${now}`).digest("hex").slice(0, 12)}`,
    auditRunId: run.id,
    consumerId,
    rows,
    createdAt: now,
    updatedAt: now,
  };
}

export interface TrackingUpdate {
  status?: TrackingRow["status"];
  dateSent?: string | null;
  deliveryMethod?: string | null;
  trackingNumber?: string | null;
  /** Date the bureau received the dispute — the receipt date the
   *  response deadline is calculated from. */
  dateReceived?: string | null;
  afterFreeAnnualReport?: boolean;
  additionalInfoSupplied?: boolean;
  note: string;
  disputeRound?: number;
}

/** Update one row: change the status, add a dated note, recalculate
 *  deadlines. A corrected/deleted outcome is recorded only from
 *  response evidence (the response audit), never from time passing. */
export function updateTrackingRow(log: TrackingLog, findingId: string, update: TrackingUpdate): TrackingLog {
  const rows = log.rows.map((row) => {
    if (row.findingId !== findingId) return row;
    const next: TrackingRow = {
      ...row,
      status: update.status ?? row.status,
      dateSent: update.dateSent !== undefined ? update.dateSent : row.dateSent,
      deliveryMethod: update.deliveryMethod !== undefined ? update.deliveryMethod : row.deliveryMethod,
      trackingNumber: update.trackingNumber !== undefined ? update.trackingNumber : row.trackingNumber,
      dateReceived: update.dateReceived !== undefined ? update.dateReceived : row.dateReceived,
      disputeRound: update.disputeRound ?? row.disputeRound,
      progressNotes: [...row.progressNotes, { date: new Date().toISOString().slice(0, 10), note: update.note }],
    };
    if (update.dateReceived) {
      const { deadline, basis } = computeResponseDeadline({
        receiptDate: update.dateReceived,
        afterFreeAnnualReport: update.afterFreeAnnualReport,
        additionalInfoSupplied: update.additionalInfoSupplied,
      });
      next.responseDeadline = deadline;
      next.responseDeadlineBasis = basis;
    }
    return next;
  });
  return { ...log, rows, updatedAt: new Date().toISOString() };
}

/** Mark a document's items as sent, from the mailing evidence. */
export function markDocumentSent(
  log: TrackingLog,
  doc: DisputeDocument,
  mailDate: string,
  mailClass: "first-class" | "certified" = "certified",
): TrackingLog {
  let next = log;
  const method = mailClass === "first-class" ? "USPS First-Class Mail" : "USPS Certified Mail, Return Receipt Requested";
  for (const findingId of doc.findingIds) {
    next = updateTrackingRow(next, findingId, {
      status: "Dispute Sent",
      dateSent: mailDate,
      deliveryMethod: method,
      trackingNumber: doc.trackingNumber,
      note:
        mailClass === "first-class"
          ? "Dispute sent by USPS First-Class Mail. No tracking number — first class has no tracking."
          : `Dispute sent by USPS Certified Mail, Return Receipt Requested. Tracking ${doc.trackingNumber ?? "not recorded"}.`,
    });
  }
  return next;
}

/** Summary of Progress (§12): total · corrected/deleted · pending ·
 *  still inaccurate · past deadline with no response
 *  (escalation-ready). */
export function summaryOfProgress(log: TrackingLog, todayIso: string = new Date().toISOString().slice(0, 10)): {
  total: number;
  correctedDeleted: number;
  pending: number;
  stillInaccurate: number;
  pastDeadlineNoResponse: string[];
} {
  const correctedDeleted = log.rows.filter((r) => r.status === "Corrected-Deleted").length;
  const pending = log.rows.filter((r) => r.status === "Dispute Sent" || r.status === "Response Received").length;
  const stillInaccurate = log.rows.filter((r) => r.status === "Still Pending").length;
  const pastDeadlineNoResponse = log.rows
    .filter((r) => r.status === "Dispute Sent" && r.responseDeadline !== null && r.responseDeadline < todayIso)
    .map((r) => r.findingId);
  return { total: log.rows.length, correctedDeleted, pending, stillInaccurate, pastDeadlineNoResponse };
}
