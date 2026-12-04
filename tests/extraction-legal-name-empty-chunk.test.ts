/**
 * Extraction fix tests — legal-name tolerance + empty chunks
 * (2026-11-21).
 *
 * Live evidence: the owner's real 26-page Experian report failed
 * extraction on pages 16–20 and 21–25 with "The Experian report
 * has a non-string legal name", and on pages 26–26 with "The model
 * returned no per-bureau reports." — so no audit and no game plan
 * could build. The model output itself is not stored, so these
 * tests reproduce both failures from the validator + prompt + the
 * error text:
 *
 * - The prompt's own shape says legalName is "string or null", but
 *   the validator rejected null (and any object/array form the
 *   model returns when the report prints the name in parts). A
 *   chunk with no personal-info section therefore failed even
 *   though its accounts were fine.
 * - The last page of a real report is a disclosure/summary page
 *   with no bureau content, so the model correctly returns no
 *   per-bureau reports for it — and that failed the chunk.
 *
 * Synthetic data only (repo convention: Jordan Lee / 123 Main St /
 * Springfield IL 62701 / jordan@example.com). No real consumer
 * data, no real report content, no full SSN, no full account
 * number anywhere in this file. The "model" is a fake fetch
 * returning canned JSON; no real API call is ever made.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { PDFDocument } from "pdf-lib";
import {
  __resetAnthropicForTests,
  __resetThinkingParamForTests,
  __setAnthropicFetchForTests,
  getAnthropicDiagnostics,
} from "@/lib/integrations/anthropic-client";
import { extractReportFromBytes } from "@/lib/audit/extract-model";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";
const FAKE_BYTES = Buffer.from("%PDF-1.4 fake report bytes");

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

const BANK = { creditor: "First Bank Card", accountLastFour: "1234", status: "Charged off", balance: 1000 };
const AUTO = { creditor: "Auto Finance Co", accountLastFour: "9876", status: "Open", balance: 8400 };

function experianChunk(accounts: unknown[], personalInfo: unknown = { legalName: "Jordan Lee", ssnLastFour: "1234" }) {
  return {
    reportDate: "2026-11-10",
    reportNumberLastFour: "4321",
    reports: [
      {
        bureau: "Experian",
        content: {
          personalInfo,
          accounts,
          inquiries: [],
          publicRecords: [],
        },
      },
    ],
    unattributed: [],
  };
}

describe("extraction fix — legal-name tolerance + empty chunks", () => {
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

  /** A real 12-page PDF (pdf-lib), so the extractor takes the
   *  chunked path: 5 + 5 + 2 pages. */
  async function twelvePagePdf(): Promise<Buffer> {
    const pdf = await PDFDocument.create();
    for (let i = 0; i < 12; i++) pdf.addPage([612, 792]);
    return Buffer.from(await pdf.save());
  }

  /** Fake model that answers per chunk, keyed by the page range in
   *  the prompt — the honest model of the real API, where each
   *  call's reply depends on its own chunk, not on global arrival
   *  order. Each chunk's replies are consumed in attempt order. */
  function chunkedModel(plan: Record<string, unknown[]>) {
    let calls = 0;
    __setAnthropicFetchForTests(async (_url, init) => {
      calls += 1;
      const body = JSON.parse(init.body) as {
        messages: { content: { type: string; text?: string }[] }[];
      };
      const prompt = body.messages[0].content.map((b) => b.text ?? "").join("\n");
      const match = /pages (\d+)–(\d+) of a (\d+)-page report/.exec(prompt);
      if (!match) throw new Error(`fake model got a prompt with no page range: ${prompt.slice(0, 120)}`);
      const replies = plan[`${match[1]}-${match[2]}`];
      if (!replies) throw new Error(`fake model has no reply planned for chunk ${match[1]}–${match[2]}`);
      const next = replies.shift();
      if (next === undefined) throw new Error(`fake model ran out of replies for chunk ${match[1]}–${match[2]}`);
      return modelResponse(typeof next === "string" ? next : JSON.stringify(next));
    });
    return { calls: () => calls };
  }

  async function extractTwelvePage(plan: Record<string, unknown[]>) {
    const spy = chunkedModel(plan);
    const bytes = await twelvePagePdf();
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      bytes,
    });
    return { result, calls: spy.calls() };
  }

  it("legalName null (the prompt's own 'string or null') no longer fails the chunk — findings preserved", async () => {
    const { result, calls } = await extractTwelvePage({
      "1-5": [experianChunk([BANK])],
      // Pages 6–10 carry no personal-info section, so the model
      // answers legalName null, exactly as the prompt allows.
      "6-10": [experianChunk([AUTO], { legalName: null, ssnLastFour: "1234" })],
      "11-12": [experianChunk([])],
    });
    expect(result.ok).toBe(true);
    // No repair retry was needed: the chunk succeeded first try.
    expect(calls).toBe(3);
    if (!result.ok) return;
    expect(result.partial).toBeUndefined();
    expect(result.counts).toEqual({ accounts: 2, inquiries: 0, publicRecords: 0 });
    expect(result.documents[0].content.accounts).toHaveLength(2);
    // The name is identification metadata: absent on this chunk
    // means absent, never a failure — the other chunks' name
    // still lands in the merged document.
    expect(result.documents[0].content.personalInfo?.legalName).toBe("Jordan Lee");
  });

  it("legalName as an object with parts is normalized to one plain string", async () => {
    const { result } = await extractTwelvePage({
      "1-5": [experianChunk([BANK], { legalName: { first: "Jordan", last: "Lee" }, ssnLastFour: "1234" })],
      "6-10": [experianChunk([AUTO])],
      "11-12": [experianChunk([])],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.partial).toBeUndefined();
    expect(result.documents[0].content.personalInfo?.legalName).toBe("Jordan Lee");
    expect(result.documents[0].content.accounts).toHaveLength(2);
  });

  it("legalName as firstName/lastName and as an array are normalized the same way", async () => {
    const { result } = await extractTwelvePage({
      "1-5": [experianChunk([BANK], { legalName: { firstName: "Jordan", middleName: "A", lastName: "Lee" } })],
      "6-10": [experianChunk([AUTO], { legalName: ["Jordan", "Lee"] })],
      // No name on this chunk: the merged name is the last
      // non-empty one, from the array in chunk 6–10.
      "11-12": [experianChunk([], { ssnLastFour: "1234" })],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.partial).toBeUndefined();
    // Array-normalized name from chunk 6–10; the object in chunk
    // 1–5 normalized without failing the chunk (no partial).
    expect(result.documents[0].content.personalInfo?.legalName).toBe("Jordan Lee");
    expect(result.documents[0].content.accounts).toHaveLength(2);
  });

  it("legalName in an uninterpretable shape is dropped, never fatal — findings preserved", async () => {
    const { result } = await extractTwelvePage({
      "1-5": [experianChunk([BANK], { legalName: { note: "see attached" } })],
      "6-10": [experianChunk([AUTO], { legalName: 42 })],
      // No name on this chunk either, so nothing can supply one.
      "11-12": [experianChunk([], { ssnLastFour: "1234" })],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.partial).toBeUndefined();
    expect(result.documents[0].content.personalInfo?.legalName).toBeUndefined();
    expect(result.documents[0].content.accounts).toHaveLength(2);
  });

  it("2026-11-22: an unreadable account number in a chunk with a null legalName keeps the account (flagged), never fails the chunk", async () => {
    const bad = experianChunk(
      [{ creditor: "First Bank Card", accountLastFour: "12", status: "Charged off", balance: 1000 }],
      { legalName: null, ssnLastFour: "1234" },
    );
    const { result, calls } = await extractTwelvePage({
      "1-5": [experianChunk([BANK])],
      "6-10": [bad, bad],
      "11-12": [experianChunk([AUTO])],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // No retry, no partial chunk: all three accounts stand, the odd
    // one with no readable account number.
    expect(calls).toBe(3);
    expect(result.partial ?? []).toEqual([]);
    expect(result.counts).toEqual({ accounts: 3, inquiries: 0, publicRecords: 0 });
  });

  it("2026-11-22: a dense chunk that comes back as cut-off JSON twice is re-read page by page — no page is skipped", async () => {
    const cutOff = '{"reportDate":"2026-11-10","reports":[{"bureau":"Experian","content":{"accounts":[{"creditor":"First Ba';
    const { result, calls } = await extractTwelvePage({
      "1-5": [experianChunk([BANK])],
      "6-10": [cutOff, cutOff],
      "6-6": [experianChunk([AUTO])],
      "7-7": [experianChunk([{ creditor: "Store Card", accountNumber: "512300777111****", status: "Open", balance: 50 }])],
      "8-8": [experianChunk([])],
      "9-9": [cutOff, cutOff],
      "10-10": [experianChunk([])],
      "11-12": [experianChunk([])],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // 1 (pages 1–5) + 2 (6–10 and its retry) + 1 each for pages 6, 7, 8, 10 + 2 for page 9 + 1 (11–12).
    expect(calls).toBe(10);
    expect(result.counts.accounts).toBe(3);
    // Only the one page that still failed is recorded as partial.
    expect(result.partial).toEqual([{ startPage: 9, endPage: 9, reason: "The model output was not valid JSON." }]);
    const store = result.documents[0].content.accounts!.find((a) => a.creditor === "Store Card")!;
    expect(store.accountNumberPrefix).toBe("512300");
  });

  it("2026-11-22: pages that come back empty on a single-bureau upload get a second look — an unbranded Equifax page is not dropped", async () => {
    const { result, calls } = await extractTwelvePage({
      "1-5": [experianChunk([BANK])],
      "6-10": [{ reports: [], unattributed: [] }, experianChunk([AUTO])],
      "11-12": [{ reports: [] }, { reports: [] }],
    });
    expect(result.ok).toBe(true);
    expect(calls).toBe(5);
    if (!result.ok) return;
    expect(result.counts.accounts).toBe(2);
    expect(result.partial).toBeUndefined();
  });

  it("2026-11-22: extraction calls send thinking disabled so the whole output budget goes to the answer", async () => {
    const bodies: Record<string, unknown>[] = [];
    __setAnthropicFetchForTests(async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return modelResponse(JSON.stringify(experianChunk([BANK])));
    });
    const result = await extractReportFromBytes({ bureau: "Experian", fileName: "e.pdf", fileType: "application/pdf", bytes: FAKE_BYTES });
    expect(result.ok).toBe(true);
    expect(bodies[0].thinking).toEqual({ type: "disabled" });
  });

  it("2026-11-22: if the API rejects the thinking setting (HTTP 400), the call repeats without it and stops sending it", async () => {
    __resetThinkingParamForTests();
    const sent: unknown[] = [];
    __setAnthropicFetchForTests(async (_url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body.thinking);
      if (body.thinking) return { ok: false, status: 400, text: async () => "" };
      return modelResponse(JSON.stringify(experianChunk([BANK])));
    });
    const first = await extractReportFromBytes({ bureau: "Experian", fileName: "e.pdf", fileType: "application/pdf", bytes: FAKE_BYTES });
    const second = await extractReportFromBytes({ bureau: "Experian", fileName: "e.pdf", fileType: "application/pdf", bytes: FAKE_BYTES });
    expect(first.ok && second.ok).toBe(true);
    expect(sent).toEqual([{ type: "disabled" }, undefined, undefined]);
    __resetThinkingParamForTests();
  });

  it("2026-11-22: an account split across a chunk boundary is one account, not a phantom", async () => {
    const { result } = await extractTwelvePage({
      "1-5": [experianChunk([BANK, { creditor: "Card Bank", accountNumber: "422222333344****", status: "Closed", balance: 964, creditLimit: null, pageNumber: 5 }])],
      "6-10": [experianChunk([
        { creditor: "Card Bank Services", accountNumber: null, dateOpened: "2025-04-24", creditLimit: 500, paymentStatus: "90 days late", pageNumber: 6, continuedFromPreviousPage: true },
        { ...AUTO, pageNumber: 7 },
      ])],
      "11-12": [experianChunk([{ creditor: "Rent Co", accountNumber: null, status: "Paid", pageNumber: 11 }])],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const accounts = result.documents[0].content.accounts!;
    expect(accounts.map((a) => a.creditor)).toEqual(["First Bank Card", "Card Bank", "Auto Finance Co", "Rent Co"]);
    const card = accounts[1];
    expect(card.accountNumberPrefix).toBe("422222");
    expect(card.dateOpened).toBe("2025-04-24");
    expect(card.creditLimit).toBe(500);
    expect(card.paymentStatus).toBe("90 days late");
  });

  it("2026-11-22: on a report that prints a number on every account, a numberless row at the top of a chunk is the previous account's spill-over", async () => {
    const n = (i: number) => ({ creditor: `Lender ${i}`, accountNumber: `5${i}0000111122****`, status: "Open", pageNumber: 1 + i });
    const { result } = await extractTwelvePage({
      "1-5": [experianChunk([n(0), n(1), n(2), { creditor: "RR/RESIDENCE", accountNumber: "4455**", status: "Paid", dateOpened: null, balance: 0, pageNumber: 5 }])],
      // Unmarked: the model named the fragment after its "Creditor Information" line.
      "6-10": [experianChunk([{ creditor: "RENTREPORTERS.COM/RESIDE", accountNumber: null, dateOpened: "2019-03-01", status: "Closed", pageNumber: 6 }, n(3), n(4)])],
      "11-12": [experianChunk([])],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const accounts = result.documents[0].content.accounts!;
    expect(accounts).toHaveLength(6);
    const rent = accounts.find((a) => a.creditor === "RR/RESIDENCE")!;
    expect(rent.dateOpened).toBe("2019-03-01");
    expect(accounts.some((a) => a.creditor === "RENTREPORTERS.COM/RESIDE")).toBe(false);
  });

  it("2026-11-22: a real account whose number prints fully masked (\"XX\") at the top of a chunk is never folded into the account before it", async () => {
    const n = (i: number) => ({ creditor: `Lender ${i}`, accountNumber: `5${i}0000111122****`, status: "Open", pageNumber: 1 + i });
    const { result } = await extractTwelvePage({
      "1-5": [experianChunk([n(0), n(1), n(2), n(3)])],
      "6-10": [experianChunk([{ creditor: "Store Plan", accountNumber: "XX", dateOpened: "2021-11-22", status: "Closed", pageNumber: 6 }, n(4), n(5)])],
      "11-12": [experianChunk([])],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.documents[0].content.accounts!.map((a) => a.creditor)).toContain("Store Plan");
    expect(result.documents[0].content.accounts).toHaveLength(7);
  });

  it("2026-11-22: when the model returns fewer accounts than it counted, the chunk is read again and the fuller answer kept", async () => {
    const short = { ...experianChunk([BANK]), accountBlocksCounted: 2 };
    const full = { ...experianChunk([BANK, { creditor: "Card Co", accountNumber: "*4455", status: "Open" }]), accountBlocksCounted: 2 };
    const { result, calls } = await extractTwelvePage({
      "1-5": [short, full],
      "6-10": [{ ...experianChunk([AUTO]), accountBlocksCounted: 1 }],
      "11-12": [experianChunk([])],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // 2 for pages 1–5 (short answer, then the re-read) + 1 + 1.
    expect(calls).toBe(4);
    expect(result.counts.accounts).toBe(3);
  });

  it("2026-11-22: fragments are folded in wherever they land in the chunk; a numberless real account is kept", async () => {
    const n = (i: number, page: number) => ({ creditor: `Lender ${i}`, accountNumber: `5${i}0000111122****`, status: "Open", balance: 10, pageNumber: page });
    const { result } = await extractTwelvePage({
      "1-5": [experianChunk([n(0, 1), n(1, 2), n(2, 3), { creditor: "Card Bank", accountNumber: "422222333344****", status: "Closed", balance: 964, dateOpened: "2025-11-01", pageNumber: 5 }])],
      // Tail of Card Bank listed second, not first; then a real rent
      // account whose number the model did not read (own balance and date).
      "6-10": [experianChunk([
        n(3, 6),
        { creditor: "CARD BANK SERVICES", accountNumber: null, dateOpened: "2025-04-24", creditLimit: 500, pageNumber: 6 },
        { creditor: "RR/RESIDENCE", accountNumber: null, balance: 0, status: "Paid", dateOpened: "2021-10-01", pageNumber: 8 },
        { creditor: "RR/RESIDENCE", accountNumber: "349**", balance: 0, status: "Paid", dateOpened: "2019-03-01", pageNumber: 9 },
        { creditor: "RENTREPORTERS.COM/RESIDE", accountNumber: null, status: "Closed", pageNumber: 10 },
        { creditor: "Lender 9", accountNumber: "590000111122****", status: "Open", balance: 1, pageNumber: 10, paymentHistory: { "2026-01": 30, "2026-02": "OK" } },
      ])],
      "11-12": [experianChunk([])],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const accounts = result.documents[0].content.accounts!;
    expect(accounts.map((a) => a.creditor)).toEqual(["Lender 0", "Lender 1", "Lender 2", "Card Bank", "Lender 3", "RR/RESIDENCE", "RR/RESIDENCE", "Lender 9"]);
    const card = accounts.find((a) => a.creditor === "Card Bank")!;
    expect(card.dateOpened).toBe("2025-04-24");
    expect(card.creditLimit).toBe(500);
    expect(accounts.find((a) => a.creditor === "Lender 9")!.paymentHistory).toEqual({ "2026-01": "30", "2026-02": "OK" });
  });

  it("2026-11-22: a numberless re-read of an account (same balance and open date) is that account; different values are a real account", async () => {
    const n = (i: number) => ({ creditor: `Lender ${i}`, accountNumber: `5${i}0000111122****`, status: "Open", balance: 10 + i, pageNumber: 1 + i });
    const { result } = await extractTwelvePage({
      "1-5": [experianChunk([n(0), n(1), n(2), { creditor: "PHONE CO", accountNumber: "711111222233****", balance: 3600, originalBalance: 3600, dateOpened: "2026-01-05", status: "Collection", pageNumber: 5 }])],
      "6-10": [experianChunk([
        n(5),
        { creditor: "PHONE CO WIRELESS - SOUTH", accountNumber: null, balance: 3600, originalBalance: 3600, dateOpened: "2026-01-05", status: "Collection", paymentStatus: "CURRENT", pageNumber: 6 },
        { creditor: "PHONE CO", accountNumber: null, balance: 120, dateOpened: "2020-02-02", status: "Paid", pageNumber: 6 },
      ])],
      "11-12": [experianChunk([])],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const phone = result.documents[0].content.accounts!.filter((a) => a.creditor.startsWith("PHONE CO"));
    expect(phone).toHaveLength(2);
    expect(phone[0].paymentStatus).toBe("CURRENT");
    expect(phone[1].balance).toBe(120);
  });

  it("2026-11-22: a continuation the model gave a made-up name folds into the account listed right before it", async () => {
    const n = (i: number) => ({ creditor: `Lender ${i}`, accountNumber: `*${4000 + i}`, status: "Open", balance: 10 + i, pageNumber: 1 + i });
    const { result } = await extractTwelvePage({
      "1-5": [experianChunk([n(0), n(1), n(2), n(3)])],
      "6-10": [experianChunk([
        { ...n(5), pageNumber: 6 },
        { creditor: "Unidentified 24-month history account (creditor heading not printed on page 7)", accountNumber: null, pageNumber: 7, paymentHistory: { "2026-01": "OK" } },
        { ...n(6), pageNumber: 8 },
      ])],
      "11-12": [experianChunk([])],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const accounts = result.documents[0].content.accounts!;
    expect(accounts).toHaveLength(6);
    expect(accounts.find((a) => a.creditor === "Lender 5")!.paymentHistory).toEqual({ "2026-01": "OK" });
  });

  it("2026-11-22: a name-only row (an inquiry company listed as an account) is not an account", async () => {
    const { result } = await extractTwelvePage({
      "1-5": [experianChunk([BANK, { creditor: "Auto Dealer Inc", accountNumber: null, notes: "Inquiry entry, not an account", pageNumber: 4 }])],
      "6-10": [experianChunk([AUTO])],
      "11-12": [experianChunk([])],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.documents[0].content.accounts!.map((a) => a.creditor)).toEqual(["First Bank Card", "Auto Finance Co"]);
  });

  it("2026-11-22: three cards from one issuer that print the same first 6 are three accounts", async () => {
    const { result } = await extractTwelvePage({
      "1-5": [experianChunk([
        { creditor: "AMEX", accountNumber: "371234500011****", dateOpened: "2021-04-23", status: "Open" },
        { creditor: "AMEX", accountNumber: "371234500022****", dateOpened: "2021-04-24", status: "Open" },
        { creditor: "AMEX", accountNumber: "371234500033****", dateOpened: "2020-07-07", status: "Closed" },
      ])],
      "6-10": [experianChunk([{ creditor: "AMEX", accountNumber: "371234500022****", dateOpened: "2021-04-24", status: "Open", pageNumber: 6 }])],
      "11-12": [experianChunk([])],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const amex = result.documents[0].content.accounts!.filter((a) => a.creditor === "AMEX");
    // Three distinct cards; the repeat of …808 on page 6 is the same card read twice.
    expect(amex).toHaveLength(3);
    expect(new Set(amex.map((a) => a.accountNumberTag)).size).toBe(3);
    for (const a of amex) expect(JSON.stringify(a)).not.toMatch(/500011|500022|500033/);
  });

  it("a chunk with no per-bureau reports (disclosure page) is an empty chunk, not a failure", async () => {
    const before = getAnthropicDiagnostics().length;
    const { result, calls } = await extractTwelvePage({
      "1-5": [experianChunk([BANK])],
      "6-10": [experianChunk([AUTO])],
      // Pages 11–12 are a disclosure/summary page: no bureau
      // content, so the model correctly returns no reports.
      "11-12": [
        { reportDate: "2026-11-10", reports: [], unattributed: [] },
        { reportDate: "2026-11-10", reports: [], unattributed: [] },
      ],
    });
    expect(result.ok).toBe(true);
    // One second look at the empty chunk (single-bureau upload), then accepted as empty.
    expect(calls).toBe(4);
    if (!result.ok) return;
    // The empty chunk is not a partial failure and records no
    // diagnostic — an empty page is normal, not a failure.
    expect(result.partial).toBeUndefined();
    expect(getAnthropicDiagnostics().length).toBe(before);
    expect(result.counts).toEqual({ accounts: 2, inquiries: 0, publicRecords: 0 });
    expect(result.documents[0].content.accounts).toHaveLength(2);
    // Only pages with bureau content are listed on the document.
    expect(result.documents[0].pages.map((p) => p.pageNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("all chunks empty still fails the read — nothing was actually read", async () => {
    const { result, calls } = await extractTwelvePage({
      "1-5": [{ reports: [] }, { reports: [] }],
      "6-10": [{ reports: [] }, { reports: [] }],
      "11-12": [{ reports: [] }, { reports: [] }],
    });
    expect(calls).toBe(6);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("The model returned no per-bureau reports.");
      expect(result.userReason).toMatch(/couldn't read/i);
    }
  });

  it("all chunks empty plus a real failure: the real failure's reason wins", async () => {
    const { result } = await extractTwelvePage({
      "1-5": [{ reports: [] }],
      "6-10": ["not json", "still not json"],
      // Page-by-page fallback (2026-11-22): every page fails too.
      ...Object.fromEntries([6, 7, 8, 9, 10].map((n) => [`${n}-${n}`, ["not json", "still not json"]])),
      "11-12": [{ reports: [] }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("The model output was not valid JSON.");
  });

  it("a whole-file call with no per-bureau reports still fails — the leniency is chunk-only", async () => {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify({ reports: [] })));
    const result = await extractReportFromBytes({
      bureau: "Experian",
      fileName: "e.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("The model returned no per-bureau reports.");
  });

  it("the prompt now tells the model the legal name is one plain string, never an object or a list", async () => {
    let capturedPrompt = "";
    __setAnthropicFetchForTests(async (_url, init) => {
      const body = JSON.parse(init.body) as {
        messages: { content: { type: string; text?: string }[] }[];
      };
      capturedPrompt = body.messages[0].content.map((b) => b.text ?? "").join("\n");
      return modelResponse(JSON.stringify(experianChunk([BANK])));
    });
    await extractReportFromBytes({
      bureau: "Experian",
      fileName: "e.pdf",
      fileType: "application/pdf",
      bytes: FAKE_BYTES,
    });
    expect(capturedPrompt).toContain("never an object or a list of name parts");
  });
});
