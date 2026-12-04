import type { Metadata } from "next";
import { MarketingFooter, MarketingHeader } from "@/lib/marketing/components";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";
import { COMPANY_EMAIL, COMPANY_LEGAL_NAME, COMPANY_PHONE, COMPANY_PHONE_E164, COMPANY_SERVICE_AREA } from "@/lib/marketing/company";

export const metadata: Metadata = publicPageMetadata(
  "Contact Clarity Credit Pros",
  "Email Clarity Credit Pros at info@claritycreditpros.com or call (251) 543-3737. Serving the Gulf Coast and customers nationwide online. Cancel any plan by email.",
  "/contact",
);

/** Contact page (SEO audit P1-5, approved by michael 2026-11-25). */
export default function ContactPage() {
  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-3xl px-6 py-12">
        <div className="glass-panel p-6 sm:p-8">
          <h1 className="sr-only">Contact Clarity Credit Pros</h1>

          <section>
            <h2 className="text-2xl font-semibold">{"Email"}</h2>
            <p className="mt-2 text-chrome">
              <a className="text-neon underline" href={`mailto:${COMPANY_EMAIL}`}>
                {COMPANY_EMAIL}
              </a>
              {" for questions about your account, your findings or your letters, and for press and partnership requests."}
            </p>
          </section>

          <section className="mt-8">
            <h2 className="text-2xl font-semibold">{"Phone"}</h2>
            <address className="mt-2 not-italic text-chrome">
              {COMPANY_LEGAL_NAME}
              <span className="block">
                <a className="underline" href={`tel:${COMPANY_PHONE_E164}`}>
                  {COMPANY_PHONE}
                </a>
              </span>
              <span className="block">{COMPANY_SERVICE_AREA}</span>
            </address>
          </section>

          <section className="mt-8">
            <h2 className="text-2xl font-semibold">{"Cancel a plan"}</h2>
            <p className="mt-2 text-chrome">
              {"Email "}
              <a className="text-neon underline" href={`mailto:${COMPANY_EMAIL}?subject=Cancel%20my%20plan`}>
                {COMPANY_EMAIL}
              </a>
              {' with the subject "Cancel my plan". Your plan is billed and refunded through MyFreeScoreNow under its policies; the '}
              <a className="text-neon underline" href="/cancellation">
                {"Cancellation Policy"}
              </a>
              {" has the details."}
            </p>
          </section>
        </div>
      </main>
      <MarketingFooter />
    </>
  );
}
