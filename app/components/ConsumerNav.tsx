/**
 * Unified consumer navigation — Master Prompt I.11 (F-S5-03).
 *
 * "Command Center · Onboarding · Reports & Audit ·
 * Tracking · Freeze Center · Identity Protection · Regulatory
 * Center · Documents · Messages · Consents & Settings."
 * (No Disputes entry: there is no /disputes route — see below.)
 *
 * Every entry is a real route. Messages is live from Tier 7
 * (S6-22): the consumer↔staff thread at /messages, with staff
 * replies from the staff console's case view. The disputes surface
 * (confirmation cards, letters, tracking) lives on /documents and
 * is reached through the Documents entry — there is no /disputes
 * route, so no Disputes entry (chain fix round 2: the old Disputes
 * entry pointed at /documents, a mislabeled link to the Documents
 * page). Tracking shows each dispute's status.
 *
 * The nav is mounted in the root layout and shows itself only on
 * consumer pages: the marketing pages (home, pricing, how it works,
 * FAQ, legal pages, status) and the staff console have their own
 * navigation and do not get this one.
 */
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { readStoredOnboardingSessionId, resolveOnboardingSessionId } from "@/lib/command-center/session";

/** primary: shown in the bar; the rest sit under "More". */
type NavEntry = { label: string; href: string; primary?: boolean };

const ENTRIES: NavEntry[] = [
  { label: "Command Center", href: "/command-center", primary: true },
  { label: "Upload & setup", href: "/onboarding" },
  { label: "Reports & Audit", href: "/audit", primary: true },
  { label: "Tracking", href: "/tracking", primary: true },
  { label: "Freeze Center", href: "/freeze" },
  { label: "Identity Protection", href: "/identity-protection" },
  { label: "Regulatory Center", href: "/regulatory" },
  { label: "Documents", href: "/documents", primary: true },
  { label: "Messages", href: "/messages", primary: true },
  { label: "Consents & Settings", href: "/consents-settings" },
];

const HIDDEN_PREFIXES = ["/staff", "/start", "/pricing", "/how-it-works", "/faq", "/terms", "/privacy", "/cancellation", "/status", "/about", "/contact", "/resources"];

export default function ConsumerNav() {
  const pathname = usePathname();
  // The tab's stored onboarding session id, when one exists. Every
  // session-bound link carries it as ?session=: the links used to
  // be bare paths, so any navigation through this nav dropped the
  // session and every downstream page showed its empty "open it
  // from your onboarding session" state — even in the same tab
  // immediately after the wizard completed. Freeze Center keeps
  // its own session (freeze-session-id) and is left bare. Read in
  // an effect so the server render (no storage) and the first
  // client paint agree.
  const [storedSessionId, setStoredSessionId] = useState<string | null>(null);
  // Identity Protection shows only for consumers who answered "yes"
  // to the identity-theft screening (flags.identity_theft).
  const [identityQualified, setIdentityQualified] = useState(false);
  // Signed out (no stored session and no ?session= in the URL): the
  // app bar stays hidden, so visitors and crawlers never see links to
  // tools that only render an empty shell without a session (SEO
  // audit P1-2, 2026-11-25). It appears once a session exists.
  const [hasSession, setHasSession] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => setMoreOpen(false), [pathname]);
  useEffect(() => {
    if (!moreOpen) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setMoreOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [moreOpen]);
  useEffect(() => {
    setStoredSessionId(readStoredOnboardingSessionId());
    setHasSession(resolveOnboardingSessionId(window.location.search) !== null);
  }, [pathname]);
  useEffect(() => {
    if (!storedSessionId) {
      setIdentityQualified(false);
      return;
    }
    let live = true;
    fetch(`/api/onboarding/session?id=${encodeURIComponent(storedSessionId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (live) setIdentityQualified(d?.flags?.identity_theft === true);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [storedSessionId, pathname]);
  if (!hasSession || pathname === "/" || HIDDEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return null;
  }
  const visibleEntries = ENTRIES.filter((e) => e.href !== "/identity-protection" || identityQualified || pathname === "/identity-protection");
  const hrefFor = (entry: NavEntry) =>
    entry.href === "/freeze" || !storedSessionId ? entry.href : `${entry.href}?session=${encodeURIComponent(storedSessionId)}`;
  const primary = visibleEntries.filter((e) => e.primary);
  const more = visibleEntries.filter((e) => !e.primary);
  const moreActive = more.some((e) => pathname === e.href);
  return (
    <nav aria-label="Consumer" className="ce-appbar">
      <ul className="ce-appbar__inner">
        {primary.map((entry) => (
          <li key={`${entry.label}-${entry.href}`}>
            <Link
              href={hrefFor(entry)}
              aria-current={pathname === entry.href ? "page" : undefined}
              className={`ce-appbar__link${pathname === entry.href ? " is-active glass-nav-active" : ""}`}
            >
              {entry.label}
            </Link>
          </li>
        ))}
        <li className="ce-appbar__moreItem">
          <button
            type="button"
            className={`ce-appbar__link ce-appbar__more${moreActive ? " is-active glass-nav-active" : ""}`}
            aria-expanded={moreOpen}
            aria-controls="ce-appbar-more"
            onClick={() => setMoreOpen((o) => !o)}
          >
            {moreActive ? more.find((e) => pathname === e.href)?.label : "More"}
            <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" style={{ marginLeft: 6, transform: moreOpen ? "rotate(180deg)" : undefined, transition: "transform .2s" }}>
              <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </li>
      </ul>
      {moreOpen && (
        <ul id="ce-appbar-more" className="ce-appbar__panel">
          {more.map((entry) => (
            <li key={`${entry.label}-${entry.href}`}>
              <Link
                href={hrefFor(entry)}
                aria-current={pathname === entry.href ? "page" : undefined}
                className={`ce-appbar__panelLink${pathname === entry.href ? " is-active" : ""}`}
                onClick={() => setMoreOpen(false)}
              >
                {entry.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
