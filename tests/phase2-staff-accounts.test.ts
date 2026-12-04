/**
 * Phase 2 item 5 — staff accounts: enforced sign-in, role-based
 * access, no shared logins. STAFF ONLY; customer session-based
 * identity is unchanged.
 *
 * - One account per staff member (email + scrypt password hash);
 *   the four synthetic test identities are not accounts and can
 *   never sign in.
 * - The gate fails closed: no session, an unknown token, or an
 *   expired session → 403 on every staff route, before any data
 *   access or side effect.
 * - The actor is the signed-in session, never a staffId passed in
 *   a query or body: a caller who passes someone else's id still
 *   acts as themselves.
 * - Sign-in failure is always the same generic message, whether
 *   the email exists or not.
 *
 * Synthetic data only: test emails under example.test, no real
 * staff, no real passwords. Run: npm test (this file is part of
 * the suite).
 */

import { describe, it, expect, beforeEach } from "vitest";
import { scryptSync, randomBytes } from "crypto";
import {
  __expireStaffSessionForTests,
  __hydrateStaffAccountsFromRows,
  __resetStaffAccountsForTests,
  countStaffAccounts,
  createStaffAccount,
  findStaffAccountByEmail,
  findStaffMemberById,
  getStaffSession,
  listStaffAccounts,
  signInStaff,
  signOutStaff,
  staffSignInHealth,
  verifyStaffPassword,
  STAFF_SESSION_COOKIE,
} from "@/lib/staff/accounts";
import {
  STAFF_SIGN_IN_REQUIRED_MESSAGE,
  requireAuthenticatedStaffSession,
} from "@/lib/staff/auth";
import { GET as getQueues } from "@/app/api/staff/queues/route";
import { POST as postSignIn } from "@/app/api/staff/auth/sign-in/route";
import { POST as postSignOut } from "@/app/api/staff/auth/sign-out/route";
import { GET as getAuthStatus } from "@/app/api/staff/auth/status/route";
import { POST as postStaffMessage } from "@/app/api/staff/messages/route";
import { clearMessageThreads, listThread } from "@/lib/staff/messages";

const PASSWORD = "correct-horse-battery-staple";

function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function cookieHeader(token: string): Record<string, string> {
  return { cookie: `${STAFF_SESSION_COOKIE}=${token}` };
}

describe("staff accounts — creation and passwords", () => {
  beforeEach(() => {
    __resetStaffAccountsForTests();
  });

  it("creates an account with a scrypt hash and never exposes the hash", () => {
    const created = createStaffAccount({
      email: "Case.Manager@Example.test",
      name: "Case Manager",
      role: "case_manager",
      password: PASSWORD,
    });
    expect(created.email).toBe("case.manager@example.test");
    expect(created.synthetic).toBe(false);
    expect(JSON.stringify(created)).not.toContain("passwordHash");
    expect(JSON.stringify(created)).not.toContain(PASSWORD);
    expect(countStaffAccounts()).toBe(1);
    expect(listStaffAccounts()).toHaveLength(1);
    expect(JSON.stringify(listStaffAccounts())).not.toContain("scrypt:");
    // The stored hash verifies the right password and rejects a wrong one.
    const stored = createStaffAccount({
      email: "second@example.test",
      name: "Second",
      role: "compliance_reviewer",
      password: PASSWORD,
    });
    expect(stored.id).not.toBe(created.id);
  });

  it("verifyStaffPassword accepts the right password and rejects a wrong one", () => {
    createStaffAccount({ email: "a@example.test", name: "A", role: "administrator", password: PASSWORD });
    const account = findStaffAccountByEmail("a@example.test")!;
    expect(account.passwordHash.startsWith("scrypt:")).toBe(true);
    expect(verifyStaffPassword(account, PASSWORD)).toBe(true);
    expect(verifyStaffPassword(account, "wrong-password")).toBe(false);
  });

  it("rejects a duplicate email, a bad email, a non-staff role, and a short password", () => {
    createStaffAccount({ email: "dup@example.test", name: "Dup", role: "case_manager", password: PASSWORD });
    expect(() =>
      createStaffAccount({ email: "DUP@example.test", name: "Dup 2", role: "case_manager", password: PASSWORD }),
    ).toThrow(/already exists/);
    expect(() =>
      createStaffAccount({ email: "not-an-email", name: "Bad", role: "case_manager", password: PASSWORD }),
    ).toThrow(/valid email/);
    expect(() =>
      createStaffAccount({ email: "x@example.test", name: "X", role: "consumer" as never, password: PASSWORD }),
    ).toThrow(/staff role/);
    expect(() =>
      createStaffAccount({ email: "y@example.test", name: "Y", role: "case_manager", password: "too-short" }),
    ).toThrow(/at least 12 characters/);
  });
});

describe("staff sign-in — sessions fail closed", () => {
  beforeEach(() => {
    __resetStaffAccountsForTests();
  });

  it("sign-in returns a token for the right password and null for a wrong one or an unknown email — the same null either way", () => {
    createStaffAccount({ email: "cm@example.test", name: "Case Manager", role: "case_manager", password: PASSWORD });
    const ok = signInStaff("cm@example.test", PASSWORD);
    expect(ok).not.toBeNull();
    expect(ok!.staff.email).toBe("cm@example.test");
    expect(ok!.staff.synthetic).toBe(false);
    expect(ok!.token.length).toBeGreaterThanOrEqual(32);
    expect(signInStaff("cm@example.test", "wrong-password")).toBeNull();
    expect(signInStaff("nobody@example.test", PASSWORD)).toBeNull();
    // With no accounts at all, nobody can sign in.
    __resetStaffAccountsForTests();
    expect(signInStaff("cm@example.test", PASSWORD)).toBeNull();
  });

  it("a synthetic test identity can never sign in — its id is not a session token", () => {
    expect(signInStaff("staff-cr-1", PASSWORD)).toBeNull();
    expect(getStaffSession("staff-cr-1")).toBeUndefined();
    expect(() => requireAuthenticatedStaffSession(new Request("http://localhost/api/staff/queues", { headers: { cookie: `${STAFF_SESSION_COOKIE}=staff-cr-1` } }))).toThrow(
      STAFF_SIGN_IN_REQUIRED_MESSAGE,
    );
  });

  it("an expired session stops working and sign-out invalidates immediately", () => {
    createStaffAccount({ email: "cr@example.test", name: "Reviewer", role: "compliance_reviewer", password: PASSWORD });
    const signedIn = signInStaff("cr@example.test", PASSWORD)!;
    expect(getStaffSession(signedIn.token)?.id).toBe(signedIn.staff.id);
    __expireStaffSessionForTests(signedIn.token);
    expect(getStaffSession(signedIn.token)).toBeUndefined();
    const fresh = signInStaff("cr@example.test", PASSWORD)!;
    signOutStaff(fresh.token);
    expect(getStaffSession(fresh.token)).toBeUndefined();
  });

  it("the gate reads the session from a cookie or a Bearer token and throws the plain-words message without one", () => {
    createStaffAccount({ email: "adm@example.test", name: "Admin", role: "administrator", password: PASSWORD });
    const { token, staff } = signInStaff("adm@example.test", PASSWORD)!;
    const viaCookie = requireAuthenticatedStaffSession(
      new Request("http://localhost/api/staff/queues", { headers: cookieHeader(token) }),
    );
    expect(viaCookie.id).toBe(staff.id);
    const viaBearer = requireAuthenticatedStaffSession(
      new Request("http://localhost/api/staff/queues", { headers: { authorization: `Bearer ${token}` } }),
    );
    expect(viaBearer.id).toBe(staff.id);
    expect(() => requireAuthenticatedStaffSession(new Request("http://localhost/api/staff/queues"))).toThrow(
      STAFF_SIGN_IN_REQUIRED_MESSAGE,
    );
    expect(STAFF_SIGN_IN_REQUIRED_MESSAGE).toContain("Staff sign-in is required");
  });
});

describe("staff auth routes — sign-in, status, sign-out", () => {
  beforeEach(() => {
    __resetStaffAccountsForTests();
    clearMessageThreads();
  });

  it("sign-in sets the HttpOnly staff_session cookie; a wrong password is 401 with the same generic message", async () => {
    createStaffAccount({ email: "cm@example.test", name: "Case Manager", role: "case_manager", password: PASSWORD });
    const res = await postSignIn(postJson("http://localhost/api/staff/auth/sign-in", { email: "cm@example.test", password: PASSWORD }));
    expect(res.status).toBe(200);
    const cookie = res.headers.get("Set-Cookie") ?? "";
    expect(cookie).toContain(`${STAFF_SESSION_COOKIE}=`);
    expect(cookie).toContain("HttpOnly");
    const body = (await res.json()) as { staff: { email: string; role: string } };
    expect(body.staff.email).toBe("cm@example.test");
    expect(JSON.stringify(body)).not.toContain("password");
    const wrong = await postSignIn(postJson("http://localhost/api/staff/auth/sign-in", { email: "cm@example.test", password: "wrong-password" }));
    expect(wrong.status).toBe(401);
    const unknown = await postSignIn(postJson("http://localhost/api/staff/auth/sign-in", { email: "ghost@example.test", password: PASSWORD }));
    expect(unknown.status).toBe(401);
    const wrongError = ((await wrong.json()) as { error: string }).error;
    const unknownError = ((await unknown.json()) as { error: string }).error;
    expect(wrongError).toBe(unknownError);
    expect(wrongError).toBe("Invalid email or password.");
  });

  it("status reports the signed-in member with a valid session and signedIn false without one; sign-out clears it", async () => {
    createStaffAccount({ email: "cm@example.test", name: "Case Manager", role: "case_manager", password: PASSWORD });
    const out = await getAuthStatus(new Request("http://localhost/api/staff/auth/status"));
    expect(((await out.json()) as { signedIn: boolean }).signedIn).toBe(false);
    const { token } = signInStaff("cm@example.test", PASSWORD)!;
    const inRes = await getAuthStatus(new Request("http://localhost/api/staff/auth/status", { headers: cookieHeader(token) }));
    const inBody = (await inRes.json()) as { signedIn: boolean; staff: { email: string } };
    expect(inBody.signedIn).toBe(true);
    expect(inBody.staff.email).toBe("cm@example.test");
    const signOutRes = await postSignOut(
      new Request("http://localhost/api/staff/auth/sign-out", { method: "POST", headers: cookieHeader(token) }),
    );
    expect(signOutRes.status).toBe(200);
    expect((signOutRes.headers.get("Set-Cookie") ?? "")).toContain("Max-Age=0");
    expect(getStaffSession(token)).toBeUndefined();
  });
});

describe("staff routes — the actor is the session, never a passed staffId", () => {
  beforeEach(() => {
    __resetStaffAccountsForTests();
    clearMessageThreads();
  });

  it("queues GET refuses without a session (403, before any data access) and serves with one", async () => {
    const denied = await getQueues(new Request("http://localhost/api/staff/queues?staffId=staff-cr-1"));
    expect(denied.status).toBe(403);
    expect(((await denied.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
    createStaffAccount({ email: "cm@example.test", name: "Case Manager", role: "case_manager", password: PASSWORD });
    const { token } = signInStaff("cm@example.test", PASSWORD)!;
    const allowed = await getQueues(new Request("http://localhost/api/staff/queues", { headers: cookieHeader(token) }));
    expect(allowed.status).toBe(200);
    expect((await allowed.json()) as { queues: unknown }).toHaveProperty("queues");
  });

  it("a staffId in the body cannot impersonate someone else — the message is recorded under the signed-in member", async () => {
    createStaffAccount({ email: "cm@example.test", name: "Case Manager", role: "case_manager", password: PASSWORD });
    const { token, staff } = signInStaff("cm@example.test", PASSWORD)!;
    const res = await postStaffMessage(
      postJson(
        "http://localhost/api/staff/messages",
        { staffId: "staff-cr-1", consumerId: "consumer-jordan", body: "Hello from the signed-in case manager." },
        cookieHeader(token),
      ),
    );
    expect(res.status).toBe(200);
    const thread = listThread("consumer-jordan");
    expect(thread).toHaveLength(1);
    expect(thread[0].staffId).toBe(staff.id);
    expect(thread[0].staffId).not.toBe("staff-cr-1");
  });

  it("findStaffMemberById resolves a real account and a synthetic identity (for assignment targets, never for auth)", () => {
    const created = createStaffAccount({ email: "cm@example.test", name: "Case Manager", role: "case_manager", password: PASSWORD });
    expect(findStaffMemberById(created.id)?.email).toBe("cm@example.test");
    expect(findStaffMemberById(created.id)?.synthetic).toBe(false);
    expect(findStaffMemberById("staff-cr-1")?.synthetic).toBe(true);
    expect(findStaffMemberById("nobody")).toBeUndefined();
  });

  it("health reports NO_ACCOUNTS with none and CONFIGURED_UNVERIFIED once an account exists", () => {
    expect(staffSignInHealth().state).toBe("NO_ACCOUNTS");
    createStaffAccount({ email: "cm@example.test", name: "Case Manager", role: "case_manager", password: PASSWORD });
    const health = staffSignInHealth();
    expect(health.state).toBe("CONFIGURED_UNVERIFIED");
    expect(health.accounts).toBe(1);
    expect(health.note).toMatch(/CONFIGURED_UNVERIFIED/);
  });

  it("hydration loads a provisioned account row (scrypt hash) so it can sign in after a restart; bad rows are skipped", () => {
    const salt = randomBytes(16);
    const hash = scryptSync(PASSWORD, salt, 64, { N: 16384, r: 8, p: 1 });
    __hydrateStaffAccountsFromRows([
      {
        id: "11111111-1111-4111-8111-111111111111",
        email: "provisioned@example.test",
        name: "Provisioned",
        role: "administrator",
        password_hash: `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`,
        created_at: "2026-11-21T00:00:00.000Z",
      },
      // Bad rows never invent an account.
      { id: "bad-1", email: "not-an-email", name: "Bad", role: "case_manager", password_hash: "scrypt:00:00" },
      { id: "bad-2", email: "bad@example.test", name: "Bad", role: "consumer", password_hash: "scrypt:00:00" },
      { id: "bad-3", email: "bad3@example.test", name: "Bad", role: "case_manager", password_hash: "plaintext" },
    ]);
    expect(countStaffAccounts()).toBe(1);
    expect(signInStaff("provisioned@example.test", PASSWORD)?.staff.role).toBe("administrator");
    expect(signInStaff("provisioned@example.test", "wrong-password")).toBeNull();
  });
});
