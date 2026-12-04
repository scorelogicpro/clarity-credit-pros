/**
 * Regenerate one named document — Master Prompt Part III §13 step 8 (S3-17).
 *
 * POST { documentId, sessionId } → the regenerated document (new version).
 *
 * Dispute letters (A–I) are rebuilt through the Tier 0 S6-13
 * machinery; escalation documents (F, J, K) are rebuilt from
 * their response audit or stored complaint inputs. A document
 * that has already been mailed cannot be regenerated. A document
 * whose finding can no longer be regenerated answers 409 with
 * the reason — the stale letter is never silently kept.
 *
 * Session ownership (D-S1, P0-1b): the stored document's consumer
 * must own the session, the same mechanism as the download route
 * (doc.consumerId !== session.consumerId → 403). A request without
 * its owning session is refused with 403, so a bare documentId
 * alone regenerates nothing; a demo document (synthetic data only)
 * is regenerable without a session.
 */

import { NextResponse } from "next/server";
import { sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { getDocument } from "@/lib/documents/store";
import { regenerateByLetter } from "@/lib/documents/engine";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  const { documentId, sessionId } = (body ?? {}) as { documentId?: unknown; sessionId?: unknown };
  if (typeof documentId !== "string" || documentId.length === 0) {
    return NextResponse.json({ error: "documentId is required." }, { status: 400 });
  }
  // The stored document's consumer must own the session — a bare
  // documentId alone regenerates nothing. A demo document
  // (synthetic data only) is regenerable without a session.
  const existing = getDocument(documentId);
  if (existing && !sessionOwnsRecord(typeof sessionId === "string" ? sessionId : "", existing.consumerId)) return sessionRefusedResponse();
  try {
    const doc = regenerateByLetter(documentId);
    return NextResponse.json({
      id: doc.id,
      letter: doc.letter,
      version: doc.version,
      readiness: doc.readiness,
      qualityGate: doc.qualityGate,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 409 },
    );
  }
});
