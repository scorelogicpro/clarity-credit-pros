import {
  FreeScanCta,
  LegalNotice,
  MarketingFooter,
  MarketingHeader,
} from "@/lib/marketing/components";
import { DisputeProcessTimeline } from "@/lib/marketing/infographics";
import type { Metadata } from "next";
import { publicPageMetadata } from "@/lib/marketing/route-metadata";

export const metadata: Metadata = publicPageMetadata(
  "How It Works: Analyze, Dispute, Track",
  "Upload your Experian, Equifax and TransUnion reports, review Metro 2 and FCRA findings for every account, approve each dispute letter, and track every bureau response.",
  "/how-it-works",
);

/**
 * How it works page — the upload → findings → plan → letters → tracking
 * flow, carried over from the live site's wording, plus what the service
 * is not (from the live FAQ).
 */
export default function HowItWorksPage() {
  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-5xl px-6 py-12">
        <h1 className="sr-only">How it works</h1>
        <p className="mt-4 text-lg text-chrome">
          Turn your credit report into a compliance investigation. No
          guesswork. No generic letter mill. A structured review that turns
          raw report data into an evidence trail.
        </p>

        <ol className="mt-8 space-y-6">
          <li className="rounded-[28px] glass-panel p-6">
            <h2 className="text-xl font-semibold">1. Upload your report</h2>
            <p className="mt-2 text-chrome">
              Upload your Experian, Equifax, or TransUnion credit report.
              Upload only reports and documents that belong to you or that
              you are authorized to use.
            </p>
          </li>
          <li className="rounded-[28px] glass-panel p-6">
            <h2 className="text-xl font-semibold">2. Review the free scan findings</h2>
            <p className="mt-2 text-chrome">
              The free scan reviews your uploaded report and lists findings
              per account — Metro 2 and FCRA findings with citations, plus
              account-level comparisons across bureaus. Findings are
              analysis of the report you provided, not a diagnosis and not
              a score pull.
            </p>
          </li>
          <li className="rounded-[28px] glass-panel p-6">
            <h2 className="text-xl font-semibold">3. Choose a plan — only if you want letters</h2>
            <p className="mt-2 text-chrome">
              You only pay if you choose to generate, send, and track
              dispute letters: a MyFreeScoreNow plan from $49.99 per month,
              billed by MyFreeScoreNow, with no setup fee. Your three-bureau
              reports then import automatically — no uploads.
            </p>
          </li>
          <li className="rounded-[28px] glass-panel p-6">
            <h2 className="text-xl font-semibold">4. Approve every letter</h2>
            <p className="mt-2 text-chrome">
              You review every finding, approve every letter, and choose how
              it is sent. No one disputes on your behalf. Dispute letters
              are prepared one per account, with ID and proof-of-address
              enclosures. Mail delivery through LetterStream carries
              postage costs, shown before you send.
            </p>
          </li>
          <li className="rounded-[28px] glass-panel p-6">
            <h2 className="text-xl font-semibold">5. Track responses</h2>
            <p className="mt-2 text-chrome">
              Delivery tracking and a response log keep every step organized
              in one place — findings, disputes, responses, and outcomes.
              Bureaus generally get 30 days to investigate a dispute.
            </p>
          </li>
        </ol>

        <section className="mt-12">
          <h2 className="text-2xl font-bold">The dispute process itself, step by step</h2>
          <p className="mt-2 text-chrome">
            What happens after a letter goes out — the deadlines, the
            furnisher&apos;s duties, and what &ldquo;verified&rdquo; does and
            does not mean.
          </p>
          <div className="mt-6">
            <DisputeProcessTimeline />
          </div>
        </section>

        <section className="mt-12">
          <h2 className="text-2xl font-bold">What you get</h2>
          <ul className="mt-4 space-y-2 text-chrome">
            <li>• Findings Report — per account</li>
            <li>• Dispute Letters — one per account</li>
            <li>• Enclosures — ID + utility bill</li>
            <li>• Tracking Log — live</li>
            <li>• Account-by-account audit, findings with citations, and a complete audit trail</li>
          </ul>
        </section>

        <section className="mt-12">
          <h2 className="text-2xl font-bold">What it is not</h2>
          <ul className="mt-4 space-y-2 text-chrome">
            <li>• Not a score pull — this tool does not pull your score.</li>
            <li>• Not a hard inquiry — uploading your own report does not create a hard inquiry.</li>
            <li>• Not a law firm — Clarity Credit Pros is not a law firm and does not provide legal advice.</li>
            <li>• Not a dispute service acting for you — you review every finding and approve every letter.</li>
            <li>• Not a guarantee — we do not guarantee that any item will be corrected or removed. Results vary.</li>
          </ul>
        </section>

        <div className="mt-10">
          <FreeScanCta />
        </div>

        <LegalNotice />
      </main>
      <MarketingFooter />
    </>
  );
}
