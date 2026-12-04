import { beforeEach, describe, expect, it } from "vitest";
import { POST as postLead } from "@/app/api/leads/route";
import { GET as getContacts } from "@/app/api/staff/contacts/route";
import { __resetLeadsForTests, __hydrateLeadsFromRows, listLeads, leadIdForEmail, LEAD_AGGREGATE } from "@/lib/leads/store";
import { buildContactRows, toCsv } from "@/lib/staff/contacts";
import { __resetRateLimitsForTests } from "@/lib/http/rate-limit";
import { analyticsIdSync } from "@/lib/analytics/id-server";
import { STAFF_SIGN_IN_REQUIRED_MESSAGE } from "@/lib/staff/auth";

function leadRequest(body: unknown, ip = "203.0.113.7") {
  return new Request("http://localhost/api/leads", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip, "user-agent": "vitest" },
    body: JSON.stringify(body),
  });
}

describe("site lead capture", () => {
  beforeEach(() => {
    __resetLeadsForTests();
    __resetRateLimitsForTests();
  });

  it("stores a consented email with its consent record and returns only the hashed id", async () => {
    const res = await postLead(leadRequest({ email: " Jane@Example.com ", consent: true, pagePath: "/pricing?x=1" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { analyticsId: string };
    const id = leadIdForEmail("jane@example.com");
    expect(body.analyticsId).toBe(analyticsIdSync(id));
    expect(JSON.stringify(body)).not.toContain("jane");
    const [lead] = listLeads();
    expect(lead.email).toBe("jane@example.com");
    expect(lead.pagePath).toBe("/pricing");
    expect(lead.consentIp).toBe("203.0.113.7");
    expect(lead.consentVersion).toMatch(/^lead-/);
  });

  it("refuses without consent or with a bad email, and dedupes repeats", async () => {
    expect((await postLead(leadRequest({ email: "a@b.co", consent: false }))).status).toBe(400);
    expect((await postLead(leadRequest({ email: "not-an-email", consent: true }))).status).toBe(400);
    await postLead(leadRequest({ email: "a@b.co", consent: true }));
    await postLead(leadRequest({ email: "A@B.CO", consent: true }));
    expect(listLeads()).toHaveLength(1);
  });

  it("rate limits list stuffing", async () => {
    for (let i = 0; i < 5; i++) await postLead(leadRequest({ email: `x${i}@b.co`, consent: true }, "198.51.100.1"));
    expect((await postLead(leadRequest({ email: "y@b.co", consent: true }, "198.51.100.1"))).status).toBe(429);
  });

  it("rehydrates from record_snapshots", () => {
    const id = leadIdForEmail("k@b.co");
    __hydrateLeadsFromRows([
      { aggregate: LEAD_AGGREGATE, app_id: id, snapshot: { email: "k@b.co", createdAt: "2026-11-28T00:00:00Z", updatedAt: "2026-11-28T00:00:00Z" } },
      { aggregate: "audit_runs", app_id: "x", snapshot: {} },
    ]);
    expect(listLeads().map((l) => l.email)).toEqual(["k@b.co"]);
  });
});

describe("staff contact export", () => {
  beforeEach(() => {
    __resetLeadsForTests();
    __resetRateLimitsForTests();
  });

  it("is refused without a staff session", async () => {
    const res = await getContacts(new Request("http://localhost/api/staff/contacts?format=csv"));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  });

  it("includes leads and guards CSV cells against formula injection", async () => {
    await postLead(leadRequest({ email: "lead@b.co", consent: true }));
    const rows = buildContactRows().filter((r) => r.source === "site_lead");
    expect(rows.map((r) => r.email)).toContain("lead@b.co");
    const csv = toCsv([{ ...rows[0], name: "=HYPERLINK(1)" }]);
    expect(csv.split("\r\n")[0]).toBe(
      "email,source,name,phone,emailConsent,unsubscribed,onboardingCompleted,trialStarted,analyticsId,firstSeen,lastUpdated",
    );
    expect(csv).toContain("'=HYPERLINK(1)");
  });
});
