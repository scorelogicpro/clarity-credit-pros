/**
 * POST /api/account/sign-in — { email, password } → a fresh session
 * carrying the customer's whole case (any device, any browser).
 * Unknown email and wrong password get the same answer.
 */
import { NextResponse } from "next/server";
import { reissueSessionForConsumer } from "@/lib/onboarding/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";
import { checkRateLimit } from "@/lib/http/rate-limit";
import { verifyConsumerSignIn } from "@/lib/account/credentials";

const INVALID = "That email and password don't match. Check them and try again.";

export const POST = withJsonErrors(async function POST(request: Request) {
  const limited = checkRateLimit(request, "signIn");
  if (limited) return limited;
  await ensureHydrated();
  const body = (await request.json().catch(() => null)) as { email?: unknown; password?: unknown } | null;
  const result = verifyConsumerSignIn(
    typeof body?.email === "string" ? body.email : "",
    typeof body?.password === "string" ? body.password : "",
  );
  if (!result.ok) {
    if (result.reason === "locked") {
      return NextResponse.json(
        { error: `Too many wrong passwords. Try again in ${result.retryAfterMinutes ?? 15} minutes.` },
        { status: 429 },
      );
    }
    return NextResponse.json({ error: INVALID }, { status: 401 });
  }
  const session = reissueSessionForConsumer(result.consumerId);
  if (!session) return NextResponse.json({ error: INVALID }, { status: 401 });
  return NextResponse.json({ sessionId: session.id, expiresAt: session.expiresAt }, { status: 200 });
});
