/**
 * Documents step "Got it" failure — live bug 2026-11-20 ~16:04 CST.
 *
 * On the live wizard, answering the Documents step with "None yet"
 * and clicking "Got it" did not advance and showed the raw error
 * `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`, and the
 * buttons stayed stuck. Skipping the same step worked. The raw error
 * is what the client shows when POST /api/onboarding/step answers
 * with an HTML page (a 500) instead of JSON and the client's
 * unconditional res.json() chokes on it.
 *
 * These tests drive the real route handler for the documents step
 * with the exact live answer ("None yet", multi_select, empty text),
 * then extend toward the live conditions (model call throwing /
 * answering garbage / answering invalid JSON, a ready First Look
 * payload, a real first name) to pin down which layer throws.
 *
 * Synthetic data only (Jordan Lee / Springfield IL). No real key:
 * the fake key is a marker string, never a credential.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { __resetAnthropicForTests, __setAnthropicFetchForTests } from "@/lib/integrations/anthropic-client";
import { renderStep, firstLookLine, type FirstLookPayload } from "@/lib/onboarding/model";
import { EMPTY_PROFILE } from "@/lib/onboarding/profile";
import { EMPTY_FLAGS } from "@/lib/onboarding/flags";

const CONSUMER = "test-gotit-consumer";
const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";
const NO_FLAGS = { ...EMPTY_FLAGS };
const ROOT = path.resolve(__dirname, "..");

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

/** Drive a fresh session through welcome + goals so currentStep is "documents". */
async function advanceToDocuments() {
  const session = createSession(CONSUMER);
  session.contact.mailingFirstName = "Jordan";
  session.contact.mailingLastName = "Lee";
  let res = await postStep(session.id, "welcome", { quickReplies: ["Buy a home"], text: "" });
  expect(res.status).toBe(200);
  res = await postStep(session.id, "goals", { quickReplies: ["1 to 3 months"], text: "" });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { currentStep: string };
  expect(body.currentStep).toBe("documents");
  return session;
}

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
      }),
  };
}

describe("Documents step — 'None yet' + 'Got it' (live bug 2026-11-20)", () => {
  beforeEach(() => {
    __clearStoreForTests();
    __resetAnthropicForTests();
    delete process.env.ANTHROPIC_API_KEY;
  });

  afterEach(() => {
    __resetAnthropicForTests();
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("the documents 'None yet' submit succeeds end to end and advances to process", async () => {
    const session = await advanceToDocuments();
    const res = await postStep(session.id, "documents", { quickReplies: ["None yet"], text: "" });
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    const body = (await res.json()) as { currentStep: string; rendered: { cta_label: string } };
    expect(res.status).toBe(200);
    expect(body.currentStep).toBe("process");
    expect(body.rendered.cta_label).toBe("Next");
  });

  it("skipping the documents step also succeeds (the live control case)", async () => {
    const session = await advanceToDocuments();
    const res = await postStep(session.id, "documents", { quickReplies: [], text: "", skipped: true });
    const body = (await res.json()) as { currentStep: string };
    expect(res.status).toBe(200);
    expect(body.currentStep).toBe("process");
  });

  it("a ready First Look payload does not break the documents submit", async () => {
    const session = await advanceToDocuments();
    const payload: FirstLookPayload = {
      reports_received: ["Experian", "Equifax", "TransUnion"],
      reports_missing: [],
      accounts_found: 5,
      negative_items_found: 2,
      items_to_investigate: 2,
      cross_bureau_compared: true,
      report_dates: { Experian: "2026-11-01" },
      examples: [{ account: "Jordan Bank, ending 1234", plain: "The balance looks different on two reports." }],
    };
    session.firstLook = { status: "ready", payload };
    const res = await postStep(session.id, "documents", { quickReplies: ["None yet"], text: "" });
    const body = (await res.json()) as { currentStep: string };
    expect(res.status).toBe(200);
    expect(body.currentStep).toBe("process");
  });

  it("a model call that throws at the network level falls back instead of 500ing the route", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () => {
      throw new Error("network down");
    });
    const session = await advanceToDocuments();
    const res = await postStep(session.id, "documents", { quickReplies: ["None yet"], text: "" });
    const body = (await res.json()) as { currentStep: string; rendered: { source: string } };
    expect(res.status).toBe(200);
    expect(body.currentStep).toBe("process");
    expect(body.rendered.source).toBe("static-fallback");
  });

  it("a model call that answers non-JSON falls back instead of 500ing the route", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () => anthropicOkResponse("this is prose, not JSON"));
    const session = await advanceToDocuments();
    const res = await postStep(session.id, "documents", { quickReplies: ["None yet"], text: "" });
    const body = (await res.json()) as { currentStep: string; rendered: { source: string } };
    expect(res.status).toBe(200);
    expect(body.currentStep).toBe("process");
    expect(body.rendered.source).toBe("static-fallback");
  });

  it("a model call that answers valid JSON failing II.5 validation falls back instead of 500ing", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () =>
      anthropicOkResponse(
        JSON.stringify({
          headline: "Too short",
          message: "Short.",
          avatar_script: "Short.",
          key_points: ["One"],
          next_question: "Which?",
          input_type: "multi_select",
          quick_replies: ["Photo ID", "Proof of address", "None yet"],
          input_placeholder: "",
          action_items: [],
          encouragement: "Good.",
          cta_label: "Next",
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
        }),
      ),
    );
    const session = await advanceToDocuments();
    const res = await postStep(session.id, "documents", { quickReplies: ["None yet"], text: "" });
    const body = (await res.json()) as { currentStep: string; rendered: { source: string } };
    expect(res.status).toBe(200);
    expect(body.currentStep).toBe("process");
    expect(body.rendered.source).toBe("static-fallback");
  });

describe("Wizard stays usable after a failed submit (live bug 2026-11-20)", () => {
  const page = fs.readFileSync(path.join(ROOT, "app/onboarding/page.tsx"), "utf8");

  it("no button is ever disabled by the error state — only by loading", () => {
    expect(page).not.toMatch(/disabled=\{[^}]*\berror\b[^}]*\}/);
  });

  it("Got it / Back / Skip on the core steps are gated only by loading", () => {
    // The CTA renders for multi_select/text steps, and — since the
    // documents question was removed (owner instruction 2026-11-20)
    // — for the no-question documents step in its own branch below
    // the question block; Back + Skip live in the navigation block.
    const cta = page.slice(page.indexOf('(rendered.input_type === "multi_select"'));
    expect(cta.slice(0, cta.indexOf("rendered.encouragement"))).toContain("disabled={loading}");
    const noQuestionCta = page.slice(page.indexOf("{/* No-question step (documents"));
    expect(noQuestionCta.slice(0, noQuestionCta.indexOf("rendered.encouragement"))).toContain("disabled={loading}");
    const nav = page.slice(page.indexOf("Navigation: Back and Skip"));
    const navBlock = nav.slice(0, nav.indexOf('{step === "complete"'));
    expect(navBlock.match(/disabled=\{loading\}/g)?.length).toBe(2);
  });

  it("submitStep, loadStep and goBack all reset loading in a finally, so a failed submit re-enables the buttons", () => {
    const slice = (from: string, to: string) => page.slice(page.indexOf(from), page.indexOf(to));
    const loadStep = slice("const loadStep = useCallback(", "const submitStep = useCallback(");
    const submitStep = slice("const submitStep = useCallback(", "const goBack = useCallback(");
    const goBack = slice("const goBack = useCallback(", "const stepIndex = STEP_ORDER.indexOf(step)");
    for (const [name, body] of [
      ["loadStep", loadStep],
      ["submitStep", submitStep],
      ["goBack", goBack],
    ] as const) {
      expect(body, `${name} resets loading in a finally`).toMatch(/} finally \{\s+setLoading\(false\);/);
    }
  });
});

  it("firstLookLine tolerates a malformed stored payload instead of throwing into the route", async () => {
    // A First Look payload read back from storage must never take the
    // whole step render down: missing arrays degrade to no line.
    const malformed = {
      reports_received: ["Experian"],
      reports_missing: undefined,
      accounts_found: 3,
      negative_items_found: 0,
      items_to_investigate: 0,
      cross_bureau_compared: false,
      report_dates: {},
      examples: undefined,
    } as unknown as FirstLookPayload;
    expect(() => firstLookLine(malformed)).not.toThrow();
    expect(firstLookLine(malformed)).toBe("");
    const out = await renderStep(
      { stepId: "documents", previousResponses: {}, latestInput: "", quickReplies: ["None yet"], firstLook: malformed },
      { ...EMPTY_PROFILE },
      { ...NO_FLAGS },
    );
    expect(out.source).toBe("static-fallback");
  });
});
