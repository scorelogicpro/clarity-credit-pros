/**
 * Wizard fix 2026-11-21 — the Welcome step's personalized model text
 * never swapped in.
 *
 * Live evidence: browser walks 2026-11-21 02:51 and 04:13 CST, and
 * /api/status lastFailures — the Welcome model call returned a 178-word
 * message against the II.5 cap of 170 ("message is 178 words (allowed
 * 90–170)"), validation rejected it, and the page kept its static text.
 * The Goals step failed in the same walk for a different, unidentified
 * hard-rail cause ("no structural problem found — see hard rails") and
 * is deliberately NOT touched here — that is a residual, not this fix.
 *
 * The fix is a prompt aim target, not a cap change: the model anchors
 * on the stated range's top end and drifts past it, so widening the cap
 * again would only chase the drift. The prompt now also says "aim for
 * about 140 words, and never more than 170" in both places the range is
 * stated (VOICE and the OUTPUT schema). The cap stays 170 as the guard:
 * a 178-word output is still rejected. The content fits the target —
 * the Welcome static fallback covers the same MUST COVER ground in 105
 * words — so 140 leaves room for personalization plus ~30 words of
 * headroom.
 *
 * Mocked model outputs only (fake fetch + fake key marker, never the
 * live API, never a real key). Synthetic data only.
 *
 * Run: npx vitest run tests/wizard-welcome-word-target.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  attemptModelCall,
  buildSystemPrompt,
  type StepRenderInput,
} from "@/lib/onboarding/model";
import { EMPTY_PROFILE } from "@/lib/onboarding/profile";
import { STEP_DEFINITIONS, wordCount } from "@/lib/onboarding/steps";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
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

/** A valid II.5 JSON object for the welcome step whose message is
 *  exactly `messageWords` words (2 paragraphs, first paragraph under
 *  450 characters, no question marks, no promises). */
function modelJson(messageWords: number) {
  const firstParaWords = Math.min(60, messageWords);
  const restWords = messageWords - firstParaWords;
  const para1 = Array.from({ length: firstParaWords }, () => "plain").join(" ");
  const para2 = Array.from({ length: restWords }, () => "plain").join(" ");
  const message = restWords > 0 ? `${para1}\n\n${para2}` : para1;
  return {
    headline: "Your credit, enforced the right way",
    message,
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
    captured_profile: {
      goal_category: "unknown",
      goal_summary: "",
      target_timeline: "unknown",
      documents_ready: [],
      problem_types: [],
      update_preference: "unknown",
      experience_level: "unknown",
      sentiment: "neutral",
      notes_for_team: "",
    },
    flags: {
      needs_human: false,
      identity_theft: false,
      active_lawsuit: false,
      bankruptcy: false,
      time_sensitive_deadline: false,
    },
  };
}

function welcomeInput(overrides: Partial<StepRenderInput> = {}): StepRenderInput {
  return {
    stepId: "welcome",
    previousResponses: {},
    latestInput: "",
    quickReplies: [],
    firstLook: null,
    ...overrides,
  };
}

/** Run a mocked model call and report whether II.5 accepted it. */
async function modelAccepts(messageWords: number): Promise<boolean> {
  const json = modelJson(messageWords);
  expect(wordCount(json.message), "fixture message word count").toBe(messageWords);
  __setAnthropicFetchForTests(async () => anthropicOkResponse(JSON.stringify(json)));
  const out = await attemptModelCall(welcomeInput(), EMPTY_PROFILE);
  return out !== null && out.source === "model";
}

describe("Wizard fix 2026-11-21 — prompt aims the message at ~140 words", () => {
  let savedKey: string | undefined;
  let savedModel: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    savedModel = process.env.ANTHROPIC_MODEL;
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    delete process.env.ANTHROPIC_MODEL;
    __resetAnthropicForTests();
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    if (savedModel === undefined) delete process.env.ANTHROPIC_MODEL;
    else process.env.ANTHROPIC_MODEL = savedModel;
    __resetAnthropicForTests();
  });

  it("the welcome prompt names the ~140-word aim in both places the range is stated, and keeps the 170 cap", () => {
    const system = buildSystemPrompt(welcomeInput(), EMPTY_PROFILE);
    // VOICE section and OUTPUT schema each carry the aim.
    expect(system).toContain("aim for about 140 words, and never more than 170");
    expect(system).toContain("aim for about 140");
    // The hard bound is unchanged: the cap is still the guard.
    expect(system).toContain("90 to 170 words");
    expect(system).not.toContain("90 to 150 words");
    expect(system).not.toContain("90 to 180 words");
  });

  it("the aim target is a shared instruction, not welcome-only", () => {
    const goals = buildSystemPrompt(welcomeInput({ stepId: "goals" }), EMPTY_PROFILE);
    expect(goals).toContain("aim for about 140 words, and never more than 170");
    expect(goals).toContain("90 to 170 words");
  });

  it("the live miss — a 178-word welcome message — is still rejected (the cap is the guard, not the prompt)", async () => {
    expect(await modelAccepts(178)).toBe(false);
  });

  it("a message at the aim target (~140 words) is accepted", async () => {
    expect(await modelAccepts(140)).toBe(true);
  });

  it("the welcome static fallback covers the same ground inside the cap, so the target has room", () => {
    const words = wordCount(STEP_DEFINITIONS.welcome.message);
    expect(words).toBeGreaterThanOrEqual(90);
    expect(words).toBeLessThanOrEqual(140);
  });
});
