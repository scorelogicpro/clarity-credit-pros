"use client";

/**
 * Signup hero. Headline animates in word by word; the supporting line
 * rotates through four true statements about the product. The stage is
 * an illustration with sample data: three bureau cards in depth, a pink
 * scan, data flowing into an analysis panel that flags differences, a
 * dispute-workflow preview that cycles, and the evidence stack.
 */
import { useEffect, useRef, useState } from "react";
import { BUREAUS, SAMPLE_ACCOUNTS } from "@/lib/cinematic/data";
import { useReducedMotion } from "@/app/_landing/shared";
import { track } from "@/lib/analytics/posthog";
import { StartScan, WatchTour } from "./ctas";

const HEADLINE = ["Know", "what", "they", "report.", "Challenge", "what's", "wrong."];
const BREAK_AFTER = 3; // line break after "report."

const ROTATING = [
  "All three bureaus, compared field by field.",
  "Every flagged item explained in plain English.",
  "Dispute letters drafted for you — sent only when you approve.",
  "Every 30-day deadline tracked to the day.",
];

const ACCT = SAMPLE_ACCOUNTS.find((a) => a.id === "collection") ?? SAMPLE_ACCOUNTS[0];
const ROWS: { id: "status" | "balance" | "pastDue" | "opened" | "dofd"; label: string }[] = [
  { id: "status", label: "Status" },
  { id: "balance", label: "Balance" },
  { id: "pastDue", label: "Past due" },
  { id: "opened", label: "Opened" },
  { id: "dofd", label: "1st delinq." },
];
const differs = (id: (typeof ROWS)[number]["id"]) => new Set(BUREAUS.map((b) => ACCT.values[id][b.id] ?? "")).size > 1;
const FLAGGED = ROWS.filter((r) => differs(r.id));

const WORKFLOW = ["Finding confirmed", "Letter drafted", "Waiting for your approval", "Sent · certified", "Day 12 of 30"];

function Stage({ reduced }: { reduced: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [wf, setWf] = useState(0);
  const [focus, setFocus] = useState<string | null>(null);

  useEffect(() => {
    if (reduced) return;
    const t = window.setInterval(() => setWf((n) => (n + 1) % WORKFLOW.length), 2200);
    return () => window.clearInterval(t);
  }, [reduced]);

  // Pointer parallax (desktop only).
  useEffect(() => {
    const el = root.current;
    if (!el || reduced || window.matchMedia("(pointer: coarse)").matches) return;
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      el.style.setProperty("--px", `${((e.clientX - r.left) / r.width - 0.5) * 2}`);
      el.style.setProperty("--py", `${((e.clientY - r.top) / r.height - 0.5) * 2}`);
    };
    el.addEventListener("pointermove", move);
    return () => el.removeEventListener("pointermove", move);
  }, [reduced]);

  return (
    <div
      className="sx-stage"
      ref={root}
      role="img"
      aria-label="Illustration with sample data: three bureau report cards are scanned, matching fields flow into an analysis panel, and the fields that differ are flagged for review."
    >
      <span className="sx-sample">Illustration · sample data</span>
      <div className="sx-stage__depth" aria-hidden="true">
        <div className="sx-bcards">
          {BUREAUS.map((b, i) => (
            <div
              key={b.id}
              className={`sx-bcard${focus === b.id ? " is-focus" : ""}`}
              style={{ ["--i" as string]: i }}
              onMouseEnter={() => setFocus(b.id)}
              onMouseLeave={() => setFocus(null)}
            >
              <span className="sx-bcard__name">{b.name}</span>
              <span className="sx-bcard__acct">
                {ACCT.name.replace("SAMPLE ", "Sample ").toLowerCase().replace(/^./, (c) => c.toUpperCase())} {ACCT.mask}
              </span>
              {ROWS.map((r) => (
                <span key={r.id} className={`sx-row${differs(r.id) ? " is-diff" : ""}`}>
                  <i>{r.label}</i>
                  <b>{ACCT.values[r.id][b.id] ?? "—"}</b>
                </span>
              ))}
              <span className="sx-scan" />
            </div>
          ))}
        </div>

        <svg className="sx-flow" viewBox="0 0 600 120" preserveAspectRatio="none">
          {[0, 1, 2].map((i) => (
            <path key={i} d={`M${100 + i * 200},0 C${100 + i * 200},60 300,50 300,120`} />
          ))}
        </svg>

        <div className="sx-analysis">
          <div className="sx-analysis__head">
            <span>Analysis</span>
            <b>{FLAGGED.length} fields differ</b>
          </div>
          {FLAGGED.map((r, n) => (
            <div key={r.id} className="sx-finding" style={{ ["--n" as string]: n }}>
              <i />
              <span>{r.label}</span>
              <em>{BUREAUS.map((b) => ACCT.values[r.id][b.id] ?? "—").join(" · ")}</em>
            </div>
          ))}
        </div>

        <div className="sx-float sx-float--wf">
          <span className="sx-float__k">Dispute workflow</span>
          <ol>
            {WORKFLOW.map((w, n) => (
              <li key={w} className={n < wf ? "is-done" : n === wf ? "is-on" : ""}>
                {w}
              </li>
            ))}
          </ol>
        </div>

        <div className="sx-float sx-float--ev">
          <span className="sx-float__k">Evidence</span>
          <div className="sx-docs">
            <span className="sx-doc">Statement 08/2026</span>
            <span className="sx-doc">Photo ID</span>
            <span className="sx-doc">Proof of address</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function SignupHero() {
  const reduced = useReducedMotion();
  const [line, setLine] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (reduced || paused) return;
    const t = window.setInterval(() => setLine((n) => (n + 1) % ROTATING.length), 3600);
    return () => window.clearInterval(t);
  }, [reduced, paused]);

  useEffect(() => {
    track("signup_page_view");
  }, []);

  return (
    <section className="sx-hero" aria-labelledby="sx-hero-title">
      <div className="sx-hero__copy">
        <p className="sx-kicker">Free three-bureau credit report scan</p>
        <h2 id="sx-hero-title" className="sx-h1">
          {HEADLINE.map((w, i) => (
            <span key={i} className={`sx-word${i > BREAK_AFTER ? " is-accent" : ""}`} style={{ ["--w" as string]: i }}>
              {w}
              {i === BREAK_AFTER ? <br /> : " "}
            </span>
          ))}
        </h2>
        <p className="sx-rotate" aria-live="off" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
          <span key={line} className="sx-rotate__line">
            {ROTATING[line]}
          </span>
        </p>
        <div className="sx-actions">
          <StartScan from="hero" />
          <WatchTour />
        </div>
        <p className="sx-scan-note">
          <b>The free scan:</b> upload your Equifax, Experian and TransUnion reports and see every finding, account by account. No card. No credit
          pull. Nothing is sent without your approval.
        </p>
      </div>
      <Stage reduced={reduced} />
    </section>
  );
}
