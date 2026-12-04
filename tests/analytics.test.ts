import { describe, it, expect } from "vitest";
import { analyticsId } from "@/lib/analytics/id";
import { analyticsIdSync } from "@/lib/analytics/id-server";
import { isSensitivePath, scrubUrl } from "@/lib/analytics/posthog";
import { renderCreditFactEmail, tagDripLink } from "@/lib/email/drip/engine";

describe("analytics", () => {
  it("server and browser hashes agree and never expose the consumer id", async () => {
    const a = analyticsIdSync("consumer-123");
    expect(await analyticsId("consumer-123")).toBe(a);
    expect(a).toMatch(/^ce_[0-9a-f]{24}$/);
    expect(a).not.toContain("consumer-123");
  });

  it("scrubs credential and identifier query params", () => {
    expect(scrubUrl("https://creditenforcement.app/command-center?session=abc&utm_source=email&consumerId=c1"))
      .toBe("https://creditenforcement.app/command-center?session=[redacted]&utm_source=email&consumerId=[redacted]");
  });

  it("treats app pages as sensitive and marketing pages as public", () => {
    for (const p of ["/command-center", "/documents/x", "/onboarding", "/freeze", "/consents-settings", "/sign-in", "/identity-protection", "/regulatory"]) expect(isSensitivePath(p)).toBe(true);
    for (const p of ["/", "/pricing", "/privacy", "/onboarding-guide"]) expect(isSensitivePath(p)).toBe(false);
  });

  it("drip links carry UTM tags and the hashed id only", () => {
    const href = tagDripLink("/tracking", 4, "consumer-123");
    expect(href).toContain("utm_campaign=credit-facts-45");
    expect(href).toContain("utm_content=day-4");
    expect(href).toContain(`ce_r=${analyticsIdSync("consumer-123")}`);
    expect(href).not.toContain("consumer-123");
    expect(tagDripLink("/tracking", 4, "seed:info@creditenforcement.app")).not.toContain("ce_r");
    expect(renderCreditFactEmail(4, "consumer-123").htmlBody).toContain("utm_medium=drip");
  });
});
