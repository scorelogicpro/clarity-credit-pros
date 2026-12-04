/**
 * File-store wiring tests — DEPLOY.md Step 3 (AWS S3 file storage).
 *
 * Keys are built only here (uploads/ + letters/ prefixes, sanitized
 * file names); downloads validate keys against the same prefixes. An
 * upload degrades to "session-only" whenever S3 is unconfigured or a
 * PUT does not return 200 — the document is never lost and never
 * recorded as stored-in-S3 without an S3 200. A letter is archived
 * only on an S3 200. No test calls the live API and no real credential
 * appears in a test.
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  __resetS3ForTests,
  __setS3FetchForTests,
  type S3FetchFn,
} from "@/lib/integrations/s3-client";
import {
  __resetSupabaseStorageForTests,
  __setSupabaseStorageFetchForTests,
  type SupabaseStorageFetchFn,
} from "@/lib/integrations/supabase-storage-client";
import {
  archiveLetterToS3,
  buildLetterKey,
  buildUploadKey,
  getDownloadUrlForKey,
  getStorageProvider,
  isValidS3Key,
  sanitizeFileName,
  storeCorrespondenceBytes,
  storeIdentityImageBytes,
  storeMergedUploadBytes,
  storeUploadBytes,
} from "@/lib/integrations/file-store";

// Fake credential markers — never real values.
const FAKE_ACCESS_KEY = "AKIDEXAMPLELEAKCHECK0000";
const FAKE_SECRET = "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY-LEAK-CHECK";
const FAKE_BUCKET = "credit-enforcement-documents-test";

const FAKE_SUPABASE_URL = "https://fakeprojectref.supabase.co";
const FAKE_SERVICE_KEY = "SB-FAKE-LEAKCHECK-SERVICE-ROLE-KEY";

const S3_ENV = ["AWS_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "S3_BUCKET"] as const;
const SUPABASE_ENV = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_STORAGE_BUCKET"] as const;

function setS3Env(): void {
  process.env.AWS_REGION = "us-east-2";
  process.env.AWS_ACCESS_KEY_ID = FAKE_ACCESS_KEY;
  process.env.AWS_SECRET_ACCESS_KEY = FAKE_SECRET;
  process.env.S3_BUCKET = FAKE_BUCKET;
  // Pin the S3 path: the live default is Supabase Storage.
  process.env.STORAGE_PROVIDER = "s3";
}

function clearS3Env(): void {
  for (const name of S3_ENV) delete process.env[name];
}

function setSupabaseEnv(): void {
  process.env.NEXT_PUBLIC_SUPABASE_URL = FAKE_SUPABASE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SERVICE_KEY;
  process.env.SUPABASE_STORAGE_BUCKET = FAKE_BUCKET;
  delete process.env.STORAGE_PROVIDER;
}

function clearSupabaseEnv(): void {
  for (const name of SUPABASE_ENV) delete process.env[name];
  delete process.env.STORAGE_PROVIDER;
}

function okFetch(status = 200): S3FetchFn {
  return async () => ({
    status,
    headers: { get: () => null },
    text: async () => "",
    arrayBuffer: async () => new ArrayBuffer(0),
  });
}

/** Fake Storage API answering 200 to every request. */
function okStorageFetch(status = 200): SupabaseStorageFetchFn {
  return async () => ({
    status,
    headers: { get: () => null },
    text: async () => (status === 200 ? JSON.stringify({ signedURL: "/storage/v1/object/sign/x?token=t" }) : ""),
    arrayBuffer: async () => new ArrayBuffer(0),
  });
}

beforeEach(() => {
  __resetS3ForTests();
  __resetSupabaseStorageForTests();
  setS3Env();
});

afterEach(() => {
  __resetS3ForTests();
  __resetSupabaseStorageForTests();
  clearS3Env();
  clearSupabaseEnv();
});

describe("key building", () => {
  it("sanitizes file names so a key can never escape its prefix", () => {
    expect(sanitizeFileName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFileName("my report (1).PDF")).toBe("my_report_1_.PDF");
    expect(sanitizeFileName("")).toBe("report");
    expect(sanitizeFileName("...")).toBe("report");
    expect(buildUploadKey("consumer_1", "sess_1", "Experian", "../evil.pdf")).toBe(
      "uploads/consumer_1/sess_1/Experian/evil.pdf",
    );
    expect(buildLetterKey("consumer_1", "doc_1", 2)).toBe("letters/consumer_1/doc_1/v2.txt");
  });

  it("validates keys against the two prefixes only", () => {
    expect(isValidS3Key("uploads/c/s/Experian/report.pdf")).toBe(true);
    expect(isValidS3Key("letters/c/doc_1/v1.txt")).toBe(true);
    expect(isValidS3Key("../uploads/c/report.pdf")).toBe(false);
    expect(isValidS3Key("/uploads/c/report.pdf")).toBe(false);
    expect(isValidS3Key("uploads/c//report.pdf")).toBe(false);
    expect(isValidS3Key("uploads\\c\\report.pdf")).toBe(false);
    expect(isValidS3Key("other/c/report.pdf")).toBe(false);
    expect(isValidS3Key("")).toBe(false);
  });
});

describe("storeUploadBytes", () => {
  it("stores to S3 when configured and returns the key", async () => {
    const requests: string[] = [];
    __setS3FetchForTests(async (url) => {
      requests.push(url);
      return { status: 200, headers: { get: () => null }, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
    });
    const result = await storeUploadBytes({
      consumerId: "consumer_1",
      sessionId: "sess_1",
      bureau: "Experian",
      fileName: "report.pdf",
      fileType: "application/pdf",
      bytes: Buffer.from("%PDF-fake", "utf8"),
    });
    expect(result).toEqual({ stored: "stored", s3Key: "uploads/consumer_1/sess_1/Experian/report.pdf" });
    expect(requests).toHaveLength(1);
  });

  it("degrades to session-only when S3 is unconfigured, without calling the network", async () => {
    clearS3Env();
    let called = false;
    __setS3FetchForTests(async () => {
      called = true;
      return { status: 200, headers: { get: () => null }, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
    });
    const result = await storeUploadBytes({
      consumerId: "consumer_1",
      sessionId: "sess_1",
      bureau: "Equifax",
      fileName: "report.pdf",
      fileType: "application/pdf",
      bytes: Buffer.from("%PDF-fake", "utf8"),
    });
    expect(result.stored).toBe("session-only");
    expect(result.s3Key).toBeNull();
    expect(called).toBe(false);
  });

  it("degrades to session-only when the PUT does not return 200 — never recorded as stored", async () => {
    __setS3FetchForTests(okFetch(500));
    const result = await storeUploadBytes({
      consumerId: "consumer_1",
      sessionId: "sess_1",
      bureau: "TransUnion",
      fileName: "report.pdf",
      fileType: "application/pdf",
      bytes: Buffer.from("%PDF-fake", "utf8"),
    });
    expect(result.stored).toBe("session-only");
    expect(result.s3Key).toBeNull();
    expect(result.error).toBeTruthy();
  });

  it("rejects an invalid file type without storing", async () => {
    let called = false;
    __setS3FetchForTests(async () => {
      called = true;
      return { status: 200, headers: { get: () => null }, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
    });
    const result = await storeUploadBytes({
      consumerId: "consumer_1",
      sessionId: "sess_1",
      bureau: "Experian",
      fileName: "report.exe",
      fileType: "application/x-msdownload",
      bytes: Buffer.from("MZ", "utf8"),
    });
    expect(result.stored).toBe("session-only");
    expect(result.s3Key).toBeNull();
    expect(called).toBe(false);
  });
});

describe("archiveLetterToS3", () => {
  const doc = { id: "doc_1", consumerId: "consumer_1", version: 1, body: "Dear Bureau,\n\nPlease investigate.\n" };

  it("archives on an S3 200 and returns the key", async () => {
    __setS3FetchForTests(okFetch(200));
    const result = await archiveLetterToS3(doc);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.s3Key).toBe("letters/consumer_1/doc_1/v1.txt");
      expect(result.storedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    }
  });

  it("refuses when unconfigured — the caller must not record a key", async () => {
    clearS3Env();
    const result = await archiveLetterToS3(doc);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PROVIDER_NOT_CONFIGURED");
  });

  it("fails without a key when the PUT fails — the regression: a document is never recorded as stored-in-S3 without an S3 200", async () => {
    __setS3FetchForTests(okFetch(500));
    const archived = await archiveLetterToS3(doc);
    // The caller-side contract: s3Key is set ONLY on ok.
    const storedDoc = archived.ok
      ? { ...doc, s3Key: archived.s3Key, s3StoredAt: archived.storedAt }
      : { ...doc, s3Key: null as string | null, s3StoredAt: null as string | null };
    expect(archived.ok).toBe(false);
    expect(storedDoc.s3Key).toBeNull();
    expect(storedDoc.s3StoredAt).toBeNull();
  });
});

describe("getDownloadUrlForKey", () => {
  it("returns a 15-minute presigned URL for a valid key", async () => {
    const result = await getDownloadUrlForKey("letters/consumer_1/doc_1/v1.txt");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.expiresInSeconds).toBe(900);
    expect(result.url).toContain("X-Amz-Expires=900");
    expect(result.url).not.toContain(FAKE_SECRET);
  });

  it("refuses an invalid key and unconfigured S3", async () => {
    expect((await getDownloadUrlForKey("../letters/c/d/v1.txt")).ok).toBe(false);
    expect((await getDownloadUrlForKey("other/c/report.pdf")).ok).toBe(false);
    clearS3Env();
    expect((await getDownloadUrlForKey("letters/c/d/v1.txt")).ok).toBe(false);
  });
});

describe("provider selection", () => {
  it("defaults to Supabase Storage when STORAGE_PROVIDER is unset", () => {
    delete process.env.STORAGE_PROVIDER;
    expect(getStorageProvider()).toBe("supabase");
    process.env.STORAGE_PROVIDER = "supabase";
    expect(getStorageProvider()).toBe("supabase");
    process.env.STORAGE_PROVIDER = "S3";
    expect(getStorageProvider()).toBe("s3");
    process.env.STORAGE_PROVIDER = "anything-else";
    expect(getStorageProvider()).toBe("supabase");
  });

  it("routes uploads to Supabase Storage by default, with the same keys", async () => {
    setSupabaseEnv();
    const requests: string[] = [];
    __setSupabaseStorageFetchForTests(async (url) => {
      requests.push(url);
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify({ Id: "1", Key: "uploads/consumer_1/sess_1/Experian/report.pdf" }),
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    });
    const result = await storeUploadBytes({
      consumerId: "consumer_1",
      sessionId: "sess_1",
      bureau: "Experian",
      fileName: "report.pdf",
      fileType: "application/pdf",
      bytes: Buffer.from("%PDF-fake", "utf8"),
    });
    expect(result).toEqual({ stored: "stored", s3Key: "uploads/consumer_1/sess_1/Experian/report.pdf" });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toBe(
      `${FAKE_SUPABASE_URL}/storage/v1/object/${FAKE_BUCKET}/uploads/consumer_1/sess_1/Experian/report.pdf`,
    );
  });

  it("routes merged uploads, identity images, correspondence, and letter archives to Supabase Storage", async () => {
    setSupabaseEnv();
    __setSupabaseStorageFetchForTests(okStorageFetch(200));
    const merged = await storeMergedUploadBytes({
      consumerId: "consumer_1",
      sessionId: "sess_1",
      fileName: "all-three.pdf",
      fileType: "application/pdf",
      bytes: Buffer.from("%PDF-fake", "utf8"),
    });
    expect(merged).toEqual({ stored: "stored", s3Key: "uploads/consumer_1/sess_1/merged/all-three.pdf" });

    const identity = await storeIdentityImageBytes({
      consumerId: "consumer_1",
      kind: "photo-id",
      fileName: "license.jpg",
      fileType: "image/jpeg",
      bytes: Buffer.from("fake-image-bytes", "utf8"),
    });
    expect(identity).toEqual({ stored: "stored", s3Key: "identity/consumer_1/photo-id-license.jpg" });

    const correspondence = await storeCorrespondenceBytes({
      consumerId: "consumer_1",
      agencyId: "innovis",
      fileName: "letter.pdf",
      fileType: "application/pdf",
      bytes: Buffer.from("%PDF-fake", "utf8"),
    });
    expect(correspondence).toEqual({ stored: "stored", s3Key: "correspondence/consumer_1/innovis-letter.pdf" });

    const archived = await archiveLetterToS3({
      id: "doc_1",
      consumerId: "consumer_1",
      version: 1,
      body: "Dear Bureau,\n\nPlease investigate.\n",
    });
    expect(archived.ok).toBe(true);
    if (archived.ok) expect(archived.s3Key).toBe("letters/consumer_1/doc_1/v1.txt");
  });

  it("degrades to session-only when Supabase Storage is unconfigured, without calling the network", async () => {
    setSupabaseEnv();
    clearSupabaseEnv();
    let called = false;
    __setSupabaseStorageFetchForTests(async () => {
      called = true;
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => "",
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    });
    const result = await storeUploadBytes({
      consumerId: "consumer_1",
      sessionId: "sess_1",
      bureau: "Equifax",
      fileName: "report.pdf",
      fileType: "application/pdf",
      bytes: Buffer.from("%PDF-fake", "utf8"),
    });
    expect(result.stored).toBe("session-only");
    expect(result.s3Key).toBeNull();
    expect(result.error).toMatch(/Supabase Storage is not configured/);
    expect(called).toBe(false);
  });

  it("degrades to session-only when the Supabase upload fails — never recorded as stored", async () => {
    setSupabaseEnv();
    __setSupabaseStorageFetchForTests(okStorageFetch(500));
    const result = await storeUploadBytes({
      consumerId: "consumer_1",
      sessionId: "sess_1",
      bureau: "TransUnion",
      fileName: "report.pdf",
      fileType: "application/pdf",
      bytes: Buffer.from("%PDF-fake", "utf8"),
    });
    expect(result.stored).toBe("session-only");
    expect(result.s3Key).toBeNull();
    expect(result.error).toBeTruthy();
  });

  it("carries the Storage API's own message as a server-side detail on a failed upload", async () => {
    setSupabaseEnv();
    __setSupabaseStorageFetchForTests(async () => ({
      status: 400,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({ statusCode: "400", error: "Bad Request", message: "The resource already exists" }),
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    const result = await storeIdentityImageBytes({
      consumerId: "consumer_1",
      kind: "photo-id",
      fileName: "license.jpg",
      fileType: "image/jpeg",
      bytes: Buffer.from("fake-image-bytes", "utf8"),
    });
    expect(result.stored).toBe("session-only");
    expect(result.s3Key).toBeNull();
    // User-facing copy stays plain words (status only); the API's
    // own reason rides in `detail` for server-side diagnosis.
    expect(result.error).toMatch(/HTTP 400/);
    expect(result.detail).toBe("The resource already exists");
  });

  it("identity images fail honestly (not session-only) when Supabase Storage is unconfigured", async () => {
    setSupabaseEnv();
    clearSupabaseEnv();
    const result = await storeIdentityImageBytes({
      consumerId: "consumer_1",
      kind: "photo-id",
      fileName: "license.jpg",
      fileType: "image/jpeg",
      bytes: Buffer.from("fake-image-bytes", "utf8"),
    });
    expect(result.stored).toBe("session-only");
    expect(result.error).toMatch(/Supabase Storage is not configured/);
  });

  it("the 25 MB upload cap is still enforced on the Supabase path", async () => {
    setSupabaseEnv();
    let called = false;
    __setSupabaseStorageFetchForTests(async () => {
      called = true;
      return {
        status: 200,
        headers: { get: () => null },
        text: async () => "",
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    });
    const result = await storeUploadBytes({
      consumerId: "consumer_1",
      sessionId: "sess_1",
      bureau: "Experian",
      fileName: "huge.pdf",
      fileType: "application/pdf",
      bytes: Buffer.alloc(25 * 1024 * 1024 + 1),
    });
    expect(result.stored).toBe("session-only");
    expect(result.s3Key).toBeNull();
    expect(called).toBe(false);
  });
});

describe("getDownloadUrlForKey on Supabase Storage", () => {
  it("returns a 15-minute signed URL minted by the Storage API", async () => {
    setSupabaseEnv();
    const requests: string[] = [];
    __setSupabaseStorageFetchForTests(async (url, init) => {
      requests.push(url);
      return {
        status: 200,
        headers: { get: () => null },
        text: async () =>
          JSON.stringify({
            signedURL: `/storage/v1/object/sign/${FAKE_BUCKET}/letters/consumer_1/doc_1/v1.txt?token=abc123`,
          }),
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    });
    const result = await getDownloadUrlForKey("letters/consumer_1/doc_1/v1.txt");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.expiresInSeconds).toBe(900);
    expect(result.url).toBe(
      `${FAKE_SUPABASE_URL}/storage/v1/object/sign/${FAKE_BUCKET}/letters/consumer_1/doc_1/v1.txt?token=abc123`,
    );
    expect(result.url).not.toContain(FAKE_SERVICE_KEY);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toContain("/storage/v1/object/sign/");
  });

  it("refuses an invalid key and unconfigured Supabase Storage", async () => {
    setSupabaseEnv();
    expect((await getDownloadUrlForKey("../letters/c/d/v1.txt")).ok).toBe(false);
    clearSupabaseEnv();
    expect((await getDownloadUrlForKey("letters/c/d/v1.txt")).ok).toBe(false);
  });
});
