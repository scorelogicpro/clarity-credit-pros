/**
 * Defect 3a — wizard headline word-cap mismatch (2026-11-21).
 *
 * Live evidence: the Welcome step's model headline came back 14
 * words against the II.5 cap of 6–12 ("headline is 14 words
 * (allowed 6–12)"), so validation rejected it and the step fell
 * back to static text. Same species as the earlier message failure
 * (178 words vs the 170 cap): the prompt stated only the range,
 * and the model anchored on the range's top end and drifted past
 * it.
 *
 * The fix is a prompt aim, not a cap change: the OUTPUT schema now
 * says "6 to 12 words, aim for 8", with the 6–12 cap
 * unchanged as the guard. A 14-word headline is still rejected;
 * an 8-word headline is accepted. The wording is kept short on
 * purpose: the P1-1 prompt budget (tests/p1-1-word-budgets.test.ts)
 * caps the sliced welcome prompt below 4,500 tokens / 18,000 chars,
 * and the longer "aim for about 8" phrasing pushed it over.
 *
 * Mocked model outputs only (fake fetch + fake key marker, never
 * the live API, never a real key). Synthetic data only.
 *
 * Run: npx vitest run tests/wizard-headline-aim.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  attemptModelCall,
  buildSystemPrompt,
  HEADLINE_MAX_WORDS,
  HEADLINE_MIN_WORDS,
  type StepRenderInput,
} from "@/lib/onboarding/model";
import { EMPTY_PROFILE } from "@/lib/onboarding/profile";
import { wordCount } from "@/lib/onboarding/steps";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";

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

/** A valid II.5 JSON object for the welcome step with the given
 *  headline (message 140 words, 2 paragraphs, first paragraph
 *  under 450 characters, no question marks, no promises). */
function modelJson(headline: string) {
  const para1 = Array.from({ length: 60 }, () => "plain").join(" ");
  const para2 = Array.from({ length: 80 }, () => "plain").join(" ");
  return {
    headline,
    message: `${para1}\n\n${para2}`,
    avatar_script:
      "Every item on your credit report must be accurate, complete, and verifiable, and federal law gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you.",
    key_points: [
      "Every item must be accurate and verifiable",
      "You have the right to dispute what is not",
      "Setup takes about four minutes",
    ],
    next_question: "What is the main thing better credit does for you?",
    input_type: "single_select",
    quick_replies: ["Buy a home", "Lower my rates", "Clean up my report"],
    input_placeholder: "",
    action_items: [],
    first_look_line: "",
    encouragement: "You have already taken the hardest step by starting.",
    cta_label: "Start my plan",
    minutes_remaining: 4,
    captured_profile: {
      goal_category: "home",
      goal_summary: "Buy a home",
      target_timeline: "3_6_months",
      documents_ready: [],
      problem_types: [],
      update_preference: "unknown",
      experience_level: "first_timer",
      sentiment: "motivated",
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

function welcomeInput(): StepRenderInput {
  return {
    stepId: "welcome",
    clientName: "Jordan",
    latestInput: "",
    previousResponses: {},
    firstLook: null,
  };
}

describe("headline aim — the prompt names a target inside the cap", () => {
  it("the OUTPUT schema aims for about 8 words inside the 6–12 cap", () => {
    const prompt = buildSystemPrompt(welcomeInput(), EMPTY_PROFILE);
    expect(prompt).toContain("6 to 12 words, aim for 8");
    expect(HEADLINE_MIN_WORDS).toBe(6);
    expect(HEADLINE_MAX_WORDS).toBe(12);
  });

  it("a 14-word headline is still rejected — the cap is the guard, not the aim", async () => {
    const headline = "Every single item on your credit report must be accurate and verifiable today, always";
    expect(wordCount(headline)).toBe(14);
    __setAnthropicFetchForTests(async () => anthropicOkResponse(JSON.stringify(modelJson(headline))));
    const out = await attemptModelCall(welcomeInput(), EMPTY_PROFILE);
    expect(out).toBeNull();
  });

  it("an 8-word headline at the aim is accepted and renders from the model", async () => {
    const headline = "Your credit report must be accurate and verifiable";
    expect(wordCount(headline)).toBe(8);
    __setAnthropicFetchForTests(async () => anthropicOkResponse(JSON.stringify(modelJson(headline))));
    const out = await attemptModelCall(welcomeInput(), EMPTY_PROFILE);
    expect(out).not.toBeNull();
    expect(out!.headline).toBe(headline);
    expect(out!.source).toBe("model");
  });
});
