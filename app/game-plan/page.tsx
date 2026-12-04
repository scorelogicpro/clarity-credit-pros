/**
 * Game plan page — the consumer's sequenced dispute strategy, built
 * from their REAL audit run only.
 *
 * Round 1: identity errors first, then the strongest findings,
 * grouped by bureau. Round 2: what happens after the bureaus
 * answer. Inquiries and public records get their own sections with
 * plain-words reasons for what is and is not disputable. Process
 * education and the cost-of-credit calculator live on the same page.
 *
 * No real audit → the page says so plainly and points to uploading
 * reports. Never synthetic data, never a demo plan. A run that was
 * lost (the audit store is in-memory) can be rebuilt from the
 * session's stored report documents with one tap.
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { buildGamePlan, type GamePlan, type PlanItem } from "@/lib/game-plan/plan";
import { isGamePlanStale } from "@/lib/game-plan/freshness";
import { NON_JSON_ERROR_MESSAGE, readJsonResponse } from "@/lib/http/safe-json";
import { resolveOnboardingSessionId, storeOnboardingSessionId } from "@/lib/command-center/session";
import { CostOfCreditChart } from "@/lib/marketing/infographics";
import {
  compareLoanCosts,
  formatDollars,
  formatDollarsExact,
  ILLUSTRATION_LABEL,
  LOAN_PRESETS,
  presetForGoal,
  type LoanType,
} from "@/lib/game-plan/cost-of-credit";
import {
  COST_OF_CREDIT_NOTES,
  EDUCATION_DISCLAIMER,
  PROCESS_STEPS,
  ROUND_TWO_OUTCOMES,
} from "@/lib/game-plan/education";
import type { AuditRun } from "@/lib/audit/types";
import { CLASS_EXPLAINED, REMEDY_EXPLAINED, SECONDARY_FREEZE_STEP } from "@/lib/education/process-guide";
import { SPECIALTY_AGENCIES } from "@/lib/freeze/agencies";

interface TrackingRow {
  findingId: string;
  accountName: string;
  bureau: string;
  status: string;
  trackingNumber: string | null;
  responseDeadline: string | null;
  responseDeadlineBasis: string | null;
}

type LoadState =
  | "loading"
  | "needs-session"
  | "session-not-found"
  | "needs-upload"
  | "needs-audit"
  | "rebuilding"
  | "stale"
  | "ready"
  | "error";

function PlanItemCard({ item, tracking }: { item: PlanItem; tracking: TrackingRow | undefined }) {
  return (
    <li className="rounded-[28px] glass-panel p-3">
      <p className="font-semibold">
        {item.creditor ?? "Identity information"}
        {item.accountNumberLabel ? ` · ${item.accountNumberLabel}` : item.accountLastFour ? ` · •••• ${item.accountLastFour}` : ""}
        <span className="ml-2 text-xs font-normal text-chrome">{item.bureau}</span>
      </p>
      {/* Missing-identifier flag (chain fix round 2): the account
          counts as examined and is in the plan, but its number was
          never printed on the report — the consumer confirms it
          before anything is disputed in its name. */}
      {item.accountLastFour === null && !item.accountNumberLabel && item.creditor && (
        <p className="mt-1 text-sm text-amber-700">
          Account number not printed on the report — confirm it before disputing.
        </p>
      )}
      <p className="mt-1 text-sm">{item.violation}</p>
      <p className="mt-1 text-sm">
        <strong>What this means:</strong> {CLASS_EXPLAINED[item.class]} <strong>What we ask for:</strong>{" "}
        {REMEDY_EXPLAINED[item.remedy]}
      </p>
      <p className="mt-1 text-xs text-chrome">
        Asking for: {item.remedy} · {item.class} · {item.severity} severity · {item.confidence} confidence
      </p>
      {item.needsConfirmation && (
        <p className="mt-1 text-sm text-amber-700">
          Needs your answer first — confirm this on the documents page before it goes into a letter.
        </p>
      )}
      <p className="mt-1 text-xs text-chrome">
        Send to: {item.recipientDisplay} · {item.vehicle}
      </p>
      {item.collectorNote && item.recipient === "Collector" && (
        <p className="mt-1 text-sm text-amber-700">
          Collection account: the dispute goes to the collector — a § 1692g written dispute and validation
          request. Confirm on the documents page that this is a consumer debt being collected by a debt
          collector, and record the validation-notice date there so the letter can be prepared.
        </p>
      )}
      {item.collectorNote && item.recipient === "CRA+Collector" && (
        <p className="mt-1 text-sm text-amber-700">
          Collection account: the dispute goes to the bureau first, with a furnisher dispute to the collector
          alongside it. The furnisher letter needs a § 1022.43 check first — on the documents page, answer the
          direct-dispute questions for this item and confirm the furnisher&apos;s name and dispute address, and a
          furnisher letter is prepared with the bureau dispute. Without that check, only the bureau dispute goes
          out.
          {item.furnisherAddress
            ? ` Your report shows the furnisher's address as ${item.furnisherAddress} — confirm it on the documents page.`
            : " No address for the furnisher is shown on your report — enter the dispute address on the documents page, from your statement or the furnisher's notice, before the furnisher letter can be prepared."}
        </p>
      )}
      {item.recipient === "Furnisher" && (
        <p className="mt-1 text-sm text-amber-700">
          Direct furnisher dispute: this letter goes to the company that furnished the information, and it needs
          a § 1022.43 check first — on the documents page, answer the direct-dispute questions for this item and
          confirm the furnisher&apos;s name and dispute address. Without that check, no furnisher letter is
          prepared.
          {item.furnisherAddress
            ? ` Your report shows the furnisher's address as ${item.furnisherAddress} — confirm it on the documents page.`
            : " No address for the furnisher is shown on your report — enter the dispute address on the documents page, from your statement or the furnisher's notice, before the furnisher letter can be prepared."}
        </p>
      )}
      {item.collectorNote && item.recipient === "CRA" && (
        <p className="mt-1 text-sm text-amber-700">
          Collection account, past its reporting period: the bureau deletes it under § 1681c. No collector
          letter is needed for this item.
        </p>
      )}
      {item.fastestPath ? (
        <p className="mt-1 text-xs">
          Fastest path: {item.fastestPath} · Deletion probability: {item.deletionProbability} · Evidence: {item.evidenceTier}
          {item.cycle === 2 ? " · Next cycle (this cycle's letter is full at 6 items)" : " · This cycle"}
        </p>
      ) : null}
      <p className="mt-1 text-xs text-chrome">Deadline basis: {item.deadlineBasis}</p>
      {tracking ? (
        <p className="mt-1 text-xs text-chrome">
          Tracking: {tracking.status}
          {tracking.responseDeadline ? ` · Response due ${tracking.responseDeadline}` : ""}
          {tracking.trackingNumber ? ` · Tracking ${tracking.trackingNumber}` : ""}
        </p>
      ) : (
        <p className="mt-1 text-xs text-chrome">Tracking: Not started — no dispute sent yet.</p>
      )}
    </li>
  );
}

export default function GamePlanPage() {
  const [state, setState] = useState<LoadState>("loading");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [plan, setPlan] = useState<GamePlan | null>(null);
  const [goalSummary, setGoalSummary] = useState("");
  const [tracking, setTracking] = useState<TrackingRow[]>([]);
  const [extractionStatus, setExtractionStatus] = useState<string | null>(null);
  const [extractionFailure, setExtractionFailure] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);

  // ---- Cost calculator state -----------------------------------------
  const [loanType, setLoanType] = useState<LoanType>("auto");
  const [principal, setPrincipal] = useState(20000);
  const [months, setMonths] = useState(60);
  const [goodApr, setGoodApr] = useState(7);
  const [weakApr, setWeakApr] = useState(18);

  async function loadRun(auditRunId: string, sid: string) {
    // The audit run is private to the session that owns it (D-S1,
    // P0-1b): the endpoint refuses with 403 without the owning
    // session, so the session id rides along on every load.
    const runRes = await fetch(
      `/api/audit/${encodeURIComponent(auditRunId)}?sessionId=${encodeURIComponent(sid)}`,
    );
    if (!runRes.ok) return null;
    const data = await readJsonResponse(runRes);
    if (!data) return null;
    return data as AuditRun;
  }

  async function loadTracking(auditRunId: string, sid: string) {
    try {
      const res = await fetch(
        `/api/documents/tracking?auditRunId=${encodeURIComponent(auditRunId)}&sessionId=${encodeURIComponent(sid)}`,
      );
      if (!res.ok) return;
      const data = await readJsonResponse(res);
      if (data && Array.isArray(data.log?.rows)) setTracking(data.log.rows as TrackingRow[]);
    } catch {
      // No tracking log yet — every item shows "Not started".
    }
  }

  async function buildFromRun(run: AuditRun, sid: string) {
    setPlan(buildGamePlan(run));
    setState("ready");
    await loadTracking(run.id, sid);
  }

  /** Re-run the audit from the session's stored report documents
   *  and build the plan from the new run. Returns true when the
   *  plan is ready, false when the rebuild failed (the message
   *  state holds the plain-words reason). This never re-runs model
   *  extraction: it audits the documents already stored, the same
   *  call the documents page makes. */
  async function runAuditAndBuild(id: string): Promise<boolean> {
    setBuilding(true);
    setMessage("");
    try {
      const runRes = await fetch("/api/audit/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: id }),
      });
      const runSummary = await readJsonResponse(runRes);
      if (runRes.status !== 200 || !runSummary || runSummary.error) {
        setMessage(runSummary?.error ?? "The audit could not be run.");
        setBuilding(false);
        return false;
      }
      const run = await loadRun(runSummary.id as string, id);
      if (!run) {
        setMessage("The audit ran, but the full result could not be loaded. Try again.");
        setBuilding(false);
        return false;
      }
      await buildFromRun(run, id);
      setBuilding(false);
      return true;
    } catch {
      setMessage("The audit could not be run. Try again.");
    }
    setBuilding(false);
    return false;
  }

  /** Load the plan for the session id — also the "Try again"
   *  target for the error state and the poll target while the
   *  reports are still being read. The id comes from ?session=
   *  when the link carries it, otherwise from the tab's stored
   *  session (the wizard stored it on completion): the page used
   *  to resolve from the URL alone, so arriving through the
   *  header nav lost the session and the plan was always empty. */
  const loadGamePlan = useCallback(async () => {
    const id = resolveOnboardingSessionId(window.location.search);
    if (!id) {
      setState("needs-session");
      return;
    }
    storeOnboardingSessionId(id);
    setSessionId(id);
    setState("loading");
    // F-7: one extraction-status fetch, started in parallel with
    // the session fetch — the staleness check and the no-run branch
    // both need it, so a single in-flight fetch serves both instead
    // of two sequential fetches in different branches.
    const exPromise = (async () => {
      try {
        const exRes = await fetch(`/api/onboarding/extraction?sessionId=${encodeURIComponent(id)}`);
        if (!exRes.ok) return null;
        return await readJsonResponse(exRes);
      } catch {
        return null;
      }
    })();
    try {
      const sessionRes = await fetch(`/api/onboarding/session?id=${encodeURIComponent(id)}`);
      if (!sessionRes.ok) {
        setState("session-not-found");
        return;
      }
      const session = await readJsonResponse(sessionRes);
      if (!session) {
        setState("error");
        return;
      }
      const goal = (session.profile?.goal_category as string | null) ?? null;
      setGoalSummary(typeof session.profile?.goal_summary === "string" ? session.profile.goal_summary : "");
      const preset = presetForGoal(goal);
      setLoanType(preset.type);
      setPrincipal(preset.principalCents / 100);
      setMonths(preset.months);
      setGoodApr(preset.goodAprPct);
      setWeakApr(preset.weakAprPct);
      // The session API reports the audit run id when one has run
      // for this session. A stored run is loaded — unless the
      // reports were re-read after it was built (C-M5): then the
      // stored plan would show old findings, sequencing, and
      // counts, so it is never served. The plan is rebuilt from
      // the newer stored documents instead, the same audit re-run
      // the documents page makes — no model extraction is repeated.
      // When the extraction cannot be checked (or proves nothing
      // newer), the stored run is served as-is.
      if (typeof session.auditRunId === "string" && session.auditRunId.length > 0) {
        const run = await loadRun(session.auditRunId, id);
        if (run) {
          let stale = false;
          try {
            const ex = await exPromise;
            if (ex) {
              stale = isGamePlanStale({
                extractionStatus: typeof ex.status === "string" ? ex.status : null,
                extractionCompletedAt: typeof ex.completedAt === "string" ? ex.completedAt : null,
                auditRunCreatedAt: run.createdAt,
              });
            }
          } catch {
            // The extraction could not be checked — a stored run
            // is served rather than failing the page on a check.
          }
          if (stale) {
            setState("rebuilding");
            const rebuilt = await runAuditAndBuild(id);
            if (!rebuilt) setState("stale");
            return;
          }
          await buildFromRun(run, id);
          return;
        }
        // The run id exists but the run itself is gone (the audit
        // store is in-memory) — fall through to rebuilding it
        // from the session's stored report documents.
      }
      const ex = (await exPromise) ?? {};
      if (typeof ex.status === "string") setExtractionStatus(ex.status);
      if (typeof ex.failureReason === "string") setExtractionFailure(ex.failureReason);
      if (ex.status === "ready") {
        // Auto-run the audit (Phase 3, forced completion): the
        // chain must complete with no further prompt, so a ready
        // read with no stored audit run builds the plan now instead
        // of waiting for a click. The extraction pipeline normally
        // auto-runs the audit already, so this is the fallback for
        // a read that finished before that existed or whose
        // server-side run failed. When the auto-run fails the page
        // falls back to "needs-audit" and the consumer can still
        // run it by hand from the button there.
        setState("loading");
        const built = await runAuditAndBuild(id);
        if (!built) setState("needs-audit");
        return;
      }
      if (ex.status === "reading") {
        setState("needs-upload");
        return;
      }
      setState("needs-upload");
    } catch {
      setState("error");
    }
  }, []);

  useEffect(() => {
    void loadGamePlan();
  }, [loadGamePlan]);

  /** Re-check the extraction while the reports are still being
   *  read: when the read finishes, reload so the page moves to the
   *  audit step (or the failure copy) on its own. */
  const checkExtraction = useCallback(async () => {
    if (!sessionId) return;
    try {
      const exRes = await fetch(`/api/onboarding/extraction?sessionId=${encodeURIComponent(sessionId)}`);
      if (!exRes.ok) return;
      const ex = (await readJsonResponse(exRes)) ?? {};
      if (typeof ex.status === "string") setExtractionStatus(ex.status);
      if (typeof ex.failureReason === "string") setExtractionFailure(ex.failureReason);
      if (ex.status === "ready" || ex.status === "failed") {
        await loadGamePlan();
      }
    } catch {
      // A failed poll leaves the page as it is; the next tick retries.
    }
  }, [sessionId, loadGamePlan]);

  useEffect(() => {
    if (state !== "needs-upload" || extractionStatus !== "reading" || !sessionId) return;
    const timer = window.setInterval(() => void checkExtraction(), 5000);
    return () => window.clearInterval(timer);
  }, [state, extractionStatus, sessionId, checkExtraction]);

  const comparison = compareLoanCosts({
    principalCents: Math.round(principal * 100),
    months,
    goodAprPct: goodApr,
    weakAprPct: weakApr,
  });
  const trackingByFinding = new Map(tracking.map((t) => [t.findingId, t]));

  return (
    <main id="main-content" className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="sr-only">Your game plan</h1>
      <p className="mt-4 text-chrome">
        Your sequenced dispute strategy, built from your own audit — what goes first, what each bureau hears,
        and what happens after they answer. {EDUCATION_DISCLAIMER}
      </p>

      {message && <p className="mt-4 rounded-[28px] border border-neon/40 bg-neon/10 p-3 text-sm">{message}</p>}

      {state === "loading" && <p className="mt-6 text-sm text-chrome">Loading your game plan…</p>}

      {state === "needs-session" && (
        <section className="mt-6 rounded-[28px] glass-panel p-4">
          <h2 className="text-xl font-semibold">Open your game plan from your onboarding session</h2>
          <p className="mt-2 text-sm">
            Your game plan is built from the credit reports in your onboarding session. Go back to onboarding
            to upload your reports, then come back here.
          </p>
          <a href="/onboarding" className="mt-3 inline-block rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white">
            Back to onboarding
          </a>
        </section>
      )}

      {state === "session-not-found" && (
        <section className="mt-6 rounded-[28px] glass-panel p-4">
          <h2 className="text-xl font-semibold">That onboarding session could not be found</h2>
          <p className="mt-2 text-sm">Open your game plan from your onboarding session.</p>
          <a href="/onboarding" className="mt-3 inline-block rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white">
            Back to onboarding
          </a>
        </section>
      )}

      {state === "error" && (
        <section className="mt-6 rounded-[28px] glass-panel p-4">
          <h2 className="text-xl font-semibold">Your game plan could not be loaded</h2>
          <p className="mt-2 text-sm">Try again, or open it from your onboarding session.</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void loadGamePlan()}
              className="rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white"
            >
              Try again
            </button>
            <a href="/onboarding" className="rounded-[28px] border border-white/25 px-4 py-2">
              Back to onboarding
            </a>
          </div>
        </section>
      )}

      {state === "needs-upload" && (
        <section className="mt-6 rounded-[28px] glass-panel p-4">
          <h2 className="text-xl font-semibold">Your reports have not been read yet</h2>
          <p className="mt-2 text-sm">
            {extractionStatus === "reading"
              ? "Your reports are still being read — this page checks again automatically."
              : extractionStatus === "failed"
                ? `Your reports could not be read${extractionFailure ? `: ${extractionFailure}` : "."} Upload your credit reports again to try again.`
                : "No report has been read yet — upload your credit reports first. Your game plan is built from your own audit, and there is no audit without your reports."}
          </p>
          {extractionStatus === "reading" && sessionId && (
            <button
              type="button"
              onClick={() => void checkExtraction()}
              className="mt-3 rounded-[28px] border border-white/25 px-4 py-2 font-semibold"
            >
              Check again
            </button>
          )}
          {sessionId && (
            <a
              href={`/onboarding?session=${encodeURIComponent(sessionId)}`}
              className="mt-3 inline-block rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white"
            >
              Upload my reports
            </a>
          )}
        </section>
      )}

      {state === "needs-audit" && sessionId && (
        <section className="mt-6 rounded-[28px] glass-panel p-4">
          <h2 className="text-xl font-semibold">Your reports are read — build your game plan</h2>
          <p className="mt-2 text-sm">
            Your reports have been read. Run the audit to build your sequenced dispute plan from what it found.
          </p>
          <button
            type="button"
            disabled={building}
            onClick={() => void runAuditAndBuild(sessionId)}
            className="mt-4 rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white disabled:opacity-50"
          >
            {building ? "Running the audit…" : "Run the audit and build my game plan"}
          </button>
        </section>
      )}

      {state === "rebuilding" && (
        <section className="mt-6 rounded-[28px] glass-panel p-4">
          <h2 className="text-xl font-semibold">Your reports changed since this plan was made</h2>
          <p className="mt-2 text-sm">
            You uploaded new reports after this game plan was built, so the old plan would show old findings
            and counts. Rebuilding your plan from your latest reports now — this takes a moment.
          </p>
        </section>
      )}

      {state === "stale" && sessionId && (
        <section className="mt-6 rounded-[28px] glass-panel p-4">
          <h2 className="text-xl font-semibold">Your reports changed since this plan was made</h2>
          <p className="mt-2 text-sm">
            You uploaded new reports after this game plan was built, so the old plan would show old findings
            and counts. It is not shown here. Rebuild it from your latest reports to see the new plan.
          </p>
          {message && <p className="mt-2 text-sm">{message}</p>}
          <button
            type="button"
            disabled={building}
            onClick={() => void runAuditAndBuild(sessionId)}
            className="mt-4 rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white disabled:opacity-50"
          >
            {building ? "Rebuilding your plan…" : "Rebuild my game plan"}
          </button>
        </section>
      )}

      {state === "ready" && plan && (
        <>
          {goalSummary && (
            <p className="mt-4 rounded-[28px] glass-panel p-3 text-sm">
              Your goal: {goalSummary}
            </p>
          )}

          <section className="mt-6 rounded-[28px] glass-panel p-4">
            <h2 className="text-xl font-semibold">What the audit found</h2>
            <ul className="mt-2 space-y-1 text-sm">
              <li>
                {plan.summary.accountsExamined} account(s) examined · {plan.summary.derogatoryAccounts}{" "}
                derogatory · {plan.summary.collectionAccounts} collection · {plan.summary.chargeOffAccounts}{" "}
                charge-off · {plan.summary.latePaymentAccounts} with late payments
              </li>
              <li>
                {plan.summary.publicRecords} public record(s) · {plan.summary.inquiries} inquir(ies) ·{" "}
                {plan.round1.total} item(s) in round 1 · {plan.summary.recommendedDelete} recommended for
                deletion · {plan.summary.recommendedCorrect} recommended for correction
              </li>
              <li>
                {plan.summary.needsConfirmation} item(s) need your answer before they can be disputed ·{" "}
                {plan.auditLabel === "PARTIAL" ? "Partial audit — not all three bureaus were read" : "All three bureaus read"}
              </li>
            </ul>
            {plan.v2 ? (
              <p className="mt-2 text-sm">
                <strong>Overall Risk Score: {plan.v2.riskScore} / 100</strong>{" "}
                <span className="text-xs text-chrome">({plan.v2.riskArithmetic})</span> · This cycle: {plan.v2.cycle1} item(s) · Next cycle: {plan.v2.cycle2} item(s)
              </p>
            ) : null}
            {plan.comparisonsNotRun.length > 0 && (
              <p className="mt-2 text-xs text-chrome">
                Comparisons not run: {plan.comparisonsNotRun.join("; ")}
              </p>
            )}
            {plan.warnings.map((w) => (
              <p key={w} className="mt-2 text-xs text-amber-700">
                {w}
              </p>
            ))}
          </section>

          <section className="mt-6 rounded-[28px] glass-panel--bright border border-neon/40 p-4">
            <h2 className="text-xl font-semibold">{SECONDARY_FREEZE_STEP.title}</h2>
            <p className="mt-2 text-sm">{SECONDARY_FREEZE_STEP.why}</p>
            <h3 className="mt-3 font-semibold">How it works</h3>
            <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm">
              {SECONDARY_FREEZE_STEP.whatHappens.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ol>
            <h3 className="mt-3 font-semibold">The agencies to freeze ({SPECIALTY_AGENCIES.length})</h3>
            <p className="mt-1 text-sm text-chrome">
              {SPECIALTY_AGENCIES.map((a) => a.legalName).join(" · ")}
            </p>
            <a
              href={sessionId ? `/freeze?session=${encodeURIComponent(sessionId)}` : "/freeze"}
              className="mt-3 inline-block rounded-full glass-btn-primary px-4 py-2 text-sm font-semibold text-white shadow-glowSm"
            >
              {SECONDARY_FREEZE_STEP.cta}
            </a>
          </section>

          <section className="mt-6 rounded-[28px] glass-panel p-4">
            <h2 className="text-xl font-semibold">Step 2 — Round 1 disputes: what goes first</h2>
            <p className="mt-1 text-sm text-chrome">
              Once the freezes are requested, the first dispute letters go out. The identity section is fixed first, then
              one letter to each bureau, with the strongest findings at the top. Every item below says what the report gets
              wrong, what that means, what the letter asks for, who receives it, and the deadline the bureau has to answer.
            </p>
            {plan.round1.total === 0 ? (
              <p className="mt-2 text-sm">
                The audit found nothing to dispute in round 1. That means every account, inquiry, and public
                record it could check came back with no identifiable reporting issue — or the items it did flag
                still need your answer before they can be disputed.
              </p>
            ) : (
              <>
                {plan.round1.identity.length > 0 && (
                  <div className="mt-4">
                    <h3 className="font-semibold">First — fix your identity section</h3>
                    <p className="mt-1 text-sm text-chrome">
                      A wrong name, address, or date of birth can mean a mixed file — someone else&apos;s
                      information in your report. Identity errors are disputed before any account, because a
                      letter about an account means less while the bureau is not sure whose file it is.
                    </p>
                    <ul className="mt-3 space-y-2">
                      {plan.round1.identity.map((item) => (
                        <PlanItemCard key={item.findingId} item={item} tracking={trackingByFinding.get(item.findingId)} />
                      ))}
                    </ul>
                  </div>
                )}
                {plan.round1.byBureau.map((group) => (
                  <div key={group.bureau} className="mt-4">
                    <h3 className="font-semibold">{group.bureau} — one letter</h3>
                    <p className="mt-1 text-sm text-chrome">
                      Strongest findings first. Each item names the creditor, the account, the problem in plain
                      words, and what is being asked for.
                    </p>
                    <ul className="mt-3 space-y-2">
                      {group.items.map((item) => (
                        <PlanItemCard key={item.findingId} item={item} tracking={trackingByFinding.get(item.findingId)} />
                      ))}
                    </ul>
                  </div>
                ))}
              </>
            )}
            {plan.needsConfirmationCount > 0 && sessionId && (
              <p className="mt-4 text-sm">
                {plan.needsConfirmationCount} item(s) are waiting on your answer.{" "}
                <a href={`/documents?session=${encodeURIComponent(sessionId)}`} className="underline">
                  Answer them on the documents page
                </a>{" "}
                — they join round 1 as soon as you confirm them.
              </p>
            )}
          </section>

          <section className="mt-6 rounded-[28px] glass-panel p-4">
            <h2 className="text-xl font-semibold">Step 3 — Round 2 and beyond: after the bureaus answer</h2>
            <p className="mt-2 text-sm text-chrome">
              Round 1 letters carry a response deadline of 30 days from the bureau&apos;s receipt (45 days in
              the cases the education section below names). When an answer arrives, the{" "}
              <a href={`/documents?session=${encodeURIComponent(sessionId ?? "")}`} className="underline">
                tracking log on your documents page
              </a>{" "}
              records it, and the next move depends on the outcome:
            </p>
            {plan.v2 ? (
              <div className="mt-4">
                <h3 className="font-semibold">Dispute sequence (Forensic Auditor v2.0)</h3>
                <ul className="mt-2 space-y-2 text-sm">
                  {plan.v2.sequence.map((s) => (
                    <li key={s.track}>
                      <strong>{s.when} — {s.track}:</strong> {s.action}
                      <span className="block text-xs text-chrome">{s.items.length > 0 ? s.items.join("; ") : "No items on this track."}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {ROUND_TWO_OUTCOMES.map((outcome) => (
              <div key={outcome.outcome} className="mt-4">
                <h3 className="font-semibold">{outcome.title}</h3>
                <p className="mt-1 text-sm">{outcome.intro}</p>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
                  {outcome.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            ))}
          </section>

          <section className="mt-6 rounded-[28px] glass-panel p-4">
            <h2 className="text-xl font-semibold">Inquiries</h2>
            {plan.inquiries.length === 0 ? (
              <p className="mt-2 text-sm">No inquiries on the reports that were read.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {plan.inquiries.map((inq) => (
                  <li key={`${inq.bureau}-${inq.company}-${inq.date}`} className="rounded-[28px] glass-panel p-3">
                    <p className="font-semibold">
                      {inq.company} · {inq.date} · {inq.type} · {inq.bureau}
                    </p>
                    <p className="mt-1 text-sm">{inq.reason}</p>
                    <p className="mt-1 text-xs text-chrome">
                      {inq.disputable
                        ? inq.needsAnswer
                          ? "Disputable — but it needs your confirmation first."
                          : "Disputable — included in round 1."
                        : inq.needsAnswer
                          ? "Not disputed yet — answer whether you authorized it on the documents page."
                          : "Not disputable."}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-chrome">
              Only unauthorized or unrecognized hard inquiries are disputable. A legitimate hard inquiry stays
              on the report for two years and is not removed by disputing it.
            </p>
          </section>

          <section className="mt-6 rounded-[28px] glass-panel p-4">
            <h2 className="text-xl font-semibold">Public records</h2>
            {plan.publicRecords.length === 0 ? (
              <p className="mt-2 text-sm">No public records on the reports that were read.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {plan.publicRecords.map((rec) => (
                  <li key={`${rec.bureau}-${rec.kind}-${rec.filedDate ?? "unknown"}`} className="rounded-[28px] glass-panel p-3">
                    <p className="font-semibold">
                      {rec.kind}
                      {rec.filedDate ? ` · filed ${rec.filedDate}` : ""}
                      {rec.status ? ` · ${rec.status}` : ""} · {rec.bureau}
                    </p>
                    <p className="mt-1 text-sm">{rec.reason}</p>
                    <p className="mt-1 text-xs text-chrome">
                      {rec.disputable
                        ? `Disputable — asking for ${rec.remedy ?? "review"}.`
                        : "Not disputable."}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-chrome">
              Bankruptcy generally reports for 10 years and most other public records for 7 years under 15
              U.S.C. § 1681c. An item past its reporting period by the report&apos;s own dates is disputed for
              deletion; a current, accurate record is not disputed at all.
            </p>
          </section>

          <section className="mt-6 rounded-[28px] glass-panel p-4">
            <h2 className="text-xl font-semibold">How the process works</h2>
            <ol className="mt-3 space-y-4">
              {PROCESS_STEPS.map((step) => (
                <li key={step.title}>
                  <p className="font-semibold">{step.title}</p>
                  <p className="mt-1 text-sm">{step.body}</p>
                  {step.citationText && (
                    <p className="mt-1 text-xs text-chrome">{step.citationText}</p>
                  )}
                </li>
              ))}
            </ol>
            <p className="mt-4 text-xs text-chrome">{EDUCATION_DISCLAIMER}</p>
          </section>

          <section className="mt-6 rounded-[28px] glass-panel p-4">
            <h2 className="text-xl font-semibold">What your credit costs you</h2>
            <p className="mt-2 text-sm">
              The same loan costs more at a higher rate. Change any number below — the math updates
              immediately. {ILLUSTRATION_LABEL}
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                Loan type
                <select
                  value={loanType}
                  onChange={(e) => {
                    const preset = LOAN_PRESETS[e.target.value as LoanType];
                    setLoanType(preset.type);
                    setPrincipal(preset.principalCents / 100);
                    setMonths(preset.months);
                    setGoodApr(preset.goodAprPct);
                    setWeakApr(preset.weakAprPct);
                  }}
                  className="mt-1 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                >
                  {(Object.keys(LOAN_PRESETS) as LoanType[]).map((t) => (
                    <option key={t} value={t}>
                      {LOAN_PRESETS[t].label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-sm">
                Loan amount ($)
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={principal}
                  onChange={(e) => setPrincipal(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-1 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                />
              </label>
              <label className="text-sm">
                Term (months)
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={months}
                  onChange={(e) => setMonths(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                  className="mt-1 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                />
              </label>
              <label className="text-sm">
                Illustrative good-credit rate (% APR)
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  value={goodApr}
                  onChange={(e) => setGoodApr(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-1 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                />
              </label>
              <label className="text-sm">
                Illustrative weak-credit rate (% APR)
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  value={weakApr}
                  onChange={(e) => setWeakApr(Math.max(0, Number(e.target.value) || 0))}
                  className="mt-1 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                />
              </label>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-[28px] glass-panel p-3">
                <p className="text-xs text-chrome">At {goodApr}% APR</p>
                <p className="mt-1 text-lg font-semibold">{formatDollarsExact(comparison.good.monthlyCents)}/mo</p>
                <p className="text-sm">{formatDollars(comparison.good.totalInterestCents)} total interest</p>
              </div>
              <div className="rounded-[28px] glass-panel p-3">
                <p className="text-xs text-chrome">At {weakApr}% APR</p>
                <p className="mt-1 text-lg font-semibold">{formatDollarsExact(comparison.weak.monthlyCents)}/mo</p>
                <p className="text-sm">{formatDollars(comparison.weak.totalInterestCents)} total interest</p>
              </div>
              <div className="rounded-[28px] border border-neon/40 bg-neon/10 p-3">
                <p className="text-xs text-chrome">The difference</p>
                <p className="mt-1 text-lg font-semibold">{formatDollars(comparison.extraInterestCents)} more interest</p>
                <p className="text-sm">{formatDollarsExact(comparison.extraMonthlyCents)} more every month</p>
              </div>
            </div>
            <div className="mt-4">
              <CostOfCreditChart
                comparison={comparison}
                goodAprPct={goodApr}
                weakAprPct={weakApr}
                principalCents={Math.round(principal * 100)}
                months={months}
              />
            </div>
            <p className="mt-3 text-xs text-chrome">{ILLUSTRATION_LABEL}</p>
            <ul className="mt-4 space-y-1 text-sm">
              {COST_OF_CREDIT_NOTES.map((note) => (
                <li key={note}>• {note}</li>
              ))}
            </ul>
          </section>

          {sessionId && (
            <section className="mt-6 flex flex-wrap gap-3">
              <a
                href={`/documents?session=${encodeURIComponent(sessionId)}`}
                className="rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white"
              >
                Review and sign letters
              </a>
              <a href="/command-center" className="rounded-[28px] border border-white/25 px-4 py-2">
                Track responses
              </a>
            </section>
          )}
        </>
      )}
    </main>
  );
}
