import type { Metadata } from "next";
import SiteNav, { BrandMark } from "@/lib/landing/SiteNav";
import SiteFooter from "@/lib/landing/SiteFooter";
import { appBaseUrl } from "@/lib/email/template";
import { COMPANY_PHONE_E164 } from "@/lib/marketing/company";
import { VERIFIED_REVIEWS } from "@/lib/marketing/reviews";
import { LegalNotice } from "@/lib/marketing/components";
import "./_landing/cinematic.css";
import Hero from "./_landing/Hero";
import Trailer from "./_landing/Trailer";
import FilmPlayer, { FILMS_READY, SPOKESPERSON_HOME } from "@/app/components/FilmPlayer";
import Simulator from "./_landing/Simulator";
import Chamber from "./_landing/Chamber";
import Knowledge from "./_landing/Knowledge";
import Examine from "./_landing/Examine";
import CommandPreview from "./_landing/CommandPreview";
import Workflow from "./_landing/Workflow";
import StickyCta from "./_landing/StickyCta";
import { GhostCta, LandingAnalytics, Reveal, StartCta } from "./_landing/shared";

const TITLE = "Clarity Credit Pros | Credit Report Intelligence for Equifax, Experian & TransUnion";
const DESCRIPTION =
  "Compare every field on your three credit reports, see what doesn't line up, and send dispute letters you approve. Free three-bureau scan, no card.";

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: "/",
    siteName: "Clarity Credit Pros",
    title: "Your credit report deserves to be questioned.",
    description: DESCRIPTION,
    images: [{ url: "/media/og-landing.jpg", width: 1200, height: 630, alt: "Three credit reports compared field by field in the Clarity Credit Pros analysis view" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Your credit report deserves to be questioned.",
    description: DESCRIPTION,
    images: ["/media/og-landing.jpg"],
  },
};

const FAQ: [string, string][] = [
  [
    "What does Clarity Credit Pros do?",
    "It reads your Equifax, Experian and TransUnion reports, compares every account field by field, and flags what doesn't line up. You confirm the facts, review dispute letters drafted from them, and approve each one before it goes out.",
  ],
  [
    "Does the free scan affect my credit score?",
    "No. You upload reports you already have — free copies come from annualcreditreport.com — so nothing new is pulled from your file.",
  ],
  [
    "Does a difference between bureaus mean there's an error?",
    "Not by itself. Bureaus update on different days, so some differences have ordinary explanations. A difference is a reason to look closer, and the audit shows you which ones are worth checking.",
  ],
  [
    "Who sends the dispute letters?",
    "You do, through the platform. Nothing is sent without your approval. Approved letters go out by USPS mail through our delivery partner, LetterStream, Certified Mail by default, with the postage cost shown before you send.",
  ],
  [
    "What does it cost?",
    "The three-bureau scan is free with no card. Letters, tracking and automatic three-bureau report import come with a MyFreeScoreNow plan, from $49.99 per month, billed and cancelled through MyFreeScoreNow. There's no setup fee. Clarity Credit Pros is paid a commission by MyFreeScoreNow when you enroll.",
  ],
  [
    "Will this delete accounts or raise my score?",
    "No. Nobody can honestly promise that. Bureaus decide the outcome of each reinvestigation under 15 U.S.C. § 1681i(a). We help you find what may be inaccurate and put it in writing clearly.",
  ],
];

function JsonLd() {
  const base = appBaseUrl();
  const data = [
    { "@context": "https://schema.org", "@type": "Organization", name: "Clarity Credit Pros", legalName: "Score Logic Pro LLC", url: base, logo: `${base}/icon.png`, email: "info@claritycreditpros.com", telephone: COMPANY_PHONE_E164 },
    { "@context": "https://schema.org", "@type": "WebSite", name: "Clarity Credit Pros", url: base },
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "Clarity Credit Pros",
      applicationCategory: "FinanceApplication",
      operatingSystem: "Web",
      description: DESCRIPTION,
      offers: [
        { "@type": "Offer", name: "Free three-bureau scan", price: "0", priceCurrency: "USD" },
        { "@type": "Offer", name: "Monthly plan (MyFreeScoreNow membership)", price: "49.99", priceCurrency: "USD", description: "$49.99 per month, billed by MyFreeScoreNow; three-bureau reports import automatically" },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQ.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    },
  ];
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}

function Head({ kicker, title, body, id }: { kicker: string; title: string; body?: string; id: string }) {
  return (
    <Reveal className="cx-head">
      <p className="cx-kicker">{kicker}</p>
      <h2 id={id} className="cx-display cx-h2">
        {title}
      </h2>
      {body && <p className="cx-body">{body}</p>}
    </Reveal>
  );
}

function CtaRow({ text, location }: { text: string; location: string }) {
  return (
    <div className="cx-cta-row">
      <p>{text}</p>
      <StartCta location={location} small />
    </div>
  );
}

export default function Landing() {
  return (
    <>
      {/* Hide scroll-reveal content only when JS runs; set before paint. */}
      <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('cx-js')" }} />
      <JsonLd />
      <div className="cx">
        <SiteNav tone="dark" />
        <main id="main-content">
          <Hero />

          {FILMS_READY && (
          <section className="cx-section" id="spokesperson" data-cx-section="spokesperson" aria-labelledby="cx-spokesperson-title">
            <div className="cx-wrap">
              <div className="cx-split">
                <Reveal>
                  <p className="cx-kicker">Watch · 31 seconds</p>
                  <h2 id="cx-spokesperson-title" className="cx-display cx-h2">
                    Your credit tells a story. Do you know what&rsquo;s being reported?
                  </h2>
                  <p className="cx-body">
                    Clarity Credit Pros helps you review your reports, organize your documents and track your next steps, all in one place.
                  </p>
                  <p className="cx-body" style={{ fontSize: 13, opacity: 0.7 }}>
                    AI-generated spokesperson. Educational content only. Results vary. No guarantee of any outcome.
                  </p>
                </Reveal>
                <Reveal>
                  <div className="cx-trailer-v">
                    <FilmPlayer where="home-spokesperson" film={SPOKESPERSON_HOME} />
                  </div>
                </Reveal>
              </div>
            </div>
          </section>

          )}

          {FILMS_READY && (
          <section className="cx-section" id="trailer" data-cx-section="trailer" aria-labelledby="cx-trailer-title">
            <div className="cx-wrap">
              <div className="cx-split">
                <Reveal>
                  <p className="cx-kicker">The 45-second tour</p>
                  <h2 id="cx-trailer-title" className="cx-display cx-h2">
                    Three bureaus. Thousands of reporting details.
                  </h2>
                  <ul className="cx-questions" style={{ marginTop: 28 }}>
                    <li>
                      What could be hiding <span>across your three reports?</span>
                    </li>
                    <li>
                      Is the same account <span>reported the same way everywhere?</span>
                    </li>
                    <li>
                      Have you examined <span>the details behind every account?</span>
                    </li>
                  </ul>
                  <p className="cx-body">
                    Incorrect or inconsistent reporting can have consequences. Understanding what&rsquo;s being reported is the first step toward
                    addressing potential errors.
                  </p>
                </Reveal>
                <Reveal>
                  <Trailer />
                </Reveal>
              </div>
            </div>
          </section>
          )}

          <section className="cx-section" id="simulator" data-cx-section="simulator" aria-labelledby="cx-sim-title">
            <div className="cx-wrap">
              <Head
                id="cx-sim-title"
                kicker="Credit report intelligence simulator"
                title="See what we're looking for."
                body="Pick a sample account and follow a report through the system: read, extracted, compared across bureaus, reviewed, explained and organized. Tap any field along the way."
              />
              <Reveal>
                <Simulator />
              </Reveal>
              <CtaRow text="Ready to see what your own reports say?" location="after-simulator" />
            </div>
          </section>

          <section className="cx-section" id="chamber" data-cx-section="chamber" aria-labelledby="cx-chamber-title">
            <div className="cx-wrap">
              <Head
                id="cx-chamber-title"
                kicker="Three-bureau comparison"
                title="One account. Three versions. Every field side by side."
                body="Each bureau keeps its own copy of your accounts. The lines connect the same field across all three — pink where they agree, amber where they don't. Select a field to see what it means."
              />
              <Reveal>
                <Chamber />
              </Reveal>
            </div>
          </section>

          <section className="cx-section" id="knowledge" data-cx-section="knowledge" aria-labelledby="cx-know-title">
            <div className="cx-wrap">
              <Head
                id="cx-know-title"
                kicker="Credit report knowledge center"
                title="Know what's being reported about you."
                body="A single account carries a dozen or more reporting fields. Select one to see what it means, where it appears, why accuracy matters, what to compare, and which documents help."
              />
              <Reveal>
                <Knowledge />
              </Reveal>
              <CtaRow text="Understand every field on your own reports." location="after-knowledge" />
            </div>
          </section>

          <section className="cx-section" id="examine" data-cx-section="examine" aria-labelledby="cx-examine-title">
            <div className="cx-wrap">
              <Head
                id="cx-examine-title"
                kicker="Start where you're curious"
                title="What would you like to examine?"
                body="Choose a topic. You'll see what to look for on your reports and how the platform handles it — no personal information needed."
              />
              <Reveal>
                <Examine />
              </Reveal>
            </div>
          </section>

          <section className="cx-section" id="command" data-cx-section="command" aria-labelledby="cx-cmd-title">
            <div className="cx-wrap">
              <Head
                id="cx-cmd-title"
                kicker="Command Center"
                title="Your whole case, in one place."
                body="This is the workspace you'll use, shown with sample data: accounts, the analysis, your documents, drafted letters, approvals and the 30-day clocks. Every tab is part of the app today."
              />
              <Reveal>
                <CommandPreview />
              </Reveal>
            </div>
          </section>

          <section className="cx-section" id="workflow" data-cx-section="workflow" aria-labelledby="cx-flow-title">
            <div className="cx-wrap">
              <Head
                id="cx-flow-title"
                kicker="How it works"
                title="From report to response in ten steps. You decide at every gate."
                body="The steps marked You wait for you. Nothing that needs your approval happens on its own."
              />
              <Reveal>
                <Workflow />
              </Reveal>
            </div>
          </section>

          <section className="cx-section" id="trust" data-cx-section="trust" aria-labelledby="cx-trust-title">
            <div className="cx-wrap">
              <Head id="cx-trust-title" kicker="Trust and transparency" title="Credit intelligence. Data analysis. Consumer-controlled enforcement." />
              <Reveal className="cx-trust">
                <div className="cx-panel">
                  <h3 className="cx-h3">What the platform does</h3>
                  <ul className="cx-check">
                    <li>Organizes all three credit reports into one file</li>
                    <li>Analyzes reporting data account by account</li>
                    <li>Identifies potential inconsistencies across bureaus</li>
                    <li>Explains every reporting field in plain language</li>
                    <li>Organizes your supporting documents</li>
                    <li>Prepares dispute letters from the facts you confirm</li>
                    <li>Waits for you to review and approve each document</li>
                    <li>Keeps a dated history of everything sent and received</li>
                  </ul>
                </div>
                <div className="cx-panel">
                  <h3 className="cx-h3">What it can&rsquo;t promise</h3>
                  <ul className="cx-check cx-check--no">
                    <li>Deletions, corrections or any specific outcome — the bureaus decide each reinvestigation</li>
                    <li>A higher credit score</li>
                    <li>That every difference is an error</li>
                    <li>Legal advice — Clarity Credit Pros is software, not a law firm</li>
                  </ul>
                </div>
                <div className="cx-panel">
                  <h3 className="cx-h3">How your data is protected</h3>
                  <ul className="cx-check">
                    <li>Encrypted connections (HTTPS) on every page</li>
                    <li>SSNs, ID documents and PINs sealed with AES-256-GCM encryption</li>
                    <li>Passwords stored only as salted scrypt hashes</li>
                    <li>Sign-in locks after 5 wrong tries</li>
                    <li>Account numbers stored masked — never in full</li>
                    <li>Row-level access controls on the database</li>
                    <li>Your data is never sold</li>
                  </ul>
                </div>
              </Reveal>
              <Reveal>
                <p className="cx-trust__claim">
                  Self-service software: you run your case. We give you the analysis, the paperwork and the tracking — and every decision stays
                  yours.
                </p>
              </Reveal>
              <CtaRow text="Your credit information is already being reported. Understanding it shouldn't have to wait." location="after-trust" />
            </div>
          </section>

          <section className="cx-section" id="reviews" data-cx-section="reviews" aria-labelledby="cx-reviews-title">
            <div className="cx-wrap">
              <Head id="cx-reviews-title" kicker="Customer experiences" title="Real reviews only." />
              {VERIFIED_REVIEWS.length > 0 ? (
                <div className="cx-reviews">
                  {VERIFIED_REVIEWS.map((r) => (
                    <figure className="cx-panel" key={`${r.name}-${r.permissionDate}`} style={{ margin: 0 }}>
                      <blockquote>&ldquo;{r.quote}&rdquo;</blockquote>
                      <figcaption className="cx-fine" style={{ padding: "0 24px 22px" }}>
                        {r.name}
                        {r.location ? ` · ${r.location}` : ""}
                        {r.verifiedMember ? " · Verified member" : ""}
                      </figcaption>
                    </figure>
                  ))}
                </div>
              ) : (
                <Reveal className="cx-panel cx-reviews-empty">
                  <p className="cx-body" style={{ fontSize: 17, color: "var(--silver-2)" }}>
                    Clarity Credit Pros is new, and we won&rsquo;t invent testimonials, star ratings or results. Reviews from real customers, shared
                    with their permission, will appear here.
                  </p>
                  <div>
                    <StartCta location="reviews" small />
                  </div>
                </Reveal>
              )}
            </div>
          </section>

          <section className="cx-section" id="pricing" data-cx-section="pricing" aria-labelledby="cx-price-title">
            <div className="cx-wrap">
              <Head id="cx-price-title" kicker="Pricing" title="Clear pricing. No setup fee." />
              <Reveal className="cx-price">
                <div className="cx-panel">
                  <span className="cx-price__step">Step 1</span>
                  <p className="cx-price__amt">
                    $0 <small>scan</small>
                  </p>
                  <p className="cx-body">Upload your three reports and see the full audit. No card.</p>
                </div>
                <div className="cx-panel is-main">
                  <span className="cx-price__step">Step 2</span>
                  <p className="cx-price__amt">
                    $49.99 <small>/ month</small>
                  </p>
                  <p className="cx-body">Enroll with MyFreeScoreNow and link it here. All three bureau reports import into your audit — no uploads.</p>
                </div>
                <div className="cx-panel">
                  <span className="cx-price__step">Every round</span>
                  <p className="cx-price__amt">
                    Auto <small>re-pull</small>
                  </p>
                  <p className="cx-body">Fresh reports for each dispute round. Quarterly, half-yearly and annual billing at 10–20% off on MyFreeScoreNow.</p>
                </div>
              </Reveal>
              <p className="cx-fine">
                Postage is paid by you through LetterStream, with the cost shown before anything is sent.{" "}
                <strong>Your plan is billed and cancelled through MyFreeScoreNow under its policies.</strong>{" "}
                Clarity Credit Pros is paid a commission by MyFreeScoreNow when you enroll.{" "}
                <a href="/pricing" style={{ color: "var(--cyan)" }}>
                  Full pricing details
                </a>
              </p>
            </div>
          </section>

          <section className="cx-section" id="faq" data-cx-section="faq" aria-labelledby="cx-faq-title">
            <div className="cx-wrap">
              <Head id="cx-faq-title" kicker="Questions" title="Straight answers." />
              <Reveal className="cx-faq">
                {FAQ.map(([q, a]) => (
                  <details key={q}>
                    <summary>{q}</summary>
                    <p>{a}</p>
                  </details>
                ))}
              </Reveal>
            </div>
          </section>

          <Reveal as="section" className="cx-final" id="final">
            <div className="cx-wrap" data-cx-section="final">
              <div className="cx-merge" aria-hidden="true">
                <i />
                <i />
                <i />
                <b>
                  <BrandMark tone="dark" size={56} />
                </b>
              </div>
              <h2 className="cx-display cx-h2">Your credit. Your information. Your right to understand it.</h2>
              <p className="cx-lead">
                Take a closer look at what&rsquo;s being reported. Use intelligent technology to examine your credit information, identify potential
                inconsistencies, and organize your next steps.
              </p>
              <div className="cx-actions">
                <StartCta location="final" />
                <GhostCta href="#workflow" location="final">
                  Explore how it works
                </GhostCta>
              </div>
              <p className="cx-fine">Free three-bureau scan · No card · You approve every letter</p>
              <div className="cx-legal">
                <LegalNotice />
              </div>
            </div>
          </Reveal>
        </main>
        <SiteFooter />
        <StickyCta />
        <LandingAnalytics />
      </div>
    </>
  );
}
