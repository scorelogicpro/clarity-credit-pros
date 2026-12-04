/**
 * Chain fix tests — session survival, extraction attribution +
 * unattributed review, First Look after read, audit from session
 * (2026-11-21).
 *
 * Live evidence: a 3-run synthetic browser walk (Jordan Test,
 * test-jordan@example.com) proved the upload-to-audit-to-game-plan
 * chain broken in two places — the onboarding session was lost on
 * any navigation (so /audit, /game-plan, /documents and the Command
 * Center could never see the uploaded report), and a .txt report
 * read as 0 accounts / 0 inquiries / 0 public records with 6 items
 * "couldn't be matched to a bureau" that then vanished, while First
 * Look never rendered. The audit page was a paste-JSON form only.
 *
 * All fixtures are synthetic/invented (Jordan Lee, 123 Main St,
 * Springfield IL 62701, jordan@example.com). No real consumer data
 * anywhere; the fake Anthropic key is the repo-standard leak-check
 * marker. Never log consumer data.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";
import {
  resolveOnboardingSessionId,
  readStoredOnboardingSessionId,
  storeOnboardingSessionId,
  resolveSessionConsumer,
} from "@/lib/command-center/session";
import {
  sanitizeUnattributedItems,
  runExtractionForSession,
  rowsFromAccounts,
} from "@/lib/audit/extraction-pipeline";
import { extractReportFromBytes } from "@/lib/audit/extract-model";
import { scanFirstLook } from "@/lib/onboarding/first-look";
import {
  createSession,
  getSession,
  saveSession,
  __clearStoreForTests,
} from "@/lib/onboarding/store";
import { clearAudits } from "@/lib/audit/store";
import { GET as getExtraction } from "@/app/api/onboarding/extraction/route";
import { POST as postAuditRun } from "@/app/api/audit/run/route";
import { GET as getAuditCards } from "@/app/api/audit/cards/route";
import type { ReportDocument } from "@/lib/audit/types";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";

let savedKey: string | undefined;
beforeEach(() => {
  __clearStoreForTests();
  clearAudits();
  savedKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = FAKE_KEY;
});

afterEach(() => {
  __resetAnthropicForTests();
  __clearStoreForTests();
  clearAudits();
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

function modelResponse(body: string) {
  return new Response(
    JSON.stringify({ content: [{ type: "text", text: body }], model: "claude-haiku-5-5" }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

/** Map-backed fake sessionStorage — the real one is unavailable in node. */
function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

function postJson(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** The walk's synthetic report, as plain text with one bureau named at the top. */
const SYNTHETIC_TXT = [
  "Bureau: Equifax",
  "Jordan Lee",
  "123 Main St, Springfield IL 62701",
  "Account: Capital One Visa, ending 1111, Revolving, Current, balance $1240, opened 2018-06-01",
  "Late payment: Capital One, 30 days late, 2025-02",
  "Account: Chase Freedom, ending 2222, Revolving, Current, balance $0, opened 2020-03-01",
  "Account: Synchrony Bank, ending 3333, Revolving, Current, balance $540, opened 2021-11-01",
  "Collection: Midland Credit Management, $412, opened 2024-08-01",
  "Inquiry: QuickCash Online, 2026-10-01",
].join("\n");

/** A valid single-bureau model reply for the prompt-capture test. */
const EQUIFAX_REPLY = {
  reportDate: "2026-11-21",
  reportNumberLastFour: null,
  reports: [
    {
      bureau: "Equifax",
      content: {
        personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
        addresses: [],
        accounts: [
          {
            creditor: "Capital One",
            accountLastFour: "1111",
            accountType: "Revolving",
            status: "Current",
            paymentStatus: "Current",
            balance: 1240,
            dateOpened: "2018-06-01",
          },
        ],
        inquiries: [],
        publicRecords: [],
      },
    },
  ],
  unattributed: [],
};

/** The same Equifax report as a stored ReportDocument, for the audit-run test. */
const EQUIFAX_DOC: ReportDocument = {
  bureau: "Equifax",
  reportDate: "2026-11-21",
  pages: [{ pageNumber: 1, readable: true }],
  content: {
    personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
    addresses: [],
    accounts: [
      {
        creditor: "Capital One",
        accountLastFour: "1111",
        accountType: "Revolving",
        status: "Current",
        paymentStatus: "Current",
        balance: 1240,
        dateOpened: "2018-06-01",
        paymentHistory: { "2025-02": "30" },
      },
      {
        creditor: "Chase Freedom",
        accountLastFour: "2222",
        accountType: "Revolving",
        status: "Current",
        paymentStatus: "Current",
        balance: 0,
        dateOpened: "2020-03-01",
      },
      {
        creditor: "Synchrony Bank",
        accountLastFour: "3333",
        accountType: "Revolving",
        status: "Current",
        paymentStatus: "Current",
        balance: 540,
        dateOpened: "2021-11-01",
      },
      {
        creditor: "Midland Credit Management",
        accountLastFour: "4444",
        accountType: "Collection",
        status: "Collection",
        paymentStatus: "Collection",
        balance: 412,
        dateOpened: "2024-08-01",
      },
    ],
    inquiries: [{ company: "QuickCash Online", date: "2026-10-01", type: "hard" }],
    publicRecords: [],
  },
};

describe("session survival — resolveOnboardingSessionId", () => {
  it("URL ?session= wins over a stored id", () => {
    const storage = fakeStorage({ "onboarding-session-id": "stored-1" });
    expect(resolveOnboardingSessionId("?session=url-9", storage)).toBe("url-9");
  });

  it("stored id is used when there is no URL param", () => {
    const storage = fakeStorage({ "onboarding-session-id": "stored-1" });
    expect(resolveOnboardingSessionId("", storage)).toBe("stored-1");
    expect(resolveOnboardingSessionId("?other=x", storage)).toBe("stored-1");
  });

  it("null when neither a param nor a stored id exists", () => {
    expect(resolveOnboardingSessionId("", fakeStorage())).toBeNull();
  });

  it("store/read round-trip with a fake storage", () => {
    const storage = fakeStorage();
    storeOnboardingSessionId("sess-abc", storage);
    expect(readStoredOnboardingSessionId(storage)).toBe("sess-abc");
    // Storing nothing / empty does not clobber the stored id.
    storeOnboardingSessionId("", storage);
    expect(readStoredOnboardingSessionId(storage)).toBe("sess-abc");
  });

  it("resolveSessionConsumer falls back to the stored onboarding id", async () => {
    const storage = fakeStorage({ "onboarding-session-id": "sess-7" });
    const fakeFetch: typeof fetch = async (url) => {
      const href = typeof url === "string" ? url : url.toString();
      const u = new URL(href, "http://localhost");
      if (u.pathname === "/api/onboarding/session") {
        return new Response(JSON.stringify({ consumerId: "consumer-7" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const consumer = await resolveSessionConsumer("", fakeFetch, storage);
    expect(consumer?.consumerId).toBe("consumer-7");
  });

  it("resolveSessionConsumer is still null with no param and no stored id", async () => {
    const fakeFetch = async () => new Response("{}", { status: 200 });
    expect(await resolveSessionConsumer("", fakeFetch, fakeStorage())).toBeNull();
  });
});

describe("session survival — pages resolve the stored session", () => {
  function readPage(path: string) {
    return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  }

  it("onboarding resumes from the stored id and stores the minted id", () => {
    const src = readPage("app/onboarding/page.tsx");
    expect(src).toContain("readStoredOnboardingSessionId()");
    expect(src).toContain("storeOnboardingSessionId");
  });

  it("downstream pages resolve the session from URL or storage", () => {
    for (const page of [
      "app/game-plan/page.tsx",
      "app/documents/page.tsx",
      "app/identity-protection/page.tsx",
      "app/command-center/page.tsx",
      "app/tracking/page.tsx",
      "app/messages/page.tsx",
      "app/consents-settings/page.tsx",
      "app/regulatory/page.tsx",
      "app/audit/page.tsx",
    ]) {
      expect(readPage(page)).toContain("resolveOnboardingSessionId");
    }
  });

  it("ConsumerNav carries the stored session on every entry (except Freeze Center)", () => {
    const src = readPage("app/components/ConsumerNav.tsx");
    expect(src).toContain("readStoredOnboardingSessionId()");
    expect(src).toContain("?session=${encodeURIComponent(storedSessionId)}");
  });

  it("audit page runs the audit from the session and lists unattributed items", () => {
    const src = readPage("app/audit/page.tsx");
    expect(src).toContain("loadSessionAudit");
    expect(src).toContain('postJson("/api/audit/run", { sessionId: id })');
    expect(src).toContain("unattributedItems");
  });

  it("onboarding letters preview reflects the typed name/address, not only DOB", () => {
    const src = readPage("app/onboarding/page.tsx");
    expect(src).toContain("firstName || contact.mailingFirstName");
    expect(src).toContain("street || contact.mailingStreet");
  });
});

describe("unattributed items are persisted and listed, never dropped", () => {
  it("sanitizeUnattributedItems keeps valid items, trims, drops malformed, caps at 500 chars", () => {
    expect(
      sanitizeUnattributedItems([
        { description: "  Capital One Visa, ending 1111  ", reason: "  No bureau section named  " },
        { description: "x".repeat(600), reason: "" },
        { description: "", reason: "empty description" },
        { description: 42, reason: "not a string" },
        "not a record",
        null,
      ]),
    ).toEqual([
      { description: "Capital One Visa, ending 1111", reason: "No bureau section named" },
      { description: "x".repeat(500), reason: "" },
    ]);
    expect(sanitizeUnattributedItems(undefined)).toEqual([]);
    expect(sanitizeUnattributedItems("nope")).toEqual([]);
  });

  it("a .txt whose items cannot be attributed still counts as a read — items persist on the session", async () => {
    __setAnthropicFetchForTests(async () =>
      modelResponse(
        JSON.stringify({
          reportDate: "2026-11-21",
          reportNumberLastFour: null,
          reports: [],
          unattributed: [
            { description: "Capital One Visa, ending 1111", reason: "No bureau section named in the surrounding text" },
            { description: "Midland Credit Management collection, $412", reason: "No bureau section named in the surrounding text" },
          ],
        }),
      ),
    );
    const session = createSession("jordan-consumer");
    await runExtractionForSession(session, {
      bureau: "merged",
      fileName: "report.txt",
      fileType: "text/plain",
      bytes: Buffer.from(SYNTHETIC_TXT, "utf8"),
    });
    const stored = getSession(session.id);
    expect(stored?.extractionStatus).toBe("ready");
    expect(stored?.extractionUnattributed).toBe(2);
    expect(stored?.extractionUnattributedItems).toEqual([
      { description: "Capital One Visa, ending 1111", reason: "No bureau section named in the surrounding text" },
      { description: "Midland Credit Management collection, $412", reason: "No bureau section named in the surrounding text" },
    ]);
    // Honest counts: nothing was invented as an account.
    expect(stored?.extractionCounts).toEqual({ accounts: 0, inquiries: 0, publicRecords: 0 });
    // The read completed, so First Look renders (chain fix round
    // 2): zero attributable rows is a RESULT, not a wait — the card
    // shows the 2 items under review, and the audit lists them.
    // (Chain fix round 1 left this "pending"; that is exactly why
    // the live walk saw "being prepared" forever.)
    expect(stored?.firstLook?.status).toBe("ready");
    if (stored?.firstLook?.status === "ready") {
      expect(stored.firstLook.payload.accounts_found).toBe(0);
      expect(stored.firstLook.payload.items_under_review).toBe(2);
      expect(stored.firstLook.payload.under_review_examples).toHaveLength(2);
    }

    // The extraction route hands the items to the audit page.
    const res = await getExtraction(
      new Request(`http://localhost/api/onboarding/extraction?sessionId=${session.id}`),
    );
    const body = (await res.json()) as { unattributedItems: unknown[] };
    expect(body.unattributedItems).toHaveLength(2);
  });

  it("a whole-file read with NO reports and NO unattributed items still fails — the leniency is items-only", async () => {
    __setAnthropicFetchForTests(async () =>
      modelResponse(JSON.stringify({ reportDate: "2026-11-21", reports: [], unattributed: [] })),
    );
    const result = await extractReportFromBytes({
      bureau: "merged",
      fileName: "report.txt",
      fileType: "text/plain",
      bytes: Buffer.from(SYNTHETIC_TXT, "utf8"),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("The model returned no per-bureau reports.");
  });

  it("the prompt tells the model a file naming exactly one bureau is that bureau's section for the whole file", async () => {
    let capturedPrompt = "";
    __setAnthropicFetchForTests(async (_url, init) => {
      const body = JSON.parse(init.body) as {
        messages: { content: { type: string; text?: string }[] }[];
      };
      capturedPrompt = body.messages[0].content.map((b) => b.text ?? "").join("\n");
      return modelResponse(JSON.stringify(EQUIFAX_REPLY));
    });
    const result = await extractReportFromBytes({
      bureau: "merged",
      fileName: "report.txt",
      fileType: "text/plain",
      bytes: Buffer.from(SYNTHETIC_TXT, "utf8"),
    });
    expect(result.ok).toBe(true);
    expect(capturedPrompt).toContain("if the file names exactly one bureau at the top");
    expect(capturedPrompt).toContain("attribute every item in the file to it");
  });
});

describe("First Look renders after a read", () => {
  it("an attributed Equifax document yields a ready First Look with the walk's 4 accounts", () => {
    const rows = rowsFromAccounts([EQUIFAX_DOC]);
    expect(rows).toHaveLength(4);
    const firstLook = scanFirstLook(rows, ["Equifax"], {});
    expect(firstLook.status).toBe("ready");
    if (firstLook.status === "ready") {
      expect(firstLook.payload.accounts_found).toBe(4);
      expect(firstLook.payload.negative_items_found).toBe(2);
      expect(firstLook.payload.reports_received).toEqual(["Equifax"]);
      expect(firstLook.payload.items_to_investigate).toBeGreaterThan(0);
    }
  });

  it("unattributed-only reads honestly stay pending — items surface via the audit review list, not First Look", () => {
    const firstLook = scanFirstLook([], ["Equifax"], {});
    expect(firstLook.status).toBe("pending");
  });
});

describe("audit runs from the session and the game plan reads its scored issues", () => {
  it("POST /api/audit/run with a session id scores the stored documents and sets session.auditRunId", async () => {
    const session = createSession("jordan-consumer");
    session.reportDocuments = [EQUIFAX_DOC];
    session.extractionStatus = "ready";
    session.extractionCompletedAt = new Date().toISOString();
    saveSession(session);

    const res = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: session.id }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      id: string;
      findings: number;
      accountsExamined: number;
      findingsByClass: Record<string, number>;
    };
    expect(body.id).toBeTruthy();
    expect(body.findings).toBeGreaterThan(0);
    expect(body.accountsExamined).toBe(4);
    // The walk's report has a late payment, a collection, and an
    // unrecognized inquiry — each must be scored.
    expect(body.findingsByClass).toBeTruthy();
    expect(Object.values(body.findingsByClass).reduce((a, b) => a + b, 0)).toBe(body.findings);

    const stored = getSession(session.id);
    expect(stored?.auditRunId).toBe(body.id);

    // The grouped cards are readable with the owning session —
    // the same session the game plan reads to build its plan.
    const cardsRes = await getAuditCards(
      new Request(`http://localhost/api/audit/cards?id=${body.id}&sessionId=${session.id}`),
    );
    expect(cardsRes.status).toBe(200);
    const cards = (await cardsRes.json()) as {
      cards: Record<string, unknown[]>;
      findingCards: Record<string, unknown[]>;
    };
    const totalCards =
      Object.values(cards.cards).flat().length + Object.values(cards.findingCards).flat().length;
    expect(totalCards).toBeGreaterThan(0);
  });

  it("the grouped cards are still refused without the owning session", async () => {
    const session = createSession("jordan-consumer");
    session.reportDocuments = [EQUIFAX_DOC];
    session.extractionStatus = "ready";
    saveSession(session);
    const runRes = await postAuditRun(postJson("http://localhost/api/audit/run", { sessionId: session.id }));
    expect(runRes.status).toBe(200);
    const run = (await runRes.json()) as { id: string };
    const res = await getAuditCards(
      new Request(`http://localhost/api/audit/cards?id=${run.id}&sessionId=wrong-session`),
    );
    expect(res.status).toBe(403);
  });
});
