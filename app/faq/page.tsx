import {
  FaqList,
  FreeScanCta,
  LegalNotice,
  MarketingFooter,
  MarketingHeader,
} from "@/lib/marketing/components";
import type { Metadata } from "next";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";
import { JsonLd, faqPageLd } from "@/lib/seo/json-ld";

export const metadata: Metadata = publicPageMetadata(
  "FAQ: Credit Report Audits and Disputes",
  "Answers on what Clarity Credit Pros checks, how dispute letters work, cost, cancellation, score impact and which bureaus are supported.",
  "/faq",
);

/** FAQ page — the 9 questions from the live site, verbatim. */
export default function FaqPage() {
  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-3xl px-6 py-12">
        {/* G-§1.4 (P2): the legal copy sits on a shared glass panel — copy and section order unchanged. */}
        <div className="glass-panel p-6 sm:p-8">
        <h1 className="sr-only">Questions, Answered Clearly.</h1>
        <FaqList />
          <JsonLd data={faqPageLd()} />
        <div className="mt-10">
          <FreeScanCta />
        </div>
        <LegalNotice />
        </div>
      </main>
      <MarketingFooter />
    </>
  );
}
