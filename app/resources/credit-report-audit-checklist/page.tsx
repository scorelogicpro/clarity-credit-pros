import type { Metadata } from "next";
import { OG_IMAGE } from "@/lib/marketing/route-metadata";
import { appBaseUrl } from "@/lib/email/template";
import { MarketingFooter, MarketingHeader } from "@/lib/marketing/components";
import {
  CHECKLIST_FOOTER,
  CHECKLIST_INTRO,
  CHECKLIST_LOG_COLUMNS,
  CHECKLIST_SECTIONS,
  CHECKLIST_SUB,
  CHECKLIST_TITLE,
} from "@/lib/marketing/audit-checklist";

/**
 * Free resource (published 2026-11-25, approved by michael): the
 * Three-Bureau Credit Report Audit Checklist. Public and indexable;
 * linked from the footer and the sitemap. The printable PDF lives at
 * public/resources/credit-report-audit-checklist.pdf.
 */
const PATH = "/resources/credit-report-audit-checklist";
const PDF = "/resources/credit-report-audit-checklist.pdf";
const DESCRIPTION =
  "Free printable checklist to compare your Experian, Equifax and TransUnion credit reports line by line and document errors before you dispute. FCRA sections cited.";

export const metadata: Metadata = {
  title: `${CHECKLIST_TITLE} | Clarity Credit Pros`,
  description: DESCRIPTION,
  alternates: { canonical: `${appBaseUrl()}${PATH}` },
  robots: { index: true, follow: true },
  openGraph: {
    title: CHECKLIST_TITLE,
    description: DESCRIPTION,
    url: `${appBaseUrl()}${PATH}`,
    type: "article",
    siteName: "Clarity Credit Pros",
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: CHECKLIST_TITLE,
    description: DESCRIPTION,
    images: [OG_IMAGE.url],
  },
};

const BUREAUS = ["EX", "EQ", "TU"];

export default function CreditReportAuditChecklistPage() {
  return (
    <>
      <MarketingHeader />
      <main className="mx-auto max-w-3xl px-6 py-12">
        <div className="glass-panel p-6 sm:p-8">
          <h1 className="sr-only">{CHECKLIST_TITLE}</h1>
          <p className="text-lg text-chrome">{CHECKLIST_SUB}</p>
          <p className="mt-4">
            <a className="text-neon underline" href={PDF} download>
              {"Download the printable PDF"}
            </a>
            {" (4 pages, free to print, share and link)."}
          </p>

          <section className="mt-8">
            <h2 className="text-2xl font-semibold">{"Before you start"}</h2>
            {CHECKLIST_INTRO.map((p) => (
              <p key={p} className="mt-2 text-chrome">
                {p.replace("on the last page", "at the end of this checklist")}
              </p>
            ))}
            <p className="mt-2 text-sm text-chrome">{"EX = Experian · EQ = Equifax · TU = TransUnion"}</p>
          </section>

          {CHECKLIST_SECTIONS.map((section) => (
            <section key={section.title} className="mt-8">
              <h2 className="text-2xl font-semibold">{section.title}</h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr>
                      <th className="border border-chrome/40 p-2">{"Check"}</th>
                      {BUREAUS.map((b) => (
                        <th key={b} className="w-12 border border-chrome/40 p-2 text-center">
                          {b}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {section.items.map((item) => (
                      <tr key={item.label}>
                        <td className="border border-chrome/40 p-2 align-top">
                          <strong>{`${item.label}.`}</strong> <span className="text-chrome">{item.detail}</span>
                        </td>
                        {BUREAUS.map((b) => (
                          <td key={b} className="border border-chrome/40 p-2 text-center text-lg" aria-label={`${b} checked`}>
                            {"☐"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}

          <section className="mt-8">
            <h2 className="text-2xl font-semibold">{"Findings log"}</h2>
            <p className="mt-2 text-chrome">
              {"Write down every item you couldn't tick. The PDF has a blank log page with these columns:"}
            </p>
            <ul className="mt-2 list-disc pl-6 text-chrome">
              {CHECKLIST_LOG_COLUMNS.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </section>

          <section className="mt-8">
            <h2 className="text-2xl font-semibold">{"Want the audit done for you?"}</h2>
            <p className="mt-2 text-chrome">
              {"Clarity Credit Pros reads your Experian, Equifax and TransUnion reports, checks each account for Metro 2 and FCRA reporting issues, and drafts dispute letters you approve. "}
              <a className="text-neon underline" href="/onboarding">
                {"Start a free scan"}
              </a>
              {" or see "}
              <a className="text-neon underline" href="/how-it-works">
                {"how it works"}
              </a>
              {"."}
            </p>
          </section>

          <p className="mt-8 text-xs text-chrome">{CHECKLIST_FOOTER}</p>
        </div>
      </main>
      <MarketingFooter />
    </>
  );
}
