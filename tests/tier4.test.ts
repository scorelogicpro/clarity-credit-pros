/**
 * Tier 4 — onboarding gaps (Session 1; GAP-AUDIT-REPORT.md Tier 4).
 *
 * Tests assert the SPEC, never the old deviation. Synthetic fixtures
 * only (Jordan Lee / 123 Main St / Springfield IL 62701 convention).
 * No real API calls: the Anthropic clientName test uses the same
 * fake-fetch setup as tests/tier1.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "fs";
import { sanitizeConsumerText } from "@/lib/onboarding/sanitize";
import { detectFlags, isDeadlineInside30Days } from "@/lib/onboarding/flags";
import { scanFirstLook, buildReportDates, type ExtractionRow } from "@/lib/onboarding/first-look";
import { detectPageCount, applyDetectionToSlots, markPagesUnreadable, type ReportSlot } from "@/lib/onboarding/upload";
import { buildCapturedProfile, EMPTY_PROFILE, type StepAnswer } from "@/lib/onboarding/profile";
import { validateStepOutput, fitMessageWithFlagSentence, type StepRenderOutput } from "@/lib/onboarding/model";
import { completeOnboarding, openStageA2, updateIdentityIntakeCompletion } from "@/lib/onboarding/completion";
import { maybeOpenIdentityProtectionMode } from "@/lib/onboarding/identity-mode";
import {
  recordCollectedField,
  requestFieldReuse,
  isFieldCollected,
  FREEZE_INTAKE_FIELD_MAP,
  __clearIntakeRegistryForTests,
} from "@/lib/foundation/intake-fields";
import { recordCommunicationEvent, listCommunicationHistory, __clearCommunicationHistoryForTests } from "@/lib/onboarding/communication-history";
import { getOnboardingActivityLog, __clearOnboardingActivityLogForTests } from "@/lib/onboarding/activity-log";
import { createSession, getSession, saveSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { recordFirstLookTiming, isReportsMissingReminderDue } from "@/lib/onboarding/first-look-notify";
import { maybeFireFirstLookReady } from "@/lib/onboarding/first-look-fire";
import { clearFreezeStore, getIdentityProtectionMode } from "@/lib/freeze/store";
import { getOrDefaultPreferences } from "@/lib/command-center/preferences";
import { recordConsent } from "@/lib/foundation/consent";
import { WALKTHROUGH_STEPS, walkthroughStatus, isWalkthroughStale } from "@/lib/onboarding/walkthrough";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";

const NOW = new Date("2026-11-19T12:00:00Z");
const CONSUMER = "jordan-consumer";

function row(partial: Partial<ExtractionRow> & { bureau: ExtractionRow["bureau"] }): ExtractionRow {
  return {
    permanentId: `row-${partial.bureau}-${partial.accountName ?? "Acct"}-${partial.accountLastFour ?? "0000"}`,
    accountName: "Jordan Card",
    accountLastFour: "1234",
    accountType: "credit_card",
    status: "current",
    category: "current",
    sourceLabel: "REPORT-SHOWN",
    ...partial,
  } as ExtractionRow;
}

function slots(): ReportSlot[] {
  return (["Experian", "Equifax", "TransUnion"] as const).map((bureau) => ({
    bureau,
    status: "empty",
    fileName: null,
    reportDate: null,
    reportNumberLastFour: null,
    pageCount: null,
    unreadablePages: [],
  }));
}

beforeEach(() => {
  __clearStoreForTests();
  clearFreezeStore();
  __clearOnboardingActivityLogForTests();
  __clearCommunicationHistoryForTests();
  __clearIntakeRegistryForTests();
});

describe("S1-04 — sanitization (II.2, II.4 rail 5)", () => {
  it("scrubs a bare birthdate typed alone", () => {
    const out = sanitizeConsumerText("01/02/1990");
    expect(out.text).not.toContain("01/02/1990");
    expect(out.hadSensitiveIdentifier).toBe(true);
  });

  it("scrubs a birthdate in a DOB-shaped context and keeps the cue word", () => {
    expect(sanitizeConsumerText("I was born on 01/02/1990").text).not.toContain("01/02/1990");
    expect(sanitizeConsumerText("my birthday is January 2, 1990").text).not.toContain("January 2, 1990");
    expect(sanitizeConsumerText("DOB 01/02/1990").text).not.toContain("01/02/1990");
    expect(sanitizeConsumerText("I was born on 01/02/1990").text).toContain("born");
  });

  it("scrubs 6–9-digit account-number runs next to an account cue", () => {
    expect(sanitizeConsumerText("my account number is 12345678").text).not.toContain("12345678");
    expect(sanitizeConsumerText("account 123456").text).not.toContain("123456");
    expect(sanitizeConsumerText("123456 is my account number").text).not.toContain("123456");
  });

  it("does NOT strip ordinary numbers — years, amounts, balances", () => {
    expect(sanitizeConsumerText("My closing date is 01/02/1990").text).toContain("01/02/1990");
    expect(sanitizeConsumerText("the balance is 500000").text).toContain("500000");
    expect(sanitizeConsumerText("I earned 50000 in 1990").text).toContain("50000");
    expect(sanitizeConsumerText("my account balance is 123456").text).toContain("123456");
  });
});

describe("S1-05 — red flags (II.4 RED FLAGS)", () => {
  it("evaluates each flag independently and adds each ONE calm sentence", () => {
    const d = detectFlags({
      text: "I am being sued and these accounts are not mine, I filed bankruptcy",
      now: NOW,
    });
    expect(d.flags.active_lawsuit).toBe(true);
    expect(d.flags.identity_theft).toBe(true);
    expect(d.flags.bankruptcy).toBe(true);
    expect(d.flags.needs_human).toBe(true);
    expect(d.flagSentence).toContain("lawsuit");
    expect(d.flagSentence).toContain("identity theft");
    expect(d.flagSentence).toContain("bankruptcy");
  });

  it("time_sensitive_deadline sets needs_human (the general rule)", () => {
    const d = detectFlags({ text: "I have a lender deadline coming up", now: NOW });
    expect(d.flags.time_sensitive_deadline).toBe(true);
    expect(d.flags.needs_human).toBe(true);
  });

  it("parses an actual date for the inside-30-days test", () => {
    expect(isDeadlineInside30Days("my closing date is in six months", NOW)).toBe(false);
    expect(isDeadlineInside30Days("my closing date is in 10 days", NOW)).toBe(true);
    expect(isDeadlineInside30Days("closing date June 15, 2027", NOW)).toBe(false);
    expect(isDeadlineInside30Days("closing date December 1, 2026", NOW)).toBe(true);
    // A cue with no date at all still flags — the deadline is unknown.
    expect(isDeadlineInside30Days("I have a lender deadline coming up", NOW)).toBe(true);
  });

  it("detects threatening language without setting a lawsuit flag", () => {
    const d = detectFlags({ text: "I will sue you if this is not fixed", now: NOW });
    expect(d.flags.needs_human).toBe(true);
    expect(d.flags.active_lawsuit).toBe(false);
    expect(d.flagSentence).toBe("");
  });

  it("does NOT treat a guarantee complaint as a threat", () => {
    const d = detectFlags({ text: "Guarantee me the deletion or I will leave", now: NOW });
    expect(d.flags.needs_human).toBe(true);
    expect(d.flags.active_lawsuit).toBe(false);
  });
});

describe("S1-09 / S1-10 / S1-08 — First Look counts, comparison, report dates (VI.1)", () => {
  it("counts distinct items to investigate — one account failing two checks is 1", () => {
    const result = scanFirstLook(
      [
        row({ bureau: "Experian", category: "collection", statusCurrentWithLateMarks: true, pastDueGreaterThanBalance: true }),
        row({ bureau: "Equifax", accountName: "Other Card", accountLastFour: "9876", category: "late", closedStillUpdating: true }),
      ],
      ["Experian", "Equifax"],
    );
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.payload.items_to_investigate).toBe(2);
    expect(result.payload.examples.length).toBeLessThanOrEqual(3);
  });

  it("counts negative ITEMS (rows), not accounts", () => {
    const result = scanFirstLook(
      [
        row({ bureau: "Experian", category: "collection" }),
        row({ bureau: "Equifax", category: "collection" }),
        row({ bureau: "TransUnion", category: "current" }),
      ],
      ["Experian", "Equifax", "TransUnion"],
    );
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.payload.negative_items_found).toBe(2);
    expect(result.payload.accounts_found).toBe(3);
  });

  it("cross-bureau comparison runs when two reports are present (§6.8)", () => {
    const two = scanFirstLook(
      [row({ bureau: "Experian" }), row({ bureau: "Equifax" })],
      ["Experian", "Equifax"],
    );
    expect(two.status).toBe("ready");
    if (two.status === "ready") expect(two.payload.cross_bureau_compared).toBe(true);
    const one = scanFirstLook([row({ bureau: "Experian" })], ["Experian"]);
    expect(one.status).toBe("ready");
    if (one.status === "ready") expect(one.payload.cross_bureau_compared).toBe(false);
  });

  it("carries report dates for bureaus that have one, and omits the rest", () => {
    const result = scanFirstLook(
      [row({ bureau: "Experian" }), row({ bureau: "Equifax" })],
      ["Experian", "Equifax"],
      { Experian: "2026-06-01" },
    );
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.payload.report_dates).toEqual({ Experian: "2026-06-01" });
  });

  it("buildReportDates: extraction date wins, upload date is the fallback, missing dates are omitted", () => {
    const dates = buildReportDates({
      uploadSlots: [
        { bureau: "Experian", reportDate: "2026-05-01" },
        { bureau: "Equifax", reportDate: null },
        { bureau: "TransUnion", reportDate: null },
      ],
      reportDocuments: [{ bureau: "Experian", reportDate: "2026-06-01" }],
    });
    expect(dates).toEqual({ Experian: "2026-06-01" });
  });
});

describe("S1-12 — instant recognition (VI.2 step 5)", () => {
  it("counts PDF pages from the file structure, images as 1, anything else as unknown", () => {
    const pdf = Buffer.from(
      "%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n2 0 obj\n<< /Type /Page >>\nendobj\n3 0 obj\n<< /Type /Pages /Count 3 >>\nendobj\n",
      "latin1",
    );
    expect(detectPageCount("application/pdf", pdf)).toBe(2);
    expect(detectPageCount("image/png", Buffer.from([1, 2, 3]))).toBe(1);
    expect(detectPageCount("application/pdf", null)).toBeNull();
    expect(detectPageCount("text/plain", Buffer.from("hello"))).toBeNull();
  });

  it("surfaces detection on the slot and keeps undetected fields", () => {
    const detected = applyDetectionToSlots(slots(), {
      bureau: "Experian",
      reportDate: "2026-06-01",
      reportNumberLastFour: "•••• 1234",
      pageCount: 12,
    });
    const experian = detected.find((s) => s.bureau === "Experian")!;
    expect(experian.reportDate).toBe("2026-06-01");
    expect(experian.reportNumberLastFour).toBe("•••• 1234");
    expect(experian.pageCount).toBe(12);
    expect(detected.find((s) => s.bureau === "Equifax")!.reportDate).toBeNull();
  });

  it("marks unreadable pages for retake on exactly that bureau", () => {
    const marked = markPagesUnreadable(slots(), "Equifax", [3, 5]);
    const equifax = marked.find((s) => s.bureau === "Equifax")!;
    expect(equifax.status).toBe("needs_retake");
    expect(equifax.unreadablePages).toEqual([3, 5]);
    expect(marked.find((s) => s.bureau === "Experian")!.status).toBe("empty");
  });
});

describe("S1-16 — First Look timing and missing-reports reminders (VI.1, VI.2 step 9, VI.7)", () => {
  it("records first-upload → First Look ready timing, once, against the 90-second target", () => {
    const session = createSession(CONSUMER);
    session.uploadRecords.push({
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      fileSizeBytes: 100,
      reportDate: null,
      reportNumberLastFour: null,
      uploadedAt: "2026-11-19T11:59:00.000Z",
      stored: "session-only",
      s3Key: null,
      merged: false,
    });
    session.firstLook = scanFirstLook([row({ bureau: "Experian" })], ["Experian"]);
    recordFirstLookTiming(session, new Date("2026-11-19T12:00:30.000Z"));
    expect(session.firstLookTiming?.readyMs).toBe(90000);
    expect(session.firstLookTiming?.within90s).toBe(true);
    // A second call does not overwrite the first ready time.
    recordFirstLookTiming(session, new Date("2026-11-19T12:05:00.000Z"));
    expect(session.firstLookTiming?.readyMs).toBe(90000);
  });

  it("reports-still-missing is due only after the configured interval, and only while reports are missing", () => {
    const session = createSession(CONSUMER);
    session.createdAt = new Date(NOW.getTime() - 25 * 60 * 60 * 1000).toISOString();
    expect(isReportsMissingReminderDue(session, NOW)).toBe(true);
    const fresh = createSession("other-consumer");
    expect(isReportsMissingReminderDue(fresh, NOW)).toBe(false);
    const complete = createSession("third-consumer");
    complete.createdAt = new Date(NOW.getTime() - 25 * 60 * 60 * 1000).toISOString();
    complete.uploadSlots = complete.uploadSlots.map((s) => ({ ...s, status: "uploaded" as const }));
    expect(isReportsMissingReminderDue(complete, NOW)).toBe(false);
  });

  it("fires first_look_ready once, and only for a ready scan", async () => {
    const pending = createSession(CONSUMER);
    expect(await maybeFireFirstLookReady(pending)).toBe(false);
    const ready = createSession("ready-consumer");
    ready.firstLook = scanFirstLook([row({ bureau: "Experian" })], ["Experian"]);
    saveSession(ready);
    expect(await maybeFireFirstLookReady(ready)).toBe(true);
    expect(ready.firstLookNotifiedAt).not.toBeNull();
    expect(await maybeFireFirstLookReady(ready)).toBe(false);
  });

  it("POST /api/onboarding/reports-missing-check fires only for due sessions", async () => {
    const { POST } = await import("@/app/api/onboarding/reports-missing-check/route");
    const due = createSession(CONSUMER);
    due.createdAt = new Date(NOW.getTime() - 25 * 60 * 60 * 1000).toISOString();
    saveSession(due);
    const fresh = createSession("fresh-consumer");
    saveSession(fresh);
    // FA-005: the endpoint takes the cron secret and runs on server
    // time — no caller-supplied `now`. The due session is still due
    // against server time (created 25h before the fixed NOW, days
    // before today), and the fresh session is not.
    const previousSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "test-cron-secret";
    const cronHeaders = { "x-cron-secret": "test-cron-secret" };
    const res = await POST(
      new Request("http://localhost/api/onboarding/reports-missing-check", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...cronHeaders },
        body: JSON.stringify({}),
      }),
    );
    const body = (await res.json()) as { checked: number; fired: number; stillDue: number };
    expect(res.status).toBe(200);
    expect(body.checked).toBe(2);
    expect(body.fired + body.stillDue).toBe(1);
    // A second check in the same interval fires nothing more.
    const res2 = await POST(
      new Request("http://localhost/api/onboarding/reports-missing-check", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...cronHeaders },
        body: JSON.stringify({}),
      }),
    );
    const body2 = (await res2.json()) as { fired: number; stillDue: number };
    expect(body2.fired).toBe(0);
    expect(body2.stillDue).toBe(0);
    if (previousSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previousSecret;
  });
});

describe("S1-17 — completion persists the I.9 handoffs (II.6, I.9)", () => {
  function completedProfile() {
    return {
      ...EMPTY_PROFILE,
      goal_category: "home" as const,
      goal_summary: "Buy a home",
      target_timeline: "1_3_months" as const,
      update_preference: "email" as const,
      notes_for_team: "Call after 6pm.",
    };
  }

  it("persists the strategy, checklist, preference, task, history event, and activity entries — once", () => {
    const session = createSession(CONSUMER);
    const profile = completedProfile();
    const handoffs = completeOnboarding(session, profile, {
      needs_human: false,
      identity_theft: false,
      active_lawsuit: false,
      bankruptcy: false,
      time_sensitive_deadline: false,
    });
    expect(handoffs.disputeStrategyOrder.goal).toBe("home");
    expect(session.disputeStrategy?.goal).toBe("home");
    expect(session.documentationChecklistRecord?.length).toBeGreaterThan(0);
    expect(getOrDefaultPreferences(CONSUMER).channel).toBe("email");
    expect(session.caseManagerTasks.some((t) => t.reason === "onboarding-completion-handoff")).toBe(true);
    expect(session.communicationEventId).not.toBeNull();
    const history = listCommunicationHistory(CONSUMER);
    expect(history).toHaveLength(1);
    expect(history[0].kind).toBe("system");
    expect(history[0].profile?.goal_summary).toBe("Buy a home");
    const actions = getOnboardingActivityLog().map((e) => e.action);
    for (const expected of [
      "onboarding_completed",
      "dispute_strategy_recorded",
      "documentation_checklist_recorded",
      "notification_preference_recorded",
      "case_manager_handoff_recorded",
      "communication_event_recorded",
      "stage_a2_opened",
    ]) {
      expect(actions).toContain(expected);
    }
    expect(session.identityIntake.status).toBe("open");
    // Idempotent: a second completion does not mint a second event.
    completeOnboarding(session, profile, {
      needs_human: false,
      identity_theft: false,
      active_lawsuit: false,
      bankruptcy: false,
      time_sensitive_deadline: false,
    });
    expect(listCommunicationHistory(CONSUMER)).toHaveLength(1);
    expect(session.caseManagerTasks.filter((t) => t.reason === "onboarding-completion-handoff")).toHaveLength(1);
  });

  it("communication history stores the final profile, not identifiers", () => {
    const event = recordCommunicationEvent({
      consumerId: CONSUMER,
      sessionId: "sess_test",
      summary: "Onboarding completed.",
      profile: { ...EMPTY_PROFILE, goal_summary: "Buy a home" },
    });
    expect(event.profile?.goal_summary).toBe("Buy a home");
    expect(listCommunicationHistory(CONSUMER)).toHaveLength(1);
    expect(listCommunicationHistory("nobody")).toHaveLength(0);
  });
});

describe("S1-18 — identity-theft flag opens Identity Protection Mode (test 16)", () => {
  it("opens the mode the first time identity_theft fires, and never drafts a block request", () => {
    const session = createSession(CONSUMER);
    session.contact.mailingFirstName = "Jordan";
    session.contact.mailingLastName = "Lee";
    const profile = { ...EMPTY_PROFILE, goal_category: "home" as const };
    const flags = { needs_human: true, identity_theft: true, active_lawsuit: false, bankruptcy: false, time_sensitive_deadline: false };
    const mode = maybeOpenIdentityProtectionMode(session, profile, flags, null);
    expect(mode).not.toBeNull();
    expect(mode?.status).toBe("open");
    expect(mode?.blockRequestEligible).toBe(false);
    expect(getIdentityProtectionMode(CONSUMER)?.id).toBe(mode?.id);
    // A later step where the flag is already set does not open a second mode.
    expect(maybeOpenIdentityProtectionMode(session, profile, flags, flags)).toBeNull();
    expect(maybeOpenIdentityProtectionMode(session, profile, flags, null)).toBeNull();
  });

  it("does nothing when identity_theft has not fired", () => {
    const session = createSession(CONSUMER);
    const flags = { needs_human: false, identity_theft: false, active_lawsuit: false, bankruptcy: false, time_sensitive_deadline: false };
    expect(maybeOpenIdentityProtectionMode(session, EMPTY_PROFILE, flags, null)).toBeNull();
    expect(getIdentityProtectionMode(CONSUMER)).toBeUndefined();
  });
});

describe("S1-19 — shared intake-field registry (test 18)", () => {
  it("records a collected field once, keeps the FIRST source, and reuses it only with permission", () => {
    recordCollectedField(CONSUMER, "first_name", "onboarding-session:sess_1:welcome", "onboarding");
    recordCollectedField(CONSUMER, "first_name", "onboarding-session:sess_2:welcome", "onboarding");
    const collected = isFieldCollected(CONSUMER, "first_name");
    expect(collected?.sourceRecord).toBe("onboarding-session:sess_1:welcome");
    expect(collected?.collectedBy).toBe("onboarding");
    const reused = requestFieldReuse(CONSUMER, "first_name", "freeze", true);
    expect(reused.reused).toBe(true);
    if (reused.reused) expect(reused.sourceRecord).toBe("onboarding-session:sess_1:welcome");
    const refused = requestFieldReuse(CONSUMER, "first_name", "freeze", false);
    expect(refused.reused).toBe(false);
    if (!refused.reused) expect(refused.reason).toMatch(/permission/i);
    const never = requestFieldReuse(CONSUMER, "phone", "freeze", true);
    expect(never.reused).toBe(false);
  });

  it("maps Module 3 freeze intake names onto registry keys for Tier 5 consumption", () => {
    expect(FREEZE_INTAKE_FIELD_MAP.legalFirstName).toBe("first_name");
    expect(FREEZE_INTAKE_FIELD_MAP.telephone).toBe("phone");
    expect(FREEZE_INTAKE_FIELD_MAP.currentAddress).toBe("mailing_address");
  });
});

describe("S1-20 — Stage A2 identity intake + consent (II.6)", () => {
  it("opens on skip via the step route and shows in the response", async () => {
    const { POST } = await import("@/app/api/onboarding/step/route");
    const session = createSession(CONSUMER);
    const res = await POST(
      new Request("http://localhost/api/onboarding/step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, stepId: "welcome", skipped: true }),
      }),
    );
    const body = (await res.json()) as { stageA2: { status: string; nextAction: string | null } };
    expect(res.status).toBe(200);
    expect(body.stageA2.status).toBe("open");
    expect(body.stageA2.nextAction).toMatch(/identity intake/i);
    expect(getSession(session.id)?.identityIntake.status).toBe("open");
  });

  it("completes when the mailing name + address are present and the upload-and-analysis consent is recorded", () => {
    const session = createSession(CONSUMER);
    openStageA2(session, "wizard_completed");
    session.contact.mailingFirstName = "Jordan";
    session.contact.mailingLastName = "Lee";
    session.contact.mailingStreet = "123 Main St";
    session.contact.mailingCity = "Springfield";
    session.contact.mailingState = "IL";
    session.contact.mailingZip = "62701";
    expect(updateIdentityIntakeCompletion(session)).toBe(false);
    recordConsent({ consumerId: CONSUMER, scope: "credit_report_upload_and_analysis" });
    expect(updateIdentityIntakeCompletion(session)).toBe(true);
    expect(session.identityIntake.status).toBe("complete");
  });

  it("the session summary carries the intake state", async () => {
    const session = createSession(CONSUMER);
    openStageA2(session, "wizard_skipped");
    const { GET } = await import("@/app/api/onboarding/session/route");
    const res = await GET(new Request(`http://localhost/api/onboarding/session?id=${session.id}`));
    const body = (await res.json()) as { identityIntake: { status: string } };
    expect(body.identityIntake.status).toBe("open");
  });
});

describe("S1-03 / S1-21 / S1-22 — small (II.4, II.5)", () => {
  it("deterministic goal summary truncates to 12 words, like the model path", () => {
    const answer: StepAnswer = {
      stepId: "welcome",
      quickReplies: [],
      text: "I want to buy my first home near Springfield with a big yard for the kids and dogs",
      skipped: false,
    };
    const profile = buildCapturedProfile([answer]);
    expect(profile.goal_summary.split(/\s+/).length).toBeLessThanOrEqual(12);
    expect(profile.goal_summary).toBe("I want to buy my first home near Springfield with a big");
  });

  it("the 170-word cap holds even when a flag sentence is present (P1-1 widened from 150)", () => {
    const base: StepRenderOutput = {
      headline: "Your credit, enforced the right way",
      message: Array.from({ length: 173 }, () => "word").join(" "),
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
    expect(validateStepOutput(base, true)).toContain("message is 173 words (allowed 90–170)");
    const atCap = {
      ...base,
      message: `${Array.from({ length: 85 }, () => "word").join(" ")}\n\n${Array.from({ length: 85 }, () => "word").join(" ")}`,
    };
    expect(validateStepOutput(atCap, true)).toEqual([]);
  });

  it("fitMessageWithFlagSentence keeps the flag sentence inside 170 words", () => {
    const stepMessage = [
      "Every item on your credit report must be accurate, complete, and verifiable, and federal law gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you. Setup takes about four minutes and has seven short steps. Your answers shape your plan, so the items that matter most to your goal are worked first. You can skip any step and come back later. Nothing is final until you have reviewed it, and nothing is sent anywhere without your say-so. The process is straightforward, and the team checks every letter before it goes out, so you always know what is happening next. Each letter names the item, the bureau, and the reason it is wrong, and nothing is mailed until you have seen it and said yes.",
    ].join(" ");
    const flag = "If there is a lawsuit about this debt, tell the team right away so nothing about the case is missed or mishandled while your plan is built.";
    const fitted = fitMessageWithFlagSentence(stepMessage, flag);
    const words = fitted.split(/\s+/).filter(Boolean).length;
    expect(words).toBeLessThanOrEqual(170);
    expect(words).toBeGreaterThanOrEqual(90);
    expect(fitted.endsWith(flag)).toBe(true);
    expect(fitted).toContain("\n\n");
  });

  it("passes the session contact's first name to the model prompt (clientName)", async () => {
    const savedKey = process.env.ANTHROPIC_API_KEY;
    const savedModel = process.env.ANTHROPIC_MODEL;
    process.env.ANTHROPIC_API_KEY = "test-key-tier4";
    delete process.env.ANTHROPIC_MODEL;
    let capturedSystem = "";
    __setAnthropicFetchForTests(async (_url: string, init: { body: string }) => {
      try {
        capturedSystem = (JSON.parse(init.body as string).system as string) ?? "";
      } catch {
        capturedSystem = "";
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            id: "msg_test",
            type: "message",
            role: "assistant",
            model: "claude-haiku-5-5",
            content: [{ type: "text", text: JSON.stringify(VALID_WELCOME_JSON) }],
            usage: { input_tokens: 1200, output_tokens: 180 },
          }),
      };
    });
    try {
      const { POST } = await import("@/app/api/onboarding/step/route");
      const named = createSession(CONSUMER);
      named.contact.mailingFirstName = "Jordan";
      saveSession(named);
      // P1-1: the model call moved off the submit path, so the
      // clientName prompt check goes through modelRefresh — the
      // step's one model call, at display time.
      const res = await POST(
        new Request("http://localhost/api/onboarding/step", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: named.id, stepId: "welcome", modelRefresh: true }),
        }),
      );
      expect(res.status).toBe(200);
      expect(capturedSystem).toContain("<client_name>Jordan</client_name>");

      const unnamed = createSession("unnamed-consumer");
      const res2 = await POST(
        new Request("http://localhost/api/onboarding/step", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: unnamed.id, stepId: "welcome", modelRefresh: true }),
        }),
      );
      expect(res2.status).toBe(200);
      expect(capturedSystem).toContain("<client_name>None</client_name>");
    } finally {
      if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
      else process.env.ANTHROPIC_API_KEY = savedKey;
      if (savedModel === undefined) delete process.env.ANTHROPIC_MODEL;
      else process.env.ANTHROPIC_MODEL = savedModel;
      __resetAnthropicForTests();
    }
  });
});

const VALID_WELCOME_JSON = {
  headline: "Your credit, enforced the right way",
  message:
    "Every item on your credit report must be accurate, complete, and verifiable, and federal law gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you.\n\nSetup takes about four minutes and has seven short steps. Your answers shape your plan, so the items that matter most to your goal are worked first. You can skip any step and come back later. Nothing is final until you have reviewed it, and nothing is sent anywhere without your say-so.",
  avatar_script:
    "Every item on your credit report must be accurate, complete, and verifiable, and federal law gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you.",
  key_points: ["Every item must be accurate and verifiable", "You have the right to dispute what is not", "Setup takes about four minutes"],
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
  flags: { needs_human: false, identity_theft: false, active_lawsuit: false, bankruptcy: false, time_sensitive_deadline: false },
};

describe("S1-06 / S1-07 — avatar and reduced motion", () => {
  it("the wizard reads avatar_script ONLY, on tap, via Web Speech", () => {
    const page = readFileSync("app/onboarding/page.tsx", "utf8");
    expect(page).toContain("speechSynthesis");
    expect(page).toContain("avatar_script");
    expect(page).toContain("new SpeechSynthesisUtterance(rendered.avatar_script)");
    expect(page.match(/new SpeechSynthesisUtterance\(/g)?.length).toBe(1);
    expect(page).toContain("Listen to this step");
  });

  it("reduced motion disables the pulse loader and transitions", () => {
    const css = readFileSync("app/globals.css", "utf8");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    const page = readFileSync("app/onboarding/page.tsx", "utf8");
    expect(page).toContain("motion-reduce:animate-none");
    expect(page).toContain("motion-reduce:transition-none");
  });
});

describe("S1-13 — AnnualCreditReport.com walkthrough (VI.2 step 2)", () => {
  it("has one short verified screen per step, ending with saving a PDF", () => {
    expect(WALKTHROUGH_STEPS).toHaveLength(6);
    for (const step of WALKTHROUGH_STEPS) {
      expect(step.verified).toBe(true);
      expect(step.verificationSource).toMatch(/^https:\/\//);
      expect(step.body.length).toBeGreaterThan(0);
    }
    expect(WALKTHROUGH_STEPS[5].title).toMatch(/PDF/);
    expect(WALKTHROUGH_STEPS[0].body).toMatch(/annualcreditreport\.com/i);
    expect(WALKTHROUGH_STEPS[2].body).toMatch(/Equifax.*Experian.*TransUnion|Experian.*Equifax.*TransUnion/);
  });

  it("invents no button names or screens", () => {
    const text = WALKTHROUGH_STEPS.map((s) => `${s.title} ${s.body}`).join(" ");
    expect(text).not.toMatch(/click .*button/i);
    expect(text).not.toMatch(/tap .*button/i);
  });

  it("says when the verification is stale and still links to the official site", () => {
    expect(walkthroughStatus(new Date("2026-11-19T00:00:00Z"))).toMatch(/Verified against the official site on 2026-11-19/);
    expect(isWalkthroughStale(new Date("2026-12-01T00:00:00Z"))).toBe(false);
    expect(isWalkthroughStale(new Date("2027-03-01T00:00:00Z"))).toBe(true);
    expect(walkthroughStatus(new Date("2027-03-01T00:00:00Z"))).toMatch(/more than 90 days ago/);
  });
});

describe("S1-14 — stuck state and the message to the case team (VI.2 step 8)", () => {
  it("creates a case-manager task and sets needs_human — only after the task exists", async () => {
    const { POST } = await import("@/app/api/onboarding/case-message/route");
    const session = createSession(CONSUMER);
    const res = await POST(
      new Request("http://localhost/api/onboarding/case-message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, message: "I am stuck on step 3 of the walkthrough." }),
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { taskId: string };
    expect(body.taskId).toBeTruthy();
    const stored = getSession(session.id)!;
    expect(stored.caseManagerTasks.some((t) => t.id === body.taskId && t.reason === "consumer message to the case team")).toBe(true);
    expect(stored.flags.needs_human).toBe(true);
  });

  it("rejects an empty message and never repeats a sanitized identifier", async () => {
    const { POST } = await import("@/app/api/onboarding/case-message/route");
    const session = createSession(CONSUMER);
    const empty = await POST(
      new Request("http://localhost/api/onboarding/case-message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, message: "   " }),
      }),
    );
    expect(empty.status).toBe(400);
    const withSsn = await POST(
      new Request("http://localhost/api/onboarding/case-message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, message: "My ssn is 123-45-6789, help me." }),
      }),
    );
    expect(withSsn.status).toBe(200);
    const stored = getSession(session.id)!;
    expect(stored.caseManagerTasks.map((t) => t.detail).join(" ")).not.toContain("123-45-6789");
  });

  it("the stuck-state screen offers the official phone and mail alternatives", () => {
    // Documents-step rework (2026-11-19): reports are uploaded on
    // the home page now, so the walkthrough and stuck helpers live
    // in the marketing upload entry, not the wizard.
    const page = readFileSync("lib/marketing/report-upload.tsx", "utf8");
    expect(page).toContain("1-877-322-8228");
    expect(page).toContain("P.O. Box 105281");
    expect(page).toContain("Atlanta, GA 30348-5281");
    expect(page).toContain("Message the case team");
    expect(page).toContain("How to get your reports");
  });
});

describe("S1-17 / S1-20 — full wizard completion through the step route", () => {
  it("completing the wizard persists the handoffs and opens Stage A2", async () => {
    const { POST } = await import("@/app/api/onboarding/step/route");
    const session = createSession(CONSUMER);
    async function post(stepId: string, body: Record<string, unknown>) {
      const res = await POST(
        new Request("http://localhost/api/onboarding/step", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: session.id, stepId, ...body }),
        }),
      );
      expect(res.status).toBe(200);
      return (await res.json()) as Record<string, unknown>;
    }
    await post("welcome", { quickReplies: ["Buy a home"], text: "" });
    await post("goals", { quickReplies: ["1 to 3 months"], text: "" });
    await post("documents", { quickReplies: ["I have my reports"], text: "" });
    await post("process", { quickReplies: [], text: "I understand the process." });
    await post("portal", { quickReplies: ["Text updates"], text: "" });
    await post("timeline", { quickReplies: ["Nothing else"], text: "" });
    const done = await post("complete", { quickReplies: [], text: "" });
    expect(done.completed).toBe(true);
    expect(done.handoffs).toBeTruthy();
    const stored = getSession(session.id)!;
    expect(stored.completed).toBe(true);
    expect(stored.disputeStrategy).not.toBeNull();
    expect(stored.documentationChecklistRecord).not.toBeNull();
    expect(stored.communicationEventId).not.toBeNull();
    expect(stored.identityIntake.status).toBe("open");
    expect((done.stageA2 as { status: string }).status).toBe("open");
  });
});
