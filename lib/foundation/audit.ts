/**
 * Append-only audit log — Master Prompt I.5, I.6.
 *
 * Every read, write, generation, approval, transmission, and status
 * change writes an entry naming the source record and the target record
 * (I.9 handoffs). The log is append-only: entries are never updated or
 * deleted. Each entry carries a SHA-256 hash chain link so tampering is
 * detectable (hash of previous entry + this entry's canonical payload).
 *
 * Session 0 provides the in-process implementation and the hash-chain
 * rule. Persistent storage is the `activity_log` table in Supabase
 * (see supabase/migrations/0001_session0_foundation.sql).
 */

import { createHash } from "crypto";

export interface AuditEntry {
  id: string;
  consumerId: string | null;
  actor: string;
  action: string;
  sourceRecord: string | null;
  targetRecord: string | null;
  detail: string;
  createdAt: string;
  previousHash: string;
  hash: string;
}

export function canonicalPayload(entry: Omit<AuditEntry, "hash">): string {
  return JSON.stringify({
    id: entry.id,
    consumerId: entry.consumerId,
    actor: entry.actor,
    action: entry.action,
    sourceRecord: entry.sourceRecord,
    targetRecord: entry.targetRecord,
    detail: entry.detail,
    createdAt: entry.createdAt,
    previousHash: entry.previousHash,
  });
}

export function hashEntry(entry: Omit<AuditEntry, "hash">): string {
  return createHash("sha256").update(canonicalPayload(entry)).digest("hex");
}

export function appendAuditEntry(
  log: AuditEntry[],
  input: Omit<AuditEntry, "id" | "createdAt" | "previousHash" | "hash">,
): AuditEntry[] {
  const previousHash = log.length > 0 ? log[log.length - 1].hash : "GENESIS";
  const entry: AuditEntry = {
    ...input,
    id: `audit-${log.length + 1}`,
    createdAt: new Date().toISOString(),
    previousHash,
    hash: "",
  };
  entry.hash = hashEntry(entry);
  return [...log, entry];
}

export function verifyAuditChain(log: AuditEntry[]): boolean {
  let previousHash = "GENESIS";
  for (const entry of log) {
    if (entry.previousHash !== previousHash) return false;
    if (entry.hash !== hashEntry(entry)) return false;
    previousHash = entry.hash;
  }
  return true;
}

/**
 * The id of the first entry whose previousHash link or own hash does
 * not check out, or null when the chain verifies. Used by hydration
 * diagnostics so a failed chain names the broken entry instead of
 * only naming the log (fix round 3, 2026-11-22): the live
 * "Hash chain verification failed after hydration" gave no entry
 * to investigate, which is why the previous round's fix could pass
 * its own tests while live still failed with identical wording.
 */
export function firstFailingEntryId(log: AuditEntry[]): string | null {
  let previousHash = "GENESIS";
  for (const entry of log) {
    if (entry.previousHash !== previousHash) return entry.id;
    if (entry.hash !== hashEntry(entry)) return entry.id;
    previousHash = entry.hash;
  }
  return null;
}

function shortHash(hash: string): string {
  return hash.length > 12 ? `${hash.slice(0, 12)}…` : hash;
}

/**
 * What is wrong with the first entry that does not check out, or
 * null when the chain verifies. `link` means the entry's
 * previousHash does not match the previous entry's hash (the
 * predecessor was superseded — e.g. an id was reused after a
 * truncated load — so this entry was written against a chain that
 * no longer exists). `hash` means the entry's own stored hash does
 * not match the hash of its stored fields (a field the hash covers
 * differs from the value it was computed over — a null consumerId
 * for a consumer whose profile no longer resolves is the live
 * case: the hash covers the consumer app id, the stored row holds
 * only the uuid). Fix round 4, 2026-11-22: the diagnostic must
 * name the KIND of failure, not just the entry, so the quarantine
 * below can say exactly what it is quarantining and why.
 */
export interface ChainBreak {
  entryId: string;
  kind: "link" | "hash";
  /** Human-readable reason, naming the mismatched values. */
  detail: string;
}

export function firstChainBreak(log: AuditEntry[]): ChainBreak | null {
  let previousHash = "GENESIS";
  let previousId: string | null = null;
  for (const entry of log) {
    if (entry.previousHash !== previousHash) {
      return {
        entryId: entry.id,
        kind: "link",
        detail:
          `previousHash ${shortHash(entry.previousHash)} does not match the hash of the previous entry ` +
          `${previousId ?? "GENESIS"} (${shortHash(previousHash)}) — the predecessor was superseded, so this entry was written against a chain that no longer exists`,
      };
    }
    if (entry.hash !== hashEntry(entry)) {
      return {
        entryId: entry.id,
        kind: "hash",
        detail:
          `stored hash ${shortHash(entry.hash)} does not match the hash of the stored fields (${shortHash(hashEntry(entry))})` +
          (entry.consumerId === null
            ? `; consumerId is null — the entry may belong to a consumer whose profile no longer resolves`
            : ""),
      };
    }
    previousHash = entry.hash;
    previousId = entry.id;
  }
  return null;
}

/**
 * The longest leading run of entries that verify (link and own
 * hash), in chain order. Everything after the first break is
 * unrecoverable as a chain — fix round 4 quarantines at that
 * point instead of loading a broken log and failing every
 * process forever. An empty result means even the first entry
 * cannot verify (or the log is empty).
 */
export function verifiedPrefix(log: AuditEntry[]): AuditEntry[] {
  const out: AuditEntry[] = [];
  let previousHash = "GENESIS";
  for (const entry of log) {
    if (entry.previousHash !== previousHash) break;
    if (entry.hash !== hashEntry(entry)) break;
    out.push(entry);
    previousHash = entry.hash;
  }
  return out;
}
