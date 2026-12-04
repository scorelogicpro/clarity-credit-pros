"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { onFlagVariant, track } from "@/lib/analytics/posthog";
import { readStoredOnboardingSessionId } from "@/lib/command-center/session";
import { BUREAUS, CAMPAIGN_THEMES, HEADLINES, SAMPLE_ACCOUNTS, type FieldId, type HeadlineVariant } from "@/lib/cinematic/data";
import { GhostCta, StartCta, useReducedMotion } from "./shared";

/* ── Particles: a faint data field behind the hero ─────────────── */
function Particles({ off }: { off: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || off) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const n = window.innerWidth < 700 ? 28 : 56;
    let w = 0;
    let h = 0;
    const pts = Array.from({ length: n }, () => ({ x: Math.random(), y: Math.random(), vx: (Math.random() - 0.5) * 0.00018, vy: (Math.random() - 0.5) * 0.00018, r: Math.random() * 1.4 + 0.4 }));
    const size = () => {
      w = c.clientWidth;
      h = c.clientHeight;
      c.width = w * dpr;
      c.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    size();
    let raf = 0;
    let visible = true;
    const frame = () => {
      raf = requestAnimationFrame(frame);
      if (!visible) return;
      ctx.clearRect(0, 0, w, h);
      for (const p of pts) {
        p.x = (p.x + p.vx + 1) % 1;
        p.y = (p.y + p.vy + 1) % 1;
      }
      for (let i = 0; i < n; i++) {
        const a = pts[i];
        for (let j = i + 1; j < n; j++) {
          const b = pts[j];
          const dx = (a.x - b.x) * w;
          const dy = (a.y - b.y) * h;
          const d = dx * dx + dy * dy;
          if (d < 14000) {
            ctx.strokeStyle = `rgba(255, 95, 174,${0.09 * (1 - d / 14000)})`;
            ctx.lineWidth = 0.6;
            ctx.beginPath();
            ctx.moveTo(a.x * w, a.y * h);
            ctx.lineTo(b.x * w, b.y * h);
            ctx.stroke();
          }
        }
        ctx.fillStyle = "rgba(255, 170, 214,0.55)";
        ctx.beginPath();
        ctx.arc(a.x * w, a.y * h, a.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    raf = requestAnimationFrame(frame);
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(c);
    window.addEventListener("resize", size);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      window.removeEventListener("resize", size);
    };
  }, [off]);
  return <canvas ref={ref} className="cx-particles" aria-hidden="true" />;
}

/* ── The cinematic stage ───────────────────────────────────────── */
const STAGE_ACCOUNT = SAMPLE_ACCOUNTS.find((a) => a.id === "collection")!;
const STAGE_FIELDS: { id: FieldId; label: string }[] = [
  { id: "status", label: "Status" },
  { id: "balance", label: "Balance" },
  { id: "pastDue", label: "Past due" },
  { id: "opened", label: "Opened" },
  { id: "lastReported", label: "Reported" },
  { id: "dofd", label: "1st delinq." },
  { id: "accountType", label: "Type" },
];
const differs = (f: FieldId) => new Set(BUREAUS.map((b) => STAGE_ACCOUNT.values[f][b.id] ?? "")).size > 1;
const DIFF_COUNT = STAGE_FIELDS.filter((f) => differs(f.id)).length;

function Stage({ reduced }: { reduced: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<{ d: string; diff: boolean }[]>([]);

  // Wires between the same field on neighbouring reports, measured from
  // untransformed layout so the 3D animation doesn't skew them.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const sheets = Array.from(el.querySelectorAll<HTMLElement>(".cx-sheet"));
      const out: { d: string; diff: boolean }[] = [];
      for (let s = 0; s < sheets.length - 1; s++) {
        const A = sheets[s];
        const B = sheets[s + 1];
        const fa = A.querySelectorAll<HTMLElement>(".cx-field");
        const fb = B.querySelectorAll<HTMLElement>(".cx-field");
        fa.forEach((f, i) => {
          const g = fb[i];
          if (!g) return;
          const x1 = A.offsetLeft + f.offsetLeft + f.offsetWidth;
          const y1 = A.offsetTop + f.offsetTop + f.offsetHeight / 2;
          const x2 = B.offsetLeft + g.offsetLeft;
          const y2 = B.offsetTop + g.offsetTop + g.offsetHeight / 2;
          const mx = (x1 + x2) / 2;
          out.push({ d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, diff: f.classList.contains("is-diff") });
        });
      }
      setPaths(out);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Gentle parallax tilt following the pointer (desktop only).
  useEffect(() => {
    const el = root.current;
    if (!el || reduced || window.matchMedia("(pointer: coarse)").matches) return;
    const hero = el.closest(".cx-hero") as HTMLElement | null;
    if (!hero) return;
    const move = (e: PointerEvent) => {
      const r = hero.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      el.style.setProperty("--ry", `${x * 8}deg`);
      el.style.setProperty("--rx", `${-y * 6}deg`);
    };
    hero.addEventListener("pointermove", move);
    return () => hero.removeEventListener("pointermove", move);
  }, [reduced]);

  return (
    <div className="cx-stage" ref={root} role="img" aria-label="Illustration with sample data: three credit reports split into fields, the same fields are compared across Equifax, Experian and TransUnion, and three that differ are highlighted in an analysis summary.">
      <div className="cx-stage__floor" />
      <span className="cx-stage__label cx-sample">Sample data</span>
      <div className="cx-stage__tilt">
        <div aria-hidden="true">
          {BUREAUS.map((b) => (
            <div className="cx-sheet" key={b.id}>
              <div className="cx-sheet__name">{b.name}</div>
              <div className="cx-sheet__sub">{STAGE_ACCOUNT.name.replace("SAMPLE ", "Sample ").toLowerCase().replace(/^./, (c) => c.toUpperCase())}</div>
              {STAGE_FIELDS.map((f, i) => (
                <div key={f.id} className={`cx-field${differs(f.id) ? " is-diff" : ""}`} style={{ ["--i" as string]: i, ["--sx" as string]: (i % 2 ? 1 : -1) * 6 }}>
                  <span>{f.label}</span>
                  <b>{STAGE_ACCOUNT.values[f.id][b.id] ?? "—"}</b>
                </div>
              ))}
            </div>
          ))}
          <svg className="cx-links">
            {paths.map((p, i) => (
              <path key={i} d={p.d} className={p.diff ? "is-diff" : undefined} style={{ animationDelay: `${(i % STAGE_FIELDS.length) * 0.08}s` }} />
            ))}
          </svg>
          <div className="cx-beam" />
          <div className="cx-dash">
            <div className="cx-dash__row">
              <div>
                <div className="cx-dash__k">Bureaus</div>
                <div className="cx-dash__v">3</div>
              </div>
              <div>
                <div className="cx-dash__k">Fields compared</div>
                <div className="cx-dash__v">{STAGE_FIELDS.length * 3}</div>
              </div>
              <div>
                <div className="cx-dash__k">Potential inconsistencies</div>
                <div className="cx-dash__v is-amber">{DIFF_COUNT}</div>
              </div>
            </div>
            <div className="cx-dash__bar">
              <i style={{ width: `${((STAGE_FIELDS.length - DIFF_COUNT) / STAGE_FIELDS.length) * 100}%` }} />
              <i style={{ width: `${(DIFF_COUNT / STAGE_FIELDS.length) * 100}%` }} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Hero ───────────────────────────────────────────────────────── */
interface JourneyNext {
  label: string;
  href: string;
  description: string;
}

export default function Hero() {
  const reduced = useReducedMotion();
  const [variant, setVariant] = useState<HeadlineVariant>("control");
  const [campaign, setCampaign] = useState<string | null>(null);
  const [resume, setResume] = useState<{ next: JourneyNext; completed: number; total: number } | null>(null);

  // Headline experiment (PostHog flag "landing-hero-headline").
  useEffect(
    () =>
      onFlagVariant("landing-hero-headline", (v) => {
        if (v && v in HEADLINES) setVariant(v as HeadlineVariant);
        track("landing_headline_shown", { variant: v && v in HEADLINES ? v : "control" });
      }),
    [],
  );

  // Continuity with the email that brought the visitor here.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const camp = q.get("utm_campaign");
    const day = Number((q.get("utm_content") ?? "").replace(/^day-/, ""));
    if (camp === "credit-facts-45" && day) {
      const t = CAMPAIGN_THEMES.find((c) => day >= c.from && day <= c.to);
      if (t) setCampaign(`From today's email on ${t.theme}`);
    } else if (camp === "journey-recovery") {
      setCampaign("Your progress is saved");
    }
  }, []);

  // Returning customer: offer their real next step.
  useEffect(() => {
    const id = readStoredOnboardingSessionId();
    if (!id) return;
    fetch(`/api/journey?sessionId=${encodeURIComponent(id)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.completed === "number" && d.next) setResume({ next: d.next, completed: d.completed, total: d.total });
      })
      .catch(() => {});
  }, []);

  return (
    <section className="cx-hero" data-cx-section="hero" aria-labelledby="cx-hero-title">
      <Particles off={reduced} />
      <div className="cx-wrap cx-hero__grid">
        <div>
          {campaign && (
            <p className="cx-hero__campaign">
              <b>●</b> {campaign}
            </p>
          )}
          <p className="cx-kicker">Credit intelligence for Equifax, Experian and TransUnion</p>
          <h1 id="cx-hero-title" className="cx-display cx-h1">
            {HEADLINES[variant]}
          </h1>
          <p className="cx-lead">Discover what automated credit intelligence can uncover in the information being reported about you.</p>
          <div className="cx-actions">
            <StartCta location="hero" />
            <GhostCta href="#trailer" location="hero">
              See how it works
            </GhostCta>
          </div>
          <p className="cx-hero__support">
            Take control of the investigation. Begin with your credit report. <strong style={{ color: "var(--silver-2)" }}>Free scan · no card.</strong>
          </p>
          {resume && (
            <div className="cx-resume">
              <p>
                Welcome back — {resume.completed} of {resume.total} steps done.
                <small>Next: {resume.next.label}</small>
              </p>
              <a className="cx-btn cx-btn--ghost cx-btn--sm" href={resume.next.href} onClick={() => track("landing_resume_click", { step: resume.next.label })}>
                Continue
              </a>
            </div>
          )}
          <ul className="cx-hero__proof">
            <li>All three bureaus, field by field</li>
            <li>You approve every letter</li>
            <li>Letters cite 15 U.S.C. § 1681i(a)</li>
          </ul>
        </div>
        <Stage reduced={reduced} />
      </div>
      <a className="cx-hero__scroll" href="#trailer">
        Scroll to the tour
        <span />
      </a>
    </section>
  );
}
