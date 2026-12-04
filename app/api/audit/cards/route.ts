/**
 * Account cards API — Master Prompt Part VI.3.
 *
 * GET /api/audit/cards?id=<audit id>&sessionId=<session id> → the audit's account cards,
 * grouped as Being disputed / Needs your answer / Looks accurate.
 * Each card's three plain-language lines are generated from the stored
 * finding; the forensic record opens from the card in one tap (the
 * card carries its full forensic record in `details`).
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

export const GET = withJsonErrors(async function GET(request: Request) {
  await ensureHydrated();
  const params = new URL(request.url).searchParams;
  const id = params.get("id") ?? "";
  const run = getAudit(id);
  if (!run) return NextResponse.json({ error: "Audit run not found. Runs are stored in memory only in Session 2." }, { status: 404 });
  // Demo allowance: a demo run (synthetic data only) is readable
  // without a session; a real run needs its owning session.
  if (!sessionOwnsRecord(params.get("sessionId") ?? "", run.consumerId)) return sessionRefusedResponse();
  const grouped = {
    "Being disputed": run.cards.filter((c) => c.group === "Being disputed"),
    "Needs your answer": run.cards.filter((c) => c.group === "Needs your answer"),
    "Looks accurate": run.cards.filter((c) => c.group === "Looks accurate"),
  };
  // Per-finding cards for non-account findings (S2-01 / test 24),
  // grouped the same way.
  const findingGrouped = {
    "Being disputed": run.findingCards.filter((c) => c.group === "Being disputed"),
    "Needs your answer": run.findingCards.filter((c) => c.group === "Needs your answer"),
    "Looks accurate": run.findingCards.filter((c) => c.group === "Looks accurate"),
  };
  return NextResponse.json({ auditId: run.id, auditLabel: run.auditLabel, cards: grouped, findingCards: findingGrouped });
});
