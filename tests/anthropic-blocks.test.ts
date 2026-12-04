/**
 * Anthropic content-block tests — Pass 1, Wave 2.
 *
 * callAnthropic now accepts messages whose content is an array of
 * blocks (text + document / image), sent verbatim to the Messages
 * API so the report reader can send a PDF or a photo of a report.
 * The plain-string path is unchanged: every existing call site keeps
 * sending strings, and this file proves the body still carries them
 * as strings.
 *
 * No real API calls: a fake fetch captures the request body.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
  callAnthropic,
  type AnthropicContentBlock,
} from "@/lib/integrations/anthropic-client";

const FAKE_KEY = "test-api-key-LEAK-CHECK-98765";

type CapturedRequest = {
  url: string;
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal };
};

function anthropicOkResponse(text: string) {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-5-5",
        content: [{ type: "text", text }],
        usage: { input_tokens: 10, output_tokens: 5 },
      }),
  };
}

describe("Anthropic content blocks", () => {
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    __resetAnthropicForTests();
    process.env.ANTHROPIC_API_KEY = FAKE_KEY;
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    __resetAnthropicForTests();
  });

  async function capturedBody(blocks: AnthropicContentBlock[]) {
    const captured: CapturedRequest[] = [];
    __setAnthropicFetchForTests(async (url, init) => {
      captured.push({ url, init });
      return anthropicOkResponse("ok");
    });
    const result = await callAnthropic({
      messages: [{ role: "user", content: blocks }],
      maxTokens: 64,
    });
    expect(result.ok).toBe(true);
    expect(captured.length).toBe(1);
    return JSON.parse(captured[0].init.body) as {
      messages: { role: string; content: unknown }[];
    };
  }

  it("sends a PDF as a document block with media_type application/pdf", async () => {
    const body = await capturedBody([
      { type: "text", text: "Read this report." },
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0xLjQK" } },
    ]);
    const content = body.messages[0].content as unknown[];
    expect(content[0]).toEqual({ type: "text", text: "Read this report." });
    expect(content[1]).toEqual({
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: "JVBERi0xLjQK" },
    });
  });

  it("sends png, jpeg, and webp photos as image blocks", async () => {
    for (const mediaType of ["image/png", "image/jpeg", "image/webp"] as const) {
      const body = await capturedBody([
        { type: "text", text: "Read this photo." },
        { type: "image", source: { type: "base64", media_type: mediaType, data: "aGVsbG8=" } },
      ]);
      const content = body.messages[0].content as unknown[];
      expect(content[1]).toEqual({
        type: "image",
        source: { type: "base64", media_type: mediaType, data: "aGVsbG8=" },
      });
    }
  });

  it("keeps the string-content path sending plain strings", async () => {
    const captured: CapturedRequest[] = [];
    __setAnthropicFetchForTests(async (url, init) => {
      captured.push({ url, init });
      return anthropicOkResponse("ok");
    });
    const result = await callAnthropic({
      messages: [{ role: "user", content: "hi" }],
      maxTokens: 64,
    });
    expect(result.ok).toBe(true);
    const body = JSON.parse(captured[0].init.body) as {
      messages: { role: string; content: unknown }[];
    };
    expect(body.messages[0].content).toBe("hi");
  });

  it("sends a mixed text + document + image message verbatim", async () => {
    const body = await capturedBody([
      { type: "text", text: "First the PDF, then the photo." },
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: "UEZERg==" } },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "UE5H" } },
    ]);
    const content = body.messages[0].content as unknown[];
    expect(content).toHaveLength(3);
    expect((content[1] as { type: string }).type).toBe("document");
    expect((content[2] as { type: string }).type).toBe("image");
  });
});
