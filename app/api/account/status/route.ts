/** GET /api/account/status?sessionId= — whether this customer has a sign-in password. */
import { NextResponse } from "next/server";
import { getSession } from "@/lib/onboarding/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";
import { checkRateLimit } from "@/lib/http/rate-limit";
import { hasConsumerPassword, signInEmailFor } from "@/lib/account/credentials";

export const GET = withJsonErrors(async function GET(request: Request) {
  const limited = checkRateLimit(request, "sessionRead");
  if (limited) return limited;
  await ensureHydrated();
  const sessionId = new URL(request.url).searchParams.get("sessionId") ?? "";
  const session = sessionId ? getSession(sessionId) : undefined;
  if (!session) return NextResponse.json({ signedIn: false, hasPassword: false });
  return NextResponse.json({
    signedIn: true,
    hasPassword: hasConsumerPassword(session.consumerId),
    email: signInEmailFor(session.consumerId) ?? session.contact.email ?? null,
  });
});
