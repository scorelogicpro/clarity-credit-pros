/**
 * POST /api/unsubscribe?t=<signed token> — one-click unsubscribe from
 * non-essential email. Works without signing in (CAN-SPAM) and accepts
 * the RFC 8058 one-click body (List-Unsubscribe=One-Click) as well as
 * JSON { t }. GET never changes anything (mail scanners prefetch).
 */
import { NextResponse } from "next/server";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";
import { verifyUnsubscribeToken } from "@/lib/email/unsubscribe";
import { unsubscribeEmail } from "@/lib/command-center/preferences";
import { unsubscribeLeadById } from "@/lib/leads/store";

export const dynamic = "force-dynamic";

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let token = new URL(request.url).searchParams.get("t");
  if (!token && (request.headers.get("content-type") ?? "").includes("application/json")) {
    const body = (await request.json().catch(() => null)) as { t?: unknown } | null;
    token = typeof body?.t === "string" ? body.t : null;
  }
  const consumerId = verifyUnsubscribeToken(token);
  if (!consumerId) return NextResponse.json({ error: "This unsubscribe link isn't valid. Reply to any email with \"unsubscribe\" and we'll remove you." }, { status: 400 });
  if (consumerId.startsWith("lead_")) unsubscribeLeadById(consumerId);
  else if (!consumerId.startsWith("seed:")) unsubscribeEmail(consumerId);
  return NextResponse.json({ ok: true });
});
