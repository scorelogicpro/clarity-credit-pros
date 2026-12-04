/**
 * Record that the consumer opened a document — Master Prompt VI.6.
 *
 * POST { documentId, sessionId } → the document with openedAt set. Signing is
 * disabled until this is recorded (test 27).
 *
 * Session ownership (D-S1, P0-1b): the stored document's consumer
 * must own the session, the same mechanism as the download route
 * (doc.consumerId !== session.consumerId → 403). A request without
 * its owning session is refused with 403, so a bare documentId
 * alone records no open; a demo document (synthetic data only) is
 * openable without a session.
 */

import { NextResponse } from "next/server";
import { sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { getDocument } from "@/lib/documents/store";
import { openDocument } from "@/lib/documents/engine";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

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
  const { documentId, sessionId } = (body ?? {}) as { documentId?: unknown; sessionId?: unknown };
  if (typeof documentId !== "string" || documentId.length === 0) return badRequest("documentId is required.");
  // The stored document's consumer must own the session — a bare
  // documentId alone records no open. A demo document (synthetic
  // data only) is openable without a session.
  const doc = getDocument(documentId);
  if (doc && !sessionOwnsRecord(typeof sessionId === "string" ? sessionId : "", doc.consumerId)) return sessionRefusedResponse();
  try {
    const doc = openDocument(documentId);
    return NextResponse.json({ id: doc.id, openedAt: doc.openedAt });
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : String(err));
  }
});
