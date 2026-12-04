/**
 * Step-route JSON-only guarantee — live bug 2026-11-20.
 *
 * If anything inside POST /api/onboarding/step throws, the route must
 * still answer JSON (a plain-words 500), never Next.js's HTML 500
 * page — the wizard's fetch layer cannot show an HTML page as
 * anything but a raw parser error. This test forces a throw inside
 * the handler by mocking renderStep to throw, and asserts the
 * response is JSON throughout.
 *
 * Synthetic data only (Jordan Lee / Springfield IL).
 */

import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@/lib/onboarding/model", () => ({
  renderStep: async () => {
    throw new Error("boom");
  },
}));

import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";

describe("POST /api/onboarding/step — never answers HTML", () => {
  beforeEach(() => {
    __clearStoreForTests();
  });

  it("an uncaught throw inside the handler returns a JSON 500 with plain words", async () => {
    const { POST } = await import("@/app/api/onboarding/step/route");
    const session = createSession("test-hardening-consumer");
    const res = await POST(
      new Request("http://localhost/api/onboarding/step", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, stepId: "welcome", quickReplies: ["Buy a home"], text: "" }),
      }),
    );
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("Something went wrong on our side. Try again.");
    expect(body.error).not.toMatch(/boom|Unexpected token|DOCTYPE/);
  });
});
