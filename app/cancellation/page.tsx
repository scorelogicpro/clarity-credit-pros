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
  "How to cancel Clarity Credit Pros by email, and your 3-business-day right to cancel with a full refund.",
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
 * The 3-business-day cancellation right with a full refund is the only
 * cancellation term. There is no longer guarantee anywhere on this site.
 */
export default function CancellationPage() {
  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-3xl px-6 py-12">
        {/* G-§1.4 (P2): the legal copy sits on a shared glass panel — copy and section order unchanged. */}
        <div className="glass-panel p-6 sm:p-8">
        <h1 className="sr-only">Cancellation Policy</h1>
        <p className="mt-2 text-sm text-chrome">Last updated November 19, 2026</p>
        <p className="mt-6 text-chrome">
          You can cancel Clarity Credit Pros at any time. Here is exactly
          how it works.
        </p>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">3-business-day cancellation right</h2>
          <p className="mt-2 text-chrome">
            You may cancel within 3 business days of signing up for any
            reason and receive a full refund of any amount paid.
          </p>
          <p className="mt-2 text-chrome">
            To use this right, email{" "}
            <a className="text-neon underline" href={`mailto:${LEGAL_PAGES_CONTACT}`}>
              {LEGAL_PAGES_CONTACT}
            </a>{" "}
            with the subject &quot;Cancel my plan&quot;.
          </p>
        </section>

        <section className="mt-8">
          <h2 className="text-2xl font-semibold">Cancel anytime after that</h2>
          <p className="mt-2 text-chrome">
            Cancel your monthly plan at any time by emailing{" "}
            <a className="text-neon underline" href={`mailto:${LEGAL_PAGES_CONTACT}`}>
              {LEGAL_PAGES_CONTACT}
            </a>{" "}
            with the subject &quot;Cancel my plan&quot;. Cancelling stops
            future charges, and you keep access until the end of the
            period you already paid for.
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
