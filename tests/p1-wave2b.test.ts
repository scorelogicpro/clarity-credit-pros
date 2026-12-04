/**
 * P1 Wave 2b — uploads + gates + locks (B-M-6, B-M-5, B-M-3, B-m-6, G-M1).
 *
 * Synthetic data only (repo convention: Jordan Lee / 123 Main St /
 * Springfield IL 62701). No real consumer data, no full SSN, no full
 * account number anywhere in this file. The "model" is a fake fetch
 * returning canned JSON; no real API call is ever made.
 *
 * Covers: upload idempotency (per-upload generation token, dedup by
 * bureau + file hash, replaceBureaus on the legacy extraction path),
 * magic-byte sniffing instead of trusting MIME alone, the demo
 * loading FX-01 server-side (POST /api/audit/run { demoFixture })
 * with the fixture GETs gated in production, the extraction-polling
 * idle fix + timeout chain, client type/size pre-checks + HEIC
 * guidance, and the flush endpoint taking no caller-supplied
 * address.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";
import {
  registerExtractionGeneration,
  runExtractionForSession,
} from "@/lib/audit/extraction-pipeline";
import { createSession, getSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { clearAudits } from "@/lib/audit/store";
import { POST as postUpload } from "@/app/api/onboarding/upload/route";
import { GET as getExtraction } from "@/app/api/onboarding/extraction/route";
import { POST as postAuditRun } from "@/app/api/audit/run/route";
import {
  sniffFileKind,
  sniffMismatchReason,
  storeIdentityImageBytes,
  storeUploadBytes,
} from "@/lib/integrations/file-store";
import { isAcceptedReportFile, typeForReportFile } from "@/lib/marketing/report-upload";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";
const FAKE_BYTES = Buffer.from("%PDF-1.4 fake report bytes");
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const HEIC_BYTES = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from("ftypheic", "latin1"),
  Buffer.from("mif1heic", "latin1"),
]);

function src(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf-8");
}

function modelResponse(text: string) {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text }],
        usage: { input_tokens: 4000, output_tokens: 900 },
      }),
  };
}

/** Minimal valid model reply: one Experian account for Jordan Lee. */
function jordanExperian(creditor = "First Bank Card") {
  return {
    reportDate: "2026-11-10",
    reportNumberLastFour: "4321",
    reports: [
      {
        bureau: "Experian",
        content: {
          personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-01-15", ssnLastFour: "1234" },
          accounts: [
            {
              creditor,
              accountLastFour: "1234",
              accountType: "Revolving",
              status: "Charged off",
              paymentStatus: "Charged off",
              balance: 123456,
              dateOpened: "2019-03-01",
              dofd: "2021-05-01",
              dateReported: "2026-11-01",
            },
          ],
          inquiries: [],
          publicRecords: [],
        },
      },
    ],
    unattributed: [],
  };
}

function postJson(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function waitForStatus(sessionId: string, want: string, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await getExtraction(
      new Request(`http://localhost/api/onboarding/extraction?sessionId=${sessionId}`),
    );
    const body = (await res.json()) as { status: string };
    if (body.status === want) return body;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`extraction never reached ${want}`);
}

describe("P1-4 — upload idempotency (B-M-6)", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    __resetAnthropicForTests();
    __clearStoreForTests();
    clearAudits();
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
    __clearStoreForTests();
  });

  function uploadExperian(sessionId: string, bytes: Buffer = FAKE_BYTES) {
    return postUpload(
      postJson("http://localhost/api/onboarding/upload", {
        sessionId,
        bureau: "Experian",
        fileName: "experian.pdf",
        fileType: "application/pdf",
        fileSizeBytes: bytes.length,
        fileData: bytes.toString("base64"),
      }),
    );
  }

  it("re-uploading an identical file after a ready read returns duplicate:true and does not double-process", async () => {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(jordanExperian())));
    const session = createSession("jordan-consumer");
    const first = await uploadExperian(session.id);
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as { extractionStatus: string; generation: string };
    expect(firstBody.extractionStatus).toBe("reading");
    expect(typeof firstBody.generation).toBe("string");
    expect(firstBody.generation.length).toBeGreaterThan(0);
    await waitForStatus(session.id, "ready");
    expect(getSession(session.id)?.uploadRecords).toHaveLength(1);
    expect(getSession(session.id)?.reportDocuments).toHaveLength(1);

    const second = await uploadExperian(session.id);
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as {
      extractionStatus: string;
      duplicate?: boolean;
      generation?: string;
    };
    expect(secondBody.duplicate).toBe(true);
    expect(secondBody.extractionStatus).toBe("ready");
    expect(secondBody.generation).toBeUndefined();
    // No second record, no second read: the stored documents are
    // still the first read's, untouched.
    expect(getSession(session.id)?.uploadRecords).toHaveLength(1);
    expect(getSession(session.id)?.reportDocuments).toHaveLength(1);
  });

  it("re-uploading an identical file after a failed read is a retry, not a duplicate", async () => {
    __setAnthropicFetchForTests(async () => modelResponse("not json"));
    const session = createSession("jordan-consumer");
    const first = await uploadExperian(session.id);
    expect(first.status).toBe(200);
    await waitForStatus(session.id, "failed");

    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(jordanExperian())));
    const retry = await uploadExperian(session.id);
    expect(retry.status).toBe(200);
    const retryBody = (await retry.json()) as { extractionStatus: string; duplicate?: boolean };
    expect(retryBody.duplicate).toBeUndefined();
    expect(retryBody.extractionStatus).toBe("reading");
    await waitForStatus(session.id, "ready");
    expect(getSession(session.id)?.reportDocuments).toHaveLength(1);
  });

  it("a superseded extraction run drops its result instead of overwriting the newer read", async () => {
    let calls = 0;
    __setAnthropicFetchForTests(async () => {
      calls += 1;
      if (calls === 1) {
        // The old run's read is slow: it lands after the new run.
        await new Promise((r) => setTimeout(r, 200));
        return modelResponse(JSON.stringify(jordanExperian("Second Bank Card")));
      }
      return modelResponse(JSON.stringify(jordanExperian("First Bank Card")));
    });
    const session = createSession("jordan-consumer");
    registerExtractionGeneration(session.id, "Experian", "gen-old");
    const oldRun = runExtractionForSession(session, {
      bureau: "Experian",
      fileName: "a.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
      generation: "gen-old",
    });
    registerExtractionGeneration(session.id, "Experian", "gen-new");
    await runExtractionForSession(session, {
      bureau: "Experian",
      fileName: "b.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
      generation: "gen-new",
    });
    await oldRun;
    const stored = getSession(session.id);
    expect(stored?.extractionStatus).toBe("ready");
    expect(stored?.reportDocuments).toHaveLength(1);
    expect(stored?.reportDocuments[0].content.accounts?.[0].creditor).toBe("First Bank Card");
  });

  it("the legacy extraction payload replaces the bureau's rows instead of merging beside them", async () => {
    const session = createSession("consumer-1");
    const uploadRows = (accountName: string) =>
      postUpload(
        postJson("http://localhost/api/onboarding/upload", {
          sessionId: session.id,
          bureau: "Experian",
          fileName: "experian.pdf",
          fileType: "application/pdf",
          fileSizeBytes: 1024,
          extraction: [{ accountName, accountLastFour: "1234", bureau: "Experian" }],
        }),
      );
    const first = await uploadRows("First Bank Card");
    expect(first.status).toBe(200);
    expect(getSession(session.id)?.extractionRows.map((r) => r.accountName)).toEqual([
      "First Bank Card",
    ]);
    const second = await uploadRows("Second Bank Card");
    expect(second.status).toBe(200);
    // The corrected re-upload replaces: the old row does not
    // survive as a first-wins merge.
    expect(getSession(session.id)?.extractionRows.map((r) => r.accountName)).toEqual([
      "Second Bank Card",
    ]);
  });
});

describe("P1-4 — magic-byte sniffing (B-m-6)", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    __resetAnthropicForTests();
    __clearStoreForTests();
    clearAudits();
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
    __clearStoreForTests();
  });

  it("sniffFileKind identifies PDF/PNG/JPEG/WebP/HEIC and admits what it cannot identify", () => {
    expect(sniffFileKind(Buffer.from("%PDF-1.4 fake", "latin1"))).toBe("pdf");
    expect(sniffFileKind(PNG_BYTES)).toBe("png");
    expect(sniffFileKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpeg");
    expect(
      sniffFileKind(
        Buffer.concat([Buffer.from("RIFF", "latin1"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBP", "latin1")]),
      ),
    ).toBe("webp");
    expect(sniffFileKind(HEIC_BYTES)).toBe("heic");
    expect(sniffFileKind(Buffer.from("MZ", "latin1"))).toBe("unknown");
    expect(sniffFileKind(Buffer.from("", "latin1"))).toBe("unknown");
  });

  it("sniffMismatchReason rejects only a positive mismatch, and names HEIC", () => {
    expect(sniffMismatchReason("application/pdf", PNG_BYTES)).toMatch(/doesn't look like the type/);
    expect(sniffMismatchReason("application/pdf", FAKE_BYTES)).toBeNull();
    expect(sniffMismatchReason("application/pdf", Buffer.from("MZ", "latin1"))).toBeNull();
    expect(sniffMismatchReason("image/jpeg", HEIC_BYTES)).toMatch(/HEIC format/);
  });

  it("the upload route rejects PNG bytes declared as PDF before anything is recorded", async () => {
    const session = createSession("jordan-consumer");
    const res = await postUpload(
      postJson("http://localhost/api/onboarding/upload", {
        sessionId: session.id,
        bureau: "Experian",
        fileName: "report.pdf",
        fileType: "application/pdf",
        fileSizeBytes: PNG_BYTES.length,
        fileData: PNG_BYTES.toString("base64"),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/doesn't look like the type/);
    expect(getSession(session.id)?.uploadRecords).toHaveLength(0);
  });

  it("the upload route names a HEIC photo as HEIC, with the fix", async () => {
    const session = createSession("jordan-consumer");
    const res = await postUpload(
      postJson("http://localhost/api/onboarding/upload", {
        sessionId: session.id,
        bureau: "Experian",
        fileName: "photo.jpg",
        fileType: "image/jpeg",
        fileSizeBytes: HEIC_BYTES.length,
        fileData: HEIC_BYTES.toString("base64"),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/HEIC format/);
    expect(getSession(session.id)?.uploadRecords).toHaveLength(0);
  });

  it("the file store stays session-only on a sniff mismatch and names HEIC for identity images", async () => {
    const mismatched = await storeUploadBytes({
      consumerId: "consumer-1",
      sessionId: "sess-1",
      bureau: "Experian",
      fileName: "report.pdf",
      fileType: "application/pdf",
      bytes: PNG_BYTES,
    });
    expect(mismatched.stored).toBe("session-only");
    expect(mismatched.s3Key).toBeNull();
    expect(mismatched.error).toMatch(/doesn't look like the type/);

    const heic = await storeIdentityImageBytes({
      consumerId: "consumer-1",
      kind: "photo-id",
      fileName: "license.jpg",
      fileType: "image/jpeg",
      bytes: HEIC_BYTES,
    });
    expect(heic.stored).toBe("session-only");
    expect(heic.s3Key).toBeNull();
    expect(heic.error).toMatch(/HEIC format/);
  });
});

describe("P1-4 — demo decoupling + fixture gate (G-M1)", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    __resetAnthropicForTests();
    __clearStoreForTests();
    clearAudits();
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
    __clearStoreForTests();
  });

  function runRequest(body: unknown) {
    return new Request("http://localhost/api/audit/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("POST /api/audit/run { demoFixture: 'FX-01' } runs the FX-01 audit server-side", async () => {
    const res = await postAuditRun(runRequest({ demoFixture: "FX-01" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; findings: number };
    expect(typeof body.id).toBe("string");
    expect(body.findings).toBe(4);
  });

  it("demoFixture rejects anything but FX-01, and cannot combine with a session or a reclassification", async () => {
    const session = createSession("jordan-consumer");
    const badFixture = await postAuditRun(runRequest({ demoFixture: "FX-02" }));
    expect(badFixture.status).toBe(400);
    expect(((await badFixture.json()) as { error: string }).error).toMatch(/must be "FX-01"/);
    const combined = await postAuditRun(
      runRequest({ demoFixture: "FX-01", sessionId: session.id }),
    );
    expect(combined.status).toBe(400);
    expect(((await combined.json()) as { error: string }).error).toMatch(/cannot be combined/);
  });

  it("the documents demo loader runs FX-01 server-side and never fetches the fixture GET", () => {
    const page = src("app/documents/page.tsx");
    expect(page).toContain('demoFixture: "FX-01"');
    expect(page).not.toContain('fetch("/api/audit/fixtures")');
    expect(page).not.toContain("demoReports");
  });

  it("the stale merged-segmentation comments now state the extractor split", () => {
    const upload = src("lib/onboarding/upload.ts");
    expect(upload).not.toContain("segmentation for the §6.8 comparison is NOT");
    expect(upload).not.toContain("until §6.8 segmentation exists");
    expect(upload).toContain("extractor's merged-file");
    const pipeline = src("lib/audit/extraction-pipeline.ts");
    expect(pipeline).not.toContain("until §6.8 segmentation exists");
    expect(pipeline).toContain("merged-file split");
  });
});

describe("P1-4 — extraction polling (B-M-5) + client pre-checks (B-M-3)", () => {
  it("the wizard polls on a timeout chain, stops cleanly, and never silently abandons a read", () => {
    const page = src("app/onboarding/page.tsx");
    // Timeout chain, not an interval: the next tick is scheduled
    // only after the previous poll settles — a slow poll can never
    // overlap the next one, and the resume fetch is never
    // immediately re-fetched.
    expect(page).toContain("setTimeout(tick, 3000)");
    expect(page).not.toContain("setInterval");
    // A failed poll keeps polling (returns "reading"); an "idle"
    // answer mid-read becomes a failed read with a retry.
    expect(page).toContain("The read stopped before it finished");
    // Still exactly two extraction-status fetch sites (Wave 2a):
    // the resume fetch and the poller — no second resume fetch.
    expect(page.split("extraction?sessionId").length - 1).toBe(2);
  });

  it("the wizard pre-checks report files and identity images before encoding or sending", () => {
    const page = src("app/onboarding/page.tsx");
    // P2-7: the wizard's pre-check is reportFileRejection — the
    // shared picker/drop validation, which itself calls
    // isAcceptedReportFile — so a dropped file gets the same
    // rejection as a picked one.
    expect(page).toContain("reportFileRejection(file)");
    expect(page).toContain("checkIdentityFile(file)");
    // HEIC guidance is plain words, and never claims HEIC works.
    expect(page).toContain("HEIC format (the iPhone default)");
    expect(page).toContain("save or share it as a JPG");
    expect(page).toContain("up to 10 MB");
    expect(page).not.toMatch(/HEIC (works|is supported|uploads fine)/);
  });

  it("typeForReportFile derives the type from the extension when the browser reports none", () => {
    expect(typeForReportFile({ name: "report.pdf", type: "" })).toBe("application/pdf");
    expect(typeForReportFile({ name: "photo.JPG", type: "" })).toBe("image/jpeg");
    expect(typeForReportFile({ name: "photo.webp", type: "" })).toBe("image/webp");
    expect(typeForReportFile({ name: "photo.png", type: "image/png" })).toBe("image/png");
    expect(typeForReportFile({ name: "report.xyz", type: "" })).toBe("application/octet-stream");
  });

  it("isAcceptedReportFile accepts by type or extension", () => {
    expect(isAcceptedReportFile({ name: "report.pdf", type: "application/pdf" })).toBe(true);
    expect(isAcceptedReportFile({ name: "report.pdf", type: "" })).toBe(true);
    // P2-7: plain text (.txt) is now an accepted report format.
    expect(isAcceptedReportFile({ name: "notes.txt", type: "text/plain" })).toBe(true);
    expect(isAcceptedReportFile({ name: "notes.exe", type: "application/octet-stream" })).toBe(false);
  });
});

describe("P1-4 — flush lockdown (Wave 1 Child C flag)", () => {
  it("the flush route forwards no caller-supplied address to the flush", () => {
    const route = src("app/api/command-center/notifications/flush/route.ts");
    expect(route).not.toContain("emailAddress:");
    expect(route).not.toContain("phoneNumber:");
    expect(route).toContain("clarity-credit-pros-notification-flush");
    const lib = src("lib/command-center/notifications.ts");
    expect(lib).toContain("There is deliberately NO address override here");
    expect(lib).toContain("resolveConsumerContact(consumerId)");
  });
});
