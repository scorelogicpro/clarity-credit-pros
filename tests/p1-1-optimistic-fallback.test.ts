/**
 * P1-1 — wizard model-call waste (F-1/F-2): optimistic fallback.
 *
 * Before: every step advance was synchronously gated on one model
 * call (~9.4s live), ~40% of which failed II.5 validation and fell
 * back to static text anyway.
 *
 * After: a submit renders the answered step from the static fallback
 * and advances at once — no model call on the advance path. The
 * step's one model call happens at display time, via
 * POST { modelRefresh: true }, after the static fallback is already
 * on screen; the wizard swaps the model render in when it validates
 * and keeps the static text otherwise. The call itself is unchanged
 * (same model, 30s timeout, 4096-token cap, II.5 validation) — it
 * moved, it was not skipped.
 *
 * Route behaviour is tested end to end (mocked model outputs via a
 * fake fetch + fake key marker, never the live API); the client
 * swap-in guard is asserted against the page source, because the
 * suite runs in node with no DOM.
 *
 * Synthetic data only (Jordan Lee / Springfield IL).
 *
 * Run: npx vitest run tests/p1-1-optimistic-fallback.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";

const CONSUMER = "test-p1-1-optimistic-consumer";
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

/** A valid II.5 JSON object for the goals step: 120-word message,
 *  2 paragraphs, first paragraph under 450 characters. */
const VALID_GOALS_JSON = {
  headline: "Your goal sets the order of work",
  message: `${Array.from({ length: 60 }, () => "plain").join(" ")}\n\n${Array.from({ length: 60 }, () => "plain").join(" ")}`,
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

/** A model answer that fails II.5 validation: 200-word message. */
const INVALID_GOALS_JSON = {
  ...VALID_GOALS_JSON,
  message: Array.from({ length: 200 }, () => "plain").join(" "),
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

async function getStep(sessionId: string, stepId: string) {
  const { GET } = await import("@/app/api/onboarding/step/route");
  return GET(new Request(`http://localhost/api/onboarding/step?sessionId=${sessionId}&stepId=${stepId}`));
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

describe("P1-1 — the advance is no longer gated on the model call", () => {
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

  it("a submit returns the static fallback and makes no model call, even with a valid model answer waiting", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () => {
      fetchCalls += 1;
      return anthropicOkResponse(JSON.stringify(VALID_GOALS_JSON));
    });
    const session = createSession(CONSUMER);
    const res = await postStep(session.id, "welcome", { quickReplies: ["Buy a home"], text: "" });
    const body = (await res.json()) as {
      currentStep: string;
      rendered: { source: string };
      modelCallsAttempted: number;
    };
    expect(res.status).toBe(200);
    expect(body.currentStep).toBe("goals");
    expect(body.rendered.source).toBe("static-fallback");
    expect(body.modelCallsAttempted).toBe(0);
    expect(fetchCalls).toBe(0);
  });

  it("a submit still advances when the model answer would have failed II.5 validation", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () => {
      fetchCalls += 1;
      return anthropicOkResponse(JSON.stringify(INVALID_GOALS_JSON));
    });
    const session = await advanceToGoals();
    const res = await postStep(session.id, "goals", { quickReplies: ["1 to 3 months"], text: "" });
    const body = (await res.json()) as {
      currentStep: string;
      rendered: { source: string };
      modelCallsAttempted: number;
    };
    expect(res.status).toBe(200);
    expect(body.currentStep).toBe("documents");
    expect(body.rendered.source).toBe("static-fallback");
    expect(body.modelCallsAttempted).toBe(0);
    expect(fetchCalls).toBe(0);
  });

  it("modelRefresh returns the validated model render and counts the one call", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () => {
      fetchCalls += 1;
      return anthropicOkResponse(JSON.stringify(VALID_GOALS_JSON));
    });
    const session = await advanceToGoals();
    const res = await postStep(session.id, "goals", { modelRefresh: true });
    const body = (await res.json()) as {
      currentStep: string;
      rendered: { source: string; headline: string; message: string };
      modelCallsAttempted: number;
      modelRefresh: boolean;
    };
    expect(res.status).toBe(200);
    expect(body.modelRefresh).toBe(true);
    expect(body.currentStep).toBe("goals");
    expect(body.rendered.source).toBe("model");
    expect(body.rendered.headline).toBe("Your goal sets the order of work");
    expect(body.modelCallsAttempted).toBe(1);
    expect(fetchCalls).toBe(1);
  });

  it("modelRefresh falls back to static when the model answer fails II.5 validation", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () => {
      fetchCalls += 1;
      return anthropicOkResponse(JSON.stringify(INVALID_GOALS_JSON));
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
  });

  it("modelRefresh on a step not yet reached is a 400", async () => {
    const session = createSession(CONSUMER);
    const res = await postStep(session.id, "process", { modelRefresh: true });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/has not been reached yet/);
  });

  it("modelRefresh for an answered step caches the model render for back navigation", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () => anthropicOkResponse(JSON.stringify(VALID_GOALS_JSON)));
    const session = await advanceToGoals();
    // Answer goals (static render is cached by the submit) ...
    const submit = await postStep(session.id, "goals", { quickReplies: ["1 to 3 months"], text: "" });
    expect(submit.status).toBe(200);
    // ... then refresh the answered step: the model render is cached.
    const refresh = await postStep(session.id, "goals", { modelRefresh: true });
    const refreshBody = (await refresh.json()) as { rendered: { source: string } };
    expect(refreshBody.rendered.source).toBe("model");
    // Back navigation reads the cached model render, not the static one.
    const back = await getStep(session.id, "goals");
    expect(back.status).toBe(200);
    const backBody = (await back.json()) as { rendered: { source: string } };
    expect(backBody.rendered.source).toBe("model");
  });
});

describe("P1-1 — the wizard swaps the model render in only while still on the step", () => {
  it("a display-time effect fires a background model refresh after the static render, guarded on the current step", () => {
    const page = fs.readFileSync(path.join(ROOT, "app/onboarding/page.tsx"), "utf8");
    // The refresh is a background POST that never blocks the advance.
    expect(page).toContain("modelRefresh: true");
    // Wizard fix 2026-11-21: the refresh fires when the step is on
    // screen in the core phase — not from loadStep, which at mount
    // fires the welcome refresh while the account screen is still
    // up and the swap never landed on Step 1 live.
    expect(page).toContain('if (phase !== "core" || !sessionId || !rendered) return;');
    expect(page).toContain("void refreshModelRender(sessionId, step)");
    expect(page).not.toContain("void refreshModelRender(id, stepId)");
    // The swap-in happens only for a validated model render, and
    // only while the consumer is still on that step.
    expect(page).toContain('data.rendered?.source === "model"');
    expect(page).toContain("stepRef.current === stepId");
    // A failed refresh keeps the static fallback on screen.
    expect(page).toContain("Keep the static fallback already on screen.");
    // One refresh per step per page session; an edited earlier answer
    // clears the later steps so they refresh fresh downstream.
    expect(page).toContain("refreshedStepsRef.current.has(step)");
    expect(page).toContain("refreshedStepsRef.current.delete(later)");
  });

  it("the submit path never calls the model (the advance is static by construction)", () => {
    const route = fs.readFileSync(path.join(ROOT, "app/api/onboarding/step/route.ts"), "utf8");
    expect(route).toContain("allowModelCall: false");
    expect(route).toContain("modelRefresh === true");
  });
});
