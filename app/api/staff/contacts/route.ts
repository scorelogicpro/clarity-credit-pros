/**
 * Staff contact export — GET /api/staff/contacts[?format=csv].
 *
 * Every email the site holds, one row per person:
 *  - onboarding: consumers who typed an email during onboarding
 *  - site_lead: visitors who gave an email (with consent) in the
 *    footer checklist form
 *
 * Each row carries the pseudonymous analytics_id that PostHog uses
 * for that person, so their site visits can be pulled in PostHog
 * by distinct_id. Full emails are unmasked PII: the caller must hold
 * both "administer" and "unmask", and every export is written to the
 * staff activity log.
 */
import { NextResponse } from "next/server";
import { buildContactRows, toCsv } from "@/lib/staff/contacts";
import { requireStaff } from "@/lib/staff/guards";
import { requireAuthenticatedStaffSession } from "@/lib/staff/auth";
import { requireCapability } from "@/lib/staff/permissions";
import { logStaffActivity } from "@/lib/staff/store";
import type { StaffMember } from "@/lib/staff/types";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const GET = withJsonErrors(async function GET(request: Request) {
  let staff: StaffMember;
  try {
    staff = requireAuthenticatedStaffSession(request);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
  await ensureHydrated();
  try {
    requireStaff(staff);
    requireCapability(staff.role, "administer");
    requireCapability(staff.role, "unmask");
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 });
  }
  const rows = buildContactRows();
  const format = new URL(request.url).searchParams.get("format");
  logStaffActivity({
    consumerId: null,
    actor: staff.id,
    action: "contact_export",
    sourceRecord: "onboarding_sessions+site_leads",
    targetRecord: format === "csv" ? "csv" : "json",
    detail: `Contact export by ${staff.name} (${staff.id}): ${rows.length} emails.`,
  });
  if (format === "csv") {
    const date = new Date().toISOString().slice(0, 10);
    return new NextResponse(toCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="creditenforcement-contacts-${date}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }
  return NextResponse.json({ count: rows.length, contacts: rows }, { headers: { "Cache-Control": "no-store" } });
});
