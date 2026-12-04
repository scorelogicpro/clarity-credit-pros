/**
 * The "mfsn" report-pull provider (REPORT_PULL_PROVIDER=mfsn).
 *
 * Implements the provider-neutral ReportPullProvider interface in
 * lib/integrations/report-pull.ts: one MFSN 3B pull becomes one
 * plain-text report per bureau, which the caller feeds through the same
 * extraction pipeline an uploaded report takes.
 */
import type { PulledReport, ReportPullConsumer, ReportPullProvider, ReportPullResult } from "../report-pull";
import { getMfsnClient } from "./client";
import { renderBureauReport } from "./render";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createMfsnReportPullProvider(): ReportPullProvider {
  return {
    name: "mfsn",
    async pullReports(consumer: ReportPullConsumer): Promise<ReportPullResult> {
      const email = (consumer.memberEmail ?? "").trim().toLowerCase();
      if (!EMAIL.test(email)) {
        return {
          ok: false,
          error: { code: "INVALID_CONSUMER", transient: false, message: "Enter the email address on your MyFreeScoreNow account." },
        };
      }
      const client = getMfsnClient();
      if (!client) {
        return {
          ok: false,
          error: { code: "REPORT_PULL_NOT_CONFIGURED", transient: false, message: "Report import from MyFreeScoreNow isn't connected yet." },
        };
      }
      const r = await client.fetch3B(email);
      if (!r.ok) return { ok: false, error: { code: `MFSN_${r.error.code}`, transient: r.error.transient, message: r.error.message } };
      const retrievedAt = new Date().toISOString();
      const reports: PulledReport[] = [];
      for (const view of r.views) {
        const rendered = renderBureauReport(view);
        if (!rendered) continue;
        reports.push({
          bureau: rendered.bureau,
          reportText: rendered.text,
          synthetic: rendered.synthetic,
          retrievedAt,
          providerReportId: rendered.providerReportId,
          reportDate: rendered.reportDate,
        });
      }
      if (reports.length === 0) {
        return { ok: false, error: { code: "MFSN_BAD_RESPONSE", transient: false, message: "MyFreeScoreNow sent a report we couldn't read. Our team has been notified." } };
      }
      return { ok: true, reports };
    },
  };
}
