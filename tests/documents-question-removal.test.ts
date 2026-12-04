/**
 * Documents-step question removal — owner instruction 2026-11-20.
 *
 * On the wizard's Documents step, the question "Which of these do you
 * have ready right now?" (with quick replies "Photo ID", "Proof of
 * address", "Credit reports", "Letters I received", "None yet") sat
 * below the driver's license and utility bill upload boxes and is not
 * relevant anymore. It was removed completely: the step asks nothing,
 * and "Got it" advances with no answer selected.
 *
 * Coverage here:
 * - the step definition and the II.4 prompt carry no question and no
 *   removed quick replies, and the rendered step contains none of them;
 * - an empty "Got it" submit advances the step (200 + process);
 * - the model path still renders the no-question step (the II.5
 *   "none" branch was generalized from complete-only) — exercised
 *   via the display-time modelRefresh (P1-1: the submit no longer
 *   calls the model);
 * - the Command Center's "identity documents missing" state reads
 *   actual uploads now, not only the removed self-report;
 * - the wizard page's no-question CTA is keyed on the documents step,
 *   so a crisis render (also input_type "none") gains no advance button.
 *
 * Synthetic data only (Jordan Lee / Springfield IL). No real key:
 * the fake key is a marker string, never a credential.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { STEP_DEFINITIONS } from "@/lib/onboarding/steps";
import { renderStep } from "@/lib/onboarding/model";
import { EMPTY_PROFILE } from "@/lib/onboarding/profile";
import { EMPTY_FLAGS } from "@/lib/onboarding/flags";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { __resetAnthropicForTests, __setAnthropicFetchForTests } from "@/lib/integrations/anthropic-client";
import { clearAudits } from "@/lib/audit/store";
import { clearDocumentsStore } from "@/lib/documents/store";
import { clearFreezeStore } from "@/lib/freeze/store";
import { clearCommandCenterStore } from "@/lib/command-center/store";
import { assembleInput, registerSession } from "@/lib/command-center/assemble";
import { selectNextAction } from "@/lib/command-center/orchestrator";

const CONSUMER = "test-question-removal-consumer";
const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";
const NO_FLAGS = { ...EMPTY_FLAGS };
const ROOT = path.resolve(__dirname, "..");
const REMOVED_QUESTION = "Which of these do you have ready right now?";
const REMOVED_REPLIES = ["Photo ID", "Proof of address", "Credit reports", "Letters I received", "None yet"];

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

/** A completed session with all reports in hand (mirrors the session5 exit-test-28 helper). */
function freshCompletedSession(consumerId: string) {
  const session = createSession(consumerId);
  session.profile = {
    ...session.profile,
    goal_category: "home",
    goal_summary: "Buy a home",
    target_timeline: "1_3_months",
    documents_ready: [],
    problem_types: ["late_payments", "collections"],
    update_preference: "text",
    experience_level: "first_timer",
    sentiment: "motivated",
    notes_for_team: "",
  };
  session.uploadSlots = session.uploadSlots.map((slot) => ({
    ...slot,
    status: "uploaded",
    fileName: `FX-01-${slot.bureau}.pdf`,
    reportDate: "2026-10-01",
    pageCount: 4,
  }));
  session.currentStep = "complete";
  session.completed = true;
  registerSession(consumerId, session.id);
  return session;
}

describe("Documents step — the question is gone (owner instruction 2026-11-20)", () => {
  beforeEach(() => {
    __clearStoreForTests();
    __resetAnthropicForTests();
    delete process.env.ANTHROPIC_API_KEY;
  });

  afterEach(() => {
    __resetAnthropicForTests();
    delete process.env.ANTHROPIC_API_KEY;
  });

  it("the step definition asks nothing and offers no quick replies", () => {
    const def = STEP_DEFINITIONS.documents;
    expect(def.nextQuestion).toBe("");
    expect(def.inputType).toBe("none");
    expect(def.quickReplies).toEqual([]);
    expect(def.ctaLabel).toBe("Next");
    expect(def.minutesRemaining).toBe(3);
    for (const reply of REMOVED_REPLIES) {
      expect(def.quickReplies).not.toContain(reply);
    }
  });

  it("the removed question appears nowhere in the step definition or the II.4 prompt", () => {
    for (const file of ["lib/onboarding/steps.ts", "lib/onboarding/model.ts"]) {
      const source = fs.readFileSync(path.join(ROOT, file), "utf8");
      expect(source).not.toContain(REMOVED_QUESTION);
    }
  });

  it("the rendered documents step contains no question and none of the removed replies", async () => {
    const out = await renderStep(
      { stepId: "documents", previousResponses: {}, latestInput: "", quickReplies: [], firstLook: null },
      { ...EMPTY_PROFILE },
      { ...NO_FLAGS },
    );
    expect(out.source).toBe("static-fallback");
    expect(out.next_question).toBe("");
    expect(out.input_type).toBe("none");
    expect(out.quick_replies).toEqual([]);
    expect(out.cta_label).toBe("Next");
    expect(out.message).not.toContain(REMOVED_QUESTION);
    for (const reply of REMOVED_REPLIES) {
      expect(out.quick_replies).not.toContain(reply);
    }
    // The step still says what it is for: license + bill here, reports on the home page.
    expect(out.message).toMatch(/driver’s license/i);
    expect(out.message).toMatch(/utility bill/i);
  });

  it("an empty 'Got it' submit advances to process with nothing claimed ready", async () => {
    const session = await advanceToDocuments();
    const res = await postStep(session.id, "documents", { quickReplies: [], text: "" });
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    const body = (await res.json()) as {
      currentStep: string;
      rendered: { next_question: string; input_type: string; quick_replies: string[]; cta_label: string };
      profile: { documents_ready: string[] };
    };
    expect(res.status).toBe(200);
    expect(body.currentStep).toBe("process");
    expect(body.rendered.next_question).toBe("");
    expect(body.rendered.input_type).toBe("none");
    expect(body.rendered.quick_replies).toEqual([]);
    expect(body.rendered.cta_label).toBe("Next");
    expect(body.profile.documents_ready).toEqual([]);
  });

  it("the model path still renders the no-question documents step", async () => {
    const session = await advanceToDocuments();
    const def = STEP_DEFINITIONS.documents;
    // A valid no-question model answer: the static playbook text,
    // input_type "none", empty question and replies, zero action items.
    const modelAnswer = {
      headline: def.headline,
      message: def.message,
      avatar_script: def.avatarScript,
      key_points: def.keyPoints,
      next_question: "",
      input_type: "none",
      quick_replies: [],
      input_placeholder: "",
      // Chain fix round 2: the documents playbook expects exactly
      // the three upload actions (the old exact-0 contradicted the
      // OUTPUT schema and failed live on 2026-11-21).
      action_items: [
        "Upload your credit reports",
        "Upload your photo ID",
        "Upload proof of address",
      ],
      encouragement: def.encouragement,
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
    };
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    __setAnthropicFetchForTests(async () => anthropicOkResponse(JSON.stringify(modelAnswer)));
    // P1-1 (F-2): the submit no longer calls the model — it returns
    // the static fallback and advances at once. The model path is
    // the display-time refresh; it must still render the no-question
    // documents step (the II.5 "none" branch was generalized from
    // complete-only).
    const submit = await postStep(session.id, "documents", { quickReplies: [], text: "" });
    const submitBody = (await submit.json()) as {
      currentStep: string;
      rendered: { source: string };
    };
    expect(submit.status).toBe(200);
    expect(submitBody.currentStep).toBe("process");
    expect(submitBody.rendered.source).toBe("static-fallback");
    const res = await postStep(session.id, "documents", { modelRefresh: true });
    const body = (await res.json()) as {
      currentStep: string;
      rendered: { source: string; next_question: string; input_type: string; quick_replies: string[] };
    };
    expect(res.status).toBe(200);
    expect(body.currentStep).toBe("process");
    expect(body.rendered.source).toBe("model");
    expect(body.rendered.next_question).toBe("");
    expect(body.rendered.input_type).toBe("none");
    expect(body.rendered.quick_replies).toEqual([]);
  });

  it("the wizard's no-question CTA is keyed on the documents step, not on input_type alone", () => {
    const page = fs.readFileSync(path.join(ROOT, "app/onboarding/page.tsx"), "utf8");
    // The branch must name the step: a crisis render is also
    // input_type "none" and must NOT gain an advance button.
    expect(page).toContain('rendered.input_type === "none" && step === "documents"');
    expect(page).toContain("{rendered.cta_label}");
  });
});

describe("Command Center state 6 reads actual uploads only — the removed self-report never satisfies it (D-C1, P1-6)", () => {
  beforeEach(() => {
    clearAudits();
    clearDocumentsStore();
    clearFreezeStore();
    __clearStoreForTests();
    clearCommandCenterStore();
  });

  it("state 6 does not fire when the license and bill are uploaded, even with documents_ready empty", () => {
    const session = freshCompletedSession("c-docs-uploaded");
    session.identityImages = {
      photoId: { s3Key: "identity/c-docs-uploaded/photo-id-license.jpg", fileName: "license.jpg" },
      proofOfAddress: { s3Key: "identity/c-docs-uploaded/proof-of-address-bill.jpg", fileName: "bill.jpg" },
    };
    const action = selectNextAction(assembleInput("c-docs-uploaded"));
    expect(action.state).toBe(9);
  });

  it("state 6 fires when nothing is uploaded and nothing was reported ready", () => {
    freshCompletedSession("c-docs-missing");
    const action = selectNextAction(assembleInput("c-docs-missing"));
    expect(action.state).toBe(6);
    expect(action.whatToDo).toMatch(/photo ID/);
    expect(action.whatToDo).toMatch(/proof of address/);
  });

  it("state 6 names only the kind still missing when one upload is in hand", () => {
    const session = freshCompletedSession("c-docs-half");
    session.identityImages = {
      photoId: { s3Key: "identity/c-docs-half/photo-id-license.jpg", fileName: "license.jpg" },
      proofOfAddress: null,
    };
    const action = selectNextAction(assembleInput("c-docs-half"));
    expect(action.state).toBe(6);
    expect(action.whatToDo).toMatch(/proof of address/);
    expect(action.whatToDo).not.toMatch(/photo ID/);
  });

  it("state 6 fires on the legacy self-report alone — documents_ready without uploads does not satisfy it", () => {
    // A pre-removal session whose owner once clicked "ready" for both
    // kinds, but never uploaded anything: the old union read let this
    // session skip state 6 forever. Uploads-only must fire it.
    const session = freshCompletedSession("c-docs-legacy-only");
    session.profile.documents_ready = ["photo_id", "proof_of_address"];
    const action = selectNextAction(assembleInput("c-docs-legacy-only"));
    expect(action.state).toBe(6);
    expect(action.whatToDo).toMatch(/photo ID/);
    expect(action.whatToDo).toMatch(/proof of address/);
  });

  it("state 6 does not fire when the self-report and the uploads agree", () => {
    const session = freshCompletedSession("c-docs-both");
    session.profile.documents_ready = ["photo_id", "proof_of_address"];
    session.identityImages = {
      photoId: { s3Key: "identity/c-docs-both/photo-id-license.jpg", fileName: "license.jpg" },
      proofOfAddress: { s3Key: "identity/c-docs-both/proof-of-address-bill.jpg", fileName: "bill.jpg" },
    };
    const action = selectNextAction(assembleInput("c-docs-both"));
    expect(action.state).toBe(9);
  });
});
