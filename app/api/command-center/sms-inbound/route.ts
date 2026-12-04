/**
 * Inbound SMS webhook — Master Prompt VI.7 (F-S5-05).
 *
 * POST /api/command-center/sms-inbound — Twilio posts an
 * `application/x-www-form-urlencoded` body for every inbound SMS:
 * `From`, `To`, `Body`, `MessageSid`, … STOP/UNSUBSCRIBE revokes
 * text consent immediately via `handleStopReply`; HELP gets a TwiML
 * reply; START does NOT re-subscribe (re-consent happens in the
 * app, where it is recorded with its source). See
 * `lib/command-center/sms-inbound.ts`.
 *
 * Signature: when `TWILIO_AUTH_TOKEN` is configured, the
 * `X-Twilio-Signature` header is validated and a mismatch is 403.
 * When the token is not configured the signature cannot be checked
 * and the request is accepted (dev/test only); the response says
 * so. Live receipt additionally needs this URL configured as the
 * messaging webhook in the Twilio console for the sending number —
 * that configuration is an external ops step, NOT done by this
 * code. Until it is configured, a real STOP text never reaches
 * this route; the manual `POST /api/command-center/preferences
 * { action: "stop" }` remains the fallback. Do not claim live
 * receipt works until the console step is done.
 *
 * The route always answers 200 to Twilio (except 403 on a bad
 * signature): an unknown number or an unrecognised message is not
 * an error, and Twilio retries non-2xx responses.
 */

import { NextResponse } from "next/server";
import { getTwilioConfig, verifyTwilioSignature } from "@/lib/integrations/twilio-client";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { handleInboundSms, twimlResponse } from "@/lib/command-center/sms-inbound";
import { withJsonErrors } from "@/lib/http/json-handler";

export const POST = withJsonErrors(async function POST(request: Request) {
  await ensureHydrated();
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return new NextResponse(twimlResponse(null), {
      status: 200,
      headers: { "content-type": "text/xml" },
    });
  }
  const params: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") params[key] = value;
  }
  const signature = request.headers.get("x-twilio-signature");
  const verification = verifyTwilioSignature({ url: request.url, params, signature });
  const tokenConfigured = getTwilioConfig().authToken !== null;
  if (tokenConfigured && !verification.ok) {
    return NextResponse.json({ error: verification.reason }, { status: 403 });
  }
  const result = handleInboundSms({ from: params.From ?? "", body: params.Body ?? "" });
  return new NextResponse(twimlResponse(result.reply), {
    status: 200,
    headers: {
      "content-type": "text/xml",
      "x-sms-inbound-action": result.action,
      ...(tokenConfigured ? {} : { "x-sms-signature": "not-validated-no-auth-token" }),
    },
  });
});
