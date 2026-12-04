/**
 * Forced Phase 1 (f) — paid-enrollment gate (CR-01).
 *
 * Paid enrollment stays OFF in code until BOTH hold, enforced
 * server-side (never UI-only):
 *   1. the PAID_ENROLLMENT_ENABLED feature flag is "true", and
 *   2. a legal_approvals row (migration 0016) exists with
 *      counsel_approval.{name, firm, date} all populated.
 * CROA, 15 U.S.C. § 1679b(b): no fee is charged before the
 * services are fully performed.
 *
 * The enrollment entry point is the trial start (POST
 * /api/onboarding/contact { trial: "start" }) — there is no
 * Stripe checkout route in the app. These tests prove an
 * enrollment attempt with the flag off, or with the flag on but
 * the approval incomplete, is refused server-side with 403 and
 * the trial never starts.
 *
 * No real counsel approval is invented here: the "complete"
 * approval in these tests is synthetic test data, clearly
 * labelled, used only to prove the gate opens when both halves
 * hold.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { POST as postContact } from "@/app/api/onboarding/contact/route";
import {
  __clearCounselApprovalForTests,
  __setCounselApprovalForTests,
  checkPaidEnrollmentGate,
  isApprovalComplete,
  type CounselApproval,
} from "@/lib/billing/enrollment-gate";
import {
  __clearStoreForTests,
  createSession,
  getSession,
  saveSession,
} from "@/lib/onboarding/store";

const COMPLETE_APPROVAL: CounselApproval = {
  name: "Test Counsel",
  firm: "Test Firm LLP",
  date: "2026-11-21",
};

function postReq(body: unknown): Request {
  return new Request("http://localhost/api/onboarding/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  __clearStoreForTests();
  __clearCounselApprovalForTests();
  delete process.env.PAID_ENROLLMENT_ENABLED;
  // The trial-start path below is the inherited Stripe arrangement.
  process.env.BILLING_PROVIDER = "stripe";
});

afterEach(() => {
  __clearCounselApprovalForTests();
  delete process.env.PAID_ENROLLMENT_ENABLED;
  delete process.env.BILLING_PROVIDER;
});

describe("checkPaidEnrollmentGate — pure check", () => {
  it("flag off + complete approval → refused (the flag half is required)", () => {
    const result = checkPaidEnrollmentGate({ flagEnabled: false, approval: COMPLETE_APPROVAL });
    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/flag/i);
  });

  it("flag on + no approval → refused", () => {
    expect(checkPaidEnrollmentGate({ flagEnabled: true, approval: null }).allowed).toBe(false);
  });

  it("flag on + approval missing any one field → refused", () => {
    for (const partial of [
      { name: "", firm: "Test Firm LLP", date: "2026-11-21" },
      { name: "Test Counsel", firm: "", date: "2026-11-21" },
      { name: "Test Counsel", firm: "Test Firm LLP", date: "" },
      { name: "   ", firm: "Test Firm LLP", date: "2026-11-21" },
    ]) {
      expect(isApprovalComplete(partial)).toBe(false);
      expect(checkPaidEnrollmentGate({ flagEnabled: true, approval: partial }).allowed).toBe(false);
    }
  });

  it("flag on + complete approval → allowed", () => {
    const result = checkPaidEnrollmentGate({ flagEnabled: true, approval: COMPLETE_APPROVAL });
    expect(result.allowed).toBe(true);
    expect(result.approval).toEqual(COMPLETE_APPROVAL);
  });
});

describe("POST /api/onboarding/contact — trial start is refused server-side while the gate is closed", () => {
  it("flag off (default): trial start → 403 and the trial never starts", async () => {
    const session = createSession("consumer-gate-off");
    saveSession(session);
    const res = await postContact(postReq({ sessionId: session.id, trial: "start" }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toMatch(/paid enrollment is off/i);
    expect(getSession(session.id)?.contact.trial.startedAt).toBeNull();
  });

  it("flag on but no approval on file → 403 and the trial never starts", async () => {
    process.env.PAID_ENROLLMENT_ENABLED = "true";
    __setCounselApprovalForTests(null);
    const session = createSession("consumer-gate-no-approval");
    saveSession(session);
    const res = await postContact(postReq({ sessionId: session.id, trial: "start" }));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toMatch(/counsel approval/i);
    expect(getSession(session.id)?.contact.trial.startedAt).toBeNull();
  });

  it("flag on + incomplete approval → 403 and the trial never starts", async () => {
    process.env.PAID_ENROLLMENT_ENABLED = "true";
    __setCounselApprovalForTests({ name: "Test Counsel", firm: "", date: "2026-11-21" });
    const session = createSession("consumer-gate-partial");
    saveSession(session);
    const res = await postContact(postReq({ sessionId: session.id, trial: "start" }));
    expect(res.status).toBe(403);
    expect(getSession(session.id)?.contact.trial.startedAt).toBeNull();
  });

  it("flag on + complete approval → trial starts (the gate opens only when both halves hold)", async () => {
    process.env.PAID_ENROLLMENT_ENABLED = "true";
    __setCounselApprovalForTests(COMPLETE_APPROVAL);
    const session = createSession("consumer-gate-open");
    saveSession(session);
    const res = await postContact(postReq({ sessionId: session.id, trial: "start" }));
    expect(res.status).toBe(200);
    const contact = getSession(session.id)?.contact;
    expect(contact?.trial.startedAt).not.toBeNull();
    expect(contact?.trial.endsAt).not.toBeNull();
  });

  it("trial cancel is never gated: it works with the flag off", async () => {
    const session = createSession("consumer-gate-cancel");
    saveSession(session);
    const res = await postContact(postReq({ sessionId: session.id, trial: "cancel" }));
    expect(res.status).toBe(200);
    expect(getSession(session.id)?.contact.trial.cancelled).toBe(true);
  });
});

describe("migration 0016 — legal_approvals", () => {
  it("the migration creates the table (additive only) and is logged", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "../supabase/migrations/0016_legal_approvals.sql"),
      "utf-8",
    );
    expect(sql).toContain("create table if not exists legal_approvals");
    expect(sql).toContain("name text not null");
    expect(sql).toContain("firm text not null");
    expect(sql).toContain("approved_date date not null");
    expect(sql).not.toMatch(/insert into legal_approvals/i);
    const log = fs.readFileSync(path.resolve(__dirname, "../lib/foundation/migrations.ts"), "utf-8");
    expect(log).toContain('"0016"');
  });
});
