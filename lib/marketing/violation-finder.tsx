"use client";

import { useState } from "react";
import Link from "next/link";
import {
  FINDER_ACCOUNT_TYPES,
  FINDER_DISCLAIMER,
  finderChecks,
  type FinderAccountType,
} from "./content";

/**
 * Violation Finder — EDUCATIONAL ONLY.
 *
 * Shows the kinds of inconsistencies an enforcement-focused audit looks
 * for, by account type. It never claims violations exist in a real
 * report and never shows simulated scan results: there is no
 * "your report" input, no finding count, and no result. Its only
 * outcome is the disclaimer below plus a CTA to the free scan, where
 * the real audit engine runs after upload (I.16: no simulated results).
 */
export default function ViolationFinder() {
  const [type, setType] = useState<FinderAccountType>("collection");
  const checks = finderChecks(type);
  return (
    <div className="rounded-[28px] glass-panel p-6">
      <h3 className="text-xl font-semibold">Try the Violation Finder — see what hides in plain sight</h3>
      <p className="mt-2 text-sm text-chrome">
        Choose an account type. Review the kinds of inconsistencies an
        enforcement-focused audit looks for.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {FINDER_ACCOUNT_TYPES.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setType(item.id)}
            aria-pressed={type === item.id}
            className={
              type === item.id
                ? "rounded-[28px] glass-btn-primary px-4 py-2 text-sm font-semibold text-white"
                : "rounded-[28px] border border-chrome px-4 py-2 text-sm text-chrome"
            }
          >
            {item.label}
          </button>
        ))}
      </div>
      <p className="mt-4 text-sm font-medium">What it checks — {checks.length} check {checks.length === 1 ? "type" : "types"}</p>
      <ul className="mt-3 space-y-4">
        {checks.map((check) => (
          <li key={check.title} className="rounded-[28px] border glass-panel p-4">
            <p className="font-semibold">
              {check.title}{" "}
              <span className="ml-2 rounded-[28px] glass-panel px-2 py-0.5 text-xs text-neon">
                {check.severity}
              </span>
            </p>
            <p className="mt-1 text-sm text-chrome">{check.description}</p>
            <p className="mt-1 text-xs text-chrome">{check.citation}</p>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-sm text-chrome">{FINDER_DISCLAIMER}</p>
      <p className="mt-4">
        <Link href="/onboarding" className="font-semibold text-neon underline">
          Run the free scan to see findings for your own report →
        </Link>
      </p>
    </div>
  );
}
