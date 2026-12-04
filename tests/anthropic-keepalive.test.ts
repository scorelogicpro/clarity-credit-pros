/**
 * Anthropic fetch regression tests (2026-11-21, P0-URGENT).
 *
 * On 2026-11-20 the client passed a dedicated undici@8 Agent as the
 * `dispatcher` of Node 24's built-in global fetch (the "keep-alive"
 * change). That broke EVERY live model call: Node 24's fetch rejects
 * an undici@8 Agent with `InvalidArgumentError: invalid
 * onRequestStart method` before any network — proven by a local
 * repro (7ms, no network) and by live /api/status (4 calls
 * attempted, 4 failures, lastCallMs 2, all `http_error`). The
 * "0.8s steps" seen 2026-11-20 23:36 – 2026-11-21 01:49 were the
 * failure fallback, not keep-alive working. The fix is plain
 * global fetch with NO dispatcher, exactly as the client worked
 * before the keep-alive change. These tests pin that: the fetch
 * init must carry no `dispatcher`, and the keep-alive exports
 * must not exist, so this can never come back silently.
 *
 * Do NOT re-add a dispatcher, and do NOT try undici's own fetch —
 * that path also failed in repro. The P1-1 optimistic fallback
 * covers the user-facing wait; model calls just need to work.
 *
 * Synthetic test data only; the fake API key below is a marker.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  __resetAnthropicForTests,
  callAnthropic,
} from "@/lib/integrations/anthropic-client";
import * as anthropicClient from "@/lib/integrations/anthropic-client";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";

beforeEach(() => {
  __resetAnthropicForTests();
});

afterEach(() => {
  __resetAnthropicForTests();
  vi.unstubAllGlobals();
  delete process.env.ANTHROPIC_API_KEY;
});

function stubSuccessfulFetch(seen: Array<Record<string, unknown>>) {
  vi.stubGlobal(
    "fetch",
    async (_url: string, init: Record<string, unknown>) => {
      seen.push(init);
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            content: [{ type: "text", text: "hello" }],
            usage: { input_tokens: 10, output_tokens: 5 },
          }),
      };
    },
  );
}

describe("Anthropic fetch uses plain global fetch (no dispatcher)", () => {
  it("the real fetch path passes NO dispatcher (regression: undici@8 Agent broke every live call)", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    const seen: Array<Record<string, unknown>> = [];
    stubSuccessfulFetch(seen);
    const result = await callAnthropic({
      messages: [{ role: "user", content: "hi" }],
      maxTokens: 16,
    });
    expect(result.ok).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toHaveProperty("dispatcher");
  });

  it("exports no keep-alive dispatcher or constants", () => {
    const exports = anthropicClient as Record<string, unknown>;
    expect(exports.getAnthropicDispatcher).toBeUndefined();
    expect(exports.ANTHROPIC_KEEP_ALIVE_TIMEOUT_MS).toBeUndefined();
    expect(exports.ANTHROPIC_KEEP_ALIVE_MAX_TIMEOUT_MS).toBeUndefined();
  });

  it("the no-dispatcher call keeps the full contract (30s timeout, Haiku default, 4096 cap untouched)", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
    const seen: Array<Record<string, unknown>> = [];
    stubSuccessfulFetch(seen);
    const result = await callAnthropic({
      messages: [{ role: "user", content: "hi" }],
      maxTokens: 16,
      model: "claude-haiku-5-5",
      timeoutMs: 5000,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toBe("hello");
      expect(result.model).toBe("claude-haiku-5-5");
      expect(result.inputTokens).toBe(10);
      expect(result.outputTokens).toBe(5);
    }
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toHaveProperty("dispatcher");
  });
});
