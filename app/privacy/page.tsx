import {
  LegalNotice,
  MarketingFooter,
  MarketingHeader,
} from "@/lib/marketing/components";
import { LEGAL_PAGES_CONTACT } from "@/lib/marketing/content";
import type { Metadata } from "next";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

export const metadata: Metadata = publicPageMetadata(
  "Privacy Policy",
  "What Clarity Credit Pros collects, how it is stored, and the access, correction and deletion choices you have.",
  "/privacy",
);

/**
 * Privacy Policy — carried over from the live site
 * https://claritycreditpros.com/privacy (fetched 2026-11-18).
 * Revised November 19, 2026 to describe what is actually true
 * today: email-only identity (no sign-in provider, no password),
 * no payment processing (paid enrollment is off, no checkout, no
 * card details collected), and records retrieved by session, not
 * by a signed-in user.
 * Revised November 20, 2026: uploaded files ARE kept in the
 * private Supabase storage bucket (credit-enforcement-documents),
 * opened only through 15-minute signed links after a
 * session-ownership check — the session-only wording now applies
 * only when storage is not connected. The erasure promise is
 * removed: there is no self-service deletion, and removal
 * requests go by email. "Account" language is removed
 * throughout: identity is an email plus a session id.
 * Revised November 26, 2026 (owner's rewrite, checked against the
 * code): email + scrypt password sign-in or an emailed one-time link
 * (lib/account), 5-attempt lock, USPS Certified Mail through
 * LetterStream as the only letter delivery, Anthropic named as the
 * provider that reads uploaded reports (lib/audit/extract-model.ts),
 * phone + Twilio for opt-in text updates, and the file check worded
 * as session-based (the session is reissued for the account at
 * sign-in; the download route compares the session's consumer).
 * The contact email below is info@claritycreditpros.com (michael,
 * 2026-11-18). The live page's trailing FAQ block is not duplicated
 * here; the FAQ lives at /faq.
 */
export default function PrivacyPage() {
  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-3xl px-6 py-12">
        {/* G-§1.4 (P2): the legal copy sits on a shared glass panel — copy and section order unchanged. */}
        <div className="glass-panel p-6 sm:p-8">
        <h1 className="sr-only">Privacy Policy</h1>
        <p className="mt-2 text-sm text-chrome">Last updated December 4, 2026</p>
        <p className="mt-6 text-chrome">
          This policy explains what Clarity Credit Pros collects, why, and
          the choices you have. We do not sell your personal information.
        </p>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Information we collect</h2>
          <ul className="mt-2 list-disc space-y-2 pl-6 text-chrome">
            <li>Your account: your name, your email address, and a password if you choose to set one. You sign in with your email and password, or with a one-time sign-in link we email to you. Passwords are stored only as salted scrypt hashes, so we never see or store your password itself. Sign-in locks after 5 wrong attempts.</li>
            <li>Your phone number, if you give it for text updates, along with your consent to receive them.</li>
            <li>Your email address, if you ask for our free checklist or guides without creating an account, along with your consent, the page you signed up on, your IP address, and your browser type, as a record of that consent.</li>
            <li>Files you upload: credit reports, evidence, correspondence, bureau responses, and an optional profile photo.</li>
            <li>Data extracted from your reports: creditor names, masked account numbers (last 4 digits only), balances, statuses, and dates, plus the audit findings and dispute letters created from them.</li>
            <li>Activity records: an audit log of actions in your session (for example uploads, approvals, and deliveries) so you can review what happened and when.</li>
            <li>Billing: your plan is a MyFreeScoreNow membership. You pay MyFreeScoreNow on its own pages — we never receive or store your full card number or any card data. We keep your plan status and a pseudonymous membership reference (a one-way hash of your MyFreeScoreNow email).</li>
            <li>Your MyFreeScoreNow link, if you choose it: the email on your MyFreeScoreNow account, the date and exact wording of the two authorizations you accept (your written instruction under the Fair Credit Reporting Act, 15 U.S.C. § 1681b(a)(2), and your consent to report access), and the three-bureau reports MyFreeScoreNow returns, which are read and audited the same way as an uploaded report.</li>
          </ul>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">How we use it</h2>
          <ul className="mt-2 list-disc space-y-2 pl-6 text-chrome">
            <li>To parse your credit reports, flag possible reporting errors, and prepare dispute letters you approve.</li>
            <li>To mail the dispute letters you approve through LetterStream by USPS Certified Mail, or First-Class Mail if you choose it. We show you the mailing cost before you send.</li>
            <li>To send sign-in links, account and billing notices, the emails you turn on in Notifications, and educational emails. Every marketing email has a one-click unsubscribe link, and we honor it right away.</li>
            <li>To send the text updates you turn on, only to the number you give us.</li>
            <li>To keep the service secure, prevent abuse, and answer support requests.</li>
          </ul>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Who we share it with</h2>
          <ul className="mt-2 list-disc space-y-2 pl-6 text-chrome">
            <li>Service providers that run parts of the service for us, and only to provide it: Render and Cloudflare (hosting), Supabase (database and private file storage), MyFreeScoreNow (plan billing, and your three-bureau reports when you link your membership — we send it your MyFreeScoreNow email to retrieve them), LetterStream (certified mail), Resend and our Private Email mailbox (email delivery), Twilio (text updates, if you turn them on), and Anthropic (reading your uploaded reports).</li>
            <li>Credit bureaus and creditors, only the dispute letters and documents you approve and choose to send.</li>
            <li>Product analytics (PostHog), to see which pages and emails are used. We send a pseudonymous ID — never your name, email, phone, SSN digits, or report contents — and session recordings run only on public pages, never on the pages that show your reports, letters, or personal details. We honor your browser&apos;s Do Not Track setting.</li>
            <li>Authorities, when required by law.</li>
          </ul>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Security</h2>
          <p className="mt-2 text-chrome">
            Files you upload — your credit reports, identity images,
            and signed dispute letters — are kept in a private
            Supabase storage bucket (credit-enforcement-documents).
            They are never shared through public links: a file can
            only be opened through a short-lived signed link that
            lasts 15 minutes and is issued only after we check that
            your session, which is tied to your account when you
            sign in, owns the file. Only the extracted information
            and metadata are kept alongside the files.
          </p>
          <p className="mt-2 text-chrome">
            If secure file storage is ever not connected, an
            uploaded report file is held for your session only and
            then dropped instead, and only the extracted
            information and metadata are kept.
          </p>
          <p className="mt-2 text-chrome">
            Full account numbers are masked to the last 4 digits in the app
            and in letters.
          </p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Your choices and rights</h2>
          <p className="mt-2 text-chrome">
            Edit your profile and notification preferences at any time by
            emailing{" "}
            <a className="text-neon underline" href={`mailto:${LEGAL_PAGES_CONTACT}`}>
              {LEGAL_PAGES_CONTACT}
            </a>
            . There is no profile page yet.
          </p>
          <p className="mt-2 text-chrome">
            There is no self-service deletion in the app. If you want
            your information removed, email{" "}
            <a className="text-neon underline" href={`mailto:${LEGAL_PAGES_CONTACT}`}>
              {LEGAL_PAGES_CONTACT}
            </a>{" "}
            and ask.
          </p>
          <p className="mt-2 text-chrome">
            You can also request a copy of your information by emailing{" "}
            <a className="text-neon underline" href={`mailto:${LEGAL_PAGES_CONTACT}`}>
              {LEGAL_PAGES_CONTACT}
            </a>
            .
          </p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Retention</h2>
          <p className="mt-2 text-chrome">
            We keep your information for as long as needed to provide
            the service, except records we must keep by law.
          </p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Contact</h2>
          <p className="mt-2 text-chrome">
            Questions about privacy:{" "}
            <a className="text-neon underline" href={`mailto:${LEGAL_PAGES_CONTACT}`}>
              {LEGAL_PAGES_CONTACT}
            </a>
            .
          </p>
        </section>

        <LegalNotice />
        </div>
      </main>
      <MarketingFooter />
    </>
  );
}
