"use client";

import { useState } from "react";
import { identifyAnalyticsId, track } from "@/lib/analytics/posthog";

const CONSENT_TEXT =
  "Email me the free credit report audit checklist and occasional credit-reporting guides from Clarity Credit Pros. Unsubscribe anytime.";

/** Footer email capture for visitors who are not ready to start onboarding. */
export default function LeadCapture({ source = "site_footer" }: { source?: string }) {
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.SyntheticEvent) {
    e.preventDefault();
    setError(null);
    if (!consent) {
      setError("Tick the box to agree to receive emails.");
      return;
    }
    setState("sending");
    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, consent: true, source, pagePath: window.location.pathname }),
      });
      const data = (await res.json().catch(() => ({}))) as { analyticsId?: string; error?: string };
      if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
      if (data.analyticsId) identifyAnalyticsId(data.analyticsId);
      track("lead_captured", { source });
      setState("done");
    } catch (err) {
      setError((err as Error).message);
      setState("error");
    }
  }

  if (state === "done") {
    return (
      <div className="ce-lead" role="status">
        <p className="ce-lead__head">{"You're in."}</p>
        <p className="ce-lead__fine">
          {"Your checklist is ready now: "}
          <a href="/resources/credit-report-audit-checklist">{"open the free audit checklist"}</a>
          {"."}
        </p>
      </div>
    );
  }

  return (
    <form className="ce-lead" noValidate>
      <label className="ce-lead__head" htmlFor="ce-lead-email">
        {"Get the free credit report audit checklist"}
      </label>
      <div className="ce-lead__row">
        <input
          id="ce-lead-email"
          type="email"
          inputMode="email"
          autoComplete="email"
          required
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="ce-lead__input"
          data-ph-mask
        />
        <button type="submit" className="ce-lead__btn" onClick={submit} disabled={state === "sending"}>
          {state === "sending" ? "Sending…" : "Send it"}
        </button>
      </div>
      <label className="ce-lead__consent">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>
          {CONSENT_TEXT}
          {" See our "}
          <a href="/privacy">{"Privacy Policy"}</a>
          {"."}
        </span>
      </label>
      {error ? (
        <p className="ce-lead__error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}
