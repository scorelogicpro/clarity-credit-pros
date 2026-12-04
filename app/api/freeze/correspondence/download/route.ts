/**
 * Freeze correspondence download — audit C14 (wave 5).
 *
 * GET ?id=&consumerId=&sessionId= → { url, expiresInSeconds }.
 *
 * A stored agency letter can be viewed or downloaded again: the
 * route checks the owning session (wave-3 guard), loads the
 * record, and mints a 15-minute signed link through the existing
 * `getDownloadUrlForKey` path in lib/integrations/file-store.ts
 * — the same path the documents download route uses. A
 * record-only upload (the file itself was never stored) has
 * nothing to download, and the response says so plainly instead
 * of producing a link. The storage key is never returned and no
 * bytes are proxied through this route.
 */

import { NextResponse } from "next/server";
import { getDownloadUrlForKey } from "@/lib/integrations/file-store";
import { freezeSessionRefusal, sessionIdFromQuery } from "@/lib/freeze/session";
import { listFreezeCorrespondence } from "@/lib/freeze/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const id = params.get("id");
  const consumerId = params.get("consumerId");
  if (!id) return badRequest("id query parameter is required.");
  if (!consumerId) return badRequest("consumerId query parameter is required.");
  // The download belongs to the owning session's consumer.
  const refusal = freezeSessionRefusal(sessionIdFromQuery(request), consumerId);
  if (refusal) return refusal;
  const record = listFreezeCorrespondence().find((c) => c.id === id);
  // A wrong consumer gets the same 404 as a missing id — the
  // record's existence is never confirmed to someone who does not
  // own it.
  if (!record || record.consumerId !== consumerId) {
    return NextResponse.json({ error: "Correspondence not found." }, { status: 404 });
  }
  if (!record.s3Key) {
    return NextResponse.json(
      { error: "This letter was saved as a record only — the file itself was not stored, so there is nothing to download." },
      { status: 404 },
    );
  }
  const download = await getDownloadUrlForKey(record.s3Key);
  if (!download.ok) {
    return NextResponse.json({ error: download.error }, { status: 502 });
  }
  return NextResponse.json({ url: download.url, expiresInSeconds: download.expiresInSeconds });
});
