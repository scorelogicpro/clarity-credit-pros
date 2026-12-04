/**
 * Consumer-facing MyFreeScoreNow text. Client-safe: plain strings only
 * (hashing lives in lib/billing/mfsn-membership.ts, server-side).
 *
 * The two consents are VERBATIM from the MyFreeScoreNow User Experience
 * Guidelines (§2 Consent Example, §3 FCRA written instruction) with
 * "Your Organization Name" filled in. Do not edit the wording without
 * MFSN's approval — a wording change also forces every member to
 * re-consent, because the stored version no longer matches.
 */

export const MFSN_ORG_NAME = "Score Logic Pro LLC (Clarity Credit Pros)";

export const MFSN_CONSENT_TEXT = {
  fcra_written_instruction:
    "By submitting this registration form, I understand that I am providing written instructions in accordance with the Fair Credit Reporting Act, authorizing MyFreeScoreNow to obtain my credit information from the personal credit report maintained by one or more nationwide credit reporting agencies. I hereby authorize MyFreeScoreNow to access my personal credit information in order to confirm my identity and display my credit information and/or score to me.",
  report_access: `I am giving my consent to MyFreeScoreNow and “${MFSN_ORG_NAME}”, to gain access to my report and I understand and agree that any third-party’s access and use of it may also involve the use of third-party software.`,
} as const;

export type MfsnConsentKey = keyof typeof MFSN_CONSENT_TEXT;
export const MFSN_CONSENT_KEYS: MfsnConsentKey[] = ["fcra_written_instruction", "report_access"];

/** FTC 16 CFR § 255.5 material-connection disclosure, shown above every MFSN call to action. */
export const MFSN_AFFILIATE_DISCLOSURE =
  "Clarity Credit Pros is paid a commission by MyFreeScoreNow when you enroll. Your plan is billed by MyFreeScoreNow.";

/** MFSN UX Guidelines §1: the payment page must say who is paid and that no refunds apply. */
export const MFSN_PAYMENT_NOTICE =
  "Your monitoring subscription payment is made to MyFreeScoreNow, not to Clarity Credit Pros. No refunds are applicable.";

/** MFSN UX Guidelines §2: authentication disclosures, shown next to the enrollment action. */
export const MFSN_AUTH_DISCLOSURES = [
  "Your phone number may be used for authentication.",
  "Your identity information may be used to confirm your identity.",
  "A message (SMS) may be sent to your mobile device if you are eligible for enrollment or authentication.",
] as const;
