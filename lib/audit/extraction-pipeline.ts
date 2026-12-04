/**
 * Real-report extraction pipeline — Pass 1, Wave 2.
 *
 * The upload route records the upload, returns immediately with
 * extractionStatus "reading", and kicks this off fire-and-forget
 * while it still holds the request bytes. Extraction runs from those
 * bytes regardless of S3 state; the bytes are dropped after the call
 * (never persisted unencrypted).
 *
 * Deployment note: this runs on Render as a long-running server, not
 * a serverless function — there is no freeze between the HTTP
 * response and the background work, so the fire-and-forget promise
 * keeps running after the route returns. If the deployment ever
 * moves to a platform that freezes the process after the response,
 * this pipeline would need a queue instead.
 *
 * Failure rule (documented here because it is easy to get wrong): a
 * failed extraction NEVER overwrites a previous "ready" state. The
 * old documents, counts, and First Look stay visible and the status
 * becomes "failed" with the plain-words reason, so the UI can offer
 * a retake / re-upload while the old data stays usable. Only a
 * successful extraction replaces documents (for the bureaus it
 * covers) and counts.
 *
 * Every exit path sets the session status — "reading" is never left
 * hanging. A process-level catch inside this function sets "failed"
 * with the plain reason, so an unexpected throw cannot strand a
 * session either.
 */

import { finishReadProgress, getReadProgress, setReadProgress } from "@/lib/onboarding/read-progress";
import { isAnthropicConfigured } from "@/lib/integrations/anthropic-client";
import {
  extractReportFromBytes,
  EXTRACTION_NOT_CONNECTED_REASON,
  EXTRACTION_UNREADABLE_REASON,
  type ExtractBureau,
} from "./extract-model";
import { isPastReportingPeriod, parseIsoDate } from "./dates";
import {
  applyDetectionToSlots,
  applyExtractionRows,
  assignPermanentId,
  detectPageCount,
  reconcileUploadSlots,
} from "@/lib/onboarding/upload";
import { getSession, saveSession, type OnboardingSession } from "@/lib/onboarding/store";
import { runSessionAuditById } from "./session-run";
import { maybeFireFirstLookReady } from "@/lib/onboarding/first-look-fire";
import type { Bureau, ExtractionRow } from "@/lib/onboarding/first-look";
import { BUREAUS } from "@/lib/onboarding/first-look";
import type { AccountInput, ReportDocument } from "./types";

export interface ExtractionRequest {
  bureau: ExtractBureau;
  fileName: string;
  fileType: string;
  /** Request bytes, or null for a metadata-only upload. */
  bytes: Buffer | null;
  /** Per-upload generation token (B-M-6, P1-4): the upload route
   *  mints one UUID per upload and registers it (below) before
   *  firing this pipeline. A run whose generation is no longer
   *  current for a bureau it covers was superseded by a newer
   *  upload of that bureau, so it drops its result instead of
   *  overwriting the newer read — concurrent re-uploads no longer
   *  race with last-finisher-wins. Absent when the caller runs
   *  the pipeline directly (tests, re-runs): then nothing is
   *  superseded and the run writes as before. */
  generation?: string;
  /** Shared source-upload id (defect 1, 2026-11-21): the SHA-256 of
   *  the uploaded file, minted by the upload route and shared by
   *  every per-bureau record the file produces — one report record
   *  per bureau, each linked to the same source upload. Absent when
   *  the caller runs the pipeline directly (tests, re-runs). */
  sourceUploadId?: string;
}

/** Latest generation per session + bureau scope, in this process
 *  only — it guards runs that are in flight right now, and no
 *  in-flight run survives a process restart, so nothing durable
 *  is lost when the map clears. The upload route registers the
 *  generation before firing the pipeline; a merged upload
 *  registers all three bureaus, a single-bureau upload only its
 *  own, so a concurrent upload of another bureau never supersedes
 *  this bureau's read. */
const latestGenerationByScope = new Map<string, string>();

export function registerExtractionGeneration(
  sessionId: string,
  bureau: ExtractBureau,
  generation: string,
): void {
  const scopes: Bureau[] =
    bureau === "merged" ? ["Experian", "Equifax", "TransUnion"] : [bureau as Bureau];
  for (const scope of scopes) {
    latestGenerationByScope.set(`${sessionId}:${scope}`, generation);
  }
}

/** True when this generation is still the latest registered for
 *  every bureau in the scope — i.e. no newer upload of those
 *  bureaus has superseded this run. */
export function isCurrentExtractionGeneration(
  sessionId: string,
  bureau: ExtractBureau,
  generation: string,
): boolean {
  const scopes: Bureau[] =
    bureau === "merged" ? ["Experian", "Equifax", "TransUnion"] : [bureau as Bureau];
  return scopes.every((scope) => latestGenerationByScope.get(`${sessionId}:${scope}`) === generation);
}

const LATE_MARKS = new Set(["30", "60", "90", "120+", "CO"]);

/** Derive the First Look category from the account's own status
 *  fields. Deterministic, no model involvement: collection beats
 *  charge-off beats late beats current beats positive beats other. */
export function categoryForAccount(account: AccountInput): ExtractionRow["category"] {
  const text = `${account.status ?? ""} ${account.paymentStatus ?? ""} ${account.paymentRating ?? ""}`.toLowerCase();
  if (/collection/.test(text)) return "collection";
  // "charged off", "charge-off", and "charge off" are all the same
  // status spelling on different bureaus.
  if (/charg(e|ed)[- ]?off/.test(text)) return "charge-off";
  if (/\b(30|60|90|120)\b/.test(text) || /late|delinquen/.test(text)) return "late";
  if (Object.values(account.paymentHistory ?? {}).some((mark) => LATE_MARKS.has(mark))) return "late";
  if (/current|open|as agreed/.test(text)) return "current";
  if (/paid|closed/.test(text)) return "positive";
  return "other";
}

function hasLateMarks(account: AccountInput): boolean {
  return Object.values(account.paymentHistory ?? {}).some((mark) => LATE_MARKS.has(mark));
}

function statusSaysCurrent(account: AccountInput): boolean {
  return /current/.test(`${account.status ?? ""} ${account.paymentStatus ?? ""}`.toLowerCase());
}

function statusSaysClosed(account: AccountInput): boolean {
  return /closed/.test(`${account.status ?? ""}`.toLowerCase());
}

/**
 * Convert validated accounts into First Look extraction rows, the
 * same rows the upload route's `extraction` payload path produces.
 * Every flag is derived deterministically from the account input:
 * status current + late marks in the payment history; past due
 * greater than the balance; closed but still updating (dateReported
 * after dateClosed); charge-off / collection with no DOFD; past the
 * § 1681c reporting period by the report's own dates; a missing
 * expected date (date opened).
 */
export function rowsFromAccounts(documents: ReportDocument[]): ExtractionRow[] {
  const rows: ExtractionRow[] = [];
  for (const doc of documents) {
    const asOf = parseIsoDate(doc.reportDate) ?? new Date();
    for (const account of doc.content.accounts ?? []) {
      const category = categoryForAccount(account);
      const isChargeOff = category === "charge-off";
      const isCollection = category === "collection";
      const kind = isChargeOff ? "charge-off" : isCollection ? "collection" : "adverse";
      const closedStillUpdating =
        statusSaysClosed(account) &&
        account.dateClosed != null &&
        account.dateReported != null &&
        (parseIsoDate(account.dateReported)?.getTime() ?? 0) > (parseIsoDate(account.dateClosed)?.getTime() ?? 0);
      // Permanent ID: when the report prints no account number,
      // the distinguisher carries the printed distinguishing
      // fields, so two accounts from the same creditor without a
      // number do not share one ID and the merge never drops one
      // as a duplicate of the other (chain fix round 2).
      const identifier =
        account.accountLastFour ??
        (account.accountNumberPrefix ? `${account.accountNumberPrefix}${account.accountNumberTag ? `#${account.accountNumberTag}` : ""}` : null);
      const distinguisher =
        identifier !== null
          ? account.creditor
          : [account.creditor, account.accountType ?? "", account.status ?? "", account.dateOpened ?? "", account.balance ?? ""]
              .filter((v) => v !== "")
              .join(" | ");
      rows.push({
        permanentId: assignPermanentId(doc.bureau, "AC", identifier, distinguisher),
        bureau: doc.bureau,
        accountName: account.creditor,
        accountLastFour: account.accountLastFour,
        accountNumberPrefix: account.accountNumberPrefix ?? null,
        accountNumberTag: account.accountNumberTag ?? null,
        accountType: account.accountType ?? "account",
        status: account.status ?? "",
        category,
        statusCurrentWithLateMarks: statusSaysCurrent(account) && hasLateMarks(account) ? true : undefined,
        pastDueGreaterThanBalance:
          account.pastDue != null && account.balance != null && account.pastDue > account.balance ? true : undefined,
        closedStillUpdating: closedStillUpdating ? true : undefined,
        chargeOffMissingDofd: (isChargeOff || isCollection) && !account.dofd ? true : undefined,
        pastReportingPeriod: isPastReportingPeriod(kind, account.dofd ?? null, null, asOf) ? true : undefined,
        missingExpectedDate: !account.dateOpened ? "date opened" : undefined,
        sourceLabel: "REPORT-SHOWN",
      });
    }
  }
  return rows;
}

function setFailed(session: OnboardingSession, reason: string): void {
  // A failed extraction never overwrites a previous "ready" state's
  // documents and counts — see the module header.
  session.extractionStatus = "failed";
  session.extractionFailureReason = reason;
  saveSession(session);
}

/** Keep only the unattributed items the audit can actually list
 *  for review: a plain description of the item as printed and the
 *  reason it could not be attributed. Anything malformed (a
 *  non-record, a missing or non-string description, a value that
 *  is not a short string) is dropped — the count still says how
 *  many items the model could not attribute, so a dropped entry
 *  never hides the fact that something was unattributed. Strings
 *  are trimmed and capped: an unattributed item is review text,
 *  never a place to smuggle a long payload into the session. */
export function sanitizeUnattributedItems(
  raw: unknown,
): { description: string; reason: string }[] {
  if (!Array.isArray(raw)) return [];
  const items: { description: string; reason: string }[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const description = typeof record.description === "string" ? record.description.trim() : "";
    if (description.length === 0) continue;
    const reason = typeof record.reason === "string" ? record.reason.trim() : "";
    items.push({
      description: description.slice(0, 500),
      reason: reason.slice(0, 500),
    });
  }
  return items;
}

/** True when this run was superseded by a newer upload of a
 *  bureau it covers (B-M-6, P1-4). A superseded run writes
 *  nothing — not its documents, not its failure — because the
 *  newer upload owns the status now. No generation means no
 *  guard: direct callers (tests, re-runs) always write. */
function isSuperseded(sessionId: string, bureau: ExtractBureau, generation: string | undefined): boolean {
  return generation !== undefined && !isCurrentExtractionGeneration(sessionId, bureau, generation);
}

/**
 * Run extraction for one upload and land the result on the session.
 * Never throws: every exit path sets the session status and saves.
 * Exported so tests can await the pipeline directly; the upload
 * route calls it fire-and-forget.
 */
export async function runExtractionForSession(
  session: OnboardingSession,
  input: ExtractionRequest,
): Promise<void> {
  try {
    // The session may have been reloaded since the route read it;
    // work on the stored copy so a concurrent save cannot be lost.
    const stored = getSession(session.id) ?? session;
    // B-M-6 (P1-4): a run superseded before it even started — a
    // newer upload of this bureau registered while this one was
    // queued — writes nothing, not even "reading".
    if (isSuperseded(stored.id, input.bureau, input.generation)) return;
    if (!input.bytes || input.bytes.length === 0) {
      setFailed(stored, "No file bytes were received — upload the file again.");
      return;
    }
    if (!isAnthropicConfigured()) {
      setFailed(stored, EXTRACTION_NOT_CONNECTED_REASON);
      return;
    }
    stored.extractionStatus = "reading";
    stored.extractionFailureReason = null;
    saveSession(stored);
    const progressKey = `${input.bureau}:${input.fileName}`;
    setReadProgress(stored.id, progressKey, 0, 1);
    const result = await extractReportFromBytes({
      bureau: input.bureau,
      fileName: input.fileName,
      fileType: input.fileType,
      bytes: input.bytes,
      onProgress: (read, total) => setReadProgress(stored.id, progressKey, read, total),
    });
    finishReadProgress(stored.id, progressKey);
    const current = getSession(stored.id) ?? stored;
    if (!result.ok) {
      // B-M-6 (P1-4): a superseded run's failure is not this
      // session's failure — the newer upload owns the status now,
      // so nothing is written, not even the page-count slots.
      if (isSuperseded(current.id, input.bureau, input.generation)) return;
      // A failed READ is not readability evidence about any page:
      // the model call failed, the JSON was unusable, or a chunk
      // failed validation — none of that says pages 1..N "couldn't
      // be read" (extraction fix, 2026-11-19). Pages are marked
      // unreadable only when a page is actually unreadable, which
      // this path has no evidence for. The slot still gets the
      // structural page count, which the file itself shows.
      //
      // The banner shows the plain-words reason the extractor
      // produced (userReason), not the generic message: the consumer
      // deserves to know the read itself failed and why. A
      // not-configured provider never attempted a read, so it is
      // not readability evidence either and marks nothing.
      if (result.reason !== EXTRACTION_NOT_CONNECTED_REASON) {
        const pageCount = detectPageCount(input.fileType, input.bytes);
        const bureaus = input.bureau === "merged"
          ? (["Experian", "Equifax", "TransUnion"] as const)
          : [input.bureau as import("@/lib/onboarding/first-look").Bureau];
        let slots = current.uploadSlots;
        for (const bureau of bureaus) {
          if (pageCount !== null) slots = applyDetectionToSlots(slots, { bureau, pageCount });
        }
        current.uploadSlots = slots;
      }
      setFailed(current, result.userReason ?? EXTRACTION_UNREADABLE_REASON);
      return;
    }
    // Success: replace documents for the bureaus this extraction
    // covers, keep any other bureau's documents untouched.
    const covered = new Set(result.documents.map((d) => d.bureau));
    // B-M-6 (P1-4): a newer upload of any bureau this run covers
    // supersedes the whole result — the newer read will produce
    // fresh documents for those bureaus, and the old documents
    // stay in place meanwhile (a dropped run never overwrites).
    if (
      input.generation !== undefined &&
      ![...covered].every((bureau) => isCurrentExtractionGeneration(current.id, bureau, input.generation as string))
    ) {
      return;
    }
    current.reportDocuments = [
      ...current.reportDocuments.filter((d) => !covered.has(d.bureau)),
      ...result.documents,
    ];
    // One report record per bureau, each linked to the shared source
    // upload (defect 1, 2026-11-21): every segment read from this
    // file carries the file's id, so the audit and the letters can
    // trace each bureau's record back to the one upload.
    if (input.sourceUploadId) {
      for (const doc of result.documents) doc.sourceUploadId = input.sourceUploadId;
    }
    // Instant recognition (VI.2 step 5): surface what the file
    // itself showed — bureau, report date, report number (masked),
    // page count — on the upload slot. Detection wins over the
    // consumer-supplied upload values. A merged file's per-bureau
    // documents DO come from the extractor's merged-file split
    // (lib/audit/extract-model.ts: the prompt splits a merged
    // file by bureau section, one report per bureau found) — the
    // split is by content, not by pages, so a merged file's slots
    // still keep pageCount unknown rather than claiming the file's
    // total page count for each bureau.
    const singlePageCount =
      input.bureau === "merged" ? null : detectPageCount(input.fileType, input.bytes);
    for (const doc of result.documents) {
      current.uploadSlots = applyDetectionToSlots(current.uploadSlots, {
        bureau: doc.bureau,
        reportDate: doc.reportDate,
        // ReportDocument.reportNumber is already masked ("•••• 1234");
        // the slot stores the same masked form, never raw digits.
        reportNumberLastFour: doc.reportNumber ?? null,
        pageCount: singlePageCount,
      });
    }
    // Counts reflect everything stored for the session, not just
    // this upload, so a second bureau's upload does not shrink them.
    const counts = { accounts: 0, inquiries: 0, publicRecords: 0 };
    for (const doc of current.reportDocuments) {
      counts.accounts += doc.content.accounts?.length ?? 0;
      counts.inquiries += doc.content.inquiries?.length ?? 0;
      counts.publicRecords += doc.content.publicRecords?.length ?? 0;
    }
    current.extractionCounts = counts;
    // Stamp when this extraction finished: the game plan compares
    // it with the stored audit run's createdAt (C-M5) to tell a
    // current plan from one built before a re-upload. A failed
    // re-upload never reaches here, so a failed read leaves the
    // previous ready stamp — and the previous documents — in place.
    current.extractionCompletedAt = new Date().toISOString();
    // The unattributed count is from this extraction — the latest
    // read is the honest statement of what could not be attributed.
    // The items themselves are stored too (sanitized): the wizard's
    // read status promises they will be listed for review in the
    // audit, and the count alone used to be stored while the items
    // were dropped — so the review list never existed.
    current.extractionUnattributed = result.unattributed.length;
    current.extractionUnattributedItems = sanitizeUnattributedItems(result.unattributed);
    // Partial read (extraction fix, 2026-11-19): some chunks failed
    // even after a repair retry. Their pages are not in the
    // documents above; the rest stands. The UI names the failed
    // page ranges from here — never silently dropped.
    current.extractionPartial = result.partial ?? null;
    current.extractionStatus = "ready";
    current.extractionFailureReason = null;
    const rows = rowsFromAccounts(result.documents);
    applyExtractionRows(current, rows, [...covered]);
    // Slots agree with the parser (defect 1, 2026-11-21): a bureau
    // in this upload's scope with no segment after the read — a
    // merged file that held only Equifax, for example — goes back
    // to "empty", so the upload counter, the First Look card, and
    // the audit all read the same truth. Bureaus superseded by a
    // newer upload are skipped: the newer run owns their slots.
    // Runs synchronously here, before the notification await below,
    // so no concurrent run can interleave between the landing and
    // the reconciliation.
    const scope: Bureau[] = input.bureau === "merged" ? [...BUREAUS] : [input.bureau as Bureau];
    const ownedScope = scope.filter(
      (bureau) => input.generation === undefined || isCurrentExtractionGeneration(current.id, bureau, input.generation),
    );
    current.uploadSlots = reconcileUploadSlots(current.uploadSlots, current, ownedScope);
    // First Look ready (VI.1, VI.7 — Tier 4, S1-16): the scan just
    // became ready from this read, so the consumer is told — one
    // message per event, recorded on the session.
    await maybeFireFirstLookReady(current);
    saveSession(current);
    // Auto-run the audit (Phase 3, forced completion): the chain
    // upload → extraction → audit → game plan must complete with
    // no further prompt. The audit runs over the documents just
    // stored (deterministic; the §14 second-pass review follows
    // async), so the game plan page finds a stored run on first
    // visit instead of waiting for a click. Best-effort: an audit
    // failure never fails the extraction — the session keeps its
    // ready read and the game plan page still offers the manual
    // run as a fallback. A read that produced no documents returns
    // null from runSessionAuditById and audits nothing.
    // v2.0 (2026-11-22): the model audit runs once, after the LAST
    // report finishes reading — not once per bureau.
    const progress = getReadProgress(current.id);
    if (!progress || progress.filesReading === 0) {
      void runSessionAuditById(current.id).catch(() => {
        // Extraction stays ready; the audit page runs it on demand.
      });
    }
  } catch {
    // An unexpected throw must not strand the session in "reading".
    // The session object may be stale, so re-read it before saving.
    // A superseded run's throw is not this session's failure
    // either (B-M-6, P1-4): the newer upload owns the status.
    try {
      const stored = getSession(session.id);
      if (stored && !isSuperseded(stored.id, input.bureau, input.generation)) {
        setFailed(stored, EXTRACTION_UNREADABLE_REASON);
      }
    } catch {
      // Nothing left to do — the failure is recorded in the
      // diagnostics by the caller that threw, and the session keeps
      // its previous state rather than a half-written one.
    }
  }
}
