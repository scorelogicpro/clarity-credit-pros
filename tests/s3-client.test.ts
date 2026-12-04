/**
 * S3 client tests — DEPLOY.md Step 3 (AWS S3 file storage).
 *
 * SigV4 signing is tested against the AWS-published test suite
 * (aws-sig-v4-test-suite, case get-vanilla-query-order-key-case):
 * a GET to example.amazonaws.com with Param2=value2&Param1=value1,
 * AKIDEXAMPLE / wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY, region
 * us-east-1, service "service", 20150830T123600Z — the exact
 * canonical request and the exact signature are asserted, not just
 * "a header exists". Operations run against a scripted fake fetch
 * (never the live API): the gate refuses without credentials, 200
 * is the only success evidence, 403 fails immediately, 5xx retries
 * (max 3 attempts), and the secret key never appears in any URL,
 * header, body, or returned object. No test contains a real
 * credential; the fake values below are markers used only to prove
 * they never leak.
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createHash } from "crypto";
import {
  __resetS3ForTests,
  __setS3FetchForTests,
  deleteObject,
  EMPTY_PAYLOAD_HASH,
  getObject,
  headObject,
  isS3Configured,
  presignGetUrl,
  putObject,
  signRequest,
  S3_MAX_OBJECT_BYTES,
  S3_PRESIGN_EXPIRES_SECONDS,
  type S3FetchFn,
} from "@/lib/integrations/s3-client";

// Fake credential markers — never real values; used only to prove
// the secret never leaks into a request or a returned object.
const FAKE_ACCESS_KEY = "AKIDEXAMPLELEAKCHECK0000";
const FAKE_SECRET = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY-LEAK-CHECK";
const FAKE_BUCKET = "credit-enforcement-documents-test";
const FAKE_REGION = "us-east-2";

const S3_ENV = ["AWS_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "S3_BUCKET"] as const;

function setS3Env(overrides: Partial<Record<(typeof S3_ENV)[number], string>> = {}): void {
  process.env.AWS_REGION = overrides.AWS_REGION ?? FAKE_REGION;
  process.env.AWS_ACCESS_KEY_ID = overrides.AWS_ACCESS_KEY_ID ?? FAKE_ACCESS_KEY;
  process.env.AWS_SECRET_ACCESS_KEY = overrides.AWS_SECRET_ACCESS_KEY ?? FAKE_SECRET;
  process.env.S3_BUCKET = overrides.S3_BUCKET ?? FAKE_BUCKET;
}

function clearS3Env(): void {
  for (const name of S3_ENV) delete process.env[name];
}

interface RecordedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Buffer | undefined;
}

function jsonHeaders(entries: Array<[string, string | null]>): { get: (name: string) => string | null } {
  const map = new Map(entries.map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name: string) => map.get(name.toLowerCase()) ?? null };
}

/** Scripted fake S3: a queue of responses plus a log of requests. */
function scriptedFetch(responses: Array<{ status: number; body?: string; headers?: Array<[string, string | null]> }>) {
  const requests: RecordedRequest[] = [];
  const queue = [...responses];
  const fetchFn: S3FetchFn = async (url, init) => {
    requests.push({ url, method: init.method, headers: init.headers, body: init.body });
    const next = queue.shift() ?? { status: 500, body: "" };
    const bytes = Buffer.from(next.body ?? "", "utf8");
    return {
      status: next.status,
      headers: jsonHeaders(next.headers ?? []),
      text: async () => bytes.toString("utf8"),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    };
  };
  return { fetchFn, requests };
}

beforeEach(() => {
  __resetS3ForTests();
  setS3Env();
});

afterEach(() => {
  __resetS3ForTests();
  clearS3Env();
});

describe("SigV4 signing — AWS test suite vector", () => {
  it("reproduces the get-vanilla-query-order-key-case signature exactly", () => {
    const signed = signRequest({
      method: "GET",
      host: "example.amazonaws.com",
      path: "/",
      query: [
        ["Param2", "value2"],
        ["Param1", "value1"],
      ],
      headers: { host: "example.amazonaws.com", "x-amz-date": "20150830T123600Z" },
      signedHeaders: "host;x-amz-date",
      payloadHash: EMPTY_PAYLOAD_HASH,
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
      region: "us-east-1",
      service: "service",
      amzDate: "20150830T123600Z",
    });
    expect(signed.canonicalRequest).toBe(
      [
        "GET",
        "/",
        "Param1=value1&Param2=value2",
        "host:example.amazonaws.com",
        "x-amz-date:20150830T123600Z",
        "",
        "host;x-amz-date",
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      ].join("\n"),
    );
    expect(signed.scope).toBe("20150830/us-east-1/service/aws4_request");
    expect(signed.signature).toBe("b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500");
    expect(signed.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, " +
        "SignedHeaders=host;x-amz-date, Signature=b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500",
    );
  });

  it("sorts query params and encodes segments in the canonical request", () => {
    const signed = signRequest({
      method: "GET",
      host: "example.amazonaws.com",
      path: "/letters/abc/v1.txt",
      query: [
        ["b", "2"],
        ["a", "1"],
      ],
      headers: { host: "example.amazonaws.com", "x-amz-date": "20150830T123600Z" },
      signedHeaders: "host;x-amz-date",
      payloadHash: EMPTY_PAYLOAD_HASH,
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
      region: "us-east-1",
      service: "service",
      amzDate: "20150830T123600Z",
    });
    expect(signed.canonicalRequest.split("\n")[2]).toBe("a=1&b=2");
    expect(signed.signature).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("configuration gate", () => {
  it("isS3Configured is false without credentials and putObject refuses", async () => {
    clearS3Env();
    expect(isS3Configured()).toBe(false);
    const { fetchFn, requests } = scriptedFetch([{ status: 200 }]);
    __setS3FetchForTests(fetchFn);
    const result = await putObject({ key: "letters/c/doc/v1.txt", bytes: Buffer.from("x"), contentType: "text/plain" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(requests).toHaveLength(0);
  });

  it("isS3Configured is true only with key + secret + bucket", () => {
    expect(isS3Configured()).toBe(true);
    delete process.env.S3_BUCKET;
    expect(isS3Configured()).toBe(false);
    setS3Env();
    delete process.env.AWS_SECRET_ACCESS_KEY;
    expect(isS3Configured()).toBe(false);
  });
});

describe("PUT", () => {
  it("succeeds only on HTTP 200, signs the request, encrypts, and never leaks the secret", async () => {
    const body = Buffer.from("letter body", "utf8");
    const { fetchFn, requests } = scriptedFetch([{ status: 200, headers: [["etag", '"abc123"']] }]);
    __setS3FetchForTests(fetchFn);
    const result = await putObject({ key: "letters/consumer_1/doc_1/v1.txt", bytes: body, contentType: "text/plain; charset=utf-8" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.etag).toBe('"abc123"');
    expect(requests).toHaveLength(1);
    const req = requests[0];
    expect(req.method).toBe("PUT");
    expect(req.url).toBe(
      `https://${FAKE_BUCKET}.s3.${FAKE_REGION}.amazonaws.com/letters/consumer_1/doc_1/v1.txt`,
    );
    expect(req.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLELEAKCHECK0000\//);
    expect(req.headers["x-amz-server-side-encryption"]).toBe("AES256");
    expect(req.headers["x-amz-content-sha256"]).toBe(
      createHash("sha256").update(body).digest("hex"),
    );
    expect(req.headers["x-amz-date"]).toMatch(/^\d{8}T\d{6}Z$/);
    expect(req.body).toEqual(body);
    // The secret appears nowhere in the request — URL, headers, or body.
    const serialized = JSON.stringify({ url: req.url, headers: req.headers, body: req.body?.toString("utf8") });
    expect(serialized).not.toContain(FAKE_SECRET);
    expect(serialized).not.toContain("wJalrXUtnFEMI");
  });

  it("fails immediately on HTTP 403 (permanent) with one attempt", async () => {
    const { fetchFn, requests } = scriptedFetch([{ status: 403 }, { status: 200 }]);
    __setS3FetchForTests(fetchFn);
    const result = await putObject({ key: "letters/c/d/v1.txt", bytes: Buffer.from("x"), contentType: "text/plain" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("S3_AUTH_FAILED");
      expect(result.error.transient).toBe(false);
    }
    expect(requests).toHaveLength(1);
  });

  it("retries transient 500s up to 3 attempts, then succeeds", async () => {
    const { fetchFn, requests } = scriptedFetch([{ status: 500 }, { status: 503 }, { status: 200 }]);
    __setS3FetchForTests(fetchFn);
    const result = await putObject({ key: "letters/c/d/v1.txt", bytes: Buffer.from("x"), contentType: "text/plain" });
    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(3);
  });

  it("gives up after 3 transient failures", async () => {
    const { fetchFn, requests } = scriptedFetch([{ status: 500 }, { status: 500 }, { status: 500 }, { status: 200 }]);
    __setS3FetchForTests(fetchFn);
    const result = await putObject({ key: "letters/c/d/v1.txt", bytes: Buffer.from("x"), contentType: "text/plain" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.transient).toBe(true);
    expect(requests).toHaveLength(3);
  });

  it("refuses an oversized object without touching the network", async () => {
    const { fetchFn, requests } = scriptedFetch([{ status: 200 }]);
    __setS3FetchForTests(fetchFn);
    const result = await putObject({
      key: "uploads/c/s/experian/report.pdf",
      bytes: Buffer.alloc(S3_MAX_OBJECT_BYTES + 1),
      contentType: "application/pdf",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("S3_OBJECT_TOO_LARGE");
    expect(requests).toHaveLength(0);
  });

  it("times out (transient) when the fetch never settles", async () => {
    const hanging: S3FetchFn = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
      });
    __setS3FetchForTests(hanging);
    const result = await putObject(
      { key: "letters/c/d/v1.txt", bytes: Buffer.from("x"), contentType: "text/plain" },
      { timeoutMs: 10 },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("S3_TIMEOUT");
      expect(result.error.transient).toBe(true);
    }
  });
});

describe("GET / HEAD / DELETE", () => {
  it("GET returns bytes only on HTTP 200", async () => {
    const { fetchFn } = scriptedFetch([{ status: 200, body: "report bytes", headers: [["content-type", "application/pdf"]] }]);
    __setS3FetchForTests(fetchFn);
    const result = await getObject({ key: "uploads/c/s/experian/report.pdf" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.bytes.toString("utf8")).toBe("report bytes");
      expect(result.value.contentType).toBe("application/pdf");
    }
  });

  it("GET 404 is a permanent S3_NOT_FOUND", async () => {
    const { fetchFn, requests } = scriptedFetch([{ status: 404 }, { status: 200 }]);
    __setS3FetchForTests(fetchFn);
    const result = await getObject({ key: "uploads/c/s/experian/missing.pdf" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("S3_NOT_FOUND");
      expect(result.error.transient).toBe(false);
    }
    expect(requests).toHaveLength(1);
  });

  it("HEAD 200 reports existence; HEAD 404 reports absence as success", async () => {
    const { fetchFn } = scriptedFetch([
      { status: 200, headers: [["content-length", "42"], ["content-type", "text/plain"]] },
      { status: 404 },
    ]);
    __setS3FetchForTests(fetchFn);
    const found = await headObject({ key: "letters/c/d/v1.txt" });
    expect(found.ok).toBe(true);
    if (found.ok) {
      expect(found.value.exists).toBe(true);
      expect(found.value.contentLength).toBe(42);
    }
    const missing = await headObject({ key: "letters/c/d/v9.txt" });
    expect(missing.ok).toBe(true);
    if (missing.ok) expect(missing.value.exists).toBe(false);
  });

  it("DELETE accepts 204 and is gated when unconfigured", async () => {
    const { fetchFn, requests } = scriptedFetch([{ status: 204 }]);
    __setS3FetchForTests(fetchFn);
    const result = await deleteObject({ key: "letters/c/d/v1.txt" });
    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0].method).toBe("DELETE");
    clearS3Env();
    const refused = await deleteObject({ key: "letters/c/d/v1.txt" });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(requests).toHaveLength(1);
  });
});

describe("presigned GET URLs", () => {
  const FIXED_NOW = new Date("2026-11-19T10:00:00Z");

  it("produces a 15-minute URL with the signed params and no secret", () => {
    const result = presignGetUrl("letters/consumer_1/doc_1/v1.txt", { now: FIXED_NOW });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.expiresInSeconds).toBe(S3_PRESIGN_EXPIRES_SECONDS);
    const url = new URL(result.value.url);
    expect(url.hostname).toBe(`${FAKE_BUCKET}.s3.${FAKE_REGION}.amazonaws.com`);
    expect(url.pathname).toBe("/letters/consumer_1/doc_1/v1.txt");
    expect(url.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(url.searchParams.get("X-Amz-Credential")).toBe(
      `${FAKE_ACCESS_KEY}/20261119/${FAKE_REGION}/s3/aws4_request`,
    );
    expect(url.searchParams.get("X-Amz-Date")).toBe("20261119T100000Z");
    expect(url.searchParams.get("X-Amz-Expires")).toBe(String(S3_PRESIGN_EXPIRES_SECONDS));
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(result.value.url).not.toContain(FAKE_SECRET);
    expect(result.value.url).not.toContain("wJalrXUtnFEMI");
  });

  it("is deterministic for a fixed time and verifies against signRequest", () => {
    const first = presignGetUrl("letters/c/d/v1.txt", { now: FIXED_NOW });
    const second = presignGetUrl("letters/c/d/v1.txt", { now: FIXED_NOW });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.value.url).toBe(second.value.url);
    // Recompute the signature from the URL's own query params: the
    // presign path must canonicalize exactly like header signing.
    const url = new URL(first.value.url);
    const query: Array<[string, string]> = [...url.searchParams.entries()].filter(([k]) => k !== "X-Amz-Signature");
    const signed = signRequest({
      method: "GET",
      host: url.hostname,
      path: url.pathname,
      query,
      headers: { host: url.hostname },
      signedHeaders: "host",
      payloadHash: "UNSIGNED-PAYLOAD",
      accessKeyId: FAKE_ACCESS_KEY,
      secretAccessKey: FAKE_SECRET,
      region: FAKE_REGION,
      service: "s3",
      amzDate: "20261119T100000Z",
    });
    expect(signed.signature).toBe(url.searchParams.get("X-Amz-Signature"));
  });

  it("refuses when unconfigured and when the key is empty", () => {
    clearS3Env();
    const refused = presignGetUrl("letters/c/d/v1.txt", { now: FIXED_NOW });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe("PROVIDER_NOT_CONFIGURED");
    setS3Env();
    const empty = presignGetUrl("", { now: FIXED_NOW });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error.code).toBe("S3_INVALID_KEY");
  });
});
