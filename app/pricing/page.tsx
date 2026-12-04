import { CONTACT_EMAIL, PLANS } from "@/lib/marketing/content";
import { MFSN_PLANS, MFSN_POLICIES } from "@/lib/integrations/mfsn/config";
import { MFSN_AFFILIATE_DISCLOSURE, MFSN_PAYMENT_NOTICE } from "@/lib/integrations/mfsn/consent-texts";
import { AttributionPlate } from "@/app/onboarding/MfsnMembershipStep";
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
  "The three-bureau scan is free. See what the plan includes, how MyFreeScoreNow billing and automatic three-bureau report import work, and how mailing is paid for.",
  "/pricing",
);

/**
 * Pricing page — Clarity Credit Pros.
 *
 * The plan is a MyFreeScoreNow membership (from $49.99/month), billed
 * and cancelled through MyFreeScoreNow under its policies; Clarity
 * Credit Pros never takes payment. Paid enrollment stays behind the
 * CR-01 counsel gate: every CTA here goes to the free scan, and the
 * MyFreeScoreNow step inside onboarding is the only enrollment path.
 */
export default function PricingPage() {
  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-5xl px-6 py-12">
        <h1 className="sr-only">Pricing</h1>
        <p className="mt-2 text-sm text-chrome">
          The scan is free, with no card. Letters, tracking and automatic
          three-bureau report import come with a MyFreeScoreNow plan, from
          $49.99 per month.
        </p>
        <p className="mt-3 rounded-[20px] border border-white/20 glass-panel px-4 py-3 text-xs text-chrome">
          {MFSN_AFFILIATE_DISCLOSURE}
        </p>

        <div className="mt-8 rounded-[32px] border border-neon/40 glass-panel p-6 shadow-[0_0_40px_rgba(255,45,120,0.15)]">
          <p className="text-sm font-semibold tracking-widest text-neon">
            ONE PLAN · ALL THREE BUREAUS · NO UPLOADS
          </p>
          <p className="mt-2 text-2xl font-bold">
            Your reports import themselves. <span className="text-neon">Every round.</span>
          </p>
          <p className="mt-2 text-chrome">
            Enroll with MyFreeScoreNow, link your membership, and your
            Equifax, Experian and TransUnion reports load straight into your
            audit, then re-pull for each new dispute round. There is no setup
            fee — mailing is paid by you through LetterStream, with the cost
            shown before anything is sent.
          </p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {MFSN_PLANS.map((p) => (
              <div key={p.id} className="rounded-[24px] border border-white/25 glass-panel p-4">
                <p className="text-xs font-semibold tracking-widest text-neon">{p.label.toUpperCase()}</p>
                <p className="mt-1 text-2xl font-bold">{p.price}</p>
                <p className="mt-1 text-sm text-chrome">
                  {p.period}
                  {p.note ? ` · ${p.note}` : ""}
                </p>
              </div>
            ))}
          </div>
          <p className="mt-4 text-sm font-semibold">{MFSN_PAYMENT_NOTICE}</p>
          <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <nav aria-label="MyFreeScoreNow policies" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-chrome">
              <a href={MFSN_POLICIES.privacy} target="_blank" rel="noopener noreferrer" className="underline">Privacy Policy</a>
              <a href={MFSN_POLICIES.cancellation} target="_blank" rel="noopener noreferrer" className="underline">Cancellation Policy</a>
              <a href={MFSN_POLICIES.refund} target="_blank" rel="noopener noreferrer" className="underline">Refund Policy</a>
            </nav>
            <AttributionPlate />
          </div>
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
                <FreeScanCta label="Start your free credit review" />
              </div>
            </div>
          ))}
        </div>

        <section className="mt-10">
          <p className="text-chrome">
            Your MyFreeScoreNow plan renews on the billing option you choose
            until you cancel it with MyFreeScoreNow. Mail postage is paid by
            you through LetterStream, with costs shown before you send.
          </p>
          <p className="mt-2 text-chrome">
            We do not charge for deletion. Charge is for software + audit +
            letter management.
          </p>
          <p className="mt-2 font-semibold">
            No hidden fees. Billing, cancellation and refunds for your plan
            are handled by MyFreeScoreNow under its policies. Disconnect
            Clarity Credit Pros from your reports any time from your account,
            or email{" "}
            <a className="text-neon underline" href={`mailto:${CONTACT_EMAIL}`}>
              {CONTACT_EMAIL}
            </a>{" "}
            with the subject &quot;Cancel my plan&quot;. Your 3-business-day
            cancellation right lets you cancel for any reason within 3
            business days of linking.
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
