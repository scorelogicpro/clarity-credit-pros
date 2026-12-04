# Email + SMS delivery for the MUSE OS notification engine — build report

**Status: built and verified locally. NOT pushed, NOT deployed, NO Render env vars set, NO real email or text sent.**

Date: 2026-11-19. Local build only; the next step is michael pasting the nine env vars below into this service's Render environment (the `muse-ai-credit-enforcement-os` service — not the Growth OS), then a live send test.

## What was built

### SMTP email — `lib/integrations/smtp-client.ts` (new)
Raw SMTP over Node's built-in `net` / `tls` modules. No new dependencies (same precedent as the Anthropic client: plain fetch / stdlib only). Mirrors the Growth OS Python adapter (`~/workspace/credit-enforcement/phase-1/growth_os/smtp_provider.py`):

- Port 465 implicit TLS; port 587 STARTTLS; any other port uses STARTTLS only when `SMTP_STARTTLS=1`, otherwise plain SMTP is refused (permanent failure, no connection opened).
- EHLO (re-issued after STARTTLS), AUTH LOGIN, MAIL FROM / RCPT TO / DATA, multiline server replies, dot-stuffing applied exactly once, CRLF line endings throughout.
- **250 acceptance is the only success evidence.** The returned `providerResponse` is the server's 250 line.
- 15-second timeout per operation; transient failures (4xx replies, timeouts, connection errors) retry up to 3 attempts; permanent failures (5xx, auth failure, bad config) return immediately.
- The password is never in any returned object, diagnostic, or error message. Fake-transport injection for tests (`__setSmtpConnectorForTests` / `__resetSmtpForTests`, same pattern as the Anthropic client's fake fetch), plus suspend/resume for fixture seeding.
- Multipart `text/plain` + `text/html`, `Message-ID: <uuid@creditenforcement.app>`, `List-Unsubscribe: <mailto:{from}?subject=Unsubscribe>`.

### Twilio SMS — `lib/integrations/twilio-client.ts` (new)
Plain `fetch`, no SDK. `POST https://api.twilio.com/2010-04-01/Accounts/{AccountSid}/Messages.json`, HTTP Basic auth (Account SID as username, Auth Token as password), `application/x-www-form-urlencoded` body with `From` (the Twilio number), `To` (consumer phone, E.164), `Body` (the message text). 15-second timeout.

- **Success only on HTTP 201 with a Message SID in the response.** A 201 without a SID is a failure.
- 429 / 5xx / timeout / network error = transient, retry max 3 attempts. Other 4xx = permanent, fail immediately. 401/403 = `TWILIO_AUTH_FAILED`.
- The Auth Token is never in any returned object, diagnostic, or error message. Fake-fetch injection for tests (`__setTwilioFetchForTests` / `__resetTwilioForTests`).

### Notification engine wiring — `lib/command-center/notifications.ts`
`fireNotification` and `fireEventNotification` are now `async` (all callers updated: the API route, the scenario fixture builder, and the 7 session-5 test call sites). The recorded attempt now reflects the real outcome:

- **Email channel** (after the existing gates — digest, unsubscribe, quiet hours): unconfigured → `not_sent_provider_not_configured`; configured but no address → `blocked_no_email_on_file`; SMTP 250 → `sent_email` with the 250 line; any other outcome → `failed_email` with the safe error reason (no password, no body).
- **Text channel** (after the existing gates — digest, text consent / STOP revocation, quiet hours): unconfigured → `not_sent_provider_not_configured`; configured but no phone → `blocked_no_phone_on_file`; malformed phone (not E.164) → `failed_text`; Twilio 201 + SID → `sent_text` with the Message SID; any other outcome → `failed_text` with the safe reason.
- **SMS body = the notification's lock-screen preview, not the full body.** The preview is designed with no creditor/agency names and no identifiers, and SMS shows on lock screens. The email body is the full text + the relative Command Center link.
- Recipient addresses are optional parameters (`emailAddress?`, `phoneNumber?`) supplied by the server-side caller only. The API route does **not** accept them in the request body (that would be a spam vector). No consumer email or phone is stored anywhere in the MUSE OS today (see "The address gap" below).

### New delivery statuses — `lib/command-center/types.ts`
`sent_email`, `failed_email`, `blocked_no_email_on_file`, `sent_text`, `failed_text`, `blocked_no_phone_on_file`. The honesty comment at the top of the type was updated: a notification is never recorded "sent" without SMTP 250 / Twilio 201 evidence.

### Status endpoint — `lib/integrations/status.ts`
`/api/status` (still `force-dynamic`) now reports:
- **Email (SMTP)**: `CONFIGURED_UNVERIFIED` when `SMTP_HOST` + `SMTP_USER` + `SMTP_PASSWORD` are set, else `NOT_CONFIGURED`.
- **SMS (Twilio)**: `CONFIGURED_UNVERIFIED` when `TWILIO_ACCOUNT_SID` + `TWILIO_AUTH_TOKEN` + `TWILIO_FROM_NUMBER` are all set, else `NOT_CONFIGURED`.

### Config — `.env.example`, `render.yaml`, `DEPLOY.md`
All nine vars declared as empty placeholders / `sync: false` (no values). DEPLOY.md Step 3's email/SMS bullet now describes the built behavior.

## Env vars michael must paste (Render → this service, NOT the Growth OS)

**Email — info@creditenforcement.app mailbox (Namecheap Private Email):**

| Var | Value to paste |
|---|---|
| `SMTP_HOST` | `mail.privateemail.com` |
| `SMTP_PORT` | `465` (SSL) or `587` (STARTTLS) |
| `SMTP_USER` | `info@creditenforcement.app` |
| `SMTP_PASSWORD` | the info@ mailbox password — **not on file anywhere; never invented or recorded** |
| `SMTP_FROM` | `info@creditenforcement.app` (may be left unset — defaults to `SMTP_USER`) |
| `SMTP_STARTTLS` | leave unset for 465/587; set to `1` only if using another port with STARTTLS |

**SMS — from michael's Twilio account (none on file):**

| Var | Value to paste |
|---|---|
| `TWILIO_ACCOUNT_SID` | Account SID from the Twilio Console |
| `TWILIO_AUTH_TOKEN` | Auth Token from the Twilio Console |
| `TWILIO_FROM_NUMBER` | a Twilio phone number with SMS capability, in E.164 (e.g. `+15550001111`) |

Until the password / Twilio values are pasted, both providers report `NOT_CONFIGURED` and every attempt is recorded `not_sent_provider_not_configured` — nothing is sent, nothing is claimed sent.

## Verification (all local, this build)

- `npm test`: **286/286 pass** (252 prior + 34 new).
- `npx tsc --noEmit`: exit 0.
- `npm run build`: exit 0, **62 pages**.
- Secret scan of the diff: clean. The only credential-like strings are the fake `LEAK-CHECK` markers in the new tests (same precedent as the Anthropic tests' `test-api-key-LEAK-CHECK-98765`); no `sk-ant-` strings, no real passwords, no real tokens. No real network calls in any test; no real credentials anywhere.

New tests:
- `tests/smtp-client.test.ts` (12): unconfigured refusal, malformed recipient, 250 success on 465, STARTTLS on 587 with EHLO re-issued, plain-SMTP refusal / `SMTP_STARTTLS=1` allowance, 535 auth failure (permanent, no retry), transient 451 retry-then-success, transient exhaustion after 3 attempts, permanent 550 (no retry), dot-stuffing, non-numeric port, FROM defaulting to the login user. Password never in any returned object or on the wire in plaintext.
- `tests/twilio-client.test.ts` (9): unconfigured refusal, malformed numbers, 201 + SID success (URL, Basic auth header, form body asserted), 201 without SID is a failure, 401 auth failure (permanent, no retry), 400 permanent, 429 retry-then-success, 500 exhaustion after 3 attempts, hanging fetch abandoned at the timeout. Token never in any returned object.
- `tests/notifications-delivery.test.ts` (13): `sent_email` only on 250; `blocked_no_email_on_file` (never connects); unconfigured email; `failed_email` on auth failure; digest / quiet hours / unsubscribe all run before any send; `sent_text` only on 201 + SID; `blocked_no_phone_on_file`; malformed phone → `failed_text` without calling Twilio; unconfigured text; Twilio 400 → `failed_text`; STOP blocks before any send; and a combined regression — with both providers configured but both refusing, no delivery is ever recorded `sent_email` / `sent_text`. Plus a direct regression test for the quiet-hours fix below.

## Defects found and fixed by this build (pre-existing, not introduced by it)

1. **`isQuietHours` never fired (Session 5 bug, `lib/command-center/preferences.ts`).** It called `Number(hourPart)` where `hourPart` is an `Intl.DateTimeFormatPart` object, so `hour` was always `NaN` and every quiet-hours comparison was false — quiet hours were dead code. Fixed to `Number(hourPart.value) % 24`. The new wiring tests caught it: a 02:00 CST notification was being sent instead of held. Regression test added. No Session 5 exit test covered quiet hours, so no exit criterion changed.
2. **Scenario fixture dropped its 10th notification (`lib/command-center/fixtures.ts`).** `fire("package_ready_to_sign", ...)` was not awaited; once `fireEventNotification` became async, `buildScenario` returned before the 10th notification landed (9 fired instead of 10). Fixed with `await`. The session-5 scenario test now passes at 10/10 again.

## What is real vs awaiting

- **Real:** both clients, the engine wiring, the statuses, the `/api/status` entries, the gates (now including a working quiet-hours gate), the 286 passing tests.
- **Awaiting integration:** the info@ mailbox password (Render env, this service) and the three Twilio values (michael's Twilio account). Until then, email/SMS refuse with `PROVIDER_NOT_CONFIGURED`.
- **Not yet verified:** a live send end-to-end (a real notification email / text). That needs the env vars set and a live run — not done, and not attempted here.
- **The address gap:** no consumer email address or phone number is stored anywhere in the MUSE OS (the onboarding profile, the session, and the preferences all carry neither). Until an address source exists (e.g. Supabase Auth email), a configured provider still records `blocked_no_email_on_file` / `blocked_no_phone_on_file` for every consumer. The engine never guesses or invents an address.

## Not in this build (queued, per michael's decisions while this build was in flight)

- **LetterStream mailing** (next provider after email/SMS): customer pays for postage; mail-class choice at send time — first class or certified with return receipt; cost shown before sending. Certified keeps tracking/receipt-date deadlines; first class has no tracking. How the customer pays postage at send time is still open (Stripe is gated by CR-01).
- **Fax via Telnyx** (same document-sending step): Telnyx API credentials + a fax-capable number needed later, none on file.
- **3-bureau report upload** (marketing page + app, both forms: one merged file, or three separate files). The wizard already supports 3 separate uploads; merged-file upload needs bureau segmentation for the §6.8 comparison, and the marketing page has no upload entry point yet.
- **Fortune 500-quality graphics/infographics** on the marketing page and in the app.

## Files changed

- New: `lib/integrations/smtp-client.ts`, `lib/integrations/twilio-client.ts`, `tests/smtp-client.test.ts`, `tests/twilio-client.test.ts`, `tests/notifications-delivery.test.ts`, `EMAIL-REPORT.md`.
- Modified: `lib/command-center/notifications.ts`, `lib/command-center/types.ts`, `lib/command-center/preferences.ts` (quiet-hours fix), `lib/command-center/fixtures.ts` (missing await), `lib/integrations/status.ts`, `app/api/command-center/notifications/route.ts` (await), `tests/session5.test.ts` (7 call sites awaited), `.env.example`, `render.yaml`, `DEPLOY.md`.
- **Not pushed. Not deployed. No env vars set. No real email or text sent.**
