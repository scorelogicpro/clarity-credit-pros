/**
 * Twilio SMS delivery — server-side only (DEPLOY.md Step 3).
 *
 * The single place that knows about the Twilio Messages API. Plain
 * `fetch` — no SDK dependency, the same precedent as the Anthropic
 * client. POSTs an application/x-www-form-urlencoded message to
 * /2010-04-01/Accounts/{AccountSid}/Messages.json with HTTP Basic
 * auth (Account SID as username, Auth Token as password).
 *
 * Rules:
 * - The Auth Token comes only from `process.env.TWILIO_AUTH_TOKEN`,
 *   read at call time, server-side only. It is never returned, never
 *   logged, and never appears in any error message, diagnostic, or
 *   API response. Error messages carry the HTTP status only — never
 *   a response body.
 * - The gate runs first: without TWILIO_ACCOUNT_SID +
 *   TWILIO_AUTH_TOKEN + TWILIO_FROM_NUMBER the send refuses with
 *   PROVIDER_NOT_CONFIGURED.
 * - Success is evidenced ONLY by HTTP 201 with a Message SID in the
 *   response. Anything else is a typed failure.
 * - 429 / 5xx / network / timeout failures are transient and retried
 *   (max 3 attempts); other 4xx failures (invalid number, unverified
 *   number, bad auth) fail immediately.
 * - Tests inject a fake fetch via `__setTwilioFetchForTests`; no test
 *   ever calls the live API and no real credential ever appears in a
 *   test.
 */

import { createHmac, timingSafeEqual } from "crypto";

export const TWILIO_API_VERSION = "2010-04-01";
/** Per-attempt timeout, mirroring the SMTP client. */
export const TWILIO_TIMEOUT_MS = 15_000;
/** Total attempts for a transient failure (initial try + retries). */
export const TWILIO_MAX_ATTEMPTS = 3;

export interface TwilioConfig {
  accountSid: string;
  /** Read at call time; never logged or returned. */
  authToken: string | null;
  fromNumber: string;
}

export type TwilioSendResult =
  | {
      ok: true;
      /** The Twilio Message SID (SM...), the delivery receipt. */
      messageSid: string;
      /** Safe provider response, e.g. "201 Created (sid SM...)". */
      providerResponse: string;
    }
  | {
      ok: false;
      error: {
        code: string;
        /** True when a later retry could succeed. */
        transient: boolean;
        /** Safe to surface: codes only, never the token or body. */
        message: string;
      };
    };

export function getTwilioConfig(): TwilioConfig {
  const env = process.env;
  return {
    accountSid: env.TWILIO_ACCOUNT_SID ?? "",
    authToken: env.TWILIO_AUTH_TOKEN && env.TWILIO_AUTH_TOKEN.length > 0 ? env.TWILIO_AUTH_TOKEN : null,
    fromNumber: env.TWILIO_FROM_NUMBER ?? "",
  };
}

/** True only when Account SID, Auth Token, and From number are set. */
export function isTwilioConfigured(): boolean {
  const config = getTwilioConfig();
  return config.accountSid.length > 0 && config.authToken !== null && config.fromNumber.length > 0;
}

/** E.164: "+" followed by 8–15 digits, first digit 1–9. */
const E164_RE = /^\+[1-9]\d{7,14}$/;

export function validE164(number: string | undefined | null): boolean {
  return Boolean(number) && E164_RE.test((number ?? "").trim());
}

/**
 * Validate a Twilio webhook request signature (F-S5-05, inbound
 * STOP webhook). Twilio signs every webhook: HMAC-SHA1 of the full
 * request URL concatenated with the POST parameters sorted by key
 * (key + value, no separators), keyed by the Auth Token, base64
 * encoded, sent as the `X-Twilio-Signature` header. No SDK is
 * needed — `crypto` is enough, the same precedent as the plain-fetch
 * Twilio client.
 *
 * Returns `{ ok: true }` when the signature matches, `{ ok: false,
 * reason }` otherwise. When no Auth Token is configured the
 * signature cannot be checked: this returns `{ ok: false, reason:
 * "TWILIO_AUTH_TOKEN is not configured, so the signature cannot be
 * validated." }` and the caller must decide — the webhook route
 * accepts unsigned requests in that case (dev/test only) and says
 * so in its response. The token is never logged or returned.
 */
export function verifyTwilioSignature(input: {
  url: string;
  params: Record<string, string>;
  signature: string | null | undefined;
}): { ok: boolean; reason: string } {
  const config = getTwilioConfig();
  if (!config.authToken) {
    return { ok: false, reason: "TWILIO_AUTH_TOKEN is not configured, so the signature cannot be validated." };
  }
  if (!input.signature) {
    return { ok: false, reason: "No X-Twilio-Signature header was sent with the request." };
  }
  const data = input.url + Object.keys(input.params).sort().map((k) => k + input.params[k]).join("");
  const expected = createHmac("sha1", config.authToken).update(data, "utf8").digest("base64");
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(input.signature, "utf8");
  if (expectedBuf.length !== actualBuf.length) {
    return { ok: false, reason: "The X-Twilio-Signature header does not match the request." };
  }
  if (!timingSafeEqual(expectedBuf, actualBuf)) {
    return { ok: false, reason: "The X-Twilio-Signature header does not match the request." };
  }
  return { ok: true, reason: "Signature validated against the Twilio Auth Token." };
}

type FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}>;

let testFetch: FetchFn | null = null;

/** While true, sendText returns PROVIDER_NOT_CONFIGURED without
 *  touching the network. Fixture builders set this while seeding
 *  synthetic data, mirroring suspendAnthropicCalls(): synthetic runs
 *  must never send a real text. */
let sendsSuspended = false;

export function suspendTwilioSends(): void {
  sendsSuspended = true;
}

export function resumeTwilioSends(): void {
  sendsSuspended = false;
}

export function areTwilioSendsSuspended(): boolean {
  return sendsSuspended;
}

export function __setTwilioFetchForTests(fetchFn: FetchFn | null): void {
  testFetch = fetchFn;
}

export function __resetTwilioForTests(): void {
  testFetch = null;
  sendsSuspended = false;
}

function classifyStatus(status: number): TwilioSendResult {
  if (status === 401 || status === 403) {
    return {
      ok: false,
      error: {
        code: "TWILIO_AUTH_FAILED",
        transient: false,
        message: `Twilio rejected the request (HTTP ${status}) — the Account SID or Auth Token is invalid.`,
      },
    };
  }
  if (status === 429 || status >= 500) {
    return {
      ok: false,
      error: {
        code: "TWILIO_DELIVERY_FAILED",
        transient: true,
        message: `Twilio was temporarily unavailable (HTTP ${status}).`,
      },
    };
  }
  return {
    ok: false,
    error: {
      code: "TWILIO_DELIVERY_FAILED",
      transient: false,
      message: `Twilio refused the message (HTTP ${status}).`,
    },
  };
}

async function attemptSend(
  config: { accountSid: string; authToken: string; fromNumber: string },
  to: string,
  body: string,
  timeoutMs: number,
): Promise<TwilioSendResult> {
  const url = `https://api.twilio.com/${TWILIO_API_VERSION}/Accounts/${encodeURIComponent(config.accountSid)}/Messages.json`;
  const controller = new AbortController();
  let rejectTimeout: (error: Error) => void = () => undefined;
  const timeout = new Promise<never>((_, reject) => {
    rejectTimeout = reject;
  });
  const timer = setTimeout(() => {
    controller.abort();
    rejectTimeout(new Error("twilio-timeout"));
  }, timeoutMs);
  try {
    const fetchFn: FetchFn =
      testFetch ??
      ((requestUrl: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) =>
        fetch(requestUrl, init) as Promise<{ ok: boolean; status: number; text: () => Promise<string> }>);
    const form = new URLSearchParams({ From: config.fromNumber, To: to, Body: body }).toString();
    const credentials = Buffer.from(`${config.accountSid}:${config.authToken}`, "utf8").toString("base64");
    const response = await Promise.race([
      fetchFn(url, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          authorization: `Basic ${credentials}`,
        },
        body: form,
        signal: controller.signal,
      }),
      timeout,
    ]);
    if (response.status !== 201) {
      return classifyStatus(response.status);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(await response.text());
    } catch {
      return {
        ok: false,
        error: {
          code: "TWILIO_DELIVERY_FAILED",
          transient: false,
          message: "Twilio returned HTTP 201 with a response that is not valid JSON.",
        },
      };
    }
    const sid = (parsed as { sid?: unknown } | null)?.sid;
    if (typeof sid !== "string" || sid.length === 0) {
      return {
        ok: false,
        error: {
          code: "TWILIO_DELIVERY_FAILED",
          transient: false,
          message: "Twilio returned HTTP 201 without a Message SID.",
        },
      };
    }
    return { ok: true, messageSid: sid, providerResponse: `201 Created (sid ${sid})` };
  } catch (error) {
    if (
      (error instanceof Error && error.name === "AbortError") ||
      (error instanceof Error && error.message === "twilio-timeout")
    ) {
      return {
        ok: false,
        error: { code: "TWILIO_TIMEOUT", transient: true, message: "Twilio request timed out." },
      };
    }
    return {
      ok: false,
      error: { code: "TWILIO_DELIVERY_FAILED", transient: true, message: "Could not reach Twilio." },
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Send one SMS. Returns `{ ok: true, messageSid }` ONLY on HTTP 201
 * with a Message SID; otherwise a typed failure. Transient failures
 * are retried (max TWILIO_MAX_ATTEMPTS attempts); permanent failures
 * return immediately. Never throws. The Auth Token never appears in
 * any returned value.
 */
export async function sendText(
  input: { to: string; body: string },
  options?: { timeoutMs?: number },
): Promise<TwilioSendResult> {
  if (sendsSuspended) {
    return {
      ok: false,
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        transient: false,
        message: "Text sends are suspended while synthetic fixture data is seeding.",
      },
    };
  }
  const to = (input.to ?? "").trim();
  if (!validE164(to)) {
    return {
      ok: false,
      error: {
        code: "INVALID_RECIPIENT",
        transient: false,
        message: "Recipient phone number is missing or not valid E.164.",
      },
    };
  }
  const config = getTwilioConfig();
  if (!config.authToken) {
    return {
      ok: false,
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        transient: false,
        message:
          "No text provider is configured. This send was gated and approved, but not delivered. " +
          "Status: Awaiting Integration.",
      },
    };
  }
  if (config.accountSid.length === 0 || config.fromNumber.length === 0) {
    return {
      ok: false,
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        transient: false,
        message: "TWILIO_ACCOUNT_SID and TWILIO_FROM_NUMBER must be set alongside TWILIO_AUTH_TOKEN.",
      },
    };
  }
  const timeoutMs = options?.timeoutMs ?? TWILIO_TIMEOUT_MS;
  let last: TwilioSendResult = {
    ok: false,
    error: { code: "TWILIO_DELIVERY_FAILED", transient: false, message: "Twilio send failed." },
  };
  for (let attempt = 1; attempt <= TWILIO_MAX_ATTEMPTS; attempt += 1) {
    last = await attemptSend(
      { accountSid: config.accountSid, authToken: config.authToken, fromNumber: config.fromNumber },
      to,
      input.body,
      timeoutMs,
    );
    if (last.ok) return last;
    if (!last.error.transient) return last;
    // Transient: retry until the attempt budget is spent.
  }
  return last;
}
