/**
 * GET /api/billing/provider → which billing path the onboarding paywall
 * renders, plus the MyFreeScoreNow plan table and policy links. Public:
 * carries no secret and no consumer data.
 */
import { NextResponse } from "next/server";
import { billingProvider } from "@/lib/billing/provider";
import { MFSN_PLANS, MFSN_POLICIES, isMfsnDemo, mfsnConfig } from "@/lib/integrations/mfsn/config";
import { withJsonErrors } from "@/lib/http/json-handler";

export const dynamic = "force-dynamic";

export const GET = withJsonErrors(async function GET() {
  const provider = billingProvider();
  if (provider === "stripe") return NextResponse.json({ provider });
  return NextResponse.json({
    provider,
    reportImportConnected: mfsnConfig() !== null && (process.env.REPORT_PULL_PROVIDER ?? "").trim().toLowerCase() === "mfsn",
    demo: isMfsnDemo(),
    plans: MFSN_PLANS,
    policies: MFSN_POLICIES,
  });
});
