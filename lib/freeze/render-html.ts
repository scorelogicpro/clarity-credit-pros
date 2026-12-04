/**
 * Printable HTML for a freeze request letter — Master Prompt Part IV
 * Module 12 (Tier 5, F-S4-17).
 *
 * A stored freeze request's letter text rendered as a printable
 * HTML page (8.5" x 11" with print CSS), following the Tier 3
 * dispute-letter pattern (`lib/documents/render-html.ts`). The
 * letter text is the stored record — nothing is regenerated or
 * altered here, so the printed copy matches the request exactly.
 */

import type { FreezeRequest } from "./types";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Render the stored letter text as printable HTML. */
/** The consumer's identity images as data URLs, embedded at the
 *  bottom of the letter (Module 6 identity-document inventory,
 *  §11.1 layout). Missing images are simply not embedded. */
export interface FreezeLetterImages {
  photoId?: string | null;
  proofOfAddress?: string | null;
}

export function renderFreezeRequestHtml(request: FreezeRequest, images: FreezeLetterImages = {}): string {
  const paragraphs: string[] = [];
  for (const block of request.letterText.split(/\n\s*\n/)) {
    const text = block.trim();
    if (!text) continue;
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    if (
      lines.length === 1 &&
      (/^[IVX]+\.\s+\S/.test(lines[0]) || /^[A-Z][A-Z0-9 ,;:'()\-\u0026]{3,}$/.test(lines[0]))
    ) {
      paragraphs.push(`<h2>${escapeHtml(lines[0])}</h2>`);
    } else {
      paragraphs.push(`<p>${lines.map(escapeHtml).join("<br>")}</p>`);
    }
  }
  const destinationNote =
    request.destinationSource === "verified"
      ? "Destination verified."
      : request.destinationSource === "consumer-provided"
        ? "Destination provided by the consumer."
        : "Destination UNVERIFIED — confirm the agency's address before mailing.";
  let enclosures = "";
  if (images.photoId) {
    enclosures += `<figure class="identity-image photo-id"><img src="${images.photoId}" alt="Government-issued photo ID"><figcaption>Enclosure: copy of government-issued photo ID (driver's license)</figcaption></figure>`;
  }
  if (images.proofOfAddress) {
    enclosures += `<figure class="identity-image proof-of-address"><img src="${images.proofOfAddress}" alt="Proof of current address"><figcaption>Enclosure: copy of proof of current address (utility bill)</figcaption></figure>`;
  }
  if (enclosures) enclosures = `<h2>Enclosed identity documents</h2>\n${enclosures}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Freeze request — ${escapeHtml(request.agencyId)}</title>
<style>
  @page { size: letter; margin: 1in; }
  body { font-family: Georgia, serif; font-size: 12pt; line-height: 1.5; color: #111; margin: 1in; }
  h2 { font-size: 12pt; text-transform: uppercase; margin: 1.2em 0 0.4em; }
  p { margin: 0 0 0.8em; }
  .meta { font-size: 10pt; color: #555; border-bottom: 1px solid #999; padding-bottom: 0.5em; margin-bottom: 1em; }
  .identity-image { margin: 18pt auto; text-align: center; page-break-inside: avoid; }
  .identity-image img { border: 1px solid #000; display: block; margin: 0 auto; }
  .identity-image.photo-id img { width: 3.375in; height: 2.125in; object-fit: contain; }
  .identity-image.proof-of-address img { max-width: 7.5in; max-height: 9in; }
  .identity-image figcaption { font-size: 10pt; margin-top: 6pt; font-family: Arial, Helvetica, sans-serif; }
  @media print { body { margin: 0; } }
</style>
</head>
<body>
<div class="meta">Freeze request ${escapeHtml(request.id)} &middot; ${escapeHtml(request.agencyId)} &middot; ${escapeHtml(request.createdAt)}<br>${escapeHtml(destinationNote)}</div>
${paragraphs.join("\n")}
${enclosures}
</body>
</html>`;
}
