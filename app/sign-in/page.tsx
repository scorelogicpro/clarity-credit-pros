"use client";

/**
 * Customer sign-in (2026-11-22): email + password → a fresh session
 * carrying the whole case, on any device. The id is remembered on this
 * browser so every tab stays signed in.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { storeSignedInSessionId } from "@/lib/command-center/session";

export default function SignInPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [next, setNext] = useState("/command-center");
  const [linkState, setLinkState] = useState<"idle" | "sending" | "sent">("idle");
  const [linkNote, setLinkNote] = useState<string | null>(null);

  // ?next= (same-site path only) and ?email= prefill — set by pages
  // that send a signed-out visitor here.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const n = q.get("next");
    if (n && /^\/(?!\/)/.test(n) && !n.startsWith("/api/")) setNext(n);
    const e = q.get("email");
    if (e) setEmail(e);
  }, []);

  async function sendLink() {
    if (!email.trim()) {
      setError("Enter your email first, then tap Email me a sign-in link.");
      return;
    }
    setError(null);
    setLinkState("sending");
    try {
      const res = await fetch("/api/account/email-link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), next }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) {
        setLinkState("idle");
        setError(data.error ?? "We couldn't send the link. Try again in a few minutes.");
        return;
      }
      setLinkState("sent");
      setLinkNote(data.message ?? "Check your inbox for the sign-in link.");
    } catch {
      setLinkState("idle");
      setError("We couldn't send the link. Check your connection and try again.");
    }
  }

  async function signIn(e: React.SyntheticEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/account/sign-in", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = (await res.json().catch(() => ({}))) as { sessionId?: string; error?: string };
      if (!res.ok || !data.sessionId) {
        setError(data.error ?? "Sign-in did not work. Try again.");
        return;
      }
      storeSignedInSessionId(data.sessionId);
      const sep = next.includes("?") ? "&" : "?";
      window.location.href = `${next}${sep}session=${encodeURIComponent(data.sessionId)}`;
    } catch {
      setError("Sign-in did not work. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto max-w-xl px-6 pb-20">
      <h1 className="sr-only">Sign in</h1>
      <form className="rounded-[28px] glass-panel p-6" noValidate>
        <h2 className="text-xl font-bold">Sign in to your case</h2>
        <p className="mt-1 text-sm text-chrome">Use your password, or get a one-time sign-in link by email.</p>
        <label htmlFor="signin-email" className="mt-5 block text-sm font-medium">
          Email address
        </label>
        <input
          id="signin-email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className="mt-2 w-full rounded-[14px] glass-input px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
        />
        <label htmlFor="signin-password" className="mt-4 block text-sm font-medium">
          Password
        </label>
        <input
          id="signin-password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-2 w-full rounded-[14px] glass-input px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
        />
        {error && (
          <p role="alert" className="mt-4 rounded-[14px] border border-neon/50 bg-neon/10 p-3 text-sm text-graphite">
            {error}
          </p>
        )}
        <button
          type="submit"
          onClick={(e) => void signIn(e)}
          disabled={loading || !email.trim() || !password}
          className="mt-5 w-full rounded-[14px] glass-btn-primary px-5 py-3 font-semibold disabled:opacity-50"
        >
          {loading ? "Signing in…" : "Sign in"}
        </button>
        <p className="mt-4 text-sm text-chrome">
          New here?{" "}
          <Link href="/onboarding" className="text-neon underline">
            Start your free credit review
          </Link>
          .
        </p>
        <div className="mt-5 border-t border-white/60 pt-5">
          <button
            type="button"
            onClick={() => void sendLink()}
            disabled={linkState === "sending"}
            className="w-full rounded-[14px] glass-btn px-5 py-3 font-semibold disabled:opacity-50"
          >
            {linkState === "sending" ? "Sending…" : linkState === "sent" ? "Send another link" : "Email me a sign-in link"}
          </button>
          <p className="mt-2 text-sm text-chrome">No password, or forgot it? We'll email a link that signs you in once.</p>
          {linkNote && (
            <p role="status" className="mt-3 rounded-[14px] border border-white/70 bg-white/60 p-3 text-sm text-graphite">
              {linkNote}
            </p>
          )}
        </div>
      </form>
    </main>
  );
}
