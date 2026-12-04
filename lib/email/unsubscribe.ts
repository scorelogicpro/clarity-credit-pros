/**
 * Signed one-click unsubscribe links (CAN-SPAM; RFC 8058 one-click).
 *
 * /unsubscribe?t=<token> works without signing in and without exposing
 * an email or a readable id: the token is base64url(consumerId) plus an
 * HMAC-SHA256 tag (first 24 hex) under UNSUBSCRIBE_SECRET (falls back
 * to VAULT_ENCRYPTION_KEY). A tampered token never verifies.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { absoluteUrl } from "@/lib/email/template";

function secret(): string {
  return process.env.UNSUBSCRIBE_SECRET || process.env.VAULT_ENCRYPTION_KEY || "ce-unsubscribe-dev-only";
}

const tag = (payload: string) => createHmac("sha256", secret()).update(`unsubscribe:${payload}`).digest("hex").slice(0, 24);

export function unsubscribeToken(consumerId: string): string {
  const payload = Buffer.from(consumerId, "utf8").toString("base64url");
  return `${payload}.${tag(payload)}`;
}

export function verifyUnsubscribeToken(token: unknown): string | null {
  if (typeof token !== "string") return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig || sig.length !== 24) return null;
  const expected = Buffer.from(tag(payload));
  const got = Buffer.from(sig);
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  const id = Buffer.from(payload, "base64url").toString("utf8");
  return id.length > 0 ? id : null;
}

/** Site-relative unsubscribe page link for this consumer. */
export function unsubscribePath(consumerId: string): string {
  return `/unsubscribe?t=${encodeURIComponent(unsubscribeToken(consumerId))}`;
}

/** Absolute one-click endpoint for the List-Unsubscribe header. */
export function unsubscribeHeaderUrl(consumerId: string): string {
  return absoluteUrl(`/api/unsubscribe?t=${encodeURIComponent(unsubscribeToken(consumerId))}`);
}
