"use client";

/**
 * Account card (Consents & Settings): set or change the sign-in
 * password — customers who joined before passwords existed set one
 * here — and sign out of this browser.
 */
import { useEffect, useState } from "react";
import { clearStoredSessionIds, resolveOnboardingSessionId, storeSignedInSessionId } from "@/lib/command-center/session";

export default function AccountCard() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [status, setStatus] = useState<{ signedIn: boolean; hasPassword: boolean; email: string | null } | null>(null);
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const id = resolveOnboardingSessionId(window.location.search);
    setSessionId(id);
    if (!id) {
      setStatus({ signedIn: false, hasPassword: false, email: null });
      return;
    }
    fetch(`/api/account/status?sessionId=${encodeURIComponent(id)}`)
      .then((r) => r.json())
      .then((d) => setStatus(d))
      .catch(() => setStatus(null));
  }, []);

  async function savePassword() {
    if (!sessionId) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/account/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setMessage(data.error ?? "Your password did not save. Try again.");
        return;
      }
      storeSignedInSessionId(sessionId);
      setPassword("");
      setStatus((s) => (s ? { ...s, hasPassword: true } : s));
      setMessage("Password saved. Sign in with your email and this password on any device.");
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    if (sessionId) {
      await fetch("/api/account/sign-out", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId }),
      }).catch(() => undefined);
    }
    clearStoredSessionIds();
    window.location.href = "/sign-in";
  }

  if (!status) return null;
  if (!status.signedIn) {
    return (
      <section className="mt-6 rounded-[28px] glass-panel p-5" aria-labelledby="account-card-head">
        <h2 id="account-card-head" className="text-lg font-semibold">Your account</h2>
        <p className="mt-1 text-sm text-chrome">You&apos;re not signed in on this browser.</p>
        <a href="/sign-in" className="mt-3 inline-flex rounded-[14px] glass-btn-primary px-4 py-2 text-sm font-semibold">
          Sign in
        </a>
      </section>
    );
  }

  return (
    <section className="mt-6 rounded-[28px] glass-panel p-5" aria-labelledby="account-card-head">
      <h2 id="account-card-head" className="text-lg font-semibold">Your account</h2>
      <p className="mt-1 text-sm text-chrome">
        {status.email ? <>Signed in as <strong>{status.email}</strong>. </> : null}
        {status.hasPassword
          ? "Change your sign-in password below."
          : "Set a password so you can sign in to your case from any phone or computer."}
      </p>
      <label htmlFor="account-card-password" className="mt-4 block text-sm font-medium">
        {status.hasPassword ? "New password" : "Create a password"}
      </label>
      <input
        id="account-card-password"
        type="password"
        autoComplete="new-password"
        minLength={10}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        className="mt-2 w-full rounded-[14px] glass-input px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
      />
      <p className="mt-1 text-xs text-chrome">At least 10 characters.</p>
      {message && (
        <p role="status" className="mt-3 text-sm text-graphite">
          {message}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          disabled={saving || password.length < 10}
          onClick={() => void savePassword()}
          className="rounded-[14px] glass-btn-primary px-4 py-2 text-sm font-semibold disabled:opacity-50"
        >
          {status.hasPassword ? "Change password" : "Save password"}
        </button>
        <button type="button" onClick={() => void signOut()} className="rounded-[14px] glass-btn border px-4 py-2 text-sm font-semibold">
          Sign out
        </button>
      </div>
    </section>
  );
}
