"use client";

/**
 * Shared client pieces for the landing page: campaign-aware CTA links,
 * reduced-motion, scroll reveal, and section/scroll-depth analytics.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { track } from "@/lib/analytics/posthog";
import { CTA_LABEL } from "@/lib/cinematic/data";

const FORWARD = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "ce_r", "ref", "gclid", "fbclid"];

/** Attribution params from the landing URL, forwarded to onboarding so
 *  campaign source survives the click. Nothing personal is forwarded. */
export function useCampaignQuery(): string {
  const [qs, setQs] = useState("");
  useEffect(() => {
    const src = new URLSearchParams(window.location.search);
    const out = new URLSearchParams();
    for (const k of FORWARD) {
      const v = src.get(k);
      if (v && v.length <= 120) out.set(k, v);
    }
    const s = out.toString();
    setQs(s ? `?${s}` : "");
  }, []);
  return qs;
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

const Arrow = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 12h13M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** The one primary action, everywhere: onboarding, attribution kept. */
export function StartCta({ location, label = CTA_LABEL, small = false }: { location: string; label?: string; small?: boolean }) {
  const qs = useCampaignQuery();
  return (
    <a
      href={`/onboarding${qs}`}
      className={`cx-btn${small ? " cx-btn--sm" : ""}`}
      onClick={() => track("landing_cta_click", { location, cta: "start" })}
    >
      {label}
      <Arrow />
    </a>
  );
}

export function GhostCta({ href, location, children }: { href: string; location: string; children: ReactNode }) {
  return (
    <a href={href} className="cx-btn cx-btn--ghost" onClick={() => track("landing_cta_click", { location, cta: href })}>
      {children}
    </a>
  );
}

/** Adds .is-in when the element scrolls into view (once). */
export function Reveal({ children, className = "", as: Tag = "div", id }: { children: ReactNode; className?: string; as?: "div" | "section"; id?: string }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!("IntersectionObserver" in window)) {
      el.classList.add("is-in");
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            el.classList.add("is-in");
            io.disconnect();
          }
        }
      },
      { rootMargin: "0px 0px -12% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <Tag ref={ref as never} id={id} className={`cx-reveal ${className}`}>
      {children}
    </Tag>
  );
}

/**
 * Page-level analytics: one landing_view (with source), section views
 * the first time each [data-cx-section] is half on screen, and scroll
 * depth at 25/50/75/100%.
 */
export function LandingAnalytics() {
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    track("landing_view", {
      source: q.get("utm_source") ?? (document.referrer ? new URL(document.referrer).hostname : "direct"),
      medium: q.get("utm_medium") ?? "",
      campaign: q.get("utm_campaign") ?? "",
      content: q.get("utm_content") ?? "",
    });
    const seen = new Set<string>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.cxSection;
          if (e.isIntersecting && id && !seen.has(id)) {
            seen.add(id);
            track("landing_section_view", { section: id });
          }
        }
      },
      { threshold: 0.35 },
    );
    document.querySelectorAll<HTMLElement>("[data-cx-section]").forEach((el) => io.observe(el));
    const marks = [25, 50, 75, 100];
    const hit = new Set<number>();
    const onScroll = () => {
      const h = document.documentElement;
      const pct = ((h.scrollTop + window.innerHeight) / h.scrollHeight) * 100;
      for (const m of marks) {
        if (pct >= m - 1 && !hit.has(m)) {
          hit.add(m);
          track("landing_scroll_depth", { percent: m });
        }
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
  return null;
}
