import LeadCapture from "@/app/components/LeadCapture";

/**
 * Clarity Credit Pros global footer. Render at the bottom of every page.
 * Graphite finish with a chrome wordmark (styles: app/motion.css ".ce-foot").
 */
export default function SiteFooter() {
  return (
    <footer className="ce-foot">
      <div className="ce-foot__inner">
        <div className="ce-foot__brand">
          <div className="ce-foot__word">
            {"Clarity "}
            <span>{"Credit Pros"}</span>
          </div>
          <p className="ce-foot__by">
            {"by Score Logic Pro LLC · "}
            <a href="mailto:info@claritycreditpros.com">{"info@claritycreditpros.com"}</a>
          </p>
          <LeadCapture />
        </div>
        <div className="ce-foot__cols">
          <nav className="ce-foot__col" aria-label="Product">
            <span className="ce-foot__head">{"Product"}</span>
            <a href="/">{"Home"}</a>
            <a href="/how-it-works">{"How it works"}</a>
            <a href="/#simulator">{"Product demo"}</a>
            <a href="/pricing">{"Pricing"}</a>
            <a href="/faq">{"FAQ"}</a>
            <a href="/onboarding">{"Start your free credit review"}</a>
          </nav>
          <nav className="ce-foot__col" aria-label="Learn">
            <span className="ce-foot__head">{"Learn"}</span>
            <a href="/learn">{"Credit reporting guides"}</a>
            <a href="/learn/compare-three-credit-reports">{"Compare your three reports"}</a>
            <a href="/learn/metro-2-credit-reporting">{"Metro 2, explained"}</a>
            <a href="/learn/fcra-dispute-rights">{"Your FCRA dispute rights"}</a>
            <a href="/learn/dispute-deadline-calculator">{"Dispute deadline calculator"}</a>
            <a href="/learn/glossary">{"Glossary"}</a>
            <a href="/resources/credit-report-audit-checklist">{"Free audit checklist"}</a>
          </nav>
          <nav className="ce-foot__col" aria-label="Company">
            <span className="ce-foot__head">{"Company"}</span>
            <a href="/about">{"About"}</a>
            <a href="/contact">{"Contact"}</a>
          </nav>
          <nav className="ce-foot__col" aria-label="Legal">
            <span className="ce-foot__head">{"Legal"}</span>
            <a href="/cancellation">{"Cancellation Policy"}</a>
            <a href="/terms">{"Terms of Service"}</a>
            <a href="/privacy">{"Privacy Policy"}</a>
          </nav>
        </div>
      </div>
      <div className="ce-foot__fine">{"No guarantee of removal; results vary. You approve every letter. Score Logic Pro LLC is not a law firm. Cancel by email to info@claritycreditpros.com; 3-business-day right to cancel. © 2026 Score Logic Pro LLC."}</div>
    </footer>
  );
}
