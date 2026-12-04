/**
 * Download one dispute letter as a PDF — Master Prompt Part III §11.1, VI.6.
 *
 * GET /api/documents/<id>/pdf?sessionId=<id> → application/pdf
 * (Content-Disposition: attachment).
 *
 * Works for every letter, with or without cloud archiving: the PDF is
 * rendered on request from the stored letter. A signed letter carries
 * the consumer's signature (drawn mark or /s/ typed name) and signing
 * date; an unsigned letter is stamped UNSIGNED. The consumer's
 * current photo ID and proof-of-address uploads are embedded at the
 * bottom (§11.1).
 *
 * Guards: the owning session is required and must own the document
 * (403 otherwise). A letter still waiting in the staff review queue is
 * refused (VII.6: nothing in a review queue leaves the platform until
 * released).
 */

import { NextResponse } from "next/server";
import { getDocument } from "@/lib/documents/store";
import { identityImageKeysFor, loadPdfEnclosures } from "@/lib/documents/enclosures";
import { renderLetterPdf } from "@/lib/documents/letter-pdf";
import { isDemoDocument } from "@/lib/documents/mode";
import { assertCanLeaveDocument } from "@/lib/staff/release";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { getSession } from "@/lib/onboarding/store";
import { withJsonErrors } from "@/lib/http/json-handler";

function fileName(title: string, bureau: string | null, letter: string): string {
  const base = `${letter}-${bureau ?? "letter"}-${title}`.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 90);
  return `${base || "letter"}.pdf`;
}

export const GET = withJsonErrors(async function GET(request: Request, { params }: { params: { id: string } }) {
  await ensureHydrated();
  const sessionId = new URL(request.url).searchParams.get("sessionId") ?? "";
  if (sessionId.length === 0) return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  const session = getSession(sessionId);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const doc = getDocument(params.id);
  if (!doc) return NextResponse.json({ error: `No document ${params.id}.` }, { status: 404 });
  if (doc.consumerId !== session.consumerId) {
    return NextResponse.json({ error: "This document belongs to a different consumer." }, { status: 403 });
  }
  if (!isDemoDocument(doc)) {
    try {
      assertCanLeaveDocument(doc);
    } catch (err) {
      return NextResponse.json(
        { error: "This letter is waiting for staff review. It can be downloaded once a staff reviewer releases it." , detail: err instanceof Error ? err.message : String(err) },
        { status: 409 },
      );
    }
  }
  const { enclosures, missing } = await loadPdfEnclosures(identityImageKeysFor(session, doc.identityImageKeys ?? null));
  const bytes = await renderLetterPdf({
    title: doc.title,
    body: doc.body,
    signature: doc.signature
      ? {
          signatureText: doc.signature.signatureText,
          method: doc.signature.method,
          signatureImage: doc.signature.signatureImage ?? null,
          signedAt: doc.signature.signedAt,
        }
      : null,
    unsignedNotice: "UNSIGNED — sign this letter in the app (or by hand) before mailing it.",
    enclosures,
    missingEnclosures: missing,
  });
  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${fileName(doc.title, doc.bureau, doc.letter)}"`,
      "Cache-Control": "no-store",
    },
  });
});
