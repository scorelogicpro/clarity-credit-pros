import Image from "next/image";
import Link from "next/link";
import { CONTACT_EMAIL, FAQ_ITEMS, LEGAL_DISCLAIMER, OPERATOR } from "./content";

/**
 * Shared marketing header and footer.
 *
 * Every marketing page uses these. The header links only to routes that
 * exist in this repo; every CTA leads to /onboarding (the free scan in
 * the app). No link points at the live creditenforcement.app — the
 * marketing site wires into the new app, never the live site.
 * No postal address is shown anywhere: none is on file, and one must
 * never be invented.
 */

const NAV = [
  { href: "/", label: "Home" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/pricing", label: "Pricing" },
  { href: "/faq", label: "FAQ" },
];

const LEGAL_NAV = [
  { href: "/cancellation", label: "Cancellation Policy" },
  { href: "/terms", label: "Terms of Service" },
  { href: "/privacy", label: "Privacy Policy" },
];

/** The site header now comes from the root layout (the home page's
 *  glass nav on every page) — kept as a no-op so existing pages
 *  compile unchanged. */
export function MarketingHeader() {
  return null;
}

/** The site footer now comes from the root layout (the home page's
 *  footer on every page). */
export function MarketingFooter() {
  return null;
}

/** The legal stance, shown on every marketing page. */
export function LegalNotice() {
  return <p className="mt-8 text-xs text-chrome">{LEGAL_DISCLAIMER}</p>;
}

export function FreeScanCta({ label = "Start your credit enforcement" }: { label?: string }) {
  return (
    <Link
      href="/onboarding"
      className="inline-block rounded-[28px] glass-btn-primary px-6 py-3 font-semibold text-white"
    >
      {label}
    </Link>
  );
}

/** The FAQ list, from the live site's 9 questions. Used on home and /faq. */
export function FaqList() {
  return (
    <div className="ce-faq mt-6 space-y-6">
      {FAQ_ITEMS.map((item) => (
        <div key={item.question} className="ce-faq__item">
          <h3 className="text-lg font-semibold">{item.question}</h3>
          <p className="mt-1 text-chrome">{item.answer}</p>
        </div>
      ))}
    </div>
  );
}
