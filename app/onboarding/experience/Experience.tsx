"use client";

/**
 * The signup experience on /onboarding (account step).
 * Message order: attention → recognition → curiosity → education →
 * trust → value → action. Every section answers one question a
 * visitor is asking; every CTA opens the real account panel.
 */
import { useEffect, useRef, useState } from "react";
import Knowledge from "@/app/_landing/Knowledge";
import { track } from "@/lib/analytics/posthog";
import SignupHero from "./SignupHero";
import FilmPlayer, { FILMS_READY, SPOKESPERSON_SIGNUP } from "@/app/components/FilmPlayer";
import { BureauCards, ProcessSimulator, ProductPreview, SearchFaq, ToolCards } from "./modules";
import { CostCalculator, ReadinessCheck } from "./EntryModules";
import { CtaBand, SignupContext, StartScan } from "./ctas";
import "@/app/_landing/cinematic.css";
import "../entry.css";
import "./experience.css";

function Section({ id, kicker, title, body, children }: { id: string; kicker: string; title: string; body?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const seen = useRef(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          el.classList.add("is-in");
          if (!seen.current) {
            seen.current = true;
            track("signup_section_view", { section: id });
          }
        }
      },
      { threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [id]);
  return (
    <section ref={ref} id={id} className="sx-section" aria-labelledby={`${id}-t`}>
      <header className="sx-section__head">
        <p className="sx-kicker">{kicker}</p>
        <h2 id={`${id}-t`} className="sx-h2">
          {title}
        </h2>
        {body && <p className="sx-section__body">{body}</p>}
      </header>
      {children}
    </section>
  );
}

const RECOGNITION = [
  "You pulled your report and couldn't tell what was wrong — only that something was.",
  "You disputed online and got “verified” back in days, with no explanation.",
  "You were told to just wait seven years.",
];

export default function Experience({ onStart }: { onStart: (from: string) => void }) {
  return (
    <SignupContext.Provider value={onStart}>
      <div className="sx">
        <SignupHero />

        {/* First look: the spokesperson walkthrough */}
        {FILMS_READY && (
        <Section
          id="sx-guide"
          kicker="Watch · 35 seconds"
          title="Upload. Review. Organize. Track."
          body="How it works, in 35 seconds: create your account, upload a supported report, review what's reported, then keep your documents and disputes in one place. AI-generated spokesperson; results vary."
        >
          <FilmPlayer where="signup-spokesperson" film={SPOKESPERSON_SIGNUP} />
        </Section>
        )}

        {/* Recognition */}
        <section className="sx-recog" aria-label="Sound familiar">
          <ul>
            {RECOGNITION.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <p className="sx-recog__turn">
            You&rsquo;re not the problem. <span>Unchecked reporting is.</span> Federal law requires every line on your report to be accurate and
            complete (15 U.S.C. § 1681e(b)) — and gives you the right to make the bureaus prove it.
          </p>
          <p className="sx-recog__stat">
            <b>1 in 5</b> consumers had an error on at least one of their three credit reports in the Federal Trade Commission&rsquo;s national
            accuracy study. <small>FTC Report to Congress under FACTA § 319, December 2012.</small>
          </p>
        </section>

        {/* Curiosity: the film */}
        {FILMS_READY && (
        <Section
          id="sx-film"
          kicker="Watch · 45 seconds"
          title="Three reports in. Every field compared. You decide what happens next."
          body="The real product, full screen, with sample data. Jump to any part."
        >
          <FilmPlayer where="signup" chapters />
        </Section>
        )}

        <Section
          id="sx-check"
          kicker="Make it personal"
          title="Three taps. Your plan."
          body="Tell us what's hurting your file and what's riding on it. No personal details — just where your audit should look first."
        >
          <ReadinessCheck />
        </Section>

        {/* Education A: analyzer */}
        <Section
          id="sx-analyzer"
          kicker="Interactive report analyzer · sample data"
          title="Every line on your report means something. Tap one."
          body="Account status, balances, dates, payment history — what each field means, where it appears, why accuracy matters, and what documents help."
        >
          <div className="cx sx-cx">
            <Knowledge />
          </div>
        </Section>

        {/* Education B: bureaus */}
        <Section
          id="sx-bureaus"
          kicker="Three bureaus · three versions of you"
          title="Same account. Different stories."
          body="Each bureau keeps its own copy of your file. Open a report to see what it says — and how the platform organizes it."
        >
          <BureauCards />
        </Section>

        <CtaBand title="What do your three reports say?" body="Free scan: upload them and see every finding, account by account. No card." from="band-bureaus" />

        {/* What happens: process */}
        <Section
          id="sx-process"
          kicker="What happens when you start"
          title="Nine steps. You hold every decision."
          body="The software does the reading, comparing and paperwork. You confirm, approve and send."
        >
          <ProcessSimulator />
        </Section>

        {/* Loss anchoring */}
        <Section
          id="sx-cost"
          kicker="Why it matters"
          title="An unchecked file has a price."
          body="Lenders price every loan from what's reported. Move the sliders to see what a rate gap costs — plain math, no promises."
        >
          <CostCalculator />
        </Section>

        {/* Value: tools */}
        <Section
          id="sx-tools"
          kicker="Inside Clarity Credit Pros"
          title="Ten tools. One file."
          body="Not a pack of form letters — a complete workspace for understanding, documenting and managing your credit disputes."
        >
          <ToolCards />
        </Section>

        {/* Value: product preview */}
        <Section
          id="sx-product"
          kicker="Product preview · sample data"
          title="Everything you need to manage your credit review and dispute process."
          body="Dashboard, three-bureau organization, findings, letters, evidence, approvals and deadlines — explore the workspace you'll use."
        >
          <ProductPreview />
        </Section>

        <CtaBand title="Your workspace is ready when you are." body="Opening your file takes about a minute. The scan is free." from="band-product" />

        {/* Trust */}
        <Section id="sx-trust" kicker="Trust" title="Your file. Your documents. Your call.">
          <div className="sx-trust">
            <div className="sx-trust__card">
              <h3>How your data is protected</h3>
              <ul>
                <li>HTTPS on every page and every upload</li>
                <li>SSNs, ID documents and PINs sealed with AES-256-GCM</li>
                <li>Passwords stored only as salted scrypt hashes</li>
                <li>Sign-in locks after 5 wrong tries; one-time email sign-in links expire in 20 minutes</li>
                <li>Full account numbers are never stored</li>
              </ul>
            </div>
            <div className="sx-trust__card">
              <h3>How your documents are used</h3>
              <ul>
                <li>Reports: read to build your audit — nothing else</li>
                <li>ID and proof of address: enclosed with letters you approve</li>
                <li>Evidence: attached only to the finding it supports</li>
                <li>Your data is never sold</li>
              </ul>
            </div>
            <div className="sx-trust__card">
              <h3>What stays in your control</h3>
              <ul>
                <li>Every letter waits for your approval</li>
                <li>Every consent you give is recorded and visible</li>
                <li>Unsubscribe from non-essential email in one tap</li>
                <li>
                  Ask for your data to be deleted by emailing <a href="mailto:info@claritycreditpros.com">info@claritycreditpros.com</a>
                </li>
                <li>
                  Read the <a href="/privacy">Privacy Policy</a> and <a href="/terms">Terms</a> in plain language
                </li>
              </ul>
            </div>
          </div>
        </Section>

        <Section id="sx-faq" kicker="Straight answers" title="Ask anything.">
          <SearchFaq />
        </Section>

        {/* Action */}
        <section className="sx-final" aria-labelledby="sx-final-t">
          <h2 id="sx-final-t" className="sx-h2">
            Their reporting. Your rights. <span>Your move.</span>
          </h2>
          <p>Open your file in about a minute. Upload your reports. See exactly what they&rsquo;re saying about you.</p>
          <StartScan from="final" />
          <p className="sx-fine">Free scan · No card · No credit pull · You approve every letter</p>
        </section>
        <StickyStart />
      </div>
    </SignupContext.Provider>
  );
}

/** Phones: a slim bar with the primary action once the hero is gone. */
function StickyStart() {
  const [on, setOn] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bar.current?.toggleAttribute("inert", !on);
  }, [on]);
  useEffect(() => {
    const onScroll = () => setOn(window.scrollY > window.innerHeight * 0.9);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <div ref={bar} className={`sx-sticky${on ? " is-on" : ""}`} aria-hidden={!on}>
      <span>
        <b>Free three-bureau scan</b>
        <small>No card · No credit pull</small>
      </span>
      <StartScan from="sticky" small label="Start free scan" />
    </div>
  );
}
