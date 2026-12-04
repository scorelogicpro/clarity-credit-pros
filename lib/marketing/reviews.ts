/**
 * Member reviews for the landing page (/).
 *
 * Only verified members' own words go here — never invented names,
 * quotes, ratings, counts, score changes or deletion results. Add an
 * entry only with the member's written permission on file, and keep
 * the outcome claims out: the review describes the experience of
 * using the software, not a credit result.
 *
 * While this list is empty the page shows an honest "reviews are
 * coming" panel instead of placeholder testimonials.
 */
export interface VerifiedReview {
  /** First name + last initial, as the member approved it. */
  name: string;
  /** City, ST — optional, only with permission. */
  location?: string;
  quote: string;
  /** ISO date the member gave permission to publish. */
  permissionDate: string;
  /** True only when the reviewer is a confirmed paying member. */
  verifiedMember: boolean;
}

export const VERIFIED_REVIEWS: VerifiedReview[] = [];
