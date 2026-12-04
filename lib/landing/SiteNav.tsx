"use client";

/**
 * Clarity Credit Pros — global navigation.
 * Render once at the top of EVERY page, including "/".
 * Styles: lib/landing/landing.css (section "SITE NAV").
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { clearStoredSessionIds, readStoredOnboardingSessionId } from "@/lib/command-center/session";

type NavItem = { label: string; href: string };

export const NAV_ITEMS: NavItem[] = [
  { label: "How it works", href: "/how-it-works" },
  { label: "See the analysis", href: "/#simulator" },
  { label: "Why us", href: "/#trust" },
  { label: "Pricing", href: "/pricing" },
  { label: "FAQ", href: "/faq" },
];

export const SCAN_HREF = "/onboarding";

function isActive(pathname: string, href: string): boolean {
  if (href.includes("#")) return false; // in-page anchors never mark a route active
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function BrandMark({ tone = "dark", size = 40 }: { tone?: "light" | "dark"; size?: number }) {
  const uid = useId().replace(/:/g, "");
  const bg = `ce-bg-${uid}`;
  const pk = `ce-pk-${uid}`;
  const rim = `ce-rim-${uid}`;
  return (
    <svg className="ce-nav__mark" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <defs>
        <linearGradient id={bg} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2b2c33" />
          <stop offset="1" stopColor="#0d0e12" />
        </linearGradient>
        <linearGradient id={pk} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={tone === "dark" ? "#ffc2e0" : "#ffb3d7"} />
          <stop offset="1" stopColor={tone === "dark" ? "#e0136f" : "#ff3d9a"} />
        </linearGradient>
        <linearGradient id={rim} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0.05" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="38" height="38" rx="12" fill={`url(#${bg})`} />
      <rect x="1.5" y="1.5" width="37" height="37" rx="11.5" fill="none" stroke={`url(#${rim})`} />
      <path
        d="M20 8.5l9 3.4v6.6c0 6-3.9 10.4-9 12.5-5.1-2.1-9-6.5-9-12.5v-6.6l9-3.4z"
        stroke={`url(#${pk})`}
        strokeWidth="2.2"
        fill={tone === "dark" ? "rgba(255, 95, 174,0.12)" : "rgba(255,61,154,0.12)"}
        strokeLinejoin="round"
      />
      <path
        d="M20 25v-9.5M16.2 19.2L20 15.4l3.8 3.8"
        stroke={`url(#${pk})`}
        strokeWidth="2.4"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function SiteNav({ tone = "dark" }: { tone?: "light" | "dark" } = {}) {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const menuId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  // Signed in on this device: the header offers the case and sign-out
  // instead of the sign-up call to action.
  const [sessionId, setSessionId] = useState<string | null>(null);
  useEffect(() => setSessionId(readStoredOnboardingSessionId()), [pathname]);
  const caseHref = sessionId ? `/command-center?session=${encodeURIComponent(sessionId)}` : "/command-center";
  async function signOut() {
    const id = sessionId;
    clearStoredSessionIds();
    setSessionId(null);
    if (id) {
      await fetch("/api/account/sign-out", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: id }),
      }).catch(() => undefined);
    }
    window.location.href = "/";
  }

  // Close the mobile menu on navigation.
  useEffect(() => setOpen(false), [pathname]);

  // Close on Escape; return focus to the toggle.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  // Denser glass once the page scrolls.
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className={`ce-nav-wrap${tone === "dark" ? " ce-nav-wrap--dark" : ""}`}>
      <nav aria-label="Main" className={`ce-nav${scrolled ? " is-scrolled" : ""}${open ? " is-open" : ""}`}>
        <Link href="/" className="ce-nav__brand" aria-label="Clarity Credit Pros home">
          <BrandMark tone={tone} />
          <span className="ce-nav__word">
            <span className="ce-nav__name">
              Clarity <span className="ce-nav__name-accent">Credit Pros</span>
            </span>
            <span className="ce-nav__sub">by Score Logic Pro LLC</span>
          </span>
        </Link>

        <ul className="ce-nav__links">
          {NAV_ITEMS.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={`ce-nav__link${active ? " is-active" : ""}`}
                  aria-current={active ? "page" : undefined}
                >
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>

        <div className="ce-nav__actions">
          {sessionId ? (
            <>
              <button type="button" className="ce-nav__signin ce-nav__signout" onClick={() => void signOut()}>
                Sign out
              </button>
              <Link href={caseHref} className="ce-nav__cta">
                <span className="ce-nav__dot" aria-hidden="true" />
                <span className="ce-nav__cta-long">My case</span>
                <span className="ce-nav__cta-short">My case</span>
              </Link>
            </>
          ) : (
            <>
              <Link href="/sign-in" className="ce-nav__signin">
                Sign in
              </Link>
              <Link href={SCAN_HREF} className="ce-nav__cta">
                <span className="ce-nav__dot" aria-hidden="true" />
                <span className="ce-nav__cta-long">Start your free credit review</span>
                <span className="ce-nav__cta-short">Start</span>
              </Link>
            </>
          )}
          <button
            ref={toggleRef}
            type="button"
            className="ce-nav__toggle"
            aria-expanded={open}
            aria-controls={menuId}
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((v) => !v)}
          >
            <span className="ce-nav__bars" aria-hidden="true">
              <span />
              <span />
            </span>
          </button>
        </div>

        <div id={menuId} className="ce-nav__panel" hidden={!open}>
          <ul>
            {NAV_ITEMS.map((item) => {
              const active = isActive(pathname, item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={`ce-nav__panel-link${active ? " is-active" : ""}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setOpen(false)}
                  >
                    {item.label}
                    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </Link>
                </li>
              );
            })}
          </ul>
          {sessionId ? (
            <>
              <Link href={caseHref} className="ce-btn ce-btn--primary ce-btn--block" onClick={() => setOpen(false)}>
                My case
              </Link>
              <button type="button" className="ce-btn ce-btn--ghost ce-btn--block" onClick={() => void signOut()}>
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link href="/sign-in" className="ce-btn ce-btn--ghost ce-btn--block" onClick={() => setOpen(false)}>
                Sign in
              </Link>
              <Link href={SCAN_HREF} className="ce-btn ce-btn--primary ce-btn--block" onClick={() => setOpen(false)}>
                Start your free credit review
              </Link>
              <p className="ce-nav__panel-note">Free · No card · Zero score impact</p>
            </>
          )}
        </div>
      </nav>
    </header>
  );
}
