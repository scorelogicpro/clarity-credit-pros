/**
 * File byte store — object storage behind the existing document metadata.
 *
 * The metadata stores never held bytes: `UploadRecord` records a
 * report upload as "session-only" and `DisputeDocument.body` carries
 * the letter text in the Postgres snapshot. This module is the byte
 * layer on top of them: uploaded report files and generated dispute
 * letters go to a private object-storage bucket, and the metadata
 * record carries the storage key ONLY after the provider answers 200.
 *
 * STORAGE PROVIDER (2026-11-20): the live provider is **Supabase
 * Storage** — part of the Supabase project already connected to
 * this app, no card on file, bucket created lazily (private) on
 * first upload. **S3 is kept as the later alternative**: set
 * `STORAGE_PROVIDER=s3` and the same keys, contracts, and routes
 * run against the S3 client instead (see lib/integrations/s3-client.ts).
 * Nothing in this module is provider-specific except the transport
 * call itself.
 *
 * Naming note: the persisted contract used to say "s3" — the
 * `StoredState` value `"s3"`, the `s3Key` record fields, and
 * `archiveLetterToS3` — because those values are already stored in
 * session snapshots, API responses, and the wizard. The success
 * value is now `"stored"` (wave 5, audit M2): it means "stored in
 * the configured object store" (Supabase Storage by default, S3
 * when STORAGE_PROVIDER=s3), not "stored in AWS S3". Records
 * written before the rename still carry `"s3"` — `normalizeStoredState`
 * aliases it to `"stored"` on read, so old records still render as
 * stored. The `s3Key` field name and `archiveLetterToS3` are kept:
 * renaming a field name would break stored records for no
 * behaviour gain.
 *
 * Rules:
 * - Keys are built here and nowhere else. Uploads live under
 *   `uploads/<consumer>/<session>/<bureau>/<file>`; letters under
 *   `letters/<consumer>/<document>/v<version>.txt`. File names are
 *   sanitized (no path separators, no `..`); download keys are
 *   validated against the same prefixes, so a crafted file name can
 *   never escape them.
 * - When storage is unconfigured, every store call degrades to
 *   "session-only" — the metadata record is still saved and the
 *   document is never lost. A failed upload degrades the same way.
 *   Nothing is ever recorded as stored without a provider 200.
 * - Downloads are signed GET URLs (15 minutes) generated
 *   server-side. No public URL is ever produced and no raw bytes
 *   are proxied through an unauthenticated route (see
 *   app/api/documents/[id]/download/route.ts, which checks the
 *   session's consumer against the document's consumer).
 * - Consent, redaction, vault, and the "not mail-ready" rule are
 *   unchanged: this module stores bytes only; it never re-decides
 *   what may be stored or sent. Upload bytes are accepted only inside
 *   an existing consented onboarding session (the upload route
 *   requires a session id); letter bytes are archived only after the
 *   consumer signs (the engine calls archiveLetterToS3 from
 *   signAndSend). Draft letters that are never signed are not
 *   archived — their body lives in the Postgres snapshot.
 */

import {
  getS3Config,
  isS3Configured,
  presignGetUrl,
  putObject as putObjectS3,
  getObject as getObjectS3,
  deleteObject as deleteObjectS3,
  S3_PRESIGN_EXPIRES_SECONDS,
  type S3Error,
} from "./s3-client";
import {
  createSignedUrl,
  deleteObject as deleteObjectSupabase,
  getObject as getObjectSupabase,
  getSupabaseStorageConfig,
  isSupabaseStorageConfigured,
  putObject as putObjectSupabase,
  SUPABASE_STORAGE_PRESIGN_EXPIRES_SECONDS,
} from "./supabase-storage-client";
import { MAX_UPLOAD_BYTES, validateUploadFile } from "@/lib/onboarding/upload";
import type { Bureau } from "@/lib/onboarding/first-look";

export const S3_UPLOAD_PREFIX = "uploads";
export const S3_LETTER_PREFIX = "letters";
export const S3_IDENTITY_PREFIX = "identity";
export const S3_CORRESPONDENCE_PREFIX = "correspondence";

/** What the first bytes of a file say it is (B-m-6, P1-4): the
 *  declared MIME type is a claim; the magic bytes are evidence.
 *  Only a positive identification counts — "unknown" means the
 *  bytes are too short or match no known header, and the caller
 *  falls back to the declared type rather than rejecting a file
 *  it cannot identify. HEIC is identified on purpose: an iPhone
 *  photo renamed to .jpg still carries an `ftypheic` box, and the
 *  caller can then say so in plain words instead of failing with
 *  a generic type error. ZIP is identified because a .docx IS a ZIP
 *  (its magic bytes are `PK\x03\x04`); the [Content_Types].xml
 *  check that separates a real .docx from any other ZIP lives in
 *  lib/audit/report-text.ts, not here. Plain text has no magic
 *  bytes and is never positively identified — a .txt claim is
 *  checked by the UTF-8/binary validation there instead. */
export type SniffedFileKind = "pdf" | "png" | "jpeg" | "webp" | "heic" | "zip" | "text" | "docx" | "unknown";

export function sniffFileKind(bytes: Buffer): SniffedFileKind {
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString("latin1") === "%PDF") return "pdf";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("latin1") === "RIFF" &&
    bytes.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "webp";
  }
  // ZIP: `PK\x03\x04` local-file-header magic. A .docx carries
  // this; so does any other ZIP — the caller pairs this with the
  // [Content_Types].xml check before calling a file a .docx.
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
  ) {
    return "zip";
  }
  // HEIC/HEIF: an `ftyp` box whose brand is heic/heix/hevc/mif1.
  // The brand sits at offset 8, right after the 4-byte box size
  // and the 4-byte `ftyp` marker.
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString("latin1") === "ftyp") {
    const brand = bytes.subarray(8, 12).toString("latin1");
    if (brand === "heic" || brand === "heix" || brand === "hevc" || brand === "hevx" || brand === "mif1" || brand === "msf1") {
      return "heic";
    }
  }
  return "unknown";
}

/** The file kind a declared MIME type claims. Null when the type
 *  is not one this app accepts — the caller reports that itself.
 *  "text" and "docx" are claims only: sniffFileKind never returns
 *  them (text has no magic bytes; a .docx sniffs as "zip"), so the
 *  mismatch check below treats a zip sniff as consistent with a
 *  .docx claim, and a .txt claim is verified by the UTF-8/binary
 *  validation in lib/audit/report-text.ts. */
export function kindForMimeType(fileType: string): SniffedFileKind | null {
  switch (fileType.toLowerCase()) {
    case "application/pdf":
      return "pdf";
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpeg";
    case "image/webp":
      return "webp";
    case "text/plain":
      return "text";
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
      return "docx";
    default:
      return null;
  }
}

/** Plain-words reason when the bytes contradict the declared
 *  type, or null when they agree (or the bytes say nothing
 *  identifiable). A renamed non-PDF/non-image with a PDF MIME
 *  type is caught here (B-m-6); a HEIC file renamed to .jpg is
 *  named as HEIC, with the fix, instead of a generic rejection. */
export function sniffMismatchReason(fileType: string, bytes: Buffer): string | null {
  const claimed = kindForMimeType(fileType);
  if (claimed === null) return null;
  const sniffed = sniffFileKind(bytes);
  if (sniffed === "unknown" || sniffed === claimed) return null;
  // A Word document IS a ZIP — its magic bytes are PK, so a .docx
  // claim is consistent with a zip sniff. The [Content_Types].xml
  // check (upload route / extractor) is what separates a real .docx
  // from any other ZIP; this function only catches contradictions.
  if (claimed === "docx" && sniffed === "zip") return null;
  if (sniffed === "heic") {
    return "That photo is in HEIC format (the iPhone default). Save it as a JPG or PDF first, then upload that file instead.";
  }
  return "That file doesn't look like the type it claims to be. Upload the original file again.";
}

/** Which object-storage provider file-store routes to. */
export type StorageProvider = "supabase" | "s3";

/**
 * The active provider: `STORAGE_PROVIDER=s3` selects the S3
 * client; anything else (including unset) selects Supabase
 * Storage, the live default.
 */
export function getStorageProvider(): StorageProvider {
  return (process.env.STORAGE_PROVIDER ?? "").trim().toLowerCase() === "s3" ? "s3" : "supabase";
}

/** True only when the active provider is configured. */
export function isStorageConfigured(): boolean {
  return getStorageProvider() === "s3" ? isS3Configured() : isSupabaseStorageConfigured();
}

/** The unconfigured message for the active provider (never a credential). */
function notConfiguredMessage(): string {
  return getStorageProvider() === "s3" ? "S3 storage is not configured." : "Supabase Storage is not configured.";
}

type PutResult = { ok: true } | { ok: false; error: string; detail?: string };

/** Upload one object through the active provider. Success only on a provider 200.
 *  On failure the provider's own error message rides along as `detail`
 *  (server-side diagnostic — never shown to the user as-is). */
async function putToActiveProvider(input: {
  key: string;
  bytes: Buffer;
  contentType: string;
}): Promise<PutResult> {
  if (getStorageProvider() === "s3") {
    const result = await putObjectS3(input);
    return result.ok ? { ok: true } : { ok: false, error: result.error.message };
  }
  const result = await putObjectSupabase(input);
  return result.ok
    ? { ok: true }
    : { ok: false, error: result.error.message, ...(result.error.detail ? { detail: result.error.detail } : {}) };
}

/** File-name sanitizer: no separators, no leading dots, safe chars only. */
export function sanitizeFileName(fileName: string): string {
  const base = (fileName.split(/[\\/]/).pop() ?? "").trim();
  const cleaned = base
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[._]+/, "")
    .slice(0, 100);
  return cleaned.length > 0 ? cleaned : "report";
}

export function buildUploadKey(
  consumerId: string,
  sessionId: string,
  bureau: Bureau,
  fileName: string,
): string {
  return `${S3_UPLOAD_PREFIX}/${consumerId}/${sessionId}/${bureau}/${sanitizeFileName(fileName)}`;
}

/** Key for one merged file holding all three bureaus: the bureau
 *  segment is the literal `merged`, so it can never collide with a
 *  per-bureau upload. */
export function buildMergedUploadKey(
  consumerId: string,
  sessionId: string,
  fileName: string,
): string {
  return `${S3_UPLOAD_PREFIX}/${consumerId}/${sessionId}/merged/${sanitizeFileName(fileName)}`;
}

export function buildLetterKey(consumerId: string, documentId: string, version: number): string {
  return `${S3_LETTER_PREFIX}/${consumerId}/${documentId}/v${version}.txt`;
}

/** Key for one identity image (S3-04b): `identity/<consumer>/<kind>-<name>`,
 *  where kind is "photo-id" or "proof-of-address". Keys are built
 *  here and nowhere else, so a crafted file name can never escape
 *  the prefix. */
export function buildIdentityImageKey(
  consumerId: string,
  kind: "photo-id" | "proof-of-address",
  fileName: string,
): string {
  return `${S3_IDENTITY_PREFIX}/${consumerId}/${kind}-${sanitizeFileName(fileName)}`;
}

/** True only for keys this module builds: uploads/, letters/,
 *  identity/, or correspondence/, no `..`, no backslash, no leading
 *  slash, no empty segment, no control characters. */
export function isValidS3Key(key: string): boolean {
  if (key.length === 0 || key.startsWith("/") || key.includes("\\") || key.includes("..")) return false;
  if (/[\u0000-\u001f\u007f]/.test(key)) return false;
  const segments = key.split("/");
  if (segments.some((s) => s.length === 0)) return false;
  return (
    segments[0] === S3_UPLOAD_PREFIX ||
    segments[0] === S3_LETTER_PREFIX ||
    segments[0] === S3_IDENTITY_PREFIX ||
    segments[0] === S3_CORRESPONDENCE_PREFIX
  );
}

/** Key for one agency correspondence file uploaded by the consumer
 *  (F-S4-17): `correspondence/<consumer>/<agency>-<name>`. Keys are
 *  built here and nowhere else. */
export function buildCorrespondenceKey(
  consumerId: string,
  agencyId: string,
  fileName: string,
): string {
  return `${S3_CORRESPONDENCE_PREFIX}/${consumerId}/${agencyId}-${sanitizeFileName(fileName)}`;
}

/** "stored" means stored in the configured object store
 *  (Supabase Storage by default — see the module header);
 *  "session-only" means the bytes were never stored. */
export type StoredState = "stored" | "session-only";

/**
 * Alias a stored-state value read from an older record or
 * response (M2): records written before the rename carry the
 * legacy `"s3"` success value, which still means stored. Any
 * other value is not stored — never claim a file is stored on
 * an unrecognised value.
 */
export function normalizeStoredState(value: unknown): StoredState {
  return value === "stored" || value === "s3" ? "stored" : "session-only";
}

export interface StoreUploadResult {
  stored: StoredState;
  s3Key: string | null;
  /** Safe reason when the bytes did not reach storage (unconfigured,
   *  invalid file, or a failed upload). Never a credential. */
  error?: string;
  /** Server-side diagnostic: the storage provider's own error
   *  message when one was returned. Never shown to the user as-is;
   *  routes return `error` only. */
  detail?: string;
}

/**
 * Store one uploaded report file. Validates type/size first, then
 * uploads to the active provider when configured. On any failure —
 * unconfigured, invalid file, or an upload that does not return 200 —
 * returns "session-only" with the reason: the metadata record is
 * still saved and the document is never lost. The caller sets the
 * record's `stored` / `s3Key` from this result and nothing else.
 */
export async function storeUploadBytes(input: {
  consumerId: string;
  sessionId: string;
  bureau: Bureau;
  fileName: string;
  fileType: string;
  bytes: Buffer;
}): Promise<StoreUploadResult> {
  const validation = validateUploadFile({ name: input.fileName, type: input.fileType, size: input.bytes.length });
  if (!validation.ok) {
    return { stored: "session-only", s3Key: null, error: validation.reason };
  }
  // B-m-6 (P1-4): the bytes must look like the type they claim.
  // A renamed file fails here and stays "session-only" — the
  // metadata record is still saved and the document is never lost.
  const sniffReason = sniffMismatchReason(input.fileType, input.bytes);
  if (sniffReason) {
    return { stored: "session-only", s3Key: null, error: sniffReason };
  }
  if (!isStorageConfigured()) {
    return { stored: "session-only", s3Key: null, error: notConfiguredMessage() };
  }
  const key = buildUploadKey(input.consumerId, input.sessionId, input.bureau, input.fileName);
  const result = await putToActiveProvider({ key, bytes: input.bytes, contentType: input.fileType });
  if (!result.ok) {
    return { stored: "session-only", s3Key: null, error: result.error, ...(result.detail ? { detail: result.detail } : {}) };
  }
  return { stored: "stored", s3Key: key };
}

/**
 * Store one merged 3-bureau file's bytes once, under the `merged/`
 * key. Same contract as storeUploadBytes: "stored" only on a provider
 * 200, otherwise "session-only" with the reason. The caller applies
 * the returned key to all three per-bureau records.
 */
export async function storeMergedUploadBytes(input: {
  consumerId: string;
  sessionId: string;
  fileName: string;
  fileType: string;
  bytes: Buffer;
}): Promise<StoreUploadResult> {
  const validation = validateUploadFile({ name: input.fileName, type: input.fileType, size: input.bytes.length });
  if (!validation.ok) {
    return { stored: "session-only", s3Key: null, error: validation.reason };
  }
  // B-m-6 (P1-4): as in storeUploadBytes — the bytes must look
  // like the type they claim.
  const sniffReason = sniffMismatchReason(input.fileType, input.bytes);
  if (sniffReason) {
    return { stored: "session-only", s3Key: null, error: sniffReason };
  }
  if (!isStorageConfigured()) {
    return { stored: "session-only", s3Key: null, error: notConfiguredMessage() };
  }
  const key = buildMergedUploadKey(input.consumerId, input.sessionId, input.fileName);
  const result = await putToActiveProvider({ key, bytes: input.bytes, contentType: input.fileType });
  if (!result.ok) {
    return { stored: "session-only", s3Key: null, error: result.error, ...(result.detail ? { detail: result.detail } : {}) };
  }
  return { stored: "stored", s3Key: key };
}

export type ArchiveLetterResult =
  | { ok: true; s3Key: string; storedAt: string }
  | { ok: false; error: S3Error };

/** Identity images (S3-04b): the consumer's actual uploaded photo
 *  ID and proof-of-address images, stored under `identity/`. Only
 *  image bytes (JPEG/PNG/WebP, 10 MB cap) are accepted. The key is
 *  returned ONLY on a provider 200 — when storage is unconfigured
 *  the upload fails honestly with the reason, and the caller must
 *  not record the enclosure as supplied. Nothing is ever recorded
 *  as stored without a provider 200, and no placeholder image is
 *  ever produced. */
export async function storeIdentityImageBytes(input: {
  consumerId: string;
  kind: "photo-id" | "proof-of-address";
  fileName: string;
  fileType: string;
  bytes: Buffer;
}): Promise<StoreUploadResult> {
  const allowed = ["image/jpeg", "image/png", "image/webp"];
  // B-M-3 (P1-4): a HEIC photo is named as HEIC before anything
  // else — whether it arrives declared as image/heic or renamed
  // to .jpg, the bytes carry the `ftypheic` box. HEIC does not
  // work yet; the message says how to fix it, never that it works.
  if (sniffFileKind(input.bytes) === "heic") {
    return {
      stored: "session-only",
      s3Key: null,
      error:
        "That photo is in HEIC format (the iPhone default), which doesn't upload yet. Open it in Photos, save or share it as a JPG, then upload the JPG.",
    };
  }
  if (!allowed.includes(input.fileType.toLowerCase())) {
    return { stored: "session-only", s3Key: null, error: "Identity images must be JPEG, PNG, or WebP." };
  }
  if (input.bytes.length === 0 || input.bytes.length > 10 * 1024 * 1024) {
    return { stored: "session-only", s3Key: null, error: "Identity images must be between 1 byte and 10 MB." };
  }
  // B-m-6 (P1-4): the bytes must look like the image type they
  // claim — a renamed non-image stays "session-only".
  const sniffReason = sniffMismatchReason(input.fileType, input.bytes);
  if (sniffReason) {
    return { stored: "session-only", s3Key: null, error: sniffReason };
  }
  if (!isStorageConfigured()) {
    return { stored: "session-only", s3Key: null, error: notConfiguredMessage() };
  }
  const key = buildIdentityImageKey(input.consumerId, input.kind, input.fileName);
  const result = await putToActiveProvider({ key, bytes: input.bytes, contentType: input.fileType });
  if (!result.ok) {
    return { stored: "session-only", s3Key: null, error: result.error, ...(result.detail ? { detail: result.detail } : {}) };
  }
  return { stored: "stored", s3Key: key };
}

/**
 * Store one agency correspondence file the consumer uploaded
 * (F-S4-17). Same contract as the other store calls: "stored" only on
 * a provider 200, otherwise "session-only" with the reason — the
 * metadata record is still saved and the file is never recorded as
 * stored without a provider 200.
 */
export async function storeCorrespondenceBytes(input: {
  consumerId: string;
  agencyId: string;
  fileName: string;
  fileType: string;
  bytes: Buffer;
}): Promise<StoreUploadResult> {
  const validation = validateUploadFile({ name: input.fileName, type: input.fileType, size: input.bytes.length });
  if (!validation.ok) {
    return { stored: "session-only", s3Key: null, error: validation.reason };
  }
  // B-m-6 (P1-4): as in storeUploadBytes — the bytes must look
  // like the type they claim.
  const sniffReason = sniffMismatchReason(input.fileType, input.bytes);
  if (sniffReason) {
    return { stored: "session-only", s3Key: null, error: sniffReason };
  }
  if (!isStorageConfigured()) {
    return { stored: "session-only", s3Key: null, error: notConfiguredMessage() };
  }
  const key = buildCorrespondenceKey(input.consumerId, input.agencyId, input.fileName);
  const result = await putToActiveProvider({ key, bytes: input.bytes, contentType: input.fileType });
  if (!result.ok) {
    return { stored: "session-only", s3Key: null, error: result.error, ...(result.detail ? { detail: result.detail } : {}) };
  }
  return { stored: "stored", s3Key: key };
}

/**
 * Archive one signed dispute letter's body to the active storage
 * provider (Supabase Storage by default, S3 when
 * STORAGE_PROVIDER=s3). The name is kept from the S3 era — see the
 * module header. Returns ok ONLY on a provider 200. The caller
 * records `s3Key` / `s3StoredAt` on the document ONLY when this
 * returns ok — never on a failure, and never when storage is
 * unconfigured. Archiving never blocks signing or mailing: on
 * failure the caller proceeds with the document as stored in
 * Postgres.
 */
export async function archiveLetterToS3(doc: {
  id: string;
  consumerId: string;
  version: number;
  body: string;
}): Promise<ArchiveLetterResult> {
  if (!isStorageConfigured()) {
    return {
      ok: false,
      error: {
        code: "PROVIDER_NOT_CONFIGURED",
        transient: false,
        message: `No storage is configured. This archive was gated, but not stored. (${notConfiguredMessage()})`,
      },
    };
  }
  const key = buildLetterKey(doc.consumerId, doc.id, doc.version);
  const result = await putToActiveProvider({
    key,
    bytes: Buffer.from(doc.body, "utf8"),
    contentType: "text/plain; charset=utf-8",
  });
  if (!result.ok) {
    return {
      ok: false,
      error: { code: "STORAGE_DELIVERY_FAILED", transient: false, message: result.error },
    };
  }
  return { ok: true, s3Key: key, storedAt: new Date().toISOString() };
}

export type DownloadUrlResult =
  | { ok: true; url: string; expiresInSeconds: number }
  | { ok: false; error: string };

/**
 * Short-lived signed GET URL for one stored object (15 minutes).
 * Refuses invalid keys and unconfigured storage. On S3 the URL is
 * presigned locally; on Supabase Storage it is minted by one POST
 * to /object/sign — which is why this is async. The service-role
 * key is never in the URL.
 */
export async function getDownloadUrlForKey(s3Key: string): Promise<DownloadUrlResult> {
  if (!isValidS3Key(s3Key)) {
    return { ok: false, error: "That storage key is not a file this app stored." };
  }
  if (!isStorageConfigured()) {
    return { ok: false, error: notConfiguredMessage() };
  }
  if (getStorageProvider() === "s3") {
    const result = presignGetUrl(s3Key, { expiresInSeconds: S3_PRESIGN_EXPIRES_SECONDS });
    if (!result.ok) return { ok: false, error: result.error.message };
    return { ok: true, url: result.value.url, expiresInSeconds: result.value.expiresInSeconds };
  }
  const result = await createSignedUrl(s3Key, { expiresInSeconds: SUPABASE_STORAGE_PRESIGN_EXPIRES_SECONDS });
  if (!result.ok) return { ok: false, error: result.error.message };
  return { ok: true, url: result.value.url, expiresInSeconds: result.value.expiresInSeconds };
}

export type DeleteStoredObjectResult =
  | { ok: true }
  | { ok: false; error: string };

/**
 * Delete one stored object through the active provider (C15).
 * The key must be one this module builds — a crafted key is
 * refused before any provider call. Success only on a provider
 * 200/204 (a missing key still counts as deleted: both providers
 * treat delete as idempotent). On failure the caller must keep
 * the record and say so — "removed" is honest only after the
 * provider confirms the bytes are gone.
 */
export async function deleteStoredObject(s3Key: string): Promise<DeleteStoredObjectResult> {
  if (!isValidS3Key(s3Key)) {
    return { ok: false, error: "That storage key is not a file this app stored." };
  }
  if (!isStorageConfigured()) {
    return { ok: false, error: notConfiguredMessage() };
  }
  if (getStorageProvider() === "s3") {
    const result = await deleteObjectS3({ key: s3Key });
    return result.ok ? { ok: true } : { ok: false, error: result.error.message };
  }
  const result = await deleteObjectSupabase({ key: s3Key });
  return result.ok ? { ok: true } : { ok: false, error: result.error.message };
}

/** The bucket/region the app will write to, for status pages and
 *  reports. Never includes credentials. */
export function getS3StorageSummary(): { bucket: string; region: string; configured: boolean } {
  const config = getS3Config();
  return { bucket: config.bucket, region: config.region, configured: isS3Configured() };
}

/** The Supabase Storage bucket the app will write to, for status
 *  pages and reports. Never includes credentials. */
export function getSupabaseStorageSummary(): { bucket: string; configured: boolean } {
  const config = getSupabaseStorageConfig();
  return { bucket: config.bucket, configured: isSupabaseStorageConfigured() };
}

/** The active provider's bucket and configuration state, for
 *  status pages and reports. Never includes credentials. */
export function getActiveStorageSummary(): {
  provider: StorageProvider;
  bucket: string;
  configured: boolean;
} {
  if (getStorageProvider() === "s3") {
    const summary = getS3StorageSummary();
    return { provider: "s3", bucket: summary.bucket, configured: summary.configured };
  }
  const summary = getSupabaseStorageSummary();
  return { provider: "supabase", bucket: summary.bucket, configured: summary.configured };
}

/**
 * Resolve one stored identity image to a data URL for embedding in
 * the printable HTML letter (S3-04b). Fetches the bytes server-side
 * through the signed URL — the browser never sees storage. Returns
 * null when the key is invalid, storage is unconfigured, or the
 * fetch fails: the caller omits the image and reports it missing,
 * never substituting a placeholder.
 */
export async function fetchIdentityImageDataUrl(s3Key: string): Promise<string | null> {
  const got = await fetchStoredImageBytes(s3Key);
  if (!got) return null;
  return `data:${got.contentType};base64,${got.bytes.toString("base64")}`;
}

export { MAX_UPLOAD_BYTES };

/**
 * Raw bytes of one stored image, for embedding in a generated PDF
 * (letter enclosures). Fetched server-side through a short-lived
 * signed URL — the browser never sees storage. Null when the key is
 * not one this module built, storage is unconfigured, or the fetch
 * fails: the caller reports the image missing, never a placeholder.
 */
export async function fetchStoredImageBytes(s3Key: string): Promise<{ bytes: Buffer; contentType: string } | null> {
  if (!isValidS3Key(s3Key) || !isStorageConfigured()) return null;
  let bytes: Buffer | null = null;
  let headerType: string | null = null;
  // Read the object directly with the server's credentials — no
  // signed-URL round-trip, so a provider URL-format change can never
  // drop an enclosure from a letter.
  if (getStorageProvider() === "s3") {
    const got = await getObjectS3({ key: s3Key });
    if (got.ok) {
      bytes = got.value.bytes;
      headerType = got.value.contentType ?? null;
    }
  } else {
    const got = await getObjectSupabase({ key: s3Key });
    if (got.ok) {
      bytes = got.value.bytes;
      headerType = got.value.contentType;
    }
  }
  if (!bytes) {
    const download = await getDownloadUrlForKey(s3Key);
    if (!download.ok) return null;
    try {
      const res = await fetch(download.url);
      if (!res.ok) return null;
      bytes = Buffer.from(await res.arrayBuffer());
      headerType = res.headers.get("content-type");
    } catch {
      return null;
    }
  }
  if (bytes.length === 0 || bytes.length > 10 * 1024 * 1024) return null;
  const sniffed = sniffFileKind(bytes);
  const contentType =
    sniffed === "jpeg" ? "image/jpeg" : sniffed === "png" ? "image/png" : sniffed === "webp" ? "image/webp" : (headerType ?? "");
  if (!contentType.startsWith("image/")) return null;
  return { bytes, contentType };
}
