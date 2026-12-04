/**
 * POST /api/account/email-link/redeem — { token } → a fresh session for
 * the customer, plus where to send them. POST (not GET) so link
 * scanners in mail clients can't burn the token.
 */
import { NextResponse } from "next/server";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";
import { checkRateLimit } from "@/lib/http/rate-limit";
import { redeemSignInLink } from "@/lib/account/email-link";
import { reissueSessionForConsumer } from "@/lib/onboarding/store";

const EXPIRED = "That sign-in link has expired or was already used. Request a new one.";

export const POST = withJsonErrors(async function POST(request: Request) {
  const limited = checkRateLimit(request, "signIn");
  if (limited) return limited;
  await ensureHydrated();
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
  const hit = redeemSignInLink(typeof body?.token === "string" ? body.token : "");
  if (!hit) return NextResponse.json({ error: EXPIRED }, { status: 410 });
  const session = reissueSessionForConsumer(hit.consumerId);
  if (!session) return NextResponse.json({ error: EXPIRED }, { status: 410 });
  return NextResponse.json({ sessionId: session.id, next: hit.next }, { status: 200 });
});
