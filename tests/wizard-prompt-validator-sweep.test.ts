/**
 * Fix round 2026-11-21 — wizard prompt/validator alignment sweep.
 *
 * Live evidence: four NEW model failures during the walk on
 * snapshot 49a26ffb (2026-11-22T03:15–03:17Z), all in /api/status:
 *  (a) goals:    "model output failed II.5 validation (message
 *                contains a question mark)"
 *  (b) documents: "a key_point is 14 words (allowed under 14)"
 *  (c) timeline: "model output was not valid JSON (output 4096
 *                tokens, max 4096)"
 *  (d) complete: same 4096-token truncation.
 * The wizard rendered via fallbacks; the earlier fixes (welcome,
 * process) held — this is a systemic prompt/validator alignment
 * problem, so every step's prompt is swept against its validator
 * for the same species of mismatch.
 *
 * Root causes:
 *  (a) The validator is right, the prompt is wrong: the no-"?"
 *      hard rail existed, but the prompt never said the message
 *      may not ask a question — it only said "one question per
 *      step", so the model ended its message with the question AND
 *      put it in next_question. Fixed in the prompt (VOICE +
 *      FINAL CHECK): the step's one question goes in
 *      next_question only, never in message, and no question mark
 *      appears anywhere in message.
 *  (b) The prompt is wrong, the validator is right: the schema
 *      said "Each under 14 words" and the model wrote exactly 14.
 *      Fixed in the prompt: "Each 13 words or fewer — never 14."
 *  (c)/(d) The output ran away to the 4096-token cap: the compact
 *      instruction was soft ("roughly 350 to 500 tokens") and two
 *      fields were unbounded in length (action_items had no
 *      per-item cap, next_question had no bound), on the two most
 *      content-heavy steps (timeline's four dates, complete's
 *      recap from previous_responses). The call also ran at the
 *      API default temperature 1.0. Fixed: a hard under-600-token
 *      instruction with "stop after the closing brace", per-field
 *      caps (action_items under 12 words, next_question under 20
 *      words, complete recap two or three short sentences), and
 *      temperature 0.2 on the render call. The 4096 cap is NOT
 *      raised — a reply that long would fail the 170-word message
 *      cap anyway.
 *
 * Each (a)–(d) test fails on the unfixed prompt/validator and
 * passes with the fix. The sweep test asserts every step's sliced
 * prompt carries the aligned rules and that a valid output per
 * step is accepted.
 *
 * Mocked model outputs only (fake fetch + fake key marker, never
 * the live API, never a real key). Synthetic data only.
 *
 * Run: npx vitest run tests/wizard-prompt-validator-sweep.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  attemptModelCall,
  buildSystemPrompt,
  type StepRenderInput,
} from "@/lib/onboarding/model";
import { EMPTY_PROFILE } from "@/lib/onboarding/profile";
import { wordCount, STEP_ORDER, type StepId } from "@/lib/onboarding/steps";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
  getAnthropicDiagnostics,
} from "@/lib/integrations/anthropic-client";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";

function anthropicOkResponse(text: string) {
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
        usage: { input_tokens: 1200, output_tokens: 180 },
      }),
  };
}

/** Words joined with single spaces. */
function words(n: number, word = "plain"): string {
  return Array.from({ length: n }, () => word).join(" ");
}

/** A message of exactly `totalWords` words in `paragraphs` paragraphs
 *  (first paragraph under 450 characters, no question marks, no
 *  promises) — valid unless a test mutates it. */
function messageOf(totalWords: number, paragraphs = 2): string {
  const per = Math.floor(totalWords / paragraphs);
  const parts: string[] = [];
  let remaining = totalWords;
  for (let i = 0; i < paragraphs; i += 1) {
    const n = i === paragraphs - 1 ? remaining : per;
    parts.push(words(n));
    remaining -= n;
  }
  return parts.join("\n\n");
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

/** Per-step valid values: the validator enforces each step's
 *  playbook CTA and input_type, and for input_type none steps the
 *  exact action-item count — so a valid output is per-step, not
 *  one shape for all seven steps. */
const STEP_VALID: Record<
  StepId,
  {
    next_question: string;
    input_type: string;
    quick_replies: string[];
    input_placeholder: string;
    action_items: string[];
    cta_label: string;
    minutes_remaining: number;
  }
> = {
  welcome: {
    next_question: "What is the main thing better credit does for you?",
    input_type: "single_select",
    quick_replies: ["Buy a home", "Get a car", "Lower my rates", "Rent a place", "Business funding", "Fix errors"],
    input_placeholder: "",
    action_items: [],
    cta_label: "Start my plan",
    minutes_remaining: 4,
  },
  goals: {
    next_question: "When do you need this by?",
    input_type: "single_select",
    quick_replies: ["1 to 3 months", "3 to 6 months", "6 to 12 months", "No deadline"],
    input_placeholder: "",
    action_items: [],
    cta_label: "Lock in my goal",
    minutes_remaining: 3,
  },
  documents: {
    next_question: "",
    input_type: "none",
    quick_replies: [],
    input_placeholder: "",
    action_items: ["Upload your credit reports", "Upload your photo ID", "Upload proof of address"],
    cta_label: "Next",
    minutes_remaining: 3,
  },
  process: {
    next_question: "What is hurting you most right now?",
    input_type: "multi_select",
    quick_replies: ["Collections", "Late payments", "Charge-offs", "Accounts not mine", "Hard inquiries", "Bankruptcy or judgment", "Not sure"],
    input_placeholder: "",
    action_items: [],
    cta_label: "Next",
    minutes_remaining: 2,
  },
  portal: {
    next_question: "How do you want updates?",
    input_type: "single_select",
    quick_replies: ["Text me", "Email me", "Both", "I will check the portal"],
    input_placeholder: "",
    action_items: [],
    cta_label: "Show me the timeline",
    minutes_remaining: 1,
  },
  timeline: {
    next_question: "Anything else we should know before we start?",
    input_type: "text",
    quick_replies: ["Nothing else", "I am being sued", "Identity theft", "Lender deadline"],
    input_placeholder: "Lawsuits, identity theft, a closing date.",
    action_items: [],
    cta_label: "Finish setup",
    minutes_remaining: 1,
  },
  complete: {
    next_question: "",
    input_type: "none",
    quick_replies: [],
    input_placeholder: "",
    action_items: [
      "Upload your first missing document",
      "Get your three reports at AnnualCreditReport.com",
      "Watch for your First Look card",
    ],
    cta_label: "Go to my portal",
    minutes_remaining: 0,
  },
};

/** A valid II.5 JSON object for the given step. */
function validStep(stepId: StepId): Record<string, unknown> {
  const v = STEP_VALID[stepId];
  return {
    headline: "Your credit, enforced the right way",
    message: messageOf(140, 2),
    avatar_script:
      "Every item on your credit report must be accurate, complete, and verifiable, and federal law gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you.",
    key_points: [
      "Every item must be accurate and verifiable",
      "You have the right to dispute what is not",
      "Setup takes about four minutes",
    ],
    next_question: v.next_question,
    input_type: v.input_type,
    quick_replies: v.quick_replies,
    input_placeholder: v.input_placeholder,
    action_items: v.action_items,
    first_look_line: "",
    encouragement: "You are starting with the facts on your side.",
    cta_label: v.cta_label,
    minutes_remaining: v.minutes_remaining,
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

/** Run a mocked model call and report the verdict plus the recorded
 *  diagnostic reason ("" when nothing was recorded). */
async function runAttempt(
  json: unknown,
  stepId: StepId = "welcome",
): Promise<{ accepted: boolean; diagnostic: string }> {
  __setAnthropicFetchForTests(async () => anthropicOkResponse(JSON.stringify(json)));
  const out = await attemptModelCall(stepInput(stepId), EMPTY_PROFILE);
  const diags = getAnthropicDiagnostics();
  return {
    accepted: out !== null && out.source === "model",
    diagnostic: diags.length > 0 ? diags[diags.length - 1].message : "",
  };
}

/** Capture the request body a mocked model call sends to the API. */
async function captureRequestBody(
  json: unknown,
  stepId: StepId,
): Promise<Record<string, unknown>> {
  let captured: Record<string, unknown> = {};
  __setAnthropicFetchForTests(async (_url, init) => {
    captured = JSON.parse(String((init as { body?: unknown }).body ?? "{}")) as Record<string, unknown>;
    return anthropicOkResponse(JSON.stringify(json));
  });
  await attemptModelCall(stepInput(stepId), EMPTY_PROFILE);
  return captured;
}

function promptFor(stepId: StepId): string {
  return buildSystemPrompt(stepInput(stepId), EMPTY_PROFILE);
}

describe("wizard prompt/validator sweep — the four live failures", () => {
  let savedKey: string | undefined;
  let savedModel: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    savedModel = process.env.ANTHROPIC_MODEL;
process.env.ANTHROPIC_API_KEY=FAKE_KEY
    delete process.env.ANTHROPIC_MODEL;
    __resetAnthropicForTests();
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
else process.env.ANTHROPIC_API_KEY=FAKE_KEY
    if (savedModel === undefined) delete process.env.ANTHROPIC_MODEL;
    else process.env.ANTHROPIC_MODEL = savedModel;
    __resetAnthropicForTests();
  });

  it("(a) goals: a message containing '?' is rejected with the live diagnostic, and the prompt forbids it", async () => {
    // The live failure, reproduced: the message ends with the
    // step's question as well as next_question holding it.
    const json = validStep("goals");
    json.message = `${messageOf(130, 2)} What is the main thing better credit does for you?`;
    expect(wordCount(json.message as string)).toBe(140);
    const { accepted, diagnostic } = await runAttempt(json, "goals");
    expect(accepted).toBe(false);
    expect(diagnostic).toContain("message contains a question mark");
    // The prompt-side fix: the goals prompt must now state the
    // rule, so the model does not do this again. This assertion
    // fails on the unfixed prompt.
    const prompt = promptFor("goals");
    expect(prompt).toContain("no question mark appears anywhere in message");
    expect(prompt).toContain("in next_question only");
  });

  it("(a) goals: the same output with the question only in next_question is accepted", async () => {
    const { accepted, diagnostic } = await runAttempt(validStep("goals"), "goals");
    expect(accepted).toBe(true);
    expect(diagnostic).toBe("");
  });

  it("(b) documents: a 14-word key_point is rejected, the prompt says 13 or fewer, and 13 is accepted", async () => {
    const fourteen =
      "Every item on your report must be accurate complete and verifiable before any dispute";
    expect(wordCount(fourteen)).toBe(14);
    const json = validStep("documents");
    json.key_points = ["Every item must be accurate and verifiable", fourteen, "Setup takes about four minutes"];
    const { accepted, diagnostic } = await runAttempt(json, "documents");
    expect(accepted).toBe(false);
    expect(diagnostic).toContain("a key_point is 14 words (allowed under 14)");
    // The prompt-side fix: "under 14" aims the model at 14. The
    // prompt must now say 13 words or fewer. Fails on unfixed code.
    expect(promptFor("documents")).toContain("Each 13 words or fewer — never 14.");
    // Boundary proof: 13 words is accepted.
    const thirteen =
      "Every item on your report must be accurate complete and verifiable before any";
    expect(wordCount(thirteen)).toBe(13);
    const ok = validStep("documents");
    ok.key_points = ["Every item must be accurate and verifiable", thirteen, "Setup takes about four minutes"];
    const boundary = await runAttempt(ok, "documents");
    expect(boundary.accepted).toBe(true);
  });

  it("(c)/(d) timeline and complete: the prompt caps output hard and the call sends no sampling parameters", async () => {
    for (const stepId of ["timeline", "complete"] as const) {
      const prompt = promptFor(stepId);
      // The strengthened compact instruction — fails on the
      // unfixed prompt ("roughly 350 to 500 tokens").
      expect(prompt).toContain("The whole JSON must be under 600 tokens");
      expect(prompt).toContain("stop after the closing brace");
      // The previously unbounded fields now have per-item caps.
      expect(prompt).toContain("each under 12 words");
      expect(prompt).toContain("under 20 words");
      // No sampling parameters (diagnostic fix round,
      // 2026-11-22): the 2026-11-21 fix round pinned
      // temperature 0.2 here, and every wizard render then
      // failed live with HTTP 400 — Claude 4.7+ / 5.x reject
      // any non-default sampling value. The prompt caps do
      // the determinism work; the request carries none.
      const body = await captureRequestBody(validStep(stepId), stepId);
      expect(body).not.toHaveProperty("temperature");
      expect(body).not.toHaveProperty("top_p");
      expect(body).not.toHaveProperty("top_k");
      // Fix round 3, 2026-11-22: the first call now sends 8192,
      // not 4096 — the truncation was the model's thinking
      // consuming the output budget, not the text running long,
      // and the II.5 validator still bounds the text.
      expect(body.max_tokens).toBe(8192);
    }
  });

  it("sweep: every step's prompt aims inside its validator's caps, and a valid output per step is accepted", async () => {
    for (const stepId of STEP_ORDER) {
      const prompt = promptFor(stepId);
      // No-"?"-in-message rule, on every step (the (a) species).
      expect(prompt).toContain("no question mark appears anywhere in message");
      // Key-point bound, on every step (the (b) species).
      expect(prompt).toContain("Each 13 words or fewer — never 14.");
      // Hard output-size instruction, on every step (the (c)/(d) species).
      expect(prompt).toContain("The whole JSON must be under 600 tokens");
      expect(prompt).toContain("stop after the closing brace");
      // Per-field caps the prompt states and the validator enforces.
      expect(prompt).toContain("each under 12 words");
      expect(prompt).toContain("under 20 words");
      // Aligned aims that already matched — the sweep must not
      // have broken them (headline 6–12, message 90–170, first
      // paragraph under 450 chars, quick_replies 5 or fewer,
      // goal_summary 12 or fewer, notes_for_team 40 or fewer).
      expect(prompt).toContain("6 to 12 words");
      expect(prompt).toContain("90 to 170 words");
      expect(prompt).toContain("5 words or fewer each");
      expect(prompt).toContain("12 words or fewer");
      expect(prompt).toContain("40 words or fewer");
      // A valid output for this step is accepted.
      const json = validStep(stepId);
      const { accepted, diagnostic } = await runAttempt(json, stepId);
      expect(accepted).toBe(true);
      expect(diagnostic).toBe("");
    }
  });
});
