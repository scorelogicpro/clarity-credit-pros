/**
 * AWS S3 file storage — server-side only (DEPLOY.md Step 3).
 *
 * S3 over plain `fetch` with AWS Signature Version 4 signing
 * implemented in this file (crypto via Node's built-in `crypto`
 * module). NO AWS SDK dependency — the same precedent as the
 * Anthropic client (plain fetch) and the SMTP client (raw net/tls).
 *
 * Documents here are sensitive consumer material — uploaded credit
 * reports (which may contain full SSNs) and generated dispute
 * letters — so the storage is private by design:
 * - Objects are written private, with server-side encryption
 *   requested on every PUT (`x-amz-server-side-encryption: AES256`).
 * - No public URL is ever produced. Downloads are short-lived
 *   presigned GET URLs (15 minutes) generated server-side.
 * - The bucket itself must be private (block all public access);
 *   see S3-REPORT.md for the bucket-creation steps.
 *
 * Rules:
 * - Credentials come only from `process.env.AWS_ACCESS_KEY_ID` /
 *   `AWS_SECRET_ACCESS_KEY`, read at call time, server-side only.
 *   The secret is used only inside the HMAC computation: it is never
 *   returned, never logged, and never appears in any error message,
 *   diagnostic, URL, header, or API response. Error messages carry
 *   HTTP statuses only — never a response body.
 * - The gate runs first: without AWS_ACCESS_KEY_ID +
 *   AWS_SECRET_ACCESS_KEY + S3_BUCKET every operation refuses with
 *   PROVIDER_NOT_CONFIGURED.
 * - Success is evidenced ONLY by the S3 HTTP status (200 for PUT/GET,
 *   200/204 for DELETE, 200 for HEAD). Anything else is a typed
 *   failure. A document is never recorded as stored-in-S3 without an
 *   S3 200 — the wiring layer (file-store.ts) sets the key only on
 *   `ok: true`.
 * - 5xx / timeout / network failures are transient and retried
 *   (max 3 attempts); 4xx failures fail immediately. PUT retries are
 *   safe: a PUT to the same key overwrites the same object.
 * - Tests inject a fake fetch via `__setS3FetchForTests`; no test
 *   ever calls the live API and no real credential ever appears in a
 *   test.
 */

import { createHash, createHmac } from "crypto";

/** Default region for the Clarity Credit Pros account. */
export const DEFAULT_AWS_REGION = "us-east-2";
export const S3_SERVICE = "s3";
/** Per-attempt timeout, mirroring the SMTP/Twilio clients. */
export const S3_TIMEOUT_MS = 15_000;
/** Total attempts for a transient failure (initial try + retries). */
export const S3_MAX_ATTEMPTS = 3;
/** Presigned download URLs live 15 minutes. */
export const S3_PRESIGN_EXPIRES_SECONDS = 900;
/** Largest single object this client will write (matches the
 *  25 MB upload cap in lib/onboarding/upload.ts). */
export const S3_MAX_OBJECT_BYTES = 25 * 1024 * 1024;
/** SHA-256 of the empty string — the payload hash for GET/HEAD/DELETE. */
export const EMPTY_PAYLOAD_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export interface S3Config {
  region: string;
  accessKeyId: string;
  /** Read at call time; never logged or returned. */
  secretAccessKey: string | null;
  bucket: string;
}

export interface S3Error {
  code: string;
  /** True when a later retry could succeed. */
  transient: boolean;
  /** Safe to surface: statuses only, never the secret or body. */
  message: string;
}

export type S3Result<T> = { ok: true; value: T } | { ok: false; error: S3Error };

export function getS3Config(): S3Config {
  const env = process.env;
  const region = (env.AWS_REGION ?? "").trim();
  return {
    region: region.length > 0 ? region : DEFAULT_AWS_REGION,
    accessKeyId: env.AWS_ACCESS_KEY_ID ?? "",
    secretAccessKey:
      env.AWS_SECRET_ACCESS_KEY && env.AWS_SECRET_ACCESS_KEY.length > 0 ? env.AWS_SECRET_ACCESS_KEY : null,
    bucket: env.S3_BUCKET ?? "",
  };
}

/** True only when access key, secret, and bucket are all present. */
export function isS3Configured(): boolean {
  const config = getS3Config();
  return config.accessKeyId.length > 0 && config.secretAccessKey !== null && config.bucket.length > 0;
}

// ---------------------------------------------------------------------------
// Signature Version 4 (pure functions — tested against the AWS
// published test vector in tests/s3-client.test.ts).
// ---------------------------------------------------------------------------

export function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

export function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

/** `20150830T123600Z` + `20150830` for a given instant (UTC). */
export function amzTimestamps(now: Date): { amzDate: string; dateStamp: string } {
  const pad = (n: number): string => String(n).padStart(2, "0");
  const year = now.getUTCFullYear();
  const month = pad(now.getUTCMonth() + 1);
  const day = pad(now.getUTCDate());
  return {
    amzDate: `${year}${month}${day}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(
      now.getUTCSeconds(),
    )}Z`,
    dateStamp: `${year}${month}${day}`,
  };
}

/**
 * RFC 3986 segment encoding: encodeURIComponent plus the characters
 * it leaves raw (`!'()*`), which SigV4 requires encoded.
 */
export function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Canonical URI: each `/`-separated segment encoded, slashes kept. */
export function canonicalUri(key: string): string {
  return `/${key.split("/").map(encodeSegment).join("/")}`;
}

/** Canonical query string: `name=value` pairs, sorted by name. */
export function canonicalQueryString(params: Array<[string, string]>): string {
  return [...params]
    .sort(([aName], [bName]) => (aName < bName ? -1 : aName > bName ? 1 : 0))
    .map(([name, value]) => `${encodeSegment(name)}=${encodeSegment(value)}`)
    .join("&");
}

export interface SignRequestInput {
  method: string;
  host: string;
  /** Already-encoded canonical URI, e.g. "/" or "/letters/abc/v1.txt". */
  path: string;
  /** Query params (raw, unencoded — encoding happens here). */
  query: Array<[string, string]>;
  /** Headers to sign: lowercase names → values as sent. */
  headers: Record<string, string>;
  /** Signed header names, sorted, lowercase, semicolon-joined. */
  signedHeaders: string;
  /** Hex SHA-256 of the payload, or "UNSIGNED-PAYLOAD". */
  payloadHash: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  service: string;
  /** Full `YYYYMMDDTHHMMSSZ` timestamp (UTC). */
  amzDate: string;
}

export interface SignedRequest {
  /** The exact canonical request string (for tests/diagnostics). */
  canonicalRequest: string;
  /** The exact string-to-sign (for tests/diagnostics). */
  stringToSign: string;
  /** Hex signature. */
  signature: string;
  /** Full `Authorization` header value. */
  authorization: string;
  /** `YYYYMMDD/region/service/aws4_request` scope. */
  scope: string;
}

export function signRequest(input: SignRequestInput): SignedRequest {
  const dateStamp = input.amzDate.slice(0, 8);
  const sortedHeaderNames = input.signedHeaders.split(";").filter(Boolean);
  const canonicalHeaders = sortedHeaderNames
    .map((name) => `${name}:${(input.headers[name] ?? "").trim().replace(/\s+/g, " ")}\n`)
    .join("");
  const canonicalRequest = [
    input.method,
    input.path,
    canonicalQueryString(input.query),
    canonicalHeaders,
    input.signedHeaders,
    input.payloadHash,
  ].join("\n");
  const scope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", input.amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const kDate = hmacSha256(`AWS4${input.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, input.region);
  const kService = hmacSha256(kRegion, input.service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = hmacSha256(kSigning, stringToSign).toString("hex");
  return {
    canonicalRequest,
    stringToSign,
    signature,
    authorization:
      `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, ` +
      `SignedHeaders=${input.signedHeaders}, Signature=${signature}`,
    scope,
  };
}

// ---------------------------------------------------------------------------
// Transport (fake-fetch injection mirrors the SMTP/Twilio clients).
// ---------------------------------------------------------------------------

export type S3FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: Buffer; signal: AbortSignal },
) => Promise<{
  status: number;
  headers: { get: (name: string) => string | null };
  text: () => Promise<string>;
  arrayBuffer: () => Promise<ArrayBuffer>;
}>;

let testFetch: S3FetchFn | null = null;

/** While true, write operations refuse with PROVIDER_NOT_CONFIGURED
 *  without touching the network. Fixture builders set this while
 *  seeding synthetic data, mirroring suspendSmtpSends(): synthetic
 *  runs must never write to a real bucket. */
let writesSuspended = false;

export function suspendS3Writes(): void {
  writesSuspended = true;
}

export function resumeS3Writes(): void {
  writesSuspended = false;
}

export function areS3WritesSuspended(): boolean {
  return writesSuspended;
}

export function __setS3FetchForTests(fetchFn: S3FetchFn | null): void {
  testFetch = fetchFn;
}

export function __resetS3ForTests(): void {
  testFetch = null;
  writesSuspended = false;
}

function notConfigured(message: string): S3Error {
  return { code: "PROVIDER_NOT_CONFIGURED", transient: false, message };
}

function classifyStatus(status: number, operation: string): S3Error {
  if (status === 403) {
    return {
      code: "S3_AUTH_FAILED",
      transient: false,
      message: `S3 rejected the request (HTTP 403) — the access key, secret, or bucket permissions are invalid.`,
    };
  }
  if (status === 404) {
    return { code: "S3_NOT_FOUND", transient: false, message: `S3 object not found (HTTP 404) for ${operation}.` };
  }
  if (status >= 500) {
    return { code: "S3_DELIVERY_FAILED", transient: true, message: `S3 was temporarily unavailable (HTTP ${status}).` };
  }
  return { code: "S3_DELIVERY_FAILED", transient: false, message: `S3 refused the request (HTTP ${status}).` };
}

function objectUrl(config: S3Config, key: string): string {
  return `https://${config.bucket}.s3.${config.region}.amazonaws.com${canonicalUri(key)}`;
}

/**
 * One signed request attempt. Builds the SigV4 Authorization header,
 * runs the fetch with a per-attempt timeout, and returns the raw
 * response. Never throws for HTTP statuses; throws only on timeout /
 * network failure (classified by the caller).
 */
async function attemptFetch(
  config: Required<Pick<S3Config, "region" | "accessKeyId" | "bucket">> & { secretAccessKey: string },
  method: string,
  key: string,
  extraHeaders: Record<string, string>,
  payloadHash: string,
  body: Buffer | undefined,
  timeoutMs: number,
  now: Date,
): Promise<{ status: number; headers: { get: (name: string) => string | null }; text: () => Promise<string>; arrayBuffer: () => Promise<ArrayBuffer> }> {
  const host = `${config.bucket}.s3.${config.region}.amazonaws.com`;
  const { amzDate } = amzTimestamps(now);
  const headersToSign: Record<string, string> = {
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...extraHeaders,
  };
  const signedHeaders = Object.keys(headersToSign).sort().join(";");
  const signed = signRequest({
    method,
    host,
    path: canonicalUri(key),
    query: [],
    headers: headersToSign,
    signedHeaders,
    payloadHash,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region,
    service: S3_SERVICE,
    amzDate,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const fetchFn: S3FetchFn =
      testFetch ??
      (async (url: string, init: { method: string; headers: Record<string, string>; body?: Buffer; signal: AbortSignal }) => {
        const response = await fetch(url, {
          method: init.method,
          headers: init.headers,
          // fetch's BodyInit takes Uint8Array, not Buffer, under this
          // project's TS config.
          body: init.body ? new Uint8Array(init.body) : undefined,
          signal: init.signal,
        });
        return {
          status: response.status,
          headers: { get: (name: string) => response.headers.get(name) },
          text: () => response.text(),
          arrayBuffer: () => response.arrayBuffer(),
        };
      });
    return await fetchFn(objectUrl(config, key), {
      method,
      headers: { ...headersToSign, authorization: signed.authorization },
      body,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

interface AttemptOptions {
  timeoutMs: number;
  now: Date;
}

/**
 * Run one operation with the transient retry budget (max
 * S3_MAX_ATTEMPTS attempts). `run` performs a single attempt and
 * returns a typed result; a transient failure is retried, a
 * permanent failure returns immediately. Never throws.
 */
async function withRetries<T>(
  run: () => Promise<S3Result<T>>,
  isTransient: (result: S3Result<T>) => boolean,
): Promise<S3Result<T>> {
  let last: S3Result<T> = {
    ok: false,
    error: { code: "S3_DELIVERY_FAILED", transient: false, message: "S3 request failed." },
  };
  for (let attempt = 1; attempt <= S3_MAX_ATTEMPTS; attempt += 1) {
    last = await run();
    if (last.ok) return last;
    if (!isTransient(last)) return last;
    // Transient: retry until the attempt budget is spent.
  }
  return last;
}

function gateForWrite(): S3Error | null {
  if (writesSuspended) {
    return notConfigured("S3 writes are suspended while synthetic fixture data is seeding.");
  }
  const config = getS3Config();
  if (!config.secretAccessKey || config.accessKeyId.length === 0 || config.bucket.length === 0) {
    return notConfigured(
      "No S3 storage is configured. This write was gated, but not stored. Status: Awaiting Integration.",
    );
  }
  return null;
}

function gateForRead(): S3Error | null {
  const config = getS3Config();
  if (!config.secretAccessKey || config.accessKeyId.length === 0 || config.bucket.length === 0) {
    return notConfigured(
      "No S3 storage is configured. This read was gated, but not served. Status: Awaiting Integration.",
    );
  }
  return null;
}

function fullConfig(): Required<Pick<S3Config, "region" | "accessKeyId" | "bucket">> & { secretAccessKey: string } {
  const config = getS3Config();
  return {
    region: config.region,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey as string,
    bucket: config.bucket,
  };
}

function networkError(error: unknown): S3Error {
  if (error instanceof Error && (error.name === "AbortError" || error.message === "s3-timeout")) {
    return { code: "S3_TIMEOUT", transient: true, message: "S3 request timed out." };
  }
  return { code: "S3_DELIVERY_FAILED", transient: true, message: "Could not reach S3." };
}

// ---------------------------------------------------------------------------
// Operations.
// ---------------------------------------------------------------------------

export interface PutObjectValue {
  /** The ETag S3 returned, or null when the response carried none. */
  etag: string | null;
}

/**
 * PUT one object, private, with server-side encryption requested.
 * Returns `{ ok: true, etag }` ONLY on HTTP 200. Never throws.
 */
export async function putObject(
  input: { key: string; bytes: Buffer; contentType: string },
  options?: { timeoutMs?: number; now?: Date },
): Promise<S3Result<PutObjectValue>> {
  const gate = gateForWrite();
  if (gate) return { ok: false, error: gate };
  if (input.bytes.length > S3_MAX_OBJECT_BYTES) {
    return {
      ok: false,
      error: {
        code: "S3_OBJECT_TOO_LARGE",
        transient: false,
        message: `Object is larger than the ${S3_MAX_OBJECT_BYTES} byte limit.`,
      },
    };
  }
  const config = fullConfig();
  const timeoutMs = options?.timeoutMs ?? S3_TIMEOUT_MS;
  const now = options?.now ?? new Date();
  const payloadHash = sha256Hex(input.bytes);
  return withRetries(async (): Promise<S3Result<PutObjectValue>> => {
    try {
      const response = await attemptFetch(
        config,
        "PUT",
        input.key,
        {
          "content-type": input.contentType,
          "x-amz-server-side-encryption": "AES256",
        },
        payloadHash,
        input.bytes,
        timeoutMs,
        now,
      );
      if (response.status !== 200) return { ok: false, error: classifyStatus(response.status, "PUT") };
      return { ok: true, value: { etag: response.headers.get("etag") } };
    } catch (error) {
      return { ok: false, error: networkError(error) };
    }
  }, (result) => !result.ok && result.error.transient);
}

export interface GetObjectValue {
  bytes: Buffer;
  contentType: string | null;
}

/**
 * GET one object. Returns the bytes ONLY on HTTP 200. Never throws.
 */
export async function getObject(
  input: { key: string },
  options?: { timeoutMs?: number; now?: Date },
): Promise<S3Result<GetObjectValue>> {
  const gate = gateForRead();
  if (gate) return { ok: false, error: gate };
  const config = fullConfig();
  const timeoutMs = options?.timeoutMs ?? S3_TIMEOUT_MS;
  const now = options?.now ?? new Date();
  return withRetries(async (): Promise<S3Result<GetObjectValue>> => {
    try {
      const response = await attemptFetch(config, "GET", input.key, {}, EMPTY_PAYLOAD_HASH, undefined, timeoutMs, now);
      if (response.status !== 200) return { ok: false, error: classifyStatus(response.status, "GET") };
      const bytes = Buffer.from(await response.arrayBuffer());
      return { ok: true, value: { bytes, contentType: response.headers.get("content-type") } };
    } catch (error) {
      return { ok: false, error: networkError(error) };
    }
  }, (result) => !result.ok && result.error.transient);
}

/**
 * DELETE one object. HTTP 200 or 204 counts as deleted (S3 DELETE is
 * idempotent — deleting a missing key still succeeds). Never throws.
 */
export async function deleteObject(
  input: { key: string },
  options?: { timeoutMs?: number; now?: Date },
): Promise<S3Result<Record<string, never>>> {
  const gate = gateForWrite();
  if (gate) return { ok: false, error: gate };
  const config = fullConfig();
  const timeoutMs = options?.timeoutMs ?? S3_TIMEOUT_MS;
  const now = options?.now ?? new Date();
  return withRetries(async (): Promise<S3Result<Record<string, never>>> => {
    try {
      const response = await attemptFetch(
        config,
        "DELETE",
        input.key,
        {},
        EMPTY_PAYLOAD_HASH,
        undefined,
        timeoutMs,
        now,
      );
      if (response.status !== 200 && response.status !== 204) {
        return { ok: false, error: classifyStatus(response.status, "DELETE") };
      }
      return { ok: true, value: {} };
    } catch (error) {
      return { ok: false, error: networkError(error) };
    }
  }, (result) => !result.ok && result.error.transient);
}

export interface HeadObjectValue {
  exists: boolean;
  contentLength: number | null;
  contentType: string | null;
}

/**
 * HEAD one object. HTTP 200 → exists; HTTP 404 → does not exist (a
 * successful answer, not an error). Anything else is a typed failure.
 * Never throws.
 */
export async function headObject(
  input: { key: string },
  options?: { timeoutMs?: number; now?: Date },
): Promise<S3Result<HeadObjectValue>> {
  const gate = gateForRead();
  if (gate) return { ok: false, error: gate };
  const config = fullConfig();
  const timeoutMs = options?.timeoutMs ?? S3_TIMEOUT_MS;
  const now = options?.now ?? new Date();
  return withRetries(async (): Promise<S3Result<HeadObjectValue>> => {
    try {
      const response = await attemptFetch(
        config,
        "HEAD",
        input.key,
        {},
        EMPTY_PAYLOAD_HASH,
        undefined,
        timeoutMs,
        now,
      );
      if (response.status === 200) {
        const length = response.headers.get("content-length");
        return {
          ok: true,
          value: {
            exists: true,
            contentLength: length !== null ? Number.parseInt(length, 10) : null,
            contentType: response.headers.get("content-type"),
          },
        };
      }
      if (response.status === 404) {
        return { ok: true, value: { exists: false, contentLength: null, contentType: null } };
      }
      return { ok: false, error: classifyStatus(response.status, "HEAD") };
    } catch (error) {
      return { ok: false, error: networkError(error) };
    }
  }, (result) => !result.ok && result.error.transient);
}

export interface PresignedUrlValue {
  url: string;
  /** Seconds until the URL expires (S3_PRESIGN_EXPIRES_SECONDS). */
  expiresInSeconds: number;
}

/**
 * Presigned GET URL for one object — no network call, just signing.
 * The URL is valid for S3_PRESIGN_EXPIRES_SECONDS (15 minutes) and
 * carries the access key id in the Credential parameter (normal for
 * presigned URLs); the secret is never in the URL. Refuses when S3
 * is unconfigured. Never throws.
 */
export function presignGetUrl(
  key: string,
  options?: { expiresInSeconds?: number; now?: Date },
): S3Result<PresignedUrlValue> {
  const gate = gateForRead();
  if (gate) return { ok: false, error: gate };
  if (key.length === 0) {
    return { ok: false, error: { code: "S3_INVALID_KEY", transient: false, message: "Object key is empty." } };
  }
  const config = fullConfig();
  const expiresInSeconds = options?.expiresInSeconds ?? S3_PRESIGN_EXPIRES_SECONDS;
  const now = options?.now ?? new Date();
  const { amzDate } = amzTimestamps(now);
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${config.region}/${S3_SERVICE}/aws4_request`;
  const query: Array<[string, string]> = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${config.accessKeyId}/${scope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expiresInSeconds)],
    ["X-Amz-SignedHeaders", "host"],
  ];
  const host = `${config.bucket}.s3.${config.region}.amazonaws.com`;
  const signed = signRequest({
    method: "GET",
    host,
    path: canonicalUri(key),
    query,
    headers: { host },
    signedHeaders: "host",
    payloadHash: "UNSIGNED-PAYLOAD",
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    region: config.region,
    service: S3_SERVICE,
    amzDate,
  });
  const url = `${objectUrl(config, key)}?${canonicalQueryString(query)}&X-Amz-Signature=${signed.signature}`;
  return { ok: true, value: { url, expiresInSeconds } };
}
