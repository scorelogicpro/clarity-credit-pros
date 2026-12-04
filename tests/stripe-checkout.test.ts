import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "crypto";

vi.mock("@/lib/billing/enrollment-gate", () => ({
  isPaidEnrollmentEnabled: async () => ({ allowed: true, reason: "", approval: null }),
}));

import {
  __resetStripeCatalogForTests,
  __setStripeFetchForTests,
  createCheckoutSession,
  encodeForm,
  ensureCatalog,
  verifyWebhookSignature,
} from "@/lib/billing/stripe";
import * as stripeLib from "@/lib/billing/stripe";
import { createSession } from "@/lib/onboarding/store";
import { POST as postCheckout } from "@/app/api/billing/checkout/route";

type Call = { method: string; url: string; body: string };
let calls: Call[] = [];
function fakeStripe(existing: { price?: boolean }) {
  calls = [];
  __setStripeFetchForTests((async (url: string, init: RequestInit) => {
    const u = String(url);
    calls.push({ method: init.method ?? "GET", url: u, body: String(init.body ?? "") });
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (u.includes("/v1/prices?")) return json(200, { data: existing.price ? [{ id: "price_existing" }] : [] });
    if (u.endsWith("/v1/prices")) return json(200, { id: "price_new" });
    if (u.endsWith("/v1/checkout/sessions")) return json(200, { id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" });
    return json(404, { error: { message: "unexpected " + u } });
  }) as unknown as typeof fetch);
}

/** The single, full-price parameter set every checkout must carry. */
function expectFullPriceParams(rawBody: string, priceId: string) {
  const body = decodeURIComponent(rawBody);
  expect(body).toContain("mode=subscription");
  expect(body).toContain(`line_items[0][price]=${priceId}`);
  expect(body).toContain("line_items[0][quantity]=1");
  expect(body).toContain("subscription_data[trial_period_days]=3");
  expect(body).toContain("payment_method_collection=always");
  expect(body).toContain("allow_promotion_codes=false");
  expect(body).not.toContain("discounts");
  expect(body).not.toContain("promotion_code]");
  expect(body).not.toContain("coupon");
  expect(body).not.toContain("if_required");
  expect(body).not.toMatch(/fixyourcredit/i);
}

beforeEach(() => {
  // Clarity Credit Pros defaults to MyFreeScoreNow billing; these tests
  // cover the inherited Stripe path (BILLING_PROVIDER=stripe).
  process.env.BILLING_PROVIDER = "stripe";
  process.env.STRIPE_SECRET_KEY = "sk_test_synthetic";
  __resetStripeCatalogForTests();
});
afterEach(() => {
  __setStripeFetchForTests(null);
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.BILLING_PROVIDER;
});

describe("Stripe checkout — Enforcement Plan, single path", () => {
  it("catalog provisions only the $49/month price — no coupon, no promotion code", async () => {
    fakeStripe({});
    const c = await ensureCatalog();
    expect(c).toEqual({ priceId: "price_new" });
    const posts = calls.filter((x) => x.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toMatch(/\/v1\/prices$/);
    expect(decodeURIComponent(posts[0].body)).toContain("unit_amount=4900");
    expect(decodeURIComponent(posts[0].body)).toContain("recurring[interval]=month");
    expect(calls.some((x) => /coupons|promotion_codes/.test(x.url))).toBe(false);
  });

  it("reuses an existing price without creating anything", async () => {
    fakeStripe({ price: true });
    expect(await ensureCatalog()).toEqual({ priceId: "price_existing" });
    expect(calls.filter((x) => x.method === "POST")).toHaveLength(0);
    expect(calls.some((x) => /coupons|promotion_codes/.test(x.url))).toBe(false);
  });

  it("no promo surface remains exported", () => {
    const exported = Object.keys(stripeLib);
    expect(exported).not.toContain("FREE_PROMO_CODE");
    expect(exported).not.toContain("FREE_COUPON_ID");
    expect(exported).not.toContain("isFreePromo");
  });

  it("checkout: 3-day trial, card always collected, promotion codes off, no discounts", async () => {
    fakeStripe({ price: true });
    const out = await createCheckoutSession({ sessionId: "sess_1", email: "a@example.com", origin: "https://app.example" });
    expect(out).toEqual({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" });
    const body = calls.at(-1)!.body;
    expectFullPriceParams(body, "price_existing");
    expect(decodeURIComponent(body)).toContain("client_reference_id=sess_1");
    expect(decodeURIComponent(body)).toContain("customer_email=a@example.com");
  });

  it('POST /api/billing/checkout with promoCode "FIXYOURCREDIT" still returns the full-price checkout', async () => {
    fakeStripe({ price: true });
    const session = createSession();
    const res = await postCheckout(
      new Request("https://app.example/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, promoCode: "FIXYOURCREDIT" }),
      }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as Record<string, unknown>;
    expect(data).toEqual({ url: "https://checkout.stripe.com/c/pay/cs_1" });
    const checkoutCalls = calls.filter((x) => x.url.endsWith("/v1/checkout/sessions"));
    expect(checkoutCalls).toHaveLength(1);
    expectFullPriceParams(checkoutCalls[0].body, "price_existing");
    expect(calls.some((x) => /coupons|promotion_codes/.test(x.url))).toBe(false);
  });

  it("form encoding nests objects and arrays", () => {
    expect(encodeForm({ a: { b: [{ c: 1 }] }, d: ["x"] })).toEqual(["a%5Bb%5D%5B0%5D%5Bc%5D=1", "d%5B0%5D=x"]);
  });

  it("verifies webhook signatures (v1, 5-minute tolerance)", () => {
    const secret = "whsec_test";
    const payload = '{"type":"x"}';
    const t = 1_800_000_000;
    const sig = createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
    expect(verifyWebhookSignature(payload, `t=${t},v1=${sig}`, secret, t + 10)).toBe(true);
    expect(verifyWebhookSignature(payload, `t=${t},v1=${sig}`, secret, t + 1000)).toBe(false);
    expect(verifyWebhookSignature(payload + " ", `t=${t},v1=${sig}`, secret, t)).toBe(false);
    expect(verifyWebhookSignature(payload, null, secret, t)).toBe(false);
  });
});
