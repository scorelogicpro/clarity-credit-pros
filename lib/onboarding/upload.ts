/**
 * Guided upload flow + authorized report pull — Master Prompt VI.2, I.10.
 *
 * Two paths:
 * 1. One-tap authorized pull (default in the spec): the consumer
 *    authorizes a consumer-permissioned credit-data provider, verifies
 *    their identity inside the provider's own hosted flow, and the
 *    provider returns structured report data. The platform stores the
 *    provider's access/refresh token or job reference ONLY — never the
 *    consumer's bureau or AnnualCreditReport.com username or password,
 *    and never replays credentials. In Session 1 the provider is
 *    NOT_CONFIGURED, so every pull request returns "provider_unavailable"
 *    and falls through to manual upload. A pull is NEVER simulated.
 * 2. Guided manual retrieval + upload: the consumer gets reports at
 *    AnnualCreditReport.com and uploads them here (drag-and-drop, file
 *    picker, or phone camera). Drag-and-drop is implemented on both
 *    upload surfaces — the wizard's documents step
 *    (app/onboarding/page.tsx, drop zones call the same upload path
 *    as the picker) and the home page (lib/marketing/report-upload.tsx)
 *    — with the same accept/size validation as the picker path
 *    (P2-7, B-c-1). One readable report starts a PARTIAL
 *    audit immediately; each added report extends it in place.
 *
 * Permanent IDs never change: an ID is a stable hash of bureau + item
 * type + account last four, so adding a second report renumbers nothing
 * (test 23).
 */

import { createHash } from "crypto";
import type { Bureau, ExtractionRow } from "./first-look";
import { BUREAUS, buildReportDates, scanFirstLook } from "./first-look";
import { recordFirstLookTiming } from "./first-look-notify";

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
/** Report files the app accepts (P2-7): PDF, photos, plain text
 *  (.txt), and Word (.docx). The identity-image boxes stay
 *  image-only — this list is reports only. */
export const ACCEPTED_FILE_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;
/** Extensions matching ACCEPTED_FILE_TYPES, for files whose browser
 *  reports no MIME type (or an odd one) — the client pre-check and
 *  this server check both judge such a file by its extension, and
 *  the magic-byte sniff (lib/integrations/file-store.ts) is what
 *  actually verifies the bytes. */
export const ACCEPTED_REPORT_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".webp", ".txt", ".docx"] as const;

export type ReportSlotStatus = "empty" | "uploaded" | "needs_retake";

export interface ReportSlot {
  bureau: Bureau;
  status: ReportSlotStatus;
  fileName: string | null;
  reportDate: string | null;
  /** Report number, masked to last four (I.7). Null when not supplied. */
  reportNumberLastFour: string | null;
  /** Page count detected from the file itself (VI.2 step 5 —
   *  `detectPageCount`); null when the file's structure cannot be
   *  counted, or for a merged file: the extractor splits a merged
   *  file by bureau section (content, not pages), so the file's
   *  total page count cannot be attributed to one bureau. Never guessed. */
  pageCount: number | null;
  /** Unreadable pages, each with a retake action (VI.2 step 5). */
  unreadablePages: number[];
}

export interface UploadRecord {
  bureau: Bureau;
  fileName: string;
  fileType: string;
  fileSizeBytes: number;
  reportDate: string | null;
  reportNumberLastFour: string | null;
  uploadedAt: string;
  /**
   * Storage state. When storage is configured the route stores the
   * file bytes in the private bucket and `stored` is "stored" with
   * the object key; otherwise the metadata is recorded in the
   * session and the file is held for this session only
   * ("session-only", `s3Key` null). The UI says which one
   * happened. Never claim a file is stored when it is not.
   * Records written before the wave-5 rename carry the legacy
   * value "s3" for stored — readers alias it (see
   * `normalizeStoredState` in lib/integrations/file-store.ts).
   */
  stored: "session-only" | "stored" | "s3";
  /** Object key when `stored` is "stored" (or the legacy "s3"), else null. */
  s3Key: string | null;
  /** True when this record comes from one merged file holding all
   *  three bureaus (2026-11-19: the app accepts a merged 3-bureau
   *  report as well as three separate files). A merged file produces
   *  one record per bureau, all sharing the same file and S3 key.
   *  Per-bureau extraction comes from the extractor's merged-file
   *  split (lib/audit/extract-model.ts: the prompt splits a merged
   *  file by bureau section and attributes every item to the bureau
   *  it appears under) — the §6.8 comparison then runs on those
   *  per-bureau documents like any other. */
  merged: boolean;
  /** SHA-256 of the uploaded bytes, hex — the dedup key (B-M-6,
   *  P1-4): re-uploading the identical file for the same bureau
   *  returns the existing record instead of double-processing.
   *  Absent when the record predates hashing or the upload carried
   *  no bytes (metadata-only). */
  fileHash?: string;
}

export function emptySlots(): ReportSlot[] {
  return BUREAUS.map((bureau) => ({
    bureau,
    status: "empty",
    fileName: null,
    reportDate: null,
    reportNumberLastFour: null,
    pageCount: null,
    unreadablePages: [],
  }));
}

/**
 * What the upload card may claim — the single source of truth for
 * "received" (defect 1, 2026-11-21, second half). The first half
 * made `bureausRead()` the truth downstream (First Look, audit,
 * game plan) and reconciled the slots after a read — but the Step 3
 * upload card kept reading the slots through `uploadProgress`, and
 * the wizard page kept the upload-time label in client state, so a
 * merged file holding only Equifax still showed "3 of 3 uploaded"
 * on the card while every downstream page truthfully said 1 of 3.
 *
 * The count now comes from the READ result, never from slot status:
 * - A read has settled (status "ready" or "failed", or segments are
 *   stored): `uploaded` is the number of bureaus actually read
 *   (`bureausRead`), and each bureau is "received" or "not-received"
 *   from that same source. A failed first read shows 0, never the
 *   three slots the file was offered for.
 * - No read has settled and the latest upload was a merged file:
 *   the file was offered for all three bureaus but none is confirmed
 *   yet, so the card must not claim any bureau: label "File
 *   received", uploaded 0, every bureau "awaiting-read".
 * - No read has settled and the uploads are separate files: each
 *   slot IS that bureau's file, so the slot count is honest.
 * Callers pass the session (or a session-like object); a caller with
 * no upload records gets the legacy slot count, documented as a
 * fallback — the server routes always pass the session.
 */
export type UploadCardBureauState = "received" | "awaiting-read" | "not-received";

export interface UploadProgressBureau {
  bureau: Bureau;
  state: UploadCardBureauState;
  fileName: string | null;
  reportDate: string | null;
  pageCount: number | null;
  unreadablePages: number[];
}

export interface UploadProgressInput {
  uploadSlots: ReportSlot[];
  reportDocuments?: { bureau: Bureau }[];
  extractionRows: ExtractionRow[];
  extractionStatus?: string;
  uploadRecords?: { merged?: boolean; uploadedAt: string; fileName: string }[];
}

export interface UploadProgress {
  uploaded: number;
  total: number;
  label: string;
  partial: boolean;
  /** Bureaus with a stored report segment — the read truth. */
  received: Bureau[];
  /** A read is in flight. */
  reading: boolean;
  /** A read has finished (ready or failed) or segments are stored. */
  readSettled: boolean;
  /** The latest upload was a merged file whose read has not settled. */
  mergedPending: boolean;
  perBureau: UploadProgressBureau[];
}

export function uploadProgress(input: UploadProgressInput): UploadProgress {
  const received = bureausRead({
    reportDocuments: input.reportDocuments,
    extractionRows: input.extractionRows,
  });
  const reading = input.extractionStatus === "reading";
  const readSettled =
    input.extractionStatus === "ready" || input.extractionStatus === "failed" || received.length > 0;
  // The latest upload record decides whether a merged file is still
  // pending: a merged upload marks all three slots at upload time,
  // so slot status over-claims until the read settles. A later
  // separate upload supersedes it — only the newest record counts.
  const latestRecord = [...(input.uploadRecords ?? [])].sort((a, b) =>
    a.uploadedAt < b.uploadedAt ? 1 : a.uploadedAt > b.uploadedAt ? -1 : 0,
  )[0];
  const mergedPending = !readSettled && latestRecord?.merged === true;
  const slotUploaded = input.uploadSlots.filter((s) => s.status === "uploaded").length;
  const slotByBureau = new Map(input.uploadSlots.map((s) => [s.bureau, s]));
  const mergedFileName = mergedPending ? (latestRecord?.fileName ?? null) : null;

  let label: string;
  let uploaded: number;
  let perBureau: UploadProgressBureau[];
  if (readSettled) {
    uploaded = received.length;
    label = `${received.length} of 3 uploaded`;
    perBureau = BUREAUS.map((bureau) => {
      const slot = slotByBureau.get(bureau);
      const isReceived = received.includes(bureau);
      return {
        bureau,
        state: isReceived ? ("received" as const) : ("not-received" as const),
        // File details only for a bureau the read actually found:
        // a non-read bureau's slot may still say "uploaded" (the
        // file was offered for it), and showing that file as its
        // report would repeat the over-claim.
        fileName: isReceived ? (slot?.fileName ?? null) : null,
        reportDate: isReceived ? (slot?.reportDate ?? null) : null,
        pageCount: isReceived ? (slot?.pageCount ?? null) : null,
        unreadablePages: isReceived ? (slot?.unreadablePages ?? []) : [],
      };
    });
  } else if (mergedPending) {
    uploaded = 0;
    label = "File received";
    perBureau = BUREAUS.map((bureau) => ({
      bureau,
      state: "awaiting-read" as const,
      fileName: mergedFileName,
      reportDate: null,
      pageCount: null,
      unreadablePages: [],
    }));
  } else {
    uploaded = slotUploaded;
    label = `${slotUploaded} of 3 uploaded`;
    perBureau = BUREAUS.map((bureau) => {
      const slot = slotByBureau.get(bureau);
      const offered = slot?.status === "uploaded" || slot?.status === "needs_retake";
      return {
        bureau,
        state: offered ? ("awaiting-read" as const) : ("not-received" as const),
        fileName: offered ? (slot?.fileName ?? null) : null,
        reportDate: offered ? (slot?.reportDate ?? null) : null,
        pageCount: offered ? (slot?.pageCount ?? null) : null,
        unreadablePages: slot?.unreadablePages ?? [],
      };
    });
  }
  return {
    uploaded,
    total: 3,
    label,
    // One readable report starts a PARTIAL audit immediately (VI.2.7).
    partial: uploaded >= 1 && uploaded < 3,
    received,
    reading,
    readSettled,
    mergedPending,
    perBureau,
  };
}

export interface FileValidation {
  ok: boolean;
  reason?: string;
}

export function validateUploadFile(file: { name: string; type: string; size: number }): FileValidation {
  // Accept by declared MIME type OR by extension: some browsers
  // report an empty type, and a picked file can carry a valid type
  // with an odd name. The extension is only the admission check —
  // the magic-byte sniff (and, for .txt/.docx, the content checks
  // in the upload route and the extractor) verify the bytes.
  const typeOk = (ACCEPTED_FILE_TYPES as readonly string[]).includes(file.type.toLowerCase());
  const extensionOk = ACCEPTED_REPORT_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext));
  if (!typeOk && !extensionOk) {
    return { ok: false, reason: `Only PDF, image, text (.txt), and Word (.docx) files are accepted; received ${file.type || "an unknown type"}.` };
  }
  if (file.size <= 0) return { ok: false, reason: "That file looks empty. Choose the report file again." };
  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, reason: "That file is larger than 25 MB. Save the report as a smaller PDF and try again." };
  }
  return { ok: true };
}

export function maskReportNumber(reportNumber: string): string {
  const digits = reportNumber.replace(/\D/g, "");
  if (digits.length < 4) return "••••";
  return `•••• ${digits.slice(-4)}`;
}

export function recordUpload(
  slots: ReportSlot[],
  input: { bureau: Bureau; fileName: string; fileType: string; fileSizeBytes: number; reportDate?: string | null; reportNumber?: string | null },
): { slots: ReportSlot[]; record: UploadRecord; validation: FileValidation } {
  const validation = validateUploadFile({ name: input.fileName, type: input.fileType, size: input.fileSizeBytes });
  if (!validation.ok) return { slots, record: null as unknown as UploadRecord, validation };
  const record: UploadRecord = {
    bureau: input.bureau,
    fileName: input.fileName,
    fileType: input.fileType,
    fileSizeBytes: input.fileSizeBytes,
    reportDate: input.reportDate ?? null,
    reportNumberLastFour: input.reportNumber ? maskReportNumber(input.reportNumber) : null,
    uploadedAt: new Date().toISOString(),
    stored: "session-only",
    s3Key: null,
    merged: false,
  };
  const next = slots.map((s) =>
    s.bureau === input.bureau
      ? { ...s, status: "uploaded" as ReportSlotStatus, fileName: input.fileName, reportDate: record.reportDate, reportNumberLastFour: record.reportNumberLastFour }
      : s,
  );
  return { slots: next, record, validation };
}

/**
 * Record ONE merged file that holds all three bureaus. The file is
 * validated once; every bureau slot is marked uploaded and one record
 * per bureau is returned, all sharing the same file (and later the
 * same S3 key — the bytes are stored once, under a `merged/` key).
 * The file's report date / number, when supplied, apply to all three.
 */
export function recordMergedUpload(
  slots: ReportSlot[],
  input: { fileName: string; fileType: string; fileSizeBytes: number; reportDate?: string | null; reportNumber?: string | null },
): { slots: ReportSlot[]; records: UploadRecord[]; validation: FileValidation } {
  const validation = validateUploadFile({ name: input.fileName, type: input.fileType, size: input.fileSizeBytes });
  if (!validation.ok) return { slots, records: [], validation };
  const uploadedAt = new Date().toISOString();
  const reportNumberLastFour = input.reportNumber ? maskReportNumber(input.reportNumber) : null;
  const records: UploadRecord[] = BUREAUS.map((bureau) => ({
    bureau,
    fileName: input.fileName,
    fileType: input.fileType,
    fileSizeBytes: input.fileSizeBytes,
    reportDate: input.reportDate ?? null,
    reportNumberLastFour,
    uploadedAt,
    stored: "session-only",
    s3Key: null,
    merged: true,
  }));
  const next = slots.map((s) => ({
    ...s,
    status: "uploaded" as ReportSlotStatus,
    fileName: input.fileName,
    reportDate: input.reportDate ?? null,
    reportNumberLastFour,
  }));
  return { slots: next, records, validation };
}

/** Mark specific pages unreadable; the slot becomes "needs a retake". */
export function markPagesUnreadable(slots: ReportSlot[], bureau: Bureau, pages: number[]): ReportSlot[] {
  return slots.map((s) =>
    s.bureau === bureau ? { ...s, status: "needs_retake" as ReportSlotStatus, unreadablePages: pages } : s,
  );
}

/**
 * Count the pages of an uploaded file, from the file itself — never
 * from the consumer's word for it (VI.2 step 5: "page count" is
 * detected, not asked). A PDF's page count is read from its own
 * structure (`/Type /Page` entries, not `/Type /Pages`); an image
 * is one page. Any other file, or a PDF whose structure cannot be
 * counted, is null — unknown, never guessed. This is a structural
 * count, not a reading of the report: it says how many pages there
 * are, not what is on them.
 */
export function detectPageCount(fileType: string, bytes: Buffer | null): number | null {
  if (!bytes || bytes.length === 0) return null;
  if (fileType === "application/pdf") {
    const text = bytes.toString("latin1");
    const pages = text.match(/\/Type\s*\/Page(?!s)/g);
    return pages && pages.length > 0 ? pages.length : null;
  }
  if (fileType.startsWith("image/")) return 1;
  // A text or Word file has no page structure — null, never guessed.
  // (The extractor reads text by lines; the document carries the
  // single pseudo-page 1, the same convention as images.)
  return null;
}

/** What the real-report extraction detected about one bureau's file. */
export interface ReportDetection {
  bureau: Bureau;
  /** Report date as printed on the report (ISO), when detected. */
  reportDate?: string | null;
  /** Report/confirmation number, masked to last four, when detected. */
  reportNumberLastFour?: string | null;
  /** Page count from the file structure, when countable. */
  pageCount?: number | null;
}

/**
 * Surface extraction detection on the upload slot (VI.2 step 5):
 * bureau (already the slot's key), report date, report number, and
 * page count as detected from the file. Detection wins over the
 * consumer-supplied upload values: the file is the source. A field
 * the extraction did not detect keeps the upload record's value —
 * it is never cleared to null by an absence.
 */
export function applyDetectionToSlots(slots: ReportSlot[], detection: ReportDetection): ReportSlot[] {
  return slots.map((s) => {
    if (s.bureau !== detection.bureau) return s;
    return {
      ...s,
      reportDate: detection.reportDate ?? s.reportDate,
      reportNumberLastFour: detection.reportNumberLastFour ?? s.reportNumberLastFour,
      pageCount: detection.pageCount ?? s.pageCount,
    };
  });
}

/**
 * Stable permanent ID (Part III §5): bureau + item type + account last
 * four + a distinguishing stable element (creditor / account name, or
 * the masked full account value) when one is supplied, hashed. Two
 * different accounts at the same bureau, same type, sharing a last
 * four MUST NOT share an ID (Tier 1 fix) — the distinguisher is what
 * separates them.
 *
 * BACKWARD COMPATIBILITY: when no distinguisher is supplied the hash
 * is exactly the Session 1 form (`bureau:itemType:lastFour`), so IDs
 * minted before Tier 1 do not change (test 23). Every live call site
 * passes the account name, so new IDs are distinct per account; the
 * 3-argument form survives only for legacy rows and tests.
 */
export function assignPermanentId(
  bureau: Bureau,
  itemType: string,
  accountLastFour: string | null,
  distinguisher?: string,
): string {
  const distinguishing = (distinguisher ?? "").trim();
  const lastFour = accountLastFour ?? "";
  const input = distinguishing
    ? `${bureau}:${itemType}:${lastFour}:${distinguishing}`
    : `${bureau}:${itemType}:${lastFour}`;
  const hash = createHash("sha256").update(input).digest("hex").slice(0, 8).toUpperCase();
  return `${itemType}-${hash}`;
}

/** Stored extraction rows are keyed by permanent ID; adding reports
 *  never re-keys an existing row. Dedupe is on the FULL key — permanent
 *  ID + account name + last four — so two distinct accounts that
 *  (before Tier 1) collided on one permanent ID are never silently
 *  dropped as duplicates of each other. */
export function mergeExtractionRows(
  existing: ExtractionRow[],
  incoming: ExtractionRow[],
): ExtractionRow[] {
  const keyOf = (r: ExtractionRow): string =>
    `${r.permanentId}|${r.accountName}|${r.accountLastFour}`;
  const byKey = new Map(existing.map((r) => [keyOf(r), r]));
  for (const row of incoming) {
    if (!byKey.has(keyOf(row))) byKey.set(keyOf(row), row);
  }
  return [...byKey.values()];
}

/**
 * Bureaus actually read — the single source of truth for "received"
 * (defect 1, 2026-11-21): a bureau counts as received only when a
 * report segment exists for it in the store — a stored report
 * document or stored extraction rows — never because a slot was
 * marked "uploaded" at upload time. A merged file marks all three
 * slots uploaded before any read, so slot status over-claims: the
 * audit received Equifax only while First Look claimed all three.
 * Every consumer of "received" (First Look, the audit, the upload
 * counter) reads this, so the counter and the parser agree.
 */
export function bureausRead(input: {
  reportDocuments?: { bureau: Bureau }[];
  extractionRows: ExtractionRow[];
}): Bureau[] {
  const read = new Set<Bureau>();
  for (const doc of input.reportDocuments ?? []) read.add(doc.bureau);
  for (const row of input.extractionRows) read.add(row.bureau);
  return BUREAUS.filter((b) => read.has(b));
}

/**
 * Re-scan First Look from the stored rows and documents — the shared
 * scan for the upload route's finishUpload, the real-report pipeline
 * (via applyExtractionRows), and GET /api/onboarding/first-look.
 * `readCompleted` is true only when a read actually completed: the
 * extraction status is "ready", or rows are stored. An upload with
 * bytes only (read still in flight) is NOT complete, so the scan
 * stays PENDING instead of rendering a ready-zero card — the old
 * finishUpload passed `readCompleted: true` unconditionally, which
 * fabricated a ready First Look with 0 accounts before the model
 * had read anything, and the first_look_ready notification fired
 * on those zeros (defect 2, 2026-11-21).
 */
export function rescanFirstLook(session: {
  uploadSlots: ReportSlot[];
  extractionRows: ExtractionRow[];
  firstLook: import("./first-look").FirstLookResult | null;
  reportDocuments?: { bureau: Bureau; reportDate: string }[];
  extractionCounts?: { accounts: number; inquiries: number; publicRecords: number } | null;
  extractionUnattributedItems?: { description: string; reason: string }[];
  extractionStatus?: string;
}): void {
  session.firstLook = scanFirstLook(
    session.extractionRows,
    bureausRead(session),
    buildReportDates({ uploadSlots: session.uploadSlots, reportDocuments: session.reportDocuments ?? [] }),
    {
      readCompleted: session.extractionStatus === "ready" || session.extractionRows.length > 0,
      unattributedItems: session.extractionUnattributedItems,
      inquiriesFound: session.extractionCounts?.inquiries,
      publicRecordsFound: session.extractionCounts?.publicRecords,
    },
  );
}

/**
 * Reconcile upload slots with what the parser actually read (defect
 * 1, 2026-11-21). After a read lands, a slot in `scope` whose bureau
 * has no stored document and no stored rows goes back to "empty":
 * the file was offered for that bureau, but no report segment exists
 * for it, so the slot must not claim an upload the audit cannot see.
 * Bureaus outside `scope` are untouched — a concurrent read of
 * another bureau owns its slot. A bureau with a stored document or
 * rows (e.g. from an earlier successful read) keeps its slot: the
 * report IS on file. The upload records keep the file as the audit
 * trail; only the slot's claim is corrected.
 */
export function reconcileUploadSlots(
  slots: ReportSlot[],
  read: { reportDocuments?: { bureau: Bureau }[]; extractionRows: ExtractionRow[] },
  scope: Bureau[],
): ReportSlot[] {
  const readBureaus = new Set(bureausRead(read));
  return slots.map((s) =>
    s.status === "uploaded" && scope.includes(s.bureau) && !readBureaus.has(s.bureau)
      ? {
          bureau: s.bureau,
          status: "empty" as ReportSlotStatus,
          fileName: null,
          reportDate: null,
          reportNumberLastFour: null,
          pageCount: null,
          unreadablePages: [],
        }
      : s,
  );
}

/**
 * Apply extraction rows to a session and re-scan First Look from the
 * stored rows — the shared tail of the upload route's finishUpload
 * and the real-report extraction pipeline (Pass 1, Wave 2). When
 * `replaceBureaus` is given, rows previously stored for those
 * bureaus are dropped first, so a re-uploaded report replaces its
 * stale rows instead of merging beside them. This mutates the
 * session; the caller saves it. No placeholder result is ever shown:
 * with no rows the scan stays PENDING.
 */
export function applyExtractionRows(
  session: {
    uploadSlots: ReportSlot[];
    extractionRows: ExtractionRow[];
    firstLook: import("./first-look").FirstLookResult | null;
    reportDocuments?: { bureau: Bureau; reportDate: string }[];
    uploadRecords?: { uploadedAt: string }[];
    createdAt?: string;
    firstLookTiming?: import("./store").FirstLookTiming | null;
    /** Read context for the First Look scan (chain fix round 2):
     *  the read's status, its counts, and its unattributed items —
     *  so a completed read with zero account rows still renders a
     *  First Look instead of "being prepared" forever. */
    extractionCounts?: { accounts: number; inquiries: number; publicRecords: number } | null;
    extractionUnattributedItems?: { description: string; reason: string }[];
    extractionStatus?: string;
  },
  rows: ExtractionRow[],
  replaceBureaus?: Bureau[],
): void {
  let existing = session.extractionRows;
  if (replaceBureaus && replaceBureaus.length > 0) {
    existing = existing.filter((r) => !replaceBureaus.includes(r.bureau));
  }
  session.extractionRows = mergeExtractionRows(existing, rows);
  // The scan is the shared tail (rescanFirstLook): reports received
  // come from the bureaus actually read (bureausRead), never from
  // slot status — see bureausRead (defect 1, 2026-11-21).
  rescanFirstLook(session);
  // VI.1 90-second timing (Tier 4, S1-16): first upload -> First
  // Look ready. Set once, when the scan first becomes ready. The
  // structural session here carries the fields the timing needs
  // (uploadRecords / createdAt / firstLookTiming) when the caller
  // passes a real OnboardingSession; a bare test session without
  // them records no timing rather than inventing one.
  if (session.uploadRecords !== undefined && session.createdAt !== undefined && session.firstLookTiming !== undefined) {
    recordFirstLookTiming({
      firstLook: session.firstLook,
      uploadRecords: session.uploadRecords,
      createdAt: session.createdAt,
      firstLookTiming: session.firstLookTiming,
    });
  }
}

// --- Authorized report pull (VI.2 primary path) -------------------------

export type PullAuthorization = {
  /** Recorded consent: purpose, provider, date, time, scope (I.10). */
  purpose: string;
  provider: string;
  grantedAt: string;
  scope: "one-time" | "standing";
};

export type PullRequest =
  | { status: "authorization_required"; message: string }
  | { status: "provider_unavailable"; fallback: "manual_upload"; message: string }
  | { status: "rejected_credentials"; message: string };

/**
 * Request a one-tap authorized pull. In Session 1 the provider is
 * NOT_CONFIGURED, so this always falls through to manual upload and
 * never simulates a pull or a result (test 21). A pull without a
 * recorded authorization is refused before anything else happens.
 * Any payload carrying a bureau username/password is rejected outright:
 * the platform never receives, requests, or stores consumer bureau
 * credentials (I.10, VI.2).
 */
export function requestReportPull(input: {
  authorization: PullAuthorization | null;
  carriesCredentials?: boolean;
}): PullRequest {
  if (input.carriesCredentials) {
    return {
      status: "rejected_credentials",
      message:
        "We never ask for your bureau username or password. Use the manual upload path instead, or authorize the pull inside the provider's own flow.",
    };
  }
  if (!input.authorization) {
    return {
      status: "authorization_required",
      message:
        "A report pull needs your recorded authorization first. You can authorize it here, or get your reports yourself and upload them.",
    };
  }
  return {
    status: "provider_unavailable",
    fallback: "manual_upload",
    message:
      "The report provider is not connected yet, so the pull cannot run. Get your reports at AnnualCreditReport.com and upload them here instead — one report is enough to start.",
  };
}
