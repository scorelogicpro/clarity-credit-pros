/**
 * Knowledge ingestion API — Master Prompt Part III §3 Mode D / §15
 * (S2-29).
 *
 * POST { documents: [{ id?, title, text }] } → runs the ingestion
 * pipeline over the supplied reference documents and returns the
 * ingestion deliverable: documents fully/partially processed,
 * authorities identified, methodologies retained, conflicts and
 * resolutions, missing information. The pipeline works empty
 * (no documents → an empty deliverable) and is deterministic text
 * analysis only — no model call, no invented content.
 *
 * GET → the 14 knowledge heads and the empty-state inventory
 * (the pipeline holds no persistent store; ingestion is run per
 * request over the documents supplied).
 */

import { NextResponse } from "next/server";
import { ingestReferenceDocuments, KNOWLEDGE_HEADS } from "@/lib/knowledge/ingestion";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export const GET = withJsonErrors(async function GET() {
  return NextResponse.json({
    heads: KNOWLEDGE_HEADS,
    documents: [],
    note: "No reference documents have been ingested yet. POST documents to ingest them; the pipeline works empty and with supplied documents.",
  });
});

export const POST = withJsonErrors(async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const { documents } = (body ?? {}) as { documents?: unknown };
  if (documents !== undefined && !Array.isArray(documents)) {
    return badRequest("documents must be an array of { id?, title, text } when supplied.");
  }
  const supplied = ((documents ?? []) as { id?: unknown; title?: unknown; text?: unknown }[]).map((d, i) => {
    if (!d || typeof d.title !== "string" || typeof d.text !== "string") {
      throw new Error(`documents[${i}] must have a string title and string text.`);
    }
    return { id: typeof d.id === "string" ? d.id : `doc-${i + 1}`, title: d.title, text: d.text };
  });
  let deliverable;
  try {
    deliverable = ingestReferenceDocuments(supplied);
  } catch (e) {
    return badRequest(e instanceof Error ? e.message : "Ingestion failed.");
  }
  return NextResponse.json(deliverable);
});
