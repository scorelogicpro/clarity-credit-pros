/**
 * Chain fix round 2 — regression tests (2026-11-21).
 *
 * Live evidence: a synthetic browser walk against the round-1 live
 * deploy (e5ac4005) proved session survival, audit-from-session and
 * the review list work — but the chain still did not prove out:
 * extraction counted 0 accounts / 0 inquiries / 0 public records
 * even though 4 accounts + 2 inquiries were parsed (the file prints
 * no account number / last four, and only month/year inquiry dates,
 * so the items were dropped rather than counted); First Look stayed
 * "being prepared" 5+ minutes after a completed read; three wizard
 * steps failed II.5 validation live; the nav "Disputes" link landed
 * on /documents; the Command Center said "Items examined: 4" while
 * the audit said "Accounts examined: 0".
 *
 * Every test below FAILS on the unfixed code (local HEAD 9268578)
 * and passes with the fix. All fixtures are synthetic/invented
 * (Jordan Test, 100 Test Lane, Austin TX 78701). No real consumer
 * data anywhere; the fake Anthropic key is the repo-standard
 * leak-check marker. Never log consumer data.
 *
 * Run: npx vitest run tests/chain-fix-round2.test.ts
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
  getAnthropicDiagnostics,
} from "@/lib/integrations/anthropic-client";
import { extractReportFromBytes } from "@/lib/audit/extract-model";
import { runAudit } from "@/lib/audit/engine";
import { buildGamePlan } from "@/lib/game-plan/plan";
import { examinedItemsCount, type ReportDocument } from "@/lib/audit/types";
import { ACCOUNT_NUMBER_NOT_PRINTED } from "@/lib/foundation/masking";
import { scanFirstLook } from "@/lib/onboarding/first-look";
import {
  attemptModelCall,
  buildSystemPrompt,
  type StepRenderInput,
} from "@/lib/onboarding/model";
import { EMPTY_PROFILE, documentsReadyFromUploads } from "@/lib/onboarding/profile";
import { wordCount, type StepId } from "@/lib/onboarding/steps";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";

let savedKey: string | undefined;
beforeEach(() => {
  savedKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = FAKE_KEY;
});

afterEach(() => {
  __resetAnthropicForTests();
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

function modelResponse(body: string) {
  return new Response(
    JSON.stringify({ content: [{ type: "text", text: body }], model: "claude-haiku-5-5" }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

/** Words joined with single spaces. */
function words(n: number, word = "plain"): string {
  return Array.from({ length: n }, () => word).join(" ");
}

/** A message of exactly `totalWords` words in 2 paragraphs (valid
 *  unless a test mutates it). */
function messageOf(totalWords: number): string {
  const half = Math.floor(totalWords / 2);
  return `${words(half)}\n\n${words(totalWords - half)}`;
}

function validProfile(): Record<string, unknown> {
  return {
    goal_category: "unknown",
    goal_summary: "",
    target_timeline: "unknown",
    documents_ready: [],
    problem_types: [],
    update_preference: "unknown",
    experience_level: "unknown",
    sentiment: "neutral",
    notes_for_team: "",
  };
}

function validFlags(): Record<string, unknown> {
  return {
    needs_human: false,
    identity_theft: false,
    active_lawsuit: false,
    bankruptcy: false,
    time_sensitive_deadline: false,
  };
}

function validStepJson(stepId: StepId): Record<string, unknown> {
  return {
    headline: "Your credit, enforced the right way",
    message: messageOf(140),
    avatar_script:
      "Every item on your credit report must be accurate, complete, and verifiable, and federal law gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you.",
    key_points: [
      "Every item must be accurate and verifiable",
      "You have the right to dispute what is not",
      "Setup takes about four minutes",
    ],
    next_question: "What is the main thing better credit does for you?",
    input_type: "single_select",
    quick_replies: ["Buy a home", "Get a car", "Lower my rates", "Rent a place", "Business funding", "Fix errors"],
    input_placeholder: "",
    action_items: [],
    first_look_line: "",
    encouragement: "You are starting with the facts on your side.",
    cta_label: "Start my plan",
    minutes_remaining: 4,
    captured_profile: validProfile(),
    flags: validFlags(),
  };
}

function stepInput(stepId: StepId): StepRenderInput {
  return {
    stepId,
    previousResponses: {},
    latestInput: "",
    quickReplies: [],
    firstLook: null,
  };
}

/** A model reply for a one-page Equifax report whose account prints
 *  NO account number and whose inquiry is dated month/year only —
 *  exactly what the walk's synthetic file looked like. */
const NO_IDENTIFIER_REPLY = {
  reportDate: "2026-11-21",
  reportNumberLastFour: null,
  reports: [
    {
      bureau: "Equifax",
      content: {
        personalInfo: { legalName: "Jordan Test", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
        addresses: [],
        accounts: [
          {
            creditor: "Capital One",
            accountLastFour: null,
            accountType: "Revolving",
            status: "Current",
            paymentStatus: "Current",
            balance: 1240,
            dateOpened: "2018-06-01",
            paymentHistory: { "2025-02": "30" },
          },
        ],
        inquiries: [{ company: "QuickCash Online", date: "2026-08", type: "hard" }],
        publicRecords: [],
      },
    },
  ],
  unattributed: [],
};

/** The same report as a stored ReportDocument, for the audit + game
 *  plan tests. The late payment makes the account a real finding. */
const NO_IDENTIFIER_DOC: ReportDocument = {
  bureau: "Equifax",
  reportDate: "2026-11-21",
  pages: [{ pageNumber: 1, readable: true }],
  content: {
    personalInfo: { legalName: "Jordan Test", dateOfBirth: "1990-03-14", ssnLastFour: "0000" },
    addresses: [],
    accounts: [
      {
        creditor: "Capital One",
        accountLastFour: null,
        accountType: "Revolving",
        status: "Current",
        paymentStatus: "Current",
        balance: 1240,
        dateOpened: "2018-06-01",
        paymentHistory: { "2025-02": "30" },
      },
    ],
    inquiries: [{ company: "QuickCash Online", date: "2026-08", type: "hard" }],
    publicRecords: [],
  },
};

describe("Defect 1 — an account without a printed last-four is counted as examined", () => {
  it("extraction keeps the account (last-four null) and the month/year inquiry, and counts both", async () => {
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(NO_IDENTIFIER_REPLY)));
    const result = await extractReportFromBytes({
      bureau: "Equifax",
      fileName: "synthetic-report.txt",
      fileType: "text/plain",
      bytes: Buffer.from("Bureau: Equifax\nJordan Test\n", "utf8"),
    });
    // On the unfixed code this is ok: false — the chunk failed with
    // "has no 4-digit last four" and the inquiry date was rejected.
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.counts).toEqual({ accounts: 1, inquiries: 1, publicRecords: 0 });
    const doc = result.documents[0];
    expect(doc).toBeTruthy();
    const account = doc?.content.accounts?.[0];
    expect(account?.creditor).toBe("Capital One");
    // Missing stays missing — never invented, never "0000".
    expect(account?.accountLastFour).toBeNull();
    expect(doc?.content.inquiries?.[0]?.date).toBe("2026-08");
  });

  it("the audit counts the account as examined and surfaces it, flagged — and the game plan builds from it", () => {
    const run = runAudit({ reports: [NO_IDENTIFIER_DOC], consumerId: "jordan-test" });
    const summary = run.deliverables.executiveSummary;
    // On the unfixed code accountsExamined is 0 and itemsExamined 0:
    // the account was dropped before the engine ever saw it.
    expect(summary.accountsExamined).toBe(1);
    expect(summary.inquiries).toBe(1);
    expect(summary.itemsExamined).toBe(2);
    expect(examinedItemsCount(summary)).toBe(2);
    // The account is in the run's accounts and cards, labelled —
    // never "ending null", never an invented number.
    const account = run.accounts.find((a) => a.creditor === "Capital One");
    expect(account).toBeTruthy();
    expect(account?.accountLastFour).toBeNull();
    const card = run.cards.find((c) => c.creditor === "Capital One");
    expect(card).toBeTruthy();
    expect(card?.accountLastFour).toBeNull();
    expect(card?.reportedLine).toContain(ACCOUNT_NUMBER_NOT_PRINTED);
    expect(JSON.stringify(card)).not.toContain("ending null");
    // The late payment is still a real finding (validation not weakened).
    const finding = run.findings.find(
      (f) => f.accountPermanentId === account?.permanentId,
    );
    expect(finding).toBeTruthy();
    // And the game plan carries the missing-identifier flag through.
    const plan = buildGamePlan(run);
    const item = plan.round1.byBureau
      .flatMap((g) => g.items)
      .find((i) => i.creditor === "Capital One");
    expect(item).toBeTruthy();
    expect(item?.accountLastFour).toBeNull();
  });

  it("2026-11-22: an unreadable account number never drops the account — it is kept and flagged", async () => {
    const bad = JSON.parse(JSON.stringify(NO_IDENTIFIER_REPLY)) as {
      reports: { content: { accounts: { accountLastFour: string | null }[] } }[];
    };
    bad.reports[0].content.accounts[0].accountLastFour = "12";
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(bad)));
    const result = await extractReportFromBytes({
      bureau: "Equifax",
      fileName: "synthetic-report.txt",
      fileType: "text/plain",
      bytes: Buffer.from("Bureau: Equifax\nJordan Test\n", "utf8"),
    });
    // Real reports print many forms ("*KQWP", "411111222233****"):
    // a value that cannot be read is no reason to lose the account.
    expect(result.ok).toBe(true);
    if (result.ok) {
      const account = result.documents[0].content.accounts![0];
      expect(account.accountLastFour).toBeNull();
      expect(account.accountNumberPrefix ?? null).toBeNull();
    }
  });
});

describe("Defect 2 — First Look renders after a completed read with zero attributable rows", () => {
  it("ready (not pending) when the read completed and found nothing attributable", () => {
    const out = scanFirstLook([], [], {}, {
      readCompleted: true,
      unattributedItems: [
        { description: "Capital One Visa", reason: "No bureau section named" },
        { description: "Midland collection, $412", reason: "No bureau section named" },
      ],
      inquiriesFound: 2,
      publicRecordsFound: 0,
    });
    // On the unfixed code this is "pending" — the walk's "being
    // prepared" forever.
    expect(out.status).toBe("ready");
    if (out.status !== "ready") return;
    expect(out.payload.accounts_found).toBe(0);
    expect(out.payload.inquiries_found).toBe(2);
    expect(out.payload.items_under_review).toBe(2);
    expect(out.payload.under_review_examples).toHaveLength(2);
  });

  it("still pending when the read has NOT completed — a genuine wait is not faked ready", () => {
    const out = scanFirstLook([], [], {}, { readCompleted: false, unattributedItems: [] });
    expect(out.status).toBe("pending");
  });

  it("ready with zero items when the read completed and genuinely found nothing", () => {
    const out = scanFirstLook([], [], {}, { readCompleted: true, unattributedItems: [] });
    expect(out.status).toBe("ready");
    if (out.status !== "ready") return;
    expect(out.payload.accounts_found).toBe(0);
    expect(out.payload.items_under_review).toBe(0);
    expect(out.payload.negative_items_found).toBe(0);
  });
});

describe("Defect 3 — wizard II.5 contradictions fixed at the root", () => {
  it("the documents step accepts exactly the three upload action items", async () => {
    const json = validStepJson("documents");
    json.headline = "Your reports, license, and a bill open your file";
    json.next_question = "";
    json.input_type = "none";
    json.quick_replies = [];
    json.cta_label = "Next";
    json.action_items = [
      "Upload your credit reports",
      "Upload your photo ID",
      "Upload proof of address",
    ];
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(json)));
    const out = await attemptModelCall(stepInput("documents"), EMPTY_PROFILE);
    // On the unfixed code this is null with diagnostic "playbook
    // expects 0 for input_type none" — the live 2026-11-21 failure.
    expect(out).not.toBeNull();
    expect(out?.source).toBe("model");
    expect(getAnthropicDiagnostics()).toHaveLength(0);
  });

  it("the documents step still rejects anything other than the three upload actions, and names the count", async () => {
    const json = validStepJson("documents");
    json.headline = "Your reports, license, and a bill open your file";
    json.next_question = "";
    json.input_type = "none";
    json.quick_replies = [];
    json.cta_label = "Next";
    json.action_items = ["Upload your reports"];
    __setAnthropicFetchForTests(async () => modelResponse(JSON.stringify(json)));
    const out = await attemptModelCall(stepInput("documents"), EMPTY_PROFILE);
    expect(out).toBeNull();
    const diags = getAnthropicDiagnostics();
    expect(diags.length).toBeGreaterThan(0);
    expect(diags[diags.length - 1].message).toContain("playbook expects 3 for input_type none");
  });

  it("the process prompt aims the output at ~140 words and caps the whole object under 600 tokens (no cap raise)", () => {
    const prompt = buildSystemPrompt(stepInput("process"), EMPTY_PROFILE);
    // On the unfixed code the process playbook asked for a paragraph
    // per step with no word aim, and there was no compactness rule —
    // the output hit the 4096-token cap and truncated mid-JSON.
    // Fix round 2026-11-21: the soft "roughly 350 to 500 tokens"
    // instruction was replaced by a hard under-600-token cap after
    // timeline and complete hit the 4096 cap live; the 4096 cap
    // itself is still not raised.
    expect(prompt).toContain("cover this in about 140 words");
    expect(prompt).toContain("The whole JSON must be under 600 tokens");
  });

  it("the timeline prompt aims at about 140 words inside the 90–170 cap (the 174-word live miss)", () => {
    const prompt = buildSystemPrompt(stepInput("timeline"), EMPTY_PROFILE);
    expect(prompt).toContain("cover this in about 140 words");
    expect(prompt).toContain("aim for about 140 words, and never more than 170");
    // A 140-word message is inside the cap.
    expect(wordCount(messageOf(140))).toBe(140);
    expect(wordCount(messageOf(140))).toBeLessThanOrEqual(170);
  });

  it("documents_ready is system-computed from real uploads — no 'nothing uploaded' lie after a successful upload", () => {
    // On the unfixed code documents_ready came only from the
    // documents step's quick replies, but that step asks no question
    // (owner instruction 2026-11-20), so it was ALWAYS empty and the
    // Done step said "Nothing is uploaded yet" after a real upload.
    expect(documentsReadyFromUploads({ uploadSlots: [{ status: "uploaded" }] })).toEqual([
      "credit_reports",
    ]);
    expect(
      documentsReadyFromUploads({
        uploadSlots: [{ status: "uploaded" }],
        identityImages: { photoId: "img-1", proofOfAddress: "img-2" },
      }),
    ).toEqual(["credit_reports", "photo_id", "proof_of_address"]);
    expect(documentsReadyFromUploads({ uploadSlots: [{ status: "pending" }] })).toEqual([]);
  });
});

describe("Defect 4 — one count, one source; no mislabeled nav link", () => {
  it("examinedItemsCount is accounts + inquiries + public records, and prefers the stored value", () => {
    expect(examinedItemsCount({ accountsExamined: 3, inquiries: 1, publicRecords: 0 })).toBe(4);
    expect(
      examinedItemsCount({ accountsExamined: 3, inquiries: 1, publicRecords: 0, itemsExamined: 7 }),
    ).toBe(7);
  });

  it("the nav has no Disputes entry (there is no /disputes route)", () => {
    const src = readFileSync(
      new URL("../app/components/ConsumerNav.tsx", import.meta.url),
      "utf8",
    );
    const entries = src.slice(src.indexOf("const ENTRIES"), src.indexOf("];", src.indexOf("const ENTRIES")));
    expect(entries).not.toContain("Disputes");
    expect(entries).toContain("Documents");
  });
});

describe("Defect 5 — the synthetic test file mirrors a real report", () => {
  it("prints a masked account number per account and full inquiry dates", () => {
    // FA-036: the fixture is vendored in the repo
    // (tests/fixtures/synthetic-report.txt) so the suite is green
    // in any checkout — the old path pointed outside the repo and
    // only existed in the original working environment.
    const file = readFileSync(
      path.join(__dirname, "fixtures", "synthetic-report.txt"),
      "utf8",
    );
    // On the unfixed file there are no account numbers at all and
    // the inquiries are month/year only.
    expect(file).toMatch(/\.\.\.\.1234/);
    expect(file).toMatch(/\.\.\.\.5678/);
    expect(file).toMatch(/\.\.\.\.9012/);
    expect(file).toMatch(/\.\.\.\.3456/);
    // Full dates, US format as real reports print them.
    expect(file).toMatch(/08\/14\/2026/);
    expect(file).toMatch(/10\/02\/2026/);
    // Still the invented consumer, still clearly fake.
    expect(file).toContain("Jordan Test");
    expect(file).toContain("NOT A REAL PERSON");
  });
});
