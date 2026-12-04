"use client";

import { useState } from "react";
import { disputeDates, formatLongDate, parseIsoDate, type DisputeWindow } from "./deadlines";

/**
 * Dispute deadline calculator for /learn/dispute-deadline-calculator.
 * Date arithmetic only; it shows the dates the statute sets, not an
 * outcome.
 */
export default function DeadlineCalculator() {
  const [received, setReceived] = useState("");
  const [period, setPeriod] = useState<DisputeWindow>(30);
  const valid = parseIsoDate(received) !== null;
  const dates = valid ? disputeDates(received, period) : null;

  const rows = dates
    ? [
        { label: "Bureau must notify the furnisher", date: dates.furnisherNotice, cite: "5 business days, § 1681i(a)(2)" },
        { label: "Latest notice if it calls the dispute frivolous", date: dates.frivolousNotice, cite: "5 business days, § 1681i(a)(3)" },
        { label: `Reinvestigation must be finished`, date: dates.investigationDue, cite: period === 30 ? "30 days, § 1681i(a)(1)(A)" : "45 days, § 1681j(a)(3)" },
        ...(dates.extendedDue
          ? [{ label: "Latest date if you sent more information during the 30 days", date: dates.extendedDue, cite: "up to 15 more days, § 1681i(a)(1)(B)" }]
          : []),
        { label: "Latest date for your written results", date: dates.resultsDue, cite: "5 business days after the reinvestigation ends, § 1681i(a)(6)(A)" },
      ]
    : [];

  return (
    <div className="mt-6 rounded-[32px] border border-white/25 glass-panel p-6">
      <h2 className="text-xl font-semibold">{"Work out your dates"}</h2>
      <label className="mt-4 block text-sm font-medium" htmlFor="dispute-received">
        {"Date the bureau received your dispute"}
      </label>
      <input
        id="dispute-received"
        type="date"
        value={received}
        onChange={(e) => setReceived(e.target.value)}
        className="mt-2 rounded-lg border border-white/25 bg-transparent p-2"
      />
      <fieldset className="mt-4">
        <legend className="text-sm font-medium">{"Which period applies?"}</legend>
        <label className="mt-2 flex items-start gap-2 text-sm">
          <input type="radio" name="window" checked={period === 30} onChange={() => setPeriod(30)} />
          <span>{"30 days: a standard dispute"}</span>
        </label>
        <label className="mt-2 flex items-start gap-2 text-sm">
          <input type="radio" name="window" checked={period === 45} onChange={() => setPeriod(45)} />
          <span>{"45 days: disputed after receiving your free annual report"}</span>
        </label>
      </fieldset>
      {dates ? (
        <dl className="mt-6 space-y-3" aria-live="polite">
          {rows.map((r) => (
            <div key={r.label} className="rounded-[20px] border border-white/20 p-3">
              <dt className="text-sm text-chrome">{r.label}</dt>
              <dd className="text-lg font-semibold">
                <time dateTime={r.date}>{formatLongDate(r.date)}</time>
              </dd>
              <dd className="text-xs text-chrome">{r.cite}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-6 text-sm text-chrome">{"Pick a date to see each deadline."}</p>
      )}
    </div>
  );
}
