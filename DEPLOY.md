# Deploy / go-live checklist — MUSE AI Credit Enforcement OS

Build status: all 8 sessions complete (Session 7, 2026-11-17). 193/193 tests,
type check clean, production build 56/56 pages. See `SESSION-7-REPORT.md`
for the full exit-test table.

## Step 1 — Deploy a preview (no credentials needed)

1. In Render: New → Blueprint, pick repo
   `scorelogicpro/muse-ai-credit-enforcement-os`, branch `main`.
   Render reads `render.yaml` at the root. No plan is set in the file, so it
   defaults to the free tier (sleeps when idle); pick a paid plan in the
   dashboard if you want it always on.
2. Deploy. Verify: `https://<service>.onrender.com/api/health` returns ok,
   and `/api/status` shows every provider NOT_CONFIGURED.
3. What you get: the whole app running live, on an **in-memory store**.
   Anything entered disappears on a restart or redeploy. That is a preview,
   not production. Do not onboard real consumers on it yet.

## Step 2 — Provision Supabase (schema + credentials)

1. Create a Supabase project. Run the additive migrations in order:
   `supabase/migrations/0001_session0_foundation.sql` through `0007`.
2. Paste `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and
   `SUPABASE_SERVICE_ROLE_KEY` in the Render dashboard (Environment), then
   redeploy. `/api/status` should show Supabase CONFIGURED_UNVERIFIED.
3. Set `VAULT_ENCRYPTION_KEY` (at least 32 characters) the same way.
   Without it the vault refuses to store. (Note: the env var is
   `VAULT_ENCRYPTION_KEY`, not `VAULT_KEY` — an earlier version of this
   file and render.yaml used the wrong name; the code reads
   `VAULT_ENCRYPTION_KEY`.)

Honest scope of this step: it provisions the database (all 47 tables with
RLS) and the credentials, and flips the status indicator. It does NOT by
itself make the app persist data — no code in Sessions 0–7 creates a
Supabase client; the stores are still in-memory and their record shapes
merely match the tables. Real persistence needs a further build step (the
Supabase data-layer swap) after this one. Do not onboard real consumers
on the strength of this step alone.

## Step 3 — Connect the providers (each optional, each gated)

- `ANTHROPIC_API_KEY` — server-side only. Until it is set, the onboarding
  wizard uses the spec's static step-correct fallback and records
  modelCalls 0; it never pretends a model call happened.
- LetterStream (`LETTERSTREAM_API_URL`, `LETTERSTREAM_API_ID`,
  `LETTERSTREAM_API_KEY`) — API docs are issued only with an approved
  account. Until set, mailing refuses with PROVIDER_NOT_CONFIGURED and only
  the manual path (consumer's own certified mailing) works. The certified
  dispatch adapter + tracking webhook are built (Phase 2, item 1):
  delivery events arrive at POST `/api/letterstream/webhook` — set that
  URL in the LetterStream portal, and set `LETTERSTREAM_WEBHOOK_SECRET`
  (the same shared secret in both places) so unsigned deliveries are
  refused. A `delivered` event records the receipt date and recalculates
  the response deadline; other events add a dated progress note only.
- Fax via Telnyx (`TELNYX_API_KEY`, `TELNYX_FAX_CONNECTION_ID`,
  `TELNYX_FAX_FROM_NUMBER`, `TELNYX_PUBLIC_KEY`) — Phase 2, item 2.
  Until set, faxing refuses with MISSING_CREDENTIAL and nothing is
  faxed. Setup: create a Fax application in Telnyx Mission Control,
  order a number (the number costs ~$1/month — a billing action, done
  by the owner), set that number as `TELNYX_FAX_FROM_NUMBER`, and set
  the Fax application's webhook URL to POST `/api/telnyx/webhook`.
  `TELNYX_PUBLIC_KEY` is the portal's webhook public key (not the API
  key) — set it so unsigned deliveries are refused. `/api/status`
  reports MISSING_CREDENTIAL until the key, connection id, and
  from-number are all set.
- Report pull — provider-neutral (`REPORT_PULL_PROVIDER`,
  `REPORT_PULL_API_KEY`) — Phase 2, item 3. Leave
  `REPORT_PULL_PROVIDER` unset and reports stay upload-only (the
  live path). Set it to `mock` only for SYNTHETIC stubs in tests. A
  real vendor registers its own provider name here; no live vendor
  is wired today.
- Email (SMTP: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`,
  `SMTP_FROM`, `SMTP_STARTTLS`) and SMS (Twilio: `TWILIO_ACCOUNT_SID`,
  `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`) — for notifications. The
  clients are built and wired (see `EMAIL-REPORT.md`); until the values
  are pasted in Render, attempts are recorded
  `not_sent_provider_not_configured`, never "sent". Once configured,
  "sent_email" is recorded only on SMTP 250 acceptance and "sent_text"
  only on Twilio HTTP 201 with a Message SID. No consumer email or
  phone is stored on any record today, so a configured provider with
  no address on file records `blocked_no_email_on_file` /
  `blocked_no_phone_on_file` — never a send to a guessed address.
  - Email footer (Phase 2, item 7): set `COMPANY_POSTAL_ADDRESS` to
    the verified Score Logic Pro LLC postal address — never invent
    one. While it is empty, every email send is refused server-side
    with `MISSING_FOOTER_ADDRESS` (CAN-SPAM, 15 U.S.C. § 7704(a)(5)),
    and `/api/status` reports the footer as not on file.
  - Twilio STOP (Phase 2, item 4): inbound STOP/START replies are
    honored at POST `/api/twilio/inbound` — set that URL as the
    Messaging webhook in the Twilio console (per number, or
    Messaging → Settings). STOP revokes text consent immediately;
    START re-grants it. The handler is built; only the console URL
    setting remains.
- Staff accounts (Phase 2, item 5) — the staff console now has real
  sign-in (email + password, scrypt hash, 12-hour session). To
  provision the first account: (1) apply migration
  `supabase/migrations/0017_staff_accounts.sql` in the Supabase SQL
  Editor (owner go-ahead required — live schema is never applied by
  the app); (2) run `scripts/provision-staff.mjs` with
  `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `STAFF_EMAIL`,
  `STAFF_NAME`, `STAFF_ROLE`, `STAFF_PASSWORD` (≥ 12 characters) —
  every input from the environment, never argv; (3) restart/redeploy
  Render so the app hydrates `staff_accounts` at startup. Until an
  account exists, `/api/status` reports staff sign-in NO_ACCOUNTS
  and the console refuses everyone — by design. The four synthetic
  test identities can never sign in.
- Supabase Storage — the live file-storage provider (see
  `SUPABASE-STORAGE-REPORT.md`). It uses the same project URL +
  service-role key as Step 2; no separate credentials and no card.
  The bucket (`SUPABASE_STORAGE_BUCKET`, default
  `credit-enforcement-documents`) is created automatically as a
  private bucket on first upload when missing — nothing to create
  by hand. Until the Step 2 credentials are set, uploads stay
  "session-only" and letters stay in the Postgres snapshot; nothing
  is ever recorded as stored without a Storage 200.
- AWS S3 file storage (`AWS_REGION`, `AWS_ACCESS_KEY_ID`,
  `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET`) — the LATER alternative,
  not the live provider. Only used when `STORAGE_PROVIDER=s3` (see
  `S3-REPORT.md`). Region us-east-2. First create the bucket in AWS
  (private, block all public access, default encryption on —
  suggested name `credit-enforcement-documents`, which must be
  globally unique), then paste the bucket name and the IAM access
  key + secret in Render.
- Stripe (`STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`) — billing. Do not
  connect until Step 4 is done.

## Step 4 — Paid enrollment gate (CR-01, do not skip)

Paid enrollment stays OFF until **both** are true:
1. Legal counsel approves the exact arrangement — a 3-day free trial,
   then $49/month, no setup fee; the customer pays their own mailing
   through LetterStream (decided by michael 2026-11-19, replacing the
   old $99 setup + $49/month arrangement). **The counsel brief already
   drafted (`workspace/goals/credit-enforcement-growth-os-go-live/files/counsel-brief-dispute-plan/`)
   describes the OLD $99+$49 arrangement and is now outdated — it must
   be revised for the new arrangement before it goes to counsel.**
2. The approval is recorded as a `legal_approvals` record
   (scope `billing:dispute-plan:monthly`) with approver name, firm, and date.

Only then connect Stripe.

## Step 5 — Verification before real consumers

- Supply the real redacted Part VIII fixtures FX-01–FX-16 with
  reviewer-written expected-results manifests (drop them in
  `fixtures/real/` — see `fixtures/real/README.md`), and run test 33
  with `npm run test:real-fixtures`. It FAILS with "No real fixtures"
  while that directory is empty, and must never be marked PASS on
  synthetic data (`fixtures/synthetic/` placeholders do not count).
- Staff authentication is built (Phase 2, item 5): enforced sign-in,
  role-based access, no shared logins. The owner's single action is
  provisioning the first account — see Step 3.
- The 14 specialty-agency freeze procedures were verified 2026-11-21
  from official sources only (Phase 2, item 9): CFPB 2021 list,
  ChexSystems' and Innovis' own freeze pages, Experian's freeze
  article. ARS stays UNVERIFIED (not in the CFPB list); DataX,
  RentBureau, Certegy, and Early Warning are recorded as offering no
  freeze procedure (verified absence). Alabama freeze law is verified
  (Ala. Code § 8-35-2). A verified procedure with an unpinned legal
  basis assesses as ADDITIONAL LEGAL REVIEW REQUIRED.
- Add the verified Score Logic Pro LLC postal address as
  `COMPANY_POSTAL_ADDRESS` (email sends are refused server-side while
  it is empty; never invent it). Set up a custom domain + TLS, backups,
  and monitoring.

## Still needed from michael

Real fixtures + manifests · Anthropic key · LetterStream
account (+ webhook secret) · Telnyx account + fax number · email/SMS
provider · first staff account (provision it — the mechanism is
built) · counsel approval (CR-01) · postal address · hosting choice
(Render is prepared; Vercel is the other natural fit for Next.js).
(File storage is Supabase Storage now — no AWS bucket or keys needed;
S3 remains the later alternative.)
