/**
 * Cost-of-credit education — deterministic loan math, computed in
 * code from inputs the consumer enters or picks.
 *
 * This is a calculator, not a quote and not a promise: it never
 * uses a stored score, never predicts the consumer's rate, and
 * every APR shown is an ILLUSTRATIVE pair, labelled on screen as
 * "Illustration only — not a quote, not a promise. Your actual rate
 * depends on the lender, the loan, and the market."
 *
 * The default example matches the spokesperson scripts exactly:
 * a $20,000 car loan over 60 months at 7% costs about $396/month;
 * at 18% it costs about $508/month — about $6,700 more interest
 * over the life of the loan.
 */

export interface LoanCost {
  /** Monthly payment, cents, rounded to the nearest cent. */
  monthlyCents: number;
  /** Total interest over the life of the loan, cents. */
  totalInterestCents: number;
  /** Total paid (principal + interest), cents. */
  totalPaidCents: number;
}

export interface LoanComparison {
  good: LoanCost;
  weak: LoanCost;
  /** Extra interest at the weak rate, cents. */
  extraInterestCents: number;
  /** Extra monthly payment at the weak rate, cents. */
  extraMonthlyCents: number;
}

/** Standard amortizing-loan payment. Amounts in cents; APR in percent. */
export function monthlyPaymentCents(principalCents: number, annualAprPct: number, months: number): number {
  if (months <= 0) return 0;
  if (principalCents <= 0) return 0;
  if (annualAprPct <= 0) return Math.round(principalCents / months);
  const r = annualAprPct / 100 / 12;
  const payment = (principalCents * r) / (1 - Math.pow(1 + r, -months));
  return Math.round(payment);
}

export function loanCost(principalCents: number, annualAprPct: number, months: number): LoanCost {
  const monthlyCents = monthlyPaymentCents(principalCents, annualAprPct, months);
  const totalPaidCents = monthlyCents * months;
  return { monthlyCents, totalInterestCents: totalPaidCents - principalCents, totalPaidCents };
}

export function compareLoanCosts(input: {
  principalCents: number;
  months: number;
  goodAprPct: number;
  weakAprPct: number;
}): LoanComparison {
  const good = loanCost(input.principalCents, input.goodAprPct, input.months);
  const weak = loanCost(input.principalCents, input.weakAprPct, input.months);
  return {
    good,
    weak,
    extraInterestCents: weak.totalInterestCents - good.totalInterestCents,
    extraMonthlyCents: weak.monthlyCents - good.monthlyCents,
  };
}

export type LoanType = "auto" | "home" | "personal";

export interface LoanPreset {
  type: LoanType;
  label: string;
  principalCents: number;
  months: number;
  goodAprPct: number;
  weakAprPct: number;
}

/**
 * Illustrative APR pairs. These are EXAMPLES for the calculator,
 * not market rates and not the consumer's rates — the screen labels
 * them as such, and the consumer can change every number.
 */
export const LOAN_PRESETS: Record<LoanType, LoanPreset> = {
  auto: { type: "auto", label: "Car loan", principalCents: 2_000_000, months: 60, goodAprPct: 7, weakAprPct: 18 },
  home: { type: "home", label: "Home loan", principalCents: 25_000_000, months: 360, goodAprPct: 6.5, weakAprPct: 10 },
  personal: { type: "personal", label: "Personal loan", principalCents: 1_000_000, months: 36, goodAprPct: 10, weakAprPct: 24 },
};

/** The default example — the car loan from the spokesperson scripts. */
export const DEFAULT_EXAMPLE: LoanPreset = LOAN_PRESETS.auto;

export type GoalCategory = "home" | "auto" | "rental" | "lower_rates" | "business_funding" | "employment" | "cleanup" | "unknown";

/** Tie the calculator to the consumer's stated goal where one was
 *  recorded in onboarding; otherwise the default car example. */
export function presetForGoal(goalCategory: GoalCategory | string | null | undefined): LoanPreset {
  if (goalCategory === "home") return LOAN_PRESETS.home;
  if (goalCategory === "auto") return LOAN_PRESETS.auto;
  return DEFAULT_EXAMPLE;
}

/** Dollars-and-cents formatting for display. */
export function formatDollars(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

export function formatDollarsExact(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** The label every cost display must carry. */
export const ILLUSTRATION_LABEL =
  "Illustration only — not a quote, not a promise. Your actual rate depends on the lender, the loan, and the market.";
