/**
 * Stripe Checkout for the Enforcement Plan — one path for everyone:
 * 3-day $0 trial, then $49/month. Card required. No setup fee, no
 * promotion codes, no discounts.
 *
 * The catalog provisions itself from STRIPE_SECRET_KEY — the product
 * and the $49/month price (lookup key) are looked up and created if
 * missing, so no dashboard setup is needed. REST over fetch (no SDK), API
 * version pinned so the request shapes below stay valid.
 * The secret key lives only in the server environment (Render).
 */
import { createHmac, timingSafeEqual } from "crypto";

export const STRIPE_API_VERSION = "2024-06-20";
export const PLAN_LOOKUP_KEY = "enforcement_plan_monthly";
export const PLAN_NAME = "Enforcement Plan";
export const PLAN_AMOUNT_CENTS = 4900;
export const TRIAL_DAYS = 3;

type Fetch = typeof fetch;
let fetchImpl: Fetch | null = null;
/** Tests only. */
export function __setStripeFetchForTests(f: Fetch | null): void {
  fetchImpl = f;
}

/** The server key, trimmed (a pasted key often carries a space or
 *  quotes). Secret (sk_) and restricted (rk_) keys both work. */
export function stripeSecretKey(): string | null {
  const raw = (process.env.STRIPE_SECRET_KEY ?? "").trim().replace(/^["']|["']$/g, "");
  return /^(sk|rk)_(live|test)_/.test(raw) ? raw : null;
}

export function isStripeConfigured(): boolean {
  return stripeSecretKey() !== null;
}

/** What the server sees, for the status page — the key kind only,
 *  never the key. */
export function stripeKeyDiagnosis(): string {
  const raw = (process.env.STRIPE_SECRET_KEY ?? "").trim().replace(/^["']|["']$/g, "");
  if (!raw) {
    const near = Object.keys(process.env).filter((k) => /stripe|^sk_|secret_?key/i.test(k) && k !== "STRIPE_SECRET_KEY" && k !== "STRIPE_WEBHOOK_SECRET");
    return `STRIPE_SECRET_KEY is not set on this service.${near.length ? ` Similar names that ARE set: ${near.join(", ")} — rename to STRIPE_SECRET_KEY.` : ""}`;
  }
  if (/^pk_/.test(raw)) return "STRIPE_SECRET_KEY holds the publishable key (pk_…). Use the Secret key (sk_live_…).";
  if (/^whsec_/.test(raw)) return "STRIPE_SECRET_KEY holds the webhook signing secret (whsec_…). Use the Secret key (sk_live_…).";
  const kind = raw.slice(0, 8);
  return stripeSecretKey() ? `Key loaded (${kind}…).` : `STRIPE_SECRET_KEY does not look like a Stripe secret key (starts "${raw.slice(0, 3)}…").`;
}

export class StripeError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Form-encodes nested params the way the Stripe API expects. */
export function encodeForm(params: Record<string, unknown>, prefix = ""): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) {
      v.forEach((item, i) => {
        if (item !== null && typeof item === "object") out.push(...encodeForm(item as Record<string, unknown>, `${key}[${i}]`));
        else out.push(`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(item))}`);
      });
    } else if (typeof v === "object") {
      out.push(...encodeForm(v as Record<string, unknown>, key));
    } else {
      out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return out;
}

export async function stripe<T = Record<string, unknown>>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  params: Record<string, unknown> = {},
  idempotencyKey?: string,
): Promise<T> {
  const key = stripeSecretKey();
  if (!key) throw new StripeError("Stripe is not configured (STRIPE_SECRET_KEY).", 503);
  const body = encodeForm(params).join("&");
  const url = `https://api.stripe.com/v1${path}${method === "GET" && body ? `?${body}` : ""}`;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    "Stripe-Version": STRIPE_API_VERSION,
  };
  if (method !== "GET") headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const res = await (fetchImpl ?? fetch)(url, { method, headers, body: method === "GET" ? undefined : body });
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: string } } & T;
  if (!res.ok) throw new StripeError(json.error?.message ?? `Stripe ${res.status}`, res.status, json.error?.code);
  return json;
}

interface List<T> {
  data: T[];
}

let catalog: { priceId: string } | null = null;
/** Tests only. */
export function __resetStripeCatalogForTests(): void {
  catalog = null;
}

/** The $49/month price, created on first use and cached for the
 *  process. Nothing else is provisioned. */
export async function ensureCatalog(): Promise<{ priceId: string }> {
  if (catalog) return catalog;
  const prices = await stripe<List<{ id: string }>>("GET", "/prices", { lookup_keys: [PLAN_LOOKUP_KEY], active: true, limit: 1 });
  let priceId = prices.data[0]?.id;
  if (!priceId) {
    const price = await stripe<{ id: string }>(
      "POST",
      "/prices",
      {
        currency: "usd",
        unit_amount: PLAN_AMOUNT_CENTS,
        recurring: { interval: "month" },
        lookup_key: PLAN_LOOKUP_KEY,
        product_data: { name: PLAN_NAME },
      },
      `price-${PLAN_LOOKUP_KEY}-v1`,
    );
    priceId = price.id;
  }
  catalog = { priceId };
  return catalog;
}

/** Creates the hosted Checkout Session for one onboarding session.
 *  Single path: 3-day trial, then $49/month, card always collected,
 *  promotion codes off, never any discount. */
export async function createCheckoutSession(input: {
  sessionId: string;
  email: string | null;
  origin: string;
}): Promise<{ id: string; url: string }> {
  const { priceId } = await ensureCatalog();
  const back = `${input.origin}/onboarding?session=${encodeURIComponent(input.sessionId)}`;
  const params: Record<string, unknown> = {
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    client_reference_id: input.sessionId,
    customer_email: input.email ?? undefined,
    metadata: { sessionId: input.sessionId },
    subscription_data: {
      trial_period_days: TRIAL_DAYS,
      metadata: { sessionId: input.sessionId },
      trial_settings: { end_behavior: { missing_payment_method: "cancel" } },
    },
    success_url: `${back}&checkout=success&checkout_session={CHECKOUT_SESSION_ID}`,
    cancel_url: `${back}&checkout=cancelled`,
    allow_promotion_codes: false,
    payment_method_collection: "always",
    // No custom_text: Stripe Managed Payments (on by default for this
    // account) rejects it. The trial terms are shown on our page next
    // to the button, and Stripe's page shows the trial itself.
  };
  const session = await stripe<{ id: string; url: string }>("POST", "/checkout/sessions", params);
  return { id: session.id, url: session.url };
}

export interface CheckoutResult {
  complete: boolean;
  sessionId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  status: string | null;
}

export async function retrieveCheckout(checkoutSessionId: string): Promise<CheckoutResult> {
  const s = await stripe<{
    status: string;
    client_reference_id: string | null;
    customer: string | null;
    subscription: { id: string; status: string } | string | null;
  }>("GET", `/checkout/sessions/${encodeURIComponent(checkoutSessionId)}`, { expand: ["subscription"] });
  const sub = typeof s.subscription === "object" ? s.subscription : null;
  return {
    complete: s.status === "complete",
    sessionId: s.client_reference_id,
    customerId: s.customer,
    subscriptionId: sub?.id ?? (typeof s.subscription === "string" ? s.subscription : null),
    status: sub?.status ?? null,
  };
}

export async function cancelSubscription(subscriptionId: string): Promise<void> {
  await stripe("DELETE", `/subscriptions/${encodeURIComponent(subscriptionId)}`);
}

/** Verifies a Stripe-Signature header (v1, HMAC-SHA256 of
 *  `${t}.${payload}`, 5-minute tolerance). */
export function verifyWebhookSignature(payload: string, header: string | null, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(nowSeconds - t) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
  const sigs = header
    .split(",")
    .filter((p) => p.startsWith("v1="))
    .map((p) => p.slice(3));
  return sigs.some((sig) => sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected)));
}
