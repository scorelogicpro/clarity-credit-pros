/**
 * Documents page mode — real data by default, demo only on request.
 *
 * The page is real-data-first: when the consumer arrives from their
 * onboarding session (?session=) and their reports have been read
 * (extraction status "ready") or a real audit run already exists for
 * the session, the page runs the audit on THEIR reports. The FX-01
 * synthetic fixture is available only behind an explicit, clearly
 * labeled demo choice, and never runs when real data exists unless
 * the consumer explicitly chooses it. Fixture data is never
 * presented as the consumer's audit.
 */

/** Extraction status from GET /api/onboarding/extraction?sessionId=… */
export type ExtractionStatus = "idle" | "reading" | "ready" | "failed";

export type DocumentsMode = "real" | "demo" | "needs-upload" | "needs-session";

/**
 * Demo-sample marking (P0-2, A-MA1 / C-M3). The documents page
 * runs the FX-01 synthetic fixture only behind the explicit "Try
 * the demo" choice, with consumer id "synthetic-consumer" (see
 * app/documents/page.tsx). A letter drafted for that consumer — or
 * explicitly flagged isDemo — is a SAMPLE only: its rendered text
 * is stamped, and it can never be signed or sent (the engine
 * refuses it before recording anything).
 *
 * The consumer-id fallback matters for records drafted before the
 * explicit flag existed, and for escalation documents rebuilt from
 * a stored demo document: the flag rides on the stored record, the
 * consumer id on every rebuild. Other synthetic consumers (for
 * example the Command Center scenario's "synthetic-consumer-1")
 * are NOT demo documents — the match is exact.
 */
export const DEMO_CONSUMER_ID = "synthetic-consumer";

/** First line stamped onto every demo letter's rendered text. */
export const DEMO_SAMPLE_STAMP = "SAMPLE — NOT FOR MAILING";

/** Plain-words refusal for any sign/send attempt on a demo letter. */
export const DEMO_SIGN_SEND_REFUSAL =
  "This is a synthetic demo letter — a sample only. Demo letters can never be signed or mailed. Draft, view, and download work, but signing and sending are disabled for demo letters.";

/** True when the document is a demo sample: explicitly flagged,
 *  or drafted for the demo consumer. */
export function isDemoDocument(doc: { isDemo?: boolean; consumerId: string }): boolean {
  return doc.isDemo === true || doc.consumerId === DEMO_CONSUMER_ID;
}

/**
 * Decide which documents mode the page is in. Pure function, so the
 * gating is unit-testable without rendering the page.
 *
 * - demoChosen (explicit "Try the demo" tap) wins over real data:
 *   the demo is only ever entered by an explicit choice.
 * - No session id: the page cannot show real data ("needs-session").
 * - A real audit run already exists, or extraction is "ready":
 *   the real path ("real").
 * - Otherwise (idle / reading / failed / unknown extraction, no
 *   real run): the consumer has no readable report yet
 *   ("needs-upload") — the audit button stays disabled with an
 *   honest explanation.
 */
export function resolveDocumentsMode(input: {
  sessionId: string | null;
  extractionStatus: ExtractionStatus | null;
  hasRealRun: boolean;
  demoChosen: boolean;
}): DocumentsMode {
  if (input.demoChosen) return "demo";
  if (!input.sessionId) return "needs-session";
  if (input.hasRealRun) return "real";
  if (input.extractionStatus === "ready") return "real";
  return "needs-upload";
}
