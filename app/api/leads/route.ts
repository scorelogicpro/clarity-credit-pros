/**
 * Site lead capture — POST { email, consent: true, source?, pagePath? }.
 *
 * Stores the email only when consent is true (the visitor ticked the
 * box showing LEAD_CONSENT_TEXT). Returns { analyticsId } so the
 * browser can tie its anonymous PostHog visitor to this lead with a
 * pseudonymous id — the email never goes to PostHog.
 */
import { NextResponse } from "next/server";
import { validateEmail } from "@/lib/onboarding/store";
import { captureLead } from "@/lib/leads/store";
import { checkRateLimit, clientIp } from "@/lib/http/rate-limit";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

const SOURCE = /^[a-z0-9_-]{1,40}$/;

export const POST = withJsonErrors(async function POST(request: Request) {
  const limited = checkRateLimit(request, "leadCapture");
  if (limited) return limited;
  let body: Record<string, unknown>;
  try {
    body = ((await request.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  if (typeof body.email !== "string") return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  const email = validateEmail(body.email);
  if (!email.ok) return NextResponse.json({ error: email.reason }, { status: 400 });
  if (body.consent !== true) {
    return NextResponse.json({ error: "Tick the box to agree to receive emails." }, { status: 400 });
  }
  const source = typeof body.source === "string" && SOURCE.test(body.source) ? body.source : "site_footer";
  const pagePath =
    typeof body.pagePath === "string" && body.pagePath.startsWith("/") ? body.pagePath.split(/[?#]/)[0].slice(0, 200) : "/";
  await ensureHydrated();
  const lead = captureLead({
    email: email.normalized,
    source,
    pagePath,
    ip: clientIp(request),
    userAgent: request.headers.get("user-agent") ?? "",
  });
  return NextResponse.json({ ok: true, analyticsId: lead.analyticsId });
});
