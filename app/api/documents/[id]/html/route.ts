/**
 * One dispute letter as printable HTML — Master Prompt Part III §11.1.
 *
 * GET /api/documents/<id>/html?sessionId=<id> → { html, imagesMissing }.
 *
 * The letter renders at 8.5" x 11" with print CSS. Identity images
 * are embedded only from the consumer's actual uploaded images,
 * resolved server-side from the stored S3 keys; an image that
 * cannot be resolved is omitted and named in `imagesMissing` —
 * never replaced with a placeholder. Access is checked against
 * the session, the same as the download route.
 */

import { NextResponse } from "next/server";
import { getDocument } from "@/lib/documents/store";
import { renderLetterHtml } from "@/lib/documents/render-html";
import { identityImageKeysFor, loadHtmlEnclosures } from "@/lib/documents/enclosures";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { getSession } from "@/lib/onboarding/store";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request, { params }: { params: { id: string } }) {
  await ensureHydrated();
  const sessionId = new URL(request.url).searchParams.get("sessionId") ?? "";
  if (sessionId.length === 0) {
    return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  }
  const session = getSession(sessionId);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const doc = getDocument(params.id);
  if (!doc) return NextResponse.json({ error: `No document ${params.id}.` }, { status: 404 });
  if (doc.consumerId !== session.consumerId) {
    return NextResponse.json({ error: "This document belongs to a different consumer." }, { status: 403 });
  }
  const identityImages = await loadHtmlEnclosures(identityImageKeysFor(session, doc.identityImageKeys ?? null));
  const { html, imagesMissing } = renderLetterHtml(doc, { identityImages });
  return NextResponse.json({ html, imagesMissing });
});
