/**
 * Identity vault — Master Prompt I.5, I.7, I.10 (Tier 1: real encryption).
 *
 * - SSN, identity documents, agency PINs and credentials live ONLY in
 *   the vault. A full SSN is collected only when a specific agency
 *   procedure requires it; dispute letters use last four only.
 * - The vault is server-side only. No vault secret, no model key, and no
 *   full identifier ever reaches the browser.
 * - Encryption is AES-256-GCM. The key comes from the
 *   `VAULT_ENCRYPTION_KEY` server environment variable only — nothing
 *   here invents a key, and no key is ever logged, returned, or stored
 *   alongside ciphertext. Provisioning the key in Render is an ops step
 *   outside this repo; when the key is absent the vault refuses cleanly
 *   (VaultNotConfiguredError) and no identifier is stored anywhere.
 * - Key handling: a 64-hex-character value is used as 32 raw key bytes;
 *   any other value of 32+ characters is hashed with SHA-256 to derive
 *   the 32-byte key (a passphrase form — deterministic, and documented
 *   so ops knows a 64-hex key is the preferred form). A fresh random
 *   12-byte IV is generated per secret; the GCM auth tag is stored with
 *   the ciphertext, so tampering is detected on decrypt.
 * - Decrypt is purpose-gated (I.7): plaintext leaves the vault ONLY
 *   inside a document-render or submission job, via `decryptForJob`
 *   with `job: "document_render" | "submission"`. There is no general
 *   "read the secret" path, no listing of values, and no browser path.
 *   The AI agent holds no vault decrypt rights outside those jobs
 *   (enforced here in code — see `decryptForJob` and
 *   `lib/foundation/permissions.ts`).
 * - Callers receive an opaque reference (`vault_<kind>_<random>`).
 *   The reference reveals nothing about the value, its length, or the
 *   consumer beyond the kind. A PIN *value* is never stored through
 *   this module's freeze path — see `lib/freeze/management.ts`
 *   `recordPinPresence` (presence only) and `registerAgencyCredential`
 *   (portal credentials / provider tokens only; an agency PIN value
 *   is refused there).
 *
 * Storage: ciphertext lives in the in-memory map below (the same
 * pattern as every other store in this codebase: in-memory
 * authoritative, mirrored to Postgres). The reference (kind,
 * consumer, created time — never the ciphertext, never the value)
 * is mirrored to `freeze_credentials_vault`, and — since P2-6 /
 * migration 0014 — the ciphertext itself is durably mirrored to
 * `vault_secrets` (payload column, key never stored). After a
 * restart `hydrateVaultSecrets()` reloads the durable rows back
 * into the in-memory map (merge-only: rows already held in memory
 * are never overwritten), so outstanding references survive a
 * restart instead of invalidating. The hydration entry point
 * (lib/integrations/hydration.ts) does not call it yet — that is
 * the one-line follow-up; until then the live probe at /api/status
 * warms the vault on its first call in each process.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "crypto";
import {
  getRepositoryAdapter,
  mirrorUpsert,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import { consumerUuid, uuidFor } from "./uuid";

export const VAULT_CONFIGURED = Boolean(
  process.env.VAULT_ENCRYPTION_KEY && process.env.VAULT_ENCRYPTION_KEY.length >= 32,
);

/** Read live each call (not only at import): tests set a test key. */
export function isVaultConfigured(): boolean {
  const key = process.env.VAULT_ENCRYPTION_KEY;
  return Boolean(key && key.length >= 32);
}

export type VaultItemKind = "ssn" | "identity_document" | "agency_pin" | "portal_credential" | "provider_token";

/** The only jobs allowed to see vault plaintext (I.7). */
export type VaultJob = "document_render" | "submission";

export interface VaultReference {
  /** Opaque reference only. The value itself is never returned by this module. */
  ref: string;
  kind: VaultItemKind;
  consumerId: string;
  createdAt: string;
}

export class VaultNotConfiguredError extends Error {
  constructor() {
    super(
      "Identity vault is not configured (VAULT_ENCRYPTION_KEY missing). " +
        "Awaiting Integration — do not store a real identifier.",
    );
    this.name = "VaultNotConfiguredError";
  }
}

export class VaultDecryptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VaultDecryptError";
  }
}

interface StoredSecret {
  ref: VaultReference;
  /** `v1.<base64 iv>.<base64 auth tag>.<base64 ciphertext>` */
  payload: string;
}

const secrets = new Map<string, StoredSecret>();

function deriveKey(): Buffer {
  const raw = process.env.VAULT_ENCRYPTION_KEY ?? "";
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");
  return createHash("sha256").update(raw, "utf8").digest();
}

function encrypt(plaintext: string): string {
  const key = deriveKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("base64")}.${tag.toString("base64")}.${ciphertext.toString("base64")}`;
}

function decrypt(payload: string): string {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new VaultDecryptError("Vault payload is not a recognised encrypted value.");
  }
  const key = deriveKey();
  const iv = Buffer.from(parts[1], "base64");
  const tag = Buffer.from(parts[2], "base64");
  const ciphertext = Buffer.from(parts[3], "base64");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new VaultDecryptError("Vault decrypt failed: wrong key or tampered ciphertext.");
  }
}

/**
 * Store a secret and return an opaque reference. Encrypts on store.
 * Refuses (VaultNotConfiguredError) when the vault is not configured,
 * so a real identifier can never be silently stored in plain text.
 * Refuses an empty value. The plaintext is never logged and never
 * leaves the server.
 */
export function storeSecret(
  kind: VaultItemKind,
  consumerId: string,
  value?: string,
): VaultReference {
  if (!isVaultConfigured()) throw new VaultNotConfiguredError();
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("Vault storeSecret requires a non-empty value.");
  }
  if (!consumerId) throw new Error("Vault storeSecret requires a consumerId.");
  const ref: VaultReference = {
    ref: `vault_${kind}_${randomBytes(12).toString("hex")}`,
    kind,
    consumerId,
    createdAt: new Date().toISOString(),
  };
  const payload = encrypt(value);
  secrets.set(ref.ref, { ref, payload });
  // Mirror the reference only — never the ciphertext, never the value.
  // The freeze_credentials_vault table holds `vault_ref` (the opaque
  // reference) by design.
  mirrorUpsert("freeze_credentials_vault", {
    id: uuidFor("freeze_credentials_vault", ref.ref),
    app_id: ref.ref,
    consumer_id: consumerUuid(consumerId),
    vault_ref: ref.ref,
    created_at: ref.createdAt,
  });
  // Durable ciphertext mirror (P2-6 / migration 0014): the
  // ciphertext — never the plaintext, never the key — is persisted
  // to `vault_secrets`, so the secret survives a process restart
  // and `hydrateVaultSecrets()` can reload it. Same deterministic
  // id scheme as every other mirror; fire-and-forget, so a missing
  // table (0014 unapplied) degrades to a mirror diagnostic, never
  // a failed store. The plaintext is never logged and never leaves
  // the server.
  mirrorUpsert("vault_secrets", {
    id: uuidFor("vault_secrets", ref.ref),
    app_id: ref.ref,
    consumer_id: consumerUuid(consumerId),
    vault_ref: ref.ref,
    kind,
    payload,
    created_at: ref.createdAt,
  });
  return ref;
}

/**
 * Decrypt a vault secret, only inside a document-render or submission
 * job. `job` is required and must be one of the two allowed jobs; any
 * other purpose — including a general read, a log, an export, or a
 * browser request — is refused. Throws VaultNotConfiguredError when
 * the key is absent (a restart with no key invalidates outstanding
 * references rather than exposing them) and VaultDecryptError for an
 * unknown reference or a tampered/wrong-key payload.
 */
export function decryptForJob(ref: string, job: VaultJob): string {
  if (job !== "document_render" && job !== "submission") {
    throw new VaultDecryptError(
      "Vault decrypt is allowed only inside a document-render or submission job (I.7).",
    );
  }
  if (!isVaultConfigured()) throw new VaultNotConfiguredError();
  const stored = secrets.get(ref);
  if (!stored) throw new VaultDecryptError(`No vault secret for reference ${ref}.`);
  return decrypt(stored.payload);
}

const VAULT_KINDS: VaultItemKind[] = [
  "ssn",
  "identity_document",
  "agency_pin",
  "portal_credential",
  "provider_token",
];

function isVaultKind(kind: string): kind is VaultItemKind {
  return (VAULT_KINDS as string[]).includes(kind);
}

/**
 * The live probe's reference prefix: probe rows live in
 * `vault_secrets` under `vault_probe_live_<random>` — one unique
 * reference per probe run, never a single shared row (see
 * runVaultProbe). A probe row is not a consumer secret — its kind
 * is `provider_token`, its consumer is a synthetic probe identity,
 * and its plaintext is a fresh random value per probe run, never
 * logged or returned.
 */
export const VAULT_PROBE_REF = "vault_probe_live";
export const VAULT_PROBE_CONSUMER_ID = "synthetic-probe-consumer";

/**
 * Reload durable vault rows from Postgres into the in-memory map
 * (P2-6 / migration 0014). Merge-only: a row whose reference is
 * already held in memory is never overwritten — the in-memory copy
 * wins, because it is the copy this process has already handed out
 * references for. Malformed rows (bad ref, bad kind, unrecognised
 * payload) are skipped, never thrown on, and counted. Probe rows
 * (`vault_probe_live…`) are skipped by prefix: they are liveness
 * markers, not stored secrets. No payload, key, or plaintext is
 * ever logged.
 *
 * No-op (0 loaded) when Supabase is unconfigured. The caller is
 * the live probe at /api/status today; the hydration entry point
 * (lib/integrations/hydration.ts) should call this on ensureHydrated
 * so the first real API hit — not just the first /api/status hit —
 * warms the vault after a restart.
 */
export async function hydrateVaultSecrets(): Promise<{ loaded: number; skipped: number }> {
  const adapter = getRepositoryAdapter();
  if (!adapter) return { loaded: 0, skipped: 0 };
  const rows = await adapter.selectAll("vault_secrets");
  let loaded = 0;
  let skipped = 0;
  for (const row of rows) {
    const ref = typeof row.vault_ref === "string" ? row.vault_ref : "";
    const payload = typeof row.payload === "string" ? row.payload : "";
    const kind = typeof row.kind === "string" ? row.kind : "";
    if (
      !ref.startsWith("vault_") ||
      ref.startsWith(VAULT_PROBE_REF) ||
      !isVaultKind(kind) ||
      !payload.startsWith("v1.") ||
      secrets.has(ref)
    ) {
      skipped += 1;
      continue;
    }
    // Hydrated refs carry the stored consumer uuid (the durable
    // row holds consumer_id only — the app-level consumer id is not
    // recoverable from it). Nothing downstream reads
    // VaultReference.consumerId: decrypt is by reference only.
    secrets.set(ref, {
      ref: {
        ref,
        kind,
        consumerId: typeof row.consumer_id === "string" ? row.consumer_id : "",
        createdAt: typeof row.created_at === "string" ? row.created_at : new Date().toISOString(),
      },
      payload,
    });
    loaded += 1;
  }
  return { loaded, skipped };
}

/**
 * Prove a vault round-trip against the live store (P2-6 / audit
 * E-02): encrypt a fresh random probe value, persist the
 * ciphertext to `vault_secrets` under a fresh per-run reference,
 * read it back with a real SELECT, decrypt, and compare. Returns
 * only a boolean and a safe reason — no key, no ciphertext, and
 * no plaintext ever leaves this function, in any return value,
 * log, or diagnostic.
 *
 * One unique reference per run (vault probe fix round 2, live
 * 2026-11-21): round 1 deleted the probe row first and verified
 * the write, yet the live probe still failed with "Probe row was
 * not overwritten by the upsert (stale payload read back)" while
 * the dashboard proved the table clean — exactly one probe row,
 * the UNIQUE constraint present, the row fresh from the deploy.
 * A single sequential run cannot read back a different payload
 * from the row it just wrote, so the writer was a SECOND probe
 * run in another process: during a deploy cutover the old and new
 * instances briefly coexist and both serve /api/status, and two
 * probes sharing ONE stable row interleave fatally (A upserts,
 * B upserts, A reads B's payload, both retries interleave the
 * same way — reproduced exactly in tests with a competing writer).
 * A per-run reference removes the shared row entirely: no other
 * probe run, in this process or any other, can touch this run's
 * row. The run deletes its row when done (best effort), so probe
 * rows do not accumulate. The write verification and the specific
 * stale-write reason are kept: they still diagnose a store that
 * genuinely cannot persist a write.
 */
export async function runVaultProbe(
  adapter: RepositoryAdapter,
): Promise<{ ok: boolean; reason: string | null }> {
  if (!isVaultConfigured()) {
    return {
      ok: false,
      reason: "Vault is not configured (VAULT_ENCRYPTION_KEY missing) — the decrypt round-trip was not run.",
    };
  }
  // Unique per run: no other probe — in this process or a second
  // instance during a deploy cutover — can ever write this row.
  const runRef = `${VAULT_PROBE_REF}_${randomBytes(8).toString("hex")}`;
  const probeValue = randomBytes(16).toString("hex");
  const payload = encrypt(probeValue);
  const probeRow = {
    id: uuidFor("vault_secrets", runRef),
    app_id: runRef,
    consumer_id: consumerUuid(VAULT_PROBE_CONSUMER_ID),
    vault_ref: runRef,
    kind: "provider_token",
    payload,
    created_at: new Date().toISOString(),
  };
  const readProbeRow = async (): Promise<Record<string, unknown> | undefined> => {
    const rows = await adapter.selectEq("vault_secrets", "vault_ref", runRef);
    return rows.find((row) => row.vault_ref === runRef);
  };
  // The cleanup in `finally` runs on every return path below, so
  // the probe row never survives a run (a failed delete leaves one
  // harmless orphan row under this run's unique reference — it is
  // never read again, and hydration skips probe rows by prefix).
  try {
    await adapter.upsert("vault_secrets", probeRow, "vault_ref");
    let stored = await readProbeRow();
    if (!stored || stored.payload !== payload) {
      // The store did not persist this run's write — retry once
      // (delete + upsert + read-back) before reporting.
      await adapter.deleteEq("vault_secrets", "vault_ref", runRef);
      await adapter.upsert("vault_secrets", probeRow, "vault_ref");
      stored = await readProbeRow();
    }
    if (!stored || typeof stored.payload !== "string") {
      return { ok: false, reason: "Probe row was not readable after the write." };
    }
    if (stored.payload !== payload) {
      return {
        ok: false,
        reason: "Probe row was not overwritten by the upsert (stale payload read back).",
      };
    }
    let roundTripped: string;
    try {
      roundTripped = decrypt(stored.payload);
    } catch {
      return { ok: false, reason: "Probe ciphertext did not decrypt." };
    }
    if (roundTripped !== probeValue) {
      return { ok: false, reason: "Probe decrypt mismatch." };
    }
    return { ok: true, reason: null };
  } finally {
    try {
      await adapter.deleteEq("vault_secrets", "vault_ref", runRef);
    } catch {
      // Best-effort cleanup only — never mask the probe outcome.
    }
  }
}

/** True when a secret is held under this reference (no value exposed). */
export function hasSecret(ref: string): boolean {
  return secrets.has(ref);
}

/** For tests: clear the in-memory vault between cases. */
export function __clearVaultForTests(): void {
  secrets.clear();
}
