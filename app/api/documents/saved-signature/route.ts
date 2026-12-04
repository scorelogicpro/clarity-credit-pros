/**
 * Saved signature — Master Prompt Part III VI.6 (S3-21).
 *
 * GET ?consumerId=<id> → the consumer's saved signature, if any.
 * POST { consumerId, signatureText, method, signatureImage? } →
 * saves it. DELETE ?consumerId=<id> → removes it.
 *
 * A saved signature is reusable ONLY when the consumer taps to
 * apply it to each document — the engine never auto-applies it.
 * A drawn signature is stored as the consumer's own image data
 * URL; a typed signature as text.
 *
 * Session ownership (D-S1, P0-1b): the session id is the ownership
 * check, the same mechanism as the document download route
 * (doc.consumerId !== session.consumerId → 403). A request with no
 * session id, an unknown session id, or a session for a different
 * consumer is refused with 403 and sees or changes nothing — a bare
 * consumerId alone no longer reads, saves, or deletes anyone's
 * signature.
 */

import { NextResponse } from "next/server";
import { ownsConsumerSession, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { getSavedSignature, removeSavedSignature, saveSavedSignature } from "@/lib/documents/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const consumerId = params.get("consumerId") ?? "";
  if (consumerId.length === 0) return NextResponse.json({ error: "consumerId is required." }, { status: 400 });
  if (!ownsConsumerSession(params.get("sessionId") ?? "", consumerId)) return sessionRefusedResponse();
  const saved = getSavedSignature(consumerId);
  if (!saved) return NextResponse.json({ saved: null });
  return NextResponse.json({ saved });
});

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  const { consumerId, signatureText, method, signatureImage, sessionId } = (body ?? {}) as {
    consumerId?: unknown;
    signatureText?: unknown;
    method?: unknown;
    signatureImage?: unknown;
    sessionId?: unknown;
  };
  if (typeof consumerId !== "string" || consumerId.length === 0) {
    return NextResponse.json({ error: "consumerId is required." }, { status: 400 });
  }
  if (!ownsConsumerSession(typeof sessionId === "string" ? sessionId : "", consumerId)) {
    return sessionRefusedResponse();
  }
  if (typeof signatureText !== "string" || signatureText.trim().length === 0) {
    return NextResponse.json({ error: "signatureText is required." }, { status: 400 });
  }
  if (method !== "typed" && method !== "drawn") {
    return NextResponse.json({ error: 'method must be "typed" or "drawn".' }, { status: 400 });
  }
  if (method === "drawn") {
    const image = typeof signatureImage === "string" ? signatureImage : "";
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image)) {
      return NextResponse.json({ error: "A drawn signature needs the mark drawn on the canvas." }, { status: 400 });
    }
  }
  const saved = {
    consumerId,
    signatureText: signatureText.trim(),
    method: method as "typed" | "drawn",
    signatureImage: method === "drawn" ? (signatureImage as string) : null,
    savedAt: new Date().toISOString(),
  };
  saveSavedSignature(saved);
  return NextResponse.json({ saved });
});

export const DELETE = withJsonErrors(async function DELETE(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const consumerId = params.get("consumerId") ?? "";
  if (consumerId.length === 0) return NextResponse.json({ error: "consumerId is required." }, { status: 400 });
  if (!ownsConsumerSession(params.get("sessionId") ?? "", consumerId)) return sessionRefusedResponse();
  removeSavedSignature(consumerId);
  return NextResponse.json({ saved: null });
});
