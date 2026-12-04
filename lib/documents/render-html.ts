/**
 * Printable HTML letter rendering (Session 3, §11.1; S3-04a).
 *
 * Letters are plain-text bodies in storage; this renders one as a
 * printable HTML page — 8.5" x 11" with print CSS and a
 * professional legal-correspondence layout that mirrors the text
 * layout (sender block, recipient block, RE line, numbered
 * sections, signature). HTML is an output format the spec
 * explicitly allows for image embedding.
 *
 * Identity images are embedded ONLY from the consumer's actual
 * uploaded images, supplied as data URLs the caller resolved from
 * the stored S3 keys. An image that cannot be resolved is omitted
 * entirely and reported in `imagesMissing` — a placeholder image
 * is never output in a final letter, and a letter whose identity
 * images are missing is never MAIL-READY (the readiness rule lives
 * in the quality gate; this renderer only reports what it could
 * embed).
 */

import { withoutTrackingBlock } from "./letter-text";
import type { DisputeDocument } from "./types";

export interface IdentityImageDataUrls {
  photoId?: string | null;
  proofOfAddress?: string | null;
}

export interface RenderLetterHtmlResult {
  html: string;
  /** Identity images the letter claims but whose bytes could not
   *  be resolved (missing key or failed fetch). Never silently
   *  replaced with a placeholder. */
  imagesMissing: string[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Section headings in the text layout are numbered roman-numeral
 *  lines ("I. CONSUMER IDENTIFICATION…") or all-caps short lines
 *  ("RE: …", "SENT VIA …"). Everything else is a paragraph. */
function bodyToHtml(body: string): string {
  const paragraphs: string[] = [];
  for (const block of body.split(/\n\s*\n/)) {
    const text = block.trim();
    if (!text) continue;
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines.length === 1 && (/^[IVX]+\.\s+\S/.test(lines[0]) || /^[A-Z][A-Z0-9 ,;:'()\-&]{3,}$/.test(lines[0]))) {
      paragraphs.push(`<h2>${escapeHtml(lines[0])}</h2>`);
    } else {
      paragraphs.push(`<p>${lines.map(escapeHtml).join("<br>")}</p>`);
    }
  }
  return paragraphs.join("\n");
}

export function renderLetterHtml(
  doc: DisputeDocument,
  opts?: { identityImages?: IdentityImageDataUrls },
): RenderLetterHtmlResult {
  const imagesMissing: string[] = [];
  const images = opts?.identityImages ?? {};
  let enclosuresHtml = "";
  // The consumer's current uploads win (lib/documents/enclosures.ts);
  // a key stamped at drafting time with no resolvable bytes is
  // reported missing — never a placeholder image.
  if (images.photoId) {
    enclosuresHtml += `<figure class="identity-image photo-id"><img src="${images.photoId}" alt="Government-issued photo ID"><figcaption>Enclosure: copy of government-issued photo ID (driver's license)</figcaption></figure>`;
  } else if (doc.identityImageKeys?.photoId) {
    imagesMissing.push("photoId");
  }
  if (images.proofOfAddress) {
    enclosuresHtml += `<figure class="identity-image proof-of-address"><img src="${images.proofOfAddress}" alt="Proof of current address"><figcaption>Enclosure: copy of proof of current address (utility bill)</figcaption></figure>`;
  } else if (doc.identityImageKeys?.proofOfAddress) {
    imagesMissing.push("proofOfAddress");
  }
  if (enclosuresHtml) enclosuresHtml = `<h2>Enclosed identity documents</h2>\n${enclosuresHtml}`;

  // The signature line carries the actual signature once signed: the
  // drawn mark, or "/s/ Name" for a typed signature.
  let body = withoutTrackingBlock(doc.body);
  let signatureHtml = "";
  if (doc.signature) {
    const signedDate = new Date(doc.signature.signedAt);
    const dateText = Number.isNaN(signedDate.getTime())
      ? doc.signature.signedAt.slice(0, 10)
      : signedDate.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
    body = body.replace("[Signature]", "@@SIGNATURE@@").replace("[Date signed]", dateText).replace("[Printed name]", doc.signature.signatureText);
    const image = doc.signature.method === "drawn" ? doc.signature.signatureImage ?? null : null;
    signatureHtml =
      image && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(image)
        ? `<img class="signature" src="${image}" alt="Signature of ${escapeHtml(doc.signature.signatureText)}">`
        : `<span class="signature-typed">/s/ ${escapeHtml(doc.signature.signatureText)}</span>`;
  }

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(doc.title)} — ${escapeHtml(doc.consumer.legalName)}</title>
<style>
  @page { size: 8.5in 11in; margin: 1in; }
  * { box-sizing: border-box; }
  body { font-family: Georgia, "Times New Roman", serif; font-size: 12pt; line-height: 1.5; color: #000; background: #fff; margin: 0; }
  .page { width: 8.5in; min-height: 11in; margin: 0 auto; padding: 1in; }
  h1 { font-size: 13pt; margin: 0 0 12pt; }
  h2 { font-size: 12pt; margin: 18pt 0 6pt; text-transform: uppercase; }
  p { margin: 0 0 10pt; }
  .sender, .recipient { margin-bottom: 18pt; }
  .identity-image { margin: 18pt auto; text-align: center; page-break-inside: avoid; }
  .identity-image img { border: 1px solid #000; display: block; margin: 0 auto; }
  .identity-image.photo-id img { width: 6.5in; height: 4.1in; object-fit: contain; }
  .identity-image.proof-of-address img { max-width: 7.5in; }
  img.signature { height: 0.65in; width: auto; display: block; }
  .signature-typed { font-style: italic; font-size: 14pt; }
  .identity-image figcaption { font-size: 10pt; margin-top: 6pt; font-family: Arial, Helvetica, sans-serif; }
  @media print {
    body { background: #fff; }
    .page { padding: 0; width: auto; min-height: auto; }
  }
</style>
</head>
<body>
<div class="page">
<h1>${escapeHtml(doc.title)}</h1>
${bodyToHtml(body).replace("@@SIGNATURE@@", signatureHtml)}
${enclosuresHtml}
</div>
</body>
</html>`;
  return { html, imagesMissing };
}
