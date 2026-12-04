import { createHash } from "crypto";
import { ANALYTICS_ID_SALT, analyticsIdFromHex } from "@/lib/analytics/id";

/** Server-side twin of analyticsId (lib/analytics/id). */
export function analyticsIdSync(consumerId: string): string {
  return analyticsIdFromHex(createHash("sha256").update(`${ANALYTICS_ID_SALT}${consumerId}`).digest("hex"));
}
