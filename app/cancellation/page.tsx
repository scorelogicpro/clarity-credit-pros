import {
  LegalNotice,
  MarketingFooter,
  MarketingHeader,
} from "@/lib/marketing/components";
import { LEGAL_PAGES_CONTACT } from "@/lib/marketing/content";
import type { Metadata } from "next";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

export const metadata: Metadata = publicPageMetadata(
  "Cancellation Policy",
  "How to cancel Clarity Credit Pros, how your MyFreeScoreNow plan is cancelled and refunded, and your 3-business-day cancellation right.",
  "/cancellation",
);

/**
 * Cancellation Policy — carried over from the live site
 * https://claritycreditpros.com/cancellation (fetched 2026-11-18).
 * Revised November 19, 2026: the cancellation route is email
 * (there is no Profile / Billing UI — no profile route exists and
 * paid enrollment is off), and the heading now names the
 * 3-business-day right. The contact email below is
 * info@claritycreditpros.com (michael, 2026-11-18). The live page's
 * trailing FAQ block is not duplicated here; the FAQ lives at /faq.
 *
 * Clarity Credit Pros (2026-12-04): the plan is a MyFreeScoreNow
 * membership, so Clarity collects no payment; billing, cancellation and
 * refunds of that membership follow MyFreeScoreNow's policies, linked
 * below. COUNSEL DECISION PENDING (CR-01 scope billing:mfsn-membership):
 * whether Clarity itself reimburses a cancellation inside 3 business
 * days (CROA, 15 U.S.C. § 1679e). Paid enrollment stays off until that
 * approval is recorded; update this page with counsel's decision.
 */
export default function CancellationPage() {
  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-3xl px-6 py-12">
        {/* G-§1.4 (P2): the legal copy sits on a shared glass panel — copy and section order unchanged. */}
        <div className="glass-panel p-6 sm:p-8">
        <h1 className="sr-only">Cancellation Policy</h1>
        <p className="mt-2 text-sm text-chrome">Last updated December 4, 2026</p>
        <p className="mt-6 text-chrome">
          You can cancel Clarity Credit Pros at any time. Here is exactly
          how it works.
        </p>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Your plan is billed by MyFreeScoreNow</h2>
          <p className="mt-2 text-chrome">
            Your Clarity Credit Pros plan is a MyFreeScoreNow membership.
            Clarity Credit Pros does not charge you and never receives your
            card. MyFreeScoreNow bills the membership and handles its
            cancellation and any refund under its{" "}
            <a className="text-neon underline" href="https://app.myfreescorenow.com/cancel-policy" target="_blank" rel="noopener noreferrer">
              Cancellation Policy
            </a>{" "}
            and{" "}
            <a className="text-neon underline" href="https://app.myfreescorenow.com/refund-policy" target="_blank" rel="noopener noreferrer">
              Refund Policy
            </a>
            .
          </p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">3-business-day cancellation right</h2>
          <p className="mt-2 text-chrome">
            You may cancel within 3 business days of linking your
            membership, for any reason. Email{" "}
            <a className="text-neon underline" href={`mailto:${LEGAL_PAGES_CONTACT}`}>
              {LEGAL_PAGES_CONTACT}
            </a>{" "}
            with the subject &quot;Cancel my plan&quot;: we disconnect your
            account the same day and help you cancel the MyFreeScoreNow
            membership.
          </p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Cancel anytime after that</h2>
          <p className="mt-2 text-chrome">
            Disconnect Clarity Credit Pros at any time from your account
            or by emailing{" "}
            <a className="text-neon underline" href={`mailto:${LEGAL_PAGES_CONTACT}`}>
              {LEGAL_PAGES_CONTACT}
            </a>
            . Disconnecting stops new report imports and ends the plan here.
            Cancel the membership itself with MyFreeScoreNow to stop its
            future charges.
          </p>
          <p className="mt-2 text-chrome">
            There are no cancellation fees and no hidden fees.
          </p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">What we never charge for</h2>
          <p className="mt-2 text-chrome">
            We do not charge for deletion of any item. Plans pay for
            software, audit, and letter management.
          </p>
          <p className="mt-2 text-chrome">
            Deleting your account is always free.
          </p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Contact</h2>
          <p className="mt-2 text-chrome">
            Questions about cancelling:{" "}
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
