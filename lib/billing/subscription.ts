/** Records a Stripe checkout / subscription on the onboarding session:
 *  the trial clock starts when Stripe confirms the subscription. */
import { getSession, saveSession, type OnboardingSession } from "@/lib/onboarding/store";
import { trialEndsAt } from "@/lib/marketing/content";
import type { CheckoutResult } from "./stripe";

export function applySubscription(session: OnboardingSession, r: Pick<CheckoutResult, "customerId" | "subscriptionId" | "status">): void {
  const c = session.contact;
  if (r.status && r.status !== "canceled" && r.status !== "incomplete_expired" && !c.trial.startedAt) {
    const started = new Date();
    c.trial.startedAt = started.toISOString();
    c.trial.endsAt = trialEndsAt(started);
  }
  if (r.status === "canceled") c.trial.cancelled = true;
  c.billing = {
    customerId: r.customerId ?? c.billing?.customerId ?? null,
    subscriptionId: r.subscriptionId ?? c.billing?.subscriptionId ?? null,
    status: r.status,
    updatedAt: new Date().toISOString(),
  };
  saveSession(session);
}

export function applySubscriptionById(sessionId: string | null | undefined, r: Parameters<typeof applySubscription>[1]): boolean {
  const session = sessionId ? getSession(sessionId) : undefined;
  if (!session) return false;
  applySubscription(session, r);
  return true;
}
