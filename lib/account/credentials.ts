/**
 * Customer sign-in credentials (2026-11-22).
 *
 * - One credential per consumer: lower-cased email + scrypt password
 *   hash (`scrypt:<salt-hex>:<hash-hex>`, N=16384 r=8 p=1, 64-byte key —
 *   the staff scheme). Verification uses timingSafeEqual.
 * - Passwords: at least 10 characters.
 * - Lockout: 5 wrong passwords in a row lock the account for 15
 *   minutes; a correct sign-in resets the count.
 * - Persisted as `record_snapshots` rows (aggregate
 *   "consumer_credentials", app_id = consumerId) so sign-in survives a
 *   restart. Kept off the session object, so no session read path can
 *   ever return a hash. The hash never leaves this module.
 */

import { randomBytes, scryptSync, timingSafeEqual } from "crypto";
import { mirrorSnapshot } from "@/lib/integrations/supabase-client";

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;
const AGGREGATE = "consumer_credentials";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface ConsumerCredential {
  consumerId: string;
  email: string;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
  failedAttempts: number;
  lockedUntil: string | null;
}

const byConsumer = new Map<string, ConsumerCredential>();
const byEmail = new Map<string, ConsumerCredential>();

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

function passwordMatches(stored: string, password: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1], "hex");
  const expected = Buffer.from(parts[2], "hex");
  if (salt.length === 0 || expected.length === 0) return false;
  const actual = scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function persist(record: ConsumerCredential): void {
  byConsumer.set(record.consumerId, record);
  byEmail.set(record.email, record);
  mirrorSnapshot(AGGREGATE, record.consumerId, record.consumerId, record);
}

export type PasswordProblem = "invalid_email" | "too_short" | "email_taken";

export const PASSWORD_PROBLEM_MESSAGES: Record<PasswordProblem, string> = {
  invalid_email: "Enter a valid email address.",
  too_short: `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`,
  email_taken: "An account with this email already exists. Sign in instead.",
};

/** Set (or change) the sign-in password for a consumer. */
export function setConsumerPassword(input: {
  consumerId: string;
  email: string;
  password: string;
}): { ok: true } | { ok: false; problem: PasswordProblem } {
  const email = normalizeEmail(input.email);
  if (!EMAIL_RE.test(email)) return { ok: false, problem: "invalid_email" };
  if (typeof input.password !== "string" || input.password.length < MIN_PASSWORD_LENGTH) return { ok: false, problem: "too_short" };
  const owner = byEmail.get(email);
  if (owner && owner.consumerId !== input.consumerId) return { ok: false, problem: "email_taken" };
  const now = new Date().toISOString();
  const prior = byConsumer.get(input.consumerId);
  if (prior && prior.email !== email) byEmail.delete(prior.email);
  persist({
    consumerId: input.consumerId,
    email,
    passwordHash: hashPassword(input.password),
    createdAt: prior?.createdAt ?? now,
    updatedAt: now,
    failedAttempts: 0,
    lockedUntil: null,
  });
  return { ok: true };
}

export function hasConsumerPassword(consumerId: string): boolean {
  return byConsumer.has(consumerId);
}

/** The consumer who owns this sign-in email, if any. */
export function consumerIdForSignInEmail(email: string): string | null {
  return byEmail.get(normalizeEmail(email ?? ""))?.consumerId ?? null;
}

export function signInEmailFor(consumerId: string): string | null {
  return byConsumer.get(consumerId)?.email ?? null;
}

export type SignInResult =
  | { ok: true; consumerId: string }
  | { ok: false; reason: "invalid" | "locked"; retryAfterMinutes?: number };

/** Check an email + password. The same "invalid" answer for an unknown
 *  email and a wrong password, so the form never reveals who has an
 *  account. */
export function verifyConsumerSignIn(emailInput: string, password: string, now: Date = new Date()): SignInResult {
  const email = normalizeEmail(emailInput ?? "");
  const record = byEmail.get(email);
  if (!record || typeof password !== "string" || password.length === 0) {
    // Burn comparable time so an unknown email is not faster.
    passwordMatches(`scrypt:${"00".repeat(16)}:${"00".repeat(64)}`, password || "x");
    return { ok: false, reason: "invalid" };
  }
  if (record.lockedUntil && new Date(record.lockedUntil).getTime() > now.getTime()) {
    const minutes = Math.ceil((new Date(record.lockedUntil).getTime() - now.getTime()) / 60000);
    return { ok: false, reason: "locked", retryAfterMinutes: minutes };
  }
  if (!passwordMatches(record.passwordHash, password)) {
    const failed = record.failedAttempts + 1;
    const locked = failed >= MAX_FAILED_ATTEMPTS;
    persist({
      ...record,
      failedAttempts: locked ? 0 : failed,
      lockedUntil: locked ? new Date(now.getTime() + LOCKOUT_MS).toISOString() : null,
      updatedAt: now.toISOString(),
    });
    return locked
      ? { ok: false, reason: "locked", retryAfterMinutes: Math.ceil(LOCKOUT_MS / 60000) }
      : { ok: false, reason: "invalid" };
  }
  if (record.failedAttempts !== 0 || record.lockedUntil) {
    persist({ ...record, failedAttempts: 0, lockedUntil: null, updatedAt: now.toISOString() });
  }
  return { ok: true, consumerId: record.consumerId };
}

/** Hydration: rebuild from `record_snapshots` rows (merge-only). */
export function __hydrateConsumerCredentialsFromRows(rows: Record<string, unknown>[]): void {
  for (const row of rows) {
    if (row.aggregate !== AGGREGATE) continue;
    const snap = row.snapshot as Partial<ConsumerCredential> | null;
    if (!snap || typeof snap.consumerId !== "string" || typeof snap.email !== "string") continue;
    if (typeof snap.passwordHash !== "string" || !snap.passwordHash.startsWith("scrypt:")) continue;
    const existing = byConsumer.get(snap.consumerId);
    if (existing && existing.updatedAt >= (snap.updatedAt ?? "")) continue;
    const record: ConsumerCredential = {
      consumerId: snap.consumerId,
      email: normalizeEmail(snap.email),
      passwordHash: snap.passwordHash,
      createdAt: snap.createdAt ?? new Date().toISOString(),
      updatedAt: snap.updatedAt ?? new Date().toISOString(),
      failedAttempts: typeof snap.failedAttempts === "number" ? snap.failedAttempts : 0,
      lockedUntil: snap.lockedUntil ?? null,
    };
    byConsumer.set(record.consumerId, record);
    byEmail.set(record.email, record);
  }
}

export function __resetConsumerCredentialsForTests(): void {
  byConsumer.clear();
  byEmail.clear();
}
