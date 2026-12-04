import type { Metadata } from "next";
import { MarketingFooter, MarketingHeader } from "@/lib/marketing/components";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";
import { COMPANY_EMAIL, COMPANY_LEGAL_NAME, COMPANY_PHONE, COMPANY_PHONE_E164, COMPANY_SERVICE_AREA } from "@/lib/marketing/company";

export const metadata: Metadata = publicPageMetadata(
  "About Clarity Credit Pros by Score Logic Pro LLC",
  "Clarity Credit Pros is credit report audit and dispute software from Score Logic Pro LLC: three-bureau Metro 2 and FCRA checks, dispute letters you approve, and response tracking.",
  "/about",
);

/** About page (SEO audit P1-5, approved by michael 2026-11-25). */
export default function AboutPage() {
  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-3xl px-6 py-12">
        <div className="glass-panel p-6 sm:p-8">
          <h1 className="sr-only">About Clarity Credit Pros</h1>

          <section>
            <h2 className="text-2xl font-semibold">{"What Clarity Credit Pros is"}</h2>
            <p className="mt-2 text-chrome">
              {"Clarity Credit Pros is software for people disputing items on their own credit reports. It reads your Experian, Equifax and TransUnion reports, checks each account field by field for Metro 2 and Fair Credit Reporting Act (15 U.S.C. §1681) reporting issues, and drafts dispute letters for the items it finds."}
            </p>
            <p className="mt-2 text-chrome">
              {"You review every finding and approve every letter. Nothing is sent without your approval, and no one disputes on your behalf. Each letter's bureau response deadline is tracked for you."}
            </p>
          </section>

          <section className="mt-8">
            <h2 className="text-2xl font-semibold">{"Who builds it"}</h2>
            <p className="mt-2 text-chrome">
              {`Clarity Credit Pros is built and operated by ${COMPANY_LEGAL_NAME}. Score Logic Pro’s founder launched his first credit business in April 2006, and the platform turns two decades of bureau and furnisher behavior into software.`}
            </p>
          </section>

          <section className="mt-8">
            <h2 className="text-2xl font-semibold">{"Company details"}</h2>
            <address className="mt-2 not-italic text-chrome">
              {COMPANY_LEGAL_NAME}
              <span className="block">
                <a className="underline" href={`tel:${COMPANY_PHONE_E164}`}>
                  {COMPANY_PHONE}
                </a>
              </span>
              <span className="block">{COMPANY_SERVICE_AREA}</span>
              <a className="text-neon underline" href={`mailto:${COMPANY_EMAIL}`}>
                {COMPANY_EMAIL}
              </a>
            </address>
          </section>

          <section className="mt-8">
            <h2 className="text-2xl font-semibold">{"Learn more"}</h2>
            <ul className="mt-2 list-disc pl-6 text-chrome">
              <li>
                <a className="text-neon underline" href="/how-it-works">
                  {"How it works"}
                </a>
              </li>
              <li>
                <a className="text-neon underline" href="/pricing">
                  {"Pricing"}
                </a>
              </li>
              <li>
                <a className="text-neon underline" href="/resources/credit-report-audit-checklist">
                  {"Free three-bureau audit checklist"}
                </a>
              </li>
              <li>
                <a className="text-neon underline" href="/contact">
                  {"Contact us"}
                </a>
              </li>
            </ul>
          </section>
        </div>
      </main>
      <MarketingFooter />
    </>
  );
}
