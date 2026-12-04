/**
 * Bureau mailing addresses — the single source of truth, used by the
 * dispute-letter drafting engine (lib/documents/drafting.ts) and by
 * the onboarding letter preview.
 *
 * Client-safe: no Node imports, type-only Bureau import. These are
 * the bureaus' published dispute addresses; they are recipient
 * addresses for letters, never the consumer's address.
 */

import type { Bureau } from "@/lib/audit/types";

/**
 * One bureau dispute address, with its source and verification
 * date (VII.5, S6-34). Source: Part III §11.1 of the Master Prompt
 * — the dispute addresses the spec gives, verified against the
 * spec exactly (Session 3 audit). verificationDate is null until
 * an administrator records a real verification (see
 * recordBureauAddressVerification in lib/staff/addresses.ts) —
 * never invented, never defaulted.
 */
export interface BureauAddressRecord {
  name: string;
  address: string;
  source: string;
  verificationDate: string | null;
}

export const BUREAU_ADDRESSES: Record<Bureau, BureauAddressRecord> = {
  Experian: { name: "Experian", address: "P.O. Box 4500, Allen, TX 75013", source: "Master Prompt Part III §11.1", verificationDate: null },
  Equifax: { name: "Equifax Information Services LLC", address: "P.O. Box 740256, Atlanta, GA 30374-0256", source: "Master Prompt Part III §11.1", verificationDate: null },
  TransUnion: { name: "TransUnion LLC, Consumer Dispute Center", address: "P.O. Box 2000, Chester, PA 19016", source: "Master Prompt Part III §11.1", verificationDate: null },
};
