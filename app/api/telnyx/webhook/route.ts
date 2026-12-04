/**
 * Telnyx fax webhook — POST /api/telnyx/webhook.
 *
 * Telnyx calls this when a fax changes state (fax.queued,
 * fax.media.processed, fax.sending.started, fax.delivered,
 * fax.failed). The event is recorded in the in-memory fax event
 * log, keyed by fax id — a fax.delivered event is the delivery
 * evidence for a fax sent through sendFax; a fax.failed event
 * carries the failure_reason Telnyx reports. Unknown event types
 * are recorded as received (never dropped silently) and answered
 * 200, so a future Telnyx event type does not start failing
 * deliveries.
 *
 * Authentication: Telnyx signs every webhook with Ed25519
 * (headers telnyx-signature-ed25519 + telnyx-timestamp, public
 * key TELNYX_PUBLIC_KEY). When the public key is set, a bad or
 * missing signature is 401 and nothing is recorded. While the
 * public key is unset the endpoint accepts unsigned events and
 * says so in its response — the owner must set TELNYX_PUBLIC_KEY
 * before going live, and /api/status reports the state honestly.
 * The raw body is read for verification; parsing or re-serializing
 * it first would invalidate the signature.
 *
 * This route takes no session — it is a provider webhook,
 * authenticated by the Ed25519 signature above, not by a consumer
 * session. The webhook URL to set in the Telnyx Mission Control
 * portal (Fax application → Webhook URL) is
 * https://muse-ai-credit-enforcement-os.onrender.com/api/telnyx/webhook
 */

import { NextResponse } from "next/server";
import { withJsonErrors } from "@/lib/http/json-handler";
import {
  getTelnyxFaxStatus,
  recordTelnyxFaxEvent,
  verifyTelnyxSignature,
} from "@/lib/integrations/telnyx-client";

export const POST = withJsonErrors(async function POST(request: Request) {
  const rawBody = await request.text();
  const signature = request.headers.get("telnyx-signature-ed25519");
  const timestamp = request.headers.get("telnyx-timestamp");
  const verification = verifyTelnyxSignature({ rawBody, signature, timestamp });
  const publicKeyConfigured = Boolean(process.env.TELNYX_PUBLIC_KEY);
  if (publicKeyConfigured && !verification.ok) {
    return NextResponse.json(
      { error: `Telnyx webhook signature could not be verified: ${verification.reason} Nothing was recorded.` },
      { status: 401 },
    );
  }
  let body: unknown;
  try {
    body = rawBody.trim() ? JSON.parse(rawBody) : null;
  } catch {
    return NextResponse.json({ error: "The webhook body is not valid JSON." }, { status: 400 });
  }
  const data = (body as { data?: Record<string, unknown> } | null)?.data ?? {};
  const eventType = typeof data.event_type === "string" ? data.event_type : "unknown";
  const payload = (data.payload ?? {}) as Record<string, unknown>;
  const faxId =
    (typeof payload.id === "string" && payload.id) ||
    (typeof payload.fax_id === "string" && payload.fax_id) ||
    (typeof data.id === "string" && data.id) ||
    "";
  const occurredAt = typeof data.occurred_at === "string" ? data.occurred_at : new Date().toISOString();
  const failureReason = typeof payload.failure_reason === "string" ? payload.failure_reason : null;
  if (!faxId) {
    return NextResponse.json(
      {
        received: true,
        recorded: false,
        note: `Telnyx event "${eventType}" carried no fax id, so nothing was recorded.`,
        signatureVerified: verification.ok,
      },
      { status: 200 },
    );
  }
  recordTelnyxFaxEvent({
    faxId,
    eventType,
    occurredAt,
    signatureVerified: verification.ok,
    failureReason,
  });
  return NextResponse.json({
    received: true,
    recorded: true,
    faxId,
    eventType,
    status: getTelnyxFaxStatus(faxId),
    signatureVerified: verification.ok,
    signatureNote: verification.ok
      ? "Signature validated against the Telnyx public key."
      : "TELNYX_PUBLIC_KEY is not configured, so this event was accepted unsigned. Set the public key in Render before going live.",
  });
});
