/**
 * Forced Phase 1 (d) — fast Continue before the session is minted.
 *
 * The wizard mints its session asynchronously on mount. A fast
 * Continue tap before the mint landed made saveContact throw "No
 * session yet", and the error was then wiped by the late mount
 * loadStep — a swallowed error and a step that may not have saved.
 *
 * Fix: every button that saves through saveContact is disabled
 * until the session is minted (client), and the contact handler
 * returns 409 — never throws — when the session does not exist
 * (yet) (server), so a retry after the mint lands succeeds.
 *
 * The double-click test fires two concurrent saves: before the
 * mint (unknown session) both must get a clean 409, and after
 * the mint both must succeed with the contact saved.
 */

import { describe, it, expect, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { POST as postContact } from "@/app/api/onboarding/contact/route";
import {
  __clearStoreForTests,
  createSession,
  getSession,
  saveSession,
} from "@/lib/onboarding/store";

function postReq(body: unknown): Request {
  return new Request("http://localhost/api/onboarding/contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  __clearStoreForTests();
});

describe("POST /api/onboarding/contact — missing session is a 409, never a throw", () => {
  it("a save against a session that does not exist (yet) returns 409 with a retry-able message", async () => {
    const res = await postContact(postReq({ sessionId: "sess_not_minted_yet", email: "jordan@example.com" }));
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/not found yet/i);
    expect(body.error).toMatch(/try again/i);
  });

  it("a fast double-click before the mint: both concurrent saves get 409, neither throws", async () => {
    const [first, second] = await Promise.all([
      postContact(postReq({ sessionId: "sess_not_minted_yet", email: "jordan@example.com" })),
      postContact(postReq({ sessionId: "sess_not_minted_yet", email: "jordan@example.com" })),
    ]);
    expect(first.status).toBe(409);
    expect(second.status).toBe(409);
    expect(((await first.json()) as { error: string }).error).toMatch(/not found yet/i);
    expect(((await second.json()) as { error: string }).error).toMatch(/not found yet/i);
  });

  it("a fast double-click after the mint: both saves succeed and the contact is saved once", async () => {
    const session = createSession("consumer-double-click");
    saveSession(session);
    const [first, second] = await Promise.all([
      postContact(postReq({ sessionId: session.id, email: "jordan@example.com" })),
      postContact(postReq({ sessionId: session.id, email: "jordan@example.com" })),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(getSession(session.id)?.contact.email).toBe("jordan@example.com");
  });
});

describe("onboarding page — Continue is disabled until the session is minted", () => {
  it("every button that saves through saveContact is gated on sessionMinted", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../app/onboarding/page.tsx"), "utf-8");
    expect(src).toContain("const sessionMinted = sessionId !== null;");
    // 8 saveContact call sites: each of their buttons carries
    // !sessionMinted in its disabled prop. Skip / Finish setup are
    // NOT gated here — they call submitStep, which already no-ops
    // when there is no session yet, and the got-it bug test pins
    // them as gated only by loading.
    // On the unfixed page none of them did, so a fast Continue
    // tap reached saveContact with a null sessionId.
    const gated = src.match(/disabled=\{[^}]*!sessionMinted[^}]*\}/g) ?? [];
    expect(gated.length).toBe(8);
    // The two trial buttons go to Stripe Checkout (startCheckout).
    const saveContactCalls = src.match(/await (saveContact|startCheckout)\(/g) ?? [];
    expect(saveContactCalls.length).toBe(8);
  });
});
