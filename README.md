# Clarity Credit Pros

Consumer credit-report audit and dispute platform by Score Logic Pro LLC — a
clone of the Credit Enforcement app with **MyFreeScoreNow (MFSN) as the
payment gateway and the three-bureau report source**.

## How the MFSN flow works

1. **Free scan** — unchanged: upload reports, see findings, no card.
2. **Enroll** — `POST /api/billing/checkout` returns the MFSN affiliate
   enrollment URL (`MFSN_ENROLL_URL`, C02C2080). The consumer picks a plan
   and pays on MFSN. No card data touches this app.
3. **Link** — `POST /api/billing/mfsn/link` with the MFSN account email and
   both verbatim MFSN consents (FCRA § 1681b(a)(2) written instruction +
   report access). The consent is recorded in `report_pull_authorizations`
   before any pull.
4. **Pull + ingest** — one `fetch-3B-json` call proves the membership, starts
   the plan (`contact.trial.startedAt`, billing `{provider:"mfsn"}`), renders
   each bureau view to labelled text (SSNs masked), and feeds it through the
   same extraction → audit pipeline as an upload. Unchanged reports
   (same MFSN report id) are skipped.
5. **Re-pull** — `POST /api/billing/mfsn/refresh` before each round.
6. **Sync** — daily cron → `POST /api/billing/mfsn/sync`; each member is
   checked weekly. MFSN 404 USER_NOT_FOUND ends the plan; new reports import.
7. **Disconnect** — `POST /api/billing/mfsn/disconnect` or the existing
   "Cancel" action ends the plan here; the membership itself is cancelled
   with MFSN under its Cancellation and Refund Policies.

Only documented MFSN endpoints are called: `auth/login`, `auth/logout`,
`auth/fetch-3B-json`. Enrollment, Payment, Plan Details, Credit Snapshot and
Funding Snapshot APIs stay locked until MFSN enables them.

Client hardening (`lib/integrations/mfsn/client.ts`): single-flight login,
token reuse, one re-login on 401, exponential-backoff retries on 5xx/429/
network, circuit breaker (5 failures / 30 s), typed errors, no payloads or
secrets in logs.

## Configuration

| Var | Purpose |
| --- | --- |
| `BILLING_PROVIDER` | `mfsn` (default) or `stripe` (inherited path) |
| `MFSN_API_EMAIL`, `MFSN_API_PASSWORD`, `MFSN_CLIENT_TOKEN` | Partner API credentials — server env only, dashboard only |
| `MFSN_ENROLL_URL` | Affiliate enrollment link |
| `MFSN_SUBID_PARAM` | Click-attribution parameter, once MFSN confirms its name |
| `MFSN_DEMO` | `true` = SYNTHETIC reports, no MFSN calls (local only) |
| `PAID_ENROLLMENT_ENABLED` | CR-01 flag; plus a `legal_approvals` row, scope `billing:mfsn-membership` |
| `CRON_SECRET` | Auth for the flush and MFSN sync crons |

Local demo:

```bash
npm install
MFSN_DEMO=true BILLING_PROVIDER=mfsn PAID_ENROLLMENT_ENABLED=true npm run dev
# any email links; an email containing "notfound" simulates a non-member
```

## Go-live

1. Apply migration `0019_mfsn_report_pulls.sql` (additive).
2. Set the three MFSN credentials in the Render dashboard (`render.yaml`
   declares them `sync: false`). Leave `MFSN_DEMO` unset.
3. Record counsel's approval: `legal_approvals` row, scope
   `billing:mfsn-membership`; then `PAID_ENROLLMENT_ENABLED=true`.
4. Sync the blueprint to create `clarity-credit-pros-mfsn-sync`.
5. Point `claritycreditpros.com` (placeholder) at the service.

## Open compliance items

- **CROA refund vs. MFSN "no refunds."** 15 U.S.C. § 1679e gives a 3-business-day
  cancellation right; MFSN's payment notice says no refunds apply. The site
  states the cancellation right and defers refunds to MFSN's policy — counsel
  decides whether Clarity reimburses inside that window.
- **CROA advance-fee rule (§ 1679b(b)).** The consumer pays MFSN for monitoring,
  and Clarity is paid a commission. Counsel confirms the structure before the
  gate opens.
- Commission on renewals is unconfirmed with MFSN.

## Tests

`npx vitest run` — includes `tests/mfsn-integration.test.ts` (render,
client, provider, membership, routes, CR-01 gate). All data is SYNTHETIC.

## Inherited architecture (Credit Enforcement OS)

Consumer credit enforcement and identity protection operating system
inside Score Logic Pro. One system, three engines, one consumer record,
one identity vault, one consent ledger, one evidence trail.

- **Engine 1 — Onboarding.** Seven-step adaptive wizard, ~4 minutes.
- **Engine 2 — Forensic Audit & Dispute.** Three-bureau audit, Metro 2 /
  FCRA checks, mail-ready dispute documents, tracking, escalation.
- **Engine 3 — Security Freeze & Identity Protection.** Specialty
  consumer reporting agency freezes, verified by evidence only.

Governing spec: `MUSE_AI_UNIFIED_MASTER_BUILD_PROMPT.md` (Parts I–VIII,
held by the operator; not committed to this repo). Build in eight
sessions, per I.15. One session at a time; the next session does not
start until every exit test of the current session passes.

## Current status — Sessions 0, 1, 2, and 3

Session 0 built: read-only inventory, extend/create map, identity vault
design, consent ledger, append-only audit log, document store,
permissions / Row Level Security design, legal authority library seeded
from Part III §8, and the fixture runner with Part VIII fixtures loaded
as synthetic placeholders.

Session 1 built: the seven-step onboarding wizard (welcome → goals →
documents → process → portal → timeline → complete), persistence,
flags, handoff writers, inline report upload, First Look scanner, and
the guided upload flow. The model is NOT_CONFIGURED, so the wizard
renders the static step-correct fallback server-side and makes no
model call. Report pulls are NOT_CONFIGURED and fall through to
manual upload. First Look runs only on stored extraction rows; with
no extraction it stays pending and shows no placeholder result.

Session 2 built: the forensic audit engine — ingestion (§4, PARTIAL
labelling with comparisons not run named), extraction with permanent
IDs (§5), §6.1–§6.7 checks including §6.3 reporting-period arithmetic
in code, §6.8 three-bureau comparison, §6.9 classification (a
cross-bureau mismatch is an investigative lead, never a confirmed
violation), §6.10 per-account forensic records, legal mapping to
verified library rows only (§8), deliverables A–F, H, J with the §14
quality gate, and VI.3 account cards (Being disputed / Needs your
answer / Looks accurate) at `/audit`. The model is NOT_CONFIGURED, so
the engine runs deterministic rules in code and makes no model call.
No dispute documents are generated — §7 confirmation and §11
documents are Session 3. Storage is LOCAL-ONLY (in-memory);
Supabase is NOT_CONFIGURED. See `SESSION-2-REPORT.md` for the
Session 2 exit-test results (tests 1, 2, 3, 4, 24, 25).

Session 3 built: the documents engine — §7 confirmation cards (one
item at a time, face-of-report items pre-marked ready, "Not sure"
held out), deterministic drafting of §11 documents A–E, G, H, I (and
C, F, J, K where their triggers apply) from confirmed findings only,
the §14 quality gate (retired claims, unverified citations, another
recipient's items, unmasked account numbers, full SSNs, § 1022.43),
signature with open-before-sign, mailing authorization, LetterStream
adapter (NOT_CONFIGURED — provider mailing refuses with
PROVIDER_NOT_CONFIGURED and the manual path records the consumer's
own certified mailing), the §12 tracking log with deadlines
recalculated from the recorded receipt date (30 days, 45 where it
applies), response audit, and the §12 escalation ladder, at
`/documents`. No model call is made; drafting is deterministic rules
in code. Storage is LOCAL-ONLY (in-memory); Supabase is
NOT_CONFIGURED. See `SESSION-3-REPORT.md` for the Session 3
exit-test results (tests 5, 6, 7, 8, 9, 10, 26, 27).

- **Session 4 — Freeze and identity protection** (Part IV, Modules
  1–16): the 14-agency intelligence database plus the three nationwide
  bureaus, eligibility engine, disclosure retrieval and analysis,
  individualized freeze requests, authorized submission with the
  consumer-action manual path, the Module 9 verification engine (a
  freeze is confirmed only from stored evidence with an effective date
  and a source), fraud alerts, Identity Protection Mode, temporary
  lifts and permanent removals, follow-ups, regulatory escalation, and
  the completion report — at `/freeze` and `/identity-protection`.
  No provider is connected; nothing is simulated. See
  `SESSION-4-REPORT.md` for the Session 4 exit-test results (tests
  11, 12, 13, 14, 15).

- **Session 5 — Command Center and notifications** (Part I I.11,
  Part III §12–§13, Part VI.5, VI.7): the consumer dashboard at
  `/command-center` — exactly one next best action by the VI.5
  priority order, account cards grouped (Being disputed / Needs your
  answer / Looks accurate), enforcement and protection summaries
  counted from stored records, recent activity — plus notifications
  that fire once per real event (no SSN, account number, or outcome
  promise; text only where text consent is recorded; STOP honored
  immediately; digest and quiet hours) and notification preferences
  from the onboarding `update_preference` handoff. Email/SMS
  providers are NOT_CONFIGURED, so text/email attempts are recorded
  as `not_sent_provider_not_configured`, never as "sent". The
  onboarding portal button now links to the real Command Center. See
  `SESSION-5-REPORT.md` for the Session 5 exit-test results (tests
  28, 29, 30).

- **Session 6 — Staff console** (Part I I.7, I.11, Part VII): the
  internal console at `/staff` — seven review queues built only
  from real stored records (needs-human tasks, low-confidence
  findings, gate failures, responses to audit, escalation-ready,
  freeze manual actions, stuck consumers), a side-by-side review
  screen (each statement beside its exhibit, confirmed fact, and
  authority), case view, compliance view, and administration. Staff
  see masked identifiers by default; every read/write/approval is
  audit-logged with the reviewer ID. Nothing in a review queue is
  sent until released (test 31); staff cannot approve a gate-failed
  letter, cannot mark a letter mailed without evidence, cannot mark
  a freeze confirmed without evidence, and cannot override consent
  or preferences. See `SESSION-6-REPORT.md` for the Session 6
  exit-test results (tests 31, 32).

- **Session 7 — Verification** (Part I I.15, Part VIII): the full
  suite re-run end to end — 193 tests, 0 failures; type check, build,
  and a production smoke of every page and the API end-to-end flow.
  The fixture runner's stale "audit engine not built" label was fixed
  to the honest reason. Test 33 is NOT_RUN: no real redacted Part VIII
  fixtures were ever supplied, only synthetic placeholders, and it is
  never marked PASS on synthetic data. Test 34 passes: every session's
  exit tests passed before the next session began, each recorded with
  evidence in its session report. See `SESSION-7-REPORT.md` for the
  full exit-test table (1–34) and the go-live list.

**All 8 sessions built.** Nothing is deployed and nothing is
connected (see Integration status below).

## Stack (I.5, where a choice is open)

Next.js + TypeScript + React + Tailwind CSS; Supabase (Postgres, Row
Level Security, Storage, Auth); Stripe for billing (existing,
untouched — **do not enable billing**); LetterStream for USPS Certified
Mail; Anthropic API called server-side only.

No model key, no vault secret, and no full identifier ever reaches
the browser.

## Branding

Same branding, logos, and color palette as creditenforcement.app:
crystal-shield logo (`public/brand-logo.png`, black background, pink
neon arrow, chrome letters), dark `#0b0d12` background. The logo is
copied into this repo; it is never hotlinked from the live site.

## Awaiting Integration

All of these are **NOT_CONFIGURED** in Session 0. Nothing here
invents a credential, a key, or access:

- Supabase project (Postgres, RLS, Storage, Auth) — no credentials on file
- Stripe — **paid enrollment stays OFF** (CR-01, counsel gate)
- LetterStream — no credentials on file
- Anthropic API — no key on file, server-side only when connected
- Identity vault encryption key — no key on file
- Real Part VIII redacted fixtures (FX-01–FX-16) — only synthetic
  placeholders are in this repo; real redacted fixtures are still
  needed from the operator before Session 7, test 33, can pass
- Live Score Logic Pro platform source / schema — no access; this is
  a fresh build, not an extension of the live platform or of the
  Hercules Growth OS

## Run it

```bash
npm install
npm run typecheck
npm test
npm run build
npm run dev
```

Copy `.env.example` to `.env.local` only when an integration is
approved. Never commit `.env.local` or any secret. See
`SESSION-0-REPORT.md` for what was built, what was connected (nothing),
and the Session 0 exit-test results (tests 19 and 20).
