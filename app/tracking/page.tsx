/**
 * Tracking — Master Prompt I.11 navigation (F-S5-03), Part III §12.
 *
 * Tracking as its own view: every tracking log for the consumer,
 * each row with its §12 status, computed response deadline, tracking
 * number, delivery method, and dated progress notes. All from stored
 * records only; a consumer with no tracking log yet is told so
 * plainly. No status is changed from this page — it is a read view
 * over the tracking log the documents flow maintains.
 *
 * Identity: resolved from the onboarding session (?session=) when
 * one is available; with no session the page loads nothing and
 * shows a signed-out empty state (G-M2, P1-7: no
 * synthetic-consumer default, no demo banner — the
 * CONSUMER_SESSION_REQUIRED_MESSAGE says why instead of showing
 * an empty log). The tracking log is private to the session that
 * owns it, and the endpoint refuses without one (D-S1, P0-1b). The
 * log auto-loads on mount with distinct loading / error / empty states.
 */
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import EmptyState from "@/app/components/EmptyState";
import { NON_JSON_ERROR_MESSAGE, readJsonResponse } from "@/lib/http/safe-json";
import {
  CONSUMER_SESSION_REQUIRED_MESSAGE,
  LOAD_ERROR_MESSAGE,
  resolveOnboardingSessionId,
  resolveSessionConsumer,
  storeOnboardingSessionId,
} from "@/lib/command-center/session";

interface ProgressNote {
  date: string;
  note: string;
}

interface TrackingRow {
  findingId: string;
  accountName: string;
  accountLastFour: string;
  bureau: string;
  type: string;
  status: string;
  dateSent: string | null;
  deliveryMethod: string | null;
  trackingNumber: string | null;
  dateReceived: string | null;
  responseDeadline: string | null;
  responseDeadlineBasis: string | null;
  disputeRound: number;
  progressNotes: ProgressNote[];
}

interface LogWithSummary {
  log: { id: string; auditRunId: string; rows: TrackingRow[] };
  summary: {
    total: number;
    correctedDeleted: number;
    pending: number;
    stillInaccurate: number;
    pastDeadlineNoResponse: string[];
  };
}

export default function TrackingPage() {
  // Signed-out empty state (G-M2, P1-7): no consumer id until a
  // session resolves one — never the synthetic-consumer default.
  const [consumerId, setConsumerId] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [logs, setLogs] = useState<LogWithSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const sessionParam = sessionId ? `?session=${encodeURIComponent(sessionId)}` : "";

  async function refresh(id: string = consumerId, sid: string | null = sessionId) {
    setLoading(true);
    setLoadError("");
    try {
      // The tracking log is private to the owning session (D-S1,
      // P0-1b): without one the endpoint refuses with 403 — surface
      // that plain-words refusal instead of a silent empty section.
      const res = await fetch(
        `/api/documents/tracking?consumerId=${id}${sid ? `&sessionId=${encodeURIComponent(sid)}` : ""}`,
      );
      const data = await readJsonResponse(res);
      if (!data) throw new Error(NON_JSON_ERROR_MESSAGE);
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status}).`);
      setLogs(data.logs ?? []);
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
        void refresh(resolved.consumerId, sid);
      } else {
        // No session: the tracking log is private to the owning
        // session, so nothing is loaded — not even the demo log —
        // and the page says why instead of showing an empty log.
        setLoading(false);
        setMessage(CONSUMER_SESSION_REQUIRED_MESSAGE);
      }
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main id="main-content" className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="sr-only">Tracking</h1>
      <p className="mt-2 text-chrome">
        Every dispute you have sent, its status, its computed response deadline, and its progress notes — from
        the stored tracking log only.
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

      {loadError ? (
        <p className="mt-8 text-sm text-neon">{LOAD_ERROR_MESSAGE}</p>
      ) : loading && logs === null ? (
        <p className="mt-8 text-sm text-chrome">Loading your tracking log…</p>
      ) : logs === null ? (
        <p className="mt-8 text-sm text-chrome">
          No tracking log loaded yet. Your tracking log opens when the first document is drafted.
        </p>
      ) : logs.length === 0 ? (
        <>
          <EmptyState
            title="Nothing to track yet"
            body="No tracking log yet — tracking opens when the first document is drafted."
            steps={[
              "Draft your letters on the Documents page",
              "Mail them certified and record the date sent",
              "Each bureau's 30-day clock (15 U.S.C. § 1681i(a)(1)) shows here",
            ]}
            action={{ label: "Go to Documents", href: `/documents${sessionParam}` }}
          />
        </>
      ) : (
        logs.map(({ log, summary }) => (
          <section key={log.id} className="mt-8 rounded-[28px] glass-panel p-5">
            <h2 className="text-lg font-semibold">Tracking log</h2>
            <p className="mt-1 text-sm text-chrome">
              Total: {summary.total} · Corrected or deleted: {summary.correctedDeleted} · Pending:{" "}
              {summary.pending} · Still inaccurate: {summary.stillInaccurate} · Past deadline with no response:{" "}
              {summary.pastDeadlineNoResponse.length}
            </p>
            <ul className="mt-4 space-y-4">
              {log.rows.map((row) => (
                <li key={row.findingId} className="rounded-[28px] border border-chrome/20 p-3 text-sm">
                  <p className="font-medium">
                    {row.accountName} (
                    {row.accountLastFour ? `ending ${row.accountLastFour}` : "account number not printed on the report"}) — {row.bureau}
                  </p>
                  <p className="mt-1">Status: {row.status}</p>
                  <p className="mt-1">
                    Sent: {row.dateSent ?? "date not recorded"} · {row.deliveryMethod ?? "method not recorded"}
                  </p>
                  <p className="mt-1">Dispute round: {row.disputeRound}</p>
                  <p className="mt-1">
                    Response deadline: {row.responseDeadline ?? "None computed"}
                    {row.responseDeadlineBasis ? ` (${row.responseDeadlineBasis})` : ""}
                  </p>
                  {row.trackingNumber ? (
                    <p className="mt-1">
                      Tracking:{" "}
                      <a
                        className="text-neon underline"
                        href={`https://tools.usps.com/go/TrackConfirmAction_input?qtc_tLabels1=${encodeURIComponent(row.trackingNumber)}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {row.trackingNumber}
                      </a>
                    </p>
                  ) : null}
                  {row.dateReceived ? <p className="mt-1">Delivered: {row.dateReceived}</p> : null}
                  {row.progressNotes.length > 0 ? (
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-chrome">
                      {row.progressNotes.map((note, i) => (
                        <li key={`${note.date}-${i}`}>
                          {note.date} · {note.note}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-chrome">No progress notes yet.</p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}

      <p className="mt-8 text-sm">
        <Link className="text-neon underline" href="/documents">
          Back to Disputes &amp; Documents
        </Link>
      </p>

      <p className="mt-10 text-xs text-chrome">
        Clarity Credit Pros is not a law firm and does not provide legal advice. No guarantee of deletion, score
        change, or any outcome.
      </p>
    </main>
  );
}
