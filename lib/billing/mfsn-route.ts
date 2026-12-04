/** Shared request handling for the /api/billing/mfsn/* routes. */
import { NextResponse } from "next/server";
import { getSession, type OnboardingSession } from "@/lib/onboarding/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { checkRateLimit } from "@/lib/http/rate-limit";
import { billingProvider } from "./provider";

export async function loadSessionFor(
  request: Request,
): Promise<{ session: OnboardingSession; body: Record<string, unknown> } | NextResponse> {
  const limited = checkRateLimit(request, "upload");
  if (limited) return limited;
  if (billingProvider() !== "mfsn") {
    return NextResponse.json({ error: "MyFreeScoreNow billing is not enabled (BILLING_PROVIDER)." }, { status: 404 });
  }
  await ensureHydrated();
  const body = (((await request.json().catch(() => ({}))) ?? {}) as Record<string, unknown>);
  if (typeof body.sessionId !== "string" || !body.sessionId) {
    return NextResponse.json({ error: "sessionId is required." }, { status: 400 });
  }
  const session = getSession(body.sessionId);
  if (!session) return NextResponse.json({ error: "Session not found yet — try again in a moment." }, { status: 409 });
  return { session, body };
}
