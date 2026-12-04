"use client";

/**
 * Onboarding paywall when BILLING_PROVIDER=mfsn.
 *
 * 1. Plan: the MyFreeScoreNow plans, the commission disclosure (16 CFR
 *    § 255.5), the authentication disclosures and the "payment is made to
 *    MyFreeScoreNow, no refunds" notice (MFSN UX Guidelines §1–2), and
 *    the three MFSN policy links next to the action.
 * 2. Enroll: opens MyFreeScoreNow enrollment (the payment gateway) in a
 *    new tab, so this page — and the consumer's progress — stays put.
 * 3. Link: member email + both MFSN consents, verbatim, each its own
 *    unticked box. One pull confirms the membership, starts the plan,
 *    and imports all three bureau reports into the audit.
 */
import { useEffect, useState } from "react";
import { postJson } from "@/lib/http/safe-json";
import {
  MFSN_AFFILIATE_DISCLOSURE,
  MFSN_AUTH_DISCLOSURES,
  MFSN_CONSENT_TEXT,
  MFSN_PAYMENT_NOTICE,
} from "@/lib/integrations/mfsn/consent-texts";

type Plan = { id: string; label: string; price: string; period: string; note: string | null };
type ProviderInfo = {
  provider: "mfsn" | "stripe";
  reportImportConnected?: boolean;
  demo?: boolean;
  plans?: Plan[];
  policies?: { privacy: string; cancellation: string; refund: string };
};
type Status =
  | { linked: false; planStatus: string | null }
  | {
      linked: true;
      memberEmailMasked: string;
      planStatus: string | null;
      lastPullAt: string | null;
      lastPullOk: boolean | null;
      lastErrorCode: string | null;
      bureausImported: string[];
      consentCurrent: boolean;
    };
type Trial = { startedAt: string | null; endsAt: string | null; cancelled: boolean };

export function AttributionPlate() {
  return (
    <div
      role="img"
      aria-label="MyFreeScoreNow partnered with Equifax"
      className="inline-flex items-center gap-5 rounded-[20px] px-5 py-3"
      style={{ backgroundColor: "#ffffff" }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/partners/myfreescorenow-logo.svg" alt="" className="h-9 w-auto" />
      <span className="text-[11px] font-medium text-slate-600">partnered with</span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/partners/equifax-logo.svg" alt="" className="h-[18px] w-auto" />
    </div>
  );
}

function PolicyLinks({ p }: { p: NonNullable<ProviderInfo["policies"]> }) {
  return (
    <nav aria-label="MyFreeScoreNow policies" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-chrome">
      <a href={p.privacy} target="_blank" rel="noopener noreferrer" className="underline">Privacy Policy</a>
      <a href={p.cancellation} target="_blank" rel="noopener noreferrer" className="underline">Cancellation Policy</a>
      <a href={p.refund} target="_blank" rel="noopener noreferrer" className="underline">Refund Policy</a>
    </nav>
  );
}

const PULL_STEPS = ["Confirming your membership", "Pulling Equifax", "Pulling Experian", "Pulling TransUnion", "Starting your audit"];

export default function MfsnMembershipStep({
  sessionId,
  defaultEmail,
  onActivated,
  onContinue,
  onLater,
}: {
  sessionId: string | null;
  defaultEmail: string | null;
  onActivated: (trial: Trial) => void;
  onContinue: () => void;
  onLater: () => void;
}) {
  const [info, setInfo] = useState<ProviderInfo | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [email, setEmail] = useState(defaultEmail ?? "");
  const [fcra, setFcra] = useState(false);
  const [access, setAccess] = useState(false);
  const [busy, setBusy] = useState<"enroll" | "link" | "refresh" | "disconnect" | null>(null);
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [enrollOpened, setEnrollOpened] = useState(false);

  useEffect(() => {
    fetch("/api/billing/provider", { cache: "no-store" })
      .then((r) => r.json())
      .then(setInfo)
      .catch(() => setInfo({ provider: "mfsn" }));
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    postJson("/api/billing/mfsn/status", { sessionId })
      .then((d) => setStatus(d.status as Status))
      .catch(() => setStatus({ linked: false, planStatus: null }));
  }, [sessionId]);

  useEffect(() => {
    if (busy !== "link" && busy !== "refresh") return;
    setStep(0);
    const t = setInterval(() => setStep((s) => Math.min(s + 1, PULL_STEPS.length - 1)), 600);
    return () => clearInterval(t);
  }, [busy]);

  async function enroll() {
    if (!sessionId) return;
    setBusy("enroll");
    setError(null);
    const win = window.open("about:blank", "_blank");
    try {
      const d = await postJson("/api/billing/checkout", { sessionId });
      if (win) {
        win.opener = null;
        win.location.href = d.url as string;
      } else {
        window.location.assign(d.url as string);
      }
      setEnrollOpened(true);
    } catch (e) {
      win?.close();
      setError(e instanceof Error ? e.message : "MyFreeScoreNow enrollment could not open. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function link() {
    if (!sessionId) return;
    setBusy("link");
    setError(null);
    try {
      const d = await postJson("/api/billing/mfsn/link", {
        sessionId,
        memberEmail: email,
        consents: { fcra_written_instruction: true, report_access: true },
      });
      setStatus(d.status as Status);
      onActivated(d.contact.trial as Trial);
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't link your membership. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function refresh() {
    if (!sessionId) return;
    setBusy("refresh");
    setError(null);
    setNote(null);
    try {
      const d = await postJson("/api/billing/mfsn/refresh", { sessionId });
      setStatus(d.status as Status);
      const imported = (d.ingest?.imported ?? []) as string[];
      setNote(imported.length ? `New reports imported: ${imported.join(", ")}.` : "No new reports yet — your file already has the latest ones.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "The re-pull did not finish. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    if (!sessionId) return;
    setBusy("disconnect");
    setError(null);
    try {
      const d = await postJson("/api/billing/mfsn/disconnect", { sessionId });
      setStatus(d.status as Status);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not disconnect. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const policies = info?.policies;
  const ready = fcra && access && /.+@.+\..+/.test(email) && !!sessionId;
  const pulling = busy === "link" || busy === "refresh";

  if (status?.linked) {
    return (
      <section aria-live="polite" className="mt-8">
        <p className="text-sm font-semibold tracking-widest text-neon">PLAN ACTIVE · REPORTS IMPORTED</p>
        <h1 className="mt-3 text-2xl font-bold">Your three reports are in. Your audit is running.</h1>
        <div className="mt-5 rounded-[28px] border border-neon/40 glass-panel p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-sm">
              <p>
                MyFreeScoreNow membership <span className="text-chrome">{status.memberEmailMasked}</span>
              </p>
              <p className="mt-1 text-chrome">
                Imported: {status.bureausImported.length ? status.bureausImported.join(" · ") : "—"}
                {status.lastPullAt ? ` · ${new Date(status.lastPullAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : ""}
              </p>
            </div>
            <AttributionPlate />
          </div>
          {pulling && (
            <ol className="mt-4 space-y-1 text-sm" aria-live="polite">
              {PULL_STEPS.map((s, i) => (
                <li key={s} className={i < step ? "text-chrome line-through" : i === step ? "font-semibold" : "text-chrome/60"}>
                  {i < step ? "✓ " : "• "}
                  {s}
                </li>
              ))}
            </ol>
          )}
          {note && <p className="mt-3 text-sm text-chrome">{note}</p>}
          {error && (
            <p role="alert" className="mt-3 rounded-[16px] border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </p>
          )}
          <button
            type="button"
            onClick={onContinue}
            className="mt-5 block w-full rounded-[28px] glass-btn-primary px-5 py-3 font-semibold text-white shadow-glow focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            Continue
          </button>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              disabled={busy !== null}
              onClick={refresh}
              className="flex-1 rounded-[28px] border border-chrome/40 px-4 py-2 text-sm disabled:opacity-50"
            >
              {busy === "refresh" ? "Pulling all three bureaus…" : "Re-pull reports"}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={disconnect}
              className="flex-1 rounded-[28px] border border-chrome/40 px-4 py-2 text-sm disabled:opacity-50"
            >
              Disconnect from Clarity Credit Pros
            </button>
          </div>
          <p className="mt-3 text-xs text-chrome">
            Disconnecting ends Clarity&apos;s access to your reports. Your MyFreeScoreNow membership is cancelled with MyFreeScoreNow
            {policies ? (
              <>
                {" "}— see their{" "}
                <a href={policies.cancellation} target="_blank" rel="noopener noreferrer" className="underline">Cancellation Policy</a>
              </>
            ) : null}
            .
          </p>
        </div>
      </section>
    );
  }

  return (
    <section aria-live="polite" className="mt-8">
      <p className="text-sm font-semibold tracking-widest text-neon">ONE PLAN · ALL THREE BUREAUS · NO UPLOADS</p>
      <h1 className="mt-3 text-2xl font-bold">
        Get your plan through MyFreeScoreNow. <span className="text-neon">Your reports import themselves.</span>
      </h1>
      <p className="mt-4 rounded-[20px] border border-white/20 glass-panel px-4 py-3 text-xs text-chrome">{MFSN_AFFILIATE_DISCLOSURE}</p>
      {info?.demo && (
        <p className="mt-3 rounded-[20px] border border-neon/40 px-4 py-2 text-xs text-neon">
          Demo mode: report imports return SYNTHETIC sample data, not real credit reports.
        </p>
      )}

      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(info?.plans ?? []).map((p, i) => (
          <div key={p.id} className={`rounded-[28px] border ${i === 0 ? "border-neon/60" : "border-white/25"} glass-panel p-4`}>
            <p className="text-xs font-semibold tracking-widest text-neon">{p.label.toUpperCase()}</p>
            <p className="mt-1 text-2xl font-bold">{p.price}</p>
            <p className="mt-1 text-sm text-chrome">
              {p.period}
              {p.note ? ` · ${p.note}` : ""}
            </p>
          </div>
        ))}
      </div>
      <ul className="mt-6 space-y-2 text-sm">
        <li>• Three-bureau reports and scores, pulled straight into your file — no PDFs to download</li>
        <li>• Full Clarity Credit Pros audit, dispute letters and response tracking</li>
        <li>• Fresh reports for every dispute round, re-pulled automatically</li>
        <li>• You choose your billing option on MyFreeScoreNow; you approve every letter here</li>
      </ul>

      <div className="mt-6 rounded-[28px] border border-white/25 glass-panel p-5">
        <p className="text-xs font-semibold tracking-widest text-neon">STEP 1 · ENROLL</p>
        <ul className="mt-3 space-y-1 text-xs text-chrome">
          {MFSN_AUTH_DISCLOSURES.map((d) => (
            <li key={d}>• {d}</li>
          ))}
        </ul>
        <p className="mt-3 text-sm font-semibold">{MFSN_PAYMENT_NOTICE}</p>
        {policies && (
          <div className="mt-3">
            <PolicyLinks p={policies} />
          </div>
        )}
        <button
          type="button"
          disabled={busy !== null || !sessionId}
          onClick={enroll}
          className="mt-5 w-full rounded-[28px] glass-btn-primary px-5 py-3 font-semibold text-white shadow-glow focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
        >
          {busy === "enroll" ? "Opening MyFreeScoreNow…" : enrollOpened ? "Open MyFreeScoreNow again" : "Enroll on MyFreeScoreNow"}
        </button>
        {enrollOpened && <p className="mt-2 text-xs text-chrome">MyFreeScoreNow opened in a new tab. Come back here when you&apos;re enrolled.</p>}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void link();
        }}
        className="mt-4 rounded-[28px] border border-white/25 glass-panel p-5"
      >
        <p className="text-xs font-semibold tracking-widest text-neon">STEP 2 · LINK YOUR MEMBERSHIP</p>
        <p className="mt-2 text-sm text-chrome">Already a MyFreeScoreNow member? Start here.</p>
        <label className="mt-4 block text-sm font-semibold" htmlFor="mfsn-email">
          Email on your MyFreeScoreNow account
        </label>
        <input
          id="mfsn-email"
          type="email"
          autoComplete="email"
          required
          value={email}
          disabled={busy !== null}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-2 w-full rounded-[28px] glass-panel px-4 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
        />
        <label className="mt-4 flex gap-3 text-xs leading-relaxed text-chrome">
          <input type="checkbox" checked={fcra} disabled={busy !== null} onChange={(e) => setFcra(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[#ff2d78]" />
          <span>{MFSN_CONSENT_TEXT.fcra_written_instruction}</span>
        </label>
        <label className="mt-3 flex gap-3 text-xs leading-relaxed text-chrome">
          <input type="checkbox" checked={access} disabled={busy !== null} onChange={(e) => setAccess(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[#ff2d78]" />
          <span>{MFSN_CONSENT_TEXT.report_access}</span>
        </label>
        {policies && (
          <div className="mt-3">
            <PolicyLinks p={policies} />
          </div>
        )}
        {pulling && (
          <ol className="mt-4 space-y-1 text-sm" aria-live="polite">
            {PULL_STEPS.map((s, i) => (
              <li key={s} className={i < step ? "text-chrome line-through" : i === step ? "font-semibold" : "text-chrome/60"}>
                {i < step ? "✓ " : "• "}
                {s}
              </li>
            ))}
          </ol>
        )}
        {error && (
          <p role="alert" className="mt-4 rounded-[16px] border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </p>
        )}
        <button
          type="submit"
          onClick={(e) => {
            e.preventDefault();
            if (ready) void link();
          }}
          disabled={!ready || busy !== null}
          className="mt-5 w-full rounded-[28px] glass-btn-primary px-5 py-3 font-semibold text-white shadow-glow focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
        >
          {busy === "link" ? "Pulling all three bureaus…" : "Import my reports and start my plan"}
        </button>
        <div className="mt-4">
          <AttributionPlate />
        </div>
      </form>

      <button type="button" onClick={onLater} className="mt-4 w-full text-sm text-chrome underline">
        I will decide later — I&apos;ll upload my reports instead
      </button>
    </section>
  );
}
