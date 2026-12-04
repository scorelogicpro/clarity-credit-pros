/**
 * Report upload API — Master Prompt VI.2, VI.1.
 *
 * POST { sessionId, bureau, fileName, fileType, fileSizeBytes,
 *        reportDate?, reportNumber?, fileData?, extraction? }
 * - Validates the file (PDF, image, text (.txt), or Word (.docx),
 *   ≤ 25 MB). When the request carries `fileData` (base64 file bytes)
 *   and storage is configured, the bytes are stored in the private
 *   storage bucket and the record is "s3" with its key; otherwise the
 *   upload is recorded as "session-only" and the UI says so. Never
 *   claim a file is stored in storage when it is not.
 * - Records the bureau slot and "n of 3 uploaded" progress. One
 *   readable report starts a PARTIAL audit immediately.
 * - Merged upload: POST { ..., merged: true } with NO bureau accepts
 *   one file holding all three bureaus. The bytes are stored once
 *   (merged/ key) and one record per bureau is created, all sharing
 *   the file and key; all three slots are marked uploaded. Per-bureau
 *   extraction comes from the extractor's merged-file split
 *   (lib/audit/extract-model.ts: the prompt splits a merged file by
 *   bureau section, one report per bureau found).
 * - Idempotency (B-M-6, P1-4): each upload carries a per-upload
 *   generation token (a UUID minted here, registered with the
 *   extraction pipeline before the run is fired — a run superseded
 *   by a newer upload of the same bureau drops its result instead
 *   of overwriting the newer read), and re-uploading an identical
 *   file (same bureau + same SHA-256 of the bytes) while its read
 *   is in flight or complete returns the existing record with
 *   `duplicate: true` instead of double-processing. After a failed
 *   read the identical file is a retry, not a duplicate, and it
 *   re-processes. The file hash rides on the record's typed
 *   `fileHash` field (UploadRecord, lib/onboarding/upload.ts) and
 *   persists because upload records live in the record_snapshots
 *   whole-aggregate JSON (lib/onboarding/store.ts mirrorSession),
 *   not in typed columns.
 * - The bytes are sniffed (magic bytes, B-m-6, P1-4) before
 *   anything is recorded: a file whose bytes contradict its
 *   declared type is rejected, and a HEIC photo is named as HEIC
 *   with the fix, never silently accepted.
 * - Optional `extraction` rows (structured data from a provider pull or
 *   a parsed report — Session 2 ingestion) are stored with source label
 *   REPORT-SHOWN, keyed by stable permanent ID, and the First Look
 *   scanner runs on them. When no extraction rows exist, First Look
 *   stays PENDING — no placeholder result is ever shown. A corrected
 *   re-upload replaces the bureau's rows (replaceBureaus) instead of
 *   merging beside them, like the real-report pipeline does.
 * - A bureau username/password in the payload is rejected outright.
 */

import { NextResponse } from "next/server";
import { createHash, randomUUID } from "crypto";
import { getSession, saveSession } from "@/lib/onboarding/store";
import { checkRateLimit } from "@/lib/http/rate-limit";
import {
  applyExtractionRows,
  assignPermanentId,
  MAX_UPLOAD_BYTES,
  mergeExtractionRows,
  recordMergedUpload,
  recordUpload,
  rescanFirstLook,
  uploadProgress,
  type UploadRecord,
} from "@/lib/onboarding/upload";
import {
  sniffFileKind,
  sniffMismatchReason,
  storeMergedUploadBytes,
  storeUploadBytes,
} from "@/lib/integrations/file-store";
import {
  decodeReportText,
  DOCX_MIME_TYPE,
  isDocxContainer,
  TEXT_MIME_TYPE,
} from "@/lib/audit/report-text";
import { type Bureau, type ExtractionRow } from "@/lib/onboarding/first-look";
import { BUREAUS } from "@/lib/onboarding/first-look";
import { registerExtractionGeneration, runExtractionForSession } from "@/lib/audit/extraction-pipeline";
import { recordConsent } from "@/lib/foundation/consent";
import { maybeFireFirstLookReady } from "@/lib/onboarding/first-look-fire";
import { recordFirstLookTiming } from "@/lib/onboarding/first-look-notify";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function isBureau(value: unknown): value is Bureau {
  return typeof value === "string" && (BUREAUS as string[]).includes(value);
}

/** SHA-256 of the uploaded bytes, hex — the dedup key (B-M-6). */
function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The file hash carried on a record (typed `fileHash` on
 *  UploadRecord). Null when the record predates hashing. */
function recordFileHash(record: UploadRecord): string | null {
  return record.fileHash ?? null;
}

function attachFileHash(record: UploadRecord, fileHash: string): void {
  record.fileHash = fileHash;
}

/** True when every listed bureau already has a record for this
 *  exact file — a re-uploaded identical file (B-M-6). Only while
 *  the read is in flight ("reading") or complete ("ready"): after
 *  a failed read the identical file is a retry and must
 *  re-process, so a failed or idle status is never a duplicate. */
function isDuplicateUpload(
  session: NonNullable<ReturnType<typeof getSession>>,
  bureaus: Bureau[],
  fileHash: string,
): boolean {
  if (session.extractionStatus !== "ready" && session.extractionStatus !== "reading") return false;
  return bureaus.every((bureau) =>
    session.uploadRecords.some((r) => r.bureau === bureau && recordFileHash(r) === fileHash),
  );
}

export const POST = withJsonErrors(async function POST(request: Request) {
  // FA-006: uploads are heavy (base64 JSON, model reads) and keyed
  // by a bearer session id, so the route is rate-limited before
  // any bytes are decoded.
  const limited = checkRateLimit(request, "upload");
  if (limited) return limited;
  await ensureHydrated();
  const body = (await request.json().catch(() => null)) as {
    sessionId?: string;
    bureau?: string;
    fileName?: string;
    fileType?: string;
    fileSizeBytes?: number;
    reportDate?: string;
    reportNumber?: string;
    /** Base64 file bytes (optional). When present the bytes are
     *  stored in storage if configured; without it the upload is metadata
     *  only and recorded "session-only". */
    fileData?: string;
    /** Merged upload: one file holding all three bureaus. When true,
     *  `bureau` is not required; all three slots are marked uploaded. */
    merged?: boolean;
    extraction?: Partial<ExtractionRow>[];
    bureauUsername?: string;
    bureauPassword?: string;
  } | null;
  if (!body || !body.sessionId) {
    return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  }
  if (body.bureauUsername || body.bureauPassword) {
    // I.10 / VI.2: the platform never receives or stores bureau login
    // credentials. Reject the whole request.
    return NextResponse.json({
      error: "We never ask for your bureau username or password. Upload the report file instead.",
    }, { status: 400 });
  }
  const session = getSession(body.sessionId);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  if (!body.fileName || !body.fileType || typeof body.fileSizeBytes !== "number") {
    return NextResponse.json({ error: "fileName, fileType, and fileSizeBytes are required." }, { status: 400 });
  }

  // Decode file bytes once (shared by both paths). A decode failure,
  // a size mismatch, or an oversize file is rejected before anything
  // is recorded.
  let bytes: Buffer | null = null;
  if (typeof body.fileData === "string" && body.fileData.length > 0) {
    try {
      bytes = Buffer.from(body.fileData, "base64");
    } catch {
      return NextResponse.json({ error: "fileData is not valid base64." }, { status: 400 });
    }
    if (bytes.length !== body.fileSizeBytes) {
      return NextResponse.json(
        { error: "The uploaded bytes do not match the declared file size." },
        { status: 400 },
      );
    }
    if (bytes.length > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "That file is larger than 25 MB." }, { status: 400 });
    }
    // B-m-6 (P1-4): magic-byte sniff before anything is recorded.
    // A file whose bytes contradict its declared type is rejected,
    // and a HEIC photo is named as HEIC with the fix, never
    // silently accepted. Unidentifiable bytes pass: only a positive
    // mismatch rejects.
    if (sniffFileKind(bytes) === "heic") {
      return NextResponse.json(
        {
          error:
            "That photo is in HEIC format (the iPhone default), which doesn't upload yet. Save it as a JPG or PDF first, then upload that file instead.",
        },
        { status: 400 },
      );
    }
    const sniffReason = sniffMismatchReason(body.fileType, bytes);
    if (sniffReason) {
      return NextResponse.json({ error: sniffReason }, { status: 400 });
    }
    // P2-7: text sources are verified by content, not by the
    // declared type. A .txt file must decode as UTF-8 with no
    // binary content (a renamed PNG/ZIP/PDF fails here), and a
    // .docx file must be a real .docx container (ZIP magic +
    // [Content_Types].xml — a renamed ZIP that is not a .docx
    // fails here). The extractor re-checks both before any model
    // call; this is the gate that also keeps bad bytes out of
    // storage. The extracted-text cap is enforced in the extractor,
    // which is where the text length is known.
    if (body.fileType === TEXT_MIME_TYPE) {
      const decoded = decodeReportText(bytes);
      if (!decoded.ok) {
        return NextResponse.json({ error: decoded.reason }, { status: 400 });
      }
    }
    if (body.fileType === DOCX_MIME_TYPE && !isDocxContainer(bytes)) {
      return NextResponse.json(
        {
          error:
            "That file doesn't look like a Word document — it isn't a .docx file. Upload the original .docx file again.",
        },
        { status: 400 },
      );
    }
  }

  // Merged path: one file, all three bureaus. Bytes are stored once
  // (merged/ key) and the key is applied to all three records.
  if (body.merged === true) {
    const { slots, records, validation } = recordMergedUpload(session.uploadSlots, {
      fileName: body.fileName,
      fileType: body.fileType,
      fileSizeBytes: body.fileSizeBytes,
      reportDate: body.reportDate ?? null,
      reportNumber: body.reportNumber ?? null,
    });
    if (!validation.ok || records.length === 0) {
      return NextResponse.json({ error: validation.reason ?? "Upload rejected." }, { status: 400 });
    }
    // B-M-6 (P1-4): an identical merged file already read (or
    // being read) is a duplicate — return the existing records
    // and do not double-process. A metadata-only upload carries
    // no bytes, so it has no hash and is never deduped.
    const fileHash = bytes ? sha256Hex(bytes) : null;
    if (fileHash && isDuplicateUpload(session, [...BUREAUS], fileHash)) {
      const existing = session.uploadRecords.filter(
        (r) => recordFileHash(r) === fileHash && (BUREAUS as string[]).includes(r.bureau),
      );
      return NextResponse.json({
        upload: existing[0] ?? records[0],
        uploads: existing.length > 0 ? existing : records,
        merged: true,
        slots: session.uploadSlots,
        progress: uploadProgress(session),
        firstLook: session.firstLook,
        extractionStatus: session.extractionStatus,
        duplicate: true,
      });
    }
    if (fileHash) {
      for (const record of records) attachFileHash(record, fileHash);
    }
    if (bytes) {
      const stored = await storeMergedUploadBytes({
        consumerId: session.consumerId,
        sessionId: session.id,
        fileName: body.fileName,
        fileType: body.fileType,
        bytes,
      });
      for (const record of records) {
        record.stored = stored.stored;
        record.s3Key = stored.s3Key;
      }
    }
    session.uploadSlots = slots;
    session.uploadRecords.push(...records);
    finishUpload(session, body);
    // First Look ready (VI.1, VI.7 — Tier 4, S1-16): see the single
    // path below — the scan may already be ready from supplied rows.
    void maybeFireFirstLookReady(session);
    // Real-report extraction (Pass 1, Wave 2): the file bytes are
    // read by one model call while the route has them. Fire-and-
    // forget — the response returns immediately with status
    // "reading" and the wizard polls GET /api/onboarding/extraction.
    // The pipeline sets the final status on every exit path, so the
    // session is never left in "reading". Bytes are dropped after
    // extraction; the storage path above is unchanged.
    session.extractionStatus = "reading";
    session.extractionFailureReason = null;
    saveSession(session);
    // With no bytes (metadata-only upload) the pipeline records the
    // failure — "No file bytes were received — upload the file
    // again." — and the wizard's poll sees it.
    // B-M-6 (P1-4): the generation token — minted per upload,
    // registered before the run is fired, so a newer upload of
    // the same bureaus supersedes this run instead of racing it.
    const generation = randomUUID();
    registerExtractionGeneration(session.id, "merged", generation);
    void runExtractionForSession(session, {
      bureau: "merged",
      fileName: body.fileName,
      fileType: body.fileType,
      bytes,
      generation,
      // Shared source-upload id (defect 1, 2026-11-21): the file
      // hash links every per-bureau record this merged file
      // produces back to the one upload.
      sourceUploadId: fileHash ?? undefined,
    });
    return NextResponse.json({
      upload: records[0],
      uploads: records,
      merged: true,
      slots: session.uploadSlots,
      progress: uploadProgress(session),
      firstLook: session.firstLook,
      extractionStatus: session.extractionStatus,
      generation,
    });
  }

  if (!isBureau(body.bureau)) {
    return NextResponse.json({ error: "bureau, fileName, fileType, and fileSizeBytes are required." }, { status: 400 });
  }

  const { slots, record, validation } = recordUpload(session.uploadSlots, {
    bureau: body.bureau,
    fileName: body.fileName,
    fileType: body.fileType,
    fileSizeBytes: body.fileSizeBytes,
    reportDate: body.reportDate ?? null,
    reportNumber: body.reportNumber ?? null,
  });
  if (!validation.ok || !record) {
    return NextResponse.json({ error: validation.reason ?? "Upload rejected." }, { status: 400 });
  }
  // B-M-6 (P1-4): an identical file for this bureau, already read
  // (or being read), is a duplicate — return the existing record
  // and do not double-process. After a failed read the identical
  // file is a retry and re-processes (see isDuplicateUpload).
  const fileHash = bytes ? sha256Hex(bytes) : null;
  if (fileHash && isDuplicateUpload(session, [body.bureau], fileHash)) {
    const existing = session.uploadRecords.find(
      (r) => r.bureau === body.bureau && recordFileHash(r) === fileHash,
    );
    return NextResponse.json({
      upload: existing ?? record,
      slots: session.uploadSlots,
      progress: uploadProgress(session),
      firstLook: session.firstLook,
      extractionStatus: session.extractionStatus,
      duplicate: true,
    });
  }
  if (fileHash) attachFileHash(record, fileHash);
  // File bytes, when supplied: store them in storage when configured. A
  // storage failure never loses the upload — the record stays
  // "session-only" and the UI says so.
  if (bytes) {
    const stored = await storeUploadBytes({
      consumerId: session.consumerId,
      sessionId: session.id,
      bureau: body.bureau,
      fileName: body.fileName,
      fileType: body.fileType,
      bytes,
    });
    record.stored = stored.stored;
    record.s3Key = stored.s3Key;
  }
  session.uploadSlots = slots;
  session.uploadRecords.push(record);
  finishUpload(session, body);

  // First Look ready (VI.1, VI.7 — Tier 4, S1-16): when the scan
  // became ready from rows supplied with the upload, announce it.
  // Fire-and-forget so the upload response is not delayed by the
  // notification send; the session records whether it fired.
  void maybeFireFirstLookReady(session);

  // Real-report extraction (Pass 1, Wave 2) — see the merged path
  // above: fire-and-forget from the request bytes, status "reading"
  // in the response, the pipeline lands the final state.
  session.extractionStatus = "reading";
  session.extractionFailureReason = null;
  saveSession(session);
  // B-M-6 (P1-4): the generation token — see the merged path.
  const generation = randomUUID();
  registerExtractionGeneration(session.id, body.bureau, generation);
  void runExtractionForSession(session, {
    bureau: body.bureau,
    fileName: body.fileName,
    fileType: body.fileType,
    bytes,
    generation,
    // Shared source-upload id (defect 1, 2026-11-21) — see the
    // merged path above.
    sourceUploadId: fileHash ?? undefined,
  });

  return NextResponse.json({
    upload: record,
    slots: session.uploadSlots,
    progress: uploadProgress(session),
    firstLook: session.firstLook,
    extractionStatus: session.extractionStatus,
    generation,
  });
});

/**
 * Shared tail of both upload paths: merge any supplied extraction
 * rows (never invented here), re-scan First Look from the stored
 * rows, and save the session. Extraction rows without a bureau are
 * skipped on the merged path (there is no single bureau to fall back
 * to); on the single path the uploaded bureau is the fallback.
 *
 * `prebuiltRows` is the real-report path: rows already built from
 * validated extraction (lib/audit/extraction-pipeline.ts) replace
 * the `extraction` payload — the scan itself is shared either way
 * via applyExtractionRows.
 */
function finishUpload(
  session: NonNullable<ReturnType<typeof getSession>>,
  body: { extraction?: Partial<ExtractionRow>[]; bureau?: string },
  prebuiltRows?: ExtractionRow[],
): void {
  // Consent capture (I.6, I.10 — Tier 1): uploading a report IS the
  // granting act for `credit_report_upload_and_analysis` — the wizard's
  // documents step presents the upload as "upload your reports so we
  // can read and analyze them", and nothing is read until the consumer
  // uploads. Recording is idempotent: the first upload records it, a
  // second upload returns the same active record. Preparation consent
  // only — it never implies submission or mailing consent.
  recordConsent({ consumerId: session.consumerId, scope: "credit_report_upload_and_analysis" });
  if (prebuiltRows) {
    applyExtractionRows(session, prebuiltRows);
    saveSession(session);
    return;
  }
  if (Array.isArray(body.extraction)) {
    const rows: ExtractionRow[] = [];
    for (const raw of body.extraction) {
      // A null last four is a real row (the report prints no account
      // number — chain fix round 2); only a missing name or a
      // non-string, non-null last four is dropped.
      if (!raw || typeof raw.accountName !== "string" || (typeof raw.accountLastFour !== "string" && raw.accountLastFour !== null)) continue;
      const bureau = isBureau(raw.bureau) ? raw.bureau : isBureau(body.bureau) ? body.bureau : null;
      if (!bureau) continue;
      rows.push({
        permanentId: raw.permanentId ?? assignPermanentId(bureau, "AC", raw.accountLastFour, raw.accountName),
        bureau,
        accountName: raw.accountName,
        accountLastFour: raw.accountLastFour,
        accountType: typeof raw.accountType === "string" ? raw.accountType : "account",
        status: typeof raw.status === "string" ? raw.status : "",
        category: raw.category ?? "other",
        statusCurrentWithLateMarks: raw.statusCurrentWithLateMarks,
        pastDueGreaterThanBalance: raw.pastDueGreaterThanBalance,
        closedStillUpdating: raw.closedStillUpdating,
        chargeOffMissingDofd: raw.chargeOffMissingDofd,
        pastReportingPeriod: raw.pastReportingPeriod,
        missingExpectedDate: raw.missingExpectedDate,
        sourceLabel: "REPORT-SHOWN",
      });
    }
    // B-M-6 (P1-4): a corrected re-upload replaces the bureau's
    // rows instead of merging beside them — the incoming rows'
    // bureaus are dropped from the stored rows first (the same
    // replaceBureaus the real-report pipeline applies), so the old
    // row never survives as a first-wins merge.
    const coveredBureaus = [...new Set(rows.map((r) => r.bureau))];
    session.extractionRows = mergeExtractionRows(
      session.extractionRows.filter((r) => !coveredBureaus.includes(r.bureau)),
      rows,
    );
  }

  // The scan is the shared tail (rescanFirstLook): reports received
  // come from the bureaus actually read (bureausRead), never from
  // slot status, and a bytes-only upload (read still in flight)
  // leaves the scan PENDING instead of fabricating a ready-zero
  // First Look (defects 1 and 2, 2026-11-21).
  rescanFirstLook(session);
  // VI.1 90-second timing (Tier 4, S1-16) — the legacy path scans
  // directly rather than through applyExtractionRows, so the timing
  // is recorded here too.
  recordFirstLookTiming(session);
  saveSession(session);
}
