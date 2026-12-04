/**
 * P1-1 — wizard model-call waste (F-1/F-2): word-budget boundaries.
 *
 * Live evidence (MASTER-AUDIT-REPORT.md Top-10 #4): ~40% of wizard
 * model calls failed II.5 validation after ~9.4s on marginal
 * word-count misses (message 153/150, 155/150 words; headline 11/10)
 * and fell back to static text anyway. The fix widens the caps in
 * BOTH the prompt and the validator — message 150 → 170 words,
 * headline 10 → 12 words — without weakening validation: the
 * all-or-nothing rejection still fires past the new caps, the 90-word
 * floor and the 6-word headline floor are unchanged, and every other
 * II.5 check is untouched.
 *
 * Mocked model outputs only (fake fetch + fake key marker, never the
 * live API, never a real key). Synthetic data only.
 *
 * Run: npx vitest run tests/p1-1-word-budgets.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  attemptModelCall,
  buildSystemPrompt,
  fitMessageWithFlagSentence,
  validateStepOutput,
  PART_I_CHARTER,
  type StepRenderInput,
  type StepRenderOutput,
} from "@/lib/onboarding/model";
import { EMPTY_PROFILE } from "@/lib/onboarding/profile";
import { wordCount } from "@/lib/onboarding/steps";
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

const HEADLINE_WORDS = [
  "Your", "credit", "enforced", "the", "right", "way", "for",
  "your", "family", "today", "always", "together", "now",
];

/** A valid II.5 JSON object for the welcome step whose message is
 *  exactly `messageWords` words (2 paragraphs, first paragraph under
 *  450 characters, no question marks, no promises) and whose headline
 *  is exactly `headlineWords` words. */
function modelJson(messageWords: number, headlineWords: number) {
  const firstParaWords = Math.min(60, messageWords);
  const restWords = messageWords - firstParaWords;
  const para1 = Array.from({ length: firstParaWords }, () => "plain").join(" ");
  const para2 = Array.from({ length: restWords }, () => "plain").join(" ");
  const message = restWords > 0 ? `${para1}\n\n${para2}` : para1;
  return {
    headline: HEADLINE_WORDS.slice(0, headlineWords).join(" "),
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
async function modelAccepts(messageWords: number, headlineWords: number): Promise<boolean> {
  const json = modelJson(messageWords, headlineWords);
  // Sanity: the fixture really is the word count the case claims.
  expect(wordCount(json.message), "fixture message word count").toBe(messageWords);
  expect(wordCount(json.headline), "fixture headline word count").toBe(headlineWords);
  __setAnthropicFetchForTests(async () => anthropicOkResponse(JSON.stringify(json)));
  const out = await attemptModelCall(welcomeInput(), EMPTY_PROFILE);
  return out !== null && out.source === "model";
}

describe("P1-1 — message word-count boundary (mocked model outputs)", () => {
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

  it.each([
    [149, true],
    [150, true],
    // Live misses: 153 and 155 words failed at the old 150 cap.
    [151, true],
    [153, true],
    [155, true],
    [170, true],
    // Past the widened cap the rejection still fires.
    [171, false],
    [200, false],
    // The 90-word floor is unchanged.
    [89, false],
  ])("message of %i words is %s", async (words, accepted) => {
    expect(await modelAccepts(words, 10)).toBe(accepted);
  });

  it.each([
    [10, true],
    // Live miss: an 11-word headline failed at the old 10 cap.
    [11, true],
    [12, true],
    // Past the widened headline cap the rejection still fires.
    [13, false],
    // The 6-word headline floor is unchanged.
    [5, false],
  ])("headline of %i words is %s", async (words, accepted) => {
    expect(await modelAccepts(150, words)).toBe(accepted);
  });
});

describe("P1-1 — validator pins the widened caps directly", () => {
  function baseOutput(messageWords: number): StepRenderOutput {
    // Two paragraphs, so the first-paragraph 450-character check
    // does not trip on the long fixture (the check under test here
    // is the word cap, not the paragraph length).
    const first = Math.min(60, messageWords);
    const rest = messageWords - first;
    const message =
      rest > 0
        ? `${Array.from({ length: first }, () => "word").join(" ")}\n\n${Array.from({ length: rest }, () => "word").join(" ")}`
        : Array.from({ length: first }, () => "word").join(" ");
    return {
      headline: "Your credit, enforced the right way",
      message,
      avatar_script: "Short script.",
      key_points: ["Every item must be accurate", "You have the right to dispute"],
      next_question: "What is your goal?",
      input_type: "single_select",
      quick_replies: ["Buy a home", "Get a car", "Lower my rates"],
      input_placeholder: "",
      action_items: [],
      first_look_line: "",
      encouragement: "You are starting with the facts.",
      cta_label: "Start my plan",
      minutes_remaining: 4,
      captured_profile: EMPTY_PROFILE,
      flags: { needs_human: false, identity_theft: false, active_lawsuit: false, bankruptcy: false, time_sensitive_deadline: false },
      source: "static-fallback",
      modelCalls: 0,
      recap: [],
    };
  }

  it("validateStepOutput accepts 170 words and rejects 171", () => {
    expect(validateStepOutput(baseOutput(170), false)).toEqual([]);
    expect(validateStepOutput(baseOutput(171), false)).toContain("message is 171 words (allowed 90–170)");
  });

  it("fitMessageWithFlagSentence keeps the flag sentence inside 170 words", () => {
    const stepMessage = [
      "Every item on your credit report must be accurate, complete, and verifiable, and federal law gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you. Setup takes about four minutes and has seven short steps. Your answers shape your plan, so the items that matter most to your goal are worked first. You can skip any step and come back later. Nothing is final until you have reviewed it, and nothing is sent anywhere without your say-so. The process is straightforward, and the team checks every letter before it goes out, so you always know what is happening next. Each letter names the item, the bureau, and the reason it is wrong, and nothing is mailed until you have seen it and said yes.",
    ].join(" ");
    const flag =
      "If there is a lawsuit about this debt, tell the team right away so nothing about the case is missed or mishandled while your plan is built.";
    const fitted = fitMessageWithFlagSentence(stepMessage, flag);
    const words = fitted.split(/\s+/).filter(Boolean).length;
    expect(words).toBeLessThanOrEqual(170);
    expect(words).toBeGreaterThanOrEqual(90);
    expect(fitted.endsWith(flag)).toBe(true);
    expect(fitted).toContain("\n\n");
  });
});

describe("P1-1 — prompt carries the widened caps and only the current step's playbook", () => {
  it("the prompt and the validator agree on 90–170 words and a 6–12-word headline", () => {
    const system = buildSystemPrompt(welcomeInput(), EMPTY_PROFILE);
    expect(system).toContain("90 to 170 words");
    expect(system).not.toContain("90 to 150 words");
    expect(system).toContain("6 to 12 words");
    expect(system).not.toContain("6 to 10 words");
  });

  it("the sent prompt keeps the charter, the role, the current step, and the rails — and drops the other six playbook sections", () => {
    const system = buildSystemPrompt(welcomeInput(), EMPTY_PROFILE);
    expect(system.startsWith(PART_I_CHARTER)).toBe(true);
    expect(system).toContain("# ROLE");
    expect(system).toContain("## welcome");
    expect(system).toContain("What is the main thing better credit does for you?");
    expect(system).toContain("# RED FLAGS");
    expect(system).toContain("# LAW YOU MAY STATE");
    expect(system).toContain("# HARD RAILS");
    // The other six steps' playbook sections are dead weight on this
    // call: the model renders one step, so it only needs that step.
    for (const other of ["## goals", "## documents", "## process", "## portal", "## timeline", "## complete"]) {
      expect(system).not.toContain(other);
    }
  });

  it("each step's prompt carries only its own playbook section", () => {
    for (const stepId of ["goals", "documents", "process", "portal", "timeline", "complete"] as const) {
      const system = buildSystemPrompt(welcomeInput({ stepId }), EMPTY_PROFILE);
      expect(system).toContain(`## ${stepId}`);
      expect(system).not.toContain("## welcome");
    }
  });

  it("the sliced prompt is materially shorter (chars/4 token estimate)", () => {
    const system = buildSystemPrompt(welcomeInput(), EMPTY_PROFILE);
    const estimate = Math.round(system.length / 4);
    // Before the slice the same built prompt measured 5,874 tokens
    // (chars/4; template alone is 22,725 chars: charter 2,703 +
    // runtime 20,022). The six dropped playbook sections are ~1,575
    // tokens of that.
    expect(estimate).toBeLessThan(4500);
    expect(system.length).toBeLessThan(18000);
  });
});
