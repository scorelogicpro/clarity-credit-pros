/**
 * Pulled MFSN reports -> the onboarding session, exactly as uploads.
 *
 * Each bureau's rendered report becomes an UploadRecord (file name
 * "MyFreeScoreNow-<Bureau>-<date>.txt", text/plain), its bytes go to the
 * private bucket when storage is configured, and the extraction pipeline
 * reads it. From there the existing engine takes over unchanged: First
 * Look, the forensic audit, findings, confirmation cards, documents and
 * the Command Center.
 *
 * Bureaus are read one after another (never in parallel) so the three
 * runs cannot race on the session save. A re-pull whose provider report
 * id matches the last import for that bureau is skipped (no duplicate
 * extraction, no duplicate findings).
 */
import { createHash, randomUUID } from "crypto";
import { getSession, saveSession, type OnboardingSession } from "@/lib/onboarding/store";
import { recordUpload, rescanFirstLook, uploadProgress } from "@/lib/onboarding/upload";
import { storeUploadBytes } from "@/lib/integrations/file-store";
import { TEXT_MIME_TYPE } from "@/lib/audit/report-text";
import { registerExtractionGeneration, runExtractionForSession } from "@/lib/audit/extraction-pipeline";
import { recordConsent } from "@/lib/foundation/consent";
import { maybeFireFirstLookReady } from "@/lib/onboarding/first-look-fire";
import type { Bureau } from "@/lib/onboarding/first-look";
import type { PulledReport } from "../report-pull";

export interface IngestOutcome {
  imported: Bureau[];
  skippedUnchanged: Bureau[];
  progress: ReturnType<typeof uploadProgress>;
  extractionStatus: OnboardingSession["extractionStatus"];
}

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

export async function ingestPulledReports(session: OnboardingSession, reports: PulledReport[]): Promise<IngestOutcome> {
  const lastIds = session.reportPull?.lastReportIds ?? {};
  const fresh = reports.filter((r) => !(r.providerReportId && lastIds[r.bureau as Bureau] === r.providerReportId));
  const skippedUnchanged = reports.filter((r) => !fresh.includes(r)).map((r) => r.bureau as Bureau);

  // Pulling and reading the report is the same analysis act as an upload.
  recordConsent({ consumerId: session.consumerId, scope: "credit_report_upload_and_analysis" });

  const jobs: Array<{ bureau: Bureau; fileName: string; bytes: Buffer; generation: string; fileHash: string }> = [];
  for (const report of fresh) {
    const bureau = report.bureau as Bureau;
    const bytes = Buffer.from(report.reportText, "utf8");
    const day = report.reportDate ?? new Date().toISOString().slice(0, 10);
    const fileName = `MyFreeScoreNow-${bureau}-${day}.txt`;
    const { slots, record, validation } = recordUpload(session.uploadSlots, {
      bureau,
      fileName,
      fileType: TEXT_MIME_TYPE,
      fileSizeBytes: bytes.length,
      reportDate: report.reportDate ?? null,
      reportNumber: null,
    });
    if (!validation.ok || !record) continue;
    const fileHash = sha256(bytes);
    record.fileHash = fileHash;
    const stored = await storeUploadBytes({
      consumerId: session.consumerId,
      sessionId: session.id,
      bureau,
      fileName,
      fileType: TEXT_MIME_TYPE,
      bytes,
    });
    record.stored = stored.stored;
    record.s3Key = stored.s3Key;
    session.uploadSlots = slots;
    session.uploadRecords.push(record);
    const generation = randomUUID();
    registerExtractionGeneration(session.id, bureau, generation);
    jobs.push({ bureau, fileName, bytes, generation, fileHash });
  }

  if (session.reportPull) {
    for (const r of fresh) if (r.providerReportId) session.reportPull.lastReportIds[r.bureau as Bureau] = r.providerReportId;
  }

  if (jobs.length > 0) {
    rescanFirstLook(session);
    session.extractionStatus = "reading";
    session.extractionFailureReason = null;
  }
  saveSession(session);
  void maybeFireFirstLookReady(session);

  if (jobs.length > 0) {
    // Fire-and-forget like the upload route; sequential inside so the
    // three runs never race on the session save. The pipeline lands
    // the final status on every exit path.
    void (async () => {
      for (const job of jobs) {
        const current = getSession(session.id) ?? session;
        await runExtractionForSession(current, {
          bureau: job.bureau,
          fileName: job.fileName,
          fileType: TEXT_MIME_TYPE,
          bytes: job.bytes,
          generation: job.generation,
          sourceUploadId: job.fileHash,
        });
      }
    })();
  }

  return {
    imported: jobs.map((j) => j.bureau),
    skippedUnchanged,
    progress: uploadProgress(session),
    extractionStatus: session.extractionStatus,
  };
}
