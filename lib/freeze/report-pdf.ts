/**
 * Freeze completion report as a real PDF — Master Prompt Part IV
 * Module 16 (Tier 5, F-S4-22).
 *
 * The Module 16 final deliverable is a downloadable PDF. This
 * renders the existing completion report as one, with `pdf-lib`:
 * a real PDF (valid `%PDF-` header, loadable with
 * `PDFDocument.load`), never an HTML page renamed to .pdf. Latin-1
 * text only: pdf-lib's standard fonts have no Unicode embedding,
 * so every line is sanitised before drawing (curly quotes, bullets
 * and em dashes are replaced with ASCII equivalents).
 */

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { FreezeCompletionReport } from "./types";

/** Strip anything the standard fonts cannot draw. */
function sanitize(text: string): string {
  return text
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/—/g, "-")
    .replace(/–/g, "-")
    .replace(/•/g, "-")
    .replace(/[^\x00-\xFF]/g, "?");
}

const PAGE_WIDTH = 612; // Letter
const PAGE_HEIGHT = 792;
const MARGIN = 56;
const LINE_HEIGHT = 15;

/** Render the report to PDF bytes. */
export async function renderCompletionReportPdf(report: FreezeCompletionReport): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);
  let page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN;
  const draw = (text: string, size = 11, useBold = false, useMono = false): void => {
    if (y < MARGIN) {
      page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
      y = PAGE_HEIGHT - MARGIN;
    }
    page.drawText(sanitize(text), {
      x: MARGIN,
      y,
      size,
      font: useMono ? mono : useBold ? bold : font,
      color: rgb(0.12, 0.12, 0.12),
    });
    y -= LINE_HEIGHT;
  };
  const drawWrapped = (text: string, size = 11): void => {
    const maxWidth = PAGE_WIDTH - 2 * MARGIN;
    const words = sanitize(text).split(" ");
    let line = "";
    for (const word of words) {
      const next = line.length === 0 ? word : `${line} ${word}`;
      if (font.widthOfTextAtSize(next, size) > maxWidth && line.length > 0) {
        draw(line, size);
        line = word;
      } else {
        line = next;
      }
    }
    if (line.length > 0) draw(line, size);
  };
  draw("Clarity Credit Pros — Freeze Completion Report", 15, true);
  draw(`Generated ${report.generatedAt}`, 10);
  draw(`Consumer: ${report.consumerId}`, 10);
  y -= LINE_HEIGHT;
  draw("Summary", 12, true);
  draw(`Total agencies: ${report.totalAgencies}`);
  draw(`Eligible agencies: ${report.eligibleAgencies}`);
  draw(`Agencies confirmed frozen: ${report.confirmedCount}`);
  draw(`Agencies with a submitted request: ${report.submittedCount}`);
  draw(`Agencies awaiting a response: ${report.awaitingResponseCount}`);
  draw(`Agencies needing a manual action: ${report.manualActionCount}`);
  draw(`Completion rate: ${report.completionRate === null ? "not applicable (no eligible agencies)" : `${Math.round(report.completionRate * 100)}%`}`);
  draw(`All eligible agencies confirmed: ${report.allEligibleConfirmed ? "yes" : "no"}`);
  y -= LINE_HEIGHT;
  draw("Per-agency status", 12, true);
  for (const row of report.perAgency) {
    const num = row.confirmationNumber ? ` (${row.confirmationNumber})` : "";
    drawWrapped(`${row.agencyName} — ${row.status}${num}`, 10);
    drawWrapped(`Next action: ${row.nextAction}`, 10);
  }
  return pdf.save();
}
