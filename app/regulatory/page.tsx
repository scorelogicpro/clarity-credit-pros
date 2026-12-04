/**
 * Regulatory Center — Master Prompt I.9, I.11 (F-S5-03).
 *
 * One interface over both complaint stores: freeze complaints
 * (Module 11) and dispute complaints (Docs F / K, §12), one record
 * per company per matter. Every complaint requires consumer approval
 * before submission, and no complaint is generated because an
 * internal reminder expired. This page lists what exists from
 * stored records only; drafting and approval happen on the Freeze
 * Center and Disputes pages.
 *
 * Identity: resolved from the onboarding session (?session=) when
 * one is available; with no session the page loads nothing and
 * shows a signed-out empty state (G-M2, P1-7: no
 * synthetic-consumer default, no demo banner — the
 * CONSUMER_SESSION_REQUIRED_MESSAGE says why instead of showing
 * empty lists). The complaints are private to the session that
 * owns them, and the endpoint refuses without one (D-S1, P0-1b).
 * Both lists auto-load on mount with distinct loading / error /
 * empty states.
 *
 * Dispute complaints carry no status/approval field in the API
 * response — only readiness — so the status shown is derived from
 * readiness (see disputeComplaintDisplay): MAIL-READY is "ready to
 * mail", not "approved". Freeze rows show the agency's display name
 * from the directory, not the raw agency id.
 */
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { NON_JSON_ERROR_MESSAGE, readJsonResponse } from "@/lib/http/safe-json";
import {
  CONSUMER_SESSION_REQUIRED_MESSAGE,
  disputeComplaintDisplay,
  LOAD_ERROR_MESSAGE,
  resolveOnboardingSessionId,
  resolveSessionConsumer,
  storeOnboardingSessionId,
} from "@/lib/command-center/session";
import { findAgency } from "@/lib/freeze/agencies";

interface FreezeComplaint {
  id: string;
  agencyId: string;
  destination: string;
  status: "draft" | "approved" | "submitted";
  consumerApproved: boolean;
  trigger: string;
}

interface DisputeComplaint {
  id: string;
  letter: string;
  recipientName: string;
  findingIds: string[];
  readiness: string;
  createdAt: string;
}

export default function RegulatoryCenterPage() {
  // Signed-out empty state (G-M2, P1-7): no consumer id until a
  // session resolves one — never the synthetic-consumer default.
  const [consumerId, setConsumerId] = useState("");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [freezeComplaints, setFreezeComplaints] = useState<FreezeComplaint[] | null>(null);
  const [disputeComplaints, setDisputeComplaints] = useState<DisputeComplaint[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");

  async function refresh(id: string = consumerId, sid: string | null = sessionId) {
    setLoading(true);
    setLoadError("");
    try {
      // The complaints are private to the owning session (D-S1,
      // P0-1b): without one the endpoint refuses with 403 — surface
      // that plain-words refusal instead of a silent empty section.
      const res = await fetch(
        `/api/regulatory/complaints?consumerId=${id}${sid ? `&sessionId=${encodeURIComponent(sid)}` : ""}`,
      );
      const data = await readJsonResponse(res);
      if (!data) throw new Error(NON_JSON_ERROR_MESSAGE);
      if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status}).`);
      setFreezeComplaints(data.freezeComplaints ?? []);
      setDisputeComplaints(data.disputeComplaints ?? []);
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
        // No session: the complaints are private to the owning
        // session, so nothing is loaded — not even the demo
        // complaints — and the page says why instead of showing
        // empty lists.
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
      <h1 className="sr-only">Regulatory Center</h1>
      <p className="mt-2 text-chrome">
        Your regulatory complaints — freeze complaints and dispute complaints, one record per company per matter.
        Nothing here is submitted without your approval.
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
      {loadError ? <p className="mt-4 text-sm text-neon">{LOAD_ERROR_MESSAGE}</p> : null}

      <section className="mt-8 rounded-[28px] glass-panel p-5">
        <h2 className="text-lg font-semibold">Freeze complaints</h2>
        {loading && freezeComplaints === null && !loadError ? (
          <p className="mt-2 text-sm text-chrome">Loading your freeze complaints…</p>
        ) : freezeComplaints === null ? (
          <p className="mt-2 text-sm text-chrome">Freeze complaints have not loaded yet.</p>
        ) : freezeComplaints.length === 0 ? (
          <p className="mt-2 text-sm text-chrome">
            No freeze complaints yet. A complaint draft is created from the Freeze Center when an agency does not
            act.
          </p>
        ) : (
          <ul className="mt-2 space-y-3 text-sm">
            {freezeComplaints.map((c) => (
              <li key={c.id} className="rounded-[28px] border border-chrome/20 p-3">
                <p className="font-medium">
                  {findAgency(c.agencyId)?.legalName ?? c.agencyId} → {c.destination}
                </p>
                <p className="mt-1">
                  Status: {c.status}
                  {c.consumerApproved ? " (approved by you)" : " (awaiting your approval)"}
                </p>
                <p className="mt-1 text-chrome">Why it was drafted: {c.trigger}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mt-8 rounded-[28px] glass-panel p-5">
        <h2 className="text-lg font-semibold">Dispute complaints (CFPB / regulator)</h2>
        {loading && disputeComplaints === null && !loadError ? (
          <p className="mt-2 text-sm text-chrome">Loading your dispute complaints…</p>
        ) : disputeComplaints === null ? (
          <p className="mt-2 text-sm text-chrome">Dispute complaints have not loaded yet.</p>
        ) : disputeComplaints.length === 0 ? (
          <p className="mt-2 text-sm text-chrome">
            No dispute complaints yet. CFPB complaints (Doc F) and regulator complaints (Doc K) are drafted from
            the Disputes page once you approve them, one per company per matter.
          </p>
        ) : (
          <ul className="mt-2 space-y-3 text-sm">
            {disputeComplaints.map((d) => {
              const display = disputeComplaintDisplay(d.readiness);
              return (
                <li key={d.id} className="rounded-[28px] border border-chrome/20 p-3">
                  <p className="font-medium">
                    Doc {d.letter} — {d.recipientName}
                  </p>
                  <p className="mt-1">
                    Status: {display.status} ({display.approval})
                  </p>
                  <p className="mt-1">
                    {d.findingIds.length} item{d.findingIds.length === 1 ? "" : "s"} · {d.readiness} ·{" "}
                    {d.createdAt.slice(0, 10)}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <p className="mt-8 text-sm">
        <Link className="text-neon underline" href="/freeze">
          Freeze Center
        </Link>
        {" · "}
        <Link className="text-neon underline" href="/documents">
          Disputes &amp; Documents
        </Link>
      </p>

      <p className="mt-10 text-xs text-chrome">
        Clarity Credit Pros is not a law firm and does not provide legal advice. No guarantee of deletion, score
        change, or any outcome.
      </p>
    </main>
  );
}
