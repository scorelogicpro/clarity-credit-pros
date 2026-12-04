/**
 * Clarity Credit Pros — MyFreeScoreNow integration (2026-12-04).
 *
 * Covers the documented MFSN surface only (auth/login, auth/logout,
 * auth/fetch-3B-json): render + SSN masking, client token handling,
 * retries and breaker, the report-pull provider, membership link /
 * sync / disconnect, the CR-01 gate on activation, and the routes.
 * All data is SYNTHETIC (lib/integrations/mfsn/demo.ts or inline).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MfsnClient, __resetMfsnClientForTests } from "../lib/integrations/mfsn/client";
import type { MfsnConfig } from "../lib/integrations/mfsn/config";
import { mfsnConfig, mfsnEnrollUrl, mfsnMissingCredentials, MFSN_DEFAULT_ENROLL_URL } from "../lib/integrations/mfsn/config";
import { bureauFor, maskSsns, renderBureauReport } from "../lib/integrations/mfsn/render";
import { createMfsnReportPullProvider } from "../lib/integrations/mfsn/provider";
import { MFSN_CONSENT_TEXT } from "../lib/integrations/mfsn/consent-texts";
import {
  STATUS_CHECK_INTERVAL_MS,
  disconnectMembership,
  linkMembership,
  memberRef,
  membershipStatus,
  syncMembership,
} from "../lib/billing/mfsn-membership";
import { ENROLLMENT_SCOPES, billingProvider } from "../lib/billing/provider";
import { activeEnrollmentScope, __clearCounselApprovalForTests, __setCounselApprovalForTests } from "../lib/billing/enrollment-gate";
import { __clearStoreForTests, createSession, getSession, saveSession } from "../lib/onboarding/store";
import { POST as postLink } from "../app/api/billing/mfsn/link/route";
import { POST as postCheckout } from "../app/api/billing/checkout/route";
import { POST as postContact } from "../app/api/onboarding/contact/route";

const CFG: MfsnConfig = {
  demo: false,
  baseUrl: "https://api.mfsn.test",
  enrollUrl: MFSN_DEFAULT_ENROLL_URL,
  subIdParam: null,
  timeoutMs: 2000,
  apiEmail: "partner@example.test",
  apiPassword: "synthetic-password",
  clientToken: "CAPIK#synthetic",
};

const VIEW = {
  provider: "TransUnion",
  summary: { id: "TU-1", reportGenerated: "2026-12-01" },
  subject: { name: "SYNTHETIC CONSUMER", ssn: "123-45-6789" },
  tradelines: [{ creditorName: "SAMPLE BANK CARD", accountStatus: "Open", balance: 120 }],
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

type Route = (url: string, init: RequestInit) => Response | Promise<Response>;
function fakeFetch(route: Route) {
  const calls: { url: string; auth: string | null; body: unknown }[] = [];
  const impl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const headers = new Headers(init.headers);
    calls.push({ url, auth: headers.get("Authorization"), body: init.body ? JSON.parse(String(init.body)) : null });
    return route(url, init);
  }) as typeof fetch;
  return { impl, calls };
}

const ENV_KEYS = [
  "MFSN_DEMO",
  "MFSN_API_EMAIL",
  "MFSN_API_PASSWORD",
  "MFSN_CLIENT_TOKEN",
  "MFSN_SUBID_PARAM",
  "BILLING_PROVIDER",
  "PAID_ENROLLMENT_ENABLED",
  "REPORT_PULL_PROVIDER",
];
const COMPLETE_APPROVAL = { name: "Synthetic Counsel", firm: "Synthetic LLP", date: "2026-12-04" };

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  __clearStoreForTests();
  __clearCounselApprovalForTests();
  __resetMfsnClientForTests();
});
afterEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  __clearCounselApprovalForTests();
  __resetMfsnClientForTests();
});

describe("render — MFSN 3B view → labelled bureau text", () => {
  it("maps provider names to bureaus", () => {
    expect(bureauFor("TransUnion")).toBe("TransUnion");
    expect(bureauFor("Trans Union")).toBe("TransUnion");
    expect(bureauFor("TU")).toBe("TransUnion");
    expect(bureauFor("EFX")).toBe("Equifax");
    expect(bureauFor("EXPERIAN")).toBe("Experian");
    expect(bureauFor("equifax")).toBe("Equifax");
    expect(bureauFor("Innovis")).toBeNull();
  });

  it("masks full SSNs to the last four", () => {
    expect(maskSsns("SSN 123-45-6789 and 987654321")).not.toMatch(/123-45-6789|987654321/);
    expect(maskSsns("SSN 123-45-6789")).toContain("XXX-XX-6789");
  });

  it("renders a report with the provider report id, date, accounts and no full SSN", () => {
    const r = renderBureauReport(VIEW)!;
    expect(r.bureau).toBe("TransUnion");
    expect(r.providerReportId).toBe("TU-1");
    expect(r.text).toContain("=== ACCOUNTS ===");
    expect(r.text).toContain("SAMPLE BANK CARD");
    expect(r.text).not.toContain("123-45-6789");
  });
});

describe("config — credentials only from server env, never NEXT_PUBLIC", () => {
  it("is null without credentials and names what is missing", () => {
    expect(mfsnConfig()).toBeNull();
    expect(mfsnMissingCredentials()).toEqual(["MFSN_API_EMAIL", "MFSN_API_PASSWORD", "MFSN_CLIENT_TOKEN"]);
  });

  it("appends the click id only when MFSN_SUBID_PARAM is set", () => {
    expect(mfsnEnrollUrl("sess-1")).toBe(MFSN_DEFAULT_ENROLL_URL);
    process.env.MFSN_SUBID_PARAM = "sub1";
    expect(mfsnEnrollUrl("sess-1")).toBe(`${MFSN_DEFAULT_ENROLL_URL}?sub1=sess-1`);
  });
});

describe("client — documented endpoints, token reuse, 401 refresh, retries", () => {
  it("logs in once, sends {email, client_token} with the bearer token", async () => {
    const { impl, calls } = fakeFetch((url) =>
      url.endsWith("/api/auth/login") ? json(200, { token: "t1" }) : json(200, { success: true, data: { providerViews: [VIEW] } }),
    );
    const c = new MfsnClient(CFG, impl, 0);
    const a = await c.fetch3B("member@example.test");
    const b = await c.fetch3B("member@example.test");
    expect(a.ok && b.ok).toBe(true);
    expect(calls.filter((x) => x.url.endsWith("/api/auth/login"))).toHaveLength(1);
    const pull = calls.find((x) => x.url.endsWith("/api/auth/fetch-3B-json"))!;
    expect(pull.auth).toBe("Bearer t1");
    expect(pull.body).toEqual({ email: "member@example.test", client_token: "CAPIK#synthetic" });
  });

  it("re-logs in once on 401 TOKEN_INVALID", async () => {
    let tokens = 0;
    let pulls = 0;
    const { impl } = fakeFetch((url) => {
      if (url.endsWith("/api/auth/login")) return json(200, { token: `t${++tokens}` });
      pulls += 1;
      return pulls === 1 ? json(401, { code: "TOKEN_INVALID" }) : json(200, { success: true, data: { providerViews: [VIEW] } });
    });
    const r = await new MfsnClient(CFG, impl, 0).fetch3B("member@example.test");
    expect(r.ok).toBe(true);
    expect(tokens).toBe(2);
  });

  it("404 USER_NOT_FOUND → NOT_ENROLLED, without retrying", async () => {
    let pulls = 0;
    const { impl } = fakeFetch((url) => {
      if (url.endsWith("/api/auth/login")) return json(200, { token: "t" });
      pulls += 1;
      return json(404, { code: "USER_NOT_FOUND" });
    });
    const r = await new MfsnClient(CFG, impl, 2).fetch3B("gone@example.test");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("NOT_ENROLLED");
    expect(pulls).toBe(1);
  });

  it("retries 503 and then succeeds", async () => {
    let pulls = 0;
    const { impl } = fakeFetch((url) => {
      if (url.endsWith("/api/auth/login")) return json(200, { token: "t" });
      pulls += 1;
      return pulls < 2 ? json(503, {}) : json(200, { success: true, data: { providerViews: [VIEW] } });
    });
    const r = await new MfsnClient(CFG, impl, 2).fetch3B("member@example.test");
    expect(r.ok).toBe(true);
    expect(pulls).toBe(2);
  });

  it("rejects a body without success:true", async () => {
    const { impl } = fakeFetch((url) => (url.endsWith("/api/auth/login") ? json(200, { token: "t" }) : json(200, { success: false })));
    const r = await new MfsnClient(CFG, impl, 0).fetch3B("member@example.test");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("BAD_RESPONSE");
  });

  it("opens the breaker after repeated failures", async () => {
    const { impl } = fakeFetch((url) => (url.endsWith("/api/auth/login") ? json(200, { token: "t" }) : json(500, {})));
    const c = new MfsnClient(CFG, impl, 0);
    for (let i = 0; i < 5; i += 1) await c.fetch3B("member@example.test");
    const r = await c.fetch3B("member@example.test");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("CIRCUIT_OPEN");
  });
});

describe("report-pull provider (demo)", () => {
  it("returns three bureau reports for a member and a typed error for a non-member", async () => {
    process.env.MFSN_DEMO = "true";
    const p = createMfsnReportPullProvider();
    const ok = await p.pullReports({ consumerId: "c1", memberEmail: "member@example.test" } as never);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.reports.map((r) => r.bureau).sort()).toEqual(["Equifax", "Experian", "TransUnion"]);
    const miss = await p.pullReports({ consumerId: "c1", memberEmail: "notfound@example.test" } as never);
    expect(miss.ok).toBe(false);
  }, 15_000);
});

describe("billing provider + CR-01 scope", () => {
  it("defaults to MyFreeScoreNow with its own approval scope", () => {
    expect(billingProvider()).toBe("mfsn");
    expect(activeEnrollmentScope()).toBe(ENROLLMENT_SCOPES.mfsn);
    process.env.BILLING_PROVIDER = "stripe";
    expect(activeEnrollmentScope()).toBe("billing:dispute-plan:monthly");
  });
});

describe("membership — link, sync, disconnect (demo)", () => {
  const accepted = { fcra_written_instruction: true, report_access: true };

  it("requires both verbatim consents and a valid email", async () => {
    const s = createSession("c-consent");
    saveSession(s);
    expect((await linkMembership(s, { memberEmail: "member@example.test", accepted: { report_access: true } })).ok).toBe(false);
    expect((await linkMembership(s, { memberEmail: "nope", accepted })).ok).toBe(false);
    expect(MFSN_CONSENT_TEXT.fcra_written_instruction.length).toBeGreaterThan(50);
  });

  it("links, starts the plan, imports three reports, and masks the email in status", async () => {
    process.env.MFSN_DEMO = "true";
    const s = createSession("c-link");
    saveSession(s);
    const r = await linkMembership(s, { memberEmail: "Member@Example.test", accepted });
    expect(r, JSON.stringify(r.ok ? {} : r)).toMatchObject({ ok: true });
    const after = getSession(s.id)!;
    expect(after.contact.trial.startedAt).not.toBeNull();
    expect(after.contact.billing?.provider).toBe("mfsn");
    expect(after.contact.billing?.status).toBe("active");
    expect(after.contact.billing?.customerId).toBe(`mfsn:${memberRef("member@example.test")}`);
    const st = membershipStatus(after);
    expect(st.linked).toBe(true);
    if (st.linked) {
      expect(st.memberEmailMasked).not.toContain("member@");
      expect(st.bureausImported.sort()).toEqual(["Equifax", "Experian", "TransUnion"]);
    }
  }, 15_000);

  it("a non-member never starts a plan", async () => {
    process.env.MFSN_DEMO = "true";
    const s = createSession("c-notfound");
    saveSession(s);
    const r = await linkMembership(s, { memberEmail: "notfound@example.test", accepted });
    expect(r.ok).toBe(false);
    expect(getSession(s.id)!.contact.billing?.status ?? null).not.toBe("active");
  }, 15_000);

  it("sync is weekly; disconnect ends the plan", async () => {
    process.env.MFSN_DEMO = "true";
    const s = createSession("c-sync");
    saveSession(s);
    await linkMembership(s, { memberEmail: "member@example.test", accepted });
    expect(await syncMembership(s)).toBe("skipped");
    expect(await syncMembership(s, Date.now() + STATUS_CHECK_INTERVAL_MS + 1000)).toBe("active");
    disconnectMembership(s);
    expect(membershipStatus(getSession(s.id)!).linked).toBe(false);
    expect(getSession(s.id)!.contact.billing?.status).not.toBe("active");
  }, 20_000);
});

function post(url: string, body: unknown): Request {
  return new Request(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

describe("routes — CR-01 stays fail-closed in MFSN mode", () => {
  const consents = { fcra_written_instruction: true, report_access: true };

  it("link and checkout refuse while paid enrollment is off", async () => {
    process.env.MFSN_DEMO = "true";
    const s = createSession("c-gate");
    saveSession(s);
    const link = await postLink(post("http://localhost/api/billing/mfsn/link", { sessionId: s.id, memberEmail: "member@example.test", consents }));
    expect(link.status).toBe(403);
    expect(getSession(s.id)!.contact.trial.startedAt).toBeNull();
    const checkout = await postCheckout(post("http://localhost/api/billing/checkout", { sessionId: s.id }));
    expect(checkout.status).toBe(403);
  });

  it("with the flag and a complete approval, checkout returns the MFSN enrollment URL and link activates", async () => {
    process.env.MFSN_DEMO = "true";
    process.env.PAID_ENROLLMENT_ENABLED = "true";
    __setCounselApprovalForTests(COMPLETE_APPROVAL);
    const s = createSession("c-open");
    saveSession(s);
    const checkout = await postCheckout(post("http://localhost/api/billing/checkout", { sessionId: s.id }));
    expect(checkout.status).toBe(200);
    expect(await checkout.json()).toEqual({ url: MFSN_DEFAULT_ENROLL_URL, provider: "mfsn" });
    const link = await postLink(post("http://localhost/api/billing/mfsn/link", { sessionId: s.id, memberEmail: "member@example.test", consents }));
    expect(link.status).toBe(200);
    expect(getSession(s.id)!.contact.trial.startedAt).not.toBeNull();
  }, 15_000);

  it("the Stripe trial-start path is refused in MFSN mode (409)", async () => {
    const s = createSession("c-trial");
    saveSession(s);
    const res = await postContact(post("http://localhost/api/onboarding/contact", { sessionId: s.id, trial: "start" }));
    expect(res.status).toBe(409);
  });

  it("MFSN routes 404 when BILLING_PROVIDER=stripe", async () => {
    process.env.BILLING_PROVIDER = "stripe";
    const s = createSession("c-stripe");
    saveSession(s);
    const link = await postLink(post("http://localhost/api/billing/mfsn/link", { sessionId: s.id, memberEmail: "member@example.test", consents }));
    expect(link.status).toBe(404);
  });
});
