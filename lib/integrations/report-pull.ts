/**
 * Report-pull provider — Phase 2, item 3.
 *
 * The app today reads only reports the consumer uploads. This
 * module is the one switch for pulling credit reports from a
 * bureau or aggregator vendor instead — provider-neutral by
 * design, so any real vendor can be dropped in later without
 * touching the callers.
 *
 * The interface is deliberately small:
 * - `pullReports(consumer)` returns the vendor's reports as
 *   report text + bureau, or a typed failure. No vendor is
 *   named in the interface, the health check, or the callers.
 * - The provider is chosen by `REPORT_PULL_PROVIDER` only:
 *   `mock` selects the mock below; anything else (including
 *   unset) selects `none` — there is no live provider wired
 *   today, and none is invented.
 * - The mock returns SYNTHETIC-marked stub reports, never real
 *   data and never the fixture files; it exists only so the
 *   interface and the call sites can be exercised in tests.
 * - The health check reports NOT_CONFIGURED until a provider
 *   is selected, MOCK while the mock is selected, and
 *   CONFIGURED_UNVERIFIED for a named provider — never
 *   "verified" until a real pull succeeds end to end.
 *
 * A real vendor would implement `ReportPullProvider` in a new
 * file under this folder, register it in `createReportPullProvider`
 * under its `REPORT_PULL_PROVIDER` name, and add its credential
 * env vars (REPORT_PULL_API_KEY is the shared slot; vendor-
 * specific slots go in render.yaml). No other call site changes.
 *
 * Rules:
 * - No real personal data is ever stored by the mock; the mock
 *   consumer fields are echoed back only as the caller passed
 *   them, and the report text is labelled SYNTHETIC.
 * - `pullReports` never throws for a credential or network
 *   failure — it returns a typed result the caller can act on.
 * - `REPORT_PULL_API_KEY` is never returned, logged, or included
 *   in any error message, diagnostic, or API response.
 */

import { createMfsnReportPullProvider } from "./mfsn/provider";
import { getMfsnClient } from "./mfsn/client";
import { isMfsnDemo, mfsnMissingCredentials } from "./mfsn/config";

export interface ReportPullConsumer {
  /** Consumer's full name as they gave it (no SSN, no DOB). */
  name: string;
  /** Last 4 of SSN only — full SSN is never accepted here. */
  ssnLast4?: string;
  /** Mailing address the vendor uses to match the file, if any. */
  address?: string;
  /** Email on the consumer's provider membership (MyFreeScoreNow keys pulls by it). */
  memberEmail?: string;
}

export interface PulledReport {
  bureau: string;
  /** Report text as the provider returned it (SYNTHETIC for the mock). */
  reportText: string;
  /** True for mock/synthetic reports; false for a real vendor pull. */
  synthetic: boolean;
  retrievedAt: string;
  /** Provider's own id for this report, when it gives one (dedupes re-pulls). */
  providerReportId?: string | null;
  /** Report date (YYYY-MM-DD) as the provider states it. */
  reportDate?: string | null;
}

export type ReportPullResult =
  | { ok: true; reports: PulledReport[] }
  | {
      ok: false;
      error: {
        code: string;
        transient: boolean;
        message: string;
      };
    };

export interface ReportPullProvider {
  /** Human-readable provider name ("mock", "none", or a vendor name). */
  name: string;
  pullReports(consumer: ReportPullConsumer): Promise<ReportPullResult>;
}

function isValidConsumer(consumer: ReportPullConsumer): { ok: true } | { ok: false; message: string } {
  if (!consumer || typeof consumer.name !== "string" || consumer.name.trim().length === 0) {
    return { ok: false, message: "A consumer name is required to pull reports." };
  }
  if (consumer.ssnLast4 !== undefined && !/^\d{4}$/.test(consumer.ssnLast4)) {
    return { ok: false, message: "ssnLast4 must be exactly 4 digits — a full SSN is never accepted." };
  }
  return { ok: true };
}

/** No-provider implementation: the report-pull switch is off. */
export function createNoopReportPullProvider(): ReportPullProvider {
  return {
    name: "none",
    async pullReports(): Promise<ReportPullResult> {
      return {
        ok: false,
        error: {
          code: "REPORT_PULL_NOT_CONFIGURED",
          transient: false,
          message:
            "No report-pull provider is configured (REPORT_PULL_PROVIDER is unset). Reports are read from consumer uploads only.",
        },
      };
    },
  };
}

/**
 * Mock provider (tests only — selected by REPORT_PULL_PROVIDER=mock).
 * Returns one SYNTHETIC stub report per bureau requested, labelled
 * SYNTHETIC, with no real data. Production never constructs it
 * unless the owner deliberately sets REPORT_PULL_PROVIDER=mock.
 */
export function createMockReportPullProvider(bureaus: string[] = ["Experian", "Equifax", "TransUnion"]): ReportPullProvider {
  return {
    name: "mock",
    async pullReports(consumer: ReportPullConsumer): Promise<ReportPullResult> {
      const valid = isValidConsumer(consumer);
      if (!valid.ok) {
        return { ok: false, error: { code: "INVALID_CONSUMER", transient: false, message: valid.message } };
      }
      const retrievedAt = new Date().toISOString();
      return {
        ok: true,
        reports: bureaus.map((bureau) => ({
          bureau,
          synthetic: true,
          retrievedAt,
          reportText: [
            "SYNTHETIC MOCK REPORT — NOT A REAL CREDIT REPORT",
            `Bureau: ${bureau}`,
            `Consumer: ${consumer.name.trim()}`,
            consumer.address ? `Address on file: ${consumer.address}` : "Address on file: (none supplied)",
            "Accounts: (none — mock provider returns no accounts)",
            "Inquiries: (none — mock provider returns no inquiries)",
            "Public records: (none — mock provider returns no public records)",
          ].join("\n"),
        })),
      };
    },
  };
}

export function getReportPullProviderName(): string {
  return (process.env.REPORT_PULL_PROVIDER ?? "").trim().toLowerCase();
}

/**
 * Build the configured report-pull provider. `mock` returns the
 * synthetic mock; any other name — or unset — returns the no-op
 * provider, because no real vendor is wired today. A real vendor
 * registers here under its own REPORT_PULL_PROVIDER name.
 */
export function createReportPullProvider(): ReportPullProvider {
  const name = getReportPullProviderName();
  if (name === "mock") return createMockReportPullProvider();
  if (name === "mfsn") return createMfsnReportPullProvider();
  return createNoopReportPullProvider();
}

export type ReportPullHealthState = "NOT_CONFIGURED" | "MOCK" | "CONFIGURED_UNVERIFIED" | "CONFIGURED";

export interface ReportPullHealth {
  state: ReportPullHealthState;
  /** The provider name REPORT_PULL_PROVIDER selects ("none" when unset). */
  provider: string;
  /** True when the shared API key slot is set (a named provider needs one). */
  apiKeyConfigured: boolean;
  note: string;
}

/**
 * Report-pull health check. NOT_CONFIGURED until a provider is
 * named; MOCK while the synthetic mock is selected (explicitly
 * not live data); CONFIGURED_UNVERIFIED for a named provider
 * until a real pull succeeds end to end.
 */
export function reportPullHealth(): ReportPullHealth {
  const provider = getReportPullProviderName();
  if (provider === "mock") {
    return {
      state: "MOCK",
      provider: "mock",
      apiKeyConfigured: Boolean(process.env.REPORT_PULL_API_KEY),
      note: "Report-pull is set to the synthetic mock (REPORT_PULL_PROVIDER=mock). Reports returned are SYNTHETIC stubs, not real credit reports. Uploads remain the live path.",
    };
  }
  if (provider === "") {
    return {
      state: "NOT_CONFIGURED",
      provider: "none",
      apiKeyConfigured: Boolean(process.env.REPORT_PULL_API_KEY),
      note: "No report-pull provider is configured (REPORT_PULL_PROVIDER is unset). Reports are read from consumer uploads only.",
    };
  }
  if (provider === "mfsn") {
    const missing = mfsnMissingCredentials();
    const last = getMfsnClient()?.recentCalls().filter((c) => c.endpoint === "report3b").at(-1);
    if (isMfsnDemo()) {
      return {
        state: "MOCK",
        provider: "mfsn",
        apiKeyConfigured: false,
        note: "MyFreeScoreNow demo mode (MFSN_DEMO=true): an in-process stand-in returns SYNTHETIC three-bureau reports. Unset MFSN_DEMO and set the three MFSN_ credentials to go live.",
      };
    }
    if (missing.length) {
      return {
        state: "NOT_CONFIGURED",
        provider: "mfsn",
        apiKeyConfigured: false,
        note: `MyFreeScoreNow is selected but ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not set. Reports are read from consumer uploads only.`,
      };
    }
    if (last?.ok) {
      return {
        state: "CONFIGURED",
        provider: "mfsn",
        apiKeyConfigured: true,
        note: `MyFreeScoreNow credentials set; last three-bureau pull succeeded at ${last.at}.`,
      };
    }
  }
  return {
    state: "CONFIGURED_UNVERIFIED",
    provider,
    apiKeyConfigured: Boolean(process.env.REPORT_PULL_API_KEY),
    note: `Report-pull provider "${provider}" is selected, but no real pull has succeeded from this process, so the provider is CONFIGURED_UNVERIFIED — not verified.`,
  };
}
