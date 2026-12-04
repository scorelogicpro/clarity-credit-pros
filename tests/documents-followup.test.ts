/**
 * Documents follow-up fixes (live-verification round, 2026-11-21):
 *
 * FIX 1 — a demo letter's banner said "Letter opened. You can sign it
 * now." while every sign/send control was correctly disabled. The gate
 * held; only the wording lied. openLetter now says so for demo letters.
 *
 * FIX 2 — a personal-information card answered Yes showed "A personal-
 * information card needs the consumer's pick of the correct value."
 * with NO pick control visible. Root cause: POST /api/documents/
 * confirmations built pickOptions on the card but its cardsDetail
 * never sent them to the page, so the page rendered generic Yes/No
 * and Yes threw server-side. The route now sends pickOptions, the
 * pick branch renders only on a non-empty list, and a Not sure button
 * sits beside the picks so a consumer who does not know the correct
 * value is never stuck on the card.
 *
 * Synthetic data only: FX-01 demo identity Alex Morgan; Jordan Lee /
 * Springfield IL for the real-path profile convention (not used here).
 */
import { describe, it, expect, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits } from "@/lib/audit/store";
import { __clearStoreForTests } from "@/lib/onboarding/store";
import { POST as postConfirmations } from "@/app/api/documents/confirmations/route";
import { POST as postAnswer } from "@/app/api/documents/confirmations/answer/route";
import { DEMO_CONSUMER_ID } from "@/lib/documents/mode";
import { clearDocumentsStore } from "@/lib/documents/store";

const ROOT = path.resolve(__dirname, "..");

function src(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

function postJson(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

interface CardsDetailCard {
  id: string;
  findingId: string;
  kind: string;
  question: string;
  pickOptions: string[] | null;
}

interface ConfirmationsBody {
  id: string;
  cards: number;
  ready: number;
  held: number;
  cardsDetail: CardsDetailCard[];
}

async function buildDemoSet(): Promise<ConfirmationsBody> {
  const run = runAudit({ consumerId: DEMO_CONSUMER_ID, reports: FX_01 });
  const res = await postConfirmations(
    postJson("http://localhost/api/documents/confirmations", {
      auditRunId: run.id,
      consumerId: DEMO_CONSUMER_ID,
    }),
  );
  expect(res.status).toBe(200);
  return (await res.json()) as ConfirmationsBody;
}

function personalInfoCard(body: ConfirmationsBody): CardsDetailCard {
  const card = body.cardsDetail.find((c) => c.kind === "personal_info");
  expect(card, "the FX-01 demo set has a personal-information card").toBeDefined();
  return card!;
}

beforeEach(() => {
  __clearStoreForTests();
  clearAudits();
  clearDocumentsStore();
});

describe("Fix 2 — the personal-information pick control reaches the page", () => {
  it("cardsDetail carries pickOptions for the personal-information card", async () => {
    const body = await buildDemoSet();
    const card = personalInfoCard(body);
    expect(card.pickOptions).not.toBeNull();
    expect(card.pickOptions!.length).toBeGreaterThan(0);
    expect(card.pickOptions).toContain("Alic Morgan");
    expect(card.question).toMatch(/Which is the correct/);
  });

  it("Yes-with-pick (using the pickOptions the route itself sent) saves and makes the item ready", async () => {
    const body = await buildDemoSet();
    const card = personalInfoCard(body);
    const picked = card.pickOptions![0];
    const res = await postAnswer(
      postJson("http://localhost/api/documents/confirmations/answer", {
        setId: body.id,
        cardId: card.id,
        answer: "yes",
        pickedValue: picked,
      }),
    );
    expect(res.status).toBe(200);
    const answered = (await res.json()) as { ready: number; held: number };
    // 3 face-of-report items were already ready; the picked card joins them.
    expect(answered.ready).toBe(4);
    expect(answered.held).toBe(0);
  });

  it("Yes-without-pick is still refused server-side — but the pick control is on the page, so the consumer never meets that error from the UI", async () => {
    const body = await buildDemoSet();
    const card = personalInfoCard(body);
    // The control the answer needs is in the payload the page renders.
    expect(card.pickOptions).not.toBeNull();
    expect(card.pickOptions!.length).toBeGreaterThan(0);
    const res = await postAnswer(
      postJson("http://localhost/api/documents/confirmations/answer", {
        setId: body.id,
        cardId: card.id,
        answer: "yes",
      }),
    );
    expect(res.status).toBe(400);
    const err = (await res.json()) as { error?: string };
    expect(err.error).toMatch(/needs the consumer's pick/);
  });

  it("the pick branch renders only on a non-empty list, with a Not sure escape beside the picks", () => {
    const page = src("app/documents/page.tsx");
    // Non-empty guard: an empty pickOptions must fall through to the
    // Yes/No buttons, never a bare row of no buttons at all.
    expect(page).toContain("card.pickOptions && card.pickOptions.length > 0");
    expect(page).toContain("!(card.pickOptions && card.pickOptions.length > 0)");
    // The Not sure escape lives inside the pick branch, between the
    // pick-options guard and the generic Yes/No branch.
    const pickStart = page.indexOf("card.pickOptions && card.pickOptions.length > 0");
    const genericStart = page.indexOf("!(card.pickOptions && card.pickOptions.length > 0)");
    expect(pickStart).toBeGreaterThan(-1);
    expect(genericStart).toBeGreaterThan(pickStart);
    const pickBranch = page.slice(pickStart, genericStart);
    expect(pickBranch).toContain("Not sure");
    expect(pickBranch).toContain('answerCurrent("not_sure")');
    expect(pickBranch).toContain("Tap the correct value");
  });
});

describe("Fix 1 — the opened-letter banner tells the truth in the demo", () => {
  it("openLetter picks the demo wording by demoActive — the same flag that disables the sign controls", () => {
    const page = src("app/documents/page.tsx");
    expect(page).toContain(
      "Letter opened. This is a sample — signing and sending are disabled for demo letters.",
    );
    expect(page).toContain("Letter opened. You can sign it now.");
    const openStart = page.indexOf("async function openLetter");
    expect(openStart).toBeGreaterThan(-1);
    const openFn = page.slice(openStart, page.indexOf("refreshOpenDoc", openStart));
    expect(openFn).toContain("demoActive");
    expect(openFn).toContain("This is a sample");
  });
});
