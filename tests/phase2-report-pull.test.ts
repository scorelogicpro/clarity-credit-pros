/**
 * Phase 2 item 3 — report-pull provider: provider-neutral
 * interface, mock implementation, health check.
 *
 * No test calls a real vendor: the mock returns SYNTHETIC stubs
 * only, and the no-op provider refuses with
 * REPORT_PULL_NOT_CONFIGURED. The interface exists so a real
 * vendor can be dropped in later without touching callers.
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  createMockReportPullProvider,
  createNoopReportPullProvider,
  createReportPullProvider,
  reportPullHealth,
} from "@/lib/integrations/report-pull";

const ENV = ["REPORT_PULL_PROVIDER", "REPORT_PULL_API_KEY"] as const;

describe("report-pull provider", () => {
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    saved = {};
    for (const name of ENV) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
  });

  afterEach(() => {
    for (const name of ENV) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name]!;
    }
  });

  it("the no-op provider refuses with REPORT_PULL_NOT_CONFIGURED and never invents a report", async () => {
    const provider = createNoopReportPullProvider();
    expect(provider.name).toBe("none");
    const result = await provider.pullReports({ name: "Test Consumer" });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("REPORT_PULL_NOT_CONFIGURED");
      expect(result.error.message).toMatch(/uploads only/);
    }
  });

  it("the mock provider returns SYNTHETIC stubs for every bureau and rejects a full SSN", async () => {
    const provider = createMockReportPullProvider();
    expect(provider.name).toBe("mock");
    const result = await provider.pullReports({ name: "Test Consumer", ssnLast4: "1234", address: "1 Test Way" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.reports).toHaveLength(3);
      for (const report of result.reports) {
        expect(report.synthetic).toBe(true);
        expect(report.reportText).toMatch(/SYNTHETIC MOCK REPORT — NOT A REAL CREDIT REPORT/);
        expect(report.reportText).toContain("Test Consumer");
        expect(report.reportText).not.toContain("123456789");
      }
      expect(result.reports.map((r) => r.bureau)).toEqual(["Experian", "Equifax", "TransUnion"]);
    }
    const fullSsn = await provider.pullReports({ name: "Test Consumer", ssnLast4: "123456789" });
    expect(fullSsn.ok).toBe(false);
    if (!fullSsn.ok) expect(fullSsn.error.code).toBe("INVALID_CONSUMER");
    const noName = await provider.pullReports({ name: "  " });
    expect(noName.ok).toBe(false);
    if (!noName.ok) expect(noName.error.code).toBe("INVALID_CONSUMER");
  });

  it("createReportPullProvider selects mock only when REPORT_PULL_PROVIDER=mock", () => {
    expect(createReportPullProvider().name).toBe("none");
    process.env.REPORT_PULL_PROVIDER = "mock";
    expect(createReportPullProvider().name).toBe("mock");
    process.env.REPORT_PULL_PROVIDER = "some-vendor";
    // No real vendor is wired today: an unknown name fails closed to no-op.
    expect(createReportPullProvider().name).toBe("none");
  });

  it("health reports NOT_CONFIGURED unset, MOCK for mock, CONFIGURED_UNVERIFIED for a named provider", () => {
    const unset = reportPullHealth();
    expect(unset.state).toBe("NOT_CONFIGURED");
    expect(unset.provider).toBe("none");
    expect(unset.note).toMatch(/uploads only/);
    process.env.REPORT_PULL_PROVIDER = "mock";
    const mock = reportPullHealth();
    expect(mock.state).toBe("MOCK");
    expect(mock.note).toMatch(/SYNTHETIC/);
    process.env.REPORT_PULL_PROVIDER = "some-vendor";
    process.env.REPORT_PULL_API_KEY = "fake-key";
    const named = reportPullHealth();
    expect(named.state).toBe("CONFIGURED_UNVERIFIED");
    expect(named.provider).toBe("some-vendor");
    expect(named.apiKeyConfigured).toBe(true);
    expect(JSON.stringify(named)).not.toContain("fake-key");
  });
});
