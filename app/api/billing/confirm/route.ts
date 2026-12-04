/**
 * POST /api/billing/confirm { sessionId, checkoutSession } → { contact }
 * Called on the return from Stripe: reads the Checkout Session from
 * Stripe (never trusts the URL) and starts the trial on this session.
 * The webhook records the same thing server-to-server.
 */
import { NextResponse } from "next/server";
import { getSession } from "@/lib/onboarding/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { retrieveCheckout, StripeError } from "@/lib/billing/stripe";
import { applySubscription } from "@/lib/billing/subscription";
import { maskSsnLastFour } from "@/lib/foundation/masking";
import { withJsonErrors } from "@/lib/http/json-handler";

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  const b = ((await request.json().catch(() => ({}))) ?? {}) as { sessionId?: unknown; checkoutSession?: unknown };
  if (typeof b.sessionId !== "string" || typeof b.checkoutSession !== "string") {
    return NextResponse.json({ error: "sessionId and checkoutSession are required." }, { status: 400 });
  }
  const session = getSession(b.sessionId);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  try {
    const r = await retrieveCheckout(b.checkoutSession);
    if (r.sessionId !== session.id) return NextResponse.json({ error: "That checkout belongs to a different session." }, { status: 403 });
    if (!r.complete) return NextResponse.json({ error: "Checkout is not complete." }, { status: 409 });
    applySubscription(session, r);
  } catch (e) {
    if (e instanceof StripeError) return NextResponse.json({ error: `Stripe: ${e.message}` }, { status: 502 });
    throw e;
  }
  const c = session.contact;
  return NextResponse.json({ contact: { ...c, ssnLastFour: c.ssnLastFour ? maskSsnLastFour(c.ssnLastFour) : null } });
});
