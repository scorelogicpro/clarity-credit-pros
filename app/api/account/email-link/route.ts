/**
 * POST /api/account/email-link — { email, next? } → emails a one-time
 * sign-in link. Always answers the same way, so it never reveals
 * whether an email has an account.
 */
import { NextResponse } from "next/server";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";
import { checkRateLimit } from "@/lib/http/rate-limit";
import { consumerIdForEmail, issueSignInLink, signInLinkEmail } from "@/lib/account/email-link";
import { sendEmail } from "@/lib/integrations/smtp-client";

const OK = { ok: true, message: "If that email has an account, a sign-in link is on its way. Check your inbox." };

export const POST = withJsonErrors(async function POST(request: Request) {
  const limited = checkRateLimit(request, "signInLink");
  if (limited) return limited;
  await ensureHydrated();
  const body = (await request.json().catch(() => null)) as { email?: unknown; next?: unknown } | null;
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const consumerId = email ? consumerIdForEmail(email) : null;
  if (consumerId) {
    const token = issueSignInLink(consumerId, typeof body?.next === "string" ? body.next : "/command-center");
    const msg = signInLinkEmail(token);
    const sent = await sendEmail({ to: email, subject: msg.subject, htmlBody: msg.htmlBody, textBody: msg.textBody, essential: true });
    if (!sent.ok) console.error("[account/email-link] send failed", sent.error.message);
  }
  return NextResponse.json(OK, { status: 200 });
});
