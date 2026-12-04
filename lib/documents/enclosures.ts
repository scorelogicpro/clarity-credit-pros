/**
 * Identity enclosures for every printed letter (§11.1; Part IV
 * Module 6 identity-document inventory).
 *
 * The consumer's CURRENT uploads on their session win — a photo ID or
 * utility bill uploaded after a letter was drafted still prints at the
 * bottom of that letter. The keys stamped on a dispute document at
 * drafting time are the fallback. Bytes are fetched server-side; an
 * image that cannot be fetched is reported missing, never replaced.
 */

import { fetchIdentityImageDataUrl, fetchStoredImageBytes } from "@/lib/integrations/file-store";
import type { OnboardingSession } from "@/lib/onboarding/store";
import type { LetterPdfEnclosure } from "./letter-pdf";

export const ENCLOSURE_LABELS = {
  photoId: "copy of government-issued photo ID (driver's license)",
  proofOfAddress: "copy of proof of current address (utility bill)",
} as const;

export interface IdentityImageKeys {
  photoId: string | null;
  proofOfAddress: string | null;
}

export function identityImageKeysFor(
  session: OnboardingSession | null | undefined,
  fallback?: { photoId: string | null; proofOfAddress: string | null } | null,
): IdentityImageKeys {
  const images = session?.identityImages ?? null;
  return {
    photoId: images?.photoId?.s3Key ?? fallback?.photoId ?? null,
    proofOfAddress: images?.proofOfAddress?.s3Key ?? fallback?.proofOfAddress ?? null,
  };
}

/** Bytes for the PDF renderer, plus the human names of anything missing. */
export async function loadPdfEnclosures(keys: IdentityImageKeys): Promise<{ enclosures: LetterPdfEnclosure[]; missing: string[] }> {
  const enclosures: LetterPdfEnclosure[] = [];
  const missing: string[] = [];
  for (const kind of ["photoId", "proofOfAddress"] as const) {
    const key = keys[kind];
    const label = ENCLOSURE_LABELS[kind];
    const name = label.charAt(0).toUpperCase() + label.slice(1);
    if (!key) {
      missing.push(name);
      continue;
    }
    const got = await fetchStoredImageBytes(key);
    if (!got) {
      missing.push(name);
      continue;
    }
    enclosures.push({ kind, label, bytes: got.bytes, contentType: got.contentType });
  }
  return { enclosures, missing };
}

/** Data URLs for the printable HTML renderers. */
export async function loadHtmlEnclosures(keys: IdentityImageKeys): Promise<{ photoId: string | null; proofOfAddress: string | null }> {
  return {
    photoId: keys.photoId ? await fetchIdentityImageDataUrl(keys.photoId) : null,
    proofOfAddress: keys.proofOfAddress ? await fetchIdentityImageDataUrl(keys.proofOfAddress) : null,
  };
}
