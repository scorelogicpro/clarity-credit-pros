/**
 * Letter PDF rendering — dispute letters (Part III §11.1, VI.6) and
 * freeze letters (Part IV Module 6/7 postal package).
 *
 * One renderer for every letter the consumer prints and mails:
 *   - 8.5" × 11", black on white, Times, the letter body exactly as
 *     stored (section headings set in bold).
 *   - The "[Signature]" line carries the consumer's actual signature
 *     once signed: the drawn mark (embedded image) or "/s/ Name" for a
 *     typed signature, with "Date signed" filled from the signature
 *     event. An unsigned letter keeps the blank and is stamped
 *     UNSIGNED at the top so it is never mistaken for a final copy.
 *   - The consumer's actual uploaded identity images — government
 *     photo ID (3.375" × 2.125") and proof of address (up to 7.5"
 *     wide) — are embedded at the bottom, after the signature, each
 *     in a thin border with a caption (§11.1). An image that cannot
 *     be embedded is never replaced with a placeholder: the PDF names
 *     it as missing.
 */

import { withoutTrackingBlock } from "./letter-text";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";

export interface LetterPdfSignature {
  signatureText: string;
  method: "typed" | "drawn";
  /** data:image/png;base64,… for a drawn signature. */
  signatureImage?: string | null;
  signedAt: string;
}

export interface LetterPdfEnclosure {
  label: string;
  kind: "photoId" | "proofOfAddress";
  bytes: Buffer | Uint8Array;
  contentType: string;
}

export interface LetterPdfInput {
  title: string;
  body: string;
  signature?: LetterPdfSignature | null;
  /** Shown at the top of an unsigned letter. */
  unsignedNotice?: string | null;
  enclosures: LetterPdfEnclosure[];
  /** Enclosures the letter needs but that could not be embedded. */
  missingEnclosures: string[];
}

const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 72;
const FONT_SIZE = 11;
const LEADING = 14.5;

/** Replace every character the standard font cannot encode, so a
 *  stray symbol never aborts the whole PDF. */
function safeText(font: PDFFont, text: string): string {
  const supported = new Set(font.getCharacterSet());
  let out = "";
  for (const ch of text.replace(/\t/g, "    ")) {
    const cp = ch.codePointAt(0)!;
    if (supported.has(cp)) out += ch;
    else if (ch === "•") out += "-";
    else if (ch === "✓") out += "v";
    else out += "?";
  }
  return out;
}

function wrap(font: PDFFont, size: number, text: string, width: number): string[] {
  if (text.length === 0) return [""];
  const words = text.split(/(\s+)/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const candidate = line + w;
    if (font.widthOfTextAtSize(candidate, size) <= width) {
      line = candidate;
      continue;
    }
    if (line.trim().length > 0) lines.push(line.trimEnd());
    // A single word wider than the line is hard-broken.
    let word = w.trimStart();
    while (font.widthOfTextAtSize(word, size) > width) {
      let cut = word.length;
      while (cut > 1 && font.widthOfTextAtSize(word.slice(0, cut), size) > width) cut--;
      lines.push(word.slice(0, cut));
      word = word.slice(cut);
    }
    line = word;
  }
  if (line.trim().length > 0 || lines.length === 0) lines.push(line.trimEnd());
  return lines;
}

function isHeading(line: string): boolean {
  const t = line.trim();
  return /^[IVX]+\.\s+\S/.test(t) || (/^[A-Z][A-Z0-9 ,;:'()\-&/§.—]{3,}$/.test(t) && t.length <= 90);
}

function formatSignedDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

async function embedImage(pdf: PDFDocument, bytes: Buffer | Uint8Array, contentType: string): Promise<PDFImage | null> {
  try {
    if (contentType === "image/jpeg") return await pdf.embedJpg(bytes);
    if (contentType === "image/png") return await pdf.embedPng(bytes);
  } catch {
    return null;
  }
  return null;
}

function dataUrlBytes(dataUrl: string): { bytes: Buffer; contentType: string } | null {
  const m = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  return { contentType: m[1], bytes: Buffer.from(m[2], "base64") };
}

export async function renderLetterPdf(input: LetterPdfInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(input.title);
  const regular = await pdf.embedFont(StandardFonts.TimesRoman);
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const italic = await pdf.embedFont(StandardFonts.TimesRomanItalic);
  const sans = await pdf.embedFont(StandardFonts.Helvetica);
  const sansBold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const width = PAGE_W - MARGIN * 2;

  let page: PDFPage = pdf.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;
  const newPage = () => {
    page = pdf.addPage([PAGE_W, PAGE_H]);
    y = PAGE_H - MARGIN;
  };
  const ensure = (h: number) => {
    if (y - h < MARGIN) newPage();
  };
  const drawLine = (text: string, font: PDFFont, size = FONT_SIZE, color = rgb(0, 0, 0)) => {
    for (const l of wrap(font, size, safeText(font, text), width)) {
      ensure(LEADING);
      page.drawText(l, { x: MARGIN, y: y - size, size, font, color });
      y -= LEADING;
    }
  };

  if (!input.signature && input.unsignedNotice) {
    drawLine(input.unsignedNotice, sansBold, 9, rgb(0.62, 0.1, 0.32));
    y -= 6;
  }

  // Signature assets, resolved once.
  let drawnSignature: PDFImage | null = null;
  if (input.signature?.method === "drawn" && input.signature.signatureImage) {
    const decoded = dataUrlBytes(input.signature.signatureImage);
    if (decoded) drawnSignature = await embedImage(pdf, decoded.bytes, decoded.contentType);
  }

  for (const raw of withoutTrackingBlock(input.body).split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (line.trim() === "[Signature]" && input.signature) {
      if (drawnSignature) {
        const h = 46;
        const w = Math.min((drawnSignature.width / drawnSignature.height) * h, width / 2);
        ensure(h + 4);
        page.drawImage(drawnSignature, { x: MARGIN, y: y - h, width: w, height: h });
        y -= h + 4;
      } else {
        drawLine(`/s/ ${input.signature.signatureText}`, italic, 13);
      }
      continue;
    }
    if (input.signature && line.trim() === "[Printed name]") {
      drawLine(input.signature.signatureText, regular);
      continue;
    }
    if (input.signature && /Date signed:\s*\[Date signed\]/.test(line)) {
      drawLine(line.replace("[Date signed]", formatSignedDate(input.signature.signedAt)), regular);
      continue;
    }
    if (line.trim().length === 0) {
      y -= LEADING * 0.6;
      continue;
    }
    drawLine(line, isHeading(line) ? bold : regular);
  }

  // Identity enclosures at the bottom of the letter (§11.1).
  if (input.enclosures.length > 0 || input.missingEnclosures.length > 0) {
    y -= LEADING;
    ensure(LEADING * 3);
    drawLine("ENCLOSED IDENTITY DOCUMENTS", bold);
    y -= 4;
  }
  const encWidth = PAGE_W - 72; // enclosures may use up to 7.5" of the page
  for (const enc of input.enclosures) {
    const img = await embedImage(pdf, enc.bytes, enc.contentType);
    if (!img) {
      drawLine(
        `${enc.label}: this image is in a format that cannot be embedded in the PDF (${enc.contentType}). Print the letter from the app's Print view to include it, or re-upload it as a JPG or PNG.`,
        sans,
        9,
      );
      continue;
    }
    let w: number;
    let h: number;
    if (enc.kind === "photoId") {
      // Owner instruction 2026-11-22: the license prints large and
      // legible — up to 6.5" × 4.1" (the full printable width), aspect
      // kept. (The master prompt's card size, 3.375" × 2.125", printed
      // too small to read.)
      const scale = Math.min(468 / img.width, 295 / img.height);
      w = img.width * scale;
      h = img.height * scale;
    } else {
      const maxH = PAGE_H - MARGIN * 2 - 30;
      const scale = Math.min(encWidth / img.width, maxH / img.height, 1.5);
      w = img.width * scale;
      h = img.height * scale;
    }
    ensure(h + 34);
    const x = (PAGE_W - w) / 2;
    page.drawRectangle({ x: x - 1, y: y - h - 1, width: w + 2, height: h + 2, borderColor: rgb(0, 0, 0), borderWidth: 1 });
    page.drawImage(img, { x, y: y - h, width: w, height: h });
    y -= h + 6;
    const caption = safeText(sans, `Enclosure: ${enc.label}`);
    page.drawText(caption, { x: (PAGE_W - sans.widthOfTextAtSize(caption, 9)) / 2, y: y - 9, size: 9, font: sans });
    y -= 26;
  }
  for (const missing of input.missingEnclosures) {
    drawLine(`${missing}: not yet uploaded — add it in Documents before mailing this letter.`, sans, 9, rgb(0.62, 0.1, 0.32));
  }

  return pdf.save();
}
