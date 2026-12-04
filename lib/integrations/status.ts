/**
 * Integration status — Master Prompt I.5, I.10.
 *
 * Every external integration is checked from server-side environment
 * only. No key, secret, or full identifier ever reaches the browser.
 * In Session 0 every integration is Awaiting Integration: no Supabase,
 * Stripe, LetterStream, or Anthropic credentials are on file, and this
 * module invents none.
 *
 * Data-layer note (post-Session 7): the notes below reflect the
 * ACTUAL state — a CONFIGURED_UNVERIFIED integration says its
 * credentials are set and what is still unverified, instead of
 * repeating the "no credentials on file" text. The persistence block
 * reports whether the repository is writing to Postgres or falling
 * back to memory, and the latest mirror failure, if any.
 */

import { isStripeConfigured, stripeKeyDiagnosis } from "@/lib/billing/stripe";
import {
  getPersistenceMode,
  getRepositoryAdapter,
  getRepositoryDiagnostics,
  recordRepositoryDiagnostic,
  withTimeout,
  type RepositoryDiagnostic,
} from "./supabase-client";
import {
  hydrateVaultSecrets,
  isVaultConfigured,
  runVaultProbe,
  VAULT_PROBE_REF,
} from "../foundation/vault";
import { getAnthropicCallStats, getAnthropicDiagnostics, getAnthropicModel, type AnthropicDiagnostic } from "./anthropic-client";
import {
  getAnthropicKeyExpiry,
  maybeLogAnthropicKeyExpiryAlert,
  type AnthropicKeyExpiry,
} from "./anthropic-key-expiry";
import { isS3Configured } from "./s3-client";
import { getSupabaseStorageConfig, isSupabaseStorageConfigured } from "./supabase-storage-client";
import { letterStreamHealth } from "../documents/mailing";
import { smtpHealthCheck } from "./smtp-client";
import { telnyxHealth } from "./telnyx-client";
import { reportPullHealth } from "./report-pull";
import { staffSignInHealth } from "../staff/accounts";

export type IntegrationState = "NOT_CONFIGURED" | "CONFIGURED_UNVERIFIED" | "CONFIGURED";

export interface IntegrationStatus {
  name: string;
  state: IntegrationState;
  note: string;
}

export interface PersistenceProbeResult {
  /** True once the probe has run in this process (even if it failed). */
  ran: boolean;
  /** True when a real SELECT against the live store succeeded. */
  postgresRoundTrip: boolean;
  /** True when the vault encrypt → persist → read-back → decrypt
   *  round-trip succeeded against the live store. */
  vaultRoundTrip: boolean;
  /** Safe human-readable reason when a round-trip did not run or
   *  failed (or null on full success). Never carries key material,
   *  ciphertext, or probe plaintext. */
  reason: string | null;
}

/**
 * How the persistence mode was established — the audit E-02 fix.
 * `mode: "postgres"` alone proves configuration presence only
 * (env vars set + client constructs), never a live round-trip.
 * - "live-verified": the one-shot probe ran and both round-trips
 *   passed (Postgres SELECT + vault decrypt round-trip).
 * - "postgres-live": a real Postgres SELECT succeeded, but the
 *   vault decrypt round-trip did not run (vault not configured).
 * - "config-derived": the probe has not run, or Supabase is not
 *   configured at all — the mode is derived from configuration
 *   only and no live round-trip is claimed.
 * - "probe-failed": the probe ran and the Postgres round-trip
 *   failed (e.g. the vault_secrets table is missing because
 *   migration 0014 has not been applied yet).
 */
export type PersistenceVerification =
  | "live-verified"
  | "postgres-live"
  | "config-derived"
  | "probe-failed";

export interface PersistenceStatus {
  /** "postgres" when the repository can write to Supabase, otherwise
   *  "memory" (the in-memory fallback — data does not survive a
   *  restart). */
  mode: "postgres" | "memory";
  /** How the mode above was established (see PersistenceVerification). */
  verification: PersistenceVerification;
  /** True only when verification is "live-verified". */
  liveVerified: boolean;
  /** The one-shot live probe's outcome (cached per process). */
  probe: PersistenceProbeResult;
  /** Number of mirror failures recorded this process (0 when healthy). */
  mirrorErrors: number;
  /** Latest mirror failure message, or null when none. */
  lastError: string | null;
  /** Every mirror diagnostic recorded this process, oldest first —
   *  the full list behind mirrorErrors (fix round 5, 2026-11-22:
   *  /api/status exposed only the count and the latest message, so
   *  a count of 3 could not be explained from outside — the other
   *  two diagnostics were invisible). Messages carry table /
   *  operation names and safe diagnostic text only: no keys,
   *  ciphertext, or consumer identifiers. */
  diagnostics: RepositoryDiagnostic[];
}

/** One probe per process: the first /api/status call pays the
 *  round-trips; later calls reuse the cached outcome. */
const PROBE_TIMEOUT_MS = 10_000;
const NOT_PROBED: PersistenceProbeResult = {
  ran: false,
  postgresRoundTrip: false,
  vaultRoundTrip: false,
  reason: null,
};
let probeResult: PersistenceProbeResult | null = null;
let probePromise: Promise<PersistenceProbeResult> | null = null;

/** The cached probe outcome, or null when it has not run yet.
 *  Sync readers (getPersistenceStatus, getIntegrationStatus) use
 *  this and never trigger a probe. */
export function getCachedProbeResult(): PersistenceProbeResult | null {
  return probeResult;
}

/** Test support: forget the cached probe so the next async status
 *  call probes again. */
export function __resetPersistenceProbeForTests(): void {
  probeResult = null;
  probePromise = null;
}

function isMissingTableMessage(message: string): boolean {
  return (
    message.includes("42P01") ||
    /relation .* does not exist/i.test(message) ||
    /could not find the table/i.test(message)
  );
}

/**
 * The one-shot live probe (audit E-02). Proves, in order:
 * (a) a real Postgres round-trip — a SELECT against the live
 * store, not merely a constructed client; (b) a vault decrypt
 * round-trip against the live store — encrypt a fresh random probe
 * value, persist it, read it back, decrypt, compare (see
 * runVaultProbe in lib/foundation/vault.ts). Before either, it
 * warms the in-memory vault from the durable rows
 * (hydrateVaultSecrets, best effort — a hydrate failure here is
 * re-proven, or not, by the SELECT below, which is the recorded
 * check). Leaves no unbounded rows: each probe run mints its own
 * unique reference (`vault_probe_live_<random>`) and deletes it
 * when done, so concurrent probes — e.g. two instances during a
 * deploy cutover — can never overwrite each other's row.
 * Never throws: every failure is returned as a result with a safe
 * reason, and is recorded as a repository diagnostic so /api/status
 * surfaces it in lastError.
 */
async function runPersistenceProbe(): Promise<PersistenceProbeResult> {
  try {
    const adapter = getRepositoryAdapter();
    if (!adapter) {
      return {
        ran: false,
        postgresRoundTrip: false,
        vaultRoundTrip: false,
        reason: "Supabase is not configured — no live probe was attempted.",
      };
    }
    // Warm the vault from durable rows first (best effort). After
    // a restart the in-memory map is empty; this is what makes
    // outstanding references decryptable again in this process.
    try {
      await withTimeout(hydrateVaultSecrets(), PROBE_TIMEOUT_MS, "vault hydrate");
    } catch {
      // Best effort only: the SELECT below is the recorded check
      // and will fail with the same cause if the store is down.
    }
    // (a) Real Postgres round-trip: a SELECT against the live store.
    try {
      const rows = await withTimeout(
        adapter.selectEq("vault_secrets", "vault_ref", VAULT_PROBE_REF),
        PROBE_TIMEOUT_MS,
        "persistence probe select",
      );
      if (!Array.isArray(rows)) throw new Error("Probe SELECT did not return rows.");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const reason = isMissingTableMessage(message)
        ? "vault_secrets table is missing — migration 0014 has not been applied to the live database."
        : `Live Postgres probe failed: ${message}`;
      recordRepositoryDiagnostic("vault_secrets", "probe", reason);
      return { ran: true, postgresRoundTrip: false, vaultRoundTrip: false, reason };
    }
    // (b) Vault decrypt round-trip — skipped honestly when the
    // vault has no key; the Postgres round-trip above still stands.
    if (!isVaultConfigured()) {
      return {
        ran: true,
        postgresRoundTrip: true,
        vaultRoundTrip: false,
        reason: "Vault is not configured — the decrypt round-trip was not run.",
      };
    }
    try {
      const vault = await withTimeout(runVaultProbe(adapter), PROBE_TIMEOUT_MS, "vault probe");
      if (!vault.ok) {
        const reason = vault.reason ?? "Vault probe failed.";
        recordRepositoryDiagnostic("vault_secrets", "probe", reason);
        return { ran: true, postgresRoundTrip: true, vaultRoundTrip: false, reason };
      }
    } catch (err) {
      const reason = `Vault probe failed: ${err instanceof Error ? err.message : String(err)}`;
      recordRepositoryDiagnostic("vault_secrets", "probe", reason);
      return { ran: true, postgresRoundTrip: true, vaultRoundTrip: false, reason };
    }
    return { ran: true, postgresRoundTrip: true, vaultRoundTrip: true, reason: null };
  } catch (err) {
    const reason = `Live probe failed: ${err instanceof Error ? err.message : String(err)}`;
    recordRepositoryDiagnostic("vault_secrets", "probe", reason);
    return { ran: true, postgresRoundTrip: false, vaultRoundTrip: false, reason };
  }
}

function verificationFromProbe(
  mode: "postgres" | "memory",
  probe: PersistenceProbeResult,
): PersistenceVerification {
  if (mode === "memory" || !probe.ran) return "config-derived";
  if (!probe.postgresRoundTrip) return "probe-failed";
  if (probe.vaultRoundTrip) return "live-verified";
  return "postgres-live";
}

function buildPersistenceStatus(probe: PersistenceProbeResult | null): PersistenceStatus {
  const mode = getPersistenceMode();
  const diagnostics = getRepositoryDiagnostics();
  const effectiveProbe = probe ?? NOT_PROBED;
  const verification = verificationFromProbe(mode, effectiveProbe);
  return {
    mode,
    verification,
    liveVerified: verification === "live-verified",
    probe: effectiveProbe,
    mirrorErrors: diagnostics.length,
    lastError: diagnostics.length > 0 ? diagnostics[diagnostics.length - 1].message : null,
    diagnostics,
  };
}

function envPresent(name: string): boolean {
  return Boolean(process.env[name] && process.env[name]!.length > 0);
}

export function getIntegrationStatus(): IntegrationStatus[] {
  const supabaseConfigured =
    envPresent("NEXT_PUBLIC_SUPABASE_URL") && envPresent("SUPABASE_SERVICE_ROLE_KEY");
  const anthropicConfigured = envPresent("ANTHROPIC_API_KEY");
  const vaultConfigured = envPresent("VAULT_ENCRYPTION_KEY");
  const smsConfigured =
    envPresent("TWILIO_ACCOUNT_SID") && envPresent("TWILIO_AUTH_TOKEN") && envPresent("TWILIO_FROM_NUMBER");
  const s3Configured = isS3Configured();
  const supabaseStorageConfigured = isSupabaseStorageConfigured();
  const supabaseStorageBucket = getSupabaseStorageConfig().bucket;
  // Phase 2 health checks (each reports honestly from env + state;
  // none of them claims a live round-trip that did not happen).
  const letterstream = letterStreamHealth();
  const smtp = smtpHealthCheck();
  const telnyx = telnyxHealth();
  const reportPull = reportPullHealth();
  const staffSignIn = staffSignInHealth();
  // The cached probe outcome only — this function stays sync and
  // never triggers a probe. After a probe has run, the note says
  // what was actually verified instead of the config-only wording.
  const probe = getCachedProbeResult();
  const supabaseNote = !supabaseConfigured
    ? "Awaiting Integration — no Supabase project credentials on file. Data stays in memory only."
    : probe?.vaultRoundTrip
      ? "Credentials are set (project URL + service-role key). Live round-trip verified from this process: a real Postgres SELECT plus a vault encrypt → persist → read-back → decrypt round-trip both succeeded."
      : probe?.ran && probe.postgresRoundTrip
        ? "Credentials are set (project URL + service-role key). A live Postgres SELECT succeeded from this process; the vault decrypt round-trip has not run (vault not configured)."
        : probe?.ran
          ? "Credentials are set (project URL + service-role key). The live probe failed from this process — see persistence.probe.reason in /api/status."
          : "Credentials are set (project URL + service-role key). The data layer persists to Postgres when reachable and falls back to memory otherwise; the live connection has not been verified from this process.";
  return [
    {
      name: "Supabase (Postgres, RLS, Auth)",
      state: supabaseConfigured ? "CONFIGURED_UNVERIFIED" : "NOT_CONFIGURED",
      note: supabaseNote,
    },
    {
      name: "Supabase Storage",
      state: supabaseStorageConfigured ? "CONFIGURED_UNVERIFIED" : "NOT_CONFIGURED",
      note: supabaseStorageConfigured
        ? `Project URL + service-role key are set; bucket "${supabaseStorageBucket}" is created automatically (private) on first upload when missing. CONFIGURED_UNVERIFIED — no live Storage call has been verified from this process.`
        : "Awaiting Integration — no Supabase project credentials on file. Files stay session-only; letter bodies stay in the Postgres snapshot.",
    },
    {
      name: "Stripe (billing)",
      state: isStripeConfigured() ? "CONFIGURED_UNVERIFIED" : "NOT_CONFIGURED",
      note: stripeKeyDiagnosis() + " Every checkout is refused unless the CR-01 enrollment gate is open (PAID_ENROLLMENT_ENABLED + counsel approval on file).",
    },
    {
      name: "LetterStream (USPS Certified Mail)",
      state: letterstream.state === "MISSING_CREDENTIAL" ? "NOT_CONFIGURED" : "CONFIGURED_UNVERIFIED",
      note:
        letterstream.note +
        " Tracking webhooks arrive at POST /api/letterstream/webhook" +
        (letterstream.webhookSecretConfigured
          ? " (shared secret set — unsigned deliveries are refused)."
          : " (no webhook secret set — set LETTERSTREAM_WEBHOOK_SECRET in Render so unsigned deliveries are refused)."),
    },
    {
      name: "Anthropic API (server-side only)",
      state: anthropicConfigured ? "CONFIGURED_UNVERIFIED" : "NOT_CONFIGURED",
      note: anthropicConfigured
        ? "Anthropic key is set (server-side only). Never called from the browser."
        : "Awaiting Integration — no Anthropic key on file. Never called from the browser.",
    },
    {
      name: "Identity vault",
      state: vaultConfigured ? "CONFIGURED_UNVERIFIED" : "NOT_CONFIGURED",
      note: vaultConfigured
        ? "Vault encryption key is set. CONFIGURED_UNVERIFIED — no live encryption has run yet."
        : "Awaiting Integration — no vault encryption key on file.",
    },
    {
      name: "Email (SMTP)",
      state: smtp.state,
      note:
        smtp.note +
        (smtp.footerAddressOnFile
          ? " The CAN-SPAM footer address is on file, so sends are no longer blocked by the footer gate."
          : " Sends are refused server-side while the CAN-SPAM footer address is empty — set COMPANY_POSTAL_ADDRESS to the verified Score Logic Pro LLC postal address."),
    },
    {
      name: "Fax (Telnyx)",
      state: telnyx.state === "MISSING_CREDENTIAL" ? "NOT_CONFIGURED" : "CONFIGURED_UNVERIFIED",
      note:
        telnyx.note +
        " Delivery webhooks arrive at POST /api/telnyx/webhook" +
        (telnyx.webhookPublicKeyConfigured
          ? " (Ed25519 signature verification on)."
          : " (no webhook public key set — set TELNYX_PUBLIC_KEY in Render so unsigned deliveries are refused)."),
    },
    {
      name: "Report pull (provider-neutral)",
      state: reportPull.state === "NOT_CONFIGURED" ? "NOT_CONFIGURED" : "CONFIGURED_UNVERIFIED",
      note:
        reportPull.note +
        (reportPull.state === "MOCK" ? " The mock returns SYNTHETIC stubs only — never real reports." : ""),
    },
    {
      name: "Staff sign-in",
      state: staffSignIn.state === "NO_ACCOUNTS" ? "NOT_CONFIGURED" : "CONFIGURED_UNVERIFIED",
      note:
        staffSignIn.note +
        " The console refuses everyone without a signed-in session (cookie staff_session, 12-hour expiry).",
    },
    {
      name: "SMS (Twilio)",
      state: smsConfigured ? "CONFIGURED_UNVERIFIED" : "NOT_CONFIGURED",
      note: smsConfigured
        ? "Twilio credentials are set (Account SID + Auth Token + From number). CONFIGURED_UNVERIFIED — no live send has been verified from this process. Inbound STOP/START replies are honored at POST /api/twilio/inbound — set that URL as the Messaging webhook in the Twilio console."
        : "Awaiting Integration — no Twilio credentials on file. Text attempts are recorded, never sent. The inbound STOP handler (POST /api/twilio/inbound) is built; only the console webhook URL remains.",
    },
    {
      name: "S3 storage (AWS)",
      state: s3Configured ? "CONFIGURED_UNVERIFIED" : "NOT_CONFIGURED",
      note: s3Configured
        ? "AWS access key + secret + bucket are set (region us-east-2). CONFIGURED_UNVERIFIED — no live S3 call has been verified from this process. S3 is the later alternative; Supabase Storage is the live provider (STORAGE_PROVIDER=s3 selects S3)."
        : "Not the live provider — Supabase Storage is (see above). S3 is the later alternative; no AWS credentials or bucket on file.",
    },
  ];
}

/**
 * Sync persistence status: reports the cached probe outcome (or
 * "config-derived" when the probe has not run yet). Never triggers
 * a probe and never claims a live round-trip that did not happen.
 * Server-rendered pages (app/status) use this; the /api/status
 * route uses getPersistenceStatusAsync so its response carries the
 * live-verified outcome.
 */
export function getPersistenceStatus(): PersistenceStatus {
  return buildPersistenceStatus(probeResult);
}

/**
 * Async persistence status: runs the one-shot live probe on the
 * first call in this process (cached afterwards), then reports the
 * outcome. /api/status awaits this, so its response distinguishes
 * live-verified mode from config-derived mode honestly.
 */
export async function getPersistenceStatusAsync(): Promise<PersistenceStatus> {
  if (!probePromise) {
    probePromise = runPersistenceProbe().then((result) => {
      probeResult = result;
      return result;
    });
  }
  const probe = await probePromise;
  return buildPersistenceStatus(probe);
}

export interface AnthropicStatus {
  /** Model id the client will use (ANTHROPIC_MODEL override or the
   *  built-in default). Never a key. */
  model: string;
  /** Model calls attempted this process (0 when no call has run yet).
   *  A step that falls back while this stays 0 proves the call was
   *  never attempted — it distinguishes "skipped" from "slow". */
  callsAttempted: number;
  /** Wall-clock milliseconds the last call took to settle (success
   *  or failure), or null when no call has run yet this process. */
  lastCallMs: number | null;
  /** Number of failed model calls recorded this process (0 when every
   *  call so far succeeded or none has run). */
  failures: number;
  /** Most recent failed calls, oldest first (max 5). Each entry
   *  carries only the safe diagnostic message — the client never puts
   *  the key or a response body into a diagnostic. Empty when no call
   *  has failed this process. */
  lastFailures: AnthropicDiagnostic[];
  /** The API key's expiry status (Phase 3, forced completion):
   *  read from ANTHROPIC_API_KEY_EXPIRES_AT (YYYY-MM-DD). T-7 is
   *  "expiring-soon", T-1 is "expiring-tomorrow", the expiry day
   *  and later is "expired", unset/malformed is "unknown". The
   *  expiry date is not a secret and may appear here; the key
   *  itself never does. */
  keyExpiry: AnthropicKeyExpiry;
}

export function getAnthropicStatus(): AnthropicStatus {
  const diagnostics = getAnthropicDiagnostics();
  const stats = getAnthropicCallStats();
  return {
    model: getAnthropicModel(),
    callsAttempted: stats.callsAttempted,
    lastCallMs: stats.lastCallMs,
    failures: diagnostics.length,
    lastFailures: diagnostics.slice(-5),
    keyExpiry: getAnthropicKeyExpiry(),
  };
}

/**
 * Startup key-expiry alert (Phase 3): logs one console.warn per
 *  process when the Anthropic key is expiring or expired. Called
 *  from GET /api/status — the first status call in a process is the
 *  closest thing this app has to a startup hook. Email alerting is
 *  not available (SMTP is unconfigured), so the log line plus the
 *  keyExpiry field above are the alert.
 */
export function logAnthropicKeyExpiryAlertOnce(): void {
  maybeLogAnthropicKeyExpiryAlert();
}
