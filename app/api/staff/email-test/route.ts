/**
 * POST /api/staff/email-test — sends ONE test email to the company's
 * own mailbox (SMTP_FROM) to prove the live SMTP login works.
 * Locked: requires header `x-email-test-token` equal to the Render env
 * EMAIL_TEST_TOKEN (≥ 32 chars). Unset/empty token = route disabled
 * (404). Recipient is fixed; nothing in the request can change it.
 * At most 3 sends per hour per instance. Returns only the outcome code.
 */
import { NextResponse } from "next/server";
import { timingSafeEqual } from "crypto";
import { withJsonErrors } from "@/lib/http/json-handler";
import { getSmtpConfig, sendEmail } from "@/lib/integrations/smtp-client";

const sent: number[] = [];

export const POST = withJsonErrors(async function POST(request: Request) {
  const expected = process.env.EMAIL_TEST_TOKEN ?? "";
  const given = request.headers.get("x-email-test-token") ?? "";
  const ok =
    expected.length >= 32 &&
    given.length === expected.length &&
    timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!ok) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const now = Date.now();
  while (sent.length && now - sent[0] > 3_600_000) sent.shift();
  if (sent.length >= 3) return NextResponse.json({ error: "Test limit reached (3 per hour)." }, { status: 429 });
  sent.push(now);
  const to = (getSmtpConfig().from || "").replace(/^.*<([^>]+)>.*$/, "$1").trim();
  const stamp = new Date().toISOString();
  const result = await sendEmail({
    to,
    subject: `Clarity Credit Pros — email test ${stamp}`,
    textBody: `This is a test from the live app at ${stamp}. If you can read this, outgoing email from info@claritycreditpros.com works.`,
    htmlBody: `<p>This is a test from the live app at ${stamp}.</p><p>If you can read this, outgoing email from info@claritycreditpros.com works.</p>`,
  });
  return NextResponse.json(
    result.ok ? { sent: true, to, stamp } : { sent: false, to, code: result.error.code, message: result.error.message },
    { status: result.ok ? 200 : 502 },
  );
});
