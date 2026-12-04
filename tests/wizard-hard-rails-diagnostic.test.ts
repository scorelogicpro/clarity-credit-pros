/**
 * Wizard diagnosis 2026-11-21 — the II.5 diagnostic must name the
 * failing hard-rail check.
 *
 * Live evidence: browser walks 2026-11-21 04:13 and 15:06 CST, and
 * /api/status lastFailures — the Welcome and Goals model calls were
 * rejected with "no structural problem found — see hard rails".
 * The word-count miss (178 words vs the 170 cap) was already fixed
 * by the ~140-word prompt aim, but the rejection persisted, which
 * proved the diagnostic itself was blind: buildModelOutput rejects
 * on 19+ hard rails, and describeModelOutputProblems only named
 * about half of them. A rejection on any unnamed rail surfaced as
 * the bare "see hard rails" with no clue which check fired.
 *
 * This round extends the diagnostic to name every hard rail
 * (wrong-type fields, the no-question/question branches, promise
 * patterns by regex source, message paragraph count, key_point and
 * encouragement word caps, cta word cap, missing/non-string profile
 * fields and enum arrays), without changing any validation verdict:
 * the same outputs are accepted and rejected as before — a failure
 * just says why. It also fixes the one prompt/validator
 * contradiction the cause hunt found: STEP 0 listed the experience
 * value as "burned_by_past_company" while the schema, the enum and
 * the validator all say "burned_before".
 *
 * The live cause itself is NOT identified here: the live model
 * output is not stored (by design — diagnostics carry structural
 * facts only), and no code-side contradiction explains both live
 * rejections. The next live walk will read the NAMED reason from
 * /api/status instead of "see hard rails". Prime suspects the
 * diagnostic can now confirm or rule out: an encouragement of 18+
 * words, a key_point of 14+ words, a promise-pattern match (notably
 * "your score will" in a goals message about a home purchase, or a
 * "guarantee" in a negation), a 4-paragraph message, or more than 3
 * action items.
 *
 * Mocked model outputs only (fake fetch + fake key marker, never the
 * live API, never a real key). Synthetic data only.
 *
 * Run: npx vitest run tests/wizard-hard-rails-diagnostic.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  attemptModelCall,
  buildSystemPrompt,
  type StepRenderInput,
} from "@/lib/onboarding/model";
import { EMPTY_PROFILE } from "@/lib/onboarding/profile";
import { wordCount, type StepId } from "@/lib/onboarding/steps";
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

/** A valid II.5 JSON object for the welcome step. */
function validWelcome(): Record<string, unknown> {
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

/** A valid II.5 JSON object for the documents step (input_type none). */
function validDocuments(): Record<string, unknown> {
  const json = validWelcome();
  json.headline = "Your reports, license, and a bill open your file";
  json.next_question = "";
  json.input_type = "none";
  // Chain fix round 2: the documents step allows exactly the three
  // upload actions (its objective IS the uploads; the OUTPUT schema
  // allows "0 to 3" and the old exact-0 playbook contradicted it,
  // which is what failed live on 2026-11-21).
  json.action_items = [
    "Upload your credit reports",
    "Upload your photo ID",
    "Upload proof of address",
  ];
  json.quick_replies = [];
  json.cta_label = "Next";
  json.minutes_remaining = 3;
  return json;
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

/** The diagnostic reason must name a check — never the bare fallback. */
function expectNamed(diagnostic: string, fragment: string): void {
  expect(diagnostic).toContain(fragment);
  expect(diagnostic).not.toContain("no structural problem found");
}

describe("Wizard diagnosis 2026-11-21 — every II.5 hard rail is named", () => {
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

  it("a valid welcome output is accepted and records no diagnostic", async () => {
    const { accepted, diagnostic } = await runAttempt(validWelcome());
    expect(accepted).toBe(true);
    expect(diagnostic).toBe("");
  });

  it("an encouragement of 18+ words is rejected and named", async () => {
    const json = validWelcome();
    json.encouragement =
      "You have already taken the hardest step by starting today, and now your plan will take shape around the goal you chose.";
    const w = (json.encouragement as string).split(/\s+/).filter(Boolean).length;
    expect(w).toBeGreaterThanOrEqual(18);
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, `encouragement is ${w} words (allowed under 18)`);
  });

  it("a key_point of 14+ words is rejected and named", async () => {
    const json = validWelcome();
    const longPoint =
      "Every item on your report must be accurate, complete, and verifiable before any dispute moves forward";
    expect(wordCount(longPoint)).toBeGreaterThanOrEqual(14);
    json.key_points = [
      "Every item must be accurate and verifiable",
      longPoint,
      "Setup takes about four minutes",
    ];
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, `a key_point is ${wordCount(longPoint)} words (allowed under 14)`);
  });

  it("a message of more than 3 paragraphs is rejected and named", async () => {
    const json = validWelcome();
    json.message = messageOf(160, 4);
    expect(wordCount(json.message as string)).toBe(160);
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "message has 4 paragraphs (allowed at most 3)");
  });

  it("a next_question that does not end with '?' is rejected and named", async () => {
    const json = validWelcome();
    json.next_question = "What is the main thing better credit does for you";
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "next_question does not end with '?'");
  });

  it("more than 3 action items are rejected and named", async () => {
    const json = validWelcome();
    json.action_items = [
      "Upload your reports",
      "Add your photo ID",
      "Add a utility bill",
      "Check your mailbox",
    ];
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "action_items has 4 items (allowed at most 3)");
  });

  it("a promise pattern in the message is rejected and named by pattern", async () => {
    const json = validWelcome();
    // The "your score will" pattern fires on a plain statement about
    // underwriting — the likeliest live suspect for the goals step.
    const promiseSentence =
      "Your score will be checked by the lender when you apply for a home loan.";
    json.message = `${promiseSentence} ${words(45)}\n\n${words(80)}`;
    expect(wordCount(json.message as string)).toBe(140);
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "message matches promise pattern /your score will/i");
  });

  it("a promise pattern in a key_point is rejected and named by pattern", async () => {
    const json = validWelcome();
    json.key_points = [
      "Every item must be accurate and verifiable",
      "Your score will rise once errors are removed",
      "Setup takes about four minutes",
    ];
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "a key_point matches promise pattern /your score will/i");
  });

  it("a promise pattern in the input_placeholder is rejected and named by pattern", async () => {
    const json = validWelcome();
    json.input_placeholder = "We will remove it for you";
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(
      diagnostic,
      "input_placeholder matches promise pattern /we (can|will) (delete|remove) (it|this|that)/i",
    );
  });

  it("a wrong-type key_points field is rejected and named", async () => {
    const json = validWelcome();
    json.key_points = "Every item must be accurate and verifiable";
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "key_points is not an array of strings");
  });

  it("a wrong-type headline field is rejected and named", async () => {
    const json = validWelcome();
    json.headline = 42;
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "headline is not a string");
  });

  it("a wrong-type captured_profile is rejected and named", async () => {
    const json = validWelcome();
    json.captured_profile = "unknown";
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "captured_profile is not an object");
  });

  it("a wrong-type flags field is rejected and named", async () => {
    const json = validWelcome();
    json.flags = "none";
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "flags is not an object");
  });

  it("a missing goal_summary is rejected and named", async () => {
    const json = validWelcome();
    delete (json.captured_profile as Record<string, unknown>).goal_summary;
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "goal_summary is missing");
  });

  it("a non-string notes_for_team is rejected and named", async () => {
    const json = validWelcome();
    (json.captured_profile as Record<string, unknown>).notes_for_team = 42;
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "notes_for_team is not a string");
  });

  it("a missing goal_category is rejected and named", async () => {
    const json = validWelcome();
    delete (json.captured_profile as Record<string, unknown>).goal_category;
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "goal_category is missing");
  });

  it("a non-array documents_ready is rejected and named", async () => {
    const json = validWelcome();
    (json.captured_profile as Record<string, unknown>).documents_ready = "photo_id";
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "documents_ready is not an array of allowed values");
  });

  it("a valid documents output (input_type none) is accepted", async () => {
    const { accepted, diagnostic } = await runAttempt(validDocuments(), "documents");
    expect(accepted).toBe(true);
    expect(diagnostic).toBe("");
  });

  it("a question on a no-question step is rejected and named", async () => {
    const json = validDocuments();
    json.next_question = "Do you have your reports ready?";
    const { accepted, diagnostic } = await runAttempt(json, "documents");
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "next_question is not empty for input_type none");
  });

  it("action items other than the three upload actions on the documents step are rejected and named", async () => {
    const json = validDocuments();
    json.action_items = ["Upload your reports"];
    const { accepted, diagnostic } = await runAttempt(json, "documents");
    expect(accepted).toBe(false);
    expectNamed(
      diagnostic,
      "action_items has 1 items (playbook expects 3 for input_type none)",
    );
  });

  it("a cta_label of more than 4 words is rejected and named", async () => {
    const json = validWelcome();
    json.cta_label = "Start my plan right now today";
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(false);
    expectNamed(diagnostic, "cta_label is 6 words (allowed at most 4)");
  });

  it("STEP 0 uses the validator's experience value burned_before, not burned_by_past_company", () => {
    const system = buildSystemPrompt(stepInput("welcome"), EMPTY_PROFILE);
    expect(system).toContain("burned_before");
    expect(system).not.toContain("burned_by_past_company");
  });

  it("an output with experience_level burned_before is accepted", async () => {
    const json = validWelcome();
    (json.captured_profile as Record<string, unknown>).experience_level = "burned_before";
    const { accepted, diagnostic } = await runAttempt(json);
    expect(accepted).toBe(true);
    expect(diagnostic).toBe("");
  });
});
