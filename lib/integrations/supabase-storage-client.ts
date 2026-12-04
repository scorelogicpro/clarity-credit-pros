/**
 * Supabase Storage file storage — server-side only (DEPLOY.md Step 3).
 *
 * Supabase Storage over plain `fetch` — NO new dependency. The
 * @supabase/supabase-js package is already installed for the
 * Postgres data layer, but this client follows the same precedent
 * as the S3 client (plain fetch), the Anthropic client (plain
 * fetch), and the SMTP client (raw net/tls): the transport is
 * explicit, the timeout and retry budget are ours, and tests inject
 * a fake fetch. The Storage REST API surface used here is small:
 *
 *   POST /storage/v1/object/{bucket}/{path}   (upload, x-upsert)
 *   GET  /storage/v1/object/{bucket}/{path}   (download)
 *   DELETE /storage/v1/object/{bucket}/{path} (delete; 404 means already gone)
 *   POST /storage/v1/object/sign/{bucket}/{path} {"expiresIn": 900}
 *   GET  /storage/v1/bucket/{id}              (bucket check)
 *   POST /storage/v1/bucket {"id","name","public": false}
 *
 * Documents here are sensitive consumer material — uploaded credit
 * reports (which may contain full SSNs) and generated dispute
 * letters — so the storage is private by design:
 * - The bucket is created private (`public: false`) and objects
 *   are never publicly readable. No public URL is ever produced.
 *   Downloads are short-lived signed URLs (15 minutes) generated
 *   server-side.
 * - The service-role key is sent only as the `Authorization:
 *   Bearer` header (plus the `apikey` header the Supabase gateway
 *   requires), server-side only. It never appears in any returned
 *   object, diagnostic, URL, header, or error message.
 *
 * Rules:
 * - Credentials come only from `NEXT_PUBLIC_SUPABASE_URL` /
 *   `SUPABASE_SERVICE_ROLE_KEY`, read at call time, server-side
 *   only. The bucket comes from `SUPABASE_STORAGE_BUCKET` and
 *   defaults to `credit-enforcement-documents`.
 * - The gate runs first: without the project URL + service-role
 *   key every operation refuses with PROVIDER_NOT_CONFIGURED.
 * - Success is evidenced ONLY by the HTTP status (200 for POST /
 *   GET / signed-URL / bucket create; a 404 from a bucket check
 *   means "does not exist", a successful answer, not an error). A
 *   document is never recorded as stored without a 200 — the
 *   wiring layer (file-store.ts) sets the key only on `ok: true`.
 * - The bucket is created lazily: an upload whose POST answers
 *   that the bucket is missing triggers one bucket-create attempt
 *   and a single POST retry. "Missing" is read from the response
 *   BODY, not just the HTTP status: Supabase Storage reports a
 *   missing bucket as HTTP 400 with `"statusCode": "404"` inside
 *   the JSON body, so a status-only check for 404 never fires
 *   (live 2026-11-20: every first upload failed with HTTP 400
 *   and the bucket was never created). The /api/status check never
 *   creates the bucket — it only reads configuration.
 * - 5xx / timeout / network failures are transient and retried
 *   (max 3 attempts); 4xx failures fail immediately. POST retries
 *   are safe: `x-upsert: true` makes a POST to the same key
 *   overwrite the same object.
 * - Tests inject a fake fetch via
 *   `__setSupabaseStorageFetchForTests`; no test ever calls the
 *   live API and no real credential ever appears in a test.
 */

export const DEFAULT_SUPABASE_STORAGE_BUCKET = "credit-enforcement-documents";
/** Per-attempt timeout, mirroring the S3/SMTP/Twilio clients. */
export const SUPABASE_STORAGE_TIMEOUT_MS = 15_000;
/** Total attempts for a transient failure (initial try + retries). */
export const SUPABASE_STORAGE_MAX_ATTEMPTS = 3;
/** Signed download URLs live 15 minutes (matches the S3 behaviour). */
export const SUPABASE_STORAGE_PRESIGN_EXPIRES_SECONDS = 900;
/** Largest single object this client will write (matches the
 *  25 MB upload cap in lib/onboarding/upload.ts). */
export const SUPABASE_STORAGE_MAX_OBJECT_BYTES = 25 * 1024 * 1024;

export interface SupabaseStorageConfig {
  /** Project URL, e.g. https://<ref>.supabase.co (no trailing slash). */
  supabaseUrl: string;
  /** Read at call time; never logged or returned. */
  serviceRoleKey: string | null;
  bucket: string;
}

export interface SupabaseStorageError {
  code: string;
  /** True when a later retry could succeed. */
  transient: boolean;
  /** Safe to surface: statuses only, never the key or body. */
  message: string;
  /** Server-side diagnostic: the Storage API's own error message
   *  (from its response body) when one was returned, so the next
   *  failure names its reason instead of just a status. Never
   *  shown to the user as-is and never contains the service-role
   *  key; user-facing copy uses `message` only. */
  detail?: string;
}

export type SupabaseStorageResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: SupabaseStorageError };

export function getSupabaseStorageConfig(): SupabaseStorageConfig {
  const env = process.env;
  const rawUrl = (env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const bucket = (env.SUPABASE_STORAGE_BUCKET ?? "").trim();
  return {
    supabaseUrl: rawUrl,
    serviceRoleKey:
      env.SUPABASE_SERVICE_ROLE_KEY && env.SUPABASE_SERVICE_ROLE_KEY.length > 0
        ? env.SUPABASE_SERVICE_ROLE_KEY
        : null,
    bucket: bucket.length > 0 ? bucket : DEFAULT_SUPABASE_STORAGE_BUCKET,
  };
}

/** True only when the project URL and the service-role key are both present. */
export function isSupabaseStorageConfigured(): boolean {
  const config = getSupabaseStorageConfig();
  return config.supabaseUrl.length > 0 && config.serviceRoleKey !== null;
}

// ---------------------------------------------------------------------------
// Transport (fake-fetch injection mirrors the S3 client).
// ---------------------------------------------------------------------------

export type SupabaseStorageFetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: Buffer | string; signal: AbortSignal },
) => Promise<{
  status: number;
  headers: { get: (name: string) => string | null };
  text: () => Promise<string>;
  arrayBuffer: () => Promise<ArrayBuffer>;
}>;

let testFetch: SupabaseStorageFetchFn | null = null;

/** While true, write operations refuse with PROVIDER_NOT_CONFIGURED
 *  without touching the network. Fixture builders set this while
 *  seeding synthetic data, mirroring suspendS3Writes(): synthetic
 *  runs must never write to a real bucket. */
let writesSuspended = false;

export function suspendSupabaseStorageWrites(): void {
  writesSuspended = true;
}

export function resumeSupabaseStorageWrites(): void {
  writesSuspended = false;
}

export function areSupabaseStorageWritesSuspended(): boolean {
  return writesSuspended;
}

export function __setSupabaseStorageFetchForTests(fetchFn: SupabaseStorageFetchFn | null): void {
  testFetch = fetchFn;
}

export function __resetSupabaseStorageForTests(): void {
  testFetch = null;
  writesSuspended = false;
}

function notConfigured(message: string): SupabaseStorageError {
  return { code: "PROVIDER_NOT_CONFIGURED", transient: false, message };
}

/** The JSON shape Supabase Storage error bodies use. The trap
 *  this module exists to handle: a missing bucket is reported as
 *  HTTP 400 with `"statusCode": "404"` INSIDE the body
 *  (`{"statusCode":"404","error":"Bucket not found","message":
 *  "Bucket not found"}`) — the HTTP status alone says 400, so a
 *  status-only classifier never sees the 404. The body is the
 *  authority on what went wrong. */
interface StorageErrorBody {
  statusCode?: unknown;
  error?: unknown;
  code?: unknown;
  message?: unknown;
}

function parseStorageErrorBody(text: string): StorageErrorBody | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as StorageErrorBody) : null;
  } catch {
    return null;
  }
}

/** True when the Storage API's error body says the bucket does
 *  not exist — by its own statusCode, error/code, or message —
 *  on ANY HTTP status, not just 404. */
function isBucketNotFoundBody(parsed: StorageErrorBody | null): boolean {
  if (!parsed) return false;
  if (parsed.statusCode === 404 || parsed.statusCode === "404") return true;
  return [parsed.error, parsed.code, parsed.message].some(
    (value) => typeof value === "string" && value.toLowerCase().includes("bucket not found"),
  );
}

/** The API's own message from the body, for the server-side
 *  diagnostic detail. */
function storageErrorDetail(parsed: StorageErrorBody | null): string | undefined {
  if (!parsed) return undefined;
  const message =
    typeof parsed.message === "string" ? parsed.message : typeof parsed.error === "string" ? parsed.error : undefined;
  return message && message.length > 0 ? message : undefined;
}

function classifyStatus(status: number, operation: string, bodyText?: string): SupabaseStorageError {
  const parsed = bodyText ? parseStorageErrorBody(bodyText) : null;
  const detail = storageErrorDetail(parsed);
  // A missing bucket arrives as HTTP 400 with "Bucket not found"
  // in the body (see above) as well as HTTP 404 — either shape
  // means the same thing, and the caller creates the bucket.
  if (isBucketNotFoundBody(parsed)) {
    return {
      code: "SUPABASE_STORAGE_BUCKET_NOT_FOUND",
      transient: false,
      message: `Supabase Storage bucket does not exist yet (${operation}).`,
      ...(detail ? { detail } : {}),
    };
  }
  if (status === 401 || status === 403) {
    return {
      code: "SUPABASE_STORAGE_AUTH_FAILED",
      transient: false,
      message: `Supabase Storage rejected the request (HTTP ${status}) — the project URL, service-role key, or bucket permissions are invalid.`,
      ...(detail ? { detail } : {}),
    };
  }
  if (status === 404) {
    return {
      code: "SUPABASE_STORAGE_NOT_FOUND",
      transient: false,
      message: `Supabase Storage object not found (HTTP 404) for ${operation}.`,
      ...(detail ? { detail } : {}),
    };
  }
  if (status >= 500) {
    return {
      code: "SUPABASE_STORAGE_DELIVERY_FAILED",
      transient: true,
      message: `Supabase Storage was temporarily unavailable (HTTP ${status}).`,
      ...(detail ? { detail } : {}),
    };
  }
  return {
    code: "SUPABASE_STORAGE_DELIVERY_FAILED",
    transient: false,
    message: `Supabase Storage refused the request (HTTP ${status}).`,
    ...(detail ? { detail } : {}),
  };
}

/** RFC 3986 segment encoding for one path segment of an object key. */
export function encodeStorageSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/** Object path: each `/`-separated segment encoded, slashes kept. */
export function storageObjectPath(bucket: string, key: string): string {
  return `/storage/v1/object/${encodeStorageSegment(bucket)}/${key
    .split("/")
    .map(encodeStorageSegment)
    .join("/")}`;
}

function storageBase(config: SupabaseStorageConfig): string {
  return `${config.supabaseUrl}/storage/v1`;
}

type FullConfig = SupabaseStorageConfig & { serviceRoleKey: string };

function fullConfig(): FullConfig {
  const config = getSupabaseStorageConfig();
  return { ...config, serviceRoleKey: config.serviceRoleKey as string };
}

function authHeaders(config: FullConfig): Record<string, string> {
  return {
    apikey: config.serviceRoleKey,
    authorization: `Bearer ${config.serviceRoleKey}`,
  };
}

/** Read a failure body for classification. Error bodies are
 *  small JSON; a body that cannot be read classifies by status
 *  alone. Never throws. */
async function readFailureBody(response: { text: () => Promise<string> }): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

function networkError(error: unknown): SupabaseStorageError {
  if (error instanceof Error && error.name === "AbortError") {
    return { code: "SUPABASE_STORAGE_TIMEOUT", transient: true, message: "Supabase Storage request timed out." };
  }
  return {
    code: "SUPABASE_STORAGE_DELIVERY_FAILED",
    transient: true,
    message: "Could not reach Supabase Storage.",
  };
}

/**
 * One request attempt. Runs the fetch with a per-attempt timeout
 * and returns the raw response. Never throws for HTTP statuses;
 * throws only on timeout / network failure (classified by the
 * caller). The service-role key travels only in the headers.
 */
async function attemptFetch(
  config: FullConfig,
  method: string,
  path: string,
  extraHeaders: Record<string, string>,
  body: Buffer | string | undefined,
  timeoutMs: number,
): Promise<{
  status: number;
  headers: { get: (name: string) => string | null };
  text: () => Promise<string>;
  arrayBuffer: () => Promise<ArrayBuffer>;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const fetchFn: SupabaseStorageFetchFn =
      testFetch ??
      (async (url: string, init: { method: string; headers: Record<string, string>; body?: Buffer | string; signal: AbortSignal }) => {
        const response = await fetch(url, {
          method: init.method,
          headers: init.headers,
          // fetch's BodyInit takes Uint8Array, not Buffer, under this
          // project's TS config.
          body: typeof init.body === "string" ? init.body : init.body ? new Uint8Array(init.body) : undefined,
          signal: init.signal,
        });
        return {
          status: response.status,
          headers: { get: (name: string) => response.headers.get(name) },
          text: () => response.text(),
          arrayBuffer: () => response.arrayBuffer(),
        };
      });
    return await fetchFn(`${config.supabaseUrl}${path}`, {
      method,
      headers: { ...authHeaders(config), ...extraHeaders },
      body,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run one operation with the transient retry budget (max
 * SUPABASE_STORAGE_MAX_ATTEMPTS attempts). `run` performs a single
 * attempt and returns a typed result; a transient failure is
 * retried, a permanent failure returns immediately. Never throws.
 */
async function withRetries<T>(
  run: () => Promise<SupabaseStorageResult<T>>,
  isTransient: (result: SupabaseStorageResult<T>) => boolean,
): Promise<SupabaseStorageResult<T>> {
  let last: SupabaseStorageResult<T> = {
    ok: false,
    error: { code: "SUPABASE_STORAGE_DELIVERY_FAILED", transient: false, message: "Supabase Storage request failed." },
  };
  for (let attempt = 1; attempt <= SUPABASE_STORAGE_MAX_ATTEMPTS; attempt += 1) {
    last = await run();
    if (last.ok) return last;
    if (!isTransient(last)) return last;
    // Transient: retry until the attempt budget is spent.
  }
  return last;
}

function gateForWrite(): SupabaseStorageError | null {
  if (writesSuspended) {
    return notConfigured("Supabase Storage writes are suspended while synthetic fixture data is seeding.");
  }
  const config = getSupabaseStorageConfig();
  if (!config.serviceRoleKey || config.supabaseUrl.length === 0) {
    return notConfigured(
      "No Supabase Storage is configured. This write was gated, but not stored. Status: Awaiting Integration.",
    );
  }
  return null;
}

function gateForRead(): SupabaseStorageError | null {
  const config = getSupabaseStorageConfig();
  if (!config.serviceRoleKey || config.supabaseUrl.length === 0) {
    return notConfigured(
      "No Supabase Storage is configured. This read was gated, but not served. Status: Awaiting Integration.",
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// Buckets.
// ---------------------------------------------------------------------------

export interface BucketValue {
  id: string;
  name: string;
  /** False for the private bucket this app uses. */
  isPublic: boolean;
}

/**
 * GET one bucket. HTTP 200 → the bucket; HTTP 404 → does not exist
 * (a successful answer, not an error). Anything else is a typed
 * failure. Never throws. Read-only: this never creates a bucket.
 */
export async function getBucket(
  bucketId?: string,
  options?: { timeoutMs?: number },
): Promise<SupabaseStorageResult<BucketValue>> {
  const gate = gateForRead();
  if (gate) return { ok: false, error: gate };
  const config = fullConfig();
  const bucket = bucketId ?? config.bucket;
  const timeoutMs = options?.timeoutMs ?? SUPABASE_STORAGE_TIMEOUT_MS;
  return withRetries(async (): Promise<SupabaseStorageResult<BucketValue>> => {
    try {
      const response = await attemptFetch(
        config,
        "GET",
        `/storage/v1/bucket/${encodeStorageSegment(bucket)}`,
        {},
        undefined,
        timeoutMs,
      );
      if (response.status === 200) {
        const parsed = JSON.parse(await response.text()) as { id?: unknown; name?: unknown; public?: unknown };
        return {
          ok: true,
          value: {
            id: typeof parsed.id === "string" ? parsed.id : bucket,
            name: typeof parsed.name === "string" ? parsed.name : bucket,
            isPublic: parsed.public === true,
          },
        };
      }
      if (response.status === 404) {
        return {
          ok: false,
          error: {
            code: "SUPABASE_STORAGE_BUCKET_NOT_FOUND",
            transient: false,
            message: `Supabase Storage bucket "${bucket}" does not exist.`,
          },
        };
      }
      return { ok: false, error: classifyStatus(response.status, "GET bucket", await readFailureBody(response)) };
    } catch (error) {
      return { ok: false, error: networkError(error) };
    }
  }, (result) => !result.ok && result.error.transient);
}

export interface CreateBucketValue {
  name: string;
}

/**
 * POST a new private bucket (`public: false`). HTTP 200/201 → the
 * bucket; HTTP 409 → it already exists (a race with another first
 * upload — treated as success). Anything else is a typed failure.
 * Never throws.
 */
export async function createBucket(
  bucketId?: string,
  options?: { timeoutMs?: number },
): Promise<SupabaseStorageResult<CreateBucketValue>> {
  const gate = gateForWrite();
  if (gate) return { ok: false, error: gate };
  const config = fullConfig();
  const bucket = bucketId ?? config.bucket;
  const timeoutMs = options?.timeoutMs ?? SUPABASE_STORAGE_TIMEOUT_MS;
  return withRetries(async (): Promise<SupabaseStorageResult<CreateBucketValue>> => {
    try {
      const response = await attemptFetch(
        config,
        "POST",
        "/storage/v1/bucket",
        { "content-type": "application/json" },
        JSON.stringify({ id: bucket, name: bucket, public: false }),
        timeoutMs,
      );
      if (response.status === 200 || response.status === 201) {
        return { ok: true, value: { name: bucket } };
      }
      if (response.status === 409) {
        // Already exists — a concurrent first upload created it.
        return { ok: true, value: { name: bucket } };
      }
      return { ok: false, error: classifyStatus(response.status, "POST bucket", await readFailureBody(response)) };
    } catch (error) {
      return { ok: false, error: networkError(error) };
    }
  }, (result) => !result.ok && result.error.transient);
}

/**
 * Make sure the bucket exists: GET it, and create it (private)
 * when the GET answers 404. Returns ok when the bucket exists
 * afterwards. Never throws. This is the lazy bucket-creation path
 * used by uploads — the /api/status check never calls it.
 */
export async function ensureBucketExists(
  bucketId?: string,
  options?: { timeoutMs?: number },
): Promise<SupabaseStorageResult<CreateBucketValue>> {
  const existing = await getBucket(bucketId, options);
  if (existing.ok) return { ok: true, value: { name: existing.value.name } };
  if (existing.error.code !== "SUPABASE_STORAGE_BUCKET_NOT_FOUND") return existing;
  return createBucket(bucketId, options);
}

// ---------------------------------------------------------------------------
// Objects.
// ---------------------------------------------------------------------------

export interface PutObjectValue {
  /** The object key as stored. */
  key: string;
}

async function putObjectOnce(
  config: FullConfig,
  input: { key: string; bytes: Buffer; contentType: string },
  timeoutMs: number,
): Promise<SupabaseStorageResult<PutObjectValue>> {
  try {
    const response = await attemptFetch(
      config,
      "POST",
      storageObjectPath(config.bucket, input.key),
      { "content-type": input.contentType, "x-upsert": "true" },
      input.bytes,
      timeoutMs,
    );
    if (response.status === 200 || response.status === 201) {
      return { ok: true, value: { key: input.key } };
    }
    // The failure body is the authority on a missing bucket (HTTP
    // 400 with "Bucket not found" in the body) — read it before
    // classifying, or the lazy bucket creation never fires.
    return { ok: false, error: classifyStatus(response.status, "POST object", await readFailureBody(response)) };
  } catch (error) {
    return { ok: false, error: networkError(error) };
  }
}

/**
 * POST one object, private, overwriting the same key on re-upload
 * (`x-upsert: true`). Returns `{ ok: true, key }` ONLY on HTTP
 * 200/201. A missing bucket — HTTP 404, or HTTP 400 whose body
 * says the bucket is missing (the shape Supabase Storage actually
 * returns) — creates the bucket (private) and tries the POST once
 * more. Any other failure is returned as-is. Never throws.
 */
export async function putObject(
  input: { key: string; bytes: Buffer; contentType: string },
  options?: { timeoutMs?: number },
): Promise<SupabaseStorageResult<PutObjectValue>> {
  const gate = gateForWrite();
  if (gate) return { ok: false, error: gate };
  if (input.bytes.length > SUPABASE_STORAGE_MAX_OBJECT_BYTES) {
    return {
      ok: false,
      error: {
        code: "SUPABASE_STORAGE_OBJECT_TOO_LARGE",
        transient: false,
        message: `Object is larger than the ${SUPABASE_STORAGE_MAX_OBJECT_BYTES} byte limit.`,
      },
    };
  }
  if (input.key.length === 0) {
    return {
      ok: false,
      error: { code: "SUPABASE_STORAGE_INVALID_KEY", transient: false, message: "Object key is empty." },
    };
  }
  const config = fullConfig();
  const timeoutMs = options?.timeoutMs ?? SUPABASE_STORAGE_TIMEOUT_MS;
  const isTransient = (result: SupabaseStorageResult<PutObjectValue>): boolean =>
    !result.ok && result.error.transient;
  const first = await withRetries(() => putObjectOnce(config, input, timeoutMs), isTransient);
  if (first.ok) return first;
  if (
    !first.ok &&
    (first.error.code === "SUPABASE_STORAGE_NOT_FOUND" || first.error.code === "SUPABASE_STORAGE_BUCKET_NOT_FOUND")
  ) {
    // The bucket does not exist yet — create it (private) and try
    // the POST once more. Any other failure is returned as-is.
    const created = await ensureBucketExists(undefined, { timeoutMs });
    if (!created.ok) return { ok: false, error: created.error };
    return withRetries(() => putObjectOnce(config, input, timeoutMs), isTransient);
  }
  return first;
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
  options?: { timeoutMs?: number },
): Promise<SupabaseStorageResult<GetObjectValue>> {
  const gate = gateForRead();
  if (gate) return { ok: false, error: gate };
  const config = fullConfig();
  const timeoutMs = options?.timeoutMs ?? SUPABASE_STORAGE_TIMEOUT_MS;
  return withRetries(async (): Promise<SupabaseStorageResult<GetObjectValue>> => {
    try {
      const response = await attemptFetch(
        config,
        "GET",
        storageObjectPath(config.bucket, input.key),
        {},
        undefined,
        timeoutMs,
      );
      if (response.status === 200) {
        const bytes = Buffer.from(await response.arrayBuffer());
        return { ok: true, value: { bytes, contentType: response.headers.get("content-type") } };
      }
      return { ok: false, error: classifyStatus(response.status, "GET object", await readFailureBody(response)) };
    } catch (error) {
      return { ok: false, error: networkError(error) };
    }
  }, (result) => !result.ok && result.error.transient);
}

/**
 * DELETE one object. HTTP 200/204 → deleted; HTTP 404 → already
 * gone, which counts as deleted (delete is idempotent, matching
 * the S3 client's DELETE). Anything else is a typed failure.
 * Never throws.
 */
export async function deleteObject(
  input: { key: string },
  options?: { timeoutMs?: number },
): Promise<SupabaseStorageResult<Record<string, never>>> {
  const gate = gateForWrite();
  if (gate) return { ok: false, error: gate };
  if (input.key.length === 0) {
    return {
      ok: false,
      error: { code: "SUPABASE_STORAGE_INVALID_KEY", transient: false, message: "Object key is empty." },
    };
  }
  const config = fullConfig();
  const timeoutMs = options?.timeoutMs ?? SUPABASE_STORAGE_TIMEOUT_MS;
  return withRetries(async (): Promise<SupabaseStorageResult<Record<string, never>>> => {
    try {
      const response = await attemptFetch(
        config,
        "DELETE",
        storageObjectPath(config.bucket, input.key),
        {},
        undefined,
        timeoutMs,
      );
      if (response.status === 200 || response.status === 204 || response.status === 404) {
        return { ok: true, value: {} };
      }
      return { ok: false, error: classifyStatus(response.status, "DELETE object", await readFailureBody(response)) };
    } catch (error) {
      return { ok: false, error: networkError(error) };
    }
  }, (result) => !result.ok && result.error.transient);
}

export interface SignedUrlValue {
  url: string;
  /** Seconds until the URL expires (SUPABASE_STORAGE_PRESIGN_EXPIRES_SECONDS). */
  expiresInSeconds: number;
}

/**
 * Signed GET URL for one object — one POST to
 * /object/sign/{bucket}/{key} with `{"expiresIn": 900}`. The API
 * returns a path (`/storage/v1/object/sign/...?token=...`); the
 * full URL is the project URL plus that path. Valid for
 * SUPABASE_STORAGE_PRESIGN_EXPIRES_SECONDS (15 minutes). The
 * service-role key never appears in the URL. Refuses when
 * Supabase Storage is unconfigured. Never throws.
 */
export async function createSignedUrl(
  key: string,
  options?: { expiresInSeconds?: number; timeoutMs?: number },
): Promise<SupabaseStorageResult<SignedUrlValue>> {
  const gate = gateForRead();
  if (gate) return { ok: false, error: gate };
  if (key.length === 0) {
    return {
      ok: false,
      error: { code: "SUPABASE_STORAGE_INVALID_KEY", transient: false, message: "Object key is empty." },
    };
  }
  const config = fullConfig();
  const expiresInSeconds = options?.expiresInSeconds ?? SUPABASE_STORAGE_PRESIGN_EXPIRES_SECONDS;
  const timeoutMs = options?.timeoutMs ?? SUPABASE_STORAGE_TIMEOUT_MS;
  return withRetries(async (): Promise<SupabaseStorageResult<SignedUrlValue>> => {
    try {
      const response = await attemptFetch(
        config,
        "POST",
        `/storage/v1/object/sign/${encodeStorageSegment(config.bucket)}/${key
          .split("/")
          .map(encodeStorageSegment)
          .join("/")}`,
        { "content-type": "application/json" },
        JSON.stringify({ expiresIn: expiresInSeconds }),
        timeoutMs,
      );
      if (response.status !== 200) {
        return { ok: false, error: classifyStatus(response.status, "POST signed URL", await readFailureBody(response)) };
      }
      const parsed = JSON.parse(await response.text()) as { signedURL?: unknown };
      if (typeof parsed.signedURL !== "string" || parsed.signedURL.length === 0) {
        return {
          ok: false,
          error: {
            code: "SUPABASE_STORAGE_DELIVERY_FAILED",
            transient: false,
            message: "Supabase Storage answered without a signed URL.",
          },
        };
      }
      // Supabase answers with a path relative to the Storage API
      // ("/object/sign/<bucket>/<key>?token=…"), not to the project —
      // the /storage/v1 prefix must be added. Older proxies include
      // it already; accept both.
      const signed = parsed.signedURL;
      const url = signed.startsWith("http")
        ? signed
        : signed.startsWith("/storage/v1/")
          ? `${config.supabaseUrl}${signed}`
          : `${config.supabaseUrl}/storage/v1${signed.startsWith("/") ? "" : "/"}${signed}`;
      return { ok: true, value: { url, expiresInSeconds } };
    } catch (error) {
      return { ok: false, error: networkError(error) };
    }
  }, (result) => !result.ok && result.error.transient);
}
