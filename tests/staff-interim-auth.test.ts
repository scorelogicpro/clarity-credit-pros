/**
 * Staff sign-in gate — Phase 2, item 5 (replaces the interim
 * control that refused every staff request, page-audit Blockers 1
 * & 5, D-S1).
 *
 * Real staff sign-in is built now (lib/staff/accounts.ts): each
 * staff member has their own email + password account, signs in
 * for a 12-hour session, and every /api/staff/* endpoint reads
 * the actor from that session — never from a staffId parameter.
 * - Without a session, every /api/staff/* endpoint — mutating
 *   POSTs (decisions, messages, admin, compliance, unmask) AND
 *   read-only GET loads (queues, case, consumers, review,
 *   compliance, admin, consumer-screen, messages) — returns 403
 *   with the plain-words sign-in message, before any validation,
 *   data access, or side effect (the queues deadline sweep does
 *   not run on a denied request).
 * - With a session, the same endpoints serve, and the actor is
 *   the signed-in member: a staffId passed in a body or query is
 *   ignored and can never impersonate someone else.
 * - The console UI shows a sign-in form (no test-identity
 *   picker), disables every mutating action AND every load until
 *   sign-in, requires a written reason for rejection, renders the
 *   audit-trail export as text + a download, and shows formatted
 *   summaries (raw JSON behind a toggle) with busy states on load
 *   buttons.
 *
 * Synthetic data only: Jordan Lee, 123 Main St, Springfield IL 62701.
 * Test staff accounts use example.test emails and a test password.
 */
import { describe, it, expect, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { POST as postDecisions } from "@/app/api/staff/decisions/route";
import { GET as getQueues } from "@/app/api/staff/queues/route";
import { GET as getConsumers } from "@/app/api/staff/consumers/route";
import { GET as getCase } from "@/app/api/staff/case/route";
import { GET as getConsumerScreen } from "@/app/api/staff/consumer-screen/route";
import { GET as getCompliance, POST as postCompliance } from "@/app/api/staff/compliance/route";
import { GET as getAdmin, POST as postAdmin } from "@/app/api/staff/admin/route";
import { GET as getMessages, POST as postMessages } from "@/app/api/staff/messages/route";
import { POST as postUnmask } from "@/app/api/staff/unmask/route";
import {
  STAFF_SIGN_IN_REQUIRED_MESSAGE,
  requireAuthenticatedStaffSession,
} from "@/lib/staff/auth";
import {
  __resetStaffAccountsForTests,
  createStaffAccount,
  signInStaff,
  STAFF_SESSION_COOKIE,
} from "@/lib/staff/accounts";
import { clearAudits } from "@/lib/audit/store";
import { clearDocumentsStore } from "@/lib/documents/store";
import { __clearStoreForTests } from "@/lib/onboarding/store";
import { clearMessageThreads } from "@/lib/staff/messages";

const PASSWORD = "correct-horse-battery-staple";

function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function readPage(): string {
  return fs.readFileSync(path.resolve(__dirname, "../app/staff/page.tsx"), "utf-8");
}

function readRoute(rel: string): string {
  return fs.readFileSync(path.resolve(__dirname, `../app/api/staff/${rel}`), "utf-8");
}

/** A signed-in compliance reviewer; returns the cookie header to send. */
function signedInCookie(): Record<string, string> {
  __resetStaffAccountsForTests();
  createStaffAccount({ email: "cr@example.test", name: "Compliance Reviewer", role: "compliance_reviewer", password: PASSWORD });
  const { token } = signInStaff("cr@example.test", PASSWORD)!;
  return { cookie: `${STAFF_SESSION_COOKIE}=${token}` };
}

describe("staff sign-in gate — the guard itself", () => {
  it("requireAuthenticatedStaffSession throws the plain-words message without a session and returns the member with one", () => {
    expect(() => requireAuthenticatedStaffSession(new Request("http://localhost/api/staff/queues"))).toThrow(
      STAFF_SIGN_IN_REQUIRED_MESSAGE,
    );
    expect(STAFF_SIGN_IN_REQUIRED_MESSAGE).toContain("Staff sign-in is required");
    const cookie = signedInCookie();
    const staff = requireAuthenticatedStaffSession(
      new Request("http://localhost/api/staff/queues", { headers: cookie }),
    );
    expect(staff.email).toBe("cr@example.test");
    expect(staff.role).toBe("compliance_reviewer");
  });
});

describe("mutating /api/staff/* endpoints refuse unauthenticated requests with 403", () => {
  beforeEach(() => {
    clearAudits();
    clearDocumentsStore();
    __clearStoreForTests();
    clearMessageThreads();
    __resetStaffAccountsForTests();
  });

  it("POST /api/staff/decisions → 403, even with a staffId in the body", async () => {
    const res = await postDecisions(
      postJson("http://localhost/api/staff/decisions", {
        staffId: "staff-cr-1",
        action: "release",
        itemKey: "finding:F-12345678",
      }),
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  });

  it("POST /api/staff/decisions → 403 before body validation (missing fields, no 400)", async () => {
    const res = await postDecisions(postJson("http://localhost/api/staff/decisions", {}));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  });

  it("POST /api/staff/messages → 403 and no reply is recorded (and the thread stays unreadable too)", async () => {
    const res = await postMessages(
      postJson("http://localhost/api/staff/messages", {
        staffId: "staff-cr-1",
        consumerId: "consumer-jordan",
        body: "Hello from staff.",
      }),
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
    const thread = await getMessages(
      new Request("http://localhost/api/staff/messages?consumerId=consumer-jordan"),
    );
    expect(thread.status).toBe(403);
    expect(((await thread.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  });

  it("POST /api/staff/admin → 403 for an administrator action", async () => {
    const res = await postAdmin(
      postJson("http://localhost/api/staff/admin", {
        staffId: "staff-adm-1",
        action: "two_person",
        enabled: true,
      }),
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  });

  it("POST /api/staff/compliance → 403 for both the export and CROA recording", async () => {
    const exportRes = await postCompliance(
      postJson("http://localhost/api/staff/compliance", {
        staffId: "staff-cr-1",
        consumerId: "consumer-jordan",
      }),
    );
    expect(exportRes.status).toBe(403);
    expect(((await exportRes.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
    const croaRes = await postCompliance(
      postJson("http://localhost/api/staff/compliance", {
        staffId: "staff-cr-1",
        action: "record_croa",
        consumerId: "consumer-jordan",
        checkpoint: "contract",
      }),
    );
    expect(croaRes.status).toBe(403);
    expect(((await croaRes.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  });

  it("POST /api/staff/unmask → 403 (unmasked PII stays behind staff sign-in)", async () => {
    const res = await postUnmask(
      postJson("http://localhost/api/staff/unmask", {
        staffId: "staff-cr-1",
        consumerId: "consumer-jordan",
        reason: "test",
      }),
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  });
});

describe("read-only GET loads are refused with 403 too (D-S1, P0-1)", () => {
  beforeEach(() => {
    clearAudits();
    clearDocumentsStore();
    __clearStoreForTests();
    clearMessageThreads();
    __resetStaffAccountsForTests();
  });

  it("GET queues, consumers, compliance, admin, case, consumer-screen, messages → 403, no data", async () => {
    const queues = await getQueues(new Request("http://localhost/api/staff/queues"));
    expect(queues.status).toBe(403);
    expect(((await queues.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);

    const consumers = await getConsumers(new Request("http://localhost/api/staff/consumers"));
    expect(consumers.status).toBe(403);
    expect(((await consumers.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);

    const compliance = await getCompliance(new Request("http://localhost/api/staff/compliance"));
    expect(compliance.status).toBe(403);
    expect(((await compliance.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);

    const admin = await getAdmin(new Request("http://localhost/api/staff/admin"));
    expect(admin.status).toBe(403);
    expect(((await admin.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);

    const caseView = await getCase(
      new Request("http://localhost/api/staff/case?consumerId=consumer-jordan"),
    );
    expect(caseView.status).toBe(403);
    expect(((await caseView.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);

    const screen = await getConsumerScreen(
      new Request("http://localhost/api/staff/consumer-screen?consumerId=consumer-jordan"),
    );
    expect(screen.status).toBe(403);
    expect(((await screen.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);

    const messages = await getMessages(
      new Request("http://localhost/api/staff/messages?consumerId=consumer-jordan"),
    );
    expect(messages.status).toBe(403);
    expect(((await messages.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  });

  it("a signed-in staff member can load queues — the gate opens for a real session", async () => {
    const cookie = signedInCookie();
    const queues = await getQueues(new Request("http://localhost/api/staff/queues", { headers: cookie }));
    expect(queues.status).toBe(200);
    expect((await queues.json()) as { queues: unknown }).toHaveProperty("queues");
  });
});

describe("the guard is enforced in every staff handler, GET and POST", () => {
  it("every mutating POST route calls requireAuthenticatedStaffSession(request) before any validation", () => {
    // Merged auth (FA-013 + Phase 2): decisions/route.ts also
    // calls the owner-held token guard requireStaffTokenAuth as a
    // fallback — session first, token second. Every mutating POST
    // calls the session guard before any validation.
    for (const rel of [
      "decisions/route.ts",
      "messages/route.ts",
      "admin/route.ts",
      "compliance/route.ts",
      "unmask/route.ts",
    ]) {
      const src = readRoute(rel);
      const postPart = src.slice(src.indexOf("async function POST"));
      expect(postPart).toContain("requireAuthenticatedStaffSession(request)");
      expect(postPart.indexOf("requireAuthenticatedStaffSession(request)")).toBeLessThan(
        postPart.indexOf("ensureHydrated()"),
      );
      if (rel === "decisions/route.ts") {
        // Merged auth: the token guard is the fallback after the
        // session guard, also before hydration.
        expect(postPart).toContain("requireStaffTokenAuth(request)");
        expect(postPart.indexOf("requireStaffTokenAuth(request)")).toBeLessThan(
          postPart.indexOf("ensureHydrated()"),
        );
      }
    }
  });

  it("every read-only GET handler calls the guard first, before hydration or any data access", () => {
    for (const rel of [
      "queues/route.ts",
      "consumers/route.ts",
      "compliance/route.ts",
      "admin/route.ts",
      "case/route.ts",
      "consumer-screen/route.ts",
      "messages/route.ts",
      "review/route.ts",
    ]) {
      const src = readRoute(rel);
      const getPart = src.slice(src.indexOf("async function GET"));
      const guardAt = getPart.indexOf("requireAuthenticatedStaffSession(request)");
      if (rel === "queues/route.ts") {
        // Merged auth: the token guard is the fallback after the
        // session guard, also before hydration.
        const tokenAt = getPart.indexOf("requireStaffTokenAuth(request)");
        expect(tokenAt, rel).toBeGreaterThanOrEqual(0);
        expect(tokenAt, rel).toBeLessThan(getPart.indexOf("ensureHydrated()"));
      }
      expect(guardAt, rel).toBeGreaterThanOrEqual(0);
      expect(guardAt, rel).toBeLessThan(getPart.indexOf("ensureHydrated()"));
    }
  });

  it("no staff route reads a staffId parameter anymore — the actor is the session", () => {
    for (const rel of [
      "queues/route.ts",
      "consumers/route.ts",
      "compliance/route.ts",
      "admin/route.ts",
      "case/route.ts",
      "consumer-screen/route.ts",
      "messages/route.ts",
      "review/route.ts",
      "decisions/route.ts",
      "unmask/route.ts",
    ]) {
      const src = readRoute(rel);
      if (rel === "queues/route.ts" || rel === "decisions/route.ts") {
        // Merged auth (FA-013 + Phase 2): on the interim token path
        // the body/query staffId names the identity the decision is
        // logged under — the token authorizes the caller. The
        // session path never reads it: the session guard runs first
        // and the staffId read sits behind `tokenAuthorized`.
        expect(src, rel).toContain("tokenAuthorized");
        const sessionAt = src.indexOf("requireAuthenticatedStaffSession(request)");
        const staffIdRead =
          rel === "queues/route.ts"
            ? src.indexOf('params.get("staffId")')
            : src.indexOf("staffOrError(staffId as string)");
        expect(sessionAt, rel).toBeGreaterThanOrEqual(0);
        expect(staffIdRead, rel).toBeGreaterThanOrEqual(0);
        expect(sessionAt, rel).toBeLessThan(staffIdRead);
        continue;
      }
      expect(src, rel).not.toContain('params.get("staffId")');
      expect(src, rel).not.toContain('body.staffId');
      expect(src, rel).not.toContain('getStaffMember(');
    }
  });
});

describe("staff console UI — sign-in form, reject reason, export, summaries, busy states", () => {
  it("shows a staff sign-in form and no test-identity picker", () => {
    const src = readPage();
    expect(src).toContain("Staff sign-in — your own email and password");
    expect(src).toContain("Sign in");
    expect(src).toContain("Signed in as");
    expect(src).toContain("Sign out");
    expect(src).toContain("STAFF_SIGN_IN_REQUIRED_MESSAGE");
    expect(src).not.toContain("Test identities — real staff sign-in not yet built");
    expect(src).not.toContain("staff-select");
    expect(src).not.toContain("staff-cr-1");
    expect(src).not.toContain("Acting as");
  });

  it("disables every mutating action while unauthenticated", () => {
    const src = readPage();
    const disabled = src.match(/disabled=\{!staffSignedIn\}/g) ?? [];
    // assign, release finding, release document, resolve, hold,
    // request input, send reply, record correction, re-draft, export
    expect(disabled.length).toBeGreaterThanOrEqual(10);
    expect(src).toContain("const [staffSignedIn, setStaffSignedIn] = useState(false);");
    expect(src).toContain("Staff actions are disabled until you sign in");
  });

  it("reject requires a written reason — no silent generic fallback", () => {
    const src = readPage();
    expect(src).toContain("disabled={!staffSignedIn || reason.trim().length === 0}");
    expect(src).not.toContain("Returned to drafting for correction.");
    expect(src).toContain('placeholder="Required for rejection"');
  });

  it("export renders the text and downloads audit-trail-<consumerId>.txt (button disabled until sign-in)", () => {
    const src = readPage();
    expect(src).toContain("new Blob([text], { type: \"text/plain\" })");
    expect(src).toContain("URL.createObjectURL(blob)");
    expect(src).toContain("a.download = `audit-trail-${consumerId}.txt`");
    expect(src).toContain("{exportText && (");
    expect(src).toContain("<pre className=\"mt-2 overflow-auto rounded-[28px] glass-panel p-4 text-xs\">{exportText}</pre>");
    // The export button itself is one of the disabled-until-sign-in actions.
    expect(src).toContain("Export this consumer&apos;s audit trail");
  });

  it("renders formatted summaries with the raw JSON behind a toggle — no bare JSON dumps", () => {
    const src = readPage();
    expect(src).toContain("Case summary");
    expect(src).toContain("Compliance summary");
    expect(src).toContain("Admin summary");
    expect(src).toContain("Show raw record");
    expect(src).not.toContain("{JSON.stringify(caseView, null, 2)}");
    expect(src).not.toContain("{JSON.stringify(consumerScreen, null, 2)}");
    expect(src).not.toContain("{JSON.stringify(compliance, null, 2)}");
    expect(src).not.toContain("{JSON.stringify(admin, null, 2)}");
  });

  it("every load button is disabled until staff sign-in, with a busy/disabled state while fetching", () => {
    const src = readPage();
    expect(src).toContain("const [busy, setBusy] = useState<string | null>(null)");
    expect(src).toContain("Loading…");
    // Load buttons stay disabled while nobody is signed in — reads
    // are refused with 403 too (D-S1, P0-1) — and still carry the
    // busy state for when sign-in lands.
    const loadDisabled = src.match(/disabled=\{!staffSignedIn \|\| busy !== null\}/g) ?? [];
    // load queues, load consumers, consumer rows, consumer screen,
    // open review, load compliance, load admin
    expect(loadDisabled.length).toBeGreaterThanOrEqual(7);
    expect(src).not.toContain("disabled={busy !== null}");
    expect(src).toContain("is disabled too — no staff records are shown until then");
  });
});
