/**
 * Supabase Storage client tests — DEPLOY.md Step 3 (Supabase Storage
 * is the live file-storage provider; S3 is the later alternative).
 *
 * The client talks to the Supabase Storage REST API over plain
 * fetch: POST /storage/v1/object/{bucket}/{path} (x-upsert),
 * GET /storage/v1/object/{bucket}/{path}, POST
 * /storage/v1/object/sign/{bucket}/{path} {"expiresIn": 900},
 * GET /storage/v1/bucket/{id}, POST /storage/v1/bucket
 * {"id","name","public": false}. Operations run against a scripted
 * fake fetch (never the live API): the gate refuses without
 * credentials, 200 is the only success evidence, a POST 404 — or a
 * POST 400 whose body says the bucket is missing (the live shape:
 * HTTP 400 with "statusCode": "404" in the body) — means the
 * bucket is missing and triggers one private bucket-create plus a
 * single POST retry, a 400 with any other body fails as-is with no
 * bucket-create attempt, 403 fails immediately, 5xx retries (max 3
 * attempts), and the service-role key appears ONLY in the apikey /
 * Authorization headers — never in a URL, a body, or a returned
 * object. The Storage API's own error message is carried in the
 * error's server-side `detail`. No test contains a real credential;
 * the fake values below are markers used only to prove they never leak.
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  __resetSupabaseStorageForTests,
  __setSupabaseStorageFetchForTests,
  createBucket,
  createSignedUrl,
  ensureBucketExists,
  getBucket,
  getSupabaseStorageConfig,
  getObject,
  isSupabaseStorageConfigured,
  putObject,
  SUPABASE_STORAGE_MAX_OBJECT_BYTES,
  SUPABASE_STORAGE_PRESIGN_EXPIRES_SECONDS,
  type SupabaseStorageFetchFn,
} from "@/lib/integrations/supabase-storage-client";
import { getIntegrationStatus } from "@/lib/integrations/status";

// Fake credential markers — never real values; used only to prove
// the key never leaks outside the auth headers.
const FAKE_URL = "https://fakeprojectref.supabase.co";
const FAKE_SERVICE_KEY = "SB-FAKE-LEAKCHECK-SERVICE-ROLE-KEY";
const FAKE_BUCKET = "credit-enforcement-documents-test";

const STORAGE_ENV = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_STORAGE_BUCKET"] as const;

function setStorageEnv(overrides: Partial<Record<(typeof STORAGE_ENV)[number], string>> = {}): void {
  process.env.NEXT_PUBLIC_SUPABASE_URL = overrides.NEXT_PUBLIC_SUPABASE_URL ?? FAKE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = overrides.SUPABASE_SERVICE_ROLE_KEY ?? FAKE_SERVICE_KEY;
  process.env.SUPABASE_STORAGE_BUCKET = overrides.SUPABASE_STORAGE_BUCKET ?? FAKE_BUCKET;
}

function clearStorageEnv(): void {
  for (const name of STORAGE_ENV) delete process.env[name];
}

interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Buffer | string | undefined;
}

function jsonHeaders(entries: Array<[string, string | null]>): { get: (name: string) => string | null } {
  const map = new Map(entries.map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name: string) => map.get(name.toLowerCase()) ?? null };
}

/** Scripted fake Storage API: a queue of responses plus a log of requests. */
function scriptedFetch(responses: Array<{ status: number; body?: string; headers?: Array<[string, string | null]> }>) {
  const requests: RecordedRequest[] = [];
  const queue = [...responses];
  const fetchFn: SupabaseStorageFetchFn = async (url, init) => {
    requests.push({ url, method: init.method, headers: init.headers, body: init.body });
    const next = queue.shift() ?? { status: 500, body: "" };
    const bytes = Buffer.from(next.body ?? "", "utf8");
    return {
      status: next.status,
      headers: jsonHeaders(next.headers ?? []),
      text: async () => bytes.toString("utf8"),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    };
  };
  return { fetchFn, requests };
}

beforeEach(() => {
  __resetSupabaseStorageForTests();
  setStorageEnv();
});

afterEach(() => {
  __resetSupabaseStorageForTests();
  clearStorageEnv();
});

describe("configuration", () => {
  it("is unconfigured without the project URL or the service-role key", () => {
    clearStorageEnv();
    expect(isSupabaseStorageConfigured()).toBe(false);
    process.env.NEXT_PUBLIC_SUPABASE_URL = FAKE_URL;
    expect(isSupabaseStorageConfigured()).toBe(false);
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SERVICE_KEY;
    expect(isSupabaseStorageConfigured()).toBe(false);
  });

  it("defaults the bucket and trims a trailing slash from the URL", () => {
    delete process.env.SUPABASE_STORAGE_BUCKET;
    process.env.NEXT_PUBLIC_SUPABASE_URL = `${FAKE_URL}/`;
    const config = getSupabaseStorageConfig();
    expect(config.bucket).toBe("credit-enforcement-documents");
    expect(config.supabaseUrl).toBe(FAKE_URL);
  });

  it("the gate refuses every operation without credentials and never calls the network", async () => {
    clearStorageEnv();
    let called = false;
    __setSupabaseStorageFetchForTests(async () => {
      called = true;
      return { status: 200, headers: jsonHeaders([]), text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
    });
    expect((await putObject({ key: "uploads/c/s/Experian/r.pdf", bytes: Buffer.from("x"), contentType: "application/pdf" })).ok).toBe(false);
    expect((await getObject({ key: "uploads/c/s/Experian/r.pdf" })).ok).toBe(false);
    expect((await createSignedUrl("uploads/c/s/Experian/r.pdf")).ok).toBe(false);
    expect((await getBucket()).ok).toBe(false);
    expect(called).toBe(false);
  });
});

describe("putObject", () => {
  it("POSTs to /storage/v1/object with the key in the auth headers only", async () => {
    const { fetchFn, requests } = scriptedFetch([{ status: 200, body: JSON.stringify({ Id: "1", Key: "uploads/c/s/Experian/r.pdf" }) }]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await putObject({
      key: "uploads/c/s/Experian/r.pdf",
      bytes: Buffer.from("%PDF-fake", "utf8"),
      contentType: "application/pdf",
    });
    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(1);
    const req = requests[0];
    expect(req.method).toBe("POST");
    expect(req.url).toBe(`${FAKE_URL}/storage/v1/object/${FAKE_BUCKET}/uploads/c/s/Experian/r.pdf`);
    expect(req.headers["content-type"]).toBe("application/pdf");
    expect(req.headers["x-upsert"]).toBe("true");
    expect(req.headers["authorization"]).toBe(`Bearer ${FAKE_SERVICE_KEY}`);
    expect(req.headers["apikey"]).toBe(FAKE_SERVICE_KEY);
    // The key travels only in the auth headers: never in the URL,
    // the body, or the returned object.
    expect(req.url).not.toContain(FAKE_SERVICE_KEY);
    expect(String(req.body)).not.toContain(FAKE_SERVICE_KEY);
    if (result.ok) expect(JSON.stringify(result.value)).not.toContain(FAKE_SERVICE_KEY);
  });

  it("creates the bucket (private) on a POST 404 and retries the POST once", async () => {
    const { fetchFn, requests } = scriptedFetch([
      { status: 404, body: JSON.stringify({ statusCode: "404", error: "Not Found", message: "Bucket not found" }) },
      { status: 404, body: JSON.stringify({ statusCode: "404", error: "Not Found", message: "Bucket not found" }) },
      { status: 200, body: JSON.stringify({ name: FAKE_BUCKET }) },
      { status: 200, body: JSON.stringify({ Id: "1", Key: "uploads/c/s/Experian/r.pdf" }) },
    ]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await putObject({
      key: "uploads/c/s/Experian/r.pdf",
      bytes: Buffer.from("%PDF-fake", "utf8"),
      contentType: "application/pdf",
    });
    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(4);
    expect(requests[0].url).toContain("/storage/v1/object/");
    // Lazy bucket creation checks first, then creates.
    expect(requests[1].method).toBe("GET");
    expect(requests[1].url).toBe(`${FAKE_URL}/storage/v1/bucket/${FAKE_BUCKET}`);
    expect(requests[2].method).toBe("POST");
    expect(requests[2].url).toBe(`${FAKE_URL}/storage/v1/bucket`);
    const created = JSON.parse(String(requests[2].body)) as Record<string, unknown>;
    expect(created.id).toBe(FAKE_BUCKET);
    expect(created.name).toBe(FAKE_BUCKET);
    expect(created.public).toBe(false);
    expect(requests[3].url).toContain("/storage/v1/object/");
  });

  it("creates the bucket (private) on a POST 400 whose body says the bucket is missing, then retries once", async () => {
    // Live shape (2026-11-20): Supabase Storage reports a missing
    // bucket as HTTP 400 with "statusCode": "404" in the JSON body.
    // The lazy bucket creation must fire on that body, not only on
    // an HTTP 404 — otherwise the first upload fails forever and
    // the bucket is never created.
    const { fetchFn, requests } = scriptedFetch([
      { status: 400, body: JSON.stringify({ statusCode: "404", error: "Bucket not found", message: "Bucket not found" }) },
      { status: 404, body: JSON.stringify({ statusCode: "404", error: "Not Found", message: "Bucket not found" }) },
      { status: 200, body: JSON.stringify({ name: FAKE_BUCKET }) },
      { status: 200, body: JSON.stringify({ Id: "1", Key: "uploads/c/s/Experian/r.pdf" }) },
    ]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await putObject({
      key: "uploads/c/s/Experian/r.pdf",
      bytes: Buffer.from("%PDF-fake", "utf8"),
      contentType: "application/pdf",
    });
    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(4);
    expect(requests[0].url).toContain("/storage/v1/object/");
    expect(requests[1].method).toBe("GET");
    expect(requests[1].url).toBe(`${FAKE_URL}/storage/v1/bucket/${FAKE_BUCKET}`);
    expect(requests[2].method).toBe("POST");
    expect(requests[2].url).toBe(`${FAKE_URL}/storage/v1/bucket`);
    const created = JSON.parse(String(requests[2].body)) as Record<string, unknown>;
    expect(created.id).toBe(FAKE_BUCKET);
    expect(created.public).toBe(false);
    expect(requests[3].url).toContain("/storage/v1/object/");
  });

  it("a 400 whose body is NOT bucket-missing returns the original error with no bucket-create attempt", async () => {
    const { fetchFn, requests } = scriptedFetch([
      { status: 400, body: JSON.stringify({ statusCode: "400", error: "Bad Request", message: "The resource already exists" }) },
    ]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await putObject({ key: "k", bytes: Buffer.from("x"), contentType: "text/plain" });
    expect(result.ok).toBe(false);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toContain("/storage/v1/object/");
    expect(requests.some((r) => r.url.endsWith("/storage/v1/bucket"))).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("SUPABASE_STORAGE_DELIVERY_FAILED");
      expect(result.error.message).toContain("HTTP 400");
      // The API's own message rides in the server-side detail.
      expect(result.error.detail).toBe("The resource already exists");
    }
  });

  it("returns the bucket-create error when the bucket cannot be created", async () => {
    const { fetchFn, requests } = scriptedFetch([
      { status: 404, body: JSON.stringify({ message: "Bucket not found" }) },
      { status: 403, body: JSON.stringify({ message: "Forbidden" }) },
    ]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await putObject({
      key: "uploads/c/s/Experian/r.pdf",
      bytes: Buffer.from("%PDF-fake", "utf8"),
      contentType: "application/pdf",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("SUPABASE_STORAGE_AUTH_FAILED");
    expect(requests).toHaveLength(2);
  });

  it("fails immediately on 403 and retries 5xx up to 3 attempts", async () => {
    const forbidden = scriptedFetch([{ status: 403, body: "{}" }]);
    __setSupabaseStorageFetchForTests(forbidden.fetchFn);
    const denied = await putObject({ key: "k", bytes: Buffer.from("x"), contentType: "text/plain" });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error.code).toBe("SUPABASE_STORAGE_AUTH_FAILED");
    expect(forbidden.requests).toHaveLength(1);

    const failing = scriptedFetch([
      { status: 500, body: "{}" },
      { status: 500, body: "{}" },
      { status: 500, body: "{}" },
    ]);
    __setSupabaseStorageFetchForTests(failing.fetchFn);
    const failed = await putObject({ key: "k", bytes: Buffer.from("x"), contentType: "text/plain" });
    expect(failed.ok).toBe(false);
    expect(failing.requests).toHaveLength(3);
  });

  it("refuses an oversize object without calling the network", async () => {
    let called = false;
    __setSupabaseStorageFetchForTests(async () => {
      called = true;
      return { status: 200, headers: jsonHeaders([]), text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
    });
    const result = await putObject({
      key: "k",
      bytes: Buffer.alloc(SUPABASE_STORAGE_MAX_OBJECT_BYTES + 1),
      contentType: "application/pdf",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("SUPABASE_STORAGE_OBJECT_TOO_LARGE");
    expect(called).toBe(false);
  });
});

describe("getObject", () => {
  it("returns bytes only on 200", async () => {
    const { fetchFn } = scriptedFetch([
      { status: 200, body: "hello", headers: [["content-type", "text/plain"]] },
    ]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await getObject({ key: "letters/c/d/v1.txt" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.bytes.toString("utf8")).toBe("hello");
      expect(result.value.contentType).toBe("text/plain");
    }
  });

  it("maps 404 to NOT_FOUND", async () => {
    const { fetchFn } = scriptedFetch([{ status: 404, body: "{}" }]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await getObject({ key: "letters/c/d/v1.txt" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("SUPABASE_STORAGE_NOT_FOUND");
  });
});

describe("createSignedUrl", () => {
  it("returns the full signed URL for 15 minutes, key never in the URL", async () => {
    const { fetchFn, requests } = scriptedFetch([
      {
        status: 200,
        body: JSON.stringify({
          signedURL: `/storage/v1/object/sign/${FAKE_BUCKET}/letters/c/d/v1.txt?token=abc123`,
        }),
      },
    ]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await createSignedUrl("letters/c/d/v1.txt");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.expiresInSeconds).toBe(SUPABASE_STORAGE_PRESIGN_EXPIRES_SECONDS);
    expect(result.value.url).toBe(
      `${FAKE_URL}/storage/v1/object/sign/${FAKE_BUCKET}/letters/c/d/v1.txt?token=abc123`,
    );
    expect(result.value.url).not.toContain(FAKE_SERVICE_KEY);
    expect(requests[0].url).toBe(
      `${FAKE_URL}/storage/v1/object/sign/${FAKE_BUCKET}/letters/c/d/v1.txt`,
    );
    const body = JSON.parse(String(requests[0].body)) as Record<string, unknown>;
    expect(body.expiresIn).toBe(900);
  });

  it("adds the /storage/v1 prefix to the relative path real Supabase returns", async () => {
    // Live Supabase answers { signedURL: "/object/sign/<bucket>/<key>?token=…" }.
    // Without the prefix the link 404s and every letter lost its ID and utility bill.
    const { fetchFn } = scriptedFetch([
      { status: 200, body: JSON.stringify({ signedURL: `/object/sign/${FAKE_BUCKET}/identity/c/photo-id-a.png?token=t` }) },
    ]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await createSignedUrl("identity/c/photo-id-a.png");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.url).toBe(`${FAKE_URL}/storage/v1/object/sign/${FAKE_BUCKET}/identity/c/photo-id-a.png?token=t`);
    }
  });

  it("fails when the API answers without a signed URL", async () => {
    const { fetchFn } = scriptedFetch([{ status: 200, body: JSON.stringify({}) }]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await createSignedUrl("letters/c/d/v1.txt");
    expect(result.ok).toBe(false);
  });

  it("maps a missing object to NOT_FOUND", async () => {
    const { fetchFn } = scriptedFetch([{ status: 404, body: "{}" }]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await createSignedUrl("letters/c/d/v1.txt");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("SUPABASE_STORAGE_NOT_FOUND");
  });
});

describe("buckets", () => {
  it("getBucket returns the bucket on 200 and a typed miss on 404", async () => {
    const found = scriptedFetch([
      { status: 200, body: JSON.stringify({ id: FAKE_BUCKET, name: FAKE_BUCKET, public: false }) },
    ]);
    __setSupabaseStorageFetchForTests(found.fetchFn);
    const ok = await getBucket();
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.id).toBe(FAKE_BUCKET);
      expect(ok.value.isPublic).toBe(false);
    }

    const missing = scriptedFetch([{ status: 404, body: "{}" }]);
    __setSupabaseStorageFetchForTests(missing.fetchFn);
    const miss = await getBucket();
    expect(miss.ok).toBe(false);
    if (!miss.ok) expect(miss.error.code).toBe("SUPABASE_STORAGE_BUCKET_NOT_FOUND");
  });

  it("getBucket treats a 400 body saying the bucket is missing as a miss, so ensureBucketExists still creates it", async () => {
    // GET bucket can report a missing bucket the same way the POST
    // does (HTTP 400, "Bucket not found" in the body). The lazy
    // creation path must still fire.
    const { fetchFn, requests } = scriptedFetch([
      { status: 400, body: JSON.stringify({ statusCode: "404", error: "Bucket not found", message: "Bucket not found" }) },
      { status: 200, body: JSON.stringify({ name: FAKE_BUCKET }) },
    ]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await ensureBucketExists();
    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests[0].method).toBe("GET");
    expect(requests[1].method).toBe("POST");
  });

  it("createBucket treats 409 (already exists) as success", async () => {
    const { fetchFn, requests } = scriptedFetch([{ status: 409, body: "{}" }]);
    __setSupabaseStorageFetchForTests(fetchFn);
    const result = await createBucket();
    expect(result.ok).toBe(true);
    expect(requests[0].url).toBe(`${FAKE_URL}/storage/v1/bucket`);
  });

  it("ensureBucketExists skips creation when the bucket exists and creates it when missing", async () => {
    const existing = scriptedFetch([
      { status: 200, body: JSON.stringify({ id: FAKE_BUCKET, name: FAKE_BUCKET, public: false }) },
    ]);
    __setSupabaseStorageFetchForTests(existing.fetchFn);
    expect((await ensureBucketExists()).ok).toBe(true);
    expect(existing.requests).toHaveLength(1);

    const missing = scriptedFetch([
      { status: 404, body: "{}" },
      { status: 200, body: JSON.stringify({ name: FAKE_BUCKET }) },
    ]);
    __setSupabaseStorageFetchForTests(missing.fetchFn);
    expect((await ensureBucketExists()).ok).toBe(true);
    expect(missing.requests).toHaveLength(2);
    expect(missing.requests[1].method).toBe("POST");
  });
});

describe("Supabase Storage status line", () => {
  it("is NOT_CONFIGURED without credentials and CONFIGURED_UNVERIFIED with them", () => {
    clearStorageEnv();
    const missing = getIntegrationStatus().find((i) => i.name === "Supabase Storage");
    expect(missing).toBeDefined();
    expect(missing!.state).toBe("NOT_CONFIGURED");

    setStorageEnv();
    const present = getIntegrationStatus().find((i) => i.name === "Supabase Storage");
    expect(present!.state).toBe("CONFIGURED_UNVERIFIED");
    expect(present!.note).toContain(FAKE_BUCKET);
  });

  it("the S3 line stays NOT_CONFIGURED when no AWS credentials exist", () => {
    const s3 = getIntegrationStatus().find((i) => i.name === "S3 storage (AWS)");
    expect(s3).toBeDefined();
    expect(s3!.state).toBe("NOT_CONFIGURED");
    expect(s3!.note).toMatch(/later alternative/);
  });
});
