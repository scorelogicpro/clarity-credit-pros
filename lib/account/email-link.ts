/**
 * Email sign-in link — a one-time link that signs the customer in on
 * any device (also the self-service "forgot password" path).
 *
 * - The token is 32 random bytes; only its SHA-256 is kept.
 * - Valid 20 minutes, single use; a new request replaces older tokens.
 * - The account is found by sign-in email, else by the newest session
 *   whose contact email matches. Unknown emails get the same answer.
 * - `next` is kept only if it is a same-site path.
 */
import { createHash, randomBytes } from "node:crypto";
import { consumerIdForSignInEmail, normalizeEmail } from "@/lib/account/credentials";
import { listSessions } from "@/lib/onboarding/store";
import { renderEmailBody, renderEmailText } from "@/lib/email/template";

export const LINK_TTL_MS = 20 * 60 * 1000;

interface LinkToken {
  consumerId: string;
  next: string;
  expiresAt: number;
}
const tokens = new Map<string, LinkToken>(); // sha256(token) → record

const sha = (t: string) => createHash("sha256").update(t).digest("hex");

export function safeNext(next: unknown): string {
  if (typeof next !== "string") return "/command-center";
  if (!/^\/(?!\/)[\w\-/?=&%.#]*$/.test(next) || next.startsWith("/api/") || next.startsWith("/staff")) return "/command-center";
  return next;
}

export function consumerIdForEmail(email: string): string | null {
  const e = normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return null;
  const direct = consumerIdForSignInEmail(e);
  if (direct) return direct;
  let best: { id: string; at: string } | null = null;
  for (const s of listSessions()) {
    if (s.revokedAt) continue;
    if (normalizeEmail(s.contact?.email ?? "") !== e) continue;
    if (!best || s.updatedAt > best.at) best = { id: s.consumerId, at: s.updatedAt };
  }
  return best?.id ?? null;
}

export function issueSignInLink(consumerId: string, next: string, now: number = Date.now()): string {
  for (const [k, v] of tokens) if (v.consumerId === consumerId || v.expiresAt <= now) tokens.delete(k);
  const token = randomBytes(32).toString("base64url");
  tokens.set(sha(token), { consumerId, next: safeNext(next), expiresAt: now + LINK_TTL_MS });
  return token;
}

/** Consume a token: the consumer and destination, or null. */
export function redeemSignInLink(token: string, now: number = Date.now()): { consumerId: string; next: string } | null {
  if (typeof token !== "string" || token.length < 20) return null;
  const k = sha(token);
  const rec = tokens.get(k);
  if (!rec) return null;
  tokens.delete(k);
  if (rec.expiresAt <= now) return null;
  return { consumerId: rec.consumerId, next: rec.next };
}

export function signInLinkEmail(token: string): { subject: string; htmlBody: string; textBody: string } {
  const href = `/sign-in/link?token=${encodeURIComponent(token)}`;
  const content = {
    preheader: "One tap signs you in. The link works once and expires in 20 minutes.",
    eyebrow: "Sign in",
    heading: "Your sign-in link",
    blocks: [
      { type: "paragraph" as const, text: "Tap the button to sign in on this device. Your progress, letters and deadlines are right where you left them." },
      { type: "button" as const, label: "Sign me in", href },
      { type: "note" as const, text: "The link works once and expires in 20 minutes. If you didn't ask for it, ignore this email — nothing changes." },
    ],
  };
  return { subject: "Your Clarity Credit Pros sign-in link", htmlBody: renderEmailBody(content), textBody: renderEmailText(content) };
}

export function __resetSignInLinksForTests(): void {
  tokens.clear();
}
