"use client";

/**
 * Two signup-page modules: the readiness check and the rate-cost
 * calculator (used by app/onboarding/experience/Experience.tsx).
 *
 * Word track follows the credit-repair conversion playbook: identity
 * reframing (you are enforcing rights, not "fixing bad credit"), enemy
 * framing (inaccurate furnisher and bureau reporting), loss anchoring
 * (a plain-math cost calculator, never a promised result), legal
 * fluency (real statutes and clocks), low activation energy (one-tap
 * questions, form always one tap away) and a deliberate peak (the
 * personalised plan). Nothing here promises a deletion, a score or an
 * outcome; every sample is labelled.
 */
import { useEffect, useMemo, useState } from "react";
import { track } from "@/lib/analytics/posthog";
import { StartScan } from "./ctas";

function Cta({ from, children }: { from: string; children?: React.ReactNode }) {
  return <StartScan from={from} label={children ?? "Start your free scan"} />;
}

/* ── 1. Readiness check: three taps → a personal plan ──────────── */
type Issue = "collections" | "lates" | "chargeoffs" | "inquiries" | "unsure";
type Goal = "home" | "car" | "rent" | "rates" | "peace";
type Looked = "yes" | "no" | "unsure";

const ISSUES: { id: Issue; label: string }[] = [
  { id: "collections", label: "Collections" },
  { id: "lates", label: "Late payments" },
  { id: "chargeoffs", label: "Charge-offs" },
  { id: "inquiries", label: "Inquiries I don't recognize" },
  { id: "unsure", label: "Not sure yet" },
];
const GOALS: { id: Goal; label: string }[] = [
  { id: "home", label: "Buying a home" },
  { id: "car", label: "Financing a car" },
  { id: "rent", label: "Getting approved to rent" },
  { id: "rates", label: "Lower rates on everything" },
  { id: "peace", label: "Knowing my file is right" },
];
const LOOKED: { id: Looked; label: string }[] = [
  { id: "no", label: "No" },
  { id: "unsure", label: "Not sure" },
  { id: "yes", label: "Yes, all three" },
];

const ISSUE_PLAN: Record<Issue, { focus: string; law: string; check: string }> = {
  collections: {
    focus: "Collection accounts",
    law: "15 U.S.C. § 1681c(a)(4) · § 1681s-2(a)(5)",
    check: "The date of first delinquency on every bureau. A later date than the original account shows can keep a collection on your file past its seven-year limit.",
  },
  lates: {
    focus: "Late payment marks",
    law: "15 U.S.C. § 1681s-2(a)(1) · § 1681e(b)",
    check: "The 24-month payment grid, month by month, across all three bureaus. A late shown on one bureau and current on the others is a direct question to ask.",
  },
  chargeoffs: {
    focus: "Charged-off accounts",
    law: "15 U.S.C. § 1681s-2(a)(1) · § 1681e(b)",
    check: "Balance and status after a sale or transfer. A sold account still reporting a balance to the original creditor can count the same debt twice.",
  },
  inquiries: {
    focus: "Hard inquiries",
    law: "15 U.S.C. § 1681b(a)",
    check: "Every hard inquiry against an application you actually made. A pull without a permissible purpose is one you can question.",
  },
  unsure: {
    focus: "Every account, field by field",
    law: "15 U.S.C. § 1681e(b) · § 1681i(a)",
    check: "Status, balances, dates and payment history on all three reports — the audit flags what doesn't line up so you don't have to know where to look.",
  },
};
const GOAL_LINE: Record<Goal, string> = {
  home: "A mortgage underwriter reads all three reports. Every inaccurate line is read too.",
  car: "Auto lenders price the loan off what's reported — accurate or not.",
  rent: "Landlords and screening companies see the same file you're about to audit.",
  rates: "Cards, loans and insurance are priced from what's reported about you.",
  peace: "You'll know exactly what's being reported — and what doesn't line up.",
};

export function ReadinessCheck() {
  const [issue, setIssue] = useState<Issue | null>(null);
  const [looked, setLooked] = useState<Looked | null>(null);
  const [goal, setGoal] = useState<Goal | null>(null);
  const step = issue === null ? 0 : looked === null ? 1 : goal === null ? 2 : 3;

  useEffect(() => {
    if (step === 3) track("onboarding_readiness_done", { issue: issue!, looked: looked!, goal: goal! });
  }, [step, issue, looked, goal]);

  const reset = () => {
    setIssue(null);
    setLooked(null);
    setGoal(null);
  };

  return (
    <div className="ob-card ob-check" aria-live="polite">
      <div className="ob-check__head">
        <p className="ob-kicker">60-second readiness check</p>
        <ol className="ob-dots" aria-label={`Question ${Math.min(step + 1, 3)} of 3`}>
          {[0, 1, 2].map((i) => (
            <li key={i} className={i < step ? "is-done" : i === step ? "is-on" : ""} />
          ))}
        </ol>
      </div>

      {step === 0 && (
        <fieldset className="ob-q" key="q0">
          <legend>What's hurting your credit most right now?</legend>
          <div className="ob-opts">
            {ISSUES.map((o) => (
              <button key={o.id} type="button" className="ob-opt" onClick={() => setIssue(o.id)}>
                {o.label}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {step === 1 && (
        <fieldset className="ob-q" key="q1">
          <legend>Have you compared all three of your reports in the last 30 days?</legend>
          <div className="ob-opts">
            {LOOKED.map((o) => (
              <button key={o.id} type="button" className="ob-opt" onClick={() => setLooked(o.id)}>
                {o.label}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {step === 2 && (
        <fieldset className="ob-q" key="q2">
          <legend>What's riding on your credit?</legend>
          <div className="ob-opts">
            {GOALS.map((o) => (
              <button key={o.id} type="button" className="ob-opt" onClick={() => setGoal(o.id)}>
                {o.label}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {step === 3 && issue && goal && (
        <div className="ob-plan" key="plan">
          <p className="ob-plan__k">Your enforcement plan</p>
          <h3>Start with {ISSUE_PLAN[issue].focus.toLowerCase()}.</h3>
          <dl>
            <div>
              <dt>What the audit checks first</dt>
              <dd>{ISSUE_PLAN[issue].check}</dd>
            </div>
            <div>
              <dt>The law behind it</dt>
              <dd className="ob-law">{ISSUE_PLAN[issue].law}</dd>
            </div>
            <div>
              <dt>Why it matters to you</dt>
              <dd>{GOAL_LINE[goal]}</dd>
            </div>
            {looked !== "yes" && (
              <div>
                <dt>Step one</dt>
                <dd>Pull all three reports free at annualcreditreport.com, then upload them here. Uploading your own reports doesn't touch your score.</dd>
              </div>
            )}
          </dl>
          <div className="ob-plan__actions">
            <Cta from="readiness-plan">Open my file with this plan</Cta>
            <button type="button" className="ob-link" onClick={reset}>
              Start over
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── 3. Cost of inaccurate reporting — plain math, no promises ─── */
function monthlyPayment(principal: number, annualRate: number, months: number): number {
  const r = annualRate / 100 / 12;
  return r === 0 ? principal / months : (principal * r) / (1 - Math.pow(1 + r, -months));
}
const LOANS = {
  mortgage: { label: "Mortgage", amount: 300000, min: 100000, max: 900000, stepAmt: 10000, years: 30, base: 6.5 },
  auto: { label: "Auto loan", amount: 35000, min: 10000, max: 90000, stepAmt: 1000, years: 6, base: 7.5 },
} as const;
type LoanKind = keyof typeof LOANS;

export function CostCalculator() {
  const [kind, setKind] = useState<LoanKind>("mortgage");
  const L = LOANS[kind];
  const [amount, setAmount] = useState<number>(L.amount);
  const [gap, setGap] = useState(1.5);
  useEffect(() => setAmount(LOANS[kind].amount), [kind]);
  const { extraMonthly, extraTotal } = useMemo(() => {
    const n = L.years * 12;
    const a = monthlyPayment(amount, L.base, n);
    const b = monthlyPayment(amount, L.base + gap, n);
    return { extraMonthly: b - a, extraTotal: (b - a) * n };
  }, [amount, gap, L]);
  const usd = (v: number) => v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  return (
    <div className="ob-card ob-calc">
      <p className="ob-kicker">What a higher rate costs</p>
      <h3>The price of a file nobody checked.</h3>
      <div className="ob-tabs" role="tablist" aria-label="Loan type">
        {(Object.keys(LOANS) as LoanKind[]).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={k === kind} className="ob-tab" onClick={() => setKind(k)}>
            {LOANS[k].label}
          </button>
        ))}
      </div>
      <label className="ob-range">
        <span>
          Loan amount <b>{usd(amount)}</b>
        </span>
        <input type="range" min={L.min} max={L.max} step={L.stepAmt} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
      </label>
      <label className="ob-range">
        <span>
          Rate difference <b>{gap.toFixed(2)} points</b>
        </span>
        <input type="range" min={0.25} max={4} step={0.25} value={gap} onChange={(e) => setGap(Number(e.target.value))} />
      </label>
      <div className="ob-calc__out">
        <div>
          <span>Extra per month</span>
          <b>{usd(extraMonthly)}</b>
        </div>
        <div className="is-big">
          <span>Extra over {L.years} years</span>
          <b>{usd(extraTotal)}</b>
        </div>
      </div>
      <p className="ob-fine">
        Plain loan math: a {L.years}-year {L.label.toLowerCase()} at {L.base}% versus {(L.base + gap).toFixed(2)}%. Your rate depends on your whole
        file and the lender — this shows what a rate gap costs, not what any dispute will change.
      </p>
    </div>
  );
}

