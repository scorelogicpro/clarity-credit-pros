/**
 * P2-7 — DOCX/TXT report upload + drag-and-drop.
 *
 * Synthetic data only (repo convention: Jordan Lee / 123 Main St /
 * Springfield IL 62701 / jordan@example.com). No real consumer data,
 * no real report content, no full SSN, no full account number
 * anywhere in this file. The "model" is a fake fetch returning canned
 * JSON; no real API call is ever made. Synthetic .docx fixtures are
 * built in-test with a minimal ZIP writer (node:zlib) — no
 * fixture-only dependency.
 *
 * Covers: TXT decode (happy path + binary/UTF-8/NUL rejection) and
 * line chunking; DOCX container validation (ZIP magic +
 * [Content_Types].xml), mammoth text extraction, and the extracted-
 * text cap; the text branch of extractReportFromBytes (happy path,
 * multi-chunk partial failure labelled by lines, merged-file
 * prompt-only bureau note); the upload route's content gates;
 * the magic-byte sniff's new zip/text/docx handling; and
 * drag-and-drop (simulated drop events get the same validation as
 * the picker path, on both upload surfaces).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { deflateRawSync } from "node:zlib";
import fs from "fs";
import path from "path";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";
import { extractReportFromBytes } from "@/lib/audit/extract-model";
import {
  checkExtractedTextLength,
  chunkReportText,
  decodeReportText,
  DOCX_MIME_TYPE,
  extractDocxText,
  isDocxContainer,
  MAX_EXTRACTED_TEXT_CHARS,
  TEXT_CHUNK_CHARS,
  TEXT_MIME_TYPE,
} from "@/lib/audit/report-text";
import { sniffFileKind, sniffMismatchReason } from "@/lib/integrations/file-store";
import { validateUploadFile } from "@/lib/onboarding/upload";
import {
  firstDroppedFile,
  isAcceptedReportFile,
  reportFileRejection,
  typeForReportFile,
} from "@/lib/marketing/report-upload";
import { createSession, getSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { POST as postUpload } from "@/app/api/onboarding/upload/route";
import { GET as getExtraction } from "@/app/api/onboarding/extraction/route";

const ROOT = path.resolve(__dirname, "..");
const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";

function src(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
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

/** A valid model reply for Jordan Lee's Experian report. */
const JORDAN_EXPERIAN = {
  reportDate: "2026-11-10",
  reportNumberLastFour: "4321",
  reports: [
    {
      bureau: "Experian",
      content: {
        personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-01-15", ssnLastFour: "1234" },
        addresses: [{ street: "123 Main St", city: "Springfield", state: "IL", zip: "62701", current: true }],
        accounts: [
          {
            creditor: "First Bank Card",
            accountLastFour: "1234",
            accountType: "Revolving",
            status: "Charged off",
            paymentStatus: "Charged off",
            balance: 123456,
            dateOpened: "2019-03-01",
            dofd: "2021-05-01",
            dateReported: "2026-11-01",
          },
          {
            creditor: "Auto Finance Co",
            accountLastFour: "9876",
            accountType: "Auto",
            status: "Open",
            paymentStatus: "Current",
            balance: 8400,
            dateOpened: "2022-01-15",
            dateReported: "2026-11-01",
          },
        ],
        inquiries: [{ company: "Car Dealer", date: "2024-12-01", type: "hard" }],
        publicRecords: [],
      },
    },
  ],
  unattributed: [],
};

// --- Minimal ZIP writer (synthetic .docx fixtures) -------------------

const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A minimal stored-as-deflate ZIP holding exactly the given
 *  entries. No fixture files, no extra dependency — the .docx
 *  fixtures in these tests are built from this. */
function buildZip(entries: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const compressed = deflateRawSync(entry.data);
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, compressed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, cd, eocd]);
}

const CONTENT_TYPES_XML = Buffer.from(
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `</Types>`,
  "utf8",
);
const RELS_XML = Buffer.from(
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`,
  "utf8",
);

function docxDocumentXml(paragraphs: string[]): Buffer {
  const body = paragraphs
    .map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`)
    .join("");
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
      `<w:body>${body}</w:body></w:document>`,
    "utf8",
  );
}

/** A synthetic .docx holding Jordan Lee's Experian report as text. */
function jordanDocx(): Buffer {
  return buildZip([
    { name: "[Content_Types].xml", data: CONTENT_TYPES_XML },
    { name: "_rels/.rels", data: RELS_XML },
    {
      name: "word/document.xml",
      data: docxDocumentXml([
        "Experian report for Jordan Lee",
        "123 Main St, Springfield, IL 62701",
        "First Bank Card, last four 1234, Charged off, balance 123456",
        "Auto Finance Co, last four 9876, Open, balance 8400",
      ]),
    },
  ]);
}

/** A ZIP that is not a .docx: valid archive, no [Content_Types].xml. */
function plainZip(): Buffer {
  return buildZip([{ name: "notes.txt", data: Buffer.from("just a zip file", "utf8") }]);
}

/** Bytes that carry ZIP magic + the [Content_Types].xml name but are
 *  not a valid archive — the container check passes, the real parse
 *  (mammoth) must still reject them. */
function fakeDocxContainer(): Buffer {
  return Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    Buffer.from("[Content_Types].xml not really a zip", "utf8"),
  ]);
}

/** Binary bytes a renamed file would carry: a PNG header + binary. */
const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0xff, 0xfe]),
]);

const JORDAN_TXT = [
  "Experian report for Jordan Lee",
  "123 Main St, Springfield, IL 62701",
  "First Bank Card, last four 1234, Charged off, balance 123456",
  "Auto Finance Co, last four 9876, Open, balance 8400",
  "Inquiry: Car Dealer, 2024-12-01, hard",
].join("\n");

describe("TXT decode — plain text in, binary out", () => {
  it("decodes valid UTF-8 text, including non-ASCII", () => {
    const decoded = decodeReportText(Buffer.from("Café — Jordan Lee\nExperian\n", "utf8"));
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.text).toContain("Café — Jordan Lee");
  });

  it("rejects PNG bytes renamed to .txt", () => {
    const decoded = decodeReportText(PNG_BYTES);
    expect(decoded.ok).toBe(false);
    // PNG bytes fail the strict UTF-8 decode before the NUL/binary
    // checks — either way the file is refused as not-text.
    if (!decoded.ok) expect(decoded.reason).toMatch(/couldn't be read as text|binary file/);
  });

  it("rejects bytes that are not valid UTF-8", () => {
    const decoded = decodeReportText(Buffer.from([0x48, 0x69, 0xff, 0xfe, 0x20, 0x41]));
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.reason).toMatch(/couldn't be read as text/);
  });

  it("rejects text carrying a NUL byte", () => {
    const decoded = decodeReportText(Buffer.from("Experian report\0binary tail", "utf8"));
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.reason).toMatch(/binary file/);
  });

  it("rejects an empty or whitespace-only file", () => {
    expect(decodeReportText(Buffer.from("", "utf8")).ok).toBe(false);
    expect(decodeReportText(Buffer.from("   \n\n  ", "utf8")).ok).toBe(false);
  });

  it("rejects mostly-control-character content", () => {
    const decoded = decodeReportText(Buffer.from("\x01\x02\x03\x04".repeat(50), "utf8"));
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.reason).toMatch(/binary file/);
  });
});

describe("Text chunking — by lines, never mid-line", () => {
  it("a short report is one chunk covering all its lines", () => {
    const chunks = chunkReportText(JORDAN_TXT);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].startLine).toBe(1);
    expect(chunks[0].endLine).toBe(5);
    expect(chunks[0].totalLines).toBe(5);
    expect(chunks[0].text).toBe(JORDAN_TXT);
  });

  it("a long report splits into budget-sized chunks with contiguous line ranges", () => {
    const filler = "x".repeat(96);
    const lines = Array.from({ length: 200 }, (_, i) => `Line ${i + 1} ${filler}`);
    const text = lines.join("\n");
    const chunks = chunkReportText(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(TEXT_CHUNK_CHARS);
      expect(chunk.totalLines).toBe(200);
    }
    // Every line lands in exactly one chunk, in order.
    expect(chunks.map((c) => c.text).join("\n")).toBe(text);
    expect(chunks[0].startLine).toBe(1);
    for (let i = 1; i < chunks.length; i++) {
      expect(chunks[i].startLine).toBe(chunks[i - 1].endLine + 1);
    }
    expect(chunks[chunks.length - 1].endLine).toBe(200);
  });

  it("a single over-long line is hard-split, never dropped", () => {
    const longLine = "y".repeat(TEXT_CHUNK_CHARS + 500);
    const text = ["short line", longLine, "last line"].join("\n");
    const chunks = chunkReportText(text);
    // Slices of one line carry no separator between them, so the
    // lossless check is character-for-character (newlines aside):
    // every character survives exactly once, in order.
    expect(chunks.map((c) => c.text).join("")).toBe(text.replace(/\n/g, ""));
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(TEXT_CHUNK_CHARS);
    }
    const longSlices = chunks.filter((c) => c.startLine === 2);
    expect(longSlices.length).toBe(2);
    expect(longSlices[0].endLine).toBe(2);
  });
});

describe("DOCX — container check, mammoth text, extracted-text cap", () => {
  it("a synthetic .docx extracts its text (text only)", async () => {
    expect(isDocxContainer(jordanDocx())).toBe(true);
    const extracted = await extractDocxText(jordanDocx());
    expect(extracted.ok).toBe(true);
    if (extracted.ok) {
      expect(extracted.text).toContain("Jordan Lee");
      expect(extracted.text).toContain("First Bank Card");
    }
  });

  it("a ZIP without [Content_Types].xml is not a .docx", async () => {
    expect(isDocxContainer(plainZip())).toBe(false);
    const extracted = await extractDocxText(plainZip());
    expect(extracted.ok).toBe(false);
    if (!extracted.ok) expect(extracted.reason).toMatch(/isn't a \.docx file/);
  });

  it("plain text bytes are not a .docx", () => {
    expect(isDocxContainer(Buffer.from(JORDAN_TXT, "utf8"))).toBe(false);
  });

  it("ZIP magic + the name alone is not enough — a corrupt archive is rejected by the parse", async () => {
    expect(isDocxContainer(fakeDocxContainer())).toBe(true);
    const extracted = await extractDocxText(fakeDocxContainer());
    expect(extracted.ok).toBe(false);
    if (!extracted.ok) expect(extracted.reason).toMatch(/couldn't be opened/);
  });

  it("the extracted-text cap is 200,000 characters and rejects over it, never truncates", () => {
    expect(MAX_EXTRACTED_TEXT_CHARS).toBe(200_000);
    expect(checkExtractedTextLength("x".repeat(200_000), "report.txt").ok).toBe(true);
    const over = checkExtractedTextLength("x".repeat(200_001), "report.txt");
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.reason).toMatch(/200,000 characters/);
  });
});

describe("Magic-byte sniff — zip / text / docx", () => {
  it("sniffs ZIP magic bytes as zip", () => {
    expect(sniffFileKind(jordanDocx())).toBe("zip");
    expect(sniffFileKind(plainZip())).toBe("zip");
  });

  it("a .docx claim is consistent with a zip sniff; a plain ZIP is caught by the container check, not the sniff", () => {
    expect(sniffMismatchReason(DOCX_MIME_TYPE, jordanDocx())).toBeNull();
    expect(sniffMismatchReason(DOCX_MIME_TYPE, plainZip())).toBeNull();
    expect(isDocxContainer(plainZip())).toBe(false);
  });

  it("a .docx claim against PDF bytes is a mismatch", () => {
    expect(sniffMismatchReason(DOCX_MIME_TYPE, Buffer.from("%PDF-1.4 fake", "latin1"))).toMatch(
      /doesn't look like the type/,
    );
  });

  it("a .txt claim against PDF bytes is a mismatch; against plain text it passes", () => {
    expect(sniffMismatchReason(TEXT_MIME_TYPE, Buffer.from("%PDF-1.4 fake", "latin1"))).toMatch(
      /doesn't look like the type/,
    );
    expect(sniffMismatchReason(TEXT_MIME_TYPE, Buffer.from(JORDAN_TXT, "utf8"))).toBeNull();
  });

  it("a PDF claim against ZIP bytes is a mismatch", () => {
    expect(sniffMismatchReason("application/pdf", jordanDocx())).toMatch(/doesn't look like the type/);
  });
});

describe("Accept lists — .txt / .docx on the report path, images-only identity untouched", () => {
  it("validateUploadFile accepts .txt and .docx by type and by extension with an empty type", () => {
    expect(validateUploadFile({ name: "report.txt", type: "text/plain", size: 100 }).ok).toBe(true);
    expect(validateUploadFile({ name: "report.docx", type: DOCX_MIME_TYPE, size: 100 }).ok).toBe(true);
    expect(validateUploadFile({ name: "report.txt", type: "", size: 100 }).ok).toBe(true);
    expect(validateUploadFile({ name: "report.docx", type: "", size: 100 }).ok).toBe(true);
    expect(validateUploadFile({ name: "report.pdf", type: "application/pdf", size: 100 }).ok).toBe(true);
  });

  it("validateUploadFile still rejects other types and oversize files", () => {
    expect(validateUploadFile({ name: "report.exe", type: "application/octet-stream", size: 100 }).ok).toBe(false);
    expect(validateUploadFile({ name: "report.txt", type: "text/plain", size: 26 * 1024 * 1024 }).ok).toBe(false);
  });

  it("the client pre-check accepts .txt/.docx and maps their types by extension", () => {
    expect(isAcceptedReportFile({ name: "r.txt", type: "text/plain" })).toBe(true);
    expect(isAcceptedReportFile({ name: "r.docx", type: DOCX_MIME_TYPE })).toBe(true);
    expect(isAcceptedReportFile({ name: "r.docx", type: "" })).toBe(true);
    expect(isAcceptedReportFile({ name: "r.exe", type: "application/octet-stream" })).toBe(false);
    expect(typeForReportFile({ name: "r.txt", type: "" })).toBe("text/plain");
    expect(typeForReportFile({ name: "r.docx", type: "" })).toBe(DOCX_MIME_TYPE);
  });
});

describe("extractReportFromBytes — text branch", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    __resetAnthropicForTests();
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
  });

  it("TXT happy path: the model receives the text and the report extracts", async () => {
    let capturedBody = "";
    __setAnthropicFetchForTests(async (_url, init) => {
      capturedBody = String(init?.body ?? "");
      return modelResponse(JSON.stringify(JORDAN_EXPERIAN));
    });
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.txt",
      fileType: "text/plain",
      bytes: Buffer.from(JORDAN_TXT, "utf8"),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.documents).toHaveLength(1);
    expect(result.documents[0].bureau).toBe("Experian");
    expect(result.counts).toEqual({ accounts: 2, inquiries: 1, publicRecords: 0 });
    // The text itself (not a document/image block) reaches the model.
    const body = JSON.parse(capturedBody) as {
      messages: { content: { type: string; text?: string }[] }[];
    };
    const texts = body.messages[0].content.filter((b) => b.type === "text").map((b) => b.text ?? "");
    expect(texts.join("\n")).toContain("First Bank Card, last four 1234");
    expect(body.messages[0].content.some((b) => b.type === "document" || b.type === "image")).toBe(false);
  });

  it("TXT binary-content rejection: PNG bytes declared text/plain never reach the model", async () => {
    let calls = 0;
    __setAnthropicFetchForTests(async () => {
      calls += 1;
      return modelResponse(JSON.stringify(JORDAN_EXPERIAN));
    });
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "report.txt",
      fileType: "text/plain",
      bytes: PNG_BYTES,
    });
    expect(result.ok).toBe(false);
    expect(calls).toBe(0);
    // PNG bytes fail the strict UTF-8 decode — refused as not-text
    // before any model call.
    if (!result.ok) expect(result.reason).toMatch(/couldn't be read as text|binary file/);
  });

  it("DOCX happy path: mammoth text reaches the model and the report extracts", async () => {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(JORDAN_EXPERIAN)));
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.docx",
      fileType: DOCX_MIME_TYPE,
      bytes: jordanDocx(),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.documents).toHaveLength(1);
    expect(result.counts.accounts).toBe(2);
  });

  it("DOCX rejection: a ZIP that is not a .docx never reaches the model", async () => {
    let calls = 0;
    __setAnthropicFetchForTests(async () => {
      calls += 1;
      return modelResponse(JSON.stringify(JORDAN_EXPERIAN));
    });
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "report.docx",
      fileType: DOCX_MIME_TYPE,
      bytes: plainZip(),
    });
    expect(result.ok).toBe(false);
    expect(calls).toBe(0);
    if (!result.ok) expect(result.reason).toMatch(/isn't a \.docx file/);
  });

  it("extracted-text cap: a .txt over 200,000 characters is rejected before any model call", async () => {
    let calls = 0;
    __setAnthropicFetchForTests(async () => {
      calls += 1;
      return modelResponse(JSON.stringify(JORDAN_EXPERIAN));
    });
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "huge.txt",
      fileType: "text/plain",
      bytes: Buffer.from("z".repeat(200_001), "utf8"),
    });
    expect(result.ok).toBe(false);
    expect(calls).toBe(0);
    if (!result.ok) expect(result.reason).toMatch(/200,000 characters/);
  });

  it("multi-chunk TXT: a failed chunk is a labelled partial, never a whole-report failure", async () => {
    const filler = "x".repeat(96);
    const lines = Array.from({ length: 130 }, (_, i) => `Line ${i + 1} ${filler}`);
    lines[0] = "CHUNK-ONE Experian report for Jordan Lee";
    lines[124] = `CHUNK-TWO ${filler}`;
    const text = lines.join("\n");
    const chunks = chunkReportText(text);
    expect(chunks.length).toBe(2);
    // The fake answers per chunk content, not call order (chunks run
    // in parallel): the CHUNK-TWO chunk fails even after its repair
    // retry, the CHUNK-ONE chunk reads fine.
    __setAnthropicFetchForTests(async (_url, init) => {
      const body = String(init?.body ?? "");
      if (body.includes("CHUNK-TWO")) return modelResponse("not json at all");
      return modelResponse(JSON.stringify(JORDAN_EXPERIAN));
    });
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "long.txt",
      fileType: "text/plain",
      bytes: Buffer.from(text, "utf8"),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.documents).toHaveLength(1);
    expect(result.counts.accounts).toBe(2);
    expect(result.partial).toHaveLength(1);
    expect(result.partial?.[0].label).toBe(`lines ${chunks[1].startLine}–${chunks[1].endLine}`);
  });

  it("merged TXT prompt carries the prompt-only bureau-attribution note", async () => {
    let capturedBody = "";
    __setAnthropicFetchForTests(async (_url, init) => {
      capturedBody = String(init?.body ?? "");
      return modelResponse(JSON.stringify(JORDAN_EXPERIAN));
    });
    await extractReportFromBytes({
      bureau: "merged",
      fileName: "merged.txt",
      fileType: "text/plain",
      bytes: Buffer.from(JORDAN_TXT, "utf8"),
    });
    expect(capturedBody).toContain(
      "Attribute an item to a bureau ONLY when the surrounding text names that bureau's section",
    );
    expect(capturedBody).toContain("leave `pageNumber` null");
  });
});

describe("Upload route — TXT/DOCX content gates", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    __resetAnthropicForTests();
    __clearStoreForTests();
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(JORDAN_EXPERIAN)));
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
    __clearStoreForTests();
  });

  function postJson(url: string, body: unknown) {
    return new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function waitForStatus(sessionId: string, want: string, timeoutMs = 5000) {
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

  it("a valid .txt upload is accepted and reads ready", async () => {
    const session = createSession("jordan-consumer");
    const bytes = Buffer.from(JORDAN_TXT, "utf8");
    const res = await postUpload(
      postJson("http://localhost/api/onboarding/upload", {
        sessionId: session.id,
        bureau: "Experian",
        fileName: "experian.txt",
        fileType: "text/plain",
        fileSizeBytes: bytes.length,
        fileData: bytes.toString("base64"),
      }),
    );
    expect(res.status).toBe(200);
    await waitForStatus(session.id, "ready");
    expect(getSession(session.id)?.reportDocuments).toHaveLength(1);
  });

  it("a valid .docx upload is accepted and reads ready", async () => {
    const session = createSession("jordan-consumer");
    const bytes = jordanDocx();
    const res = await postUpload(
      postJson("http://localhost/api/onboarding/upload", {
        sessionId: session.id,
        bureau: "Experian",
        fileName: "experian.docx",
        fileType: DOCX_MIME_TYPE,
        fileSizeBytes: bytes.length,
        fileData: bytes.toString("base64"),
      }),
    );
    expect(res.status).toBe(200);
    await waitForStatus(session.id, "ready");
    expect(getSession(session.id)?.reportDocuments).toHaveLength(1);
  });

  it("PNG bytes declared as text/plain are rejected with 400", async () => {
    const session = createSession("jordan-consumer");
    const res = await postUpload(
      postJson("http://localhost/api/onboarding/upload", {
        sessionId: session.id,
        bureau: "Experian",
        fileName: "report.txt",
        fileType: "text/plain",
        fileSizeBytes: PNG_BYTES.length,
        fileData: PNG_BYTES.toString("base64"),
      }),
    );
    expect(res.status).toBe(400);
    // The magic-byte sniff fires first: PNG bytes contradict a
    // text/plain claim.
    expect(((await res.json()) as { error: string }).error).toMatch(/doesn't look like the type/);
  });

  it("unidentifiable binary bytes declared as text/plain are rejected by the UTF-8 check with 400", async () => {
    const session = createSession("jordan-consumer");
    // "Hi" + NUL + invalid UTF-8: no known magic, so the sniff
    // passes and the decode check is the gate that catches it.
    const bytes = Buffer.from([0x48, 0x69, 0x00, 0xff, 0xfe, 0x20, 0x41]);
    const res = await postUpload(
      postJson("http://localhost/api/onboarding/upload", {
        sessionId: session.id,
        bureau: "Experian",
        fileName: "report.txt",
        fileType: "text/plain",
        fileSizeBytes: bytes.length,
        fileData: bytes.toString("base64"),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/couldn't be read as text|binary file/);
  });

  it("a ZIP that is not a .docx, declared as .docx, is rejected with 400", async () => {
    const session = createSession("jordan-consumer");
    const bytes = plainZip();
    const res = await postUpload(
      postJson("http://localhost/api/onboarding/upload", {
        sessionId: session.id,
        bureau: "Experian",
        fileName: "report.docx",
        fileType: DOCX_MIME_TYPE,
        fileSizeBytes: bytes.length,
        fileData: bytes.toString("base64"),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/isn't a \.docx file/);
  });

  it("PDF bytes declared as text/plain are rejected with 400", async () => {
    const session = createSession("jordan-consumer");
    const bytes = Buffer.from("%PDF-1.4 fake report bytes", "latin1");
    const res = await postUpload(
      postJson("http://localhost/api/onboarding/upload", {
        sessionId: session.id,
        bureau: "Experian",
        fileName: "report.txt",
        fileType: "text/plain",
        fileSizeBytes: bytes.length,
        fileData: bytes.toString("base64"),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/doesn't look like the type/);
  });
});

describe("Drag-and-drop — same validation as the picker, on both surfaces", () => {
  function fakeFile(name: string, type: string, size: number): File {
    return { name, type, size } as unknown as File;
  }

  /** A simulated drop event: the component passes e.dataTransfer;
   *  these tests pass the same shape with fake files. */
  function fakeDrop(...files: File[]) {
    return { dataTransfer: { files } };
  }

  it("firstDroppedFile takes the first file, or null when the drop carried none", () => {
    const a = fakeFile("a.txt", "text/plain", 100);
    const b = fakeFile("b.txt", "text/plain", 100);
    expect(firstDroppedFile(fakeDrop(a, b).dataTransfer)).toBe(a);
    expect(firstDroppedFile(fakeDrop().dataTransfer)).toBeNull();
    expect(firstDroppedFile(null)).toBeNull();
    expect(firstDroppedFile(undefined)).toBeNull();
  });

  it("a dropped wrong-type file gets the picker's rejection, word for word", () => {
    const dropped = fakeFile("report.exe", "application/octet-stream", 100);
    const rejection = reportFileRejection(dropped);
    expect(rejection).toBe(
      "That file type is not accepted. Upload a PDF, an image (PNG, JPG, or WebP), a text file (.txt), or a Word document (.docx).",
    );
    // The picker path uses the same function — one source of truth,
    // so the two paths cannot drift apart.
    expect(reportFileRejection({ name: "report.exe", type: "application/octet-stream", size: 100 })).toBe(rejection);
  });

  it("a dropped oversized file gets the size rejection; a dropped .txt/.docx passes", () => {
    expect(reportFileRejection(fakeFile("big.pdf", "application/pdf", 26 * 1024 * 1024))).toMatch(
      /larger than 25 MB/,
    );
    expect(reportFileRejection(fakeFile("report.txt", "text/plain", 100))).toBeNull();
    expect(reportFileRejection(fakeFile("report.docx", DOCX_MIME_TYPE, 100))).toBeNull();
    expect(reportFileRejection(fakeFile("report.docx", "", 100))).toBeNull();
  });

  it("both upload surfaces have drop handlers; the wizard's drop path calls the same upload as its picker", () => {
    const home = src("lib/marketing/report-upload.tsx");
    expect(home).toContain("onDrop");
    expect(home).toContain("onDragOver");
    expect(home).toContain("handleDrop");
    expect(home).toContain("firstDroppedFile");
    const wizard = src("app/onboarding/page.tsx");
    expect(wizard).toContain("onDrop");
    expect(wizard).toContain("onDragOver");
    // The wizard's drop zones hand the file to uploadFile — the same
    // function the picker inputs call.
    expect(wizard).toMatch(/onDrop=\{\(e\) => \{\s*e\.preventDefault\(\);\s*setDragOver\(false\);\s*const file = e\.dataTransfer\.files\?\.\[0\];\s*if \(file\) void uploadFile\(file/);
  });

  it("the wizard's report inputs and the home page accept .txt and .docx, and no input forces the camera", () => {
    expect(src("app/onboarding/page.tsx")).toContain(
      'accept="application/pdf,image/png,image/jpeg,image/webp,.txt,.docx"',
    );
    expect(src("lib/marketing/report-upload.tsx")).toContain(".pdf,.png,.jpg,.jpeg,.webp,.txt,.docx");
    expect(src("app/onboarding/page.tsx")).not.toMatch(/capture\s*=/);
    expect(src("lib/marketing/report-upload.tsx")).not.toMatch(/capture\s*=/);
  });

  it("the upload header no longer promises drag-and-drop it does not have", () => {
    // B-c-1: the header claimed drag-and-drop while the code was
    // picker-only. It now states the implemented state.
    expect(src("lib/onboarding/upload.ts")).toContain("Drag-and-drop is implemented on both");
  });
});
