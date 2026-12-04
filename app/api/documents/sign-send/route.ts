/**
 * Sign & Send API — Master Prompt Part III §10, §11; VI.6.
 *
 * POST { documentId, consumerId, signatureText, method,
 *        signatureImage?, saveSignature?, statementChecked,
 *        mailVia: "provider" | "manual", trackingNumber?,
 *        mailDate?, mailClass?: "first-class" | "certified" } →
 * signs the document (only after the consumer opened it), records
 * the mailing authorization row, and mails via LetterStream or the
 * manual path. A provider attempt with LetterStream unconfigured
 * refuses BEFORE any signature is recorded; the manual path needs
 * the mail date (and the tracking number from the certified-mail
 * receipt for certified mail — first class has no tracking number).
 * A drawn signature needs the canvas image; saveSignature stores
 * the signature for per-document reuse. The response carries the
 * Certified Mail delivery-window estimate (labeled as an estimate
 * from the mail date) once mailed.
 *
 * Session ownership (D-S1, P0-1b): the session id is the ownership
 * check, the same mechanism as the document download route
 * (doc.consumerId !== session.consumerId → 403). A request without
 * its owning session is refused with 403 before anything is signed
 * or mailed — a bare consumerId alone no longer signs or sends
 * anyone's letter. The stored document must also belong to that
 * consumer. A demo request (synthetic data only) passes the guard
 * and is refused by the engine with the demo message.
 */

import { NextResponse } from "next/server";
import { getSession } from "@/lib/onboarding/store";
import { identityImageKeysFor } from "@/lib/documents/enclosures";
import { sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { getDocument } from "@/lib/documents/store";
import { signAndSend } from "@/lib/documents/engine";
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
  const { documentId, consumerId, signatureText, method, signatureImage, saveSignature, statementChecked, mailVia, trackingNumber, mailDate, mailClass, sessionId } = (body ?? {}) as {
    documentId?: unknown;
    consumerId?: unknown;
    signatureText?: unknown;
    method?: unknown;
    signatureImage?: unknown;
    saveSignature?: unknown;
    statementChecked?: unknown;
    mailVia?: unknown;
    trackingNumber?: unknown;
    mailDate?: unknown;
    mailClass?: unknown;
    sessionId?: unknown;
  };
  if (typeof documentId !== "string" || documentId.length === 0) return badRequest("documentId is required.");
  if (typeof consumerId !== "string" || consumerId.length === 0) return badRequest("consumerId is required.");
  if (typeof signatureText !== "string") return badRequest("signatureText is required.");
  if (method !== "typed" && method !== "drawn") return badRequest('method must be "typed" or "drawn".');
  if (statementChecked !== true) return badRequest("The statement must be checked before signing.");
  if (mailVia !== "provider" && mailVia !== "manual") return badRequest('mailVia must be "provider" or "manual".');
  if (mailClass !== undefined && mailClass !== "first-class" && mailClass !== "certified") return badRequest('mailClass must be "first-class" or "certified".');
  // Session ownership is checked before signAndSend runs, so a
  // refused request records no signature, no authorization, and
  // mails nothing. A demo request (synthetic data only) passes the
  // guard and is refused by the engine with the demo message.
  if (!sessionOwnsRecord(typeof sessionId === "string" ? sessionId : "", consumerId)) return sessionRefusedResponse();
  const doc = getDocument(documentId);
  if (doc && doc.consumerId !== consumerId) return sessionRefusedResponse();
  try {
    const result = await signAndSend({
      documentId,
      consumerId,
      signatureText,
      method,
      signatureImage: typeof signatureImage === "string" ? signatureImage : null,
      saveSignature: saveSignature === true,
      statementChecked: true,
      mailVia,
      trackingNumber: typeof trackingNumber === "string" ? trackingNumber : undefined,
      mailDate: typeof mailDate === "string" ? mailDate : undefined,
      mailClass: mailClass === "first-class" || mailClass === "certified" ? mailClass : undefined,
      identityImageKeys: (() => {
        const session = typeof sessionId === "string" ? getSession(sessionId) : undefined;
        return session ? identityImageKeysFor(session, doc?.identityImageKeys ?? null) : (doc?.identityImageKeys ?? null);
      })(),
    });
    return NextResponse.json({
      documentId: result.document.id,
      signatureId: result.signature.id,
      authorizationId: result.authorization.id,
      authorization: result.authorization,
      mail: result.mail,
      trackingNumber: result.document.trackingNumber,
      deliveryWindow: result.deliveryWindow,
      trackingLogId: result.trackingLog?.id ?? null,
    });
  } catch (err) {
    return badRequest(err instanceof Error ? err.message : String(err));
  }
});
