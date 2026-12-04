/**
 * Twilio inbound SMS webhook — POST /api/twilio/inbound.
 *
 * Twilio POSTs form-urlencoded inbound SMS here. The handler
 * (lib/integrations/twilio-inbound.ts) revokes text consent on
 * STOP and re-grants it on START; this route renders the empty
 * TwiML Twilio expects and always answers 200, even for an
 * unmatched number or an unrecognized message, so Twilio never
 * retries a STOP.
 *
 * The webhook URL to set in the Twilio console (Messaging →
 * Settings → Inbound message webhook, or per-number) is
 * https://muse-ai-credit-enforcement-os.onrender.com/api/twilio/inbound
 * — that is the owner's single remaining action for this item.
 * The URL in the console must match the URL Twilio signs exactly;
 * the signature is checked against request.url.
 *
 * This route takes no session — it is a provider webhook,
 * authenticated by the Twilio HMAC-SHA1 signature when
 * TWILIO_AUTH_TOKEN is set (see twilio-inbound.ts). No consumer
 * detail is ever leaked in the response.
 */

import { withJsonErrors } from "@/lib/http/json-handler";
import { handleTwilioInboundMessage } from "@/lib/integrations/twilio-inbound";

const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

export const POST = withJsonErrors(async function POST(request: Request) {
  const rawBody = await request.text();
  const params: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(rawBody)) {
    params[key] = value;
  }
  const outcome = handleTwilioInboundMessage({
    url: request.url,
    params,
    signature: request.headers.get("X-Twilio-Signature"),
  });
  // TwiML, not JSON: Twilio parses the response as TwiML. The
  // outcome is recorded in the command-center activity log by
  // the handler; the response itself carries no consumer detail.
  void outcome;
  return new Response(EMPTY_TWIML, {
    status: 200,
    headers: { "content-type": "text/xml; charset=utf-8" },
  });
});
