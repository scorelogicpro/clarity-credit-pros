/**
 * Regulatory Center complaints API — Master Prompt I.9, I.11
 * (F-S5-03). The Regulatory Center reads both complaint stores:
 * `freeze_complaints` (Module 11) and the dispute-side complaint
 * documents (Docs F / K, §12) — one record per company per matter.
 * Every complaint requires consumer approval before submission; a
 * draft is never submitted from this read view.
 *
 * GET ?consumerId=<id> → { freezeComplaints, disputeComplaints }.
 *
 * Session ownership (D-S1, P0-1b): the session id is the ownership
 * check, the same mechanism as the document download route
 * (doc.consumerId !== session.consumerId → 403). A request with no
 * session id, an unknown session id, or a session for a different
 * consumer is refused with 403 and sees nothing — a bare
 * consumerId alone no longer opens anyone's complaints.
 */

import { NextResponse } from "next/server";
import { ownsConsumerSession, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { listDocuments } from "@/lib/documents/store";
import { listFreezeComplaints } from "@/lib/freeze/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const consumerId = params.get("consumerId") ?? "";
  if (!consumerId) {
    return NextResponse.json({ error: "consumerId is required." }, { status: 400 });
  }
  if (!ownsConsumerSession(params.get("sessionId") ?? "", consumerId)) return sessionRefusedResponse();
  const freezeComplaints = listFreezeComplaints().filter((c) => c.consumerId === consumerId);
  const disputeComplaints = listDocuments()
    .filter((d) => d.consumerId === consumerId && (d.letter === "F" || d.letter === "K"))
    .map((d) => ({
      id: d.id,
      letter: d.letter,
      recipientName: d.recipientName,
      findingIds: d.findingIds,
      readiness: d.readiness,
      createdAt: d.createdAt,
    }));
  return NextResponse.json({ freezeComplaints, disputeComplaints });
});
