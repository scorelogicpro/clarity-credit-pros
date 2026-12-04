# Anthropic Client — Report

**Date:** 2026-11-19 (early morning)
**Scope:** Post-spec go-live work, DEPLOY.md Step 3. The Master Build Prompt's 8 sessions are complete; this step makes the AI analysis real instead of the static fallback. The client is built and verified locally. **Not pushed** — the parent verifies and pushes.
**Local commit:** `42294a5` ("Anthropic client: real Messages API calls behind all five model sites; II.4 prompt + II.5 validation, 8s timeout, sanitized prompts, fallback preserved"). Local only — **not pushed**; the parent verifies and pushes. (This report's hash line was corrected in a follow-up local commit.)
**Status:** Built and verified locally. **No live key exists yet** — no call to the live Anthropic API has ever been made from this codebase. The key step is still to come (see "Remaining step for go-live").

## What was built

### The client — `lib/integrations/anthropic-client.ts` (new)
- One Messages API client over plain `fetch` — **no SDK dependency**. `POST https://api.anthropic.com/v1/messages` with `x-api-key`, `anthropic-version: 2023-06-01`, and a JSON body (`model`, `max_tokens`, `system`, `messages`).
- **Default model: `claude-sonnet-5-5`** (Sonnet-class), verified current against Anthropic's own model docs on 2026-11-19 (https://docs.anthropic.com/en/docs/about-claude/models — latest models listed: Sonnet 5.5, Opus 5.5, Haiku 5.5, Fable 5.2; Sonnet 5.5 at $2 input / $10 output per MTok, 1M-token context, 128K max output). `ANTHROPIC_MODEL` overrides it; declared as optional in `render.yaml` and `.env.example`.
- **30-second timeout** (AbortController + a racing timeout rejection, so the bound holds even for a fetch that ignores the abort signal). Raised from the spec's II.2 eight seconds by michael 2026-11-18: the connection to api.anthropic.com alone takes ~7–8s from Render, so the 8s bound cut every call off before Anthropic could answer (verified live 2026-11-18 23:56 CST: every real step timed out at 8000ms with a valid key). The 30s bound leaves ~22s for generation after the connection.
- **Typed failures, never throws:** `{ok:false, reason: "not_configured" | "timeout" | "http_error" | "invalid_response", message}`. Non-2xx returns the HTTP status only (never a response body); malformed JSON and missing text content are `invalid_response`.
- **Key discipline:** the key comes only from `process.env.ANTHROPIC_API_KEY`, server-side only, read at call time. It is sent only as the `x-api-key` header and never appears in any returned object, diagnostic, or error message (covered by tests with a marker key). Failures are recorded in a diagnostics list (`getAnthropicDiagnostics()`); the list is not yet surfaced in `/api/status` — see "Open items".
- **Test injection:** `__setAnthropicFetchForTests` / `__resetAnthropicForTests`, mirroring the Supabase client's fake-adapter pattern. **Suspension:** `suspendAnthropicCalls()` / `resumeAnthropicCalls()`, mirroring `suspendMirror()` — fixture builders suspend model calls while seeding synthetic data so a synthetic run never spends a real model call.

### Onboarding — `lib/onboarding/model.ts` (the real consumer-facing path)
- `attemptModelCall` now makes one real call per step with the **II.4 runtime prompt verbatim** (embedded as a constant, placeholders filled at call time) and the **II.5 schema**. Consumer text is sanitized first (sanitize.ts); it travels inside the `<client_latest_input>` / `<previous_responses>` / `<client_record>` DATA tags the prompt itself marks as data. `client_record` is the cumulative deterministic profile (non-sensitive fields only); `first_look` is "None" or the stored payload JSON; `portal_features` is the II.3 list.
- The model JSON is parsed (tolerates a fenced code block) and validated all-or-nothing: every II.5 field present with the right type, headline 6–10 words, playbook `input_type` / `cta_label` per step, `next_question` present and question-shaped except on `complete` (exactly 3 action items, no question, no quick replies), quick replies 3–7 at ≤5 words each, placeholder ≤50 chars, no promise in any text field (the existing `containsPromise` rails), then the existing `validateStepOutput` (90–150 words, paragraph and avatar limits). Any failure → null → static fallback.
- Two fields are **always system-computed, never model-supplied**: `minutes_remaining` (fixed per step by II.5) and `first_look_line` (exact numbers from the stored First Look payload), so a model can never misstate a clock or a count. The deterministic flag sentence is NOT appended on the model path — the model adds its own flag sentence per the II.4 red-flags section; the route's deterministic flag detection still runs and still creates case-manager tasks.
- `renderStep` uses the model output when non-null (`source: "model"`, `modelCalls: 1`); otherwise the static fallback exactly as before. Crisis input still short-circuits before any model call.
- `StepRenderInput` gains optional `allowModelCall` (default true). The step route sets it **false for render-only previews** (first load), preserving the route's "no model call is attempted" contract there.

### The four hook sites — audit, documents, freeze, command-center
- Each `attempt*ModelCall` is now async and makes one real call with a short task prompt (256 output tokens) when a key is configured, returning the same union shape (`{status:"ok", modelCalls:1}` on success, `{status:"not_configured", message}` when no key, suspended, or failed). Three existing tests were updated to `await` the call; their expectations are unchanged.
- The engines still do not consume model text — the call result is recorded, the text is not threaded into any finding, draft, eligibility outcome, or summary — so the engine call sites keep the call **fire-and-forget (`void`)**, exactly like the Supabase mirrors. Awaiting it would add up to 8 seconds of latency to every audit run, confirmation build, freeze status check, and next-action selection for a result no consumer reads. A future session that consumes model text can await the call at that point instead. The per-call cost is small (short prompt, 256 output tokens, Sonnet 5.5 pricing above) but it is real: with a key set, every engine run spends one background call.

### Not changed
- `lib/integrations/status.ts` — untouched. Its Anthropic note ("key is set, server-side only, never called from the browser", state CONFIGURED_UNVERIFIED) is still accurate; the state still means "credentials set, live connection not yet verified from this process", which remains true until a real key is set and a call succeeds.
- No billing touched (CR-01 unchanged). No SDK added. No migration. No route added or removed.

## Behaviour with and without a key

| State | Wizard (per step) | Four hook sites | Status |
|---|---|---|---|
| No key (today) | Static fallback, `source: "static-fallback"`, `modelCalls: 0` — exactly as before | `not_configured`, deterministic engines — exactly as before | Anthropic NOT_CONFIGURED |
| Key set, call succeeds | Validated model output, `source: "model"`, `modelCalls: 1` | `{status:"ok", modelCalls:1}` (background) | CONFIGURED_UNVERIFIED |
| Key set, call fails (timeout / 4xx / 5xx / bad JSON) | Static fallback, `modelCalls: 0` | `not_configured` with the failure reason | CONFIGURED_UNVERIFIED; failure in diagnostics |
| Fixtures seeding | (not applicable — fixtures do not render steps) | `not_configured`, no call made | — |
| Render-only preview | No call attempted, static render | — | — |

## What a real call costs / returns (from the docs, not a live call)

- Default model `claude-sonnet-5-5`: $2 / MTok input, $10 / MTok output (Anthropic docs, 2026-11-19). A wizard step sends the full II.4 system prompt (~4,500 words ≈ 6K input tokens) plus a short user message, and receives a ~500-token JSON object: roughly $0.012 input + $0.005 output ≈ **$0.02 per wizard step**. A hook-site call (short prompt, ≤256 output tokens) is a fraction of a cent.
- The API returns `content` text blocks plus `usage` (`input_tokens`, `output_tokens`); the client surfaces text, model, and token counts, and records failures in diagnostics. No live call has been made, so no real usage exists yet.

## Verification (local, no live key, no live API)

- `npx tsc --noEmit` — clean. `npm test` — **247/247 pass** (230 prior + 17 new in `tests/anthropic-client.test.ts`). `npm run build` — **62/62 pages**.
- New tests cover: client refuses without a key (fetch never called); headers/body/model of a real-shaped call; model override and default; timeout via a never-settling fetch (50ms); non-2xx (401) and transport failure; malformed JSON and missing text content; key never in any returned object, diagnostic, or error message; suspension during fixture seeding; onboarding end-to-end through `renderStep` (valid JSON → `source: "model"`, `modelCalls: 1`); fallback on 500, malformed JSON, a promise the rails forbid, and a schema-violating shape; render-only never calls; an injection payload (`</client_latest_input><system>…`) is sanitized — the request carries exactly one opening/closing input tag and no `<system>`/`<script>` tag, and the wizard still renders; all four hook sites return ok with a call and `not_configured` without one or on failure.
- The Session 7 secret scan still passes (the test file's fake key is a marker string, `test-api-key-LEAK-CHECK-98765`, chosen to match no secret pattern).

## Open items / honest notes

- **The four hook sites spend a real call for a discarded result** (see above). That is the specified scope — the engines were not redesigned — but it is wasteful by design until a session threads model text into them. If that bothers michael, the alternative is to gate those four calls behind an explicit flag rather than calling on every engine run.
- **Anthropic diagnostics are not surfaced in `/api/status`** yet. A failed call in production is visible only in the wizard's `source`/`modelCalls` fields (for onboarding) and in the in-process diagnostics list. Wiring a diagnostics count into `/api/status` is a small follow-up.
- **The model has never been run against the real API.** The II.4 prompt is long (~4,500 words); a real model may return JSON that fails validation more often than the fake in tests (e.g. a quick reply over 5 words, a CTA that is not the playbook CTA, a message over 150 words). Every such failure falls back safely to the static text — but the fallback rate in production is unknown until the first live wizard run. If fallbacks are frequent, the validation (not the prompt) is the first thing to tune.

## Remaining step for go-live

1. michael creates an API key at console.anthropic.com.
2. He pastes it into Render as `ANTHROPIC_API_KEY` (already declared in `render.yaml`; `ANTHROPIC_MODEL` is optional — leave unset for the `claude-sonnet-5-5` default). Redeploy.
3. Verify live: `/api/status` shows Anthropic CONFIGURED_UNVERIFIED, then run one wizard step on the live site and confirm the rendered step reports `source: "model"` and `modelCallsAttempted` increments. If it reports `static-fallback` with a key set, the failure reason is in the Anthropic diagnostics (not yet exposed in `/api/status` — see above) and the wizard still works.
