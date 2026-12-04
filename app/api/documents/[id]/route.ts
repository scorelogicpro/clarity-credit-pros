/**
 * One dispute document — Master Prompt Part III §11, VI.6.
 *
 * GET /api/documents/<id>?sessionId=<id> → the stored document (full letter text,
 * quality gate, readiness, signature, authorization, tracking).
 *
 * Session ownership (D-S1, P0-1b): the stored document's consumer
 * must own the session, the same mechanism as the download route
 * (doc.consumerId !== session.consumerId → 403). A request without
 * its owning session is refused with 403 once the document's owner
 * is known; a demo document (synthetic data only) is readable
 * without a session.
 */

import { NextResponse } from "next/server";
import { sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { getDocument } from "@/lib/documents/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request, { params }: { params: { id: string } }) {
  await ensureHydrated();
  const doc = getDocument(params.id);
  if (!doc) return NextResponse.json({ error: `No document ${params.id}.` }, { status: 404 });
  // Demo allowance: a demo document (synthetic data only) is
  // readable without a session; a real document needs its owner.
  if (!sessionOwnsRecord(new URL(request.url).searchParams.get("sessionId") ?? "", doc.consumerId)) return sessionRefusedResponse();
  return NextResponse.json(doc);
});
