"use client";

/**
 * Unsubscribe from non-essential email — one tap, no sign-in.
 * Account and legal notices (billing, deadlines you set, privacy
 * requests) still arrive; that's stated plainly.
 */
import { useEffect, useState } from "react";
import Link from "next/link";

export default function UnsubscribePage() {
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<"ready" | "working" | "done" | "error">("ready");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("t"));
  }, []);

  async function unsubscribe() {
    if (!token) return;
    setState("working");
    try {
      const res = await fetch("/api/unsubscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ t: token }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "That didn't work. Try again.");
        setState("error");
        return;
      }
      setState("done");
    } catch {
      setError("We couldn't reach the server. Check your connection and try again.");
      setState("error");
    }
  }

  return (
    <main id="main-content" className="mx-auto max-w-xl px-6 py-16">
      <section className="rounded-[28px] glass-panel p-6" aria-live="polite">
        {state === "done" ? (
          <>
            <h1 className="text-2xl font-bold">You're unsubscribed</h1>
            <p className="mt-2 text-chrome">
              No more tips, reminders or campaign emails. You'll still get notices about your account, billing and privacy requests.
            </p>
            <Link href="/" className="mt-6 inline-flex rounded-[14px] glass-btn px-5 py-3 font-semibold">
              Back to Clarity Credit Pros
            </Link>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-bold">Unsubscribe from emails</h1>
            <p className="mt-2 text-chrome">
              Stop tips, reminders and campaign emails. Notices about your account, billing and privacy requests still arrive.
            </p>
            {!token && <p className="mt-4 text-sm text-graphite">This link is incomplete. Use the unsubscribe link in any of our emails.</p>}
            {error && (
              <p role="alert" className="mt-4 rounded-[14px] border border-neon/50 bg-neon/10 p-3 text-sm text-graphite">
                {error}
              </p>
            )}
            <button
              type="button"
              onClick={() => void unsubscribe()}
              disabled={!token || state === "working"}
              className="mt-6 w-full rounded-[14px] glass-btn-primary px-5 py-3 font-semibold disabled:opacity-50"
            >
              {state === "working" ? "Unsubscribing…" : "Unsubscribe"}
            </button>
          </>
        )}
      </section>
    </main>
  );
}
