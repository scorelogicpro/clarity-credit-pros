/**
 * Release controls — Master Prompt Part VII.2, VII.6, exit test 31.
 *
 * "Nothing in a review queue is sent until released." No Low-confidence
 * finding, ADDITIONAL LEGAL REVIEW REQUIRED outcome, or needs_human
 * item leaves the platform before a staff release is logged with the
 * reviewer's ID.
 *
 * How the three gated kinds are enforced:
 * - Low-confidence finding / legal-review outcome on a document: the
 *   mailing boundary (Session 3 signAndSend) calls
 *   checkReleaseGateForDocument before any signature or authorization
 *   is created, and refuses with RELEASE_REQUIRED naming the item
 *   when a release is missing. A release is logged per item by a
 *   compliance reviewer or administrator.
 * - needs_human item: the task itself cannot leave the queue — it
 *   cannot be resolved — until a release for the task is logged
 *   (resolveNeedsHumanTask refuses first).
 * - A release covers one document version only: a document returned
 *   to drafting and re-drafted needs a fresh release. The gate
 *   enforces this by comparing the stored release's documentVersion
 *   to the document's current version — a release stamped for an
 *   older version does not satisfy the gate for the new version.
 *   (A release with no version stamp — a standalone finding release
 *   made outside any document context — is version-agnostic and
 *   still satisfies the gate; every release made through the review
 *   screen or the decisions API carries the current version.)
 * - A staff correction is applied to the underlying record (VII.2):
 *   recordCorrection writes the corrected value onto the stored
 *   finding, the confirmation card's fact, or the finding's
 *   authority list — never onto free text — and markDocumentRedrafted
 *   regenerates the document body from the corrected record as a
 *   new version. A re-draft clears the old signature, mailing
 *   authorization, tracking, and S3 archive, because those covered
 *   the previous version's body.
 *
 * Staff cannot approve a letter that failed the §14 quality gate,
 * cannot mark a letter mailed without mailing evidence, cannot mark
 * a freeze confirmed without confirmation evidence, and cannot
 * override a consumer's consent or notification preferences. Those
 * refusals live in guards.ts.
 */

import { createHash } from "crypto";
import { getAudit, listAudits, saveAudit } from "@/lib/audit/store";
import { DEMO_SIGN_SEND_REFUSAL, isDemoDocument } from "@/lib/documents/mode";
import type { FindingRemedy } from "@/lib/audit/types";
import {
  getConfirmationSet,
  getDocument,
  listConfirmationSets,
  listDocuments,
  saveConfirmationSet,
  saveDocument,
} from "@/lib/documents/store";
import { draftDocuments } from "@/lib/documents/drafting";
import type { ConfirmationCard, ConfirmationSet, DisputeDocument, FurnisherCheck } from "@/lib/documents/types";
import { mayCite } from "@/lib/legal/authorities";
import { listSessions, updateCaseManagerTask } from "@/lib/onboarding/store";
import { requireCapability } from "./permissions";
import {
  clearLegalReviewOutcome,
  getCorrectionAuthor,
  getDocumentReview,
  getLegalReviewOutcome,
  getReleaseFor,
  getStaffSettings,
  logStaffActivity,
  markLegalReviewRequired as saveLegalReviewOutcome,
  saveReviewDecision,
  setCorrectionAuthor,
  setDocumentReview,
} from "./store";
import type { ReviewDecision, StaffMember } from "./types";

export function findingItemKey(findingId: string): string {
  return `finding:${findingId}`;
}

export function documentItemKey(documentId: string): string {
  return `document:${documentId}`;
}

export function taskItemKey(taskId: string): string {
  return `task:${taskId}`;
}

function decisionId(itemKey: string, kind: string): string {
  return `dec-${createHash("sha256").update(`${itemKey}:${kind}:${Date.now()}`).digest("hex").slice(0, 12)}`;
}

/** Does the item require a staff release before it may leave the
 *  platform? Low-confidence findings and items with an outstanding
 *  ADDITIONAL LEGAL REVIEW REQUIRED outcome do. */
export function releaseRequired(itemKey: string): { required: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (itemKey.startsWith("finding:")) {
    const findingId = itemKey.slice("finding:".length);
    const finding = listAudits().flatMap((r) => r.findings).find((f) => f.id === findingId);
    if (finding?.confidence === "Low") {
      reasons.push(`Low-confidence finding ${findingId} requires a staff release before it leaves the platform.`);
    }
  }
  if (itemKey.startsWith("document:")) {
    const doc = getDocument(itemKey.slice("document:".length));
    if (doc) {
      for (const findingId of doc.findingIds) {
        const sub = releaseRequired(findingItemKey(findingId));
        reasons.push(...sub.reasons);
      }
    }
  }
  const outcome = getLegalReviewOutcome(itemKey);
  if (outcome && !outcome.clearedByDecisionId) {
    reasons.push(`ADDITIONAL LEGAL REVIEW REQUIRED is outstanding on ${itemKey}: ${outcome.reason}`);
  }
  return { required: reasons.length > 0, reasons };
}

/** Is there a release logged for the item (after the latest legal-review
 *  outcome, where one exists)? An outcome blocks until it is cleared
 *  by a release; once cleared it stays cleared — a later release for
 *  the same item (for example after the audit store is reset and the
 *  finding re-created) does not re-open it. A NEW outcome recorded
 *  after the clearance has clearedByDecisionId null and blocks again.
 *  (Fixed in Session 6 testing: the first version compared the
 *  clearing decision's id to the latest release's id, so a second
 *  release could never satisfy an already-cleared outcome.)
 *
 *  Version: when `documentVersion` is given, a release stamped for a
 *  different document version does NOT satisfy the gate — a release
 *  covers one document version only. A release with no version stamp
 *  (null — a standalone finding release made outside any document
 *  context) is version-agnostic and still satisfies. */
export function hasRelease(itemKey: string, documentVersion?: number): boolean {
  const release = getReleaseFor(itemKey);
  if (!release) return false;
  if (
    documentVersion !== undefined &&
    release.documentVersion !== null &&
    release.documentVersion !== documentVersion
  ) {
    return false;
  }
  const outcome = getLegalReviewOutcome(itemKey);
  if (outcome && !outcome.clearedByDecisionId) return false;
  return true;
}

/** Check the release gate for one document. Returns the blocking
 *  reasons, or an empty list when the document may leave. */
export function checkReleaseGateForDocument(doc: DisputeDocument): string[] {
  const reasons: string[] = [];
  for (const findingId of doc.findingIds) {
    const key = findingItemKey(findingId);
    const { required, reasons: sub } = releaseRequired(key);
    if (required && !hasRelease(key, doc.version)) {
      // Name the staleness when a stamped release exists for an
      // older version, so the reviewer knows a fresh release — not
      // just any release — is what is missing.
      const stale = getReleaseFor(key);
      if (stale && stale.documentVersion !== null && stale.documentVersion !== doc.version) {
        reasons.push(
          `The release for finding ${findingId} covers document version ${stale.documentVersion}, but the document is now version ${doc.version} — a fresh release is required after re-drafting.`,
        );
      } else {
        reasons.push(...sub);
      }
    }
    const outcome = getLegalReviewOutcome(key);
    if (outcome && !outcome.clearedByDecisionId && !hasRelease(key, doc.version)) {
      // Already covered by releaseRequired, but name the outcome
      // explicitly when it is the only blocker.
      if (!sub.length) reasons.push(`ADDITIONAL LEGAL REVIEW REQUIRED is outstanding on finding ${findingId}.`);
    }
  }
  const docOutcome = getLegalReviewOutcome(documentItemKey(doc.id));
  if (docOutcome && !docOutcome.clearedByDecisionId && !hasRelease(documentItemKey(doc.id), doc.version)) {
    reasons.push(`ADDITIONAL LEGAL REVIEW REQUIRED is outstanding on document ${doc.id}: ${docOutcome.reason}`);
  }
  // A release covers one document version only: a document-level
  // release stamped for an older version does not authorize the
  // current version. (A release with no version stamp is
  // version-agnostic; every release made through the review screen
  // or the decisions API carries the current version.)
  const docRelease = getReleaseFor(documentItemKey(doc.id));
  if (docRelease && docRelease.documentVersion !== null && docRelease.documentVersion !== doc.version) {
    reasons.push(
      `The release for document ${doc.id} covers version ${docRelease.documentVersion}, but the document is now version ${doc.version} — a fresh release is required after re-drafting.`,
    );
  }
  const review = getDocumentReview(doc.id);
  if (review?.state === "in_drafting") {
    reasons.push(`Document ${doc.id} was returned to drafting and needs a fresh release after re-drafting.`);
  }
  if (review?.state === "held") {
    reasons.push(`Document ${doc.id} is on hold.`);
  }
  return reasons;
}

/** Throw when the document may not leave the platform yet. Used by
 *  the Session 3 mailing boundary (signAndSend) before any signature
 *  or authorization is created. A demo letter is refused first of
 *  all (P0-2): a sample can never be signed or sent, and no staff
 *  release can authorize it — the refusal names the demo, not a
 *  missing release. */
export function assertCanLeaveDocument(doc: DisputeDocument): void {
  if (isDemoDocument(doc)) {
    throw new Error(DEMO_SIGN_SEND_REFUSAL);
  }
  const reasons = checkReleaseGateForDocument(doc);
  if (reasons.length > 0) {
    throw new Error(`RELEASE_REQUIRED: ${reasons.join(" ")}`);
  }
}

/** Record an ADDITIONAL LEGAL REVIEW REQUIRED outcome (test 31).
 *  Only a compliance reviewer or administrator may record it. */
export function markLegalReviewRequired(itemKey: string, consumerId: string, reviewer: StaffMember, reason: string): void {
  requireCapability(reviewer.role, "clear_legal_review");
  if (!reason || reason.trim().length === 0) {
    throw new Error("A reason is required to mark an item ADDITIONAL LEGAL REVIEW REQUIRED.");
  }
  saveLegalReviewOutcome({
    itemKey,
    consumerId,
    recordedById: reviewer.id,
    reason: reason.trim(),
    recordedAt: new Date().toISOString(),
    clearedByDecisionId: null,
  });
  logStaffActivity({
    consumerId,
    actor: reviewer.id,
    action: "legal_review_required",
    sourceRecord: itemKey,
    targetRecord: itemKey,
    detail: `ADDITIONAL LEGAL REVIEW REQUIRED recorded on ${itemKey}: ${reason.trim()}`,
  });
}

/** Release one item. The release is logged with the reviewer's ID
 *  (test 31). Two-person release (VII.6, D-S2, P1-8): ON by default
 *  — a reviewer cannot release their own correction unless an
 *  administrator has deliberately disabled it. Inert today: no
 *  real staff sign-in exists (audit §13 decision 3), so no release
 *  can be logged at all until sign-in is built. */
export function releaseItem(itemKey: string, reviewer: StaffMember, opts?: { documentVersion?: number }): ReviewDecision {
  requireCapability(reviewer.role, "release");
  const settings = getStaffSettings();
  // S6-40 (VII.6): the two-person rule applies to every item kind.
  // The correction author is the document review's correctedById
  // for documents, and the recorded correction author for
  // finding:/task: items (set by recordCorrection).
  const correctionAuthor = itemKey.startsWith("document:")
    ? (getDocumentReview(itemKey.slice("document:".length))?.correctedById ?? null)
    : getCorrectionAuthor(itemKey);
  if (settings.twoPersonReleaseEnabled && correctionAuthor !== null && correctionAuthor === reviewer.id) {
    throw new Error("Two-person release is enabled: a reviewer cannot release their own correction. A second reviewer must release it.");
  }
  if (itemKey.startsWith("document:")) {
    const docId = itemKey.slice("document:".length);
    const review = getDocumentReview(docId);
    if (review?.state === "in_drafting") {
      throw new Error(`Document ${docId} is in drafting. Re-draft it before release.`);
    }
  }
  const decision: ReviewDecision = {
    id: decisionId(itemKey, "released"),
    itemKey,
    itemType: itemKey.startsWith("document:") ? "document" : itemKey.startsWith("task:") ? "task" : "finding",
    consumerId: consumerIdForItem(itemKey),
    decision: "released",
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    reason: null,
    // A release covers one document version only. A document release
    // is stamped with the document's current version when the caller
    // does not name one, so the gate can compare it after a re-draft.
    documentVersion:
      opts?.documentVersion ??
      (itemKey.startsWith("document:") ? (getDocument(itemKey.slice("document:".length))?.version ?? null) : null),
    createdAt: new Date().toISOString(),
  };
  saveReviewDecision(decision);
  const outcome = getLegalReviewOutcome(itemKey);
  if (outcome && !outcome.clearedByDecisionId) {
    clearLegalReviewOutcome(itemKey, decision.id);
  }
  if (itemKey.startsWith("document:")) {
    const docId = itemKey.slice("document:".length);
    const prev = getDocumentReview(docId);
    setDocumentReview({
      documentId: docId,
      state: "released",
      returnedById: prev?.returnedById ?? null,
      correctedById: prev?.correctedById ?? null,
      reason: null,
      updatedAt: new Date().toISOString(),
    });
  }
  logStaffActivity({
    consumerId: decision.consumerId,
    actor: reviewer.id,
    action: "item_released",
    sourceRecord: itemKey,
    targetRecord: decision.id,
    detail: `Released ${itemKey} (reviewer ${reviewer.name}, ${reviewer.id}).`,
  });
  return decision;
}

/** Reject one item. A reason is required (test 32). A rejected
 *  document returns to drafting with the reason stored. */
export function rejectItem(itemKey: string, reviewer: StaffMember, reason: string, opts?: { documentVersion?: number }): ReviewDecision {
  requireCapability(reviewer.role, "reject");
  if (!reason || reason.trim().length === 0) {
    throw new Error("A reason is required to reject an item — the document returns to drafting with the reason stored.");
  }
  const decision: ReviewDecision = {
    id: decisionId(itemKey, "rejected"),
    itemKey,
    itemType: itemKey.startsWith("document:") ? "document" : itemKey.startsWith("task:") ? "task" : "finding",
    consumerId: consumerIdForItem(itemKey),
    decision: "rejected",
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    reason: reason.trim(),
    documentVersion: opts?.documentVersion ?? null,
    createdAt: new Date().toISOString(),
  };
  saveReviewDecision(decision);
  if (itemKey.startsWith("document:")) {
    const docId = itemKey.slice("document:".length);
    const prev = getDocumentReview(docId);
    setDocumentReview({
      documentId: docId,
      state: "in_drafting",
      returnedById: reviewer.id,
      correctedById: prev?.correctedById ?? null,
      reason: reason.trim(),
      updatedAt: new Date().toISOString(),
    });
  }
  logStaffActivity({
    consumerId: decision.consumerId,
    actor: reviewer.id,
    action: "item_rejected",
    sourceRecord: itemKey,
    targetRecord: decision.id,
    detail: `Rejected ${itemKey}: ${reason.trim()}`,
  });
  return decision;
}

/**
 * Rebuild one stored document's body from the current records.
 * The draft inputs are reconstructed from the stored document
 * itself (profile, enclosures, recipient address, notice date,
 * furnisher check) plus the live audit run and confirmation set,
 * so a correction applied to a finding, fact, or authority flows
 * into the regenerated body. The § 1692g window judgment is
 * preserved by re-drafting "today" as the document's original
 * draft date.
 *
 * Exported for reuse (S3-02, S3-17): the documents engine calls
 * this when a consumer changes a confirmation answer, and the
 * regenerate-by-letter operation calls it for one named document.
 * The caller owns the version bump — see
 * regenerateStoredDocument below.
 */
export function regenerateDocument(doc: DisputeDocument): DisputeDocument {
  const run = getAudit(doc.auditRunId);
  if (!run) throw new Error(`No audit run ${doc.auditRunId} for document ${doc.id} — the document cannot be re-drafted.`);
  const confirmationSet = getConfirmationSet(doc.confirmationSetId);
  if (!confirmationSet) throw new Error(`No confirmation set ${doc.confirmationSetId} for document ${doc.id} — the document cannot be re-drafted.`);
  const enclosures = {
    photoId: !doc.missingEnclosures.includes("government-issued photo ID"),
    proofOfAddress: !doc.missingEnclosures.includes("proof of current address"),
  };
  // A Doc G letter exists only because an applicable § 1022.43
  // check was recorded; the stored document carries the check's
  // id, name, and address, which reconstruct the check for the
  // re-draft. The six answers are not re-asked: the letter is
  // re-generated, not re-decided.
  const furnisherChecks = new Map<string, FurnisherCheck>();
  if (doc.letter === "G" && doc.furnisherCheckId) {
    furnisherChecks.set(doc.findingIds[0], {
      id: doc.furnisherCheckId,
      findingId: doc.findingIds[0],
      furnisherName: doc.recipientName,
      furnisherAddress: doc.recipientAddress,
      coveredSubject: true,
      sentToDesignatedAddress: true,
      identifiesAccount: true,
      identifiesDisputedInformation: true,
      statesBasis: true,
      includesSupportingDocumentation: true,
      exceptionApplies: null,
      applicable: true,
      reasons: ["Recorded § 1022.43 check (reconstructed from the stored document for re-drafting)."],
      recordedAt: doc.createdAt,
    });
  }
  const collectorValidationNoticeDates = new Map<string, string>();
  if (doc.collectorNoticeDate) collectorValidationNoticeDates.set(doc.findingIds[0], doc.collectorNoticeDate);
  const collectorAddresses = new Map<string, string>();
  if (doc.letter === "H") collectorAddresses.set(doc.findingIds[0], doc.recipientAddress);
  const { documents } = draftDocuments({
    run,
    confirmationSet,
    profile: doc.consumer,
    identityEnclosures: enclosures,
    furnisherChecks,
    collectorValidationNoticeDates,
    collectorAddresses,
    identityImageKeys: doc.identityImageKeys,
    todayIso: doc.createdAt.slice(0, 10),
    // A re-draft of a demo letter stays a demo letter: the stamp
    // and the sign/send refusal ride along to the new version.
    isDemo: isDemoDocument(doc),
  });
  const fresh = documents.find((d) => d.id === doc.id);
  if (!fresh) {
    throw new Error(`Re-draft produced no document ${doc.id} — the finding may no longer be disputable on the current confirmation set, so the document cannot be re-drafted.`);
  }
  return fresh;
}

/**
 * Record that a rejected document was re-drafted (test 32). The
 * rejection reason stays in the decision history; the review record
 * moves back to "awaiting_review" so the corrected document can be
 * released. Without this step a rejected document could never leave
 * — releaseItem refuses documents still in drafting.
 *
 * The document REGENERATES here (VII.2): the body is rebuilt from
 * the corrected finding / fact / authority records as a NEW version.
 * If regeneration fails, the document stays in drafting — the state
 * is never flipped on a body that was not rebuilt. The previous
 * version's signature, mailing authorization, tracking, and S3
 * archive covered the old body and do not ride along to the new
 * version: the corrected letter must be reviewed, released, and
 * signed again.
 */
export function markDocumentRedrafted(documentId: string, reviewer: StaffMember): DisputeDocument {
  requireCapability(reviewer.role, "release");
  const doc = getDocument(documentId);
  if (!doc) throw new Error(`No document ${documentId}.`);
  const prev = getDocumentReview(documentId);
  if (prev?.state !== "in_drafting") {
    throw new Error(`Document ${documentId} is not in drafting (state: ${prev?.state ?? "awaiting_review"}).`);
  }
  const fresh = regenerateDocument(doc);
  const redrafted = bumpRegeneratedDocument(doc, fresh);
  saveDocument(redrafted);
  setDocumentReview({
    documentId,
    state: "awaiting_review",
    returnedById: prev.returnedById,
    // The correction author stays the author: the two-person rule
    // (VII.6) bars the person who recorded the correction from
    // releasing it, whoever re-drafted it.
    correctedById: prev.correctedById,
    reason: prev.reason,
    updatedAt: new Date().toISOString(),
  });
  logStaffActivity({
    consumerId: doc.consumerId,
    actor: reviewer.id,
    action: "document_redrafted",
    sourceRecord: documentId,
    targetRecord: documentId,
    detail: `Document ${documentId} re-drafted from the corrected record as version ${redrafted.version} (was version ${doc.version}). Body ${redrafted.body === doc.body ? "unchanged — no correction changed this letter" : "regenerated from the corrected record"}. Awaiting review again.`,
  });
  return redrafted;
}

/** Version bump for a regenerated document (S3-02c / S3-17): the
 *  new version is the old version + 1 — a REAL version bump, never
 *  a rebuild at version 1. The previous version's signature,
 *  mailing authorization, tracking, and S3 archive covered the old
 *  body and do not ride along to the new version. */
export function bumpRegeneratedDocument(doc: DisputeDocument, fresh: DisputeDocument): DisputeDocument {
  return {
    ...fresh,
    version: doc.version + 1,
    signature: null,
    openedAt: null,
    mailingAuthorization: null,
    trackingNumber: null,
    mailDate: null,
    mailingReceipt: null,
    s3Key: null,
    s3StoredAt: null,
    createdAt: doc.createdAt,
  };
}

/** Regenerate one stored document from the current records and
 *  save it as the next version (S3-02c / S3-17). Throws when the
 *  document can no longer be regenerated — e.g. its finding is no
 *  longer disputable — so the caller can remove it instead of
 *  keeping a stale letter. */
export function regenerateStoredDocument(doc: DisputeDocument): DisputeDocument {
  const redrafted = bumpRegeneratedDocument(doc, regenerateDocument(doc));
  saveDocument(redrafted);
  return redrafted;
}

/** Hold one item. A held item cannot leave until it is released. */
export function holdItem(itemKey: string, reviewer: StaffMember, reason?: string): ReviewDecision {
  requireCapability(reviewer.role, "hold");
  const decision: ReviewDecision = {
    id: decisionId(itemKey, "held"),
    itemKey,
    itemType: itemKey.startsWith("document:") ? "document" : itemKey.startsWith("task:") ? "task" : "finding",
    consumerId: consumerIdForItem(itemKey),
    decision: "held",
    reviewerId: reviewer.id,
    reviewerName: reviewer.name,
    reason: reason?.trim() || null,
    documentVersion: null,
    createdAt: new Date().toISOString(),
  };
  saveReviewDecision(decision);
  if (itemKey.startsWith("document:")) {
    const docId = itemKey.slice("document:".length);
    const prev = getDocumentReview(docId);
    setDocumentReview({
      documentId: docId,
      state: "held",
      returnedById: prev?.returnedById ?? null,
      correctedById: prev?.correctedById ?? null,
      reason: reason?.trim() || null,
      updatedAt: new Date().toISOString(),
    });
  }
  logStaffActivity({
    consumerId: decision.consumerId,
    actor: reviewer.id,
    action: "item_held",
    sourceRecord: itemKey,
    targetRecord: decision.id,
    detail: `Held ${itemKey}${reason ? `: ${reason.trim()}` : ""}.`,
  });
  return decision;
}

/**
 * Resolve a needs_human task (test 31). The task cannot leave the
 * queue until a release for the task is logged with the reviewer's
 * ID. The release itself is recorded by releaseItem(task:…).
 */
export function resolveNeedsHumanTask(taskId: string, reviewer: StaffMember): { taskId: string; releasedBy: string } {
  requireCapability(reviewer.role, "resolve_task");
  const key = taskItemKey(taskId);
  const release = getReleaseFor(key);
  if (!release) {
    throw new Error(`RELEASE_REQUIRED: needs_human task ${taskId} cannot be resolved before a staff release is logged for it.`);
  }
  for (const session of listSessions()) {
    const task = session.caseManagerTasks.find((t) => t.id === taskId);
    if (!task) continue;
    updateCaseManagerTask(session.id, taskId, { status: "resolved" });
    logStaffActivity({
      consumerId: session.consumerId,
      actor: reviewer.id,
      action: "needs_human_task_resolved",
      sourceRecord: key,
      targetRecord: release.id,
      detail: `needs_human task ${taskId} resolved after release ${release.id} by ${release.reviewerName}.`,
    });
    return { taskId, releasedBy: release.reviewerId };
  }
  throw new Error(`No case-manager task ${taskId}.`);
}

/**
 * Request consumer input (VII.2). Creates a confirmation card for
 * the finding and adds it to the consumer's confirmation set — the
 * card is answered by the consumer in Session 3's confirmation
 * flow, never by staff. The new card is unanswered and holds the
 * finding out of every document until the consumer answers.
 */
export function requestConsumerInput(
  findingId: string,
  reviewer: StaffMember,
  question: string,
  disputesIf: "yes" | "no" = "no",
): ConfirmationCard {
  requireCapability(reviewer.role, "request_input");
  if (!question || question.trim().length === 0) {
    throw new Error("Requesting consumer input requires the question to ask.");
  }
  const run = listAudits().find((r) => r.findings.some((f) => f.id === findingId));
  const finding = run?.findings.find((f) => f.id === findingId);
  if (!run || !finding) throw new Error(`No finding ${findingId}.`);
  const set: ConfirmationSet | undefined =
    listConfirmationSets().find((s) => s.auditRunId === run.id && s.consumerId === run.consumerId) ??
    (() => {
      const created: ConfirmationSet = {
        id: `confirm-${createHash("sha256").update(`${run.id}:${Date.now()}`).digest("hex").slice(0, 12)}`,
        auditRunId: run.id,
        consumerId: run.consumerId,
        cards: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      saveConfirmationSet(created);
      return created;
    })();
  if (set.cards.some((c) => c.findingId === findingId && c.answer === null)) {
    throw new Error(`Finding ${findingId} already has an unanswered confirmation card.`);
  }
  const card: ConfirmationCard = {
    id: `CC-${findingId}-staff`,
    findingId: finding.id,
    itemPermanentId: finding.itemPermanentId,
    accountPermanentId: finding.accountPermanentId,
    bureau: finding.bureau,
    kind: finding.accountPermanentId ? "account" : "personal_info",
    defect: finding.detail,
    question: question.trim(),
    disputesIf,
    // A staff-created card carries its one custom question as the
    // §7 set: the full eight-question set is built by
    // buildConfirmationCards for audit findings, not here.
    questions: [
      {
        id: "q1",
        question: question.trim(),
        disputesIf,
        blocksDisputeIf: null,
        answer: null,
        answeredAt: null,
        evidencePrompt: "Any document that shows the correct value for this item.",
      },
    ],
    faceOfReport: false,
    answer: null,
    answeredAt: null,
    evidencePrompt: "Any document that shows the correct value for this item.",
    identityTheftBranch: false,
    identityTheft: null,
    pickOptions: null,
    pickedValue: null,
  };
  set.cards.push(card);
  set.updatedAt = new Date().toISOString();
  saveConfirmationSet(set);
  logStaffActivity({
    consumerId: run.consumerId,
    actor: reviewer.id,
    action: "consumer_input_requested",
    sourceRecord: findingId,
    targetRecord: card.id,
    detail: `Staff ${reviewer.name} (${reviewer.id}) requested consumer input on finding ${findingId}: "${question.trim()}"`,
  });
  return card;
}

/** A staff correction, applied to a stored record (VII.2). Staff
 *  do not free-edit legal text; a correction names the finding and
 *  the record it corrects:
 *  - target "finding": field "correctedValue" | "detail" | "remedy"
 *    writes the corrected value onto the stored finding. A
 *    correctedValue also sets the remedy to "Correct", since the
 *    corrected value is only meaningful as a correction.
 *  - target "fact": value is the corrected consumer-confirmed fact.
 *    It must be one of the confirmation card's pick options — the
 *    fact comes from the report, never from free text.
 *  - target "authority": action "add" | "remove" changes the
 *    finding's cited authorities. An added authority must be a
 *    verified, citable library row (mayCite); unverified rows are
 *    never citable and are refused.
 *  A free-text string is not a correction: it names no record and
 *  no value, so it is refused rather than logged as if it had
 *  corrected anything. */
export interface StaffCorrection {
  findingId: string;
  target: "finding" | "fact" | "authority";
  /** For target "finding": which field is corrected. */
  field?: "correctedValue" | "detail" | "remedy";
  /** The corrected value: the correct value, the fact value, or the authority id. */
  value: string;
  /** For target "authority": add the authority or remove it. */
  action?: "add" | "remove";
}

export interface CorrectionResult {
  findingId: string;
  target: StaffCorrection["target"];
  field?: string;
  value: string;
  previousValue: string | string[] | null;
}

/** Record a correction at the fact, finding, or authority level
 *  (VII.2). The corrected value is APPLIED to the underlying
 *  finding, confirmation-card fact, or authority record — not
 *  merely logged — and every stored document disputing the finding
 *  returns to drafting, so the corrected record is what the next
 *  re-draft regenerates from. The correcting reviewer is recorded
 *  so the two-person release rule can apply. */
export function recordCorrection(
  itemKey: string,
  reviewer: StaffMember,
  correction: StaffCorrection,
): CorrectionResult {
  requireCapability(reviewer.role, "record_correction");
  if (!correction || typeof correction !== "object" || Array.isArray(correction)) {
    throw new Error("A correction must name the finding and the corrected value ({ findingId, target, field?, value, action? }) — a free-text note corrects nothing and is refused.");
  }
  const { findingId, target, field, value } = correction;
  if (!findingId || typeof findingId !== "string") {
    throw new Error("A correction must name the finding it corrects (findingId).");
  }
  if (!value || typeof value !== "string" || value.trim().length === 0) {
    throw new Error("A correction needs the corrected value named.");
  }
  if (itemKey.startsWith("finding:") && itemKey.slice("finding:".length) !== findingId) {
    throw new Error(`Correction names finding ${findingId} but the item is ${itemKey}.`);
  }
  let doc: DisputeDocument | undefined;
  if (itemKey.startsWith("document:")) {
    doc = getDocument(itemKey.slice("document:".length));
    if (!doc) throw new Error(`No document ${itemKey.slice("document:".length)}.`);
    if (!doc.findingIds.includes(findingId)) {
      throw new Error(`Finding ${findingId} is not in document ${doc.id} — a correction applies to a finding the document disputes.`);
    }
  } else if (!itemKey.startsWith("finding:")) {
    throw new Error(`Corrections apply to a finding or a document, not ${itemKey}.`);
  }
  const run = listAudits().find((r) => r.findings.some((f) => f.id === findingId));
  const finding = run?.findings.find((f) => f.id === findingId);
  if (!run || !finding) throw new Error(`No finding ${findingId}.`);

  let previousValue: string | string[] | null = null;
  let detail = "";
  if (target === "finding") {
    if (field === "correctedValue") {
      previousValue = finding.correctedValue;
      finding.correctedValue = value.trim();
      finding.remedy = "Correct";
      detail = `Corrected value for finding ${findingId} set to "${value.trim()}" (was ${previousValue ?? "none"}); remedy set to Correct.`;
    } else if (field === "detail") {
      previousValue = finding.detail;
      finding.detail = value.trim();
      detail = `Detail for finding ${findingId} corrected to "${value.trim()}".`;
    } else if (field === "remedy") {
      const remedies: FindingRemedy[] = ["Delete", "Correct", "Block", "Mark disputed", "Investigate/verify"];
      if (!remedies.includes(value.trim() as FindingRemedy)) {
        throw new Error(`"${value.trim()}" is not a remedy — use Delete, Correct, Block, Mark disputed, or Investigate/verify.`);
      }
      previousValue = finding.remedy;
      finding.remedy = value.trim() as FindingRemedy;
      detail = `Remedy for finding ${findingId} corrected to ${value.trim()} (was ${previousValue}).`;
    } else {
      throw new Error('A finding correction must name the field: "correctedValue", "detail", or "remedy".');
    }
    saveAudit(run);
  } else if (target === "fact") {
    const set = listConfirmationSets().find((s) => s.auditRunId === run.id);
    const card = set?.cards.find((c) => c.findingId === findingId);
    if (!set || !card) throw new Error(`No confirmation card for finding ${findingId} — there is no recorded fact to correct.`);
    if (!card.pickOptions || card.pickOptions.length === 0) {
      throw new Error(`The confirmation card for finding ${findingId} has no picked value to correct — its fact is fixed by the consumer's yes/no answer, not by staff.`);
    }
    if (!card.pickOptions.includes(value.trim())) {
      throw new Error(`"${value.trim()}" is not one of the reported values for finding ${findingId} — a corrected fact must come from the report (${card.pickOptions.join(", ")}).`);
    }
    previousValue = card.pickedValue;
    card.pickedValue = value.trim();
    set.updatedAt = new Date().toISOString();
    saveConfirmationSet(set);
    detail = `Confirmed fact for finding ${findingId} corrected to "${value.trim()}" (was ${previousValue ?? "none"}).`;
  } else if (target === "authority") {
    const action = correction.action;
    if (action !== "add" && action !== "remove") {
      throw new Error('An authority correction must name the action: "add" or "remove".');
    }
    if (action === "add") {
      if (!mayCite(value.trim())) {
        throw new Error(`Authority "${value.trim()}" is not a verified, citable library row — unverified authorities are never citable.`);
      }
      if (finding.authorityIds.includes(value.trim())) {
        throw new Error(`Authority "${value.trim()}" is already cited on finding ${findingId}.`);
      }
      previousValue = [...finding.authorityIds];
      finding.authorityIds = [...finding.authorityIds, value.trim()];
      detail = `Authority "${value.trim()}" added to finding ${findingId}.`;
    } else {
      if (!finding.authorityIds.includes(value.trim())) {
        throw new Error(`Authority "${value.trim()}" is not cited on finding ${findingId}.`);
      }
      previousValue = [...finding.authorityIds];
      finding.authorityIds = finding.authorityIds.filter((a) => a !== value.trim());
      detail = `Authority "${value.trim()}" removed from finding ${findingId}.`;
    }
    saveAudit(run);
  } else {
    throw new Error(`Unknown correction target "${String(target)}" — use "finding", "fact", or "authority".`);
  }

  // The corrected document returns to drafting: it cannot leave
  // with the old body. For a finding-level correction, every stored
  // document disputing the finding returns to drafting with it.
  // S6-40: the correcting reviewer is recorded as the correction
  // author on the item itself (finding:/task:), so the two-person
  // release rule can apply to finding-level corrections too — the
  // document path records it on the DocumentReviewRecord below.
  setCorrectionAuthor(itemKey, reviewer.id);
  const affectedDocs = doc ? [doc] : listDocuments().filter((d) => d.findingIds.includes(findingId));
  for (const d of affectedDocs) {
    const prev = getDocumentReview(d.id);
    setDocumentReview({
      documentId: d.id,
      state: "in_drafting",
      returnedById: prev?.returnedById ?? null,
      correctedById: reviewer.id,
      reason: detail,
      updatedAt: new Date().toISOString(),
    });
  }
  logStaffActivity({
    consumerId: consumerIdForItem(itemKey),
    actor: reviewer.id,
    action: "correction_recorded",
    sourceRecord: itemKey,
    targetRecord: findingId,
    detail: `${detail} The document re-drafts from the corrected record before it can be released.`,
  });
  return { findingId, target, field, value: value.trim(), previousValue };
}

/** Best-effort consumer lookup for an item key, from the stores. */
export function consumerIdForItem(itemKey: string): string {
  if (itemKey.startsWith("document:")) {
    return getDocument(itemKey.slice("document:".length))?.consumerId ?? "unknown";
  }
  if (itemKey.startsWith("finding:")) {
    const findingId = itemKey.slice("finding:".length);
    const run = listAudits().find((r) => r.findings.some((f) => f.id === findingId));
    return run?.consumerId ?? "unknown";
  }
  if (itemKey.startsWith("task:")) {
    const taskId = itemKey.slice("task:".length);
    const session = listSessions().find((s) => s.caseManagerTasks.some((t) => t.id === taskId));
    return session?.consumerId ?? "unknown";
  }
  return "unknown";
}
