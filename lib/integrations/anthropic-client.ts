/**
 * Anthropic client — server-side only (DEPLOY.md Step 3, Master Prompt
 * I.5, I.12, II.2).
 *
 * The single place that knows about the Anthropic Messages API. Every
 * model call site (onboarding, audit, documents, freeze, command
 * center) goes through `callAnthropic` here; nothing else touches
 * api.anthropic.com. Plain `fetch` — no SDK dependency.
 *
 * Rules:
 * - The key comes only from `process.env.ANTHROPIC_API_KEY`, read at
 *   call time, server-side only (`typeof window === "undefined"`
 *   guard). It is never returned, never logged, and never appears in
 *   any error message, diagnostic, or API response. Error messages
 *   carry the HTTP status only — never a response body.
 * - Default model is `claude-haiku-5-5` (Haiku-class). michael
 *   decided Haiku at all call sites on 2026-11-18 (cheaper/faster,
 *   working live) — that decision stands, and the code default now
 *   matches it (S7-i; the old Sonnet default is superseded).
 *   `ANTHROPIC_MODEL` overrides it as the global fallback. Every
 *   call site also passes an explicit `model` (the resolved
 *   `getAnthropicModel()`), so the effective model is Haiku
 *   everywhere unless a call site specifies otherwise. No other
 *   model id is assumed.
 * - 30-second timeout per call (AbortController), raised from the
 *  spec's II.2 eight seconds by michael 2026-11-18: the connection
 *  alone takes ~7-8s from Render, so 8s cut every call off.
 *   rule. A call that fails — non-2xx, timeout, invalid JSON, missing
 *   text content — returns a typed failure; this module never throws
 *   into a caller and never fabricates a model response.
 * - Plain global fetch, no dispatcher (2026-11-21, P0-URGENT):
 *   a dedicated undici@8 Agent passed as the fetch dispatcher
 *   broke EVERY model call live: Node 24's built-in fetch rejects
 *   an undici@8 Agent with `InvalidArgumentError: invalid
 *   onRequestStart method` before any network (proven by local
 *   repro; live /api/status showed 4/4 failures, lastCallMs 2).
 *   The "0.8s steps" seen 2026-11-20 23:36 – 2026-11-21 01:49 were
 *   the failure fallback, not keep-alive working. Do NOT re-add a
 *   dispatcher, and do NOT try undici's own fetch — that path
 *   failed in repro too. The P1-1 optimistic fallback already
 *   covers the user-facing wait; model calls just need to work.
 * - Tests inject a fake fetch via `__setAnthropicFetchForTests`; no
 *   test ever calls the live API and no real key ever appears in a
 *   test.
 */

export const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
export const ANTHROPIC_VERSION = "2023-06-01";
/** Haiku-class default, per michael's 2026-11-18 decision (S7-i):
 *  Haiku at all call sites. Supersedes the earlier Sonnet default. */
export const ANTHROPIC_DEFAULT_MODEL = "claude-haiku-5-5";
/** Spec II.2 names an eight-second limit. That limit was raised to
 *  thirty seconds by michael's decision 2026-11-18: the connection to
 *  api.anthropic.com alone takes ~7-8s from Render, so the 8s bound
 *  cut every call off before Anthropic could answer (verified live:
 *  every real step timed out at 8000ms with the key valid). Thirty
 *  seconds leaves ~22s for generation after the connection. A call
 *  that exceeds it still fails and the caller falls back. */
export const ANTHROPIC_TIMEOUT_MS = 30_000;

export type AnthropicCallResult =
  | {
      ok: true;
      /** The model's text output (text blocks joined). */
      text: string;
      model: string;
      inputTokens: number;
      outputTokens: number;
      /** Why the model stopped ("end_turn", "max_tokens", ...). Null when the response carried none. */
      stopReason: string | null;
      /** Content-block types in order ("thinking", "text", ...). Callers use this to tell a truncation (max_tokens + a thinking block) from a plain bad reply. */
      blockTypes: string[];
    }
  | {
      ok: false;
      reason: "not_configured" | "timeout" | "http_error" | "invalid_response";
      /** Safe to surface: never contains the key or a response body. */
      message: string;
    };

/**
 * One content block in a Messages API message. A message is either a
 * plain string (the original path — every existing call site) or an
 * array of blocks: text plus, for report reading, a base64 PDF
 * document block or a base64 image block (png / jpeg / webp). Blocks
 * are sent verbatim in the request body; the client never decodes
 * them, so file bytes pass through untouched and are never logged.
 */
export type AnthropicContentBlock =
  | { type: "text"; text: string }
  | {
      type: "document";
      source: { type: "base64"; media_type: "application/pdf"; data: string };
    }
  | {
      type: "image";
      source: {
        type: "base64";
        media_type: "image/png" | "image/jpeg" | "image/webp";
        data: string;
      };
    };

export type AnthropicMessageContent = string | AnthropicContentBlock[];

export interface AnthropicCallOptions {
  /** System prompt (II.4 for the wizard; short task prompt elsewhere). */
  system?: string;
  messages: { role: "user" | "assistant"; content: AnthropicMessageContent }[];
  maxTokens: number;
  /** No sampling parameters are ever sent — there is no
   *  temperature / top_p / top_k field on this interface on
   *  purpose. Claude 4.7 and later models (this app runs
   *  claude-haiku-5-5) accept ONLY the default sampling values:
   *  any non-default temperature, top_p, or top_k is rejected
   *  with HTTP 400, on API version 2023-06-01 as well as
   *  2026-10-21. The fix round of 2026-11-21 passed
   *  temperature 0.2 on the wizard render and every wizard call
   *  failed live with HTTP 400 (7 of 7, 2026-11-22 walk) while
   *  the calls without it succeeded. Determinism is steered
   *  through the prompt (compact-output instructions, per-field
   *  caps), never through a sampling parameter. Do NOT re-add
   *  one: the 400 carries no body, so the next failure would
   *  look identical to this one. */
  /** Overrides ANTHROPIC_MODEL / the default for this call. */
  model?: string;
  /** Sends `thinking: {type: "disabled"}` (2026-11-22). The default
   *  model thinks on its own; on a dense 5-page report chunk it spent
   *  the whole 16,384-token output on thinking and returned no answer
   *  (live: "stop_reason max_tokens; content blocks: thinking"), so a
   *  whole bureau's accounts were lost. Extraction is a transcription
   *  task and needs every output token for the JSON. If the API ever
   *  rejects the parameter (HTTP 400), the call is repeated once
   *  without it and the parameter is not sent again in this process. */
  disableThinking?: boolean;
  /** Overrides ANTHROPIC_TIMEOUT_MS for this call (tests use a small
   *  value to prove the timeout path without waiting 8 seconds). */
  timeoutMs?: number;
}

export interface AnthropicDiagnostic {
  at: string;
  reason: Exclude<AnthropicCallResult, { ok: true }>["reason"];
  message: string;
}

type FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}>;

let testFetch: FetchFn | null = null;
let diagnostics: AnthropicDiagnostic[] = [];
const MAX_DIAGNOSTICS = 50;
/** Calls attempted this process, and how long the last one took
 *  (milliseconds from call to settlement — success or failure).
 *  In-memory only, like the diagnostics; surfaced in /api/status so
 *  a slow or skipped call is visible instead of inferred from timing. */
let callsAttempted = 0;
let lastCallMs: number | null = null;

export function getAnthropicCallStats(): { callsAttempted: number; lastCallMs: number | null } {
  return { callsAttempted, lastCallMs };
}
/** While true, callAnthropic returns not_configured without calling
 *  the API. Fixture builders set this while seeding synthetic data,
 *  mirroring suspendMirror() in the Supabase client: synthetic runs
 *  must never spend a real model call. */
let callsSuspended = false;

export function suspendAnthropicCalls(): void {
  callsSuspended = true;
}

export function resumeAnthropicCalls(): void {
  callsSuspended = false;
}

export function areAnthropicCallsSuspended(): boolean {
  return callsSuspended;
}

export function __setAnthropicFetchForTests(fetchFn: FetchFn | null): void {
  testFetch = fetchFn;
}

export function __resetAnthropicForTests(): void {
  testFetch = null;
  diagnostics = [];
  callsSuspended = false;
  callsAttempted = 0;
  lastCallMs = null;
}

export function getAnthropicDiagnostics(): AnthropicDiagnostic[] {
  return [...diagnostics];
}

/**
 * Record a diagnostic from a caller that observed a model-output
 * problem (e.g. the wizard's II.5 validation rejecting an otherwise
 * successful call). The message must carry structural facts only —
 * never the key, a response body, or model prose.
 */
export function recordAnthropicDiagnostic(reason: AnthropicDiagnostic["reason"], message: string): void {
  recordDiagnostic(reason, message);
}

function recordDiagnostic(reason: AnthropicDiagnostic["reason"], message: string): void {
  diagnostics.push({ at: new Date().toISOString(), reason, message });
  if (diagnostics.length > MAX_DIAGNOSTICS) diagnostics = diagnostics.slice(-MAX_DIAGNOSTICS);
}

export function isAnthropicConfigured(): boolean {
  if (typeof window !== "undefined") return false;
  return Boolean(process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY.length > 0);
}

export function getAnthropicModel(): string {
  const override = process.env.ANTHROPIC_MODEL;
  return override && override.length > 0 ? override : ANTHROPIC_DEFAULT_MODEL;
}

function extractText(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const content = (body as { content?: unknown }).content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const block of content) {
    if (block && typeof block === "object" && (block as { type?: unknown }).type === "text") {
      const text = (block as { text?: unknown }).text;
      if (typeof text === "string") parts.push(text);
    }
  }
  if (parts.length === 0) return null;
  return parts.join("");
}

function readUsage(body: unknown): { inputTokens: number; outputTokens: number } {
  if (!body || typeof body !== "object") return { inputTokens: 0, outputTokens: 0 };
  const usage = (body as { usage?: unknown }).usage;
  if (!usage || typeof usage !== "object") return { inputTokens: 0, outputTokens: 0 };
  const input = (usage as { input_tokens?: unknown }).input_tokens;
  const output = (usage as { output_tokens?: unknown }).output_tokens;
  return {
    inputTokens: typeof input === "number" ? input : 0,
    outputTokens: typeof output === "number" ? output : 0,
  };
}

/**
 * Structural facts about a response that carried no usable text —
 * the diagnostic for "Anthropic returned no text content"
 * (defect 3, 2026-11-21). The bare message cannot say whether the
 * call was truncated, refused, or answered empty, and three such
 * failures in one live walk stayed unattributed for exactly that
 * reason. Only structural facts: stop_reason, the content block
 * types (an empty text block is named as such), and the output
 * token count — never a response body or model prose. How to read
 * it: `stop_reason max_tokens` with output near the call's cap
 * means the reply was cut off before it produced text (raise the
 * cap or shorten the prompt — the cap is a per-call choice, see
 * the call sites); `stop_reason end_turn` with no blocks and 0
 * output tokens is an empty reply from the API, consistent with a
 * transient provider response, and the caller falls back.
 */
function readResponseShape(body: unknown): { stopReason: string | null; blockTypes: string[] } {
  if (!body || typeof body !== "object") return { stopReason: null, blockTypes: [] };
  const record = body as Record<string, unknown>;
  const stopReason = typeof record.stop_reason === "string" ? record.stop_reason : null;
  const blocks = Array.isArray(record.content) ? record.content : [];
  const blockTypes = blocks.map((block) => {
    if (!block || typeof block !== "object") return "unknown";
    const type = (block as { type?: unknown }).type;
    if (type === "text") {
      const text = (block as { text?: unknown }).text;
      return typeof text === "string" && text.length === 0 ? "text(empty)" : "text";
    }
    return typeof type === "string" ? type : "unknown";
  });
  return { stopReason, blockTypes };
}

function describeNoText(body: unknown): string {
  if (!body || typeof body !== "object") return "response was not an object";
  const { stopReason, blockTypes } = readResponseShape(body);
  const usage = readUsage(body);
  return `stop_reason ${stopReason ?? "unknown"}; content blocks: ${blockTypes.length > 0 ? blockTypes.join(", ") : "none"}; output ${usage.outputTokens} tokens`;
}

/**
 * One Messages API call. Returns a typed result; never throws.
 * The key is sent only as the `x-api-key` header and never appears in
 * any returned value.
 */
let thinkingParamRejected = false;

export function __resetThinkingParamForTests(): void {
  thinkingParamRejected = false;
}

export async function callAnthropic(options: AnthropicCallOptions): Promise<AnthropicCallResult> {
  const sendThinkingOff = options.disableThinking === true && !thinkingParamRejected;
  const result = await callAnthropicOnce(options, sendThinkingOff);
  if (sendThinkingOff && !result.ok && result.reason === "http_error" && /HTTP 400\b/.test(result.message)) {
    thinkingParamRejected = true;
    return callAnthropicOnce(options, false);
  }
  return result;
}

async function callAnthropicOnce(options: AnthropicCallOptions, sendThinkingOff: boolean): Promise<AnthropicCallResult> {
  if (callsSuspended) {
    return {
      ok: false,
      reason: "not_configured",
      message: "Model calls are suspended while synthetic fixture data is seeding.",
    };
  }
  // Count the attempt (and its wall-clock duration) before any early
  // return: a step that never reaches the fetch must be visible as
  // "not attempted", not as a slow call.
  callsAttempted += 1;
  const startedAt = Date.now();
  const apiKey = typeof window === "undefined" ? process.env.ANTHROPIC_API_KEY : undefined;
  if (!apiKey || apiKey.length === 0) {
    const result: AnthropicCallResult = {
      ok: false,
      reason: "not_configured",
      message: "Anthropic is not connected — no ANTHROPIC_API_KEY on file.",
    };
    recordDiagnostic("not_configured", result.message);
    lastCallMs = Date.now() - startedAt;
    return result;
  }
  const model = options.model ?? getAnthropicModel();
  const timeoutMs = options.timeoutMs ?? ANTHROPIC_TIMEOUT_MS;
  const controller = new AbortController();
  // Race the fetch against a timeout rejection: aborting the
  // controller alone does not settle a fetch that ignores the
  // signal, so the race is what guarantees the 30-second bound.
  // One timer owns both the abort and the rejection.
  let rejectTimeout: (error: Error) => void = () => undefined;
  const timeout = new Promise<never>((_, reject) => {
    rejectTimeout = reject;
  });
  const timer = setTimeout(() => {
    controller.abort();
    rejectTimeout(new Error("anthropic-timeout"));
  }, timeoutMs);
  try {
    const fetchFn: FetchFn =
      testFetch ??
      ((url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) =>
        fetch(url, init) as Promise<{
          ok: boolean;
          status: number;
          text: () => Promise<string>;
        }>);
    const response = await Promise.race([
      fetchFn(ANTHROPIC_API_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": ANTHROPIC_VERSION,
        },
        body: JSON.stringify({
          model,
          max_tokens: options.maxTokens,
          ...(options.system ? { system: options.system } : {}),
          ...(sendThinkingOff ? { thinking: { type: "disabled" } } : {}),
          messages: options.messages,
        }),
        signal: controller.signal,
      }),
      timeout,
    ]);
    if (!response.ok) {
      // Status only — the error body is never copied into the message.
      const message =
        response.status === 401
          ? "Anthropic rejected the request (HTTP 401) — the API key is invalid or revoked."
          : response.status === 429
            ? "Anthropic rate-limited the request (HTTP 429)."
            : `Anthropic returned HTTP ${response.status}.`;
      const result: AnthropicCallResult = { ok: false, reason: "http_error", message };
      recordDiagnostic("http_error", message);
      return result;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(await response.text());
    } catch {
      const result: AnthropicCallResult = {
        ok: false,
        reason: "invalid_response",
        message: "Anthropic returned a response that is not valid JSON.",
      };
      recordDiagnostic("invalid_response", result.message);
      return result;
    }
    const text = extractText(parsed);
    if (text === null || text === "") {
      // No usable text: either no text blocks at all, or text
      // blocks that are all empty (a reply cut off before it
      // produced a token reads as an empty text block). An empty
      // reply is not a successful call: previously it returned
      // ok:true with text "", and callers misreported it downstream
      // as "not valid JSON" instead of naming the empty reply.
      const result: AnthropicCallResult = {
        ok: false,
        reason: "invalid_response",
        message: "Anthropic returned no text content.",
      };
      recordDiagnostic("invalid_response", `Anthropic returned no text content (${describeNoText(parsed)}).`);
      return result;
    }
    const usage = readUsage(parsed);
    const { stopReason, blockTypes } = readResponseShape(parsed);
    return {
      ok: true,
      text,
      model,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      stopReason,
      blockTypes,
    };
  } catch (error) {
    if (
      (error instanceof Error && error.name === "AbortError") ||
      (error instanceof Error && error.message === "anthropic-timeout")
    ) {
      const result: AnthropicCallResult = {
        ok: false,
        reason: "timeout",
        message: `Anthropic call exceeded ${timeoutMs}ms and was abandoned.`,
      };
      recordDiagnostic("timeout", result.message);
      return result;
    }
    const result: AnthropicCallResult = {
      ok: false,
      reason: "http_error",
      message: "Anthropic call failed before a response arrived.",
    };
    recordDiagnostic("http_error", result.message);
    return result;
  } finally {
    clearTimeout(timer);
    lastCallMs = Date.now() - startedAt;
  }
}
