/**
 * Download one freeze letter as a PDF — Part IV Module 6/7 (postal
 * package).
 *
 * GET /api/freeze/requests/<id>/pdf?sessionId=<id> → application/pdf
 * (attachment). The letter text exactly as generated, with the
 * consumer's current photo ID and proof-of-address uploads embedded
 * at the bottom. Guarded like the HTML view: the owning session is
 * required.
 */

import { NextResponse } from "next/server";
import { renderLetterPdf } from "@/lib/documents/letter-pdf";
import { identityImageKeysFor, loadPdfEnclosures } from "@/lib/documents/enclosures";
import { freezeRecordSessionRefusal, sessionIdFromQuery } from "@/lib/freeze/session";
import { getFreezeRequest } from "@/lib/freeze/store";
import { ALL_AGENCIES } from "@/lib/freeze/agencies";
import { getSession } from "@/lib/onboarding/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request, { params }: { params: { id: string } }) {
  await ensureHydrated();
  const req = getFreezeRequest(params.id);
  if (!req) return NextResponse.json({ error: `No freeze request exists with id "${params.id}".` }, { status: 404 });
  const sessionId = sessionIdFromQuery(request);
  const refusal = freezeRecordSessionRefusal(sessionId, req.consumerId);
  if (refusal) return refusal;
  const agencyName = ALL_AGENCIES.find((a) => a.id === req.agencyId)?.legalName ?? req.agencyId;
  const { enclosures, missing } = await loadPdfEnclosures(identityImageKeysFor(getSession(sessionId)));
  const bytes = await renderLetterPdf({
    title: `Security freeze request — ${agencyName}`,
    body: req.letterText,
    signature: null,
    unsignedNotice: null,
    enclosures,
    missingEnclosures: missing,
  });
  const safe = `freeze-${agencyName}-${req.template ?? "letter"}`.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safe || "freeze-letter"}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
});
