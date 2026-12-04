/**
 * Identifier masking — Master Prompt I.7.
 *
 * - Full SSN: never exposed outside the vault, never in logs, email,
 *   dashboard cards, summaries, exports, or filenames.
 * - Account numbers: masked to the last four everywhere outside the vault.
 * - No full identifier ever reaches the browser.
 */

export function maskAccountNumber(accountNumber: string): string {
  const digits = accountNumber.replace(/\D/g, "");
  if (digits.length <= 4) return `•••• ${digits}`;
  return `•••• ${digits.slice(-4)}`;
}

export function maskSsnLastFour(lastFour: string): string {
  const digits = lastFour.replace(/\D/g, "").slice(-4);
  return `•••-••-${digits}`;
}

/**
 * The plain-words label for an account whose number the report
 * does not print. Used everywhere an "ending 1234" would otherwise
 * appear, so a missing identifier is always flagged the same way
 * and never rendered as "ending null" / "ending undefined".
 */
export const ACCOUNT_NUMBER_NOT_PRINTED = "account number not printed on the report";

export function accountEndingLabel(accountLastFour: string | null | undefined, accountNumberPrefix?: string | null): string {
  // Bureaus mask different ends of the number (2026-11-22): Equifax
  // prints the end, TransUnion / Experian the start.
  if (accountLastFour && accountNumberPrefix) return `${accountNumberPrefix}…${accountLastFour}`;
  if (accountLastFour) return `ending ${accountLastFour}`;
  if (accountNumberPrefix) return `beginning ${accountNumberPrefix}`;
  return ACCOUNT_NUMBER_NOT_PRINTED;
}

/** Masked last four for display, or the not-printed label. */
export function maskedLastFour(accountLastFour: string | null | undefined): string {
  return accountLastFour ? `•••• ${accountLastFour}` : ACCOUNT_NUMBER_NOT_PRINTED;
}

/** Reject any value that looks like a full SSN (###-##-#### or 9 digits). */
export function looksLikeFullSsn(value: string): boolean {
  return /\b\d{3}-\d{2}-\d{4}\b/.test(value) || /\b\d{9}\b/.test(value);
}

/** Reject a value that looks like a full (unmasked) account number: 6+ digits. */
export function looksLikeFullAccountNumber(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 6 && /^\d[\d\s-]*\d$/.test(value.trim());
}

/**
 * Scrub a string for logging / display. Throws if a full SSN is present —
 * callers must not log it at all.
 */
export function scrubForLog(value: string): string {
  if (looksLikeFullSsn(value)) {
    throw new Error("Refused to log a value containing a full SSN (I.7).");
  }
  return value;
}
