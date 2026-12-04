/**
 * POST /api/account/password — set or change the customer's sign-in
 * password. Body: { sessionId, password, email? }. The email defaults
 * to the one on the session; a typed email is also saved as the
 * session contact email when none is on file.
 */
import { NextResponse } from "next/server";
import { getSession, saveSession } from "@/lib/onboarding/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";
import { checkRateLimit } from "@/lib/http/rate-limit";
import { PASSWORD_PROBLEM_MESSAGES, setConsumerPassword } from "@/lib/account/credentials";

export const POST = withJsonErrors(async function POST(request: Request) {
  const limited = checkRateLimit(request, "signIn");
  if (limited) return limited;
  await ensureHydrated();
  const body = (await request.json().catch(() => null)) as { sessionId?: unknown; password?: unknown; email?: unknown } | null;
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
  const session = sessionId ? getSession(sessionId) : undefined;
  if (!session) return NextResponse.json({ error: "Your session has ended. Sign in or start again." }, { status: 404 });
  const typed = typeof body?.email === "string" ? body.email.trim() : "";
  const email = typed || session.contact.email || "";
  const result = setConsumerPassword({
    consumerId: session.consumerId,
    email,
    password: typeof body?.password === "string" ? body.password : "",
  });
  if (!result.ok) {
    return NextResponse.json({ error: PASSWORD_PROBLEM_MESSAGES[result.problem], problem: result.problem }, { status: result.problem === "email_taken" ? 409 : 400 });
  }
  if (!session.contact.email && typed) {
    session.contact.email = typed;
    saveSession(session);
  }
  return NextResponse.json({ ok: true, hasPassword: true });
});
