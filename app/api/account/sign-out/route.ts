/** POST /api/account/sign-out — { sessionId } ends this session; sign in again to continue. */
import { NextResponse } from "next/server";
import { revokeSession } from "@/lib/onboarding/store";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  const body = (await request.json().catch(() => null)) as { sessionId?: unknown } | null;
  if (typeof body?.sessionId === "string" && body.sessionId) revokeSession(body.sessionId);
  return NextResponse.json({ signedOut: true });
});
