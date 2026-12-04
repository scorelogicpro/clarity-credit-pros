/**
 * CROA checkpoints — Master Prompt Part VII.4, I.13.
 *
 * "CROA checkpoints per consumer: contract, disclosure statement,
 * cancellation window, service-performed status." (15 U.S.C.
 * § 1679 et seq.: written contract and required disclosure
 * statement (§ 1679c, § 1679d), three-business-day cancellation
 * right (§ 1679e), no charge before the service is fully performed
 * (§ 1679b(b)).)
 *
 * The underlying contract/disclosure documents themselves come
 * from the operator — that content is external. This store is the
 * capability to RECORD and display a checkpoint's status: a
 * compliance reviewer or administrator records, per consumer and
 * checkpoint, that the document/status was verified, with the date
 * and the evidence reference (e.g. the contract date or the
 * disclosure version) as supplied by the operator. Nothing is ever
 * recorded as verified without that operator-supplied reference —
 * an unrecorded checkpoint stays "not_recorded", never invented.
 */

import { requireCapability } from "./permissions";
import { logStaffActivity } from "./store";
import type { StaffMember } from "./types";

export type CroaCheckpoint = "contract" | "disclosure_statement" | "cancellation_window" | "service_performed";

export const CROA_CHECKPOINTS: CroaCheckpoint[] = [
  "contract",
  "disclosure_statement",
  "cancellation_window",
  "service_performed",
];

export interface CroaRecord {
  consumerId: string;
  checkpoint: CroaCheckpoint;
  /** What was verified, as supplied by the operator — e.g. the
   *  contract's date, the disclosure statement's version, the
   *  cancellation window's end date, or the service-performed
   *  date. Never invented by the system. */
  detail: string;
  recordedAt: string;
  recordedById: string;
}

const records = new Map<string, CroaRecord>();

function key(consumerId: string, checkpoint: CroaCheckpoint): string {
  return `${consumerId}:${checkpoint}`;
}

/** Record one CROA checkpoint for a consumer (S6-27). The detail
 *  is the operator-supplied evidence reference; without it the
 *  record cannot be made. */
export function recordCroaCheckpoint(input: {
  consumerId: string;
  checkpoint: CroaCheckpoint;
  detail: string;
  staff: StaffMember;
}): CroaRecord {
  requireCapability(input.staff.role, "record_croa");
  if (!CROA_CHECKPOINTS.includes(input.checkpoint)) {
    throw new Error(`Unknown CROA checkpoint "${input.checkpoint}".`);
  }
  if (!input.detail || input.detail.trim().length === 0) {
    throw new Error("Recording a CROA checkpoint needs the evidence reference (contract date, disclosure version, cancellation-window end, or service-performed date) — a checkpoint is never recorded as verified without it.");
  }
  const record: CroaRecord = {
    consumerId: input.consumerId,
    checkpoint: input.checkpoint,
    detail: input.detail.trim(),
    recordedAt: new Date().toISOString(),
    recordedById: input.staff.id,
  };
  records.set(key(input.consumerId, input.checkpoint), record);
  logStaffActivity({
    consumerId: input.consumerId,
    actor: input.staff.id,
    action: "croa_checkpoint_recorded",
    sourceRecord: input.consumerId,
    targetRecord: key(input.consumerId, input.checkpoint),
    detail: `CROA checkpoint "${input.checkpoint}" recorded for ${input.consumerId} by ${input.staff.name} (${input.staff.id}): ${record.detail}`,
  });
  return record;
}

export function getCroaRecord(consumerId: string, checkpoint: CroaCheckpoint): CroaRecord | undefined {
  return records.get(key(consumerId, checkpoint));
}

export function listCroaRecords(consumerId?: string): CroaRecord[] {
  const all = [...records.values()];
  return consumerId ? all.filter((r) => r.consumerId === consumerId) : all;
}

export function clearCroaRecords(): void {
  records.clear();
}

/**
 * Erasure (Forced Phase 1 (a)): forget every CROA checkpoint
 * record for one consumer. The records live in memory only
 * (recordCroaCheckpoint writes no typed mirror row — only the
 * staff activity-log entry, which stays as the tamper-evident
 * trail). Returns the number of records forgotten.
 */
export function deleteCroaRecordsForConsumer(consumerId: string): number {
  let n = 0;
  for (const [k, record] of [...records]) {
    if (record.consumerId === consumerId) {
      records.delete(k);
      n += 1;
    }
  }
  return n;
}
