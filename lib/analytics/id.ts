/**
 * Pseudonymous analytics id: "ce_" + first 24 hex chars of
 * SHA-256("ce-analytics:" + consumerId). The same id is computed on
 * the server (email links) and in the browser (sign-in), so a drip
 * click and the later signed-in session join to one PostHog person —
 * without ever sending the consumer id, email, or phone to PostHog.
 */
export const ANALYTICS_ID_SALT = "ce-analytics:";

export function analyticsIdFromHex(hex: string): string {
  return `ce_${hex.slice(0, 24)}`;
}

/** Browser (WebCrypto). */
export async function analyticsId(consumerId: string): Promise<string> {
  const data = new TextEncoder().encode(`${ANALYTICS_ID_SALT}${consumerId}`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  const hex = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return analyticsIdFromHex(hex);
}
