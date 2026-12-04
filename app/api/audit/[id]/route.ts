/**
 * Audit detail API — Master Prompt Part III §14 (deliverables A–F, H, J).
 *
 * GET /api/audit/[id]?sessionId=<id> → the full stored audit run: findings, §6.8
 * comparison tables, §6.10 forensic records, deliverables, account
 * cards, and the §14 quality-gate result. Storage is LOCAL-ONLY in
 * Session 2 (in-memory; Supabase NOT_CONFIGURED), so a run exists
 * only for the lifetime of the server process.
 *
 * Session ownership (D-S1, P0-1b): the stored run's consumer must
 * own the session, the same mechanism as the document download
 * route (doc.consumerId !== session.consumerId → 403). A request
 * without its owning session is refused with 403 once the run's
 * owner is known; a demo run (synthetic data only) is readable
 * without a session.
 */

import { NextResponse } from "next/server";
import { sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { getAudit } from "@/lib/audit/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request, { params }: { params: { id: string } }) {
  await ensureHydrated();
  const run = getAudit(params.id);
  if (!run) return NextResponse.json({ error: "Audit run not found. Runs are stored in memory only in Session 2." }, { status: 404 });
  // Demo allowance: a demo run (synthetic data only) is readable
  // without a session; a real run needs its owning session.
  if (!sessionOwnsRecord(new URL(request.url).searchParams.get("sessionId") ?? "", run.consumerId)) return sessionRefusedResponse();
  return NextResponse.json(run);
});
