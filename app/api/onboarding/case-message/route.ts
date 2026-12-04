/**
 * Message the case team — Master Prompt VI.2 step 8 (Tier 4, S1-14).
 *
 * POST { sessionId, message } → { taskId }.
 *
 * The stuck-state screen's offer of a message to the case team.
 * The message is sanitized (no identifiers are repeated), requires
 * non-empty text, and creates a case-manager task with reason
 * "consumer message to the case team" — and sets needs_human on the
 * session. The response confirms only after the task is created;
 * the failure is reported honestly and success is never simulated.
 */

import { NextResponse } from "next/server";
import { getSession, saveSession } from "@/lib/onboarding/store";
import { sanitizeConsumerText } from "@/lib/onboarding/sanitize";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  const body = (await request.json().catch(() => null)) as {
    sessionId?: string;
    message?: string;
  } | null;
  if (!body || typeof body.sessionId !== "string" || body.sessionId.length === 0) {
    return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  }
  const session = getSession(body.sessionId);
  if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
  const sanitized = sanitizeConsumerText(body.message ?? "");
  if (sanitized.text.length === 0) {
    return NextResponse.json({ error: "Write a message to the case team first." }, { status: 400 });
  }
  const task = {
    id: `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    sessionId: session.id,
    reason: "consumer message to the case team",
    raisedAtStep: "documents" as const,
    detail: sanitized.text,
    createdAt: new Date().toISOString(),
    status: "open" as const,
  };
  session.caseManagerTasks.push(task);
  session.flags = { ...session.flags, needs_human: true };
  saveSession(session);
  return NextResponse.json({ taskId: task.id });
});
