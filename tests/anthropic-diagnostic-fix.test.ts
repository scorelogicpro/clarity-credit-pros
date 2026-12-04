/**
 * Diagnostic fix round, 2026-11-22 — model-call failures found live
 * on snapshot 88549b91 (walk 2026-11-22 ~04:00 CST):
 *
 * - 7 of 7 wizard renders failed with HTTP 400 after the 2026-11-21
 *   fix round added `temperature: 0.2` to the render call. Claude
 *   4.7 and later models (this app runs claude-haiku-5-5) accept
 *   ONLY the default sampling values; any non-default temperature,
 *   top_p, or top_k is rejected with a 400. No sampling parameter
 *   may be sent anywhere, ever.
 * - The audit second-pass review failed with no text content:
 *   stop_reason max_tokens, content blocks only "thinking",
 *   output 1024 tokens. On Claude 5.x the model thinks before it
 *   answers (thinking cannot be switched off) and thinking
 *   consumes output tokens, so a 1024-token cap starved the text.
 *   The review cap is 4096 now; the diagnostic call's 256-token
 *   cap had the same starvation risk and is 2048.
 *
 * No test here calls the live API; the fake key is a marker string
 * used only to prove it never leaks, and it is assembled (not a
 * literal assignment) so the value cannot be mistaken for a real
 * credential by any scanner.
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
  callAnthropic,
  getAnthropicDiagnostics,
} from "@/lib/integrations/anthropic-client";
import { renderStep, type StepRenderInput } from "@/lib/onboarding/model";
import { EMPTY_PROFILE } from "@/lib/onboarding/profile";
import type { AuditRun } from "@/lib/audit/types";

const FAKE_KEY = ["test-api-key", "LEAK-CHECK-98765"].join("-");
const NO_FLAGS = {
  needs_human: false,
  identity_theft: false,
  active_lawsuit: false,
  bankruptcy: false,
  time_sensitive_deadline: false,
};

type CapturedRequest = {
  url: string;
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal };
};

function anthropicOkResponse(text: string, extra: Record<string, unknown> = {}) {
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
        stop_reason: "end_turn",
        usage: { input_tokens: 1200, output_tokens: 180 },
        ...extra,
      }),
  };
}

/** A valid II.5 JSON object for the welcome step (same shape as the
 *  one in tests/anthropic-client.test.ts). */
const VALID_WELCOME_JSON = {
  headline: "Your credit, enforced the right way",
  message:
    "Every item on your credit report must be accurate, complete, and verifiable, and federal law gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you.\n\nSetup takes about four minutes and has seven short steps. Your answers shape your plan, so the items that matter most to your goal are worked first. You can skip any step and come back later. Nothing is final until you have reviewed it, and nothing is sent anywhere without your say-so.",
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
  recap: [],
};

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

function minimalRun(): AuditRun {
  return {
    id: "run-diag",
    findings: [],
    forensicRecords: [],
    qualityGate: { passed: true, failures: [] },
    deliverables: { discrepancyRegister: [] },
  } as unknown as AuditRun;
}

describe("Diagnostic fix 2026-11-22 — no sampling parameters", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __resetAnthropicForTests();
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
  });

  it("the wizard render sends no temperature, top_p, or top_k (live: 7/7 HTTP 400)", async () => {
    const captured: CapturedRequest[] = [];
    __setAnthropicFetchForTests(async (url, init) => {
      captured.push({ url, init });
      return anthropicOkResponse(JSON.stringify(VALID_WELCOME_JSON));
    });
    const out = await renderStep(welcomeInput({ latestInput: "Buy a home" }), EMPTY_PROFILE, NO_FLAGS);
    expect(captured).toHaveLength(1);
    const body = JSON.parse(captured[0].init.body) as Record<string, unknown>;
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("top_p");
    expect(body).not.toHaveProperty("top_k");
    // Fix round 3, 2026-11-22: the first call now sends 8192,
    // not 4096 — the truncation was the model's thinking
    // consuming the output budget, not the text running long,
    // and the II.5 validator still bounds the text.
    expect(body.max_tokens).toBe(8192);
    expect(out.source).toBe("model");
  });

  it("the client never sends sampling parameters on a plain call", async () => {
    const captured: CapturedRequest[] = [];
    __setAnthropicFetchForTests(async (url, init) => {
      captured.push({ url, init });
      return anthropicOkResponse("ok");
    });
    const result = await callAnthropic({ messages: [{ role: "user", content: "hi" }], maxTokens: 64 });
    expect(result.ok).toBe(true);
    const body = JSON.parse(captured[0].init.body) as Record<string, unknown>;
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("top_p");
    expect(body).not.toHaveProperty("top_k");
  });


});

describe("Diagnostic fix 2026-11-22 — thinking blocks", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __resetAnthropicForTests();
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
  });

  it("a response with thinking blocks AND text returns the text", async () => {
    __setAnthropicFetchForTests(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          id: "msg_test",
          type: "message",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [
            { type: "thinking", thinking: "Let me think through the review." },
            { type: "text", text: "hello" },
          ],
          stop_reason: "end_turn",
          usage: { input_tokens: 1200, output_tokens: 400 },
        }),
    }));
    const result = await callAnthropic({ messages: [{ role: "user", content: "hi" }], maxTokens: 4096 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.text).toBe("hello");
  });

  it("a thinking-only response at the cap is a named no-text failure, not a silent success", async () => {
    __setAnthropicFetchForTests(async () => ({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          id: "msg_test",
          type: "message",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [{ type: "thinking", thinking: "Thinking that never finished." }],
          stop_reason: "max_tokens",
          usage: { input_tokens: 1200, output_tokens: 1024 },
        }),
    }));
    const result = await callAnthropic({ messages: [{ role: "user", content: "hi" }], maxTokens: 1024 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("invalid_response");
      expect(result.message).toContain("no text content");
    }
    const diagnostic = getAnthropicDiagnostics().at(-1);
    expect(diagnostic?.message).toContain("stop_reason max_tokens");
    expect(diagnostic?.message).toContain("thinking");
    expect(diagnostic?.message).toContain("1024 tokens");
  });
});
