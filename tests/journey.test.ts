import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { buildJourney } from "@/lib/journey/stages";
import { runJourneyRecovery, __resetRecoveryForTests, recoveryContent, lastActivity } from "@/lib/email/recovery";
import { renderCreditFactEmail } from "@/lib/email/drip/engine";
import type { OrchestratorInput } from "@/lib/command-center/orchestrator";

function input(over: Partial<OrchestratorInput> = {}): OrchestratorInput {
  return {
    consumerId: "c1",
    session: { uploadRecords: [] } as never,
    audits: [],
    confirmationSets: [],
    documents: [],
    trackingLogs: [],
    responseAudits: [],
    ...over,
  } as unknown as OrchestratorInput;
}

describe("journey stages — real records only", () => {
  it("empty file: upload is current, nothing done", () => {
    const j = buildJourney(input(), "s1");
    expect(j.completed).toBe(0);
    expect(j.next?.id).toBe("upload");
    expect(j.next?.href).toBe("/onboarding?session=s1");
    expect(j.stages.filter((s) => s.status === "current")).toHaveLength(1);
  });

  it("advances stage by stage from records", () => {
    const j = buildJourney(
      input({
        session: { uploadRecords: [{}] } as never,
        audits: [{}] as never,
        confirmationSets: [{ cards: [{ answeredAt: "2026-11-01" }, { answeredAt: null }] }] as never,
      }),
      "s1",
    );
    expect(j.stages.map((s) => s.status)).toEqual(["done", "done", "done", "current", "upcoming", "upcoming", "upcoming"]);
    expect(j.next?.id).toBe("approve");
  });

  it("demo documents never count as generated letters", () => {
    const j = buildJourney(
      input({
        session: { uploadRecords: [{}] } as never,
        audits: [{}] as never,
        confirmationSets: [{ cards: [{ answeredAt: "x" }] }] as never,
        documents: [{ isDemo: true }] as never,
      }),
      null,
    );
    expect(j.next?.id).toBe("generate");
  });
});

describe("journey recovery email", () => {
  const prev = process.env.EMAIL_RECOVERY_ENABLED;
  beforeEach(() => __resetRecoveryForTests());
  afterEach(() => {
    process.env.EMAIL_RECOVERY_ENABLED = prev;
  });

  it("is off unless EMAIL_RECOVERY_ENABLED=true", async () => {
    delete process.env.EMAIL_RECOVERY_ENABLED;
    const calls: unknown[] = [];
    const r = await runJourneyRecovery({ send: async (m) => (calls.push(m), { ok: true }) as never });
    expect(r.sent).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("content carries UTMs, hashed id, unsubscribe — no raw consumer id in the CTA", () => {
    const c = recoveryContent("review", "/documents?session=s1", "consumer-abc");
    const btn = c.blocks.find((b) => b.type === "button") as { href: string };
    expect(btn.href).toContain("utm_campaign=journey-recovery");
    expect(btn.href).toContain("ce_r=");
    expect(btn.href).not.toContain("consumer-abc");
    expect(JSON.stringify(c.blocks)).toContain("Unsubscribe");
  });

  it("lastActivity reads the newest timestamp across records", () => {
    const t = lastActivity(input({ session: { updatedAt: "2026-11-01T00:00:00Z", uploadRecords: [] } as never, audits: [{ createdAt: "2026-11-20T00:00:00Z" }] as never }));
    expect(new Date(t).toISOString()).toBe("2026-11-20T00:00:00.000Z");
  });
});

describe("drip primary CTA goes to the landing page", () => {
  it("day 1 button points at / with campaign tags and keeps the fact link secondary", () => {
    const m = renderCreditFactEmail(1, "consumer-x");
    expect(m.htmlBody).toMatch(/claritycreditpros\.com\/\?utm_source=email&amp;utm_medium=drip&amp;utm_campaign=credit-facts-45&amp;utm_content=day-1|href="[^"]*\/\?utm_source=email&amp;utm_medium=drip&amp;utm_campaign=credit-facts-45&amp;utm_content=day-1/);
    expect(m.textBody).toContain("Start your free credit review:");
  });
});

import { unsubscribeToken, verifyUnsubscribeToken } from "@/lib/email/unsubscribe";
import { issueSignInLink, redeemSignInLink, safeNext, __resetSignInLinksForTests } from "@/lib/account/email-link";

describe("signed unsubscribe token", () => {
  it("round-trips and rejects tampering", () => {
    const t = unsubscribeToken("consumer-123");
    expect(verifyUnsubscribeToken(t)).toBe("consumer-123");
    const [p, sig] = t.split(".");
    expect(verifyUnsubscribeToken(`${Buffer.from("other").toString("base64url")}.${sig}`)).toBeNull();
    expect(verifyUnsubscribeToken(`${p}.${"0".repeat(24)}`)).toBeNull();
    expect(verifyUnsubscribeToken("garbage")).toBeNull();
  });
});

describe("email sign-in link", () => {
  beforeEach(() => __resetSignInLinksForTests());
  it("is single-use", () => {
    const t = issueSignInLink("c9", "/tracking");
    expect(redeemSignInLink(t)).toEqual({ consumerId: "c9", next: "/tracking" });
    expect(redeemSignInLink(t)).toBeNull();
  });
  it("expires after 20 minutes", () => {
    const now = Date.now();
    const t = issueSignInLink("c9", "/tracking", now);
    expect(redeemSignInLink(t, now + 21 * 60_000)).toBeNull();
  });
  it("a new link replaces the old one", () => {
    const a = issueSignInLink("c9", "/");
    const b = issueSignInLink("c9", "/");
    expect(redeemSignInLink(a)).toBeNull();
    expect(redeemSignInLink(b)?.consumerId).toBe("c9");
  });
  it("only keeps same-site destinations", () => {
    expect(safeNext("//evil.com")).toBe("/command-center");
    expect(safeNext("https://evil.com")).toBe("/command-center");
    expect(safeNext("/api/x")).toBe("/command-center");
    expect(safeNext("/documents?session=1")).toBe("/documents?session=1");
  });
});
