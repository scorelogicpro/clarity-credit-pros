/**
 * Freeze correspondence upload — Master Prompt Part IV Module 12
 * (Tier 5, F-S4-17).
 *
 * POST { consumerId, agencyId, fileName, fileType, fileData,
 *        description? } → the stored correspondence record.
 *
 * An agency letter or document the consumer received and uploads.
 * The file bytes go to the private S3 bucket under
 * `correspondence/`; the record carries the S3 key ONLY on an S3
 * 200. When S3 is unconfigured the record is still saved with
 * `s3Key: null` and the response says so — the correspondence is
 * never recorded as stored-in-S3 without an S3 200.
 *
 * GET ?consumerId= → the consumer's correspondence records.
 *
 * DELETE { id, consumerId } → removes the record (wave 5,
 * audit C15): the stored file copy is deleted from the object
 * store first, through the file-store delete (both providers),
 * and the record is soft-removed only after the provider
 * confirms the delete. When the provider delete fails, the
 * record stays in the list and the response says the stored copy
 * could not be deleted — "removed" is honest only after a
 * provider 200. A record-only upload (no stored bytes) has
 * nothing to delete and is removed directly. The record stays
 * in the store as an audit trail with its file name and storage
 * key cleared and its description noting the removal.
 */

import { NextResponse } from "next/server";
import { deleteStoredObject, storeCorrespondenceBytes } from "@/lib/integrations/file-store";
import { freezeSessionRefusal, sessionIdFromBody, sessionIdFromQuery } from "@/lib/freeze/session";
import { listFreezeCorrespondence, saveFreezeCorrespondence } from "@/lib/freeze/store";
import type { FreezeCorrespondence } from "@/lib/freeze/types";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

/** A removed record keeps this description prefix; its fileName is
 *  null. The Freeze Center hides records with a null fileName, so a
 *  removed upload never shows in the list again, while the record
 *  itself stays in the store as the audit trail. (Module-local on
 *  purpose: route modules must not export non-handler values.) */
const REMOVED_CORRESPONDENCE_DESCRIPTION_PREFIX = "Removed by the consumer on ";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.consumerId !== "string" || b.consumerId.length === 0) return badRequest("consumerId is required.");
  // Wave 3: correspondence is uploaded only for the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  if (typeof b.agencyId !== "string" || b.agencyId.length === 0) return badRequest("agencyId is required.");
  if (typeof b.fileName !== "string" || b.fileName.trim().length === 0) return badRequest("fileName is required.");
  if (typeof b.fileType !== "string" || b.fileType.trim().length === 0) return badRequest("fileType is required.");
  if (typeof b.fileData !== "string" || b.fileData.length === 0) return badRequest("fileData (base64 file bytes) is required.");
  const bytes = Buffer.from(b.fileData, "base64");
  const result = await storeCorrespondenceBytes({
    consumerId: b.consumerId,
    agencyId: b.agencyId,
    fileName: b.fileName.trim(),
    fileType: b.fileType.trim(),
    bytes,
  });
  // M4 (wave 5): correspondence ids are random UUIDs, not a
  // sequential counter — ids are not enumerable.
  const record: FreezeCorrespondence = {
    id: `fcorr-up-${crypto.randomUUID()}`,
    consumerId: b.consumerId,
    agencyId: b.agencyId,
    fileName: b.fileName.trim(),
    s3Key: result.s3Key,
    description:
      typeof b.description === "string" && b.description.trim().length > 0
        ? b.description.trim()
        : `Correspondence from ${b.agencyId} uploaded by the consumer.`,
    receivedAt: new Date().toISOString(),
  };
  saveFreezeCorrespondence(record);
  return NextResponse.json({
    correspondence: record,
    stored: result.stored,
    note: result.stored === "stored" ? null : (result.error ?? "Storage is not configured; the record is saved without file bytes."),
  });
});

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const consumerId = params.get("consumerId");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  // Wave 3: the correspondence records belong to the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  return NextResponse.json({
    correspondence: listFreezeCorrespondence().filter((c) => c.consumerId === consumerId),
  });
});

export const DELETE = withJsonErrors(async function DELETE(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.id !== "string" || b.id.length === 0) return badRequest("id is required.");
  if (typeof b.consumerId !== "string" || b.consumerId.length === 0) return badRequest("consumerId is required.");
  // Wave 3: removing a record needs the owning session. The
  // wrong-consumer case below still answers 404 (not 403), as
  // before — the record's existence is never confirmed to someone
  // who does not own it.
  const refusal = freezeSessionRefusal(sessionIdFromBody(b), b.consumerId);
  if (refusal) return refusal;
  const record = listFreezeCorrespondence().find((c) => c.id === b.id);
  // A wrong consumer gets the same 404 as a missing id — the record's
  // existence is never confirmed to someone who does not own it.
  if (!record || record.consumerId !== b.consumerId) {
    return NextResponse.json({ error: "Correspondence not found." }, { status: 404 });
  }
  if (record.fileName === null && record.description.startsWith(REMOVED_CORRESPONDENCE_DESCRIPTION_PREFIX)) {
    return NextResponse.json({ ok: true, correspondence: record, storedFileDeleted: false });
  }
  // C15 (wave 5): a stored file copy is deleted from the object
  // store BEFORE the record is removed — and only after the
  // provider confirms the delete. When the provider delete fails
  // the record stays, and the response says so plainly.
  let storedFileDeleted = false;
  if (record.s3Key) {
    const deleted = await deleteStoredObject(record.s3Key);
    if (!deleted.ok) {
      return NextResponse.json(
        {
          error:
            "The stored file copy could not be deleted, so the letter was left in your uploads. Try again later.",
        },
        { status: 502 },
      );
    }
    storedFileDeleted = true;
  }
  const removed: FreezeCorrespondence = {
    ...record,
    fileName: null,
    s3Key: null,
    description: `${REMOVED_CORRESPONDENCE_DESCRIPTION_PREFIX}${new Date().toISOString()}. Previously: ${record.description}`,
  };
  saveFreezeCorrespondence(removed);
  return NextResponse.json({ ok: true, correspondence: removed, storedFileDeleted });
});
