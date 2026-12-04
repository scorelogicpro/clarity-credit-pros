"use client";

/**
 * Lands from the emailed sign-in link. The token is redeemed by POST
 * after the page loads (mail-client link scanners only GET), then the
 * customer goes straight to where they were headed.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { storeSignedInSessionId } from "@/lib/command-center/session";
import { track } from "@/lib/analytics/posthog";

export default function SignInLinkPage() {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token") ?? "";
    // Drop the token from the address bar and history right away.
    window.history.replaceState(null, "", "/sign-in/link");
    if (!token) {
      setError("This sign-in link is incomplete. Request a new one.");
      return;
    }
    fetch("/api/account/email-link/redeem", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { sessionId?: string; next?: string; error?: string };
        if (!res.ok || !data.sessionId) {
          setError(data.error ?? "That sign-in link didn't work. Request a new one.");
          return;
        }
        storeSignedInSessionId(data.sessionId);
        track("signed_in", { method: "email_link" });
        const next = data.next ?? "/command-center";
        window.location.replace(`${next}${next.includes("?") ? "&" : "?"}session=${encodeURIComponent(data.sessionId)}`);
      })
      .catch(() => setError("We couldn't reach the server. Check your connection and try again."));
  }, []);

  return (
    <main className="mx-auto max-w-xl px-6 pb-20">
      <section className="rounded-[28px] glass-panel p-6" aria-live="polite">
        {error ? (
          <>
            <h1 className="text-xl font-bold">Link expired</h1>
            <p className="mt-2 text-sm text-chrome">{error}</p>
            <Link href="/sign-in" className="mt-5 inline-flex rounded-[14px] glass-btn-primary px-5 py-3 font-semibold">
              Get a new link
            </Link>
          </>
        ) : (
          <>
            <h1 className="text-xl font-bold">Signing you in…</h1>
            <p className="mt-2 text-sm text-chrome">One moment — opening your case.</p>
          </>
        )}
      </section>
    </main>
  );
}
