/**
 * Command Center — Master Prompt Part I (I.8, I.11), Part VI.5, VI.7.
 *
 * The consumer dashboard: exactly one primary action (VI.5), what was
 * found as account cards grouped "Being disputed" / "Needs your
 * answer" / "Looks accurate", the two track summaries, and recent
 * activity — all from live stored records only. Every count is a
 * query against stored records; empty sections say so plainly.
 *
 * Notifications are listed with their delivery attempts. Email/SMS
 * providers are NOT_CONFIGURED, so text/email attempts are recorded
 * as "not_sent_provider_not_configured", never as "sent".
 *
 * Identity: the consumer is resolved from the onboarding session
 * (?session=) when one is available. With no session, the page
 * loads nothing and shows a signed-out empty state (G-M2, P1-7:
 * no synthetic-consumer default, no demo banner — the
 * CONSUMER_SESSION_REQUIRED_MESSAGE says why instead of showing
 * an empty dashboard). The dashboard, notifications, and
 * mail-received records are private to the session that owns them,
 * and the endpoints refuse without one (D-S1, P0-1b). There is no
 * automatic digest schedule in this repo, so the digest toggle
 * says so.
 */
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { NON_JSON_ERROR_MESSAGE, readJsonResponse } from "@/lib/http/safe-json";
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

interface Dashboard {
  consumerId: string;
  nextAction: {
    state: number;
    title: string;
    whatToDo: string;
    howLong: string;
    whyItMatters: string;
    href: string;
    label: string;
    nextDate: string | null;
    nextDateLabel: string | null;
  };
  enforcement: {
    itemsExamined: number;
    findingsByClass: Record<string, number>;
    findingsBySeverity: Record<string, number>;
    documentsReady: number;
    packagesMailed: number;
    responsesReceived: number;
    correctedOrDeleted: number;
    pending: number;
    pastDeadline: number;
    nextDeadline: string | null;
    nextDeadlineDays: number | null;
    auditState: string;
    reportsReceived: number;
  };
  protection: {
    totalAgencies: number;
    initialSupportedSet: number;
    specialtyAgencies: number;
    bureauAgencies: number;
    freezesConfirmed: number;
    requestsSubmitted: number;
    awaitingResponse: number;
    manualActions: number;
    completionRate: number | null;
    eligibleAgencies: number;
    activeFraudAlerts: number;
    identityProtectionModeOpen: boolean;
  };
  cards: { beingDisputed: number; needsYourAnswer: number; looksAccurate: number };
  accountCards: {
    accountPermanentId: string;
    group: "Being disputed" | "Needs your answer" | "Looks accurate";
    creditor: string;
    accountType: string;
    accountLastFour: string;
    bureausReporting: string[];
    reportedLine: string;
    doesNotLineUpLine: string;
    askingForLine: string;
    whyItMattersLine: string | null;
    status: string;
    statusLine: string;
    nextDate: string | null;
    yourMove: string;
    details: {
      accountPermanentId: string;
      overallClass: string;
      furnisherOrCollector: string;
      conflictingInformation: string[];
      fieldsRequiringInvestigation: string[];
      evidence: string[];
      authorityIds: string[];
      requestedCorrectiveAction: string;
      escalationIfUnresolved: string;
    };
  }[];
  activity: { id: string; date: string; kind: string; text: string; href: string | null }[];
  emptyNotes: string[];
}

interface Notification {
  id: string;
  event: string;
  body: string;
  preview: string;
  link: string;
  createdAt: string;
  deliveries: { channel: string; status: string; reason: string }[];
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

export default function CommandCenterPage() {
  // Signed-out empty state (G-M2, P1-7): no consumer id until a
  // session resolves one — never the synthetic-consumer default.
  const [consumerId, setConsumerId] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [phoneOnFile, setPhoneOnFile] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [mailBureau, setMailBureau] = useState("");
  const [openCard, setOpenCard] = useState<string | null>(null);
  const [mailRecorded, setMailRecorded] = useState(false);
  const [qhStart, setQhStart] = useState("");
  const [qhEnd, setQhEnd] = useState("");
  const [qhTimezone, setQhTimezone] = useState("");

  async function refresh(id: string = consumerId, sid: string | null = sessionId) {
    setLoading(true);
    setLoadError("");
    try {
      // The dashboard and notifications are private to the owning
      // session (D-S1, P0-1b): without one the endpoints refuse
      // with 403 — surface that plain-words refusal instead of a
      // silent empty section.
      const dash = await fetch(
        `/api/command-center/dashboard?consumerId=${id}${sid ? `&sessionId=${encodeURIComponent(sid)}` : ""}`,
      ).then((r) => readJsonResponse(r));
      if (!dash) throw new Error(NON_JSON_ERROR_MESSAGE);
      if (dash.error) throw new Error(dash.error);
      setDashboard(dash as Dashboard);
      const notifs = await fetch(
        `/api/command-center/notifications?consumerId=${id}${sid ? `&sessionId=${encodeURIComponent(sid)}` : ""}`,
      ).then((r) => readJsonResponse(r));
      if (!notifs) throw new Error(NON_JSON_ERROR_MESSAGE);
      if (notifs.error) throw new Error(notifs.error);
      setNotifications(notifs.notifications ?? []);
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

  // Resolve the consumer from the onboarding session (?session=) when
  // one is available, then auto-load. With no session nothing is
  // loaded — not even the demo records — and the page says why
  // instead of showing an empty dashboard.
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

  async function recordMail() {
    if (!sessionId) {
      setMessage(CONSUMER_SESSION_REQUIRED_MESSAGE);
      return;
    }
    await postJson("/api/command-center/mail-received", {
      consumerId,
      sessionId,
      bureau: mailBureau || null,
      description: "Response or letter received in the mail.",
    });
    setMessage("Mail recorded. Your next best action is now uploading it.");
    setMailRecorded(true);
    await refresh();
  }

  async function saveChannel(channel: string) {
    const data = await postJson("/api/command-center/preferences", { consumerId, sessionId, channel });
    setPrefs(data.preferences);
    setMessage(`Notification channel set to ${channel}. It applies to future notifications only.`);
  }

  async function saveDigest(digest: boolean) {
    const data = await postJson("/api/command-center/preferences", { consumerId, sessionId, digest });
    setPrefs(data.preferences);
    setMessage(digest ? DIGEST_ON_MESSAGE : "Digest is off: messages arrive individually.");
  }

  async function saveQuietHours() {
    const data = await postJson("/api/command-center/preferences", {
      consumerId,
      sessionId,
      quietHoursStart: qhStart,
      quietHoursEnd: qhEnd,
      timezone: qhTimezone,
    });
    setPrefs(data.preferences);
    setMessage(`Quiet hours saved: ${qhStart}–${qhEnd} ${qhTimezone}.`);
  }

  async function grantText() {
    const data = await postJson("/api/command-center/preferences", {
      consumerId,
      sessionId,
      action: "grant_text_consent",
      source: "command-center preferences",
    });
    setPrefs(data.preferences);
    setMessage("Express text consent recorded.");
    await refresh();
  }

  async function stopText() {
    const data = await postJson("/api/command-center/preferences", { consumerId, sessionId, action: "stop" });
    setPrefs(data.preferences);
    setMessage("STOP recorded. Text consent revoked immediately — no further text messages will be sent.");
    await refresh();
  }

  async function unsubscribe() {
    const data = await postJson("/api/command-center/preferences", { consumerId, sessionId, action: "unsubscribe_email" });
    setPrefs(data.preferences);
    setMessage(UNSUBSCRIBE_MESSAGE);
  }

  return (
    <main id="main-content" className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="sr-only">Command Center</h1>
      <p className="mt-2 text-chrome">
        Everything below comes from stored records only. Empty sections say so plainly — nothing here is a
        placeholder, a score, or a promise.
      </p>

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
      {mailRecorded ? (
        <p className="mt-2 text-sm">
          <Link className="text-neon underline" href="/documents">
            Open your documents to upload it
          </Link>
        </p>
      ) : null}

      {loadError ? (
        <p className="mt-8 text-sm text-neon">{LOAD_ERROR_MESSAGE}</p>
      ) : loading && !dashboard ? (
        <p className="mt-8 text-sm text-chrome">Loading your records…</p>
      ) : dashboard ? (
        <>
          <section className="mt-8 rounded-[28px] glass-panel p-5">
            <h2 className="text-lg font-semibold">Next best action</h2>
            <p className="mt-2 font-medium">{dashboard.nextAction.title}</p>
            <p className="mt-1 text-sm text-chrome">{dashboard.nextAction.whatToDo}</p>
            <p className="mt-1 text-sm text-chrome">{dashboard.nextAction.howLong}</p>
            <p className="mt-1 text-sm text-chrome">{dashboard.nextAction.whyItMatters}</p>
            {dashboard.nextAction.nextDate ? (
              <p className="mt-1 text-sm text-chrome">
                Next date: {dashboard.nextAction.nextDate} — {dashboard.nextAction.nextDateLabel}
              </p>
            ) : null}
            <Link
              href={dashboard.nextAction.href}
              className="mt-4 inline-block rounded-[28px] glass-btn-primary px-5 py-2 text-sm font-semibold text-white"
            >
              {dashboard.nextAction.label}
            </Link>
          </section>

          <section className="mt-8 rounded-[28px] glass-panel p-5">
            <h2 className="text-lg font-semibold">What was found</h2>
            <p className="mt-2 text-sm">
              Being disputed: {dashboard.cards.beingDisputed} · Needs your answer: {dashboard.cards.needsYourAnswer} · Looks
              accurate: {dashboard.cards.looksAccurate}
            </p>
            <p className="mt-1 text-sm text-chrome">
              Items examined: {dashboard.enforcement.itemsExamined} · Reports received:{" "}
              {dashboard.enforcement.reportsReceived} of 3 · Audit: {dashboard.enforcement.auditState}
            </p>
            {dashboard.accountCards.length === 0 ? (
              <p className="mt-2 text-sm text-chrome">No account cards yet — they appear here once an audit has run.</p>
            ) : (
              (["Being disputed", "Needs your answer", "Looks accurate"] as const).map((group) => {
                const groupCards = dashboard.accountCards.filter((c) => c.group === group);
                return (
                  <div key={group} className="mt-4">
                    <h3 className="font-medium">{group} ({groupCards.length})</h3>
                    {groupCards.length === 0 ? (
                      <p className="mt-1 text-sm text-chrome">No accounts in this group.</p>
                    ) : (
                      <ul className="mt-2 space-y-4">
                        {groupCards.map((card) => (
                          <li key={card.accountPermanentId} className="rounded-[28px] glass-panel p-4">
                            <button
                              type="button"
                              className="w-full text-left"
                              onClick={() =>
                                setOpenCard(openCard === card.accountPermanentId ? null : card.accountPermanentId)
                              }
                            >
                              <span className="font-medium">
                                {card.creditor} — {card.accountType}, ending {card.accountLastFour}
                              </span>
                              <span className="block text-sm text-chrome">Reported by: {card.bureausReporting.join(", ")}</span>
                              <span className="mt-2 block text-sm">{card.reportedLine}</span>
                              <span className="mt-1 block text-sm">{card.doesNotLineUpLine}</span>
                              <span className="mt-1 block text-sm">{card.askingForLine}</span>
                              {card.whyItMattersLine ? <span className="mt-1 block text-sm">{card.whyItMattersLine}</span> : null}
                              <span className="mt-1 block text-sm">{card.statusLine ?? `Status: ${card.status}`}</span>
                              <span className="mt-2 block text-sm text-neon">
                                {openCard === card.accountPermanentId ? "Hide forensic record ▲" : "Open forensic record ▼"}
                              </span>
                            </button>
                            {openCard === card.accountPermanentId ? (
                              <div className="mt-4 border-t border-white/25 pt-4 text-sm">
                                <p>
                                  <strong>Forensic record:</strong> {card.details.accountPermanentId} — {card.details.overallClass}
                                </p>
                                <p className="mt-2">
                                  <strong>Furnisher / collector:</strong> {card.details.furnisherOrCollector}
                                </p>
                                <p className="mt-2">
                                  <strong>What does not line up:</strong> {card.details.conflictingInformation.join(" ") || "Nothing conflicts."}
                                </p>
                                <p className="mt-2">
                                  <strong>Fields needing investigation:</strong> {card.details.fieldsRequiringInvestigation.join(", ") || "None."}
                                </p>
                                <p className="mt-2">
                                  <strong>Evidence:</strong> {card.details.evidence.join("; ") || "None."}
                                </p>
                                <p className="mt-2">
                                  <strong>Authorities cited:</strong> {card.details.authorityIds.join(", ") || "None."}
                                </p>
                                <p className="mt-2">
                                  <strong>Asking for:</strong> {card.details.requestedCorrectiveAction}
                                </p>
                                <p className="mt-2">
                                  <strong>Your move:</strong> {card.yourMove}
                                </p>
                                <p className="mt-2">
                                  <strong>If unresolved:</strong> {card.details.escalationIfUnresolved}
                                </p>
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })
            )}
            <Link className="mt-2 inline-block text-sm text-neon underline" href="/audit">
              See the full audit
            </Link>
          </section>

          <section className="mt-8 grid gap-4 sm:grid-cols-2">
            <div className="rounded-[28px] glass-panel p-5">
              <h2 className="text-lg font-semibold">Enforcement</h2>
              <ul className="mt-2 space-y-1 text-sm">
                <li>Documents ready: {dashboard.enforcement.documentsReady}</li>
                <li>Packages mailed: {dashboard.enforcement.packagesMailed}</li>
                <li>Responses received: {dashboard.enforcement.responsesReceived}</li>
                <li>Corrected or deleted: {dashboard.enforcement.correctedOrDeleted}</li>
                <li>Pending: {dashboard.enforcement.pending}</li>
                <li>Past deadline: {dashboard.enforcement.pastDeadline}</li>
                <li>
                  Next deadline:{" "}
                  {dashboard.enforcement.nextDeadline
                    ? `${dashboard.enforcement.nextDeadline} (in ${dashboard.enforcement.nextDeadlineDays} day${dashboard.enforcement.nextDeadlineDays === 1 ? "" : "s"})`
                    : "None scheduled"}
                </li>
                <li>
                  Findings by class:{" "}
                  {Object.entries(dashboard.enforcement.findingsByClass).length === 0
                    ? "None"
                    : Object.entries(dashboard.enforcement.findingsByClass)
                        .map(([name, count]) => `${name}: ${count}`)
                        .join(" · ")}
                </li>
                <li>
                  Findings by severity:{" "}
                  {Object.entries(dashboard.enforcement.findingsBySeverity).length === 0
                    ? "None"
                    : Object.entries(dashboard.enforcement.findingsBySeverity)
                        .map(([name, count]) => `${name}: ${count}`)
                        .join(" · ")}
                </li>
              </ul>
              <Link className="mt-2 inline-block text-sm text-neon underline" href="/documents">
                Tracking &amp; documents
              </Link>
            </div>
            <div className="rounded-[28px] glass-panel p-5">
              <h2 className="text-lg font-semibold">Protection</h2>
              <ul className="mt-2 space-y-1 text-sm">
                <li>
                  Total agencies: {dashboard.protection.initialSupportedSet} (directory:{" "}
                  {dashboard.protection.totalAgencies} — {dashboard.protection.specialtyAgencies} specialty
                  agencies + {dashboard.protection.bureauAgencies} bureaus)
                </li>
                <li>Freezes confirmed: {dashboard.protection.freezesConfirmed}</li>
                <li>Requests submitted: {dashboard.protection.requestsSubmitted}</li>
                <li>Awaiting response: {dashboard.protection.awaitingResponse}</li>
                <li>Manual actions: {dashboard.protection.manualActions}</li>
                <li>
                  Completion rate:{" "}
                  {dashboard.protection.completionRate === null
                    ? "Not measurable yet"
                    : `${Math.round(dashboard.protection.completionRate * 100)}% of ${dashboard.protection.eligibleAgencies} eligible`}
                </li>
                <li>Active fraud alerts: {dashboard.protection.activeFraudAlerts}</li>
                <li>Identity Protection Mode: {dashboard.protection.identityProtectionModeOpen ? "Open" : "Not open"}</li>
              </ul>
              <Link className="mt-2 inline-block text-sm text-neon underline" href="/freeze">
                Freeze Center
              </Link>
            </div>
          </section>

          {dashboard.emptyNotes.length > 0 ? (
            <section className="mt-8 rounded-[28px] glass-panel p-5">
              <h2 className="text-lg font-semibold">Not started yet</h2>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-chrome">
                {dashboard.emptyNotes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="mt-8 rounded-[28px] glass-panel p-5">
            <h2 className="text-lg font-semibold">Recent activity</h2>
            {dashboard.activity.length === 0 ? (
              <p className="mt-2 text-sm text-chrome">No activity recorded yet.</p>
            ) : (
              <ul className="mt-2 space-y-2 text-sm">
                {dashboard.activity.map((item) => (
                  <li key={item.id}>
                    <span className="text-chrome">{item.date} · </span>
                    {item.text}
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <input
                value={mailBureau}
                onChange={(e) => setMailBureau(e.target.value)}
                placeholder="Bureau (optional, e.g. Experian)"
                className="rounded-[28px] border border-chrome/40 bg-transparent px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => void recordMail().catch((e: Error) => setMessage(e.message))}
                className="rounded-[28px] border border-chrome/40 px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                I got mail
              </button>
            </div>
          </section>
        </>
      ) : (
        <p className="mt-8 text-sm text-chrome">
          No Command Center state loaded yet. Your records will appear here once onboarding, audit, or freeze
          activity creates them.
        </p>
      )}

      <section className="mt-8 rounded-[28px] glass-panel p-5">
        <h2 className="text-lg font-semibold">Your game plan</h2>
        <p className="mt-2 text-sm text-chrome">
          Your sequenced dispute plan — what goes in round 1, what happens after the bureaus answer, and what
          your credit costs you. Built from your own audit.
        </p>
        <Link
          href={sessionId ? `/game-plan?session=${encodeURIComponent(sessionId)}` : "/game-plan"}
          className="mt-3 inline-block rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white"
        >
          Open your game plan
        </Link>
        <p className="mt-2 text-xs text-chrome">
          Your game plan opens from your onboarding session — without one, it will point you back to your
          reports.
        </p>
      </section>

      <section className="mt-8 rounded-[28px] glass-panel p-5">
        <h2 className="text-lg font-semibold">Notifications</h2>
        {notifications.length === 0 ? (
          <p className="mt-2 text-sm text-chrome">No notifications yet.</p>
        ) : (
          <ul className="mt-2 space-y-4">
            {notifications.map((n) => (
              <li key={n.id} className="rounded-[28px] border border-chrome/20 p-3">
                <p className="text-sm font-medium">{n.event}</p>
                <p className="mt-1 text-sm">{n.body}</p>
                <p className="mt-1 text-xs text-chrome">Lock-screen preview: {n.preview}</p>
                <ul className="mt-2 space-y-1 text-xs text-chrome">
                  {n.deliveries.map((d) => (
                    <li key={d.channel}>
                      {d.channel}: {d.status} — {d.reason}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-8 rounded-[28px] glass-panel p-5">
        <h2 className="text-lg font-semibold">Notification preferences</h2>
        {prefs ? (
          <>
            <p className="mt-2 text-sm">
              {channelLabel(prefs.channel)} · digest {prefs.digest ? "on" : "off"}
              {prefs.emailUnsubscribedAt ? " · unsubscribed from non-essential email" : ""}
            </p>
            {(prefs.channel === "text" || prefs.channel === "both") && !phoneOnFile ? (
              <p className="mt-1 text-sm text-neon">{NO_PHONE_MESSAGE}</p>
            ) : null}
            <Link
              href={`/consents-settings${sessionId ? `?session=${encodeURIComponent(sessionId)}` : ""}`}
              className="mt-4 inline-flex rounded-[28px] glass-btn px-4 py-2 text-sm font-semibold"
            >
              Change notification settings
            </Link>
          </>
        ) : loadError ? (
          <p className="mt-2 text-sm text-neon">{LOAD_ERROR_MESSAGE}</p>
        ) : loading ? (
          <p className="mt-2 text-sm text-chrome">Loading your preferences…</p>
        ) : (
          <p className="mt-2 text-sm text-chrome">No preferences loaded yet.</p>
        )}
      </section>

      <p className="mt-10 text-xs text-chrome">
        Clarity Credit Pros is not a law firm and does not provide legal advice. No guarantee of deletion, score
        change, or any outcome.
      </p>
    </main>
  );
}
