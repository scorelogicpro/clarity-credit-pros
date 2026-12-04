/**
 * Anthropic API key expiry check (Phase 3, forced completion,
 * 2026-11-21).
 *
 * The live key (named 'michael-api-key' in the Anthropic console)
 * expires 2026-11-29. A key that dies silently takes every model
 * call with it — extraction, wizard personalization, the audit
 * second pass — so the app watches its own expiry date and says so
 * in /api/status before it bites.
 *
 * The expiry date lives in ANTHROPIC_API_KEY_EXPIRES_AT (an ISO
 * date, YYYY-MM-DD, or a full ISO timestamp — the date part is
 * what counts). It is a date, not a secret: it may appear in
 * diagnostics, logs, and /api/status. The key itself never does.
 * When the variable is unset the status is "unknown" and says so
 * honestly instead of guessing — set the variable in Render when
 * the key is rotated (see the rotation runbook).
 *
 * Alerts: T-7 (7 or fewer days left, more than 1) is
 * "expiring-soon"; T-1 (exactly 1 day left) is
 * "expiring-tomorrow"; the expiry day itself and any later day is
 * "expired". Email alerting is not available — SMTP is
 * unconfigured — so the alert surfaces in /api/status and as one
 * console.warn per process (maybeLogAnthropicKeyExpiryAlert).
 */

export type AnthropicKeyExpiryStatus =
  | "unknown"
  | "ok"
  | "expiring-soon"
  | "expiring-tomorrow"
  | "expired";

/** Days of warning before expiry: the T-7 alert. */
export const ANTHROPIC_KEY_EXPIRY_WARN_DAYS = 7;
/** The T-1 alert: exactly this many days left. */
export const ANTHROPIC_KEY_EXPIRY_CRITICAL_DAYS = 1;

export interface AnthropicKeyExpiry {
  status: AnthropicKeyExpiryStatus;
  /** The configured expiry date (YYYY-MM-DD), or null when unset. */
  expiresAt: string | null;
  /** Whole calendar days from today (UTC) to the expiry date, or
   *  null when unknown. 0 on the expiry day itself, negative after. */
  daysRemaining: number | null;
  /** Plain-words note for /api/status, or null when nothing needs
   *  saying. Never carries key material. */
  message: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole calendar days between two dates, UTC dates only — so a
 *  check run at 23:00 the day before expiry still reads 1, not 0. */
function wholeDaysBetween(from: Date, to: Date): number {
  const fromDay = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate());
  const toDay = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  return Math.round((toDay - fromDay) / DAY_MS);
}

/** Parse ANTHROPIC_API_KEY_EXPIRES_AT. Accepts YYYY-MM-DD or a
 *  full ISO timestamp; anything else is malformed. Returns the
 *  date at UTC midnight, or null. */
function parseExpiryDate(raw: string | undefined): Date | null {
  if (!raw || raw.trim().length === 0) return null;
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(trimmed);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== Number(match[1]) ||
    date.getUTCMonth() !== Number(match[2]) - 1 ||
    date.getUTCDate() !== Number(match[3])
  ) {
    return null;
  }
  return date;
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * The key-expiry status for right now (or for `now`, in tests).
 * Pure apart from reading the env var.
 */
export function getAnthropicKeyExpiry(now: Date = new Date()): AnthropicKeyExpiry {
  const raw = process.env.ANTHROPIC_API_KEY_EXPIRES_AT;
  if (!raw || raw.trim().length === 0) {
    return {
      status: "unknown",
      expiresAt: null,
      daysRemaining: null,
      message:
        "ANTHROPIC_API_KEY_EXPIRES_AT is not set, so the key's expiry date is unknown. Set it in Render to the key's expiry date (YYYY-MM-DD) when the key is rotated.",
    };
  }
  const expires = parseExpiryDate(raw);
  if (!expires) {
    return {
      status: "unknown",
      expiresAt: null,
      daysRemaining: null,
      message:
        "ANTHROPIC_API_KEY_EXPIRES_AT is set but is not a valid date (expected YYYY-MM-DD). Fix the value in Render.",
    };
  }
  const daysRemaining = wholeDaysBetween(now, expires);
  const expiresAt = formatDate(expires);
  if (daysRemaining <= 0) {
    return {
      status: "expired",
      expiresAt,
      daysRemaining,
      message:
        daysRemaining === 0
          ? `The Anthropic API key expires TODAY (${expiresAt}). Rotate it now — model calls will start failing with HTTP 401 once it is revoked.`
          : `The Anthropic API key expired ${-daysRemaining} day(s) ago (${expiresAt}). Rotate it now — model calls are failing with HTTP 401.`,
    };
  }
  if (daysRemaining <= ANTHROPIC_KEY_EXPIRY_CRITICAL_DAYS) {
    return {
      status: "expiring-tomorrow",
      expiresAt,
      daysRemaining,
      message: `The Anthropic API key expires TOMORROW (${expiresAt}). Rotate it today — see the rotation runbook.`,
    };
  }
  if (daysRemaining <= ANTHROPIC_KEY_EXPIRY_WARN_DAYS) {
    return {
      status: "expiring-soon",
      expiresAt,
      daysRemaining,
      message: `The Anthropic API key expires in ${daysRemaining} days (${expiresAt}). Rotate it before then — see the rotation runbook.`,
    };
  }
  return {
    status: "ok",
    expiresAt,
    daysRemaining,
    message: null,
  };
}

/** One log line per process, at most: the alert fires on the first
 *  /api/status call that sees an expiring or expired key and then
 *  stays quiet, so the log is a startup alert, not per-request
 *  noise. Email alerting is not available (SMTP unconfigured). */
let alertLogged = false;

export function maybeLogAnthropicKeyExpiryAlert(now: Date = new Date()): void {
  if (alertLogged) return;
  const expiry = getAnthropicKeyExpiry(now);
  if (expiry.status === "ok" || expiry.status === "unknown") return;
  alertLogged = true;
  console.warn(`[anthropic-key-expiry] ${expiry.message}`);
}

/** Test support: forget that the alert was logged. */
export function __resetAnthropicKeyExpiryAlertForTests(): void {
  alertLogged = false;
}
