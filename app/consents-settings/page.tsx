/**
 * Consents & Settings — Master Prompt I.6, I.10, I.11 (F-S5-03).
 *
 * The consent ledger (every authorization: specific, timestamped,
 * revocable where appropriate, auditable) and the notification
 * preferences (channel, text consent, digest, quiet hours, email
 * unsubscribe) in one place. Preparation consent never implies
 * submission consent. Revoking a consent keeps the record in the
 * ledger with the revocation time — history is never deleted.
 *
 * Identity: resolved from the onboarding session (?session=) when
 * one is available; with no session the page shows a signed-out
 * empty state and loads nothing — not even the demo records — and
 * says so plainly (G-M2, P1 Wave 2a: no synthetic-consumer
 * default, no demo banner — the CONSUMER_SESSION_REQUIRED_MESSAGE
 * says why instead of showing an empty ledger). Consents and
 * preferences auto-load on mount with distinct loading / error /
 * empty states. There is no automatic digest schedule in this
 * repo, so the digest toggle says so.
 */
"use client";

import { useEffect, useState } from "react";
import { NON_JSON_ERROR_MESSAGE, readJsonResponse } from "@/lib/http/safe-json";
import AccountCard from "@/app/components/AccountCard";
import {
  channelLabel,
  CONSUMER_SESSION_REQUIRED_MESSAGE,
  DIGEST_ON_MESSAGE,
  LOAD_ERROR_MESSAGE,
  NO_PHONE_MESSAGE,
  resolveOnboardingSessionId,
  resolveSessionConsumer,
  storeOnboardingSessionId,
  UNSUBSCRIBE_FOOTNOTE,
  UNSUBSCRIBE_MESSAGE,
} from "@/lib/command-center/session";

interface Consent {
  id: string;
  scope: string;
  granted: boolean;
  grantedAt: string;
  revokedAt: string | null;
  destination?: string;
  documentIds?: string[];
}

interface Preferences {
  channel: string;
  textConsent: { granted: boolean; grantedAt: string | null; revokedAt: string | null };
  emailUnsubscribedAt: string | null;
  digest: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  timezone: string;
}

async function postJson(path: string, body: unknown) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await readJsonResponse(res);
  if (!data) throw new Error(NON_JSON_ERROR_MESSAGE);
  if (!res.ok) throw new Error(data.error ?? data.reason ?? `Request failed (${res.status}).`);
  return data;
}

export default function ConsentsSettingsPage() {
  // Signed-out empty state (G-M2, P1 Wave 2a): no consumer id until
  // a session resolves one — never the synthetic-consumer default.
  const [consumerId, setConsumerId] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [phoneOnFile, setPhoneOnFile] = useState<string | null>(null);
  const [consents, setConsents] = useState<Consent[] | null>(null);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [qhStart, setQhStart] = useState("");
  const [qhEnd, setQhEnd] = useState("");
  const [qhTimezone, setQhTimezone] = useState("");

  async function refresh(id: string = consumerId, sid: string | null = sessionId) {
    setLoading(true);
    setLoadError("");
    try {
      // The consent ledger is private to the owning session
      // (D-S1, P0-1b): without one the endpoint refuses with 403 —
      // surface that plain-words refusal instead of a silent empty
      // section.
      const c = await fetch(
        `/api/command-center/consents?consumerId=${id}${sid ? `&sessionId=${encodeURIComponent(sid)}` : ""}`,
      ).then((r) => readJsonResponse(r));
      if (!c) throw new Error(NON_JSON_ERROR_MESSAGE);
      if (c.error) throw new Error(c.error);
      setConsents(c.consents ?? []);
      // Preferences are private to the owning session (D-S1, P0-1):
      // without one the endpoint refuses with 403 — surface that
      // plain-words refusal instead of a silent empty section.
      const p = await fetch(
        `/api/command-center/preferences?consumerId=${id}${sid ? `&sessionId=${encodeURIComponent(sid)}` : ""}`,
      ).then((r) => readJsonResponse(r));
      if (!p) {
        setPrefs(null);
        setMessage(NON_JSON_ERROR_MESSAGE);
      } else if (p.error) {
        setPrefs(null);
        setMessage(p.error);
      } else {
        setPrefs(p.preferences ?? null);
      }
    } catch (e) {
      setLoadError(LOAD_ERROR_MESSAGE);
      setMessage((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    void resolveSessionConsumer(window.location.search).then((resolved) => {
      if (cancelled) return;
      if (resolved) {
        // The same id the resolver just used — the ?session= param
        // when present, otherwise the tab's stored session.
        const sid = resolveOnboardingSessionId(window.location.search);
        if (sid) storeOnboardingSessionId(sid);
        setConsumerId(resolved.consumerId);
        setSessionId(sid);
        setPhoneOnFile(resolved.phone);
        void refresh(resolved.consumerId, sid);
      } else {
        // No session: the ledger is private to the owning session,
        // so nothing is loaded — not even the demo records — and the
        // page says why instead of showing an empty ledger.
        setLoading(false);
        setMessage(CONSUMER_SESSION_REQUIRED_MESSAGE);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Seed the quiet-hours inputs from the loaded preferences.
  useEffect(() => {
    if (!prefs) return;
    setQhStart(prefs.quietHoursStart);
    setQhEnd(prefs.quietHoursEnd);
    setQhTimezone(prefs.timezone);
  }, [prefs]);

  async function revoke(id: string) {
    if (!sessionId) {
      setMessage(CONSUMER_SESSION_REQUIRED_MESSAGE);
      return;
    }
    await postJson("/api/command-center/consents", { consumerId, sessionId, id, action: "revoke" });
    setMessage("Consent revoked. The record stays in the ledger with the revocation time.");
    await refresh();
  }

  async function prefAction(body: Record<string, unknown>) {
    const data = await postJson("/api/command-center/preferences", { consumerId, sessionId, ...body });
    setPrefs(data.preferences);
  }

  async function saveQuietHours() {
    await prefAction({ quietHoursStart: qhStart, quietHoursEnd: qhEnd, timezone: qhTimezone });
    setMessage(`Quiet hours saved: ${qhStart}–${qhEnd} ${qhTimezone}.`);
  }

  return (
    <main id="main-content" className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="sr-only">Consents &amp; Settings</h1>
      <p className="mt-2 text-chrome">
        Every authorization you have given, and your notification settings. Preparation consent never implies
        submission consent — nothing is mailed or submitted without its own recorded approval.
      </p>

      <AccountCard />

      <div className="mt-6 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => void refresh()}
          className="rounded-[28px] border border-chrome/40 px-5 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          Refresh
        </button>
      </div>
      {message ? <p className="mt-4 text-sm text-neon">{message}</p> : null}
      {loadError ? <p className="mt-4 text-sm text-neon">{LOAD_ERROR_MESSAGE}</p> : null}

      <section className="mt-8 rounded-[28px] glass-panel p-5">
        <h2 className="text-lg font-semibold">Consent ledger</h2>
        {loading && consents === null && !loadError ? (
          <p className="mt-2 text-sm text-chrome">Loading your consents…</p>
        ) : consents === null ? (
          <p className="mt-2 text-sm text-chrome">Consents have not loaded yet.</p>
        ) : consents.length === 0 ? (
          <p className="mt-2 text-sm text-chrome">
            No consents recorded yet. Consents are recorded when you upload a report, approve a mailing, or
            authorize a submission.
          </p>
        ) : (
          <ul className="mt-2 space-y-3 text-sm">
            {consents.map((c) => (
              <li key={c.id} className="rounded-[28px] border border-chrome/20 p-3">
                <p className="font-medium">{c.scope}</p>
                <p className="mt-1">
                  Granted: {c.grantedAt.slice(0, 10)}
                  {c.destination ? ` · Destination: ${c.destination}` : ""}
                  {c.documentIds ? ` · Documents: ${c.documentIds.length}` : ""}
                </p>
                <p className="mt-1">
                  Status: {c.revokedAt ? `Revoked ${c.revokedAt.slice(0, 10)}` : "Active"}
                </p>
                {!c.revokedAt ? (
                  <button
                    type="button"
                    onClick={() => void revoke(c.id).catch((e: Error) => setMessage(e.message))}
                    className="mt-2 rounded-[28px] border border-chrome/40 px-3 py-1 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    Revoke
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-8 rounded-[28px] glass-panel p-5">
        <h2 className="text-lg font-semibold">Notification settings</h2>
        {prefs ? (
          <>
            <p className="mt-2 text-sm">Channel: {channelLabel(prefs.channel)}</p>
            <p className="mt-1 text-sm">
              Text consent: {prefs.textConsent.granted ? "Recorded" : "Not recorded"}
              {prefs.textConsent.revokedAt ? " (revoked by STOP)" : ""}
            </p>
            {(prefs.channel === "text" || prefs.channel === "both") && !phoneOnFile ? (
              <p className="mt-1 text-sm text-neon">{NO_PHONE_MESSAGE}</p>
            ) : null}
            <p className="mt-1 text-sm">
              Email: {prefs.emailUnsubscribedAt ? "Unsubscribed from non-essential messages" : "Subscribed"}
            </p>
            <p className="mt-1 text-sm">Digest: {prefs.digest ? "On" : "Off"}</p>
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <label className="text-sm">
                Quiet hours start
                <input
                  type="time"
                  value={qhStart}
                  onChange={(e) => setQhStart(e.target.value)}
                  className="ml-2 rounded-[28px] border border-chrome/40 bg-transparent px-3 py-2 text-sm"
                />
              </label>
              <label className="text-sm">
                Quiet hours end
                <input
                  type="time"
                  value={qhEnd}
                  onChange={(e) => setQhEnd(e.target.value)}
                  className="ml-2 rounded-[28px] border border-chrome/40 bg-transparent px-3 py-2 text-sm"
                />
              </label>
              <label className="text-sm">
                Timezone
                <input
                  type="text"
                  value={qhTimezone}
                  onChange={(e) => setQhTimezone(e.target.value)}
                  placeholder="America/Chicago"
                  className="ml-2 rounded-[28px] border border-chrome/40 bg-transparent px-3 py-2 text-sm"
                />
              </label>
              <button
                type="button"
                onClick={() => void saveQuietHours().catch((e: Error) => setMessage(e.message))}
                className="rounded-[28px] border border-chrome/40 px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Save quiet hours
              </button>
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              {(["text", "email", "both", "portal"] as const).map((channel) => (
                <button
                  key={channel}
                  type="button"
                  onClick={() =>
                    void prefAction({ channel })
                      .then(() => setMessage(`Notification channel set to ${channel}. It applies to future notifications only.`))
                      .catch((e: Error) => setMessage(e.message))
                  }
                  className="rounded-[28px] border border-chrome/40 px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  {channel === "portal" ? "Portal only" : channel === "both" ? "Text + email" : channel}
                </button>
              ))}
              <button
                type="button"
                onClick={() =>
                  void prefAction({ digest: !prefs.digest })
                    .then(() => setMessage(prefs.digest ? "Digest is off: messages arrive individually." : DIGEST_ON_MESSAGE))
                    .catch((e: Error) => setMessage(e.message))
                }
                className="rounded-[28px] border border-chrome/40 px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                {prefs.digest ? "Turn digest off" : "Turn digest on"}
              </button>
              <button
                type="button"
                onClick={() =>
                  void prefAction({ action: "grant_text_consent", source: "consents-settings" })
                    .then(() => setMessage("Express text consent recorded."))
                    .catch((e: Error) => setMessage(e.message))
                }
                className="rounded-[28px] border border-chrome/40 px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Give text consent
              </button>
              <button
                type="button"
                onClick={() =>
                  void prefAction({ action: "stop" })
                    .then(() => setMessage("STOP recorded. Text consent revoked immediately — no further text messages will be sent."))
                    .catch((e: Error) => setMessage(e.message))
                }
                className="rounded-[28px] border border-chrome/40 px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                STOP text messages
              </button>
              <button
                type="button"
                onClick={() =>
                  void prefAction({ action: "unsubscribe_email" })
                    .then(() => setMessage(UNSUBSCRIBE_MESSAGE))
                    .catch((e: Error) => setMessage(e.message))
                }
                className="rounded-[28px] border border-chrome/40 px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Unsubscribe email
              </button>
            </div>
            <p className="mt-3 text-xs text-chrome">{UNSUBSCRIBE_FOOTNOTE}</p>
          </>
        ) : loadError ? (
          <p className="mt-2 text-sm text-neon">{LOAD_ERROR_MESSAGE}</p>
        ) : loading ? (
          <p className="mt-2 text-sm text-chrome">Loading your notification settings…</p>
        ) : (
          <p className="mt-2 text-sm text-chrome">Notification settings have not loaded yet.</p>
        )}
      </section>

      <p className="mt-10 text-xs text-chrome">
        Clarity Credit Pros is not a law firm and does not provide legal advice. No guarantee of deletion, score
        change, or any outcome.
      </p>
    </main>
  );
}
