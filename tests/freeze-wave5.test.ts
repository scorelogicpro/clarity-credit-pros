/**
 * Freeze fix wave 5 — storage, UX, cosmetics (audit C13–C16,
 * C19–C24, C26, M2–M5, M10) + two residuals (B/C enclosure
 * bodies, skip-link completion) + C17/C18 closed by verification.
 *
 * - C13 tab-loss warning, C19 continue button, C20 wording,
 *   C21 print, C22 remove confirm, C23 loading states, C24
 *   what-happens-next, C26 visible "when" text: page source
 *   assertions (the page is a client component).
 * - C14 download path (signed link for stored files, plain
 *   "nothing to download" for record-only), C15 remove deletes
 *   stored bytes via a file-store delete on both providers and
 *   keeps the record when the provider delete fails, C16 GETs
 *   have no write side effects (generation is an explicit POST).
 * - M2 "s3" → "stored" with a legacy alias on read, M3 pdf 404
 *   never echoes the consumer id, M4 random-UUID correspondence
 *   ids, M5 labelled Reference / "Unknown bureau", M10 shield +
 *   padlock illustration.
 * - C17/C18 verified closed, not rebuilt: the dashboard needs
 *   the owning session (a random id without one gets 403, not
 *   200-with-zeros) and the html route uses the session guard.
 *
 * Synthetic fixtures only (Jordan Lee / Springfield IL). No real
 * API calls, no pushes, no deploys.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import path from "path";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { clearAudits } from "@/lib/audit/store";
import { clearDocumentsStore } from "@/lib/documents/store";
import { __clearIntakeRegistryForTests } from "@/lib/foundation/intake-fields";
import { __clearConsentLedgerForTests } from "@/lib/foundation/consent";
import { __clearVaultForTests } from "@/lib/foundation/vault";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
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
  clearFreezeStore,
  getIdentityDocumentChecklist,
  getLatestFreezeCompletionReport,
  getRelationshipCoverageReport,
  listFreezeCorrespondence,
  saveFreezeCorrespondence,
} from "@/lib/freeze/store";
import { mergeFreezeProfile } from "@/lib/freeze/profile";
import { generateRequest, runEligibility } from "@/lib/freeze/engine";
import { buildFreezeLetter } from "@/lib/freeze/requests";
import {
  deleteStoredObject,
  normalizeStoredState,
  storeCorrespondenceBytes,
} from "@/lib/integrations/file-store";
import { FreezeIllustration } from "@/lib/onboarding/illustrations";
import type { FreezeConsumerProfile } from "@/lib/freeze/types";
import {
  POST as postCorrespondence,
  GET as getCorrespondence,
  DELETE as deleteCorrespondence,
} from "@/app/api/freeze/correspondence/route";
import { GET as downloadCorrespondence } from "@/app/api/freeze/correspondence/download/route";
import {
  GET as getDeliverables,
  POST as postDeliverables,
} from "@/app/api/freeze/deliverables/route";
import { GET as getReport, POST as postReport } from "@/app/api/freeze/report/route";
import { GET as getReportPdf } from "@/app/api/freeze/report/pdf/route";
import { GET as getDashboard } from "@/app/api/freeze/dashboard/route";
import { GET as getRequestHtml } from "@/app/api/freeze/requests/[id]/html/route";

const ROOT = path.resolve(__dirname, "..");
const CONSUMER = "test-consumer-freeze-wave5";
const OTHER_CONSUMER = "test-consumer-freeze-wave5-other";
const AGENCY = "innovis";
const DESTINATION = "PO Box 1, Springfield, IL 62701 (consumer-verified)";

let SESSION_ID = "";
let OTHER_SESSION_ID = "";

/** Minimal in-memory stand-in for Supabase (same shape as the data-layer tests). */
class FakeAdapter implements RepositoryAdapter {
  tables = new Map<string, Map<string, Record<string, unknown>>>();
  private table(name: string): Map<string, Record<string, unknown>> {
    const existing = this.tables.get(name);
    if (existing) return existing;
    const created = new Map<string, Record<string, unknown>>();
    this.tables.set(name, created);
    return created;
  }
  async upsert(table: string, row: Record<string, unknown>, onConflict = "id"): Promise<void> {
    const key =
      onConflict === "aggregate,app_id"
        ? `${String(row.aggregate)}:${String(row.app_id)}`
        : String(row[onConflict] ?? row.id);
    this.table(table).set(key, { ...row });
  }
  async deleteEq(table: string, column: string, value: string): Promise<void> {
    for (const [key, row] of this.table(table)) {
      if (String(row[column]) === value) this.table(table).delete(key);
    }
  }
  async selectAll(table: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    const rows = [...this.table(table).values()].map((r) => ({ ...r }));
    rows.sort((a, b) => String(a[orderBy] ?? "").localeCompare(String(b[orderBy] ?? "")));
    return rows;
  }
  async selectEq(table: string, column: string, value: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    return (await this.selectAll(table, orderBy)).filter((r) => String(r[column]) === value);
  }
}

/** The profile a customer types into the intake: Jordan Lee, complete. */
function jordanLeeProfile(consumerId = CONSUMER): FreezeConsumerProfile {
  const merged = mergeFreezeProfile(undefined, {
    consumerId,
    legalFirstName: "Jordan",
    legalLastName: "Lee",
    currentAddress: "123 Main St, Springfield, IL 62701",
    dateOfBirth: "1990-01-01",
    ssnLastFour: "6789",
    email: "jordan@example.com",
    telephone: "555-010-9999",
    stateOfResidence: "IL",
    prepareAuthorized: true,
    submitAuthorized: true,
  });
  if (!merged.ok) throw new Error(`Jordan Lee profile failed to merge: ${merged.reason}`);
  return merged.profile;
}

function src(rel: string): string {
  return readFileSync(path.join(ROOT, rel), "utf8");
}

function freezePage(): string {
  return src("app/freeze/page.tsx");
}

function postJsonRequest(url: string, body: Record<string, unknown>, method = "POST"): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function correspondenceRequest(body: Record<string, unknown>, method: "POST" | "DELETE"): Request {
  return postJsonRequest("http://localhost/api/freeze/correspondence", {
    sessionId: body.consumerId === OTHER_CONSUMER ? OTHER_SESSION_ID : SESSION_ID,
    ...body,
  }, method);
}

function pdfFileData(): string {
  return Buffer.from("%PDF-1.4 synthetic correspondence", "utf8").toString("base64");
}

async function uploadLetter(): Promise<{ id: string; status: number }> {
  const res = await postCorrespondence(
    correspondenceRequest({
      consumerId: CONSUMER,
      agencyId: AGENCY,
      fileName: "agency-letter.pdf",
      fileType: "application/pdf",
      fileData: pdfFileData(),
      description: "Denial letter from the agency.",
    }, "POST"),
  );
  const data = await res.json();
  return { id: data.correspondence?.id as string, status: res.status };
}

/** One drafted template-A request for ChexSystems, via the engine. */
function draftedRequest() {
  const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
  const generated = generateRequest({
    consumerId: CONSUMER,
    agencyId: "chexsystems",
    template: "A",
    profile: jordanLeeProfile(),
    assessmentId: assessment.id,
    consumerProvidedDestination: DESTINATION,
  });
  if (!generated.ok) throw new Error(`setup generation failed: ${generated.reason}`);
  return generated.request;
}

// Fake credential markers — never real values.
const FAKE_ACCESS_KEY = "AKIDEXAMPLELEAKCHECK0000";
const FAKE_SECRET = "FAKE-LEAKCHECK-SECRET-0000000000000000000000000000";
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
  process.env.STORAGE_PROVIDER = "s3";
}

function setSupabaseEnv(): void {
  process.env.NEXT_PUBLIC_SUPABASE_URL = FAKE_SUPABASE_URL;
  process.env.SUPABASE_SERVICE_ROLE_KEY = FAKE_SERVICE_KEY;
  process.env.SUPABASE_STORAGE_BUCKET = FAKE_BUCKET;
  delete process.env.STORAGE_PROVIDER;
}

function clearStorageEnv(): void {
  for (const name of [...S3_ENV, ...SUPABASE_ENV]) delete process.env[name];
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

function okStorageFetch(status = 200): SupabaseStorageFetchFn {
  return async () => ({
    status,
    headers: { get: () => null },
    text: async () => (status === 200 ? JSON.stringify({ signedURL: "/storage/v1/object/sign/x?token=fake" }) : ""),
    arrayBuffer: async () => new ArrayBuffer(0),
  });
}

beforeEach(() => {
  __clearStoreForTests();
  SESSION_ID = createSession(CONSUMER).id;
  OTHER_SESSION_ID = createSession(OTHER_CONSUMER).id;
  clearFreezeStore();
  clearAudits();
  clearDocumentsStore();
  __clearIntakeRegistryForTests();
  __clearConsentLedgerForTests();
  __clearVaultForTests();
  __setRepositoryAdapterForTests(new FakeAdapter());
  __resetS3ForTests();
  __resetSupabaseStorageForTests();
  clearStorageEnv();
});

afterEach(() => {
  __resetRepositoryForTests();
  __resetS3ForTests();
  __resetSupabaseStorageForTests();
  clearStorageEnv();
});

describe("M2 — stored, not s3, with the legacy value aliased on read", () => {
  it("normalizeStoredState maps the legacy s3 value to stored and never invents stored", () => {
    expect(normalizeStoredState("s3")).toBe("stored");
    expect(normalizeStoredState("stored")).toBe("stored");
    expect(normalizeStoredState("session-only")).toBe("session-only");
    expect(normalizeStoredState(undefined)).toBe("session-only");
    expect(normalizeStoredState("bogus")).toBe("session-only");
  });

  it("storeCorrespondenceBytes returns stored (not s3) on a provider 200", async () => {
    setS3Env();
    __setS3FetchForTests(okFetch(200));
    const result = await storeCorrespondenceBytes({
      consumerId: CONSUMER,
      agencyId: AGENCY,
      fileName: "letter.pdf",
      fileType: "application/pdf",
      bytes: Buffer.from("%PDF-1.4 synthetic", "utf8"),
    });
    expect(result).toEqual({ stored: "stored", s3Key: `correspondence/${CONSUMER}/${AGENCY}-letter.pdf` });
  });

  it("the freeze page reads the stored value through the alias, never the bare s3 literal", () => {
    const page = freezePage();
    expect(page).toContain("storedValue(data.stored)");
    expect(page).not.toContain('data.stored === "s3"');
    expect(page).toContain('value === "stored" || value === "s3"');
  });
});

describe("C15 — Remove deletes the stored bytes, or the record stays", () => {
  const KEY = `correspondence/${CONSUMER}/${AGENCY}-letter.pdf`;

  function storedRecord() {
    saveFreezeCorrespondence({
      id: `fcorr-up-${crypto.randomUUID()}`,
      consumerId: CONSUMER,
      agencyId: AGENCY,
      fileName: "agency-letter.pdf",
      s3Key: KEY,
      description: "Denial letter from the agency.",
      receivedAt: new Date().toISOString(),
    });
    return listFreezeCorrespondence().find((c) => c.consumerId === CONSUMER)!;
  }

  it("deleteStoredObject DELETEs through S3 and reports ok only on 200/204", async () => {
    setS3Env();
    const seen: Array<{ url: string; method: string }> = [];
    __setS3FetchForTests(async (url, init) => {
      seen.push({ url, method: init.method });
      return { status: 204, headers: { get: () => null }, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
    });
    expect(await deleteStoredObject(KEY)).toEqual({ ok: true });
    expect(seen).toHaveLength(1);
    expect(seen[0].method).toBe("DELETE");
    expect(seen[0].url).toContain("correspondence");
  });

  it("deleteStoredObject DELETEs through Supabase Storage; a 404 counts as deleted", async () => {
    setSupabaseEnv();
    const seen: string[] = [];
    __setSupabaseStorageFetchForTests(async (url, init) => {
      seen.push(init.method);
      return { status: 404, headers: { get: () => null }, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
    });
    expect(await deleteStoredObject(KEY)).toEqual({ ok: true });
    expect(seen).toEqual(["DELETE"]);
  });

  it("deleteStoredObject fails honestly on a provider 500 and refuses an invalid key", async () => {
    setSupabaseEnv();
    __setSupabaseStorageFetchForTests(okStorageFetch(500));
    const failed = await deleteStoredObject(KEY);
    expect(failed.ok).toBe(false);
    expect(await deleteStoredObject("../escape.pdf")).toEqual({
      ok: false,
      error: "That storage key is not a file this app stored.",
    });
    clearStorageEnv();
    expect((await deleteStoredObject(KEY)).ok).toBe(false);
  });

  it("DELETE removes the record and its stored copy on a provider 200", async () => {
    const record = storedRecord();
    setSupabaseEnv();
    const seen: string[] = [];
    __setSupabaseStorageFetchForTests(async (url, init) => {
      seen.push(init.method);
      return { status: 200, headers: { get: () => null }, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
    });
    const res = await deleteCorrespondence(correspondenceRequest({ id: record.id, consumerId: CONSUMER }, "DELETE"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.storedFileDeleted).toBe(true);
    expect(seen).toEqual(["DELETE"]);
    const kept = listFreezeCorrespondence().find((c) => c.id === record.id)!;
    expect(kept.fileName).toBeNull();
    expect(kept.s3Key).toBeNull();
  });

  it("DELETE keeps the record and says so when the provider delete fails", async () => {
    const record = storedRecord();
    setSupabaseEnv();
    __setSupabaseStorageFetchForTests(okStorageFetch(500));
    const res = await deleteCorrespondence(correspondenceRequest({ id: record.id, consumerId: CONSUMER }, "DELETE"));
    expect(res.status).toBe(502);
    const data = await res.json();
    expect(data.error).toMatch(/could not be deleted/);
    const kept = listFreezeCorrespondence().find((c) => c.id === record.id)!;
    expect(kept.fileName).toBe("agency-letter.pdf");
    expect(kept.s3Key).toBe(KEY);
    // The list still shows it.
    const list = await getCorrespondence(
      new Request(`http://localhost/api/freeze/correspondence?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`),
    );
    expect((await list.json()).correspondence.map((c: { id: string }) => c.id)).toContain(record.id);
  });

  it("DELETE of a record-only upload needs no provider call", async () => {
    const { id } = await uploadLetter();
    const res = await deleteCorrespondence(correspondenceRequest({ id, consumerId: CONSUMER }, "DELETE"));
    expect(res.status).toBe(200);
    expect((await res.json()).storedFileDeleted).toBe(false);
  });
});

describe("C14 — a stored letter can be downloaded; a record-only one says so", () => {
  const KEY = `correspondence/${CONSUMER}/${AGENCY}-letter.pdf`;

  it("GET download returns a 15-minute signed link for a stored file", async () => {
    saveFreezeCorrespondence({
      id: `fcorr-up-${crypto.randomUUID()}`,
      consumerId: CONSUMER,
      agencyId: AGENCY,
      fileName: "agency-letter.pdf",
      s3Key: KEY,
      description: "Denial letter from the agency.",
      receivedAt: new Date().toISOString(),
    });
    const record = listFreezeCorrespondence().find((c) => c.consumerId === CONSUMER)!;
    setSupabaseEnv();
    __setSupabaseStorageFetchForTests(okStorageFetch(200));
    const res = await downloadCorrespondence(
      new Request(
        `http://localhost/api/freeze/correspondence/download?id=${record.id}&consumerId=${CONSUMER}&sessionId=${SESSION_ID}`,
      ),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(typeof data.url).toBe("string");
    expect(data.url).toContain("fakeprojectref.supabase.co");
    expect(data.expiresInSeconds).toBe(900);
    expect(data).not.toHaveProperty("s3Key");
  });

  it("GET download says plainly there is nothing to download for a record-only file", async () => {
    const { id } = await uploadLetter();
    const res = await downloadCorrespondence(
      new Request(
        `http://localhost/api/freeze/correspondence/download?id=${id}&consumerId=${CONSUMER}&sessionId=${SESSION_ID}`,
      ),
    );
    expect(res.status).toBe(404);
    expect((await res.json()).error).toMatch(/nothing to download/);
  });

  it("GET download refuses a session that does not own the record", async () => {
    const { id } = await uploadLetter();
    const res = await downloadCorrespondence(
      new Request(
        `http://localhost/api/freeze/correspondence/download?id=${id}&consumerId=${CONSUMER}&sessionId=${OTHER_SESSION_ID}`,
      ),
    );
    expect(res.status).toBe(403);
  });

  it("the page shows Download only for stored files and says plainly when there is nothing to download", () => {
    const page = freezePage();
    expect(page).toContain("downloadCorrespondence(upload)");
    expect(page).toContain("/api/freeze/correspondence/download");
    expect(page).toContain("Nothing to download — the file itself was not stored.");
    expect(page).toContain("Download");
  });
});

describe("C16 — GETs do not persist; generation is an explicit POST", () => {
  it("deliverables GET returns only stored deliverables and builds nothing", async () => {
    expect(getRelationshipCoverageReport(CONSUMER)).toBeUndefined();
    expect(getIdentityDocumentChecklist(CONSUMER)).toBeUndefined();
    const res = await getDeliverables(
      new Request(`http://localhost/api/freeze/deliverables?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.relationshipReport).toBeNull();
    expect(data.identityChecklist).toBeNull();
    expect(getRelationshipCoverageReport(CONSUMER)).toBeUndefined();
    expect(getIdentityDocumentChecklist(CONSUMER)).toBeUndefined();
  });

  it("deliverables POST builds and persists the missing deliverables", async () => {
    const res = await postDeliverables(
      postJsonRequest("http://localhost/api/freeze/deliverables", { consumerId: CONSUMER, sessionId: SESSION_ID }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.relationshipReport).not.toBeNull();
    expect(data.identityChecklist).not.toBeNull();
    expect(getRelationshipCoverageReport(CONSUMER)).toBeDefined();
    expect(getIdentityDocumentChecklist(CONSUMER)).toBeDefined();
  });

  it("report GET returns no report and persists nothing; POST generates and persists", async () => {
    expect(getLatestFreezeCompletionReport(CONSUMER)).toBeUndefined();
    const before = await getReport(
      new Request(`http://localhost/api/freeze/report?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`),
    );
    expect(before.status).toBe(200);
    expect((await before.json()).report).toBeNull();
    expect(getLatestFreezeCompletionReport(CONSUMER)).toBeUndefined();
    const made = await postReport(
      postJsonRequest("http://localhost/api/freeze/report", { consumerId: CONSUMER, sessionId: SESSION_ID }),
    );
    expect(made.status).toBe(200);
    expect((await made.json()).report).not.toBeNull();
    expect(getLatestFreezeCompletionReport(CONSUMER)).toBeDefined();
    const after = await getReport(
      new Request(`http://localhost/api/freeze/report?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`),
    );
    expect((await after.json()).report).not.toBeNull();
  });

  it("the page generates the checklist with an explicit POST, not a GET", () => {
    const page = freezePage();
    expect(page).toContain('fetch("/api/freeze/deliverables", {');
    expect(page).toContain('method: "POST"');
    expect(page).not.toContain("`/api/freeze/deliverables?consumerId=");
  });
});

describe("M3 — the pdf 404 never echoes the consumer id", () => {
  it("GET /api/freeze/report/pdf 404 names no id", async () => {
    const res = await getReportPdf(
      new Request(`http://localhost/api/freeze/report/pdf?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`),
    );
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error).not.toContain(CONSUMER);
    expect(data.error).toMatch(/POST \/api\/freeze\/report/);
  });
});

describe("M4 — correspondence ids are random UUIDs, not a counter", () => {
  it("two uploads get distinct non-sequential ids", async () => {
    const first = await uploadLetter();
    const second = await uploadLetter();
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.id).toMatch(/^fcorr-up-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(second.id).toMatch(/^fcorr-up-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(first.id).not.toBe(second.id);
  });
});

describe("B/C residual — the bodies match the confirmed enclosures", () => {
  function letter(template: "B" | "C", confirmedEnclosures?: string[]): string {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    return buildFreezeLetter({
      template,
      agencyName: "ChexSystems",
      profile: jordanLeeProfile(),
      assessment,
      destination: DESTINATION,
      date: "2026-11-21",
      confirmedEnclosures,
    });
  }

  it("B names the confirmed documents when any, and presumes none otherwise", () => {
    expect(letter("B", ["Government-issued photo identification"])).toContain(
      "I am providing the enclosed identity documents (Government-issued photo identification).",
    );
    const none = letter("B", []);
    expect(none).toContain("I am enclosing no identity documents with this letter.");
    expect(none).not.toContain("I am providing the enclosed identity documents");
    expect(letter("B")).toContain("I am enclosing no identity documents with this letter.");
  });

  it("C names the confirmed documents when any, and presumes none otherwise", () => {
    expect(letter("C", ["Proof of current address"])).toContain(
      "I am enclosing the additional documentation you requested (Proof of current address)",
    );
    const none = letter("C", []);
    expect(none).toContain("I am enclosing no additional documentation with this letter.");
    expect(none).not.toContain("I am enclosing the additional documentation you requested");
  });
});

describe("C17/C18 — closed by verification: the session guard, not a rebuild", () => {
  it("C17: a random-id dashboard without a session gets 403, not 200-with-zeros", async () => {
    const noSession = await getDashboard(
      new Request(`http://localhost/api/freeze/dashboard?consumerId=${CONSUMER}`),
    );
    expect(noSession.status).toBe(403);
    const randomId = await getDashboard(
      new Request(`http://localhost/api/freeze/dashboard?consumerId=random-uuid-no-session`),
    );
    expect(randomId.status).toBe(403);
    const owned = await getDashboard(
      new Request(`http://localhost/api/freeze/dashboard?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`),
    );
    expect(owned.status).toBe(200);
  });

  it("C18: the html route uses the session guard — no session, no letter", async () => {
    const request = draftedRequest();
    const noSession = await getRequestHtml(
      new Request(`http://localhost/api/freeze/requests/${request.id}/html?consumerId=${CONSUMER}`),
      { params: { id: request.id } },
    );
    expect(noSession.status).toBe(403);
    const owned = await getRequestHtml(
      new Request(
        `http://localhost/api/freeze/requests/${request.id}/html?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`,
      ),
      { params: { id: request.id } },
    );
    expect(owned.status).toBe(200);
    expect((await owned.json()).html).toContain("ChexSystems");
    expect(src("app/api/freeze/requests/[id]/html/route.ts")).toContain("freezeRecordSessionRefusal");
  });
});

describe("M10 — one small freeze illustration in the wizard family", () => {
  it("FreezeIllustration renders a 200x120 shield-and-padlock SVG in the shared palette", () => {
    const markup = renderToStaticMarkup(createElement(FreezeIllustration));
    expect(markup).toContain("<svg");
    expect(markup).toContain('viewBox="0 0 200 120"');
    expect(markup).toContain('aria-label="Illustration of a shield with a padlock"');
    expect(markup).toContain('role="img"');
    expect(markup).not.toMatch(/<img/i);
    const colours = new Set(
      [...markup.matchAll(/#[0-9a-fA-F]{6}/g)].map((m) => m[0].toLowerCase()),
    );
    const family = new Set(["#ff3cac", "#1e1e28", "#d5d9e2", "#8a90a0", "#c6cad6", "#f4f6fa", "#ffffff"]);
    for (const c of colours) expect(family.has(c), `colour ${c} is in the shared family`).toBe(true);
  });

  it("the freeze page shows it above Your information", () => {
    const page = freezePage();
    expect(page).toContain('<StepRender name="freezeicon"');
    expect(page.indexOf('<StepRender name="freezeicon"')).toBeLessThan(
      page.indexOf('<h2 className="text-lg font-semibold">1. Your information</h2>'),
    );
  });
});

describe("C13/C19–C24/C26/M5 — the page copy and controls", () => {
  it("C13 (2026-11-22): letters are saved to the account and reload on open — no tab-loss warning", () => {
    const page = freezePage();
    expect(page).toContain("Your letters are saved to your account — sign in on any device to see them here again.");
    expect(page).not.toContain("live only in this browser tab");
    // The saved letters load from the server when the page opens.
    expect(page).toContain("/api/freeze/requests?consumerId=");
    expect(page).toContain("mergeDraftedLetters(saved, prev)");
  });

  it("C19: a Continue button scrolls to §2 and saving is optional", () => {
    const page = freezePage();
    expect(page).toContain("Continue to choose bureaus");
    expect(page).toContain('document.getElementById("freeze-section-2")');
    expect(page).toContain("Saving is optional — your information is saved when you make your letters.");
    expect(page).toContain('id="freeze-section-2"');
  });

  it("C20: the intro says two steps to the first letters, then reply/lift options appear", () => {
    const page = freezePage();
    expect(page).toContain("Two steps to your first letters: tell us who you are, then make your freeze letters.");
    expect(page).toContain("Reply and lift options appear after your first letters are made.");
    expect(page).not.toContain("Two steps: tell us who you are");
  });

  it("C21: Print letter calls win.print() after the letter loads", () => {
    const page = freezePage();
    expect(page).toContain("win.print()");
    expect(page.indexOf("win.document.close()")).toBeLessThan(page.indexOf("win.print()"));
  });

  it("C22: Remove asks first — a confirm step with Yes and Keep it", () => {
    const page = freezePage();
    expect(page).toContain("pendingRemoveId");
    expect(page).toContain("Yes, remove it");
    expect(page).toContain("Keep it");
    expect(page).toContain("Remove this letter? The stored file copy is deleted too.");
  });

  it("C23: loading states for the agency list and the §5 select; Make waits for the list", () => {
    const page = freezePage();
    expect(page).toContain("agenciesLoading");
    expect(page).toContain("Loading the list…");
    expect(page).toContain("disabled={working || agenciesLoading}");
    expect(page).toContain("disabled={agenciesLoading}");
  });

  it("C24: an After-you-mail-it paragraph with honest mail guidance and the confirmation pointer", () => {
    const page = freezePage();
    expect(page).toContain("After you mail it…");
    expect(page).toContain("Certified mail gives you a tracking record");
    expect(page).toContain("first class has no tracking");
    expect(page).toContain("No delivery time is promised here.");
    expect(page).toMatch(/record it with the confirmation form on the\s+letter above/);
  });

  it("C26: the reply when-text is visible text, not only a title tooltip", () => {
    const page = freezePage();
    expect(page).toContain("{option.when}");
    expect(page).not.toContain("title={option.when}");
  });

  it("C15: the removal message says the stored copy was deleted, never that it survives", () => {
    const page = freezePage();
    expect(page).toContain("The stored file copy was deleted too.");
    expect(page).not.toContain("does not delete that stored copy");
  });

  it("M5: the request id is a labelled Reference and the agency fallback is Unknown bureau", () => {
    const page = freezePage();
    expect(page).toContain("Reference: {letter.requestId}");
    expect(page).not.toContain("Request {letter.requestId}");
    expect(page).toContain('?? "Unknown bureau"');
    expect(page).not.toContain("?? upload.agencyId");
  });
});

describe("skip-link completion — every listed consumer page has a main-content anchor", () => {
  const pages = [
    "app/onboarding/page.tsx",
    "app/documents/page.tsx",
    "app/game-plan/page.tsx",
    "app/command-center/page.tsx",
    "app/audit/page.tsx",
    "app/identity-protection/page.tsx",
    "app/tracking/page.tsx",
    "app/regulatory/page.tsx",
    "app/consents-settings/page.tsx",
    "app/messages/page.tsx",
    "app/staff/page.tsx",
    "app/freeze/page.tsx",
  ];
  it("the layout skip link points at #main-content", () => {
    expect(src("app/layout.tsx")).toContain('href="#main-content"');
  });
  for (const rel of pages) {
    it(`${rel} carries id="main-content" on its <main>`, () => {
      expect(src(rel)).toContain('<main id="main-content"');
    });
  }
});
