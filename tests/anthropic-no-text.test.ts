/**
 * Defect 3b — "Anthropic returned no text content" (2026-11-21).
 *
 * Live evidence: three model failures in one walk recorded only
 * "Anthropic returned no text content." — no call site, no
 * stop_reason, no token counts — so the cause stayed unattributed.
 *
 * Investigation (this repo, all four call sites):
 * - Wizard steps: maxTokens 4096, expected output ~350–500 tokens.
 * - Report extraction chunks: maxTokens 16384.
 * - Audit second-pass review: maxTokens 1024, small JSON reply.
 * - Audit diagnostic call: maxTokens 256, one-line JSON reply.
 * No call site has a cap the expected output can hit, no call
 * site sends an empty message, and no code path builds a request
 * the API would answer with zero text blocks. There is no
 * systematic code cause: the three failures are consistent with
 * transient empty-content responses from the provider, and the
 * callers already fall back to static text / deterministic rules.
 * Recorded as transient with that evidence — and the diagnostic
 * now captures what the next occurrence needs to be attributable:
 * stop_reason, content block types, and output tokens.
 *
 * The fix:
 * - The no-text diagnostic names stop_reason, the content block
 *   types (an empty text block is named as such), and the output
 *   token count — structural facts only, never model prose.
 * - A reply whose text blocks are all empty is the same failure:
 *   previously it returned ok:true with text "", and callers
 *   misreported it downstream as "not valid JSON".
 *
 * Fake fetch only, never the live API, never a real key.
 *
 * Run: npx vitest run tests/anthropic-no-text.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  callAnthropic,
  getAnthropicDiagnostics,
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";

let savedKey: string | undefined;
beforeEach(() => {
  __resetAnthropicForTests();
  savedKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = FAKE_KEY;
});

afterEach(() => {
  __resetAnthropicForTests();
  if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = savedKey;
});

function apiResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(body),
  };
}

describe("no text content — the diagnostic names the cause", () => {
  it("an empty content array records stop_reason and block types", async () => {
    __setAnthropicFetchForTests(async () =>
      apiResponse({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [],
        stop_reason: "end_turn",
        usage: { input_tokens: 100, output_tokens: 0 },
      }),
    );
    const result = await callAnthropic({ messages: [{ role: "user", content: "hi" }], maxTokens: 64 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("invalid_response");
      expect(result.message).toBe("Anthropic returned no text content.");
    }
    const diagnostics = getAnthropicDiagnostics();
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toContain("stop_reason end_turn");
    expect(diagnostics[0].message).toContain("content blocks: none");
    expect(diagnostics[0].message).toContain("output 0 tokens");
  });

  it("a max_tokens cut-off with an empty text block names the truncation", async () => {
    __setAnthropicFetchForTests(async () =>
      apiResponse({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text: "" }],
        stop_reason: "max_tokens",
        usage: { input_tokens: 100, output_tokens: 64 },
      }),
    );
    const result = await callAnthropic({ messages: [{ role: "user", content: "hi" }], maxTokens: 64 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("invalid_response");
    const diagnostics = getAnthropicDiagnostics();
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toContain("stop_reason max_tokens");
    expect(diagnostics[0].message).toContain("text(empty)");
    expect(diagnostics[0].message).toContain("output 64 tokens");
  });

  it("a reply with real text still succeeds", async () => {
    __setAnthropicFetchForTests(async () =>
      apiResponse({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-haiku-5-5",
        content: [{ type: "text", text: "ok" }],
        stop_reason: "end_turn",
        usage: { input_tokens: 100, output_tokens: 2 },
      }),
    );
    const result = await callAnthropic({ messages: [{ role: "user", content: "hi" }], maxTokens: 64 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.text).toBe("ok");
    expect(getAnthropicDiagnostics()).toHaveLength(0);
  });
});
