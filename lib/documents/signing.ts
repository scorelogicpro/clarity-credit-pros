/**
 * Signature — Master Prompt Part III §10, VI.6.
 *
 * The consumer reviews every letter and approves/signs before
 * mailing. No letter is mailed without a recorded consumer
 * signature/approval. The signature is real: typed (or drawn) text
 * entered by the consumer, plus the statement checkbox — never a
 * simulated approval. The consumer must open the document before
 * signing is enabled (test 27). A signature applies to one document
 * only; a saved signature may be reused only when the consumer taps
 * to apply it to each document.
 */

import { createHash } from "crypto";
import type { DisputeDocument, SignatureEvent } from "./types";

/** Record that the consumer opened the document (VI.6 step 2). */
export function recordDocumentOpened(doc: DisputeDocument, openedAt: string = new Date().toISOString()): DisputeDocument {
  return { ...doc, openedAt };
}

export interface SignInput {
  signatureText: string;
  method: "typed" | "drawn";
  /** The drawn signature image (data URL) when method is "drawn"
   *  (S3-20): a drawn signature is a mark the consumer made, not
   *  a typed name — the image is required and must look like one. */
  signatureImage?: string | null;
  /** "Everything in this letter is true to the best of my knowledge."
   *  A checkbox, not pre-checked (VI.6 step 4). */
  statementChecked: boolean;
  /** The consumer must have opened the document first. */
  openedAt: string | null;
  consumerId: string;
}

/** Sign one document. Returns the signed document, or an error
 *  naming what is missing — the signature is never applied
 *  silently. */
export function signDocument(
  doc: DisputeDocument,
  input: SignInput,
): { ok: true; document: DisputeDocument; event: SignatureEvent } | { ok: false; error: string } {
  if (!input.openedAt) {
    return { ok: false, error: "No signature is applied to a document the consumer did not open. Open the letter first, then sign." };
  }
  if (!input.statementChecked) {
    return { ok: false, error: "The statement \"Everything in this letter is true to the best of my knowledge.\" must be checked before signing." };
  }
  if (!input.signatureText || input.signatureText.trim().length === 0) {
    return { ok: false, error: "A signature is required — type or draw your signature." };
  }
  if (input.method === "drawn") {
    const image = input.signatureImage ?? "";
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(image)) {
      return { ok: false, error: "A drawn signature needs the mark you drew on the canvas — draw your signature first." };
    }
  }
  if (doc.qualityGate && !doc.qualityGate.passed) {
    return { ok: false, error: `This document failed the quality gate (${doc.qualityGate.failures.join(" ")}). Fix it before signing.` };
  }
  const event: SignatureEvent = {
    id: `sig-${createHash("sha256").update(`${doc.id}:${input.signatureText}:${new Date().toISOString()}`).digest("hex").slice(0, 12)}`,
    documentId: doc.id,
    documentVersion: doc.version,
    consumerId: input.consumerId,
    signatureText: input.signatureText.trim(),
    method: input.method,
    signatureImage: input.method === "drawn" ? (input.signatureImage ?? null) : null,
    statementChecked: true,
    openedAt: input.openedAt,
    signedAt: new Date().toISOString(),
  };
  return { ok: true, document: { ...doc, signature: event }, event };
}
