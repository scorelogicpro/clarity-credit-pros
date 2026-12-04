/**
 * Plain-text report sources — TXT upload + DOCX text extraction
 * (P2-7, MASTER-AUDIT-REPORT.md §9.3).
 *
 * PDF and photo reports are read by the model natively (PDF document
 * block / image block in lib/audit/extract-model.ts). A .txt file and
 * a .docx file carry no such block: both resolve to plain text first,
 * and the model prompt receives that text like any other text — the
 * extraction prompt, validation, merge, dedupe, and partial-failure
 * bookkeeping are shared with the PDF path.
 *
 * Honest limits, stated here because the code must not overclaim
 * them:
 * - Bureau attribution for TXT/DOCX relies ENTIRELY on the model
 *   prompt (see buildPrompt's text-source note in extract-model.ts).
 *   There is no page structure to split a merged file on, so merged
 *   §6.8 separation is prompt-only and weaker than the PDF path,
 *   where bureau sections sit on distinct pages. When the text names
 *   no bureau section, the item is unattributed — never guessed.
 * - DOCX extraction is TEXT ONLY (mammoth extractRawText): no
 *   layout, no tables-as-structure, no embedded images. A report
 *   whose content lives in an embedded image is not read.
 * - Neither path trusts the declared MIME type (B-m-6): TXT bytes
 *   must decode as UTF-8 with no binary content, and DOCX bytes
 *   must be a real .docx container (ZIP magic + [Content_Types].xml).
 */

import mammoth from "mammoth";

/** MIME types for the two text sources. */
export const TEXT_MIME_TYPE = "text/plain";
export const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Characters per text chunk. Token budget, not a guess: ~4
 * characters per token for English prose, so 12,000 characters is
 * ~3,000 input tokens per chunk — comparable to a 5-page PDF chunk
 * (~5,000–10,000 input tokens), and the per-chunk JSON output stays
 * well under the 16,384-token cap. Chunks split on line boundaries
 * (never mid-line unless one line alone exceeds the budget).
 */
export const TEXT_CHUNK_CHARS = 12_000;

/**
 * Cap on EXTRACTED text length per upload — enforced on top of the
 * 25 MB file cap, because a .docx can expand well beyond its file
 * size in text (and a 25 MB .txt file is ~25M characters). Why
 * 200,000: ~50,000 tokens at ~4 chars/token, and a 31-page report
 * as plain text is roughly 90,000–120,000 characters, so the cap is
 * about 2x a long merged 3-bureau report while the worst case stays
 * at ~17 chunks. A file over the cap is rejected with a plain-words
 * reason — never silently truncated, which would read as a partial
 * report with no warning.
 */
export const MAX_EXTRACTED_TEXT_CHARS = 200_000;

export type TextValidation = { ok: true; text: string } | { ok: false; reason: string };

/**
 * Decode TXT bytes as plain text. Strict: the bytes must decode as
 * UTF-8 (fatal — no replacement characters papering over binary),
 * contain no NUL byte, and contain at most 1% control characters
 * (other than tab / LF / CR, which plain text legitimately holds).
 * A renamed binary — a PNG, JPEG, ZIP, or PDF saved as .txt —
 * fails one of those three checks. An empty or whitespace-only file
 * is rejected as empty, never sent to the model.
 */
export function decodeReportText(bytes: Buffer): TextValidation {
  if (!bytes || bytes.length === 0) {
    return { ok: false, reason: "That text file looks empty. Choose the report file again." };
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return {
      ok: false,
      reason:
        "That file doesn't look like a plain-text report — it couldn't be read as text. Upload the original .txt file again.",
    };
  }
  if (text.includes("\0")) {
    return {
      ok: false,
      reason:
        "That file looks like a binary file, not a plain-text report. Upload the original .txt file again.",
    };
  }
  let control = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 && text[i] !== "\t" && text[i] !== "\n" && text[i] !== "\r") control += 1;
  }
  if (text.length > 0 && control / text.length > 0.01) {
    return {
      ok: false,
      reason:
        "That file looks like a binary file, not a plain-text report. Upload the original .txt file again.",
    };
  }
  if (text.trim().length === 0) {
    return { ok: false, reason: "That text file looks empty. Choose the report file again." };
  }
  return { ok: true, text };
}

/** One line-range chunk of report text. */
export interface TextChunk {
  text: string;
  startLine: number;
  endLine: number;
  totalLines: number;
}

/**
 * Split report text into line-range chunks of at most
 * TEXT_CHUNK_CHARS characters. Lines are never split across chunks
 * unless a single line alone exceeds the budget, in which case that
 * line is hard-split at character boundaries. Every line lands in
 * exactly one chunk, in order; startLine/endLine are 1-based and
 * name the failed span when a chunk cannot be read.
 */
export function chunkReportText(text: string): TextChunk[] {
  const lines = text.split("\n");
  const totalLines = lines.length;
  const chunks: TextChunk[] = [];
  let current: string[] = [];
  let currentChars = 0;
  let startLine = 1;
  const flush = (endLine: number): void => {
    if (current.length === 0) return;
    chunks.push({ text: current.join("\n"), startLine, endLine, totalLines });
    current = [];
    currentChars = 0;
    startLine = endLine + 1;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    if (line.length > TEXT_CHUNK_CHARS) {
      // A single over-long line: flush what precedes it, then
      // hard-split the line itself into budget-sized slices.
      flush(lineNo - 1);
      for (let offset = 0; offset < line.length; offset += TEXT_CHUNK_CHARS) {
        chunks.push({
          text: line.slice(offset, offset + TEXT_CHUNK_CHARS),
          startLine: lineNo,
          endLine: lineNo,
          totalLines,
        });
      }
      startLine = lineNo + 1;
      continue;
    }
    const added = current.length === 0 ? line.length : line.length + 1; // +1 for the "\n" join
    if (current.length > 0 && currentChars + added > TEXT_CHUNK_CHARS) {
      flush(lineNo - 1);
    }
    current.push(line);
    currentChars += added;
  }
  flush(totalLines);
  return chunks;
}

/**
 * True when the bytes look like a .docx container: ZIP magic bytes
 * (`PK\x03\x04`) AND a `[Content_Types].xml` entry name, which every
 * .docx carries and a plain ZIP (or a renamed non-ZIP) does not.
 * The entry name is searched in the raw bytes — ZIP local and
 * central headers store entry names in plaintext. This is a
 * container check only; mammoth does the real parse and rejects a
 * malformed archive.
 */
export function isDocxContainer(bytes: Buffer): boolean {
  if (
    !bytes ||
    bytes.length < 4 ||
    bytes[0] !== 0x50 || // P
    bytes[1] !== 0x4b || // K
    bytes[2] !== 0x03 ||
    bytes[3] !== 0x04
  ) {
    return false;
  }
  return bytes.toString("latin1").includes("[Content_Types].xml");
}

/**
 * Extract the text of a .docx file with mammoth (text only — no
 * layout, no embedded images). Returns the extracted text, or a
 * plain-words reason when the bytes are not a .docx container, the
 * archive cannot be opened, or it holds no readable text.
 */
export async function extractDocxText(bytes: Buffer): Promise<TextValidation> {
  if (!isDocxContainer(bytes)) {
    return {
      ok: false,
      reason:
        "That file doesn't look like a Word document — it isn't a .docx file. Upload the original .docx file again.",
    };
  }
  let value: string;
  try {
    const result = await mammoth.extractRawText({ buffer: bytes });
    value = result.value;
  } catch {
    return {
      ok: false,
      reason: "That Word document couldn't be opened. Upload the original .docx file again.",
    };
  }
  if (value.trim().length === 0) {
    return {
      ok: false,
      reason: "That Word document looks empty — no readable text was found in it.",
    };
  }
  return { ok: true, text: value };
}

/**
 * Enforce the extracted-text cap (see MAX_EXTRACTED_TEXT_CHARS).
 * Applies to TXT and DOCX alike — the cap is on the text the model
 * would have to read, not on the file size. Over the cap is a
 * rejection, never a silent truncation.
 */
export function checkExtractedTextLength(
  text: string,
  fileName: string,
): { ok: true } | { ok: false; reason: string } {
  if (text.length > MAX_EXTRACTED_TEXT_CHARS) {
    return {
      ok: false,
      reason:
        `The text in "${fileName}" is longer than the reader can take in one upload ` +
        `(over ${MAX_EXTRACTED_TEXT_CHARS.toLocaleString("en-US")} characters). ` +
        `Save the report as a PDF, or split it into smaller files, and try again.`,
    };
  }
  return { ok: true };
}
