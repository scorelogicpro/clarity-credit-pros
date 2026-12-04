import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { CREDIT_FACTS, DRIP_LENGTH } from "@/lib/email/drip/credit-facts";
import {
  __resetDripForTests,
  dripDayFor,
  renderCreditFactEmail,
  runCreditFactsDrip,
} from "@/lib/email/drip/engine";
import { createSession, listSessions } from "@/lib/onboarding/store";

type SendArgs = { to: string; subject: string; textBody: string; htmlBody: string };

function fakeSend() {
  const calls: SendArgs[] = [];
  const send = async (a: SendArgs) => {
    calls.push(a);
    return { ok: true as const, providerResponse: "250 2.0.0 Ok" };
  };
  return { calls, send: send as never };
}

// 2026-11-23 13:00 UTC = 07:00 America/Chicago
const START = "2026-11-23T13:00:00.000Z";
const at = (iso: string) => new Date(iso);

describe("45 Days of Clarity Credit Pros — content", () => {
  it("has exactly 45 facts, numbered 1..45, each fully populated", () => {
    expect(DRIP_LENGTH).toBe(45);
    CREDIT_FACTS.forEach((f, i) => {
      expect(f.day).toBe(i + 1);
      for (const field of [f.subject, f.preheader, f.heading, f.fact, f.law, f.lawText, f.move, f.cta.label, f.cta.href]) {
        expect(field.trim().length).toBeGreaterThan(0);
      }
      expect(f.cta.href.startsWith("/")).toBe(true);
      expect(f.subject.length).toBeLessThanOrEqual(70);
    });
  });

  it("every fact cites a statute or regulation", () => {
    for (const f of CREDIT_FACTS) expect(f.law).toMatch(/U\.S\.C\.|C\.F\.R\.|Bureau policy/);
  });

  it("subjects are unique and no copy promises an outcome", () => {
    expect(new Set(CREDIT_FACTS.map((f) => f.subject)).size).toBe(45);
    const all = CREDIT_FACTS.map((f) => `${f.subject} ${f.fact} ${f.move}`).join(" ");
    expect(all).not.toMatch(/guarantee|we will (delete|remove)|your score will/i);
  });

  it("renders all 45 days inside the full layout without escaping errors", async () => {
    const { renderEmailLayout } = await import("@/lib/email/template");
    for (let d = 1; d <= 45; d++) {
      const m = renderCreditFactEmail(d, "c-all");
      const html = renderEmailLayout(m.htmlBody, { subject: m.subject, postalAddress: "1 Test St" });
      expect(html).toContain(`Day ${d} of 45`);
      expect(html).not.toMatch(/undefined|NaN|\[object Object\]/);
      expect(m.textBody).toContain(CREDIT_FACTS[d - 1].heading);
    }
  });

  it("renders a branded email with progress, citation, CTA and unsubscribe", () => {
    const m = renderCreditFactEmail(9, "c-1");
    expect(m.subject).toBe(CREDIT_FACTS[8].subject);
    expect(m.htmlBody).toContain("Day 9 of 45");
    expect(m.htmlBody).toContain("§ 1681c(c)");
    expect(m.htmlBody).toContain("https://claritycreditpros.com/");
    expect(m.htmlBody).toContain("Unsubscribe from non-essential emails");
    expect(m.textBody).toContain("Unsubscribe from non-essential emails");
  });
});

describe("45 Days of Clarity Credit Pros — schedule", () => {
  it("day 1 is the Chicago day after trial start; nothing after day 45", () => {
    expect(dripDayFor(START, at("2026-11-23T23:00:00Z"))).toBeNull(); // same Chicago day
    expect(dripDayFor(START, at("2026-11-24T14:00:00Z"))).toBe(1);
    expect(dripDayFor(START, at("2027-01-07T14:00:00Z"))).toBe(45);
    expect(dripDayFor(START, at("2027-01-08T14:00:00Z"))).toBeNull();
    expect(dripDayFor("garbage", at("2026-11-24T14:00:00Z"))).toBeNull();
  });
});

describe("45 Days of Clarity Credit Pros — runner", () => {
  const prev = process.env.EMAIL_DRIP_ENABLED;
  beforeEach(() => {
    __resetDripForTests();
    process.env.EMAIL_DRIP_ENABLED = "true";
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.EMAIL_DRIP_ENABLED;
    else process.env.EMAIL_DRIP_ENABLED = prev;
  });

  function enrolled(email: string | null, opts: { cancelled?: boolean } = {}) {
    const s = createSession(`drip-${Math.random().toString(36).slice(2)}`);
    s.contact.email = email;
    s.contact.trial = { startedAt: START, endsAt: null, cancelled: !!opts.cancelled };
    return s.consumerId;
  }

  it("is off unless EMAIL_DRIP_ENABLED=true", async () => {
    process.env.EMAIL_DRIP_ENABLED = "false";
    const id = enrolled("drip.off@example.test");
    const { calls, send } = fakeSend();
    const r = await runCreditFactsDrip({ now: at("2026-11-24T14:00:00Z"), send, consumerId: id });
    expect(r.sent).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("sends the due day once, never twice the same day", async () => {
    const id = enrolled("drip.once@example.test");
    const { calls, send } = fakeSend();
    const now = at("2026-11-26T14:00:00Z"); // day 3
    const first = await runCreditFactsDrip({ now, send, consumerId: id });
    const again = await runCreditFactsDrip({ now, send, consumerId: id });
    expect(first.sent).toEqual([{ consumerId: id, day: 3 }]);
    expect(again.sent).toHaveLength(0);
    expect(again.skipped[0].reason).toBe("already_sent");
    expect(calls).toHaveLength(1);
    expect(calls[0].to).toBe("drip.once@example.test");
    expect(calls[0].subject).toBe(CREDIT_FACTS[2].subject);
  });

  it("skips consumers without email, without a trial, or who cancelled", async () => {
    const noEmail = enrolled(null);
    const cancelled = enrolled("drip.cancel@example.test", { cancelled: true });
    const { calls, send } = fakeSend();
    const now = at("2026-11-24T14:00:00Z");
    const a = await runCreditFactsDrip({ now, send, consumerId: noEmail });
    const b = await runCreditFactsDrip({ now, send, consumerId: cancelled });
    expect(a.skipped[0].reason).toBe("no_email");
    expect(b.skipped[0].reason).toBe("trial_cancelled");
    expect(calls).toHaveLength(0);
    expect(listSessions().length).toBeGreaterThan(0);
  });

  it("seeds info@claritycreditpros.com with the day's email, once", async () => {
    process.env.EMAIL_DRIP_SEED_START = "2026-11-23";
    delete process.env.EMAIL_DRIP_SEEDS;
    const { calls, send } = fakeSend();
    const now = at("2026-11-25T14:00:00Z"); // seed day 2
    const r = await runCreditFactsDrip({ now, send });
    const again = await runCreditFactsDrip({ now, send });
    const seedCalls = calls.filter((c) => c.to === "info@claritycreditpros.com");
    expect(seedCalls).toHaveLength(1);
    expect(seedCalls[0].subject).toBe(CREDIT_FACTS[1].subject);
    expect(r.sent).toContainEqual({ consumerId: "seed:info@claritycreditpros.com", day: 2 });
    expect(again.sent.find((x) => x.consumerId.startsWith("seed:"))).toBeUndefined();
    delete process.env.EMAIL_DRIP_SEED_START;
  });
});
