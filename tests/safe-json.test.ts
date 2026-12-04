/**
 * Safe JSON helpers — live bug 2026-11-20.
 *
 * A non-JSON server answer (an HTML 500 page) must never reach the
 * consumer as a raw parser error. These tests drive postJson /
 * readJsonResponse against real Response objects: HTML, empty,
 * JSON-error and JSON-ok bodies.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import {
  NON_JSON_ERROR_MESSAGE,
  postJson,
  readJsonResponse,
} from "@/lib/http/safe-json";

function htmlResponse(status = 500) {
  return new Response("<!DOCTYPE html><html><body>Server error</body></html>", {
    status,
    headers: { "Content-Type": "text/html" },
  });
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("readJsonResponse", () => {
  it("returns null for an HTML error page instead of throwing", async () => {
    await expect(readJsonResponse(htmlResponse())).resolves.toBeNull();
  });

  it("returns null for an empty body", async () => {
    await expect(readJsonResponse(new Response("", { status: 200 }))).resolves.toBeNull();
  });

  it("returns null for a JSON array or scalar, not an object", async () => {
    await expect(readJsonResponse(jsonResponse([1, 2]))).resolves.toBeNull();
    await expect(readJsonResponse(jsonResponse("hello"))).resolves.toBeNull();
  });

  it("returns null for invalid JSON even with a json content-type", async () => {
    const res = new Response("{not json", { status: 200, headers: { "Content-Type": "application/json" } });
    await expect(readJsonResponse(res)).resolves.toBeNull();
  });

  it("returns the parsed object for a JSON object body", async () => {
    await expect(readJsonResponse(jsonResponse({ a: 1, error: "x" }))).resolves.toEqual({ a: 1, error: "x" });
  });
});

describe("postJson", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("a non-JSON server answer rejects with plain words, never the parser error", async () => {
    vi.stubGlobal("fetch", async () => htmlResponse(500));
    await expect(postJson("/api/onboarding/step", {})).rejects.toThrow(NON_JSON_ERROR_MESSAGE);
    try {
      await postJson("/api/onboarding/step", {});
      expect.unreachable();
    } catch (e) {
      expect(e instanceof Error ? e.message : "").not.toMatch(/Unexpected token|DOCTYPE|is not valid JSON/);
    }
  });

  it("a JSON error answer rejects with the server's own plain-words message", async () => {
    vi.stubGlobal("fetch", async () => jsonResponse({ error: "Session not found." }, 404));
    await expect(postJson("/api/onboarding/step", {})).rejects.toThrow("Session not found.");
  });

  it("a JSON ok answer resolves with the parsed data", async () => {
    vi.stubGlobal("fetch", async () => jsonResponse({ currentStep: "process" }, 200));
    await expect(postJson("/api/onboarding/step", {})).resolves.toEqual({ currentStep: "process" });
  });

  it("an empty body rejects with plain words", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 502 }));
    await expect(postJson("/api/onboarding/step", {})).rejects.toThrow(NON_JSON_ERROR_MESSAGE);
  });
});
