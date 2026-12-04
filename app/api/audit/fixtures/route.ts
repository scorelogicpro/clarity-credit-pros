/**
 * Synthetic audit fixtures API — Master Prompt Part VIII.
 *
 * GET → the six synthetic fixtures (FX-01–FX-06) with labels. Every
 * fixture is SYNTHETIC ONLY — invented consumers, creditors, dates,
 * and balances — because real redacted fixtures are still Awaiting
 * Integration from michael. No fixture data may be presented as real.
 * The audit page uses these to demonstrate the engine end to end.
 *
 * G-M1 (P1-7, re-gated P1-4 Wave 2b): like the documents/freeze
 * fixture GETs and the command-center seed POST, this route refuses
 * in production (NODE_ENV = production) — synthetic fixtures are
 * test/dev-only. The documents demo no longer needs this endpoint:
 * it runs FX-01 server-side via POST /api/audit/run
 * { demoFixture: "FX-01" }, so the demo keeps working in
 * production. The audit page's "load a synthetic sample" then shows
 * its existing plain-words error in production — intended (it is a
 * testing convenience, not a customer flow).
 */

import { NextResponse } from "next/server";
import { FIXTURES } from "@/lib/audit/fixtures";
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
    synthetic: true,
    note: "Synthetic fixtures only — invented consumers, creditors, dates, and balances. Real redacted fixtures are still Awaiting Integration.",
    fixtures: Object.entries(FIXTURES).map(([id, f]) => ({ id, label: f.label, reports: f.reports })),
  });
});
