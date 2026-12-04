/**
 * POST /api/billing/mfsn/link
 *   { sessionId, memberEmail, consents: { fcra_written_instruction: true, report_access: true } }
 * → { status, ingest }
 *
 * Links the consumer's MyFreeScoreNow membership (they enrolled and paid
 * on MyFreeScoreNow). Both MFSN consents are required, verbatim. One 3B
 * pull confirms the membership, starts the plan, and imports all three
 * bureau reports into the audit engine. The CR-01 gate (scope
 * billing:mfsn-membership) applies: no plan starts here until
 * PAID_ENROLLMENT_ENABLED and a complete counsel approval both hold.
 */
import { NextResponse } from "next/server";
import { withJsonErrors } from "@/lib/http/json-handler";
import { loadSessionFor } from "@/lib/billing/mfsn-route";
import { linkMembership, membershipStatus } from "@/lib/billing/mfsn-membership";
import { isPaidEnrollmentEnabled } from "@/lib/billing/enrollment-gate";

export const POST = withJsonErrors(async function POST(request: Request) {
  const loaded = await loadSessionFor(request);
  if (loaded instanceof NextResponse) return loaded;
  const { session, body } = loaded;
  const gate = await isPaidEnrollmentEnabled();
  if (!gate.allowed) return NextResponse.json({ error: gate.reason }, { status: 403 });
  const consents = (body.consents ?? {}) as Record<string, unknown>;
  const r = await linkMembership(session, {
    memberEmail: typeof body.memberEmail === "string" ? body.memberEmail : "",
    accepted: {
      fcra_written_instruction: consents.fcra_written_instruction === true,
      report_access: consents.report_access === true,
    },
  });
  if (!r.ok) return NextResponse.json({ error: r.message, code: r.code, status: membershipStatus(session) }, { status: r.status });
  return NextResponse.json({ status: membershipStatus(session), ingest: r.ingest, contact: { trial: session.contact.trial } });
});
