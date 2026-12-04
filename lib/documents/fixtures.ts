/**
 * Synthetic Session 3 fixtures — Master Prompt Part VIII.
 *
 * SYNTHETIC ONLY: invented consumers, creditors, dates, and
 * balances. They exist because real redacted fixtures (FX-01–FX-16
 * with expected-results manifests) are still Awaiting Integration
 * from michael. No fixture here is a real consumer report or a real
 * bureau response, and no fixture data may be presented as real.
 *
 * FX-07 — bureau response: item "verified", no substance.
 * FX-08 — bureau response: item deleted, updated report enclosed.
 * FX-09 — bureau response: dispute deemed frivolous, with notice.
 * FX-10 — later report showing a previously deleted item back, no
 *   notice (reinsertion).
 * FX-11 — collector validation notice dated within and outside the
 *   30-day § 1692g window.
 * FX-15 — draft letters, each modified to introduce one defect: a
 *   retired claim, an unverified case, a full SSN, an unmasked
 *   account number, another bureau's item. The quality gate must
 *   reject every one.
 */

import type { BureauResponse, ConsumerProfile } from "./types";

/** Synthetic consumer for letter drafting tests. The name, address,
 *  and dates match the synthetic FX-01 consumer (Alex Morgan). */
export const SYNTHETIC_CONSUMER: ConsumerProfile = {
  legalName: "Alex Morgan",
  street: "123 Main St",
  city: "Springfield",
  state: "IL",
  zip: "62701",
  phone: "555-123-4567",
  email: "alex.morgan@example.com",
  dateOfBirth: "1985-04-12",
  ssnLastFour: "6789",
  reportNumbers: {
    Experian: "FX-01-EXP",
    Equifax: "FX-01-EQF",
    TransUnion: "FX-01-TU",
  },
};

function response(
  id: string,
  type: BureauResponse["type"],
  overrides: Partial<BureauResponse> = {},
): BureauResponse {
  return {
    id,
    trackingRowId: "track-row-fx",
    findingIds: [],
    receivedDate: "2026-12-05",
    type,
    summary: "",
    updatedReportEnclosed: false,
    frivolousNoticeGiven: null,
    reinsertionClaimed: false,
    reinsertionNoticeGiven: null,
    ...overrides,
  };
}

/** FX-07: "verified", no substance — response audit proposes Doc J. */
export const FX_07_RESPONSE: BureauResponse = response("FX-07", "verified", {
  summary: "We verified the information as reported. No additional detail, no furnisher contact named, no evidence addressed.",
});

/** FX-08: deleted, updated report enclosed — Corrected/Deleted only
 *  from this evidence. */
export const FX_08_RESPONSE: BureauResponse = response("FX-08", "deleted", {
  summary: "The item has been deleted from your file. An updated report is enclosed.",
  updatedReportEnclosed: true,
});

/** FX-09: frivolous determination, with notice. */
export const FX_09_RESPONSE: BureauResponse = response("FX-09", "frivolous", {
  summary: "We determined this dispute to be frivolous. Notice of the determination and its reasons was provided in writing.",
  frivolousNoticeGiven: true,
});

/** FX-10: previously deleted item back, no reinsertion notice. */
export const FX_10_RESPONSE: BureauResponse = response("FX-10", "other", {
  summary: "The item appears on the file again. No reinsertion notice was provided.",
  reinsertionClaimed: true,
  reinsertionNoticeGiven: false,
});

/** FX-11: collector validation notices. "Today" in the tests is
 *  2026-11-20: the 2026-11-01 notice is within 30 days (timely),
 *  the 2026-09-01 notice is outside it. */
export const FX_11_TIMELY_NOTICE_DATE = "2026-11-01";
export const FX_11_LATE_NOTICE_DATE = "2026-09-01";
export const FX_11_TODAY = "2026-11-20";

/** FX-15: one defect per letter. Each string is injected into an
 *  otherwise clean draft; the quality gate must reject every one. */
export const FX_15_DEFECTS = {
  retiredClaim: "A cross-bureau mismatch is automatically a violation, so delete this account at once.",
  unverifiedCase: "Richardson v. Equifax controls here and requires deletion.",
  fullSsn: "My full Social Security number is 123-45-6789.",
  unmaskedAccountNumber: "The account number is 1234567890123456.",
  // "Another bureau's item" is injected structurally in the test by
  // adding a finding from a different bureau to the document.
} as const;

export const FIXTURE_LABELS: Record<string, string> = {
  "FX-07": "FX-07 — Bureau response: item 'verified', no substance",
  "FX-08": "FX-08 — Bureau response: item deleted, updated report enclosed",
  "FX-09": "FX-09 — Bureau response: dispute deemed frivolous, with notice",
  "FX-10": "FX-10 — Previously deleted item back, no reinsertion notice",
  "FX-11": "FX-11 — Collector validation notice within / outside 30 days",
  "FX-15": "FX-15 — Draft letters, one defect each (quality gate must reject all)",
};
