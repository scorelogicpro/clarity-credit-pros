"use client";

import { useState } from "react";
import { formatDollars } from "./content";

/**
 * Plan cost calculator — deterministic arithmetic only.
 *
 * The plan is a MyFreeScoreNow membership with four billing options
 * (MFSN partner portal, 2026-12-04). For a chosen number of months the
 * calculator shows what each option costs, billing whole periods only
 * (a quarter is paid in full even if you cancel mid-quarter). It shows
 * plan math, not an outcome: no savings promise, no deletion promise.
 * Mailing is paid by the customer through LetterStream and is not part
 * of the plan price.
 */
const OPTIONS = [
  { id: "monthly", label: "Monthly", months: 1, cents: 4999 },
  { id: "quarterly", label: "Quarterly", months: 3, cents: 13497 },
  { id: "half_yearly", label: "Half-yearly", months: 6, cents: 25495 },
  { id: "annual", label: "Annual", months: 12, cents: 47990 },
] as const;

export function optionCostCents(optionMonths: number, optionCents: number, months: number): number {
  const m = Math.min(24, Math.max(1, Math.floor(months)));
  return Math.ceil(m / optionMonths) * optionCents;
}

export default function PlanCalculator() {
  const [months, setMonths] = useState(6);
  const rows = OPTIONS.map((o) => ({ ...o, total: optionCostCents(o.months, o.cents, months) }));
  const best = Math.min(...rows.map((r) => r.total));
  return (
    <div className="rounded-[32px] border border-white/25 glass-panel p-6 shadow-[0_0_40px_rgba(255,45,120,0.12)]">
      <h3 className="text-xl font-semibold">Plan cost calculator</h3>
      <p className="mt-2 text-sm text-chrome">
        What each MyFreeScoreNow billing option costs over the months you expect to use it. Whole billing periods only.
      </p>
      <label className="mt-4 block text-sm font-medium" htmlFor="calc-months">
        Months on the plan: {months}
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
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {rows.map((r) => (
          <div key={r.id} className={`rounded-[28px] border ${r.total === best ? "border-neon/60" : "border-white/25"} glass-panel p-4`}>
            <p className="font-semibold">{r.label}</p>
            <p className="mt-1 text-sm text-chrome">
              {formatDollars(r.cents)} every {r.months === 1 ? "month" : `${r.months} months`}
            </p>
            <p className={`mt-2 text-2xl font-bold ${r.total === best ? "text-neon" : ""}`}>{formatDollars(r.total)}</p>
            <p className="text-sm text-chrome">
              for {months} {months === 1 ? "month" : "months"}
              {r.total === best ? " · lowest" : ""}
            </p>
          </div>
        ))}
      </div>
      <p className="mt-4 text-sm text-chrome">
        Billed by MyFreeScoreNow. Mail postage is paid by you through LetterStream, with costs shown before you send — it is not in
        the plan price. No hidden fees.
      </p>
    </div>
  );
}
