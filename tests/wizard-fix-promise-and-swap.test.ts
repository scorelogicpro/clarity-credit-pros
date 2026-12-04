/**
 * Wizard fix 2026-11-21 — two defects proven live on snapshot 5b44762:
 *
 * DEFECT 1 — GOALS PROMISE-PATTERN TRIP. The live goals model output
 * matched /promise (you|that|a) (a )?(deletion|removal|score)/i and
 * was rejected, while Welcome recorded no failure. The live output
 * is not stored, so it cannot be seen whether it was a genuine
 * promise or a compliant negation ("we do not promise you a
 * deletion") — the regex matches either way, and the prompt's own
 * skeptical-client guidance invited "what is NOT promised"
 * language. Fix: the prompt now bans promise/promised/promising /
 * guarantee/guaranteed/guaranteeing outright (rail 1) and gives the
 * model compliant phrasing that uses none of those words. The
 * promise regexes themselves are unchanged — the honesty guard
 * stays as is. The diagnostic now also names the matched fragment.
 *
 * DEFECT 2 — WELCOME PASSES VALIDATION BUT NEVER SWAPS. The welcome
 * model call returned ok and passed validation (no failure entry),
 * yet the text never swapped in a 30-second watch — and Step 1's
 * swap was never observed working live, while Step 2 swapped in
 * 02:51. Cause: loadStep fired the welcome refresh at mount, while
 * the account screen was still up, so the ~9s call spanned the
 * account→core transition. Fix: the refresh now fires from a
 * display-time effect, the moment the step is on screen in the
 * core phase.
 *
 * Route behaviour is tested end to end (mocked model outputs via a
 * fake fetch + fake key marker, never the live API); the client
 * swap-in trigger is asserted against the page source, because the
 * suite runs in node with no DOM (see the DOM harness notes in the
 * fix report — a one-off jsdom run verified the live swap).
 *
 * Synthetic data only (Jordan Lee / Springfield IL).
 *
 * Run: npx vitest run tests/wizard-fix-promise-and-swap.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
  getAnthropicDiagnostics,
} from "@/lib/integrations/anthropic-client";
import { buildSystemPrompt, firstPromiseMatch, firstPromisePattern } from "@/lib/onboarding/model";
import { EMPTY_PROFILE } from "@/lib/onboarding/profile";
import type { StepRenderInput } from "@/lib/onboarding/model";

const CONSUMER = "test-wizard-fix-consumer";
const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";
const NO_FLAGS = {
  needs_human: false,
  identity_theft: false,
  active_lawsuit: false,
  bankruptcy: false,
  time_sensitive_deadline: false,
};
const ROOT = path.resolve(__dirname, "..");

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

/** A 120-word message, 2 paragraphs, first paragraph under 450
 *  characters: 60 plain words, then the given sentence words plus
 *  plain padding to 60. Valid II.5 shape on its own — only the
 *  sentence words can trip the validator. */
function buildMessage(sentenceWords: string[]): string {
  const para1 = Array.from({ length: 60 }, () => "plain").join(" ");
  const rest = Array.from({ length: 60 - sentenceWords.length }, () => "plain");
  const para2 = [...sentenceWords, ...rest].join(" ");
  return `${para1}\n\n${para2}`;
}

/** A valid II.5 JSON object for the goals step, with the given
 *  message. Base shape from tests/p1-1-optimistic-fallback.test.ts. */
function goalsJson(message: string) {
  return {
    headline: "Your goal sets the order of work",
    message,
    avatar_script:
      "Your goal decides what you look at first. A lender checks payment history and balances when you apply for a home loan. We order your plan by impact on your goal.",
    key_points: [
      "Your plan is ordered by impact on your goal",
      "Results depend on what the reports show",
      "Accurate items can lawfully stay on a report",
    ],
    next_question: "When do you need this by?",
    input_type: "single_select",
    quick_replies: ["1 to 3 months", "3 to 6 months", "6 to 12 months", "No deadline"],
    input_placeholder: "",
    action_items: [],
    first_look_line: "",
    encouragement: "A clear goal makes the plan sharper.",
    cta_label: "Lock in my goal",
    minutes_remaining: 3,
    captured_profile: {
      goal_category: "home",
      goal_summary: "Buy a home",
      target_timeline: "1_3_months",
      documents_ready: [],
      problem_types: [],
      update_preference: "unknown",
      experience_level: "unknown",
      sentiment: "neutral",
      notes_for_team: "",
    },
    flags: { ...NO_FLAGS },
  };
}

/** A valid II.5 JSON object for the welcome step (from the
 *  scratch route experiment that proved the server side works). */
const VALID_WELCOME_JSON = {
  headline: "Your credit rights, made plain and simple",
  message: `${Array.from({ length: 60 }, () => "plain").join(" ")}\n\n${Array.from({ length: 60 }, () => "plain").join(" ")}`,
  avatar_script:
    "Credit enforcement means every item on your report must be accurate, complete, and verifiable. Federal law gives you the right to dispute anything that is not.",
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
  encouragement: "You already did the hardest part by starting.",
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
  flags: { ...NO_FLAGS },
};

async function postStep(sessionId: string, stepId: string, body: Record<string, unknown>) {
  const { POST } = await import("@/app/api/onboarding/step/route");
  return POST(
    new Request("http://localhost/api/onboarding/step", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, stepId, ...body }),
    }),
  );
}

/** Drive a fresh session through welcome so currentStep is "goals". */
async function advanceToGoals() {
  const session = createSession(CONSUMER);
  session.contact.mailingFirstName = "Jordan";
  session.contact.mailingLastName = "Lee";
  const res = await postStep(session.id, "welcome", { quickReplies: ["Buy a home"], text: "" });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { currentStep: string };
  expect(body.currentStep).toBe("goals");
  return session;
}

function promptFor(stepId: StepRenderInput["stepId"]): string {
  const input: StepRenderInput = {
    stepId,
    previousResponses: {},
    latestInput: "",
    firstLook: null,
    clientName: "Jordan",
  };
  return buildSystemPrompt(input, EMPTY_PROFILE);
}

describe("Defect 1 — the prompt bans promise/guarantee wording and gives compliant phrasing", () => {
  it("the goals prompt bans the outcome words and states the compliant alternative", () => {
    const prompt = promptFor("goals");
    // Rail 1: the explicit word ban, with the compliant phrasing.
    expect(prompt).toContain(
      "never write promise, promised, promising, guarantee, guaranteed, or guaranteeing anywhere",
    );
    expect(prompt).toContain(
      "no result is certain in advance — what happens depends on what the reports show and how each company responds",
    );
    // The skeptical-client line no longer invites "what is NOT promised".
    expect(prompt).toContain("Lead with what is NOT certain in advance");
    expect(prompt).not.toContain("NOT promised");
    // The charter compliance rail no longer uses the banned word.
    expect(prompt).toContain("No outcome is assured in advance");
    expect(prompt).not.toContain("No guarantee of deletion");
    // The hard-rails closing line no longer invites a guarantee.
    expect(prompt).toContain("If a client pushes for a certain outcome");
    expect(prompt).not.toContain("pushes for a guarantee");
  });

  it("the process prompt states the honesty rule without the banned words", () => {
    const prompt = promptFor("process");
    expect(prompt).toContain("no specific deletion or score can be assured in advance");
    expect(prompt).not.toContain("promise a specific deletion");
  });
});

describe("Defect 1 — promise-worded goals output is rejected, compliant output passes", () => {
  let fetchCalls = 0;

  beforeEach(() => {
    __clearStoreForTests();
    __resetAnthropicForTests();
    delete process.env.ANTHROPIC_API_KEY;
    fetchCalls = 0;
  });

  afterEach(() => {
    __resetAnthropicForTests();
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("a goals message that promises a deletion is rejected and the diagnostic names the fragment", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () => {
      fetchCalls += 1;
      return anthropicOkResponse(JSON.stringify(goalsJson(buildMessage(["We", "promise", "you", "a", "deletion."]))));
    });
    const session = await advanceToGoals();
    const res = await postStep(session.id, "goals", { modelRefresh: true });
    const body = (await res.json()) as {
      rendered: { source: string };
      modelCallsAttempted: number;
    };
    expect(res.status).toBe(200);
    expect(body.rendered.source).toBe("static-fallback");
    expect(body.modelCallsAttempted).toBe(0);
    expect(fetchCalls).toBe(1);
    const diagnostics = getAnthropicDiagnostics();
    expect(diagnostics.some((d) => d.message.includes('message matches promise pattern /promise (you|that|a) (a )?(deletion|removal|score)/i ("promise you a deletion")'))).toBe(true);
  });

  it("a goals message that guarantees a score is rejected and the diagnostic names the fragment", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () => {
      fetchCalls += 1;
      return anthropicOkResponse(JSON.stringify(goalsJson(buildMessage(["We", "guarantee", "a", "higher", "score."]))));
    });
    const session = await advanceToGoals();
    const res = await postStep(session.id, "goals", { modelRefresh: true });
    const body = (await res.json()) as {
      rendered: { source: string };
      modelCallsAttempted: number;
    };
    expect(res.status).toBe(200);
    expect(body.rendered.source).toBe("static-fallback");
    expect(body.modelCallsAttempted).toBe(0);
    const diagnostics = getAnthropicDiagnostics();
    expect(diagnostics.some((d) => d.message.includes('message matches promise pattern /guarantee[sd]?/i ("guarantee")'))).toBe(true);
  });

  it("a compliant NEGATION is also rejected — the regex cannot tell it from a promise, which is why the prompt bans the words", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () => {
      fetchCalls += 1;
      return anthropicOkResponse(
        JSON.stringify(goalsJson(buildMessage(["We", "do", "not", "promise", "you", "a", "deletion."]))),
      );
    });
    const session = await advanceToGoals();
    const res = await postStep(session.id, "goals", { modelRefresh: true });
    const body = (await res.json()) as {
      rendered: { source: string };
    };
    expect(res.status).toBe(200);
    expect(body.rendered.source).toBe("static-fallback");
    const diagnostics = getAnthropicDiagnostics();
    expect(diagnostics.some((d) => d.message.includes('("promise you a deletion")'))).toBe(true);
  });

  it("a prompt-conformant goals message (no promise words, compliant 'no outcome is assured' phrasing) passes", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    const compliant = "No result is certain in advance — what happens depends on what the reports show and how each company responds.".split(" ");
    __setAnthropicFetchForTests(async () => {
      fetchCalls += 1;
      return anthropicOkResponse(JSON.stringify(goalsJson(buildMessage(compliant))));
    });
    const session = await advanceToGoals();
    const res = await postStep(session.id, "goals", { modelRefresh: true });
    const body = (await res.json()) as {
      rendered: { source: string; message: string };
      modelCallsAttempted: number;
    };
    expect(res.status).toBe(200);
    expect(body.rendered.source).toBe("model");
    expect(body.modelCallsAttempted).toBe(1);
    expect(fetchCalls).toBe(1);
    expect(body.rendered.message).toContain("No result is certain in advance");
    expect(getAnthropicDiagnostics()).toHaveLength(0);
  });
});

describe("Defect 1 — the matched-fragment diagnostic", () => {
  it("firstPromiseMatch returns the pattern and the short matched substring", () => {
    const match = firstPromiseMatch("We promise you a deletion if the bureau agrees.");
    expect(match).toEqual({
      pattern: "promise (you|that|a) (a )?(deletion|removal|score)",
      fragment: "promise you a deletion",
    });
    expect(firstPromiseMatch("Nothing risky here.")).toBeNull();
    // firstPromisePattern stays compatible (pattern only).
    expect(firstPromisePattern("We guarantee a higher score.")).toBe("guarantee[sd]?");
    expect(firstPromisePattern("Nothing risky here.")).toBeNull();
  });

  it("a long points-pattern match is capped at 80 characters plus an ellipsis", () => {
    const words = ["10", "points", ...Array.from({ length: 38 }, () => "plain"), "increase"];
    const match = firstPromiseMatch(words.join(" "));
    expect(match).not.toBeNull();
    expect(match!.pattern).toBe("\\b\\d+\\s*points?\\b.*\\b(increase|gain|improve)");
    expect(match!.fragment.startsWith("10 points plain plain")).toBe(true);
    expect(match!.fragment.length).toBe(81);
    expect(match!.fragment.endsWith("…")).toBe(true);
  });

  it("the route diagnostic caps the long points-pattern fragment the same way", async () => {
    __clearStoreForTests();
    __resetAnthropicForTests();
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    try {
      const words = ["10", "points", ...Array.from({ length: 38 }, () => "plain"), "increase"];
      __setAnthropicFetchForTests(async () =>
        anthropicOkResponse(JSON.stringify(goalsJson(buildMessage(words)))),
      );
      const session = await advanceToGoals();
      const res = await postStep(session.id, "goals", { modelRefresh: true });
      const body = (await res.json()) as { rendered: { source: string } };
      expect(res.status).toBe(200);
      expect(body.rendered.source).toBe("static-fallback");
      const diagnostics = getAnthropicDiagnostics();
      expect(diagnostics.length).toBe(1);
      const m = diagnostics[0].message.match(/matches promise pattern \/[^/]+\/i \("([^"]*)"\)/);
      expect(m).not.toBeNull();
      expect(m![1].startsWith("10 points plain plain")).toBe(true);
      expect(m![1].length).toBe(81);
      expect(m![1].endsWith("…")).toBe(true);
    } finally {
      __resetAnthropicForTests();
      delete process.env.ANTHROPIC_API_KEY;
    }
  });
});

describe("Defect 2 — a welcome model response that passes validation reaches the rendered text", () => {
  beforeEach(() => {
    __clearStoreForTests();
    __resetAnthropicForTests();
    delete process.env.ANTHROPIC_API_KEY;
  });

  afterEach(() => {
    __resetAnthropicForTests();
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("welcome modelRefresh on a fresh session returns the model render (source model, model text)", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    let fetchCalls = 0;
    __setAnthropicFetchForTests(async () => {
      fetchCalls += 1;
      return anthropicOkResponse(JSON.stringify(VALID_WELCOME_JSON));
    });
    const session = createSession(CONSUMER);
    const res = await postStep(session.id, "welcome", { modelRefresh: true });
    const body = (await res.json()) as {
      currentStep: string;
      rendered: { source: string; headline: string; message: string };
      modelCallsAttempted: number;
      modelRefresh: boolean;
    };
    expect(res.status).toBe(200);
    expect(body.modelRefresh).toBe(true);
    expect(body.currentStep).toBe("welcome");
    expect(body.rendered.source).toBe("model");
    expect(body.rendered.headline).toBe("Your credit rights, made plain and simple");
    expect(body.rendered.message).toBe(VALID_WELCOME_JSON.message);
    expect(body.modelCallsAttempted).toBe(1);
    expect(fetchCalls).toBe(1);
    // No failure recorded for welcome — the live defect was the
    // swap never landing, not a validation failure.
    expect(getAnthropicDiagnostics()).toHaveLength(0);
  });

  it("the page fires the refresh from the display-time effect, not from loadStep at mount", () => {
    const page = fs.readFileSync(path.join(ROOT, "app/onboarding/page.tsx"), "utf8");
    // The effect runs only once the step is on screen in the core
    // phase, and only once per step per page session.
    expect(page).toContain('if (phase !== "core" || !sessionId || !rendered) return;');
    expect(page).toContain("void refreshModelRender(sessionId, step)");
    // loadStep no longer fires the refresh: at mount it runs while
    // the account screen is still up, and the welcome swap never
    // landed live from a mount-time refresh.
    expect(page).not.toContain("void refreshModelRender(id, stepId)");
  });
});
