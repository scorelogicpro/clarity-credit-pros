/**
 * GET /api/billing/verify — read-only check of the server's Stripe key
 * against the catalog checkout needs (the $49/month price and
 * Checkout Sessions read).
 * Never returns the key; creates nothing.
 */
import { NextResponse } from "next/server";
import { withJsonErrors } from "@/lib/http/json-handler";
import { PLAN_LOOKUP_KEY, isStripeConfigured, stripe, StripeError } from "@/lib/billing/stripe";

export const dynamic = "force-dynamic";

export const GET = withJsonErrors(async function GET() {
  if (!isStripeConfigured()) return NextResponse.json({ ok: false, error: "STRIPE_SECRET_KEY is not set." }, { status: 503 });
  const checks: Record<string, string> = {};
  const run = async (name: string, fn: () => Promise<string>) => {
    try {
      checks[name] = await fn();
    } catch (e) {
      checks[name] = e instanceof StripeError ? `FAILED (${e.status}): ${e.message}` : "FAILED";
    }
  };
  await run("account", async () => {
    const r = await stripe<{ id: string; settings?: { dashboard?: { display_name?: string } }; business_profile?: { name?: string } }>("GET", "/account");
    return `ok ${r.id} (${r.settings?.dashboard?.display_name ?? r.business_profile?.name ?? "no name"})`;
  });
  await run("price", async () => {
    const r = await stripe<{ data: { id: string; unit_amount: number }[] }>("GET", "/prices", { lookup_keys: [PLAN_LOOKUP_KEY], limit: 1 });
    return r.data[0] ? `ok ${r.data[0].id} ($${r.data[0].unit_amount / 100}/month)` : "MISSING";
  });
  await run("checkout_sessions", async () => {
    await stripe("GET", "/checkout/sessions", { limit: 1 });
    return "ok (read)";
  });
  await run("subscriptions", async () => {
    await stripe("GET", "/subscriptions", { limit: 1 });
    return "ok (read)";
  });
  const ok = Object.values(checks).every((v) => v.startsWith("ok"));
  return NextResponse.json({ ok, keyKind: (process.env.STRIPE_SECRET_KEY ?? "").trim().slice(0, 8) + "…", checks });
});
