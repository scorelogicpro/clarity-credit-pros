/**
 * Staff accounts — Phase 2, item 5. STAFF ONLY.
 *
 * Real staff sign-in, replacing the interim control that refused
 * every staff request (page-audit Blocker 1, 2026-11-19). Customer
 * session-based identity is unchanged — this module is never
 * consulted for a consumer.
 *
 * Design:
 * - One account per staff member: email + name + role +
 *   scrypt password hash. No shared logins: every staff member
 *   signs in with their own email and password, and every staff
 *   action is audit-logged under their own account id.
 * - Passwords: scrypt (N=16384, r=8, p=1, 64-byte key), stored
 *   as `scrypt:<salt-hex>:<hash-hex>`. Verification uses
 *   timingSafeEqual. Passwords are at least 12 characters.
 * - Sessions: a random 32-byte token, 12-hour expiry, carried in
 *   the `staff_session` HttpOnly cookie (SameSite=Lax, Secure in
 *   production) or an `Authorization: Bearer <token>` header.
 *   Sessions live in memory, like the rest of the app's stores;
 *   a server restart signs everyone out — that is the safe
 *   failure, not a lockout risk, since sign-in still works.
 * - Fail closed: with no accounts, or no/invalid/expired session
 *   token, requireAuthenticatedStaffSession() throws and every
 *   staff route answers 403. The four synthetic test identities
 *   (STAFF_MEMBERS) are NOT accounts and can never sign in.
 * - The account list never includes password hashes, and
 *   sign-in failure is always the same generic message whether
 *   the email exists or not — no existence leak.
 * - Accounts are provisioned by the owner with
 *   scripts/provision-staff.mjs (which writes to Supabase via the
 *   service-role key once migration 0017 is applied) or, in
 *   development, by createStaffAccount in a test. There is no
 *   self-registration endpoint and no sign-up in the console.
 * - Persistence: accounts are mirrored to the `staff_accounts`
 *   table (migration 0017) through the same Supabase mirror the
 *   other stores use, when Supabase is configured; the in-memory
 *   map is the source of truth in the running process, exactly
 *   like the other stores.
 */

import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "crypto";
import type { StaffMember, StaffRole } from "./types";
import { STAFF_MEMBERS } from "./store";
import { mirrorUpsert } from "@/lib/integrations/supabase-client";

/** Cookie (and Bearer token header value) carrying the staff session. */
export const STAFF_SESSION_COOKIE = "staff_session";
/** Staff sessions last 12 hours. */
export const STAFF_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** Minimum staff password length. */
export const STAFF_MIN_PASSWORD_LENGTH = 12;

export interface StaffAccount {
  id: string;
  email: string;
  name: string;
  role: StaffRole;
  /** scrypt:<salt-hex>:<hash-hex>. Never returned to a caller. */
  passwordHash: string;
  /** Real account — never synthetic. */
  synthetic: false;
  createdAt: string;
}

/** The account as any caller may see it — no password hash. */
export type StaffAccountPublic = Omit<StaffAccount, "passwordHash">;

export interface StaffSession {
  token: string;
  accountId: string;
  expiresAt: string;
}

const accountsByEmail = new Map<string, StaffAccount>();
const accountsById = new Map<string, StaffAccount>();
const sessions = new Map<string, StaffSession>();

export function __resetStaffAccountsForTests(): void {
  accountsByEmail.clear();
  accountsById.clear();
  sessions.clear();
}

/**
 * Hydration: load staff_accounts rows (migration 0015) into the
 * in-memory map at startup, so an account the owner provisioned
 * with scripts/provision-staff.mjs works after a restart. Merge-
 * only: a row never overwrites an account that already exists in
 * memory (records created in this process win). Rows with a bad
 * email, role, or hash format are skipped, never invented.
 */
export function __hydrateStaffAccountsFromRows(rows: Record<string, unknown>[]): void {
  for (const row of rows) {
    const email = typeof row.email === "string" ? row.email.trim().toLowerCase() : "";
    const id = typeof row.id === "string" ? row.id : "";
    const name = typeof row.name === "string" ? row.name : "";
    const role = typeof row.role === "string" ? row.role : "";
    const passwordHash = typeof row.password_hash === "string" ? row.password_hash : "";
    const createdAt = typeof row.created_at === "string" ? row.created_at : new Date().toISOString();
    if (!EMAIL_RE.test(email) || !id || !name || !isStaffRoleValue(role)) continue;
    if (!passwordHash.startsWith("scrypt:")) continue;
    if (accountsByEmail.has(email) || accountsById.has(id)) continue;
    const account: StaffAccount = { id, email, name, role, passwordHash, synthetic: false, createdAt };
    accountsByEmail.set(email, account);
    accountsById.set(id, account);
  }
}

function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyStaffPassword(account: StaffAccount, password: string): boolean {
  const parts = account.passwordHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(parts[1], "hex");
    expected = Buffer.from(parts[2], "hex");
  } catch {
    return false;
  }
  if (salt.length === 0 || expected.length === 0) return false;
  const actual = scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isStaffRoleValue(role: string | undefined | null): role is StaffRole {
  return role === "case_manager" || role === "compliance_reviewer" || role === "administrator";
}

/**
 * Create a staff account. Throws on a bad email, a non-staff
 * role, a short password, or a duplicate email. Returns the
 * account WITHOUT its password hash.
 */
export function createStaffAccount(input: {
  email: string;
  name: string;
  role: StaffRole;
  password: string;
}): StaffAccountPublic {
  const email = (input.email ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new Error("A staff account needs a valid email address.");
  if (!input.name || input.name.trim().length === 0) throw new Error("A staff account needs a name.");
  if (!isStaffRoleValue(input.role)) throw new Error("A staff account needs a staff role: case_manager, compliance_reviewer, or administrator.");
  if (!input.password || input.password.length < STAFF_MIN_PASSWORD_LENGTH) {
    throw new Error(`A staff password must be at least ${STAFF_MIN_PASSWORD_LENGTH} characters.`);
  }
  if (accountsByEmail.has(email)) throw new Error(`A staff account already exists for ${email}.`);
  const account: StaffAccount = {
    id: randomUUID(),
    email,
    name: input.name.trim(),
    role: input.role,
    passwordHash: hashPassword(input.password),
    synthetic: false,
    createdAt: new Date().toISOString(),
  };
  accountsByEmail.set(email, account);
  accountsById.set(account.id, account);
  // Durable home (migration 0015): the row is mirrored to
  // staff_accounts when Supabase is configured; the mirror is a
  // no-op without it, exactly like the other stores. The hash —
  // never the plaintext — is what is stored.
  mirrorUpsert("staff_accounts", {
    id: account.id,
    app_id: account.id,
    email: account.email,
    name: account.name,
    role: account.role,
    password_hash: account.passwordHash,
    created_at: account.createdAt,
  });
  return publicAccount(account);
}

export function findStaffAccountByEmail(email: string): StaffAccount | undefined {
  return accountsByEmail.get((email ?? "").trim().toLowerCase());
}

export function findStaffAccountById(id: string): StaffAccount | undefined {
  return accountsById.get(id);
}

export function countStaffAccounts(): number {
  return accountsByEmail.size;
}

function publicAccount(account: StaffAccount): StaffAccountPublic {
  const { passwordHash: _passwordHash, ...rest } = account;
  return rest;
}

export function listStaffAccounts(): StaffAccountPublic[] {
  return [...accountsByEmail.values()].map(publicAccount);
}

/**
 * Resolve any staff member by id — a real account first, then the
 * four synthetic test identities. Used for assignment targets
 * (assigning a queue item to someone), never for authentication:
 * a synthetic identity can never sign in.
 */
export function findStaffMemberById(id: string): StaffMember | undefined {
  const account = accountsById.get(id);
  if (account) return publicAccountAsMember(account);
  return STAFF_MEMBERS.find((m) => m.id === id);
}

export function publicAccountAsMember(account: StaffAccountPublic): StaffMember {
  return { id: account.id, name: account.name, role: account.role, email: account.email, synthetic: false };
}

/**
 * Sign in with email + password. Returns the session token and
 * the signed-in member, or null — the same null whether the email
 * is unknown or the password is wrong, so a caller can never tell
 * which. Never throws for a bad credential.
 */
export function signInStaff(
  email: string,
  password: string,
): { token: string; staff: StaffMember } | null {
  const account = findStaffAccountByEmail(email);
  if (!account) return null;
  if (!verifyStaffPassword(account, password)) return null;
  const token = randomBytes(32).toString("hex");
  const session: StaffSession = {
    token,
    accountId: account.id,
    expiresAt: new Date(Date.now() + STAFF_SESSION_TTL_MS).toISOString(),
  };
  sessions.set(token, session);
  return { token, staff: publicAccountAsMember(account) };
}

/** Resolve a session token to the signed-in staff member, or undefined. Expired sessions are dropped. */
export function getStaffSession(token: string | null | undefined): StaffMember | undefined {
  if (!token) return undefined;
  const session = sessions.get(token);
  if (!session) return undefined;
  if (Date.parse(session.expiresAt) <= Date.now()) {
    sessions.delete(token);
    return undefined;
  }
  const account = accountsById.get(session.accountId);
  if (!account) {
    sessions.delete(token);
    return undefined;
  }
  return publicAccountAsMember(account);
}

/** Sign out: the token stops working immediately. */
export function signOutStaff(token: string | null | undefined): void {
  if (token) sessions.delete(token);
}

/** Test helper: force a session to expire now. */
export function __expireStaffSessionForTests(token: string): void {
  const session = sessions.get(token);
  if (session) session.expiresAt = new Date(Date.now() - 1000).toISOString();
}

export type StaffSignInHealthState = "NO_ACCOUNTS" | "CONFIGURED_UNVERIFIED";

export interface StaffSignInHealth {
  state: StaffSignInHealthState;
  /** Real staff accounts on file (0 until the owner provisions one). */
  accounts: number;
  note: string;
}

/**
 * Staff sign-in health. NO_ACCOUNTS until the owner provisions
 * the first staff account — the console refuses everyone while
 * that is true, by design. CONFIGURED_UNVERIFIED once accounts
 * exist: the mechanism is live, but no live sign-in has been
 * observed from this process.
 */
export function staffSignInHealth(): StaffSignInHealth {
  const accounts = countStaffAccounts();
  if (accounts === 0) {
    return {
      state: "NO_ACCOUNTS",
      accounts: 0,
      note: "No staff accounts exist yet — staff sign-in refuses everyone until the owner provisions the first account (scripts/provision-staff.mjs). No staff access is possible.",
    };
  }
  return {
    state: "CONFIGURED_UNVERIFIED",
    accounts,
    note: `${accounts} staff account(s) on file. CONFIGURED_UNVERIFIED — the sign-in gate is live, but no live sign-in has been observed from this process.`,
  };
}
