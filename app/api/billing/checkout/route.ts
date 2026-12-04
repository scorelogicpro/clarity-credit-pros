/**
 * POST /api/billing/checkout { sessionId } → { url, provider: "mfsn" } | { url } (Stripe)
 *
 * BILLING_PROVIDER=mfsn (default): returns the MyFreeScoreNow enrollment
 * URL. The consumer enrolls and pays on MyFreeScoreNow (the payment
 * gateway); back here they link the membership (POST
 * /api/billing/mfsn/link), which activates the plan and imports reports.
 * BILLING_PROVIDER=stripe: the inherited Stripe Checkout (3-day $0
 * trial, then $49/month).
 * Every other body field is ignored. The CR-01 enrollment gate applies
 * to both, each under its own approval scope.
 */
import { NextResponse } from "next/server";
import { getSession } from "@/lib/onboarding/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { isPaidEnrollmentEnabled } from "@/lib/billing/enrollment-gate";
import { createCheckoutSession, isStripeConfigured, StripeError } from "@/lib/billing/stripe";
import { withJsonErrors } from "@/lib/http/json-handler";
import { billingProvider } from "@/lib/billing/provider";
import { mfsnEnrollUrl } from "@/lib/integrations/mfsn/config";
import { logOnboardingActivity } from "@/lib/onboarding/activity-log";

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  const b = ((await request.json().catch(() => ({}))) ?? {}) as { sessionId?: unknown };
  if (typeof b.sessionId !== "string" || !b.sessionId) return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  const session = getSession(b.sessionId);
  if (!session) return NextResponse.json({ error: "Session not found yet — try again in a moment." }, { status: 409 });
  const gate = await isPaidEnrollmentEnabled();
  if (!gate.allowed) return NextResponse.json({ error: gate.reason }, { status: 403 });
  if (billingProvider() === "mfsn") {
    // The onboarding session id is the click id: it ties the enrollment
    // back to this session once MFSN confirms a sub-ID parameter.
    logOnboardingActivity({
      consumerId: session.consumerId,
      actor: "system:mfsn",
      action: "mfsn_enrollment_clicked",
      sourceRecord: `session:${session.id}`,
      targetRecord: null,
      detail: JSON.stringify({ subIdSent: Boolean(process.env.MFSN_SUBID_PARAM) }),
    });
    return NextResponse.json({ url: mfsnEnrollUrl(session.id), provider: "mfsn" });
  }
  if (!isStripeConfigured()) return NextResponse.json({ error: "Checkout is not connected yet (STRIPE_SECRET_KEY is not set)." }, { status: 503 });
  const origin = process.env.PUBLIC_APP_URL ?? new URL(request.url).origin;
  try {
    const checkout = await createCheckoutSession({
      sessionId: session.id,
      email: session.contact.email,
      origin,
    });
    return NextResponse.json({ url: checkout.url });
  } catch (e) {
    if (e instanceof StripeError) {
      // Full Stripe detail goes to the server log (Render) for the
      // owner; the customer gets a plain message with no key details.
      console.error(`[billing/checkout] Stripe ${e.status}: ${e.message}`);
      const permission = /permission|restricted|rak_/i.test(e.message);
      return NextResponse.json(
        {
          error: permission
            ? "Checkout is temporarily unavailable. We've been notified — please try again shortly."
            : "We couldn't open checkout. Please try again in a moment.",
        },
        { status: 502 },
      );
    }
    throw e;
  }
});
