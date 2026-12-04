/**
 * POST /api/billing/checkout { sessionId } → { url }
 * Starts the Enforcement Plan checkout on Stripe: 3-day $0 trial,
 * then $49/month, card required. Every other body field is ignored.
 * The CR-01
 * enrollment gate applies here exactly as it does to the trial start.
 */
import { NextResponse } from "next/server";
import { getSession } from "@/lib/onboarding/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { isPaidEnrollmentEnabled } from "@/lib/billing/enrollment-gate";
import { createCheckoutSession, isStripeConfigured, StripeError } from "@/lib/billing/stripe";
import { withJsonErrors } from "@/lib/http/json-handler";

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  const b = ((await request.json().catch(() => ({}))) ?? {}) as { sessionId?: unknown };
  if (typeof b.sessionId !== "string" || !b.sessionId) return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  const session = getSession(b.sessionId);
  if (!session) return NextResponse.json({ error: "Session not found yet — try again in a moment." }, { status: 409 });
  const gate = await isPaidEnrollmentEnabled();
  if (!gate.allowed) return NextResponse.json({ error: gate.reason }, { status: 403 });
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
