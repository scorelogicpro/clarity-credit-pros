"use client";

/**
 * Calls to action for the signup experience. "Start your free scan"
 * opens the full-screen account panel (owned by app/onboarding/page.tsx)
 * through SignupContext; every placement reports its location.
 */
import { createContext, useContext, useRef, type ReactNode } from "react";
import { track } from "@/lib/analytics/posthog";

export const SignupContext = createContext<(from: string) => void>(() => {});

export const START_LABEL = "Start your free scan";

export function StartScan({ from, label = START_LABEL, small = false }: { from: string; label?: ReactNode; small?: boolean }) {
  const open = useContext(SignupContext);
  const ref = useRef<HTMLButtonElement>(null);
  // Magnetic pull toward the pointer (fine pointers, motion allowed).
  const onMove = (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el || e.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${(e.clientX - r.left - r.width / 2) * 0.12}px`);
    el.style.setProperty("--my", `${(e.clientY - r.top - r.height / 2) * 0.2}px`);
  };
  const onLeave = () => {
    ref.current?.style.setProperty("--mx", "0px");
    ref.current?.style.setProperty("--my", "0px");
  };
  return (
    <button
      ref={ref}
      type="button"
      className={`sx-btn${small ? " sx-btn--sm" : ""}`}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      onClick={() => {
        track("signup_cta_click", { from });
        open(from);
      }}
    >
      <span>{label}</span>
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

export function WatchTour() {
  return (
    <a className="sx-btn sx-btn--ghost" href="#sx-film" onClick={() => track("signup_cta_click", { from: "hero-tour" })}>
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M8 5v14l11-7z" fill="currentColor" />
      </svg>
      Watch the 45-second tour
    </a>
  );
}

/** A band between sections that turns attention into action. */
export function CtaBand({ title, body, from }: { title: string; body: string; from: string }) {
  return (
    <div className="sx-band">
      <div>
        <p className="sx-band__t">{title}</p>
        <p className="sx-band__b">{body}</p>
      </div>
      <StartScan from={from} small />
    </div>
  );
}
