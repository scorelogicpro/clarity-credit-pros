/**
 * User-initiated erasure — Forced Phase 1 (a), FA-016.
 *
 * POST /api/privacy/erasure { sessionId }
 *   → { consumerId, erasedAt, sessions, audits, documents,
 *       freeze, commandCenter, staff, croaRecords, consents,
 *       intakeFields, storage, email, tombstone }
 *
 * Deletes everything stored for the session's consumer — sessions,
 * audit runs, derived letters, freeze records, notifications,
 * staff review records, and stored file bytes — in memory and in
 * Postgres, and records the erasure as an audit-log tombstone
 * with a confirmation email (see lib/privacy/erasure.ts).
 *
 * Auth: the session must exist and belong to the caller; the
 * target is always the session's own consumer — no consumerId is
 * accepted in the body, so one consumer cannot erase another's
 * data. The shared FX-01 demo consumer is refused: its records
 * are synthetic fixture data shared by every demo visitor.
 * The confirmation email is honest about its outcome: SMTP is
 * NOT_CONFIGURED live, so the result records
 * "not_sent_provider_not_configured" rather than claiming a send.
 */

import { NextResponse } from "next/server";
import { eraseConsumerData } from "@/lib/privacy/erasure";
import { getSession } from "@/lib/onboarding/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.sessionId !== "string" || b.sessionId.length === 0) {
    return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  }
  const session = getSession(b.sessionId);
  if (!session) {
    return NextResponse.json({ error: "Session not found." }, { status: 403 });
  }
  if (session.consumerId === "synthetic-consumer") {
    return NextResponse.json(
      { error: "The demo data is shared fixture data and cannot be deleted from here." },
      { status: 403 },
    );
  }
  const result = await eraseConsumerData(session.consumerId);
  return NextResponse.json(result);
});
