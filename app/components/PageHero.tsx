"use client";

/**
 * Home-page-style hero for every page except home and staff
 * (config: lib/landing/page-heroes.ts; styles: landing.css "PAGE HERO").
 * The page's own content follows in #page-content.
 */
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { heroFor, type HeroAction } from "@/lib/landing/page-heroes";
import { readStoredOnboardingSessionId } from "@/lib/command-center/session";

function hrefFor(action: HeroAction, sessionId: string | null): string {
  if (!action.session || !sessionId) return action.href;
  return `${action.href}?session=${encodeURIComponent(sessionId)}`;
}

const CHECK = (
  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" style={{ flex: "none" }}>
    <path d="M12 3l7.5 3v5.5c0 4.6-3.1 8.2-7.5 9.5-4.4-1.3-7.5-4.9-7.5-9.5V6L12 3z" stroke="#ff5fae" strokeWidth="1.9" fill="rgba(255, 95, 174,0.10)" strokeLinejoin="round" />
    <path d="M8.8 12l2.2 2.2 4.2-4.4" stroke="#ff5fae" strokeWidth="1.9" fill="none" strokeLinecap="round" />
  </svg>
);

/** Signed-in app pages get a compact title bar, not the marketing hero:
 *  the customer's case is the content, so it starts above the fold. */
const APP_ROUTES = ["/command-center", "/audit", "/documents", "/tracking", "/messages", "/consents-settings", "/game-plan", "/freeze", "/identity-protection", "/regulatory"];

export default function PageHero() {
  const pathname = usePathname() ?? "/";
  const hero = heroFor(pathname);
  const [sessionId, setSessionId] = useState<string | null>(null);
  useEffect(() => {
    setSessionId(readStoredOnboardingSessionId());
  }, [pathname]);
  if (!hero) return null;
  // Sign-in is a task page: the form leads, signed in or not.
  const appView =
    pathname === "/sign-in" || pathname === "/onboarding" || (!!sessionId && APP_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`)));

  if (appView) {
    return (
      <section key={pathname} className="ce-ph ce-ph--app" aria-label={`${hero.title} ${hero.accent}`}>
        <div className="ce-ph__appbar">
          <div>
            <span className="ce-ph__appEyebrow">{hero.eyebrow}</span>
            <p className="ce-ph__appTitle" aria-hidden="true">
              {hero.title} <span>{hero.accent}</span>
            </p>
            <p className="ce-ph__appLead">{hero.lead}</p>
          </div>
          {hero.secondary && hero.secondary.href !== pathname && pathname !== "/onboarding" && (
            <a className="ce-x-btng ce-ph__btn ce-ph__appBtn" href={hrefFor(hero.secondary, sessionId)}>
              {hero.secondary.label}
            </a>
          )}
        </div>
      </section>
    );
  }

  return (
    <section key={pathname} className={`ce-ph${hero.compact ? " ce-ph--compact" : ""}`} aria-label={`${hero.title} ${hero.accent}`}>
      <div className="ce-ph__grid">
        <div className="ce-ph__copy">
          <span className="ce-x-eyebrow ce-ph__eyebrow">{hero.eyebrow.toUpperCase()}</span>
          <p className="ce-ph__title ce-x-chrome" aria-hidden="true">
            {hero.title} <span>{hero.accent}</span>
          </p>
          <p className="ce-ph__lead">{hero.lead}</p>
          <div className="ce-ph__actions">
            <a className="ce-x-btnp ce-ph__btn" href={hrefFor(hero.primary, sessionId)}>
              {hero.primary.label}
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M5 12h13M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </a>
            {hero.secondary && (
              <a className="ce-x-btng ce-ph__btn" href={hrefFor(hero.secondary, sessionId)}>
                {hero.secondary.label}
              </a>
            )}
          </div>
          <ul className="ce-ph__chips">
            {hero.chips.map((chip) => (
              <li key={chip} className="ce-ph__chip">
                {CHECK}
                {chip}
              </li>
            ))}
          </ul>
        </div>
        <figure className="ce-ph__shot ce-x-shot ce-x-rim">
          <img
            src={hero.image}
            srcSet={/-\d+\.webp$/.test(hero.image) ? undefined : `${hero.image.replace(/\.webp$/, "-1024.webp")} 1024w, ${hero.image} 2048w`}
            sizes="(max-width: 980px) 100vw, 600px"
            alt={hero.imageAlt}
            width={2048}
            height={1152}
            decoding="async"
          />
          <figcaption className="ce-ph__cap">
            <span className="ce-ph__cap-label">{hero.captionLabel}</span>
            <span className="ce-ph__cap-text">{hero.caption}</span>
          </figcaption>
          <span className="ce-ph__live" aria-hidden="true">
            <span className="ce-ph__live-dot ce-x-pulse" />
            LIVE
          </span>
        </figure>
      </div>
      {!hero.compact && (
        <ol className="ce-ph__features">
          {hero.features.map((f, i) => (
            <li key={f.title} className="ce-ph__feature ce-x-rim">
              <span className="ce-ph__num ce-x-neon">{String(i + 1).padStart(2, "0")}</span>
              <span className="ce-ph__ftitle">{f.title}</span>
              <span className="ce-ph__fbody">{f.body}</span>
            </li>
          ))}
        </ol>
      )}
      <div className="ce-x-lux-sep ce-ph__sep" aria-hidden="true" />
    </section>
  );
}
