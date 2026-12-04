/**
 * POST /api/billing/mfsn/sync — cron (X-Cron-Secret / Bearer CRON_SECRET).
 * Re-checks every linked MyFreeScoreNow membership at most once a week:
 * an active membership imports any new report automatically (the next
 * round's reports arrive without the consumer doing anything); a
 * membership MFSN no longer finds ends the plan here. Sequential, so the
 * MFSN rate limit and the session store are never hammered.
 */
import { NextResponse } from "next/server";
import { withJsonErrors } from "@/lib/http/json-handler";
import { requireCronAuth } from "@/lib/http/cron-auth";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { listSessions } from "@/lib/onboarding/store";
import { billingProvider } from "@/lib/billing/provider";
import { syncMembership } from "@/lib/billing/mfsn-membership";

export const dynamic = "force-dynamic";

export const POST = withJsonErrors(async function POST(request: Request) {
  const denied = requireCronAuth(request);
  if (denied) return denied;
  if (billingProvider() !== "mfsn") return NextResponse.json({ skipped: "BILLING_PROVIDER is not mfsn" });
  await ensureHydrated();
  const counts = { checked: 0, active: 0, ended: 0, error: 0, skipped: 0 };
  for (const session of listSessions()) {
    if (!session.reportPull) continue;
    const r = await syncMembership(session);
    counts[r === "skipped" ? "skipped" : r] += 1;
    if (r !== "skipped") counts.checked += 1;
  }
  return NextResponse.json(counts);
});
