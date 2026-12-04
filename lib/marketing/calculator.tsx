"use client";

import { useState } from "react";
import {
  MONTHLY_CENTS,
  TRIAL_DAYS,
  formatDollars,
  planTotalCents,
  trialCancelledCents,
} from "./content";

/**
 * Plan cost calculator — deterministic arithmetic only.
 *
 * One paid plan: a 3-day free trial, then $49 per month, no setup fee.
 * It shows plan math, not an outcome: no savings promise, no deletion
 * promise, no interest-rate estimate. Paid enrollment is off (CR-01) —
 * the plan is shown for information and the only CTA is the free scan.
 * Mailing is paid by the customer through LetterStream; those costs
 * are shown before sending and are not part of the plan price.
 */
export default function PlanCalculator() {
  const [months, setMonths] = useState(6);
  const total = planTotalCents("monthly", months);
  const cancelled = trialCancelledCents();
  return (
    <div className="rounded-[32px] border border-white/25 glass-panel p-6 shadow-[0_0_40px_rgba(255,45,120,0.12)]">
      <h3 className="text-xl font-semibold">Plan cost calculator</h3>
      <p className="mt-2 text-sm text-chrome">
        Your first {TRIAL_DAYS} days are free. Then ${MONTHLY_CENTS / 100} per
        month, no setup fee. Cancel before day {TRIAL_DAYS} ends and you pay{" "}
        {formatDollars(cancelled)}.
      </p>
      <label className="mt-4 block text-sm font-medium" htmlFor="calc-months">
        Months after your trial: {months}
      </label>
      <input
        id="calc-months"
        type="range"
        min={1}
        max={24}
        value={months}
        onChange={(e) => setMonths(Number(e.target.value))}
        className="mt-2 w-full accent-neon"
      />
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="rounded-[28px] border border-neon/40 glass-panel p-4">
          <p className="font-semibold">3-day free trial</p>
          <p className="mt-1 text-sm text-chrome">Cancel before day 3 ends</p>
          <p className="mt-2 text-2xl font-bold text-neon">{formatDollars(cancelled)}</p>
          <p className="text-sm text-chrome">no charge at all</p>
        </div>
        <div className="rounded-[28px] border border-white/25 glass-panel p-4">
          <p className="font-semibold">After the trial</p>
          <p className="mt-1 text-sm text-chrome">${MONTHLY_CENTS / 100} per month</p>
          <p className="mt-2 text-2xl font-bold">{formatDollars(total)}</p>
          <p className="text-sm text-chrome">
            over {months} {months === 1 ? "month" : "months"} after the trial
          </p>
        </div>
      </div>
      <p className="mt-4 text-sm text-chrome">
        Mail postage is paid by you through LetterStream, with costs
        shown before you send — it is not in the plan price.
        No hidden fees.
      </p>
    </div>
  );
}
