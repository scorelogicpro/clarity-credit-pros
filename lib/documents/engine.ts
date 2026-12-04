/**
 * Documents engine — Master Prompt Part III §7, §11, §12, §13, §14;
 * VI.4–VI.6.
 *
 * Orchestrates: confirmation cards → review → drafting → quality
 * gate → signature → mailing authorization → mailing (provider or
 * manual) → tracking → response audit → escalation. Every step
 * writes to the Session 0 hash-chained activity log (append-only),
 * naming the source and target records (I.9 handoffs).
 *
 * The §13 turn protocol is followed in order: confirmation stops
 * for the consumer's answers; documents generate only from confirmed
 * items; the quality gate runs on every document before delivery;
 * nothing is mailed without signature + authorization; tracking
 * mode then processes updates and responses indefinitely.
 */

import { appendAuditEntry, verifyAuditChain, type AuditEntry } from "@/lib/foundation/audit";
import { mirrorActivityLog, mirrorActivityLogSnapshot } from "@/lib/integrations/activity-log";
import { archiveLetterToS3 } from "@/lib/integrations/file-store";
import type { AuditRun } from "@/lib/audit/types";
import { getAudit, saveAudit } from "@/lib/audit/store";
import { answerCard, buildConfirmationCards, reviewSet } from "./confirmation";
import { draftDocuments, type DraftDocumentsInput } from "./drafting";
import { recordDocumentOpened, signDocument } from "./signing";
import {
  attemptLetterStreamSend,
  certifiedMailDeliveryWindow,
  createMailingAuthorization,
  isLetterStreamConfigured,
  recordManualMailing,
  type MailClass,
  type MailResult,
} from "./mailing";
import { openTrackingLog, markDocumentSent, updateTrackingRow } from "./tracking";
import { auditResponse, outcomeFromResponse, proposeEscalation, type AuditResponseInput } from "./responses";
import { buildEscalationStrategy, regenerateEscalationDocument } from "./escalation";
/**
 * Session 6 additive import: the staff release gate (VII.6, test
 * 31). Nothing in a review queue is sent until released — signAndSend
 * refuses a document whose Low-confidence findings or outstanding
 * legal-review outcomes have no staff release, before any signature
 * or authorization is created. The gate reads only the staff store;
 * staff/release does not import this engine, so there is no cycle.
 */
import { assertCanLeaveDocument, findingItemKey, hasRelease, regenerateStoredDocument, releaseRequired } from "@/lib/staff/release";

/** Consumer drafting (2026-11-22): a finding that needs a staff release
 *  and has none is held out of the consumer's letters, so the rest of
 *  each letter can be signed, downloaded and sent now. */
export function findingAwaitingRelease(findingId: string): boolean {
  const key = findingItemKey(findingId);
  return releaseRequired(key).required && !hasRelease(key);
}
/** I.9 Engine 2 → Engine 3 (F-S4-25): a "not mine" / unrecognized /
 *  mixed-file answer offers Track B and disclosure retrieval. The
 *  freeze module does not import this engine, so there is no cycle. */
import { DEMO_SIGN_SEND_REFUSAL, isDemoDocument } from "./mode";
import { maybeOfferTrackB } from "@/lib/freeze/trackb-offer";
import type { TrackBOffer } from "@/lib/freeze/types";
import {
  getAuthorizationForDocument,
  getConfirmationSet,
  getDocument,
  listDocuments,
  listEscalations,
  listTrackingLogs,
  removeDocument,
  saveAuthorization,
  saveConfirmationSet,
  saveDocument,
  saveEscalation,
  saveResponseAudit,
  saveSavedSignature,
  saveSignature,
  saveTrackingLog,
} from "./store";
import type {
  ConfirmationSet,
  ConsumerProfile,
  DisputeDocument,
  Escalation,
  EscalationStrategy,
  MailingAuthorization,
  ResponseAudit,
  SignatureEvent,
  TrackingLog,
} from "./types";

let activityLog: AuditEntry[] = [];

function log(input: Omit<AuditEntry, "id" | "createdAt" | "previousHash" | "hash">): void {
  activityLog = appendAuditEntry(activityLog, input);
  mirrorActivityLog("documents", activityLog[activityLog.length - 1]);
  mirrorActivityLogSnapshot("documents", activityLog);
}

export function getActivityLog(): AuditEntry[] {
  return activityLog;
}

export function verifyActivityLog(): boolean {
  return verifyAuditChain(activityLog);
}

/** Hydration: replace the in-memory log with entries loaded from Postgres (chain order). */
export function __loadActivityLog(entries: AuditEntry[]): void {
  activityLog = entries;
}

/** Step 1 — build the §7 confirmation checklist for an audit run.
 *  `goalCategory` is the consumer's stated goal (S3-02a): cards
 *  are ordered by impact on that goal, then by severity. */
export function prepareConfirmationSet(run: AuditRun, consumerId: string, goalCategory?: string | null): ConfirmationSet {
  // S2-28: the old fire-and-forget model call was removed here.
  // A one-line summary call cannot review anything, so consuming it
  // as a "review" would simulate a pass. The model is NOT_CONFIGURED
  // and this step is deterministic rules in code.
  const set = buildConfirmationCards(run, consumerId, goalCategory ?? null);
  saveConfirmationSet(set);
  log({
    consumerId,
    actor: "consumer",
    action: "confirmation_set_created",
    sourceRecord: run.id,
    targetRecord: set.id,
    detail: `${set.cards.length} confirmation cards created (face-of-report items pre-marked ready).`,
  });
  return set;
}

export interface AnswerConfirmationResult {
  set: ConfirmationSet;
  /** Documents regenerated from the changed answer, with their
   *  new (real) version numbers. */
  regenerated: { documentId: string; letter: string; version: number }[];
  /** Documents removed because their finding can no longer be
   *  regenerated (no longer disputable on the current answers). */
  removed: { documentId: string; letter: string; reason: string }[];
  /** Documents already mailed: a changed answer cannot rewrite a
   *  letter that has left. Listed so the consumer can see what did
   *  not change. */
  alreadyMailed: { documentId: string; letter: string }[];
  /** I.9 Track B / disclosure offer (F-S4-25), when this answer
   *  triggered one — offer only, the consumer chooses. Null when
   *  the answer triggered no offer. */
  trackBOffer: TrackBOffer | null;
}

/** Step 2 — save one confirmation answer as it is given.
 *  Changing an answer later regenerates every document that used
 *  it (S3-02c), with REAL version bumps — the Tier 0 S6-13
 *  machinery rebuilds the body from the current records and the
 *  version goes up by one, never back to 1. A document whose
 *  finding is no longer disputable is removed rather than left
 *  stale; a document already mailed is left alone. */
export function answerConfirmation(
  setId: string,
  cardId: string,
  answer: "yes" | "no" | "not_sure",
  opts?: { pickedValue?: string; identityTheft?: Partial<import("./types").IdentityTheftAnswers>; questionId?: string },
): AnswerConfirmationResult {
  const set = getConfirmationSet(setId);
  if (!set) throw new Error(`No confirmation set ${setId}.`);
  const updated = answerCard(set, cardId, answer, opts);
  saveConfirmationSet(updated);
  const card = updated.cards.find((c) => c.id === cardId);
  log({
    consumerId: set.consumerId,
    actor: "consumer",
    action: "confirmation_answered",
    sourceRecord: setId,
    targetRecord: cardId,
    detail: `Answer recorded: ${answer}${card?.identityTheftBranch ? " (identity-theft branch opened)" : ""}.`,
  });
  // I.9 Engine 2 → Engine 3 (F-S4-25): a "not mine" answer, an
  // unrecognized inquiry, or a confirmed mixed-file indicator offers
  // Track B and disclosure retrieval. Offer only; the consumer
  // chooses — the offer is recorded, nothing is requested here.
  // A "not mine" answer can come from the primary question or from
  // a supplementary §7 question ("Is this account yours?" / "Did
  // you open it?" / "Did you apply with this company?"). On a
  // face-of-report card the primary question needs no answer, so the
  // supplementary answer is the consumer's "not mine" — without it
  // the offer would almost never fire.
  let trackBOffer: TrackBOffer | null = null;
  if (card) {
    const run = getAudit(set.auditRunId);
    const finding = run?.findings.find((f) => f.id === card.findingId) ?? null;
    const answeredSupplementary =
      opts?.questionId !== undefined
        ? (card.questions ?? []).find((q) => q.id === opts.questionId)
        : undefined;
    const triggerCard =
      answeredSupplementary !== undefined
        ? { ...card, question: answeredSupplementary.question, answer }
        : card;
    trackBOffer = maybeOfferTrackB({ consumerId: set.consumerId, card: triggerCard, finding });
    if (trackBOffer) {
      log({
        consumerId: set.consumerId,
        actor: "system",
        action: "track_b_offered",
        sourceRecord: cardId,
        targetRecord: trackBOffer.id,
        detail: `Track B and disclosure retrieval offered (${trackBOffer.trigger}). Offer only — the consumer chooses; nothing was requested.`,
      });
    }
    // F-S4-09: answering a disclosure-lead card records the lead's
    // §7 confirmation state on the run. The disputesIf answer
    // confirms the lead as a real problem; the opposite answer
    // contradicts it; "not sure" leaves it UNCONFIRMED.
    if (card.kind === "disclosure_lead" && answer !== "not_sure") {
      const lead = run?.disclosureLeads?.find((l) => l.id === card.findingId);
      if (run && lead) {
        const state = answer === card.disputesIf ? "CONFIRMED" : "CONTRADICTED";
        if (lead.confirmationState !== state) {
          saveAudit({
            ...run,
            disclosureLeads: (run.disclosureLeads ?? []).map((l) =>
              l.id === lead.id ? { ...l, confirmationState: state } : l,
            ),
          });
        }
      }
    }
  }
  const regenerated: AnswerConfirmationResult["regenerated"] = [];
  const removed: AnswerConfirmationResult["removed"] = [];
  const alreadyMailed: AnswerConfirmationResult["alreadyMailed"] = [];
  if (card) {
    const affected = listDocuments().filter(
      (d) => d.confirmationSetId === setId && d.findingIds.includes(card.findingId),
    );
    for (const doc of affected) {
      if (doc.mailDate || doc.trackingNumber) {
        alreadyMailed.push({ documentId: doc.id, letter: doc.letter });
        continue;
      }
      try {
        let fresh: DisputeDocument | null = null;
        if (doc.letter === "F" || doc.letter === "J" || doc.letter === "K") {
          const run = getAudit(doc.auditRunId);
          if (run) fresh = regenerateEscalationDocument({ doc, run });
        } else {
          fresh = regenerateStoredDocument(doc);
        }
        if (!fresh) throw new Error("The document cannot be re-drafted from the current records.");
        regenerated.push({ documentId: fresh.id, letter: fresh.letter, version: fresh.version });
        log({
          consumerId: set.consumerId,
          actor: "system",
          action: "document_regenerated",
          sourceRecord: doc.id,
          targetRecord: fresh.id,
          detail: `Document ${doc.letter} regenerated as version ${fresh.version} after the confirmation answer changed.`,
        });
      } catch (err) {
        removeDocument(doc.id);
        removed.push({ documentId: doc.id, letter: doc.letter, reason: err instanceof Error ? err.message : String(err) });
        log({
          consumerId: set.consumerId,
          actor: "system",
          action: "document_removed",
          sourceRecord: doc.id,
          targetRecord: doc.id,
          detail: `Document ${doc.letter} removed: it can no longer be regenerated from the current confirmation answers.`,
        });
      }
    }
  }
  return { set: updated, regenerated, removed, alreadyMailed, trackBOffer };
}

export function reviewConfirmation(setId: string, run?: AuditRun): ReturnType<typeof reviewSet> {
  const set = getConfirmationSet(setId);
  if (!set) throw new Error(`No confirmation set ${setId}.`);
  return reviewSet(set, run);
}

/** §13 Mode A step 6 / I.8 stage A5 exit gate (S3-16): open the
 *  tracking log at audit completion, with every item "Not Started",
 *  and carry it through drafting. Idempotent — an existing log for
 *  the run is returned, never duplicated. */
export function openTrackingLogForAudit(run: AuditRun, consumerId: string): TrackingLog {
  const existing = listTrackingLogs().find((l) => l.auditRunId === run.id);
  if (existing) return existing;
  const log0 = openTrackingLog(run, consumerId);
  saveTrackingLog(log0);
  log({
    consumerId,
    actor: "system",
    action: "tracking_log_opened",
    sourceRecord: run.id,
    targetRecord: log0.id,
    detail: `Tracking log opened at audit completion with ${log0.rows.length} row(s), all "Not Started".`,
  });
  return log0;
}

/** Steps 3–4 — draft documents from the current confirmation set
 *  and carry the tracking log (§13 step 6). The log opened at audit
 *  completion (S3-16) is reused, never re-opened: a fresh log would
 *  reset every row to "Not Started" and lose the mailing state. */
export function draftPackage(
  input: DraftDocumentsInput & { profile: ConsumerProfile },
): { documents: DisputeDocument[]; heldOut: string[]; skipped: { findingId: string; reason: string }[]; trackingLog: TrackingLog; escalationStrategy: EscalationStrategy } {
  const { documents, heldOut, skipped } = draftDocuments(input);
  for (const doc of documents) saveDocument(doc);
  // A Doc G was addressed to a confirmed dispute address — carry
  // it onto the §12 row for that finding, so the log shows where
  // the furnisher dispute went. Rows without a Doc G keep null.
  const furnisherAddresses = new Map<string, string>();
  for (const doc of documents) {
    if (doc.letter !== "G") continue;
    for (const findingId of doc.findingIds) furnisherAddresses.set(findingId, doc.recipientAddress);
  }
  const existingLog = listTrackingLogs().find((l) => l.auditRunId === input.run.id);
  let log0: TrackingLog;
  if (existingLog) {
    // Carry any newly confirmed furnisher address onto the rows
    // the log already holds; every other row keeps its state.
    for (const row of existingLog.rows) {
      const address = furnisherAddresses.get(row.findingId);
      if (address && !row.furnisherAddress) row.furnisherAddress = address;
    }
    log0 = existingLog;
  } else {
    log0 = openTrackingLog(input.run, input.confirmationSet.consumerId, furnisherAddresses);
  }
  saveTrackingLog(log0);
  const escalationStrategy = buildEscalationStrategy({
    run: input.run,
    trackingLog: log0,
    escalations: listEscalations(),
  });
  log({
    consumerId: input.confirmationSet.consumerId,
    actor: "system",
    action: "documents_drafted",
    sourceRecord: input.confirmationSet.id,
    targetRecord: documents.map((d) => d.id).join(",") || "none",
    detail: `${documents.length} document(s) drafted from confirmed findings; ${heldOut.length} finding(s) held out. Tracking log ${existingLog ? "carried from the audit" : "opened"} with ${log0.rows.length} row(s). Escalation strategy: ${escalationStrategy.summary}`,
  });
  return { documents, heldOut, skipped, trackingLog: log0, escalationStrategy };
}

/** Record that the consumer opened a document (VI.6 step 2). */
export function openDocument(documentId: string): DisputeDocument {
  const doc = getDocument(documentId);
  if (!doc) throw new Error(`No document ${documentId}.`);
  const updated = recordDocumentOpened(doc);
  saveDocument(updated);
  log({
    consumerId: doc.consumerId,
    actor: "consumer",
    action: "document_opened",
    sourceRecord: documentId,
    targetRecord: documentId,
    detail: `Document ${doc.letter} (${doc.title}) opened for review. Signing is now enabled.`,
  });
  return updated;
}

export interface SignAndSendInput {
  /** The customer's current ID / utility-bill uploads, mailed with a LetterStream letter. */
  identityImageKeys?: { photoId: string | null; proofOfAddress: string | null } | null;
  documentId: string;
  consumerId: string;
  signatureText: string;
  method: "typed" | "drawn";
  /** The drawn signature image (data URL) when method is "drawn"
   *  (S3-20). */
  signatureImage?: string | null;
  /** Save this signature for reuse on later documents (S3-21).
   *  The consumer taps to apply it to each document; it is never
   *  auto-applied. */
  saveSignature?: boolean;
  statementChecked: boolean;
  /** "provider" attempts LetterStream; "manual" records the
   *  consumer's own mailing with its mail date (and tracking number
   *  for certified mail). A provider attempt with LetterStream
   *  unconfigured refuses BEFORE any signature is recorded. */
  mailVia: "provider" | "manual";
  trackingNumber?: string;
  mailDate?: string;
  /** Mail class for the manual path: certified (tracking required)
   *  or first class (no tracking number exists). */
  mailClass?: MailClass;
}

export interface SignAndSendResult {
  document: DisputeDocument;
  signature: SignatureEvent;
  authorization: MailingAuthorization;
  mail: MailResult | { status: "mailed_manual"; trackingNumber: string | null; mailDate: string; mailClass: MailClass };
  trackingLog: TrackingLog | null;
  /** Certified Mail delivery-window estimate (S3-24), present
   *  once the letter is mailed. Labeled as an estimate from the
   *  mail date; no carrier was consulted. */
  deliveryWindow: { earliest: string; latest: string; label: string } | null;
}

/**
 * VI.6 Sign & Send, from one screen: a stored signature event, a
 * mailing authorization row, and a tracking number (test 27). The
 * tracking number comes only from mailing evidence — a provider
 * response, or the consumer's recorded manual mailing. Nothing is
 * sent without the quality gate, the signature event, and the
 * authorization row.
 *
 * Order (P0-3): NOTHING is persisted until the send outcome is
 * known. The demo gate, the release gate, and the
 * LetterStream-unconfigured refusal all throw before any record is
 * created; the signature is validated and the authorization is
 * built in memory only; the provider attempt (or the manual
 * validation) runs against that in-memory signed + authorized
 * document; only a successful send outcome persists the signature,
 * the authorization, and the mailed document. A refused send
 * therefore leaves no signature or mailing-authorization record on
 * that document version — and the consumer can still sign on the
 * manual path afterwards. A demo letter (P0-2) is refused first of
 * all: a sample can never be signed or sent.
 */
export async function signAndSend(input: SignAndSendInput): Promise<SignAndSendResult> {
  const doc = getDocument(input.documentId);
  if (!doc) throw new Error(`No document ${input.documentId}.`);
  if (doc.consumerId !== input.consumerId) throw new Error("This document belongs to a different consumer.");

  // P0-2 (A-MA1 / C-M3): a demo letter is a sample only — it can
  // never be signed or sent. Refused before the release gate and
  // before anything is recorded.
  if (isDemoDocument(doc)) {
    throw new Error(DEMO_SIGN_SEND_REFUSAL);
  }

  // Session 6 (VII.6, test 31): nothing in a review queue is sent
  // until released. Checked before any signature or authorization
  // is created, so a blocked document leaves nothing behind.
  assertCanLeaveDocument(doc);

  // A provider attempt that cannot succeed must not record a
  // signature: with LetterStream unconfigured the attempt refuses
  // here, before signing, so the consumer can still sign on the
  // manual path afterwards and no signature is left behind on a
  // mailing that never happened.
  if (input.mailVia === "provider" && !isLetterStreamConfigured()) {
    throw new Error(
      "LetterStream is not connected — nothing was signed and nothing was mailed. Mail it yourself (manual path) or connect LetterStream and try again.",
    );
  }

  // Validate the signature WITHOUT persisting it: signDocument is
  // pure — it returns the event but records nothing. The event is
  // held in memory until the send outcome is known.
  const signed = signDocument(doc, {
    signatureText: input.signatureText,
    method: input.method,
    signatureImage: input.signatureImage ?? null,
    statementChecked: input.statementChecked,
    openedAt: doc.openedAt,
    consumerId: input.consumerId,
  });
  if (!signed.ok) throw new Error(signed.error);
  const signedDoc = signed.document;

  // Build the mailing authorization in memory only — nothing is
  // saved yet. The provider attempt and the manual validation below
  // run against this in-memory signed + authorized document.
  const authorization = createMailingAuthorization({ document: signedDoc, consumerId: input.consumerId });
  const authorizedDoc: DisputeDocument = { ...signedDoc, mailingAuthorization: authorization };

  // Attempt the send BEFORE persisting anything. A refusal throws
  // here and leaves no signature or authorization record behind.
  let mail: SignAndSendResult["mail"];
  let mailedDoc: DisputeDocument;
  if (input.mailVia === "provider") {
    const providerClass: MailClass = input.mailClass ?? "certified";
    const result = await attemptLetterStreamSend({
      document: authorizedDoc,
      authorization,
      identityImageKeys: input.identityImageKeys ?? null,
      mailClass: providerClass,
    });
    log({
      consumerId: input.consumerId,
      actor: "system",
      action: "mailing_attempted",
      sourceRecord: input.documentId,
      targetRecord: authorization.id,
      detail:
        result.status === "mailed"
          ? result.trackingNumber
            ? `Mailed via LetterStream. Tracking ${result.trackingNumber}.`
            : `Submitted to LetterStream (job ${result.providerJobId}, doc ${result.providerDocId ?? "n/a"}). ${result.note ?? ""} Tracking number to follow.`.trim()
          : `Provider mailing refused (${result.status}): ${result.message}`,
    });
    if (result.status !== "mailed") {
      throw new Error(
        `${result.message} Nothing was signed and nothing was mailed.`,
      );
    }
    const mailDate = result.package.mailDate ?? new Date().toISOString().slice(0, 10);
    const submittedAt = new Date().toISOString();
    mailedDoc = {
      ...authorizedDoc,
      trackingNumber: result.trackingNumber,
      mailDate,
      // S6-19: the provider response is the receipt artifact.
      mailingReceipt: {
        kind: "provider",
        trackingNumber: result.trackingNumber,
        mailDate,
        providerJobId: result.providerJobId,
        recordedAt: submittedAt,
        detail: result.trackingNumber
          ? `Mailed via LetterStream. Provider job ${result.providerJobId}, tracking ${result.trackingNumber}, mailed ${mailDate}.`
          : providerClass === "first-class"
            ? `Sent to LetterStream for USPS First-Class Mail on ${mailDate} (job ${result.providerJobId}). ${result.note ?? ""} First class has no tracking number.`.replace(/\s+/g, " ").trim()
            : `Sent to LetterStream for USPS Certified Mail with electronic return receipt on ${mailDate} (job ${result.providerJobId}). ${result.note ?? ""} The USPS tracking number is added here once LetterStream prints and mails it.`.replace(/\s+/g, " ").trim(),
      },
      letterStream: result.providerDocId
        ? { docId: result.providerDocId, job: result.providerJobId, submittedAt, lastCheckedAt: null, note: result.note ?? null, mailClass: providerClass }
        : null,
    };
    mail = result;
  } else {
    const mailClass: MailClass = input.mailClass ?? "certified";
    if (!input.mailDate) {
      throw new Error("Manual mailing needs the mail date from the receipt.");
    }
    if (mailClass === "certified" && !input.trackingNumber) {
      throw new Error("Manual mailing needs the tracking number and mail date from the certified-mail receipt.");
    }
    const manual = recordManualMailing({
      document: authorizedDoc,
      authorization,
      trackingNumber: input.trackingNumber ?? "",
      mailDate: input.mailDate,
      mailClass,
    });
    if (!manual.ok) throw new Error(manual.error);
    // S6-19: the manual-mailing confirmation is the receipt
    // artifact — the receipt the consumer recorded the tracking
    // number (certified) or mail date (first class) from.
    mailedDoc = {
      ...manual.document,
      mailingReceipt: {
        kind: "manual",
        trackingNumber: input.trackingNumber ?? null,
        mailDate: input.mailDate,
        providerJobId: null,
        recordedAt: new Date().toISOString(),
        detail:
          mailClass === "first-class"
            ? `Mailed manually by USPS First-Class Mail, mailed ${input.mailDate} — recorded from the mail date. First class has no tracking number.`
            : `Mailed manually by USPS Certified Mail, Return Receipt Requested. Tracking ${input.trackingNumber}, mailed ${input.mailDate} — recorded from the certified-mail receipt.`,
      },
    };
    mail = {
      status: "mailed_manual",
      trackingNumber: mailClass === "first-class" ? null : (input.trackingNumber ?? null),
      mailDate: input.mailDate,
      mailClass,
    };
    log({
      consumerId: input.consumerId,
      actor: "consumer",
      action: "mailing_recorded",
      sourceRecord: input.documentId,
      targetRecord: authorization.id,
      detail:
        mailClass === "first-class"
          ? `Mailed manually by USPS First-Class Mail, mailed ${input.mailDate}.`
          : `Mailed manually by USPS Certified Mail, Return Receipt Requested. Tracking ${input.trackingNumber}, mailed ${input.mailDate}.`,
    });
  }

  // The send succeeded — only NOW record the signature and the
  // mailing authorization, exactly as before.
  saveDocument(signedDoc);
  saveSignature(signed.event);
  // S3-21: save the signature for reuse only when the consumer
  // asked for it. Applying it later still takes a tap per document.
  if (input.saveSignature === true) {
    saveSavedSignature({
      consumerId: input.consumerId,
      signatureText: input.signatureText.trim(),
      method: input.method,
      signatureImage: input.method === "drawn" ? (input.signatureImage ?? null) : null,
      savedAt: new Date().toISOString(),
    });
  }
  log({
    consumerId: input.consumerId,
    actor: "consumer",
    action: "document_signed",
    sourceRecord: input.documentId,
    targetRecord: signed.event.id,
    detail: `Document ${doc.letter} signed (version ${doc.version}, ${input.method}).`,
  });

  saveAuthorization(authorization);
  saveDocument(authorizedDoc);
  log({
    consumerId: input.consumerId,
    actor: "consumer",
    action: "mailing_authorized",
    sourceRecord: input.documentId,
    targetRecord: authorization.id,
    detail: `Mailing authorized: ${authorization.destination} on ${authorization.date} at ${authorization.time}. Documents: ${authorization.documentList.join(", ")}.`,
  });

  // Archive the signed letter body to storage (private bucket). The key
  // is recorded ONLY on a provider 200; a failure or unconfigured storage
  // never blocks signing or mailing — the letter stays in Postgres
  // and mailing proceeds exactly as before. This now runs after the
  // send outcome is known, so a refused send archives nothing.
  const archived = await archiveLetterToS3(mailedDoc);
  if (archived.ok) {
    mailedDoc = { ...mailedDoc, s3Key: archived.s3Key, s3StoredAt: archived.storedAt };
  }
  saveDocument(mailedDoc);

  // Tracking: only a mailed package moves the log to Dispute Sent.
  // The evidence is the mail date — a first-class mailing has no
  // tracking number and still counts as sent.
  let trackingLog: TrackingLog | null = null;
  if (mailedDoc.mailDate) {
    trackingLog = listTrackingLogs().find((l) => l.auditRunId === mailedDoc.auditRunId) ?? null;
    if (trackingLog) {
      const sentClass =
        mail?.status === "mailed_manual" ? mail.mailClass : (input.mailClass ?? ("certified" as const));
      trackingLog = markDocumentSent(trackingLog, mailedDoc, mailedDoc.mailDate, sentClass);
      saveTrackingLog(trackingLog);
    }
  }
  const deliveryWindow =
    mailedDoc.mailDate && mailedDoc.trackingNumber ? certifiedMailDeliveryWindow(mailedDoc.mailDate) : null;
  return { document: mailedDoc, signature: signed.event, authorization, mail, trackingLog, deliveryWindow };
}

/** Step 5 — record a bureau/furnisher/collector response and audit
 *  it (§12). Every finding the response covers gets its tracking
 *  row updated (S3-13b — not only the first), and one escalation
 *  is proposed per covered finding. Returns the audit, the
 *  escalations, and the updated log. */
export function recordResponse(input: AuditResponseInput & { consumerId: string }): {
  audit: ResponseAudit;
  escalations: Escalation[];
  trackingLog: TrackingLog | null;
} {
  const audit = auditResponse(input);
  saveResponseAudit(audit);
  const outcome = outcomeFromResponse(input.response);
  let updatedLog: TrackingLog | null = null;
  const escalations: Escalation[] = [];
  for (const findingId of input.response.findingIds) {
    const log0 = listTrackingLogs().find((l) => l.rows.some((r) => r.findingId === findingId));
    if (log0) {
      const next = updateTrackingRow(log0, findingId, {
        status: outcome,
        note: `Response received (${input.response.type}). ${input.response.summary} Response audit ${audit.id}: ${audit.nextSteps[0] ?? "no next step recorded."}`,
      });
      saveTrackingLog(next);
      updatedLog = next;
    }
    const escalation = proposeEscalation({
      findingId,
      audit,
      pastDeadlineNoResponse: input.response.type === "no_response",
      verifiedWithoutSubstance: input.response.type === "verified",
      // S3-14: the two new attorney-referral triggers, computed
      // from the stored findings and the audit itself.
      identityTheftUnblocked:
        input.identityTheftBlockSubmitted === true &&
        input.findings.some((f) => f.id === findingId && f.remedy === "Block") &&
        input.stillReportedUnchanged,
      reagingDocumented:
        audit.newlyReported.some((n) => /re-aging/i.test(n)) ||
        input.findings.some((f) => f.id === findingId && f.section === "6.3" && f.fieldName === "date_of_first_delinquency" && /later|moved|re-?aging/i.test(f.detail)),
    });
    if (escalation) {
      saveEscalation(escalation);
      escalations.push(escalation);
    }
  }
  log({
    consumerId: input.consumerId,
    actor: "system",
    action: "response_audited",
    sourceRecord: input.response.id,
    targetRecord: audit.id,
    detail: `Response audit complete. Issues addressed: ${audit.issuesAddressed.length}; unanswered: ${audit.issuesUnanswered.length}. Next: ${audit.nextSteps.join(" ") || "none."}${escalations.length > 0 ? ` Escalations proposed: ${escalations.map((e) => `${e.findingId} — ${e.step}`).join("; ")}.` : ""}`,
  });
  return { audit, escalations, trackingLog: updatedLog };
}

/** Regenerate one named document (§13 step 8, S3-17): a single
 *  letter, rebuilt from the current records as a new version.
 *  Dispute letters (A–I) go through the Tier 0 S6-13 machinery;
 *  escalation documents (F, J, K) are rebuilt from their response
 *  audit or stored complaint inputs. Throws when the document
 *  cannot be regenerated — the caller reports that honestly
 *  rather than keeping a stale letter. */
export function regenerateByLetter(documentId: string): DisputeDocument {
  const doc = getDocument(documentId);
  if (!doc) throw new Error(`No document ${documentId}.`);
  if (doc.mailDate || doc.trackingNumber) {
    throw new Error(`Document ${documentId} has already been mailed and cannot be regenerated.`);
  }
  let fresh: DisputeDocument | null = null;
  if (doc.letter === "F" || doc.letter === "J" || doc.letter === "K") {
    const run = getAudit(doc.auditRunId);
    if (!run) throw new Error(`No audit run ${doc.auditRunId} for document ${documentId} — the document cannot be re-drafted.`);
    const log0 = listTrackingLogs().find((l) => l.auditRunId === doc.auditRunId) ?? null;
    fresh = regenerateEscalationDocument({ doc, run, trackingLog: log0 });
  } else {
    fresh = regenerateStoredDocument(doc);
  }
  if (!fresh) throw new Error(`Document ${documentId} cannot be regenerated from the current records — its finding may no longer be disputable.`);
  log({
    consumerId: doc.consumerId,
    actor: "system",
    action: "document_regenerated",
    sourceRecord: documentId,
    targetRecord: fresh.id,
    detail: `Document ${doc.letter} regenerated by letter as version ${fresh.version} (was version ${doc.version}).`,
  });
  return fresh;
}

export function getStoredAuthorization(documentId: string): MailingAuthorization | undefined {
  return getAuthorizationForDocument(documentId);
}

/**
 * Sign one letter WITHOUT mailing it (VI.6 step 5, "Sign. Draw or
 * type. The signature is applied to this document only.") — the
 * consumer who prints and mails the letter themselves signs here,
 * downloads the signed PDF, and records the certified-mail receipt
 * afterwards on the manual path.
 *
 * Same gates as signAndSend, in the same order: a demo letter is
 * refused, a letter waiting in the staff review queue is refused
 * (nothing in a review queue leaves the platform until released —
 * a signed letter is one the consumer can print and mail), and the
 * signature itself is validated by signDocument (opened first,
 * statement checked, a drawn mark when drawn, quality gate passed).
 * No mailing authorization is created: nothing is mailed here.
 */
export function signDocumentOnly(input: {
  documentId: string;
  consumerId: string;
  signatureText: string;
  method: "typed" | "drawn";
  signatureImage?: string | null;
  statementChecked: boolean;
  saveSignature?: boolean;
}): DisputeDocument {
  const doc = getDocument(input.documentId);
  if (!doc) throw new Error(`No document ${input.documentId}.`);
  if (doc.consumerId !== input.consumerId) throw new Error("This document belongs to a different consumer.");
  if (isDemoDocument(doc)) throw new Error(DEMO_SIGN_SEND_REFUSAL);
  assertCanLeaveDocument(doc);
  const signed = signDocument(doc, {
    signatureText: input.signatureText,
    method: input.method,
    signatureImage: input.signatureImage ?? null,
    statementChecked: input.statementChecked,
    openedAt: doc.openedAt,
    consumerId: input.consumerId,
  });
  if (!signed.ok) throw new Error(signed.error);
  saveDocument(signed.document);
  saveSignature(signed.event);
  if (input.saveSignature === true) {
    saveSavedSignature({
      consumerId: input.consumerId,
      signatureText: input.signatureText.trim(),
      method: input.method,
      signatureImage: input.method === "drawn" ? (input.signatureImage ?? null) : null,
      savedAt: new Date().toISOString(),
    });
  }
  log({
    consumerId: input.consumerId,
    actor: "consumer",
    action: "document_signed",
    sourceRecord: input.documentId,
    targetRecord: signed.event.id,
    detail: `Document ${doc.letter} signed (version ${doc.version}, ${input.method}) for the consumer to print and mail. Nothing was mailed.`,
  });
  return signed.document;
}
