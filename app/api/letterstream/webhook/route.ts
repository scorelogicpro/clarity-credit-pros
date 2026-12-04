/**
 * LetterStream delivery webhook — POST /api/letterstream/webhook.
 *
 * LetterStream calls this when a certified-mail job changes state
 * (accepted, in transit, delivered, failed, returned). The event
 * is recorded on the tracking log rows that carry the tracking
 * number — a "delivered" event sets the receipt date and
 * recalculates the response deadline; every other event adds a
 * dated progress note only. No event ever marks an item
 * Corrected-Deleted, and no event is ever claimed as recorded
 * when no tracking row carries the number.
 *
 * Authentication: when LETTERSTREAM_WEBHOOK_SECRET is set in
 * Render, the caller must send it as the
 * `x-letterstream-webhook-secret` header (compared in constant
 * time); a mismatch is 401 and nothing is recorded. While the
 * secret is unset the endpoint accepts unsigned events and says
 * so in its response — the owner must set the secret before going
 * live, and /api/status reports the state honestly.
 *
 * LetterStream's webhook payload shape is account-issued (its API
 * docs come with the account), so the route normalizes the common
 * field aliases (trackingNumber/tracking_number, event/event_type,
 * eventDate/event_date) before recording. This route takes no
 * session — it is a provider webhook, authenticated by the shared
 * secret above, not by a consumer session.
 */

import { timingSafeEqual } from "crypto";
import { eventForScan, isoScanDate, letterStreamKeyMatches, scanLines } from "@/lib/integrations/letterstream-push";
import { NextResponse } from "next/server";
import { withJsonErrors } from "@/lib/http/json-handler";
import { recordLetterStreamDeliveryEvent } from "@/lib/documents/mailing";

function secretMatches(provided: string | null): boolean {
  const expected = process.env.LETTERSTREAM_WEBHOOK_SECRET;
  if (!expected) return true; // No secret configured — see module doc.
  if (!provided) return false;
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

/** Reads the push however LetterStream sends it: JSON, form-encoded,
 *  multipart, or a raw query string, plus any URL query parameters.
 *  A nested "data"/"payload" object or JSON string is flattened in. */
async function readPayload(request: Request): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  const url = new URL(request.url);
  url.searchParams.forEach((v, k) => {
    if (k !== "secret" && k !== "key") out[k] = v;
  });
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  const raw = await request.text().catch(() => "");
  const merge = (o: unknown) => {
    if (o && typeof o === "object" && !Array.isArray(o)) Object.assign(out, o as Record<string, unknown>);
  };
  if (raw.trim()) {
    if (type.includes("multipart/form-data")) {
      try {
        const form = await new Response(raw, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
        form.forEach((v, k) => (out[k] = typeof v === "string" ? v : ""));
      } catch {
        /* unreadable multipart — acknowledged below */
      }
    } else {
      try {
        merge(JSON.parse(raw));
      } catch {
        new URLSearchParams(raw).forEach((v, k) => (out[k] = v));
      }
    }
  }
  for (const nest of ["data", "payload", "event_data"]) {
    const n = out[nest];
    if (typeof n === "string") {
      try {
        merge(JSON.parse(n));
      } catch {
        /* not JSON */
      }
    } else merge(n);
  }
  return out;
}

function pick(body: Record<string, unknown>, keys: string[]): string {
  const lower = new Map(Object.entries(body).map(([k, v]) => [k.toLowerCase(), v]));
  for (const k of keys) {
    const v = lower.get(k.toLowerCase());
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number") return String(v);
  }
  return "";
}

/** GET / HEAD: LetterStream's connection test. */
export const GET = withJsonErrors(async function GET() {
  return NextResponse.json({ ok: true, endpoint: "letterstream-push", accepts: ["application/json", "application/x-www-form-urlencoded", "multipart/form-data"] });
});

export const HEAD = withJsonErrors(async function HEAD() {
  return new Response(null, { status: 200 });
});

/** LetterStream API Callback reply contract: HTTP 200 with exactly
 *  {"success":true,"reason":"Received data"} — anything else is
 *  reported as a failed push on their side. */
function letterStreamReply(success: boolean, reason: string) {
  return NextResponse.json({ success, reason }, { status: 200 });
}

/** LetterStream API Callback: four POST args (key, api_version,
 *  timestamp, json); json holds the tracking line items, or nothing
 *  for a heartbeat. */
async function handleLetterStreamPush(body: Record<string, unknown>) {
  const secret = process.env.LETTERSTREAM_WEBHOOK_SECRET ?? "";
  const key = typeof body.key === "string" ? body.key : "";
  const timestamp = typeof body.timestamp === "string" ? body.timestamp : String(body.timestamp ?? "");
  if (secret && !letterStreamKeyMatches(key, timestamp, secret)) {
    console.warn("[letterstream-push] authentication failed");
    return letterStreamReply(false, "Authentication failed: key does not match the authentication string.");
  }
  const lines = scanLines(body.json);
  if (lines.length === 0) return letterStreamReply(true, "Received data");
  let matched = 0;
  for (const line of lines) {
    const str = (x: unknown) => (typeof x === "string" ? x.trim() : typeof x === "number" ? String(x) : "");
    const trackingNumber = str(line.tracking_id).replace(/\s+/g, "");
    if (!trackingNumber) continue;
    const r = recordLetterStreamDeliveryEvent({
      trackingNumber,
      event: eventForScan(str(line.scan_status), str(line.scan_code)),
      eventDate: isoScanDate(str(line.scan_date)),
      providerJobId: str(line.job_id) || str(line.doc_id) || undefined,
    });
    if (r.matched) matched += 1;
  }
  console.info(`[letterstream-push] ${lines.length} scan line(s), ${matched} matched a tracking row`);
  return letterStreamReply(true, "Received data");
}

export const POST = withJsonErrors(async function POST(request: Request) {
  // LetterStream API Callback (form args key/api_version/timestamp/json).
  if ((request.headers.get("content-type") ?? "").toLowerCase().includes("form")) {
    const peek = await readPayload(request.clone());
    if ("json" in peek || "api_version" in peek) return handleLetterStreamPush(peek);
  }
  const secretConfigured = Boolean(process.env.LETTERSTREAM_WEBHOOK_SECRET);
  const url = new URL(request.url);
  const providedSecret = request.headers.get("x-letterstream-webhook-secret") ?? url.searchParams.get("secret") ?? url.searchParams.get("key");
  if (!secretMatches(providedSecret)) {
    return NextResponse.json(
      { error: "LetterStream webhook secret does not match. Nothing was recorded." },
      { status: 401 },
    );
  }
  const body = await readPayload(request);
  // Field names only (never values), so the account's push shape is visible in the logs.
  console.info(`[letterstream-push] fields: ${Object.keys(body).join(", ") || "(empty)"}`);
  const trackingNumber = pick(body, ["trackingNumber", "tracking_number", "tracking", "tracking_no", "trackingnum", "tracking_num", "usps_tracking", "barcode", "imb"]);
  const event = pick(body, ["event", "event_type", "status", "status_text", "status_desc", "status_code", "state"]);
  const eventDate = pick(body, ["eventDate", "event_date", "date", "status_date", "event_time", "timestamp", "datetime"]) || undefined;
  const providerJobId = pick(body, ["providerJobId", "jobId", "job_id", "job", "id", "doc", "docid", "doc_id", "unique_id", "uniqueid"]) || undefined;
  if (!trackingNumber && !providerJobId) {
    // Acknowledge (200) so LetterStream does not mark the endpoint
    // down; nothing to record without a tracking number or job id.
    return NextResponse.json({ received: true, matched: false, note: "No tracking number or job id in the push; nothing recorded.", fields: Object.keys(body) });
  }
  const result = recordLetterStreamDeliveryEvent({ trackingNumber, event, eventDate, providerJobId });
  return NextResponse.json({
    received: true,
    matched: result.matched,
    logsUpdated: result.logsUpdated,
    rowsUpdated: result.rowsUpdated,
    note: result.note,
    signatureVerified: secretConfigured,
    signatureNote: secretConfigured
      ? "Webhook secret matched."
      : "LETTERSTREAM_WEBHOOK_SECRET is not configured, so this event was accepted unsigned. Set the secret in Render before going live.",
  });
});
