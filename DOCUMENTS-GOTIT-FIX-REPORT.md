# Documents "Got it" failure — fix report

**Live bug:** 2026-11-20 ~16:04 CST, found in a real browser walkthrough of the
live onboarding wizard. On the Documents step, answering "None yet" and
clicking "Got it" did not advance and showed the raw error
``Unexpected token '<', "<!DOCTYPE "... is not valid JSON``. The buttons
looked stuck afterwards. Retrying gave the same error. Reloading reset the
wizard; "Skip this step" then advanced normally.

**Commit:** `7b044af` (7 files, +517/−42). Local only — not pushed.
**Verification:** full suite **1126/1126 pass** (1106 baseline + 20 new),
`npx tsc --noEmit` clean, `npm run build` clean, secret scan clean (no
credential patterns, no full SSN, zero "Inlow" in the diff; new files use
synthetic Jordan Lee / Springfield IL only, and the fake Anthropic key is a
marker string, never a credential).

## What the raw error actually was

The client (`app/onboarding/page.tsx`, `postJson`) did `await res.json()`
unconditionally. When the server answers with an HTML page instead of JSON
— a 500 page, or a proxy page during a deploy — that line throws a
`SyntaxError`, and `submitStep` showed the parser's message verbatim via
`setError`. The raw error therefore proves only one thing: **the wizard
received HTML instead of JSON**. It says nothing by itself about which
layer produced the HTML.

## Root cause — what was pinned, and what was not

I drove the real route handler for the documents step with the exact live
answer (`quickReplies: ["None yet"]`, empty text, `multi_select`, real
first name, session advanced through welcome + goals) and extended it
toward the live conditions. Results:

**NOT reproduced — the well-formed path works.** The documents "None yet"
submit succeeds end to end through the real route and advances to
`process`. Skip works too. A ready First Look payload does not break it.
Every model-failure mode falls back cleanly: a model call that throws at
the network level, one that answers non-JSON, and one that answers valid
JSON failing II.5 validation all return 200 with the static fallback.
That is because `callAnthropic` catches all errors (typed failures, never
throws), `attemptModelCall` returns null on any failure, the mirror is
fire-and-forget (`mirrorUpsert` enqueues; it cannot throw into the
route), `ensureHydrated` never rejects into a route, and the static
fallback for the documents step passes II.5 validation (122 words,
first paragraph 367 chars, no question mark in the message, no flag
sentence fires for "None yet"). **No deterministic server-side throw for
the well-formed live path exists in the repo — that part stayed
unreproduced, and I say so plainly.**

**PINNED — one real uncaught-throw path in the exact error chain.**
`firstLookLine` (`lib/onboarding/model.ts`) dereferenced
`payload.reports_missing.join(...)` and `payload.examples[0]` with no
guards. A stored First Look payload missing those arrays throws
`TypeError: Cannot read properties of undefined (reading 'join')`.
`renderStep` calls `firstLookLine` on both the model path
(`buildModelOutput`) and the fallback path, so a malformed payload 500s
the step route for ANY step whose render reaches it — and the client
showed that 500's HTML as the raw parser error observed live. The
payload can arrive malformed because hydration assigns it with a blind
cast (`store.ts`: `session.firstLook = row.payload as FirstLookResult`)
and snapshot hydration carries `firstLook` along with no normalization
— the same file already normalizes old snapshots for `contact`,
`reportDocuments`, and the extraction fields, but never for `firstLook`.
Reproduced by test before the fix; the test now passes.

**Most likely live trigger (correlation, not proof).** The bug was seen at
~16:04 CST; snapshot `5c90f14f` (wizard illustrations + migration 0013)
went live ~16:06 CST, pushed minutes earlier (commits 15:54 CST). The
request plausibly never reached the route at all: during Render's
instance switch the proxy can answer HTML (502/503) instead of JSON.
That fits every observed detail — failure twice in a row inside the
window, success after reload once the new instance was up, and the
earlier steps succeeding before the switch. It cannot be confirmed from
the repo; Render's deploy log for that window would settle it. Either
way, the hardening below makes both causes unobservable to the customer.

## The fix (four layers)

1. **`firstLookLine` tolerates malformed payloads** (`lib/onboarding/model.ts`).
   Missing/non-array `reports_missing` or `examples`, or non-numeric
   counts, degrade to no first-look line (`""`) instead of throwing.
   A malformed stored payload now costs one sentence, never the step.
2. **The step route answers JSON-only on a throw**
   (`app/api/onboarding/step/route.ts`). `POST` is now a thin wrapper
   around the handler: any uncaught throw returns
   `NextResponse.json({ error: "Something went wrong on our side. Try again." }, { status: 500 })`
   (and logs the message server-side). No throw in this route can ever
   again reach the wizard as an HTML page.
3. **The client never parses blindly** (`lib/http/safe-json.ts`, new;
   `app/onboarding/page.tsx`). New shared helpers: `readJsonResponse`
   (checks the content-type, safe-parses, returns null for non-JSON,
   never throws) and `postJson` (throws the plain-words
   "The server didn't answer properly. Try again." for a non-JSON
   answer, the server's own plain-words `error` for a JSON error
   answer). The wizard's local `postJson` is replaced by the import,
   and every other `res.json()` in the page is converted: identity
   upload/remove, session resume (a non-JSON answer is treated like a
   broken link and starts fresh), extraction poll on resume, cached
   step render on resume, First Look refresh, extraction poll, and
   Back. No bare `.json()` call remains in the page. One behavior
   note: the `?stored=` note now shows only when the resume actually
   succeeded (it previously ran after a failed-resume fresh start too).
   The identity upload's `FileReader` rejection path is unchanged.
4. **Buttons stay usable after a failed submit.** Verified in code:
   Got it / Back / Skip / Finish are gated only by `loading`
   (`disabled={loading}`), never by the error state, and `submitStep`,
   `loadStep`, and `goBack` each reset `loading` in a `finally` — so a
   failed submit re-enables them. The live "stayed disabled" sighting
   is most plausibly the retry itself: a live submit takes 10–30s
   (model call), during which the buttons are correctly disabled while
   the request is in flight, and the retry then failed the same way.
   No stuck-loading path exists in the code; the regression test pins
   the `disabled={loading}`-only gating and the `finally` resets.

## Regression tests (20 new)

- `tests/documents-gotit-bug.test.ts` (10): (a) documents "None yet"
  submit succeeds end to end through the route and advances to
  `process`; (b) skip succeeds (the live control case); (c) a ready
  First Look payload does not break the submit; (d–f) model call
  throwing / answering non-JSON / answering invalid JSON all fall back
  instead of 500ing; (g) `firstLookLine` tolerates a malformed stored
  payload and `renderStep` still renders the fallback; (h–j) buttons
  usable after a failed submit (no `disabled` by error; Got it / Back /
  Skip gated only by `loading`; all three handlers reset `loading` in
  a `finally`).
- `tests/safe-json.test.ts` (9): `readJsonResponse` returns null for
  HTML, empty, array/scalar, and invalid JSON; `postJson` rejects an
  HTML 500 with exactly the plain-words message (and never the
  `SyntaxError`/`DOCTYPE` text), rejects a JSON error with the server's
  message, resolves a JSON ok body, and rejects an empty body plainly.
- `tests/step-route-hardening.test.ts` (1): with `renderStep` mocked to
  throw, POST returns a 500 whose content-type is JSON and whose error
  is the plain-words message (proves the route can no longer answer
  HTML on a throw).

## Deliberately not done / residuals

- The deterministic live trigger is unproven (see above): if the parent
  can check Render's deploy log for ~16:04 CST on 2026-11-20, that
  settles whether the request ever reached the route.
- `GET /api/onboarding/step` was not wrapped: its client callers already
  guard with `res.ok` / try-catch, and its handler (`getSession` /
  `getRendered`) is pure. If the parent wants the same guarantee there,
  it is the same 6-line wrapper.
- The `firstLookLine` guard treats a malformed payload as "no line";
  it does not repair the stored payload. If a stored payload is found
  malformed in the live DB, the First Look card itself (which reads the
  stored payload directly) may still show nothing for that session —
  the step, letters, and audit are unaffected.
- `console.error` in the route catch logs only the error message
  server-side; nothing sensitive reaches the client.
