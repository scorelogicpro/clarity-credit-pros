/**
 * Server-side ConsumerProfile from an onboarding session.
 *
 * The documents draft route builds the letter profile from the
 * session's stored contact (legalName = mailing first + last name,
 * mailing street/city/state/zip, phone, email, dateOfBirth,
 * ssnLastFour) and the session's upload records (report numbers,
 * masked to last four). The SSN last four is read from the stored
 * session and used only server-side to build the letter header —
 * it is never returned to the browser. If the stored contact is
 * incomplete, the caller gets a plain-language message telling the
 * consumer to add the missing details in onboarding. Values are
 * never invented.
 */

import type { ConsumerProfile } from "./types";
import type { Bureau } from "@/lib/onboarding/first-look";
import type { OnboardingSession, SessionContact } from "@/lib/onboarding/store";

/**
 * The stored contact carries dateOfBirth / ssnLastFour once the
 * onboarding contact step records them (a sibling change adds them
 * to SessionContact). Read them loosely so this works whether or
 * not that type change has landed yet.
 */
type StoredContact = SessionContact & { dateOfBirth?: unknown; ssnLastFour?: unknown };

/**
 * Accept the stored SSN last four in either stored form: the raw
 * four digits ("1234") or the masked form the contact API returns
 * ("•••-••-1234"). Anything else — including a longer digit string
 * that could be a full SSN — is not a last-four and is treated as
 * missing, never stored or logged.
 */
export function extractSsnLastFour(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (/^\d{4}$/.test(trimmed)) return trimmed;
  const masked = trimmed.match(/^•••-••-(\d{4})$/);
  if (masked) return masked[1];
  return null;
}

/**
 * Display form of a stored phone number for a letter header.
 *
 * Onboarding stores phones E.164-normalized ("+15551234567"), but a
 * letter header prints the number in prose, where the §14 quality
 * gate reads a run of 10+ digits as an unmasked account number and
 * blocks the letter (findUnmaskedAccountNumbers strips the dashed /
 * spaced / parenthesised US forms and E.164 international forms
 * before scanning). Formatting a 10-digit US number as
 * "(555) 123-4567" is the same number in the display form the gate
 * already recognises — nothing is invented, and a genuine
 * account-number-shaped run is still caught. Numbers that are not
 * 10-digit US numbers are left exactly as stored.
 */
export function formatPhoneForLetter(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits.length === 10 ? digits : null;
  if (!ten) return phone;
  return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}

/**
 * Build the ConsumerProfile from a stored onboarding session, or
 * return the plain-language 400 message when the contact is
 * incomplete. Never invents a value.
 */
export function profileFromSession(
  session: OnboardingSession,
): { profile: ConsumerProfile } | { error: string } {
  const contact = (session.contact ?? {}) as StoredContact;
  const missing: string[] = [];
  const legalName = [contact.mailingFirstName, contact.mailingMiddleName ?? null, contact.mailingLastName]
    .map((v) => (typeof v === "string" ? properName(v.trim()) : ""))
    .filter(Boolean)
    .join(" ");
  if (!legalName) missing.push("your full name");
  const street = typeof contact.mailingStreet === "string" ? contact.mailingStreet.trim() : "";
  const city = typeof contact.mailingCity === "string" ? contact.mailingCity.trim() : "";
  const state = typeof contact.mailingState === "string" ? contact.mailingState.trim() : "";
  const zip = typeof contact.mailingZip === "string" ? contact.mailingZip.trim() : "";
  if (!street || !city || !state || !zip) missing.push("your mailing address");
  const phone = typeof contact.phone === "string" ? contact.phone.trim() : "";
  if (!phone) missing.push("your phone number");
  const email = typeof contact.email === "string" ? contact.email.trim() : "";
  if (!email) missing.push("your email address");
  const dateOfBirth = typeof contact.dateOfBirth === "string" ? contact.dateOfBirth.trim() : "";
  if (!dateOfBirth) missing.push("your date of birth");
  const ssnLastFour = extractSsnLastFour(contact.ssnLastFour);
  if (!ssnLastFour) missing.push("the last four of your Social Security number");
  if (missing.length > 0) {
    return {
      error:
        `Add ${missing.join(", ")} in onboarding before drafting letters — ` +
        "your letters need your full name, mailing address, date of birth, and the last four of your Social Security number.",
    };
  }
  // Narrow for the compiler: a null last-four always lands in
  // `missing` above, so this is unreachable in practice.
  if (ssnLastFour === null) {
    return { error: "Add the last four of your Social Security number in onboarding before drafting letters." };
  }
  // Report numbers come from the session's upload records where
  // present (UploadRecord.reportNumberLastFour, already masked to
  // last four on storage). A bureau with no record is left out;
  // the letter header says "Unknown — please identify" for it.
  const reportNumbers: Partial<Record<Bureau, string>> = {};
  for (const record of session.uploadRecords ?? []) {
    if (record.reportNumberLastFour) reportNumbers[record.bureau] = record.reportNumberLastFour;
  }
  const profile: ConsumerProfile = {
    legalName,
    street,
    city,
    state,
    zip,
    phone: formatPhoneForLetter(phone),
    email,
    dateOfBirth,
    ssnLastFour,
    ...(Object.keys(reportNumbers).length > 0 ? { reportNumbers } : {}),
  };
  return { profile };
}

/** A name typed all lower- or all upper-case ("michael phillip inlow")
 *  is printed in proper case on letters; mixed case is kept as typed
 *  ("McDonald", "DeShawn"). */
export function properName(name: string): string {
  if (name !== name.toLowerCase() && name !== name.toUpperCase()) return name;
  return name
    .toLowerCase()
    .replace(/(^|[\s'-])([a-z])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}
