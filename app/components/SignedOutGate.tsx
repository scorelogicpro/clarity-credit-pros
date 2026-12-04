"use client";

/**
 * Private pages need a live session on this device. With none — a new
 * phone opened from an email, an expired session — the visitor goes to
 * sign-in (password or emailed link) and comes straight back here.
 */
import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { clearStoredSessionIds, resolveOnboardingSessionId } from "@/lib/command-center/session";

const PRIVATE = ["/audit", "/command-center", "/documents", "/tracking", "/messages", "/game-plan", "/consents-settings"];

function signInUrl(): string {
  const q = new URLSearchParams(window.location.search);
  q.delete("session");
  const rest = q.toString();
  const next = `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`;
  return `/sign-in?next=${encodeURIComponent(next)}`;
}

export default function SignedOutGate() {
  const pathname = usePathname() ?? "/";
  useEffect(() => {
    if (!PRIVATE.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return;
    const id = resolveOnboardingSessionId(window.location.search);
    if (!id) {
      window.location.replace(signInUrl());
      return;
    }
    let live = true;
    fetch(`/api/onboarding/session?id=${encodeURIComponent(id)}`, { cache: "no-store" })
      .then((r) => {
        if (!live) return;
        if (r.status === 404 || r.status === 410 || r.status === 403) {
          clearStoredSessionIds();
          window.location.replace(signInUrl());
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pathname]);
  return null;
}
