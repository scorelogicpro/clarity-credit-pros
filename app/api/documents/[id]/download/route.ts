/**
 * One dispute letter's download link — Master Prompt Part III §11, VI.6.
 *
 * GET /api/documents/<id>/download?sessionId=<id> → { downloadUrl,
 * expiresInSeconds }.
 *
 * The bytes are never proxied through this route and no public
 * storage URL is ever produced: the response carries a short-lived
 * signed GET URL (15 minutes) generated server-side. Access is checked
 * against the session: the session's consumer must own the document.
 * (The app has no real consumer auth yet — the session id is the
 * ownership check, the same as the rest of the document surface.)
 * A letter that was never archived to storage (drafts, or storage
 * unconfigured
 * at signing) answers 409: there is no file to download.
 */

import { NextResponse } from "next/server";
import { getDocument } from "@/lib/documents/store";
import { getDownloadUrlForKey } from "@/lib/integrations/file-store";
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
  if (!doc.s3Key) {
    return NextResponse.json(
      { error: "This letter was not archived to storage (it is a draft, or storage was not connected when it was signed)." },
      { status: 409 },
    );
  }
  const download = await getDownloadUrlForKey(doc.s3Key);
  if (!download.ok) {
    return NextResponse.json({ error: download.error }, { status: 503 });
  }
  return NextResponse.json({ downloadUrl: download.url, expiresInSeconds: download.expiresInSeconds });
});
