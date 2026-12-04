/**
 * Marketing infographics — pure SVG/CSS, no images, no external
 * assets. Every figure is a verified fact from the repo:
 *
 * - Bureau names: the three nationwide bureaus (Experian, Equifax,
 *   TransUnion) — the live site and every report flow.
 * - "12 violation types reviewed": lib/marketing/content.ts
 *   VIOLATION_TYPES has 12 entries.
 * - Plan figures ($0 scan, MyFreeScoreNow plan from $49.99/mo, automatic
 *   re-pull each round): the Clarity Credit Pros deal (2026-12-04).
 * - Cost chart: lib/game-plan/cost-of-credit.ts — the default example
 *   is $20,000 over 60 months at 7% ≈ $396.02/mo vs 18% ≈ $507.87/mo,
 *   $6,711 more interest. The chart takes a LoanComparison computed by
 *   compareLoanCosts — it never duplicates the loan math.
 * - Dispute process: lib/game-plan/education.ts PROCESS_STEPS — the
 *   same 7 steps, same plain-words copy, same verified citations.
 * - Bureau comparison rows: the sections the extractor reads from
 *   each bureau's report (lib/audit/extract-model.ts ReportContent:
 *   personalInfo, addresses, employers, accounts, publicRecords,
 *   inquiries). §6.8: a cross-bureau mismatch is an investigative
 *   lead only, never a confirmed violation on its own
 *   (lib/audit/comparison.ts).
 * - Forensic breakdown: Master Prompt Part III §6.1–§6.8 as
 *   implemented in lib/audit/checks.ts / comparison.ts, in plain
 *   words. §6.7 is the finding-tag step (missing / format / logic /
 *   dependency / hierarchy / cross-bureau / temporal).
 *
 * Nothing here promises a deletion, a score change, or any outcome.
 * No invented statistics, success rates, or timelines.
 */

// Explicit React import: vitest transforms this file's JSX with the
// classic runtime (React.createElement), so the binding must exist.
import React from "react";
import {
  compareLoanCosts,
  formatDollars,
  formatDollarsExact,
  ILLUSTRATION_LABEL,
  LOAN_PRESETS,
  type LoanComparison,
} from "@/lib/game-plan/cost-of-credit";
import { PROCESS_STEPS } from "@/lib/game-plan/education";

const BUREAUS = ["Experian", "Equifax", "TransUnion"] as const;

/** Theme hex values (tailwind.config.js) for inline SVG fills. */
const NEON = "#FF3CAC";
const NEON_SOFT = "#ff5c96";
const CHROME = "#d5d9e2";
const PANEL_BRIGHT = "#1E1E28";

/** Small decorative shield-check icon (aria-hidden). */
function ShieldCheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke={NEON_SOFT} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5l-8-3Z" />
      <path d="m8.5 12 2.5 2.5 4.5-5" />
    </svg>
  );
}

/** Small decorative check icon (aria-hidden). */
function CheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke={NEON_SOFT} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="m4 12.5 5 5L20 6.5" />
    </svg>
  );
}

/** Three-bureau strip: the report is checked against all three. */
export function BureauStrip() {
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-3" role="list" aria-label="The three credit bureaus">
        {BUREAUS.map((name) => (
          <div
            key={name}
            role="listitem"
            className="rounded-[28px] border border-white/25 glass-panel p-4 text-center shadow-glowSm"
          >
            <span className="flex justify-center">
              <ShieldCheckIcon />
            </span>
            <p className="mt-2 text-2xl font-bold tracking-tight">{name}</p>
            <p className="mt-1 text-sm text-chrome">Checked against your report</p>
          </div>
        ))}
      </div>
      <p className="mt-3 text-center text-sm text-chrome">
        One audit runs the same checks on all three — then compares them field by field (§6.8).
      </p>
    </div>
  );
}

const PROCESS_STEPS_MARKETING = [
  {
    n: "1",
    title: "Upload your report",
    text: "One merged file with all three bureaus, or three separate files — your choice. PDF or image, up to 25 MB.",
    icon: "upload",
  },
  {
    n: "2",
    title: "Review what we find",
    text: "Metro 2 and FCRA findings, listed per account. You read every finding and approve every letter — nothing is sent for you.",
    icon: "review",
  },
  {
    n: "3",
    title: "Send and track",
    text: "Letters go by certified mail with tracking, or first class. Responses are logged and deadlines are tracked from the receipt date.",
    icon: "send",
  },
] as const;

function StepIcon({ kind }: { kind: string }) {
  const common = "h-5 w-5";
  if (kind === "upload") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={common} fill="none" stroke={NEON_SOFT} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 16V4m0 0 4 4m-4-4-4 4" />
        <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
      </svg>
    );
  }
  if (kind === "review") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24" className={common} fill="none" stroke={NEON_SOFT} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={common} fill="none" stroke={NEON_SOFT} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  );
}

/** Process infographic: upload → review → send & track. */
export function ProcessGraphic() {
  return (
    <ol className="grid gap-4 md:grid-cols-3" aria-label="How it works">
      {PROCESS_STEPS_MARKETING.map((step, i) => (
        <li key={step.n} className="relative rounded-[32px] border border-white/25 glass-panel p-6">
          <span className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full glass-btn-primary text-lg font-bold text-white shadow-glow">
              {step.n}
            </span>
            <StepIcon kind={step.icon} />
          </span>
          {i < PROCESS_STEPS_MARKETING.length - 1 && (
            <span aria-hidden className="absolute right-4 top-10 hidden text-2xl text-neon md:block">
              →
            </span>
          )}
          <h3 className="mt-4 text-lg font-semibold">{step.title}</h3>
          <p className="mt-2 text-sm text-chrome">{step.text}</p>
        </li>
      ))}
    </ol>
  );
}

const TRIAL_DAYS = [
  { day: "Today", label: "$0", text: "Start your free scan. No charge, no card." },
  { day: "Enroll", label: "$49.99/mo", text: "Get a MyFreeScoreNow plan and link it — reports import." },
  { day: "Each round", label: "Re-pull", text: "Fresh three-bureau reports before every new round." },
] as const;

/** Plan timeline: free scan today → enroll + link → re-pull each round, with a progress rail. */
export function TrialTimeline() {
  return (
    <div>
      <svg
        aria-hidden="true"
        viewBox="0 0 640 44"
        className="mb-4 h-auto w-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <line x1="32" y1="12" x2="608" y2="12" stroke={NEON} strokeWidth="3" strokeOpacity="0.35" />
        <circle cx="32" cy="12" r="7" fill={NEON} />
        <circle cx="320" cy="12" r="7" fill={NEON_SOFT} />
        <circle cx="608" cy="12" r="7" fill={NEON} />
        <text x="32" y="38" textAnchor="middle" fill={CHROME} fontSize="13">Today</text>
        <text x="320" y="38" textAnchor="middle" fill={CHROME} fontSize="13">Enroll</text>
        <text x="608" y="38" textAnchor="middle" fill={CHROME} fontSize="13">Each round</text>
      </svg>
      <ol className="grid gap-4 sm:grid-cols-3" aria-label="Plan timeline">
        {TRIAL_DAYS.map((item, i) => (
          <li key={item.day} className="relative rounded-[32px] border border-white/25 glass-panel p-5">
            <p className="text-sm font-semibold tracking-widest text-neon">{item.day.toUpperCase()}</p>
            <p className="mt-1 text-2xl font-bold">{item.label}</p>
            <p className="mt-2 text-sm text-chrome">{item.text}</p>
            {i < TRIAL_DAYS.length - 1 && (
              <span aria-hidden className="absolute right-4 top-5 hidden text-2xl text-neon sm:block">
                →
              </span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Small inline stat strip for the hero: 3 bureaus, 12 violation types, $0 to start. */
export function HeroStats() {
  const stats = [
    { value: "3", label: "bureaus checked" },
    { value: "12", label: "violation types reviewed" },
    { value: "$0", label: "to start your free scan" },
  ] as const;
  return (
    <dl className="mt-8 grid max-w-lg grid-cols-3 gap-3">
      {stats.map((s) => (
        <div key={s.label} className="glass-float rounded-[28px] border border-white/25 glass-panel px-3 py-4 text-center">
          <dt className="sr-only">{s.label}</dt>
          <dd className="flex justify-center">
            <ShieldCheckIcon />
          </dd>
          <dd className="mt-1 text-2xl font-bold text-neon">{s.value}</dd>
          <dd className="mt-1 text-xs text-chrome">{s.label}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface CostChartProps {
  /** Computed by compareLoanCosts — the chart never does loan math. */
  comparison: LoanComparison;
  goodAprPct: number;
  weakAprPct: number;
  principalCents: number;
  months: number;
}

const CHART_W = 640;
const CHART_H = 300;
const PANEL_A_X = 24;
const PANEL_B_X = 328;
const BAR_MAX_W = 190;
const BAR_H = 26;

/**
 * Cost-of-credit bar chart — monthly payment and total interest,
 * good rate vs weak rate, bars to scale within each pair.
 *
 * The figures come from the LoanComparison prop (compareLoanCosts).
 * Default example: $20,000 over 60 months at 7% ≈ $396.02/mo vs
 * 18% ≈ $507.87/mo — $6,711 more interest.
 */
export function CostOfCreditChart({ comparison, goodAprPct, weakAprPct, principalCents, months }: CostChartProps) {
  const monthlyMax = Math.max(comparison.good.monthlyCents, comparison.weak.monthlyCents, 1);
  const interestMax = Math.max(comparison.good.totalInterestCents, comparison.weak.totalInterestCents, 1);
  const monthlyGoodW = Math.round((comparison.good.monthlyCents / monthlyMax) * BAR_MAX_W);
  const monthlyWeakW = Math.round((comparison.weak.monthlyCents / monthlyMax) * BAR_MAX_W);
  const interestGoodW = Math.round((comparison.good.totalInterestCents / interestMax) * BAR_MAX_W);
  const interestWeakW = Math.round((comparison.weak.totalInterestCents / interestMax) * BAR_MAX_W);
  const loanLabel = `${formatDollars(principalCents)} over ${months} months`;

  const ariaLabel =
    `Cost of credit, ${loanLabel}. At ${goodAprPct}% APR the monthly payment is ` +
    `${formatDollarsExact(comparison.good.monthlyCents)} and total interest is ` +
    `${formatDollars(comparison.good.totalInterestCents)}. At ${weakAprPct}% APR the monthly payment is ` +
    `${formatDollarsExact(comparison.weak.monthlyCents)} and total interest is ` +
    `${formatDollars(comparison.weak.totalInterestCents)}. That is ` +
    `${formatDollars(comparison.extraInterestCents)} more interest, ` +
    `${formatDollarsExact(comparison.extraMonthlyCents)} more every month.`;

  function barPair(
    panelX: number,
    heading: string,
    goodW: number,
    weakW: number,
    goodValue: string,
    weakValue: string,
    goodKey: string,
    weakKey: string,
  ) {
    return (
      <g>
        <text x={panelX} y="26" fill={CHROME} fontSize="15" fontWeight="700">
          {heading}
        </text>
        {[0, 0.5, 1].map((f) => (
          <line
            key={f}
            x1={panelX + f * BAR_MAX_W}
            y1="40"
            x2={panelX + f * BAR_MAX_W}
            y2="152"
            stroke="#ffffff"
            strokeOpacity="0.08"
            strokeWidth="1"
          />
        ))}
        <text x={panelX} y="56" fill={CHROME} fillOpacity="0.75" fontSize="13">
          At {goodAprPct}% APR
        </text>
        <rect x={panelX} y="64" width={goodW} height={BAR_H} rx="4" fill={CHROME} data-bar={goodKey} />
        <text x={panelX + goodW + 8} y="82" fill={CHROME} fontSize="15" fontWeight="700">
          {goodValue}
        </text>
        <text x={panelX} y="112" fill={CHROME} fillOpacity="0.75" fontSize="13">
          At {weakAprPct}% APR
        </text>
        <rect x={panelX} y="120" width={weakW} height={BAR_H} rx="4" fill={NEON} data-bar={weakKey} />
        <text x={panelX + weakW + 8} y="138" fill={CHROME} fontSize="15" fontWeight="700">
          {weakValue}
        </text>
      </g>
    );
  }

  return (
    <figure className="rounded-[32px] border border-white/25 glass-panel p-4 sm:p-6">
      <figcaption className="text-sm font-semibold tracking-wide text-chrome">
        What the same loan costs at two rates — {loanLabel}
      </figcaption>
      <svg
        role="img"
        aria-label={ariaLabel}
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        className="mt-4 h-auto w-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <title>{ariaLabel}</title>
        {barPair(
          PANEL_A_X,
          "Monthly payment",
          monthlyGoodW,
          monthlyWeakW,
          formatDollarsExact(comparison.good.monthlyCents),
          formatDollarsExact(comparison.weak.monthlyCents),
          "good-monthly",
          "weak-monthly",
        )}
        {barPair(
          PANEL_B_X,
          "Total interest",
          interestGoodW,
          interestWeakW,
          formatDollars(comparison.good.totalInterestCents),
          formatDollars(comparison.weak.totalInterestCents),
          "good-interest",
          "weak-interest",
        )}
        <line x1="320" y1="20" x2="320" y2="152" stroke="#ffffff" strokeOpacity="0.1" strokeWidth="1" />
        <rect x="24" y="176" width="592" height="64" rx="12" fill={PANEL_BRIGHT} stroke={NEON} strokeOpacity="0.4" />
        <text x="44" y="202" fill={CHROME} fillOpacity="0.75" fontSize="13">
          The difference
        </text>
        <text x="44" y="226" fill={CHROME} fontSize="17" fontWeight="700">
          {formatDollars(comparison.extraInterestCents)} more interest ·{" "}
          {formatDollarsExact(comparison.extraMonthlyCents)} more every month
        </text>
        <text x="44" y="266" fill={CHROME} fillOpacity="0.75" fontSize="13">
          The weak rate is shown in pink. Same loan, same term — only the rate changes.
        </text>
      </svg>
      <p className="mt-3 text-xs text-chrome">{ILLUSTRATION_LABEL}</p>
    </figure>
  );
}

/**
 * The dispute process, step by step — the same 7 steps, same
 * plain-words copy, same verified citations as the game-plan
 * education section (lib/game-plan/education.ts PROCESS_STEPS).
 */
export function DisputeProcessTimeline() {
  return (
    <ol className="relative" aria-label="The dispute process, step by step">
      <span aria-hidden className="absolute bottom-2 left-[19px] top-2 w-px bg-neon/30" />
      {PROCESS_STEPS.map((step, i) => (
        <li key={step.title} className="relative flex gap-4 pb-6 last:pb-0">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full glass-btn-primary text-base font-bold text-white shadow-glow">
            {i + 1}
          </span>
          <div className="rounded-[32px] border border-white/25 glass-panel p-5">
            <h3 className="text-lg font-semibold">{step.title}</h3>
            <p className="mt-2 text-sm text-chrome">{step.body}</p>
            {step.citationText && (
              <p className="mt-2 inline-block rounded-[28px] border border-neon/40 bg-neon/10 px-2 py-1 text-xs font-semibold text-neonSoft">
                {step.citationText}
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Sections the audit reads from each bureau's report. */
const BUREAU_REPORT_SECTIONS = [
  "Identity & addresses",
  "Employment history",
  "Accounts & balances",
  "Inquiries",
  "Public records",
] as const;

/**
 * Bureau comparison — one audit runs the same checks on all three
 * reports, then §6.8 compares the same field across bureaus. A
 * mismatch is an investigative lead, never a confirmed violation
 * on its own.
 */
export function BureauComparison() {
  return (
    <div>
      <div className="grid gap-3 md:grid-cols-3" role="list" aria-label="The three credit bureaus compared">
        {BUREAUS.map((name) => (
          <div
            key={name}
            role="listitem"
            className="rounded-[32px] border border-white/25 glass-panel p-5 shadow-glowSm"
          >
            <span className="flex items-center gap-2">
              <ShieldCheckIcon />
              <p className="text-xl font-bold tracking-tight">{name}</p>
            </span>
            <p className="mt-3 text-xs font-semibold tracking-widest text-neon">
              WHAT THE AUDIT READS
            </p>
            <ul className="mt-2 space-y-1.5 text-sm text-chrome">
              {BUREAU_REPORT_SECTIONS.map((section) => (
                <li key={section} className="flex items-center gap-2">
                  <CheckIcon />
                  {section}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="mt-4 rounded-[32px] border border-neon/40 bg-neon/10 p-5">
        <p className="font-semibold">One audit, three reports — then they are compared</p>
        <p className="mt-2 text-sm text-chrome">
          The same checks run on each bureau&apos;s report. Then §6.8 cross-bureau comparison checks the same
          field across all three: a balance, a status, or a date that differs between bureaus is an
          investigative lead — never a confirmed violation on its own.
        </p>
      </div>
    </div>
  );
}

const FORENSIC_AREAS = [
  {
    section: "§6.1",
    title: "Personal information",
    text: "Names, addresses, dates of birth — a wrong identity section can mean a mixed file.",
  },
  {
    section: "§6.2",
    title: "Account data integrity",
    text: "Status against payment history, balance against past-due amount — two fields that can't both be right.",
  },
  {
    section: "§6.3",
    title: "Re-aging & obsolescence",
    text: "Delinquency dates moved later, and items past their reporting period.",
  },
  {
    section: "§6.4",
    title: "Duplicate tradelines",
    text: "One obligation showing as two accounts after a transfer, sale, or servicing change.",
  },
  {
    section: "§6.5",
    title: "Inquiries",
    text: "Hard or soft — and whether the inquiry had a permissible purpose.",
  },
  {
    section: "§6.6",
    title: "Public records",
    text: "Bankruptcy, judgments, liens — and whether the reporting period has run out.",
  },
  {
    section: "§6.7",
    title: "Tagged by kind",
    text: "Every finding is tagged: missing, wrong format, contradiction, or timing problem.",
  },
  {
    section: "§6.8",
    title: "Cross-bureau comparison",
    text: "The same field, checked across all three bureaus — a mismatch is an investigative lead.",
  },
] as const;

/**
 * Forensic breakdown — what the audit checks, §6.1–§6.8 in plain
 * words. Each account is also mapped to the Metro 2® format, the
 * standard furnishers report in, so formatting errors surface too.
 */
export function ForensicBreakdown() {
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" role="list" aria-label="What the audit checks">
        {FORENSIC_AREAS.map((area) => (
          <div
            key={area.section}
            role="listitem"
            className="rounded-[32px] border border-white/25 glass-panel p-5"
          >
            <p className="text-sm font-bold tracking-widest text-neon">{area.section}</p>
            <h3 className="mt-2 text-base font-semibold">{area.title}</h3>
            <p className="mt-1 text-sm text-chrome">{area.text}</p>
          </div>
        ))}
      </div>
      <p className="mt-4 text-sm text-chrome">
        Each account is also mapped to the Metro 2® format — the standard furnishers report in — so formatting
        errors surface too. Every finding is a lead until the audit classifies it; nothing is called a
        violation until it meets the standard.
      </p>
    </div>
  );
}

/** The default chart inputs — the car-loan example from the
 *  spokesperson scripts, taken from LOAN_PRESETS, never restated. */
export function defaultCostComparison() {
  const preset = LOAN_PRESETS.auto;
  return {
    comparison: compareLoanCosts({
      principalCents: preset.principalCents,
      months: preset.months,
      goodAprPct: preset.goodAprPct,
      weakAprPct: preset.weakAprPct,
    }),
    principalCents: preset.principalCents,
    months: preset.months,
    goodAprPct: preset.goodAprPct,
    weakAprPct: preset.weakAprPct,
  };
}
