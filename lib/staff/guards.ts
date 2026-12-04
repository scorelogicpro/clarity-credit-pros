/**
 * Staff guards — Master Prompt Part VII.6 and the Session 6 task
 * constraints.
 *
 * Staff cannot approve a letter that failed the §14 quality gate,
 * cannot mark a letter mailed without mailing evidence, cannot mark
 * a freeze confirmed without confirmation evidence, and cannot
 * override a consumer's consent or notification preferences. Any
 * attempt is refused with the reason named.
 *
 * These guards are the staff-side checks. The mailing boundary
 * itself (Session 3 signAndSend) enforces the release gate in
 * release.ts; the freeze verification engine (Session 4) enforces
 * its own evidence rule.
 */

import { getDocument } from "@/lib/documents/store";
import { getFreezeConfirmationByRequest, getFreezeRequest } from "@/lib/freeze/store";
import { requireCapability } from "./permissions";
import { logStaffActivity } from "./store";
import type { StaffMember } from "./types";

/** A GATE-BLOCKED or otherwise gate-failed letter cannot be
 *  approved or released by staff. */
export function assertGatePassedForApproval(documentId: string): void {
  const doc = getDocument(documentId);
  if (!doc) throw new Error(`No document ${documentId}.`);
  if (!doc.qualityGate.passed) {
    throw new Error(
      `Document ${documentId} failed the quality gate (${doc.qualityGate.failures.join(" ")}). Staff cannot approve a letter that failed the gate.`,
    );
  }
}

/** A letter cannot be marked mailed without mailing evidence: a
 *  tracking number and a mail date, from a provider response or the
 *  consumer's recorded manual mailing. */
export function assertMailingEvidence(documentId: string, trackingNumber: string | null, mailDate: string | null): void {
  const doc = getDocument(documentId);
  if (!doc) throw new Error(`No document ${documentId}.`);
  if (!trackingNumber || !mailDate) {
    throw new Error(
      `Document ${documentId} cannot be marked mailed without mailing evidence — a tracking number and a mail date are required.`,
    );
  }
  if (doc.trackingNumber && doc.trackingNumber !== trackingNumber) {
    throw new Error(
      `Document ${documentId} already carries tracking number ${doc.trackingNumber}; it does not match the supplied ${trackingNumber}.`,
    );
  }
}

/** A freeze cannot be marked confirmed without confirmation
 *  evidence: a stored confirmation with an effective date and a
 *  source (Session 4, test 11). */
export function assertFreezeConfirmationEvidence(requestId: string): void {
  const request = getFreezeRequest(requestId);
  if (!request) throw new Error(`No freeze request ${requestId}.`);
  const confirmation = getFreezeConfirmationByRequest(requestId);
  if (!confirmation) {
    throw new Error(`Freeze request ${requestId} has no stored confirmation. A freeze cannot be marked confirmed without evidence.`);
  }
  if (!confirmation.evidence.effectiveDate || !confirmation.evidence.source) {
    throw new Error(`Freeze confirmation for ${requestId} is missing an effective date or a source. A freeze cannot be marked confirmed without both.`);
  }
}

/** Consent and notification preferences belong to the consumer.
 *  Staff may read them; no staff action overrides them. Any
 *  attempt to change them through the console is refused. */
export function refusePreferenceOverride(staff: StaffMember, consumerId: string, what: string): never {
  logStaffActivity({
    consumerId,
    actor: staff.id,
    action: "preference_override_refused",
    sourceRecord: consumerId,
    targetRecord: consumerId,
    detail: `Staff ${staff.name} (${staff.id}) attempted to override the consumer's ${what}; refused. Consent and notification preferences cannot be overridden by staff.`,
  });
  throw new Error(`Staff cannot override a consumer's ${what}. Preferences belong to the consumer.`);
}

/** The console shows real records only (VII.6). A staff member
 *  asking for a record that does not exist gets a named refusal,
 *  never a fabricated record. */
export function requireStaff(staff: StaffMember | undefined): StaffMember {
  if (!staff) throw new Error("A staff member must be identified to use the console.");
  requireCapability(staff.role, "view_queues");
  return staff;
}
