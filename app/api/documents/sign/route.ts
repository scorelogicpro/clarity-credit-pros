/**
 * Sign one letter without mailing it — Master Prompt Part VI.6 step 5.
 *
 * POST { documentId, consumerId, sessionId, signatureText, method,
 *        signatureImage?, saveSignature?, statementChecked: true }
 *   → { documentId, signed: true, signedAt, method }
 *
 * For the consumer who prints the letter and mails it themselves:
 * they sign here, download the signed PDF (GET /api/documents/<id>/pdf),
 * and record the certified-mail receipt on the manual path afterwards.
 * Nothing is mailed and no mailing authorization is created.
 *
 * Same guards as /api/documents/sign-send: the owning session is
 * required (a bare consumerId signs nothing), the document must
 * belong to that consumer, and the engine refuses demo letters and
 * letters still in the staff review queue.
 */

import { NextResponse } from "next/server";
import { sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { getDocument } from "@/lib/documents/store";
import { signDocumentOnly } from "@/lib/documents/engine";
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
  const { documentId, consumerId, signatureText, method, signatureImage, saveSignature, statementChecked, sessionId } = (body ?? {}) as Record<string, unknown>;
  if (typeof documentId !== "string" || documentId.length === 0) return badRequest("documentId is required.");
  if (typeof consumerId !== "string" || consumerId.length === 0) return badRequest("consumerId is required.");
  if (typeof signatureText !== "string") return badRequest("signatureText is required.");
  if (method !== "typed" && method !== "drawn") return badRequest('method must be "typed" or "drawn".');
  if (statementChecked !== true) return badRequest("The statement must be checked before signing.");
  if (!sessionOwnsRecord(typeof sessionId === "string" ? sessionId : "", consumerId)) return sessionRefusedResponse();
  const doc = getDocument(documentId);
  if (doc && doc.consumerId !== consumerId) return sessionRefusedResponse();
  try {
    const signed = signDocumentOnly({
      documentId,
      consumerId,
      signatureText,
      method,
      signatureImage: typeof signatureImage === "string" ? signatureImage : null,
      statementChecked: true,
      saveSignature: saveSignature === true,
    });
    return NextResponse.json({
      documentId: signed.id,
      signed: true,
      signedAt: signed.signature?.signedAt ?? null,
      method: signed.signature?.method ?? method,
    });
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : String(err));
  }
});
