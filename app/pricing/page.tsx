import { CONTACT_EMAIL, PLANS } from "@/lib/marketing/content";
import {
  FaqList,
  FreeScanCta,
  LegalNotice,
  MarketingFooter,
  MarketingHeader,
} from "@/lib/marketing/components";
import PlanCalculator from "@/lib/marketing/calculator";
import type { Metadata } from "next";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";
import { JsonLd, faqPageLd } from "@/lib/seo/json-ld";

export const metadata: Metadata = publicPageMetadata(
  "Pricing: Free Scan and Monthly Plan",
  "The three-bureau scan is free. See what the monthly plan includes, how the 3-day trial and 3-business-day cancellation right work, and how mailing is paid for.",
  "/pricing",
);

/**
 * Pricing page.
 *
 * Pricing decided by michael 2026-11-19: a 3-day free trial, then
 * $49 per month, NO $99 setup fee (customers pay their own mailing
 * through LetterStream). Paid enrollment stays OFF (CR-01): the plan
 * is shown for information, there is no checkout and no payment
 * collection — every CTA goes to the free scan. Cancellation is the
 * 3-business-day right with a full refund — the only cancellation term.
 */
export default function PricingPage() {
  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-5xl px-6 py-12">
        <h1 className="sr-only">Pricing</h1>
        <p className="mt-2 text-sm text-chrome">
          The scan is free. Letters start with a 3-day free trial, then
          $49 per month. Cancel before day 3 and you pay nothing.
        </p>

        <div className="mt-8 rounded-[32px] border border-neon/40 glass-panel p-6 shadow-[0_0_40px_rgba(255,45,120,0.15)]">
          <p className="text-sm font-semibold tracking-widest text-neon">
            NO CHARGE TODAY · CANCEL BEFORE DAY 3
          </p>
          <p className="mt-2 text-2xl font-bold">
            Try free for 3 days. <span className="text-neon">$0 today.</span>
          </p>
          <p className="mt-2 text-chrome">
            Then $49 per month. Cancel before the end of day 3 and you pay
            nothing. There is no setup fee — mailing is paid by you through
            LetterStream, with the cost shown before anything is sent.
          </p>
        </div>

        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {PLANS.map((plan) => (
            <div key={plan.id} className="flex flex-col rounded-[28px] glass-panel p-6">
              <h2 className="text-xl font-semibold">{plan.name}</h2>
              <p className="mt-2 text-3xl font-bold text-neon">{plan.priceLine}</p>
              <ul className="mt-4 flex-1 space-y-2 text-sm text-chrome">
                {plan.bullets.map((b) => (
                  <li key={b}>• {b}</li>
                ))}
              </ul>
              {plan.note && <p className="mt-4 text-sm text-chrome">{plan.note}</p>}
              <div className="mt-6">
                <FreeScanCta label="Start your credit enforcement" />
              </div>
            </div>
          ))}
        </div>

        <section className="mt-10">
          <p className="text-chrome">
            The monthly plan renews every month until you cancel. Mail
            postage is paid by you through LetterStream, with costs shown
            before you send.
          </p>
          <p className="mt-2 text-chrome">
            We do not charge for deletion. Charge is for software + audit +
            letter management.
          </p>
          <p className="mt-2 font-semibold">
            3-business-day cancellation right with a full refund. No hidden
            fees. Cancel by emailing{" "}
            <a className="text-neon underline" href={`mailto:${CONTACT_EMAIL}`}>
              {CONTACT_EMAIL}
            </a>{" "}
            with the subject &quot;Cancel my plan&quot;.
          </p>
          <p className="mt-2 text-chrome">
            Results vary. We help you review and dispute potentially
            inaccurate / unverifiable information. You control every decision.
          </p>
        </section>

        <section className="mt-12">
          <h2 className="text-2xl font-bold">Compare the plans over time</h2>
          <div className="mt-4">
            <PlanCalculator />
          </div>
        </section>

        <section className="mt-12">
          <h2 className="text-2xl font-bold">Frequently Asked Questions</h2>
          <FaqList />
          <JsonLd data={faqPageLd()} />
        </section>

        <LegalNotice />
      </main>
      <MarketingFooter />
    </>
  );
}
