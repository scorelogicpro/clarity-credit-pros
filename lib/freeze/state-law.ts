/**
 * State freeze-law registry — Master Prompt Part IV Module 4
 * (freeze audit C7, wave 4).
 *
 * Module 4 requires a state-law assessment keyed on the consumer's
 * state of residence, including Alabama. Verified entries are
 * recorded below with the statute, its official source, and the
 * verification date. A state with no entry returns UNVERIFIED —
 * nothing here invents a statute, a procedure, or a verification
 * date.
 *
 * ALABAMA — verified 2026-11-21 (Phase 2, item 9): Ala. Code
 * § 8-35-2 (security freeze — request in writing by certified
 * mail; the agency must place the freeze within 3 business days
 * and send written confirmation + PIN within 10 business days;
 * lift within 3 business days by written request, or within 15
 * minutes by phone/electronic request; fee up to $10 unless the
 * consumer is an identity-theft victim with a police report or
 * is 65+) and § 8-35-3 (notice of rights), Act 2012-500. Text
 * read at Justia; the official publisher is the Code of Alabama,
 * Alabama Legislature (alison.legislature.state.al.us). Note: the
 * published Ala. Code text still contains the $10 fee clause, but
 * federal law now requires free freezes at nationwide agencies
 * (15 U.S.C. § 1681c-1(i)) — the fee clause is recorded as the
 * statute reads, not as the price a consumer pays today.
 */

export interface VerifiedStateFreezeLaw {
  /** Two-letter state code, e.g. "AL". */
  state: string;
  /** The verified statute, e.g. "Ala. Code § 8-35-2" — only as recorded from an official source. */
  statute: string;
  /** The official source the statute was verified from (state legislature site, official code). */
  source: string;
  /** The date the statute was verified from that source (YYYY-MM-DD). */
  verifiedOn: string;
}

/**
 * Verified state freeze law, keyed by two-letter state code.
 * Alabama is verified (see the header); every other state has no
 * verified entry on file and returns UNVERIFIED. Add a row here
 * only with a statute verified from an official source, with the
 * source and the verification date recorded.
 */
export const VERIFIED_STATE_FREEZE_LAW: Record<string, VerifiedStateFreezeLaw> = {
  AL: {
    state: "AL",
    statute: "Ala. Code § 8-35-2",
    source:
      "Code of Alabama, Alabama Legislature (alison.legislature.state.al.us); text read back at https://law.justia.com/codes/alabama/2022/title-8/chapter-35/section-8-35-2/",
    verifiedOn: "2026-11-21",
  },
};

export type StateFreezeLawResult =
  | {
      state: string;
      result: "VERIFIED";
      statute: string;
      source: string;
      verifiedOn: string;
      note: string;
    }
  | {
      state: string;
      result: "UNVERIFIED";
      statute: null;
      source: null;
      verifiedOn: null;
      note: string;
    };

/** Normalize a state input to a two-letter code, or null when it is not one. */
export function normalizeStateCode(state: string | undefined | null): string | null {
  if (typeof state !== "string") return null;
  const code = state.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

/**
 * Assess the freeze law for a state of residence. Returns the
 * recorded verified entry where one exists, or an explicit
 * UNVERIFIED result where it does not. Never invents a statute.
 */
export function assessStateFreezeLaw(stateOfResidence: string | undefined | null): StateFreezeLawResult {
  const state = normalizeStateCode(stateOfResidence);
  if (!state) {
    return {
      state: "",
      result: "UNVERIFIED",
      statute: null,
      source: null,
      verifiedOn: null,
      note: "No state of residence was supplied, so no state freeze law was assessed.",
    };
  }
  const entry = VERIFIED_STATE_FREEZE_LAW[state];
  if (!entry) {
    return {
      state,
      result: "UNVERIFIED",
      statute: null,
      source: null,
      verifiedOn: null,
      note: `No verified state freeze law is on file for ${state}. No statute is cited and no state-law freeze right is claimed for this state.`,
    };
  }
  return {
    state,
    result: "VERIFIED",
    statute: entry.statute,
    source: entry.source,
    verifiedOn: entry.verifiedOn,
    note: `State freeze law for ${state} verified from an official source on ${entry.verifiedOn}: ${entry.statute}.`,
  };
}
