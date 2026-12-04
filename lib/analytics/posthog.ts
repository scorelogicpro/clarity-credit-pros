/**
 * PostHog client wiring (browser only).
 *
 * Off unless NEXT_PUBLIC_POSTHOG_KEY is set at build time. Traffic goes
 * through the same-origin /ingest proxy (next.config rewrites), so ad
 * blockers and third-party cookie limits don't drop events.
 *
 * Privacy rules enforced here:
 *  - Session replay only on public marketing pages; it stops on every
 *    app page (reports, letters, account data). All inputs are masked.
 *  - On app pages, autocapture records no element text or attributes.
 *  - session / sessionId / consumerId / token query params are scrubbed
 *    from every URL property before an event leaves the browser.
 *  - People are identified only by a hashed id (lib/analytics/id) —
 *    never name, email, phone, or consumer id. Do Not Track is honored.
 */
import type { PostHog } from "posthog-js";
import { analyticsId } from "@/lib/analytics/id";

export const SENSITIVE_PREFIXES = [
  "/onboarding",
  "/command-center",
  "/documents",
  "/tracking",
  "/audit",
  "/freeze",
  "/consents-settings",
  "/account",
  "/staff",
  "/billing",
  "/messages",
  "/game-plan",
  "/sign-in",
  "/identity-protection",
  "/regulatory",
];

const SCRUB_PARAMS = /([?&])(session|sessionId|consumerId|token|code|state|email|phone)=[^&#]*/gi;

export function isSensitivePath(pathname: string): boolean {
  return SENSITIVE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function scrubUrl(value: string): string {
  return value.replace(SCRUB_PARAMS, "$1$2=[redacted]");
}

let started = false;
let ph: PostHog | null = null;
const queue: ((p: PostHog) => void)[] = [];

/** Run now if the library is loaded, otherwise once it is. */
function withPosthog(fn: (p: PostHog) => void): void {
  if (ph) fn(ph);
  else queue.push(fn);
}

export function analyticsEnabled(): boolean {
  return started;
}

/**
 * The PostHog library (~60 KB) is fetched when the browser is idle, not
 * in the first-load bundle, so it never delays first paint or input.
 * Calls made before it arrives are queued and replayed in order.
 */
export function initAnalytics(): void {
  if (started || typeof window === "undefined") return;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  if (!key) return;
  started = true;
  const load = () =>
    import("posthog-js").then(({ default: posthog }) => {
      posthog.init(key, {
        api_host: "/ingest",
        ui_host: process.env.NEXT_PUBLIC_POSTHOG_REGION === "eu" ? "https://eu.posthog.com" : "https://us.posthog.com",
        person_profiles: "identified_only",
        capture_pageview: false, // sent manually on route change (App Router)
        capture_pageleave: true,
        respect_dnt: true,
        disable_session_recording: true,
        session_recording: { maskAllInputs: true, maskTextSelector: "[data-ph-mask]" },
        before_send: (event) => {
          if (!event) return event;
          const props = event.properties as Record<string, unknown>;
          for (const k of Object.keys(props)) {
            const v = props[k];
            if (typeof v === "string" && (v.includes("?") || v.includes("&"))) props[k] = scrubUrl(v);
          }
          if (event.$set) delete (event.$set as Record<string, unknown>).$email;
          return event;
        },
      });
      ph = posthog;
      for (const fn of queue.splice(0)) fn(posthog);
    });
  const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(() => void load(), { timeout: 1200 });
  else window.setTimeout(() => void load(), 600);
}

export function trackPageview(pathname: string): void {
  if (!started) return;
  const sensitive = isSensitivePath(pathname);
  const url = scrubUrl(window.location.href);
  withPosthog((posthog) => {
    posthog.set_config({ mask_all_text: sensitive, mask_all_element_attributes: sensitive });
    if (sensitive) posthog.stopSessionRecording();
    else posthog.startSessionRecording();
    posthog.capture("$pageview", { $current_url: url, app_area: sensitive ? "app" : "marketing" });
  });
}

/** Signed-in consumer → hashed person id. */
export async function identifyConsumer(consumerId: string): Promise<void> {
  if (!started || !consumerId) return;
  const id = await analyticsId(consumerId);
  withPosthog((posthog) => {
    if (posthog.get_distinct_id() !== id) posthog.identify(id);
  });
}

/** A pseudonymous id handed back by the server (lead capture,
 *  onboarding email save). Format-checked; never an email. */
export function identifyAnalyticsId(id: string): void {
  if (!started || !/^ce_[0-9a-f]{24}$/.test(id)) return;
  withPosthog((posthog) => {
    if (posthog.get_distinct_id() !== id) posthog.identify(id);
  });
}

/** Email click: the link carries ce_r=<hashed id>. */
export function identifyFromEmailLink(search: string): void {
  if (!started) return;
  const r = new URLSearchParams(search).get("ce_r");
  if (r && /^ce_[0-9a-f]{24}$/.test(r)) {
    withPosthog((posthog) => {
      if (posthog.get_distinct_id() !== r) posthog.identify(r);
    });
  }
}

export function track(event: string, properties?: Record<string, string | number | boolean>): void {
  if (started) withPosthog((posthog) => posthog.capture(event, properties));
}

/**
 * Experiment variant for a multivariate feature flag, delivered once
 * flags load. Calls back with null when analytics is off or the flag is
 * missing, so the page always falls back to its control copy.
 */
export function onFlagVariant(key: string, cb: (variant: string | null) => void): () => void {
  if (!started) {
    cb(null);
    return () => {};
  }
  let done = false;
  let off: (() => void) | undefined;
  // Don't hold the page on a slow flag request: after the wait the
  // page keeps its control copy, and no flag is read (so no exposure
  // is recorded for a variant the visitor never saw).
  const timer = window.setTimeout(() => {
    if (done) return;
    done = true;
    cb(null);
  }, 2500);
  withPosthog((posthog) => {
    if (done) return;
    const deliver = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      const v = posthog.getFeatureFlag(key);
      cb(typeof v === "string" ? v : null);
    };
    const o = posthog.onFeatureFlags(deliver);
    if (typeof o === "function") off = o;
  });
  return () => {
    window.clearTimeout(timer);
    off?.();
  };
}
