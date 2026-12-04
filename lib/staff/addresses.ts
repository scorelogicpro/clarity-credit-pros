/**
 * Bureau and furnisher addresses — Master Prompt Part VII.5.
 *
 * "Bureau and furnisher addresses — source and verification date
 * for each." Every address carries where it came from and when it
 * was last verified. A verification date is recorded only when an
 * administrator records a real verification against the stated
 * source — never invented, never defaulted to today.
 *
 * Sources used here, all from stored records:
 * - Bureau addresses: Part III §11.1 of the Master Prompt (the
 *   dispute addresses the spec gives; the Session 3 audit verified
 *   them against the spec exactly). verificationDate is null until
 *   an administrator records a verification.
 * - Furnisher addresses: the creditor/furnisher mailing address as
 *   printed on the consumer's own report (Tier 2/5 extraction,
 *   `account.input.furnisherAddress` — never guessed from the
 *   creditor name), and Doc G recipient addresses (the confirmed
 *   dispute address from a recorded § 1022.43 check). Both carry
 *   their source; neither is independently verified, so their
 *   verificationDate is null unless an administrator records one.
 * - Administrator-recorded furnisher addresses: name, address,
 *   source, and verification date all supplied by the
 *   administrator at record time.
 */

import { listAudits } from "@/lib/audit/store";
import { BUREAU_ADDRESSES } from "@/lib/documents/bureau-addresses";
import type { Bureau } from "@/lib/audit/types";
import { listDocuments } from "@/lib/documents/store";
import { requireCapability } from "./permissions";
import { logStaffActivity } from "./store";
import type { StaffMember } from "./types";

export interface AddressRecord {
  kind: "bureau" | "furnisher";
  name: string;
  address: string;
  /** Where the address came from. */
  source: string;
  /** Date it was last verified against that source (YYYY-MM-DD),
   *  or null when it has never been verified. */
  verificationDate: string | null;
  /** Document that carried the address, when one did. */
  sourceDocumentId?: string | null;
}

/** Record that a bureau address was verified against its source
 *  (administrator only). The date and source are the
 *  administrator's record of a real verification. */
export function recordBureauAddressVerification(input: {
  bureau: Bureau;
  verificationDate: string;
  source: string;
  staff: StaffMember;
}): AddressRecord {
  requireCapability(input.staff.role, "administer");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.verificationDate)) {
    throw new Error("A bureau-address verification needs the date it was performed (YYYY-MM-DD).");
  }
  if (!input.source || input.source.trim().length === 0) {
    throw new Error("A bureau-address verification needs its source.");
  }
  const record = BUREAU_ADDRESSES[input.bureau];
  record.source = input.source.trim();
  record.verificationDate = input.verificationDate;
  logStaffActivity({
    consumerId: null,
    actor: input.staff.id,
    action: "bureau_address_verified",
    sourceRecord: input.bureau,
    targetRecord: input.bureau,
    detail: `Bureau address for ${input.bureau} verified by ${input.staff.name} (${input.staff.id}) on ${input.verificationDate} from ${record.source}.`,
  });
  return { kind: "bureau", name: record.name, address: record.address, source: record.source, verificationDate: record.verificationDate };
}

export function listBureauAddresses(): AddressRecord[] {
  return (Object.keys(BUREAU_ADDRESSES) as Bureau[]).map((bureau) => ({
    kind: "bureau" as const,
    name: BUREAU_ADDRESSES[bureau].name,
    address: BUREAU_ADDRESSES[bureau].address,
    source: BUREAU_ADDRESSES[bureau].source,
    verificationDate: BUREAU_ADDRESSES[bureau].verificationDate,
  }));
}

/** Administrator-recorded furnisher addresses (stored). */
const recordedFurnisherAddresses: AddressRecord[] = [];

export function recordFurnisherAddress(input: {
  name: string;
  address: string;
  source: string;
  verificationDate: string | null;
  staff: StaffMember;
}): AddressRecord {
  requireCapability(input.staff.role, "administer");
  if (!input.name || input.name.trim().length === 0) throw new Error("A furnisher address needs the furnisher's name.");
  if (!input.address || input.address.trim().length === 0) throw new Error("A furnisher address needs the address.");
  if (!input.source || input.source.trim().length === 0) throw new Error("A furnisher address needs its source.");
  if (input.verificationDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(input.verificationDate)) {
    throw new Error("A furnisher-address verification date must be YYYY-MM-DD.");
  }
  const record: AddressRecord = {
    kind: "furnisher",
    name: input.name.trim(),
    address: input.address.trim(),
    source: input.source.trim(),
    verificationDate: input.verificationDate,
  };
  recordedFurnisherAddresses.push(record);
  logStaffActivity({
    consumerId: null,
    actor: input.staff.id,
    action: "furnisher_address_recorded",
    sourceRecord: record.name,
    targetRecord: record.name,
    detail: `Furnisher address for ${record.name} recorded by ${input.staff.name} (${input.staff.id}) from ${record.source}${record.verificationDate ? `, verified ${record.verificationDate}` : " (not verified)"}.`,
  });
  return record;
}

/**
 * The stored furnisher-address list (S6-34): report-printed
 * addresses from extraction, Doc G recipient addresses from
 * recorded § 1022.43 checks, and administrator-recorded entries —
 * instead of deriving the list solely from already-drafted
 * documents (which was empty until a letter existed and carried
 * no source or date). Deduped by name + address; an
 * administrator-recorded (verified) entry wins over a derived
 * unverified one, otherwise the first source seen wins and is
 * named on the record.
 */
export function listFurnisherAddresses(): AddressRecord[] {
  const byKey = new Map<string, AddressRecord>();
  const add = (record: AddressRecord) => {
    const k = `${record.name}||${record.address}`;
    const existing = byKey.get(k);
    // A verified record wins over an unverified one for the same
    // name + address; otherwise the first source seen wins and is
    // named on the record.
    if (!existing || (existing.verificationDate === null && record.verificationDate !== null)) {
      byKey.set(k, record);
    }
  };
  // Administrator-recorded entries first, so a verified record is
  // never shadowed by a report-printed or Doc G entry for the same
  // address.
  for (const record of recordedFurnisherAddresses) add(record);
  for (const run of listAudits()) {
    for (const account of run.accounts ?? []) {
      const address = account.input?.furnisherAddress;
      if (!address || address.trim().length === 0) continue;
      add({
        kind: "furnisher",
        name: account.creditor,
        address: address.trim(),
        source: `Report-printed furnisher address for ${account.creditor} (${account.bureau} report, ${run.id})`,
        verificationDate: null,
      });
    }
  }
  for (const doc of listDocuments()) {
    if (doc.letter !== "G") continue;
    add({
      kind: "furnisher",
      name: doc.recipientName,
      address: doc.recipientAddress,
      source: `Doc G recipient address — confirmed dispute address from the recorded § 1022.43 check (${doc.id})`,
      verificationDate: null,
      sourceDocumentId: doc.id,
    });
  }
  for (const record of recordedFurnisherAddresses) add(record);
  return [...byKey.values()];
}

/** Bureau + furnisher addresses, with source and verification date
 *  on every entry (VII.5). */
export function listRecipientAddresses(): AddressRecord[] {
  return [...listBureauAddresses(), ...listFurnisherAddresses()];
}

export function clearRecordedFurnisherAddresses(): void {
  recordedFurnisherAddresses.length = 0;
}
