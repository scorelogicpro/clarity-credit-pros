/**
 * Deterministic UUID v5 (RFC 4122) — Supabase data layer.
 *
 * The app's in-memory ids are NOT uuids (`sess_…`, `freq-00000001`,
 * `staff-cm-1`, …) but the Supabase schema uses uuid primary keys
 * almost everywhere. Rather than inventing a second id, every uuid
 * column is derived deterministically from the app id:
 *
 *   uuidFor("<table>", "<app id>") = UUIDv5(APP_NAMESPACE, "<table>:<app id>")
 *
 * The same app record always maps to the same row, so mirrors are
 * idempotent upserts and foreign keys stay stable across restarts.
 * The namespace UUID below is a fixed constant generated once for
 * this app — it is not a secret, it is just a hash input.
 *
 * Stdlib only (node:crypto). No dependency on @supabase/supabase-js.
 */

import { createHash } from "crypto";

/** Fixed namespace UUID for this app's deterministic ids. */
export const APP_NAMESPACE = "7e37ede7-7a08-47db-94f3-24168b1288e1";

function parseUuid(uuid: string): Buffer {
  const hex = uuid.replace(/-/g, "");
  if (hex.length !== 32 || !/^[0-9a-fA-F]{32}$/.test(hex)) {
    throw new Error(`Invalid UUID namespace: ${uuid}`);
  }
  return Buffer.from(hex, "hex");
}

function formatUuid(bytes: Buffer): string {
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** UUID v5 (SHA-1, RFC 4122 §4.3). Deterministic: same inputs, same id. */
export function uuidv5(namespace: string, name: string): string {
  const ns = parseUuid(namespace);
  const hash = createHash("sha1").update(ns).update(name, "utf8").digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC 4122
  return formatUuid(bytes);
}

/** Deterministic uuid for one app record in one table. */
export function uuidFor(table: string, appId: string): string {
  return uuidv5(APP_NAMESPACE, `${table}:${appId}`);
}

/** Deterministic uuid for a consumer id (the `consumers` table does
 *  not exist — identity is a bare consumer_id; this is only the
 *  namespace label used to derive the uuid for uuid columns). */
export function consumerUuid(consumerId: string | null | undefined): string | null {
  if (!consumerId) return null;
  return uuidv5(APP_NAMESPACE, `consumer:${consumerId}`);
}

/** Deterministic uuid for a specialty-agency / bureau slug id. */
export function agencyUuid(agencyId: string): string {
  return uuidv5(APP_NAMESPACE, `specialty_agencies:${agencyId}`);
}

/** Deterministic uuid for a staff member id (`staff-cm-1`, …). */
export function staffUuid(staffId: string | null | undefined): string | null {
  if (!staffId) return null;
  return uuidv5(APP_NAMESPACE, `staff_members:${staffId}`);
}
