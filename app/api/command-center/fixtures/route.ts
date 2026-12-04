/**
 * Command Center fixture seed — Master Prompt Part VIII.
 *
 * POST /api/command-center/fixtures → builds the synthetic
 * end-to-end scenario through the real Sessions 1–4 engines
 * (onboarding → FX-01 audit → confirmations → draft → manual
 * mailing → response → Experian freeze confirmed → fraud alert)
 * and returns the scenario plus the dashboard snapshot. The data is
 * synthetic only — an invented consumer, creditors, dates, and
 * balances — because real redacted fixtures are still Awaiting
 * Integration. The stores are cleared first, so the seed is
 * reproducible.
 *
 * VII.6: the console shows real records only — no demo data in
 * production. This route refuses in production (NODE_ENV =
 * production) and the staff console carries no seed button;
 * fixture seeding is test/CLI-only.
 */

import { NextResponse } from "next/server";
import { assembleInput } from "@/lib/command-center/assemble";
import { buildScenario, SCENARIO_CONSUMER_ID } from "@/lib/command-center/fixtures";
import { buildDashboard } from "@/lib/command-center/orchestrator";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const POST = withJsonErrors(async function POST() {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "Fixture seeding is disabled in production. The console shows real records only (VII.6)." },
      { status: 403 },
    );
  }
  await ensureHydrated();
  try {
    const scenario = await buildScenario();
    const dashboard = buildDashboard(assembleInput(SCENARIO_CONSUMER_ID));
    return NextResponse.json({ scenario, dashboard });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Scenario build failed." },
      { status: 500 },
    );
  }
});
