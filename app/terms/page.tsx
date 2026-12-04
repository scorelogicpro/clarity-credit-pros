import {
  LegalNotice,
  MarketingFooter,
  MarketingHeader,
} from "@/lib/marketing/components";
import { LEGAL_PAGES_CONTACT } from "@/lib/marketing/content";
import type { Metadata } from "next";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

export const metadata: Metadata = publicPageMetadata(
  "Terms of Service",
  "The terms that govern your use of Clarity Credit Pros, operated by Score Logic Pro LLC.",
  "/terms",
);

/**
 * Terms of Service — carried over from the live site
 * https://claritycreditpros.com/terms (fetched 2026-11-18). Revised
 * November 19, 2026: the Plans-and-billing section was rewritten for
 * the new trial pricing, the cancellation route is email (there is
 * no Profile / Billing UI and paid enrollment is off under counsel
 * review), and the payment-method/invoices claim was removed — no
 * payment method exists to manage. The contact email below is
 * info@claritycreditpros.com (michael, 2026-11-18). The live page's
 * trailing FAQ block is not duplicated here; the FAQ lives at /faq.
 */
export default function TermsPage() {
  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-3xl px-6 py-12">
        {/* G-§1.4 (P2): the legal copy sits on a shared glass panel — copy and section order unchanged. */}
        <div className="glass-panel p-6 sm:p-8">
        <h1 className="sr-only">Terms of Service</h1>
        <p className="mt-2 text-sm text-chrome">Last updated December 4, 2026</p>
        <p className="mt-6 text-chrome">
          These terms govern your use of Clarity Credit Pros. By creating an
          account you agree to them.
        </p>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">What the service does</h2>
          <p className="mt-2 text-chrome">
            Clarity Credit Pros helps you review credit reports you provide,
            highlights possible inaccuracies, and helps you prepare and send
            dispute letters that you review and approve.
          </p>
          <p className="mt-2 text-chrome">
            We are not a law firm, a credit repair organization acting on
            your behalf, or a credit bureau. We do not provide legal or
            financial advice, and we cannot guarantee that any item will be
            corrected or removed.
          </p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Your responsibilities</h2>
          <ul className="mt-2 list-disc space-y-2 pl-6 text-chrome">
            <li>Upload only reports and documents that belong to you or that you are authorized to use.</li>
            <li>Review every letter before approving it. Only dispute information you believe is inaccurate or incomplete.</li>
            <li>Keep your session link private and tell us about any unauthorized use.</li>
          </ul>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Plans and billing</h2>
          <p className="mt-2 text-chrome">
            The Clarity Credit Pros plan is a MyFreeScoreNow membership.
            MyFreeScoreNow bills it (monthly $49.99, or quarterly,
            half-yearly or annual options shown on MyFreeScoreNow) and
            processes every payment on its own pages: you never enter a
            card on ours, and Clarity Credit Pros never receives or stores
            card data. There is no setup fee. Clarity Credit Pros is paid
            a commission by MyFreeScoreNow when you enroll.
          </p>
          <p className="mt-2 text-chrome">
            Your plan is active while your linked MyFreeScoreNow membership
            is active. Billing changes, cancellation and refunds are handled
            by MyFreeScoreNow under its{" "}
            <a className="text-neon underline" href="https://app.myfreescorenow.com/cancel-policy" target="_blank" rel="noopener noreferrer">
              Cancellation Policy
            </a>{" "}
            and{" "}
            <a className="text-neon underline" href="https://app.myfreescorenow.com/refund-policy" target="_blank" rel="noopener noreferrer">
              Refund Policy
            </a>
            . You can disconnect Clarity Credit Pros from your reports at
            any time from your account or by emailing{" "}
            <a className="text-neon underline" href={`mailto:${LEGAL_PAGES_CONTACT}`}>
              {LEGAL_PAGES_CONTACT}
            </a>
            ; disconnecting stops new report imports and ends the plan here.
          </p>
          <p className="mt-2 text-chrome">
            Mail delivery through LetterStream carries postage costs,
            shown before you send.
          </p>
          <p className="mt-2 text-chrome">Account deletion is always free.</p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Acceptable use</h2>
          <p className="mt-2 text-chrome">
            Do not use the service to submit false or fraudulent disputes,
            impersonate anyone, or interfere with the service or other
            members.
          </p>
          <p className="mt-2 text-chrome">
            We may suspend accounts that violate these terms.
          </p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Disclaimers and liability</h2>
          <p className="mt-2 text-chrome">
            The service is provided as is. Automated parsing and analysis
            can miss or misread information, so always check results against
            your original report.
          </p>
          <p className="mt-2 text-chrome">
            To the extent permitted by law, our liability is limited to the
            amount you paid us in the 12 months before the claim.
          </p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Changes and termination</h2>
          <p className="mt-2 text-chrome">
            We may update these terms and will show the new date above.
            Continued use means you accept the updated terms.
          </p>
          <p className="mt-2 text-chrome">
            You may stop using the service and delete your account at any
            time.
          </p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Contact</h2>
          <p className="mt-2 text-chrome">
            Questions about these terms:{" "}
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
