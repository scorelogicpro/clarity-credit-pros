/** LetterStream API Callback helpers (auth key, scan lines, USPS scan mapping). */
import { createHash, timingSafeEqual } from "crypto";

/** The push's `key` against the account's Authentication string
 *  (LETTERSTREAM_WEBHOOK_SECRET): the raw string, or an MD5/SHA-256
 *  of it combined with the push timestamp. Constant-time compare. */
export function letterStreamKeyMatches(key: string, timestamp: string, secret: string): boolean {
  if (!key || !secret) return false;
  const candidates = [
    secret,
    createHash("md5").update(secret + timestamp).digest("hex"),
    createHash("md5").update(timestamp + secret).digest("hex"),
    createHash("sha256").update(secret + timestamp).digest("hex"),
    createHash("sha256").update(timestamp + secret).digest("hex"),
  ];
  const k = Buffer.from(key.trim().toLowerCase());
  return candidates.some((c) => {
    const b = Buffer.from(c.toLowerCase());
    return b.length === k.length && timingSafeEqual(b, k);
  });
}

/** USPS scan status / code → the tracking log's event. */
export function eventForScan(status: string, code: string): "accepted" | "in_transit" | "delivered" | "failed" | "returned" {
  const t = `${status} ${code}`.toLowerCase();
  if (/return(ed)? to sender|returned|\brts\b/.test(t)) return "returned";
  if (/delivered|^01\b|\b01$/.test(t) && !/not delivered|undeliver|attempt/.test(t)) return "delivered";
  if (/undeliverable|refused|unclaimed|no such|vacant|insufficient address|deceased|unable to deliver|dead letter/.test(t)) return "failed";
  if (/accept|origin|picked up|shipment received|electronic shipping info/.test(t)) return "accepted";
  return "in_transit";
}

/** "11/20/2026", "2026-11-20 14:33:00", "2026-11-20T…" → YYYY-MM-DD. */
export function isoScanDate(raw: string): string | undefined {
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(raw);
  if (us) return `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}`;
  return undefined;
}

export interface ScanLine {
  batch_id?: unknown;
  job_id?: unknown;
  doc_id?: unknown;
  tracking_id?: unknown;
  scan_date?: unknown;
  scan_zip?: unknown;
  scan_facility?: unknown;
  scan_code?: unknown;
  scan_status?: unknown;
}

export function scanLines(json: unknown): ScanLine[] {
  let v = json;
  if (typeof v === "string") {
    try {
      v = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (Array.isArray(v)) return v.filter((x) => x && typeof x === "object") as ScanLine[];
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    for (const k of ["data", "items", "tracking", "line_items", "lines", "results"]) if (Array.isArray(o[k])) return scanLines(o[k]);
    if ("tracking_id" in o) return [o as ScanLine];
    const vals = Object.values(o).filter((x) => x && typeof x === "object" && "tracking_id" in (x as object));
    if (vals.length) return vals as ScanLine[];
  }
  return [];
}

