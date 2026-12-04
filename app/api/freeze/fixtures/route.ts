/**
 * Freeze fixtures API — Master Prompt Part VIII.
 *
 * GET → the synthetic freeze fixtures FX-12, FX-13, FX-14 and the
 * synthetic freeze profile. All fixtures are synthetic only; real
 * redacted fixtures are still Awaiting Integration.
 *
 * VII.6 (G-M1, P1-7): like the command-center seed POST, this route
 * refuses in production (NODE_ENV = production) — synthetic
 * fixtures are test/dev-only.
 */

import { NextResponse } from "next/server";
import { FIXTURE_LABELS } from "@/lib/freeze/fixtures";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET() {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "Synthetic fixtures are disabled in production." },
      { status: 403 },
    );
  }
  await ensureHydrated();
  return NextResponse.json({
    fixtures: Object.entries(FIXTURE_LABELS).map(([id, label]) => ({ id, label })),
    note: "Synthetic fixtures only — invented consumers, agencies, dates, and evidence.",
  });
});
