/**
 * Billing provider switch.
 *
 * BILLING_PROVIDER=mfsn (the Clarity Credit Pros default): the plan is a
 * MyFreeScoreNow membership. MFSN is the payment gateway — the consumer
 * pays MFSN on MFSN's enrollment page (the Payment API stays locked until
 * MFSN approves this build), Clarity Credit Pros never touches card data,
 * and access follows the membership status.
 *
 * BILLING_PROVIDER=stripe: the inherited Stripe Checkout path, unchanged.
 *
 * Either way the CR-01 counsel gate applies before any paid enrollment
 * starts, each provider under its own approval scope — an approval of
 * one arrangement never unlocks the other.
 */
export type BillingProvider = "mfsn" | "stripe";

export function billingProvider(): BillingProvider {
  const v = (process.env.BILLING_PROVIDER ?? "").trim().toLowerCase();
  return v === "stripe" ? "stripe" : "mfsn";
}

/** legal_approvals scope for each arrangement (lib/billing/enrollment-gate). */
export const ENROLLMENT_SCOPES: Record<BillingProvider, string> = {
  stripe: "billing:dispute-plan:monthly",
  mfsn: "billing:mfsn-membership",
};
