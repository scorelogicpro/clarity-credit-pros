/**
 * Telnyx fax delivery — server-side only (Phase 2, item 2).
 *
 * The single place that knows about the Telnyx Programmable Fax
 * API. Plain `fetch` — no SDK dependency, the same precedent as
 * the Anthropic and Twilio clients.
 *
 * Verified against Telnyx's published API reference
 * (developers.telnyx.com, read 2026-11-21):
 * - Send a fax: POST https://api.telnyx.com/v2/faxes, Bearer
 *   TELNYX_API_KEY, body { connection_id, from, to, media_url };
 *   a queued fax answers HTTP 202 with data.id. Webhooks follow:
 *   fax.queued, fax.media.processed, fax.sending.started,
 *   fax.delivered, fax.failed.
 * - Number search: GET /v2/available_phone_numbers with
 *   filter[country_code] (required) and optional filters.
 * - Number order: POST /v2/number_orders with
 *   { phone_numbers: [{ phone_number }], connection_id }.
 * - Webhook signatures: Ed25519, headers
 *   telnyx-signature-ed25519 + telnyx-timestamp, public key
 *   TELNYX_PUBLIC_KEY (the portal's public key — not the API key).
 *   The signed payload is `${timestamp}.${rawBody}`.
 *
 * Rules:
 * - The API key comes only from `process.env.TELNYX_API_KEY`,
 *   read at call time, server-side only. It is never returned,
 *   never logged, and never appears in any error message,
 *   diagnostic, or API response.
 * - The gate runs first: without TELNYX_API_KEY +
 *   TELNYX_FAX_CONNECTION_ID + TELNYX_FAX_FROM_NUMBER the send
 *   refuses with MISSING_CREDENTIAL. Nothing is faxed, and no
 *   number is ordered, without credentials.
 * - Success is evidenced ONLY by HTTP 202 with a fax id in the
 *   response. Anything else is a typed failure.
 * - 429 / 5xx / network / timeout failures are transient and
 *   retried (max 3 attempts); other 4xx failures fail immediately.
 * - Ordering a number is a billing action (numbers cost ~$1/mo):
 *   the function is the mechanism only — it is never called by
 *   the app on its own; the owner orders the number.
 * - Tests inject a fake fetch via `__setTelnyxFetchForTests`; no
 *   test ever calls the live API and no real credential ever
 *   appears in a test. The webhook verifier is tested with a
 *   freshly generated Ed25519 keypair, never a real key.
 */

import { createPublicKey, verify as cryptoVerify, type KeyObject } from "crypto";

export const TELNYX_API_BASE = "https://api.telnyx.com/v2";
/** Per-attempt timeout, mirroring the SMTP/Twilio clients. */
export const TELNYX_TIMEOUT_MS = 15_000;
/** Total attempts for a transient failure (initial try + retries). */
export const TELNYX_MAX_ATTEMPTS = 3;

export interface TelnyxConfig {
  apiKey: string | null;
  faxConnectionId: string;
  faxFromNumber: string;
  /** Webhook public key (not the API key); null when unset. */
  publicKey: string | null;
}

export type TelnyxFaxResult =
  | {
      ok: true;
      /** The Telnyx fax id — the receipt for the queued fax. */
      faxId: string;
      providerResponse: string;
    }
  | {
      ok: false;
      error: {
        code: string;
        /** True when a later retry could succeed. */
        transient: boolean;
        /** Safe to surface: codes only, never the key or body. */
        message: string;
      };
    };

export function getTelnyxConfig(): TelnyxConfig {
  const env = process.env;
  return {
    apiKey: env.TELNYX_API_KEY && env.TELNYX_API_KEY.length > 0 ? env.TELNYX_API_KEY : null,
    faxConnectionId: env.TELNYX_FAX_CONNECTION_ID ?? "",
    faxFromNumber: env.TELNYX_FAX_FROM_NUMBER ?? "",
    publicKey: env.TELNYX_PUBLIC_KEY && env.TELNYX_PUBLIC_KEY.length > 0 ? env.TELNYX_PUBLIC_KEY : null,
  };
}

/** True only when API key, fax connection id, and fax from-number are set. */
export function isTelnyxConfigured(): boolean {
  const config = getTelnyxConfig();
  return config.apiKey !== null && config.faxConnectionId.length > 0 && config.faxFromNumber.length > 0;
}

export type TelnyxHealthState = "MISSING_CREDENTIAL" | "CONFIGURED_UNVERIFIED";

export interface TelnyxHealth {
  state: TelnyxHealthState;
  /** Credential env vars still missing. */
  missing: string[];
  /** True when a fax from-number is assigned (TELNYX_FAX_FROM_NUMBER set). */
  faxNumberAssigned: boolean;
  /** True when the webhook public key is set (delivery webhooks are verifiable). */
  webhookPublicKeyConfigured: boolean;
  note: string;
}

/**
 * Telnyx health check: MISSING_CREDENTIAL until the API key, fax
 * connection id, and fax from-number are all set;
 * CONFIGURED_UNVERIFIED after that — never "verified" until a
 * real fax is queued and a real webhook is verified.
 */
export function telnyxHealth(): TelnyxHealth {
  const config = getTelnyxConfig();
  const missing: string[] = [];
  if (config.apiKey === null) missing.push("TELNYX_API_KEY");
  if (config.faxConnectionId.length === 0) missing.push("TELNYX_FAX_CONNECTION_ID");
  if (config.faxFromNumber.length === 0) missing.push("TELNYX_FAX_FROM_NUMBER");
  if (missing.length > 0) {
    return {
      state: "MISSING_CREDENTIAL",
      missing,
      faxNumberAssigned: config.faxFromNumber.length > 0,
      webhookPublicKeyConfigured: config.publicKey !== null,
      note: `Telnyx fax is not connected — missing ${missing.join(", ")}. Fax sending is not connected yet, so no fax was sent.`,
    };
  }
  return {
    state: "CONFIGURED_UNVERIFIED",
    missing: [],
    faxNumberAssigned: true,
    webhookPublicKeyConfigured: config.publicKey !== null,
    note:
      "Telnyx credentials are set (API key + fax connection + fax from-number). CONFIGURED_UNVERIFIED — no live fax has been queued and no live webhook has been verified from this process." +
      (config.publicKey === null ? " Webhook signatures cannot be verified (TELNYX_PUBLIC_KEY unset) — set it in Render so the webhook refuses unsigned deliveries." : ""),
  };
}

/** E.164: "+" followed by 8–15 digits, first digit 1–9. */
const E164_RE = /^\+[1-9]\d{7,14}$/;

export function validE164(number: string | undefined | null): boolean {
  return Boolean(number) && E164_RE.test((number ?? "").trim());
}

type FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}>;

let testFetch: FetchFn | null = null;

export function __setTelnyxFetchForTests(fetchFn: FetchFn | null): void {
  testFetch = fetchFn;
}

export function __resetTelnyxForTests(): void {
  testFetch = null;
  faxEvents.length = 0;
}

function defaultFetch(
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal },
): Promise<{ ok: boolean; status: number; text: () => Promise<string> }> {
  return fetch(url, init) as Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;
}

function classifyStatus(status: number): TelnyxFaxResult {
  if (status === 401 || status === 403) {
    return {
      ok: false,
      error: {
        code: "TELNYX_AUTH_FAILED",
        transient: false,
        message: `Telnyx rejected the request (HTTP ${status}) — the API key or connection id is invalid.`,
      },
    };
  }
  if (status === 429 || status >= 500) {
    return {
      ok: false,
      error: {
        code: "TELNYX_DELIVERY_FAILED",
        transient: true,
        message: `Telnyx was temporarily unavailable (HTTP ${status}).`,
      },
    };
  }
  return {
    ok: false,
    error: {
      code: "TELNYX_DELIVERY_FAILED",
      transient: false,
      message: `Telnyx refused the fax (HTTP ${status}).`,
    },
  };
}

async function attemptSendFax(
  config: { apiKey: string; faxConnectionId: string; faxFromNumber: string },
  input: { to: string; mediaUrl?: string; mediaName?: string },
  timeoutMs: number,
): Promise<TelnyxFaxResult> {
  const url = `${TELNYX_API_BASE}/faxes`;
  const controller = new AbortController();
  let rejectTimeout: (error: Error) => void = () => undefined;
  const timeout = new Promise<never>((_, reject) => {
    rejectTimeout = reject;
  });
  const timer = setTimeout(() => {
    controller.abort();
    rejectTimeout(new Error("telnyx-timeout"));
  }, timeoutMs);
  try {
    const fetchFn: FetchFn = testFetch ?? defaultFetch;
    const body: Record<string, string> = {
      connection_id: config.faxConnectionId,
      from: config.faxFromNumber,
      to: input.to,
    };
    if (input.mediaUrl) body.media_url = input.mediaUrl;
    if (input.mediaName) body.media_name = input.mediaName;
    const response = await Promise.race([
      fetchFn(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      }),
      timeout,
    ]);
    if (response.status !== 202) {
      return classifyStatus(response.status);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(await response.text());
    } catch {
      return {
        ok: false,
        error: {
          code: "TELNYX_DELIVERY_FAILED",
          transient: false,
          message: "Telnyx returned HTTP 202 with a response that is not valid JSON.",
        },
      };
    }
    const faxId = (parsed as { data?: { id?: unknown } } | null)?.data?.id;
    if (typeof faxId !== "string" || faxId.length === 0) {
      return {
        ok: false,
        error: {
          code: "TELNYX_DELIVERY_FAILED",
          transient: false,
          message: "Telnyx returned HTTP 202 without a fax id.",
        },
      };
    }
    return { ok: true, faxId, providerResponse: `202 Accepted (fax ${faxId})` };
  } catch (error) {
    if (
      (error instanceof Error && error.name === "AbortError") ||
      (error instanceof Error && error.message === "telnyx-timeout")
    ) {
      return {
        ok: false,
        error: { code: "TELNYX_TIMEOUT", transient: true, message: "Telnyx request timed out." },
      };
    }
    return {
      ok: false,
      error: { code: "TELNYX_DELIVERY_FAILED", transient: true, message: "Could not reach Telnyx." },
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Send one fax. The document travels as `mediaUrl` (a URL Telnyx
 * fetches — PDF, TIFF, JPEG, PNG, DOC, DOCX, RTF, or TXT) or as a
 * previously uploaded `mediaName`. Returns `{ ok: true, faxId }`
 * ONLY on HTTP 202 with a fax id; otherwise a typed failure.
 * Transient failures are retried (max TELNYX_MAX_ATTEMPTS
 * attempts); permanent failures return immediately. Never throws.
 * The API key never appears in any returned value.
 */
export async function sendFax(
  input: { to: string; mediaUrl?: string; mediaName?: string },
  options?: { timeoutMs?: number },
): Promise<TelnyxFaxResult> {
  const to = (input.to ?? "").trim();
  if (!validE164(to)) {
    return {
      ok: false,
      error: {
        code: "INVALID_RECIPIENT",
        transient: false,
        message: "Recipient fax number is missing or not valid E.164.",
      },
    };
  }
  if (!input.mediaUrl && !input.mediaName) {
    return {
      ok: false,
      error: {
        code: "INVALID_DOCUMENT",
        transient: false,
        message: "A fax needs a document: a media_url or a previously uploaded media_name.",
      },
    };
  }
  const config = getTelnyxConfig();
  if (config.apiKey === null || config.faxConnectionId.length === 0 || config.faxFromNumber.length === 0) {
    return {
      ok: false,
      error: {
        code: "MISSING_CREDENTIAL",
        transient: false,
        message:
          "Telnyx fax is not connected — TELNYX_API_KEY, TELNYX_FAX_CONNECTION_ID, and TELNYX_FAX_FROM_NUMBER must all be set. No fax was sent.",
      },
    };
  }
  const timeoutMs = options?.timeoutMs ?? TELNYX_TIMEOUT_MS;
  let last: TelnyxFaxResult = {
    ok: false,
    error: { code: "TELNYX_DELIVERY_FAILED", transient: false, message: "Telnyx fax failed." },
  };
  for (let attempt = 1; attempt <= TELNYX_MAX_ATTEMPTS; attempt += 1) {
    last = await attemptSendFax(
      { apiKey: config.apiKey, faxConnectionId: config.faxConnectionId, faxFromNumber: config.faxFromNumber },
      input,
      timeoutMs,
    );
    if (last.ok) return last;
    if (!last.error.transient) return last;
  }
  return last;
}

// ---------------------------------------------------------------------------
// Number assignment: search + order (Telnyx Numbers API).
// ---------------------------------------------------------------------------

export interface AvailableTelnyxNumber {
  phoneNumber: string;
  features: string[];
  /** Monthly price in USD when the API reports one, else null. */
  monthlyPrice: number | null;
}

export type TelnyxNumberSearchResult =
  | { ok: true; numbers: AvailableTelnyxNumber[] }
  | { ok: false; error: { code: string; transient: boolean; message: string } };

/**
 * Search Telnyx inventory for available numbers (GET
 * /v2/available_phone_numbers). Read-only: searching buys
 * nothing. Fax runs over a voice-capable number, so the default
 * feature filter is ["voice"]; the caller may pass others
 * (e.g. ["voice", "sms"]). Refuses MISSING_CREDENTIAL without an
 * API key.
 */
export async function searchAvailableFaxNumbers(input: {
  countryCode?: string;
  areaCode?: string;
  features?: string[];
  limit?: number;
}): Promise<TelnyxNumberSearchResult> {
  const config = getTelnyxConfig();
  if (config.apiKey === null) {
    return {
      ok: false,
      error: {
        code: "MISSING_CREDENTIAL",
        transient: false,
        message: "Telnyx is not connected — TELNYX_API_KEY must be set to search for numbers.",
      },
    };
  }
  const params = new URLSearchParams();
  params.set("filter[country_code]", input.countryCode ?? "US");
  params.set("filter[phone_number_type]", "local");
  if (input.areaCode) params.set("filter[national_destination_code]", input.areaCode);
  for (const feature of input.features ?? ["voice"]) params.append("filter[features][]", feature);
  params.set("filter[limit]", String(input.limit ?? 10));
  const url = `${TELNYX_API_BASE}/available_phone_numbers?${params.toString()}`;
  try {
    const fetchFn: FetchFn = testFetch ?? defaultFetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TELNYX_TIMEOUT_MS);
    try {
      const response = await fetchFn(url, {
        method: "GET",
        headers: { authorization: `Bearer ${config.apiKey}` },
        signal: controller.signal,
      });
      if (!response.ok) {
        const classified = classifyStatus(response.status);
        // classifyStatus only ever returns the failure branch.
        if (!classified.ok) return { ok: false, error: classified.error };
        return { ok: false, error: { code: "TELNYX_DELIVERY_FAILED", transient: false, message: `Telnyx refused the number search (HTTP ${response.status}).` } };
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(await response.text());
      } catch {
        return { ok: false, error: { code: "TELNYX_DELIVERY_FAILED", transient: false, message: "Telnyx returned a number search response that is not valid JSON." } };
      }
      const data = (parsed as { data?: unknown[] } | null)?.data;
      if (!Array.isArray(data)) return { ok: false, error: { code: "TELNYX_DELIVERY_FAILED", transient: false, message: "Telnyx returned a number search response without a data list." } };
      const numbers: AvailableTelnyxNumber[] = data
        .map((entry) => {
          const record = entry as { phone_number?: unknown; features?: unknown; monthly_price?: unknown };
          if (typeof record.phone_number !== "string") return null;
          return {
            phoneNumber: record.phone_number,
            features: Array.isArray(record.features) ? record.features.filter((f): f is string => typeof f === "string") : [],
            monthlyPrice: typeof record.monthly_price === "number" ? record.monthly_price : null,
          };
        })
        .filter((n): n is AvailableTelnyxNumber => n !== null);
      return { ok: true, numbers };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { ok: false, error: { code: "TELNYX_DELIVERY_FAILED", transient: true, message: "Could not reach Telnyx." } };
  }
}

export type TelnyxNumberOrderResult =
  | { ok: true; orderId: string; phoneNumbers: string[] }
  | { ok: false; error: { code: string; transient: boolean; message: string } };

/**
 * Order (buy) a phone number found by searchAvailableFaxNumbers
 * (POST /v2/number_orders). This is a BILLING action — numbers
 * cost about $1/month — so nothing in the app calls it on its
 * own; the owner calls it once, then records the bought number as
 * TELNYX_FAX_FROM_NUMBER. Refuses MISSING_CREDENTIAL without an
 * API key. The ordered number must come from a prior search.
 */
export async function orderFaxNumber(input: {
  phoneNumber: string;
  connectionId?: string;
}): Promise<TelnyxNumberOrderResult> {
  const config = getTelnyxConfig();
  if (config.apiKey === null) {
    return {
      ok: false,
      error: {
        code: "MISSING_CREDENTIAL",
        transient: false,
        message: "Telnyx is not connected — TELNYX_API_KEY must be set to order a number.",
      },
    };
  }
  const phoneNumber = (input.phoneNumber ?? "").trim();
  if (!validE164(phoneNumber)) {
    return {
      ok: false,
      error: { code: "INVALID_RECIPIENT", transient: false, message: "The number to order is missing or not valid E.164." },
    };
  }
  const connectionId = input.connectionId ?? config.faxConnectionId;
  try {
    const fetchFn: FetchFn = testFetch ?? defaultFetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TELNYX_TIMEOUT_MS);
    try {
      const response = await fetchFn(`${TELNYX_API_BASE}/number_orders`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          phone_numbers: [{ phone_number: phoneNumber }],
          ...(connectionId ? { connection_id: connectionId } : {}),
        }),
        signal: controller.signal,
      });
      if (response.status !== 201 && response.status !== 200) {
        const classified = classifyStatus(response.status);
        // classifyStatus only ever returns the failure branch.
        if (!classified.ok) return { ok: false, error: classified.error };
        return { ok: false, error: { code: "TELNYX_DELIVERY_FAILED", transient: false, message: `Telnyx refused the number order (HTTP ${response.status}).` } };
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(await response.text());
      } catch {
        return { ok: false, error: { code: "TELNYX_DELIVERY_FAILED", transient: false, message: "Telnyx returned a number order response that is not valid JSON." } };
      }
      const data = (parsed as { data?: { id?: unknown; phone_numbers?: unknown[] } } | null)?.data;
      const orderId = data?.id;
      if (typeof orderId !== "string" || orderId.length === 0) {
        return { ok: false, error: { code: "TELNYX_DELIVERY_FAILED", transient: false, message: "Telnyx accepted the number order but returned no order id." } };
      }
      const ordered = data && Array.isArray(data.phone_numbers)
        ? data.phone_numbers
            .map((n) => (n as { phone_number?: unknown })?.phone_number)
            .filter((n): n is string => typeof n === "string")
        : [phoneNumber];
      return { ok: true, orderId, phoneNumbers: ordered };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { ok: false, error: { code: "TELNYX_DELIVERY_FAILED", transient: true, message: "Could not reach Telnyx." } };
  }
}

// ---------------------------------------------------------------------------
// Fax receipt: webhook signature verification + in-memory event log.
// ---------------------------------------------------------------------------

/** Telnyx fax webhook event types (Programmable Fax API). */
export const TELNYX_FAX_EVENTS = [
  "fax.queued",
  "fax.media.processed",
  "fax.sending.started",
  "fax.delivered",
  "fax.failed",
] as const;

export type TelnyxFaxEventType = (typeof TELNYX_FAX_EVENTS)[number];

export interface TelnyxFaxEvent {
  faxId: string;
  eventType: string;
  occurredAt: string;
  /** True when the event arrived with a verified Ed25519 signature. */
  signatureVerified: boolean;
  failureReason: string | null;
  receivedAt: string;
}

const faxEvents: TelnyxFaxEvent[] = [];

/** Record a fax webhook event (in-memory, same pattern as the other stores). */
export function recordTelnyxFaxEvent(event: Omit<TelnyxFaxEvent, "receivedAt">): TelnyxFaxEvent {
  const recorded: TelnyxFaxEvent = { ...event, receivedAt: new Date().toISOString() };
  faxEvents.push(recorded);
  return recorded;
}

export function listTelnyxFaxEvents(faxId?: string): TelnyxFaxEvent[] {
  return faxId ? faxEvents.filter((e) => e.faxId === faxId) : [...faxEvents];
}

/** Latest event type for a fax, or "unknown" when nothing arrived yet. */
export function getTelnyxFaxStatus(faxId: string): string {
  const events = faxEvents.filter((e) => e.faxId === faxId);
  return events.length > 0 ? events[events.length - 1].eventType : "unknown";
}

function telnyxPublicKeyObject(): KeyObject | null {
  const raw = getTelnyxConfig().publicKey;
  if (!raw) return null;
  try {
    if (raw.includes("BEGIN")) return createPublicKey(raw);
    const buf = Buffer.from(raw.trim(), "base64");
    if (buf.length !== 32) return null;
    return createPublicKey({
      key: { kty: "OKP", crv: "Ed25519", x: buf.toString("base64url") },
      format: "jwk",
    });
  } catch {
    return null;
  }
}

/**
 * Verify a Telnyx webhook signature. Telnyx signs every webhook
 * with Ed25519: the signed payload is `${timestamp}.${rawBody}`,
 * the signature is the `telnyx-signature-ed25519` header
 * (base64), and the timestamp is the `telnyx-timestamp` header
 * (Unix seconds, or milliseconds — both are accepted). A
 * timestamp more than 5 minutes from now is rejected as a replay.
 * Returns `{ ok: false, reason }` when no public key is
 * configured — the webhook route accepts unsigned events in that
 * case (dev/test only) and says so in its response. The public key
 * is never logged or returned.
 */
export function verifyTelnyxSignature(input: {
  rawBody: string;
  signature: string | null | undefined;
  timestamp: string | null | undefined;
}): { ok: boolean; reason: string } {
  const key = telnyxPublicKeyObject();
  if (!key) {
    return { ok: false, reason: "TELNYX_PUBLIC_KEY is not configured, so the signature cannot be validated." };
  }
  if (!input.signature) {
    return { ok: false, reason: "No telnyx-signature-ed25519 header was sent with the request." };
  }
  if (!input.timestamp) {
    return { ok: false, reason: "No telnyx-timestamp header was sent with the request." };
  }
  const numeric = Number(input.timestamp);
  if (!Number.isFinite(numeric)) {
    return { ok: false, reason: "The telnyx-timestamp header is not a number." };
  }
  const timestampMs = numeric > 1e12 ? numeric : numeric * 1000;
  if (Math.abs(Date.now() - timestampMs) > 5 * 60 * 1000) {
    return { ok: false, reason: "The telnyx-timestamp header is more than 5 minutes from now — rejected as a possible replay." };
  }
  let signatureBuf: Buffer;
  try {
    signatureBuf = Buffer.from(input.signature, "base64");
  } catch {
    return { ok: false, reason: "The telnyx-signature-ed25519 header is not valid base64." };
  }
  let ok = false;
  try {
    ok = cryptoVerify(null, Buffer.from(`${input.timestamp}.${input.rawBody}`, "utf8"), key, signatureBuf);
  } catch {
    ok = false;
  }
  // crypto.verify compares Ed25519 signatures in constant time;
  // the boolean is the whole answer.
  return ok
    ? { ok: true, reason: "Signature validated against the Telnyx public key." }
    : { ok: false, reason: "The telnyx-signature-ed25519 header does not match the request." };
}
