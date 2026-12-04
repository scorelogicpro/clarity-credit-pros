/**
 * POST /api/billing/webhook — Stripe events (signature-verified with
 * STRIPE_WEBHOOK_SECRET). checkout.session.completed starts the trial;
 * customer.subscription.updated / .deleted keep the status current
 * (a canceled subscription cancels the trial).
 */
import { NextResponse } from "next/server";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { verifyWebhookSignature } from "@/lib/billing/stripe";
import { applySubscriptionById } from "@/lib/billing/subscription";
import { withJsonErrors } from "@/lib/http/json-handler";

interface StripeEvent {
  type: string;
  data: { object: Record<string, unknown> };
}

export const POST = withJsonErrors(async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET ?? "";
  const payload = await request.text();
  if (!verifyWebhookSignature(payload, request.headers.get("stripe-signature"), secret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }
  await ensureHydrated();
  const event = JSON.parse(payload) as StripeEvent;
  const o = event.data.object;
  const meta = (o.metadata ?? {}) as Record<string, string>;
  if (event.type === "checkout.session.completed") {
    applySubscriptionById((o.client_reference_id as string) ?? meta.sessionId, {
      customerId: (o.customer as string) ?? null,
      subscriptionId: (o.subscription as string) ?? null,
      status: "trialing",
    });
  } else if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
    applySubscriptionById(meta.sessionId, {
      customerId: (o.customer as string) ?? null,
      subscriptionId: (o.id as string) ?? null,
      status: event.type === "customer.subscription.deleted" ? "canceled" : ((o.status as string) ?? null),
    });
  }
  return NextResponse.json({ received: true });
});
