/**
 * Onboarding session store — Master Prompt II.2, II.6.
 *
 * State is saved after every step. A consumer who leaves resumes at the
 * same step on any device. Back navigation re-renders the saved response
 * for that step; it does not call the model again unless the answer
 * changes.
 *
 * Persistence is Postgres (Supabase) with an in-memory fallback:
 * every save mirrors the session aggregate to the onboarding_* tables
 * (see `mirrorSession` below) and to a `record_snapshots` row that
 * holds the whole aggregate. When Supabase is not configured the
 * mirror is a no-op and this store behaves exactly as the Session 1
 * in-memory store. Nothing here is presented as persisted to a
 * database unless the repository reports postgres mode.
 *
 * Tables: onboarding_sessions (one row per session), onboarding_responses
 * (one row per answered step), onboarding_profiles (one row per
 * consumer), onboarding_flags (one row per SET flag — a flag that
 * turns off deletes its row), case_manager_tasks (one row per task,
 * app status "resolved" stored as "done" per the 0002 check),
 * first_look_cards (one row when a First Look is ready).
 * Fields with no typed column home (skipped steps, completed,
 * upload records, extraction rows, model-call count) live in the
 * snapshot row only.
 */

import { randomUUID } from "crypto";
import type { StepId } from "./steps";
import type { CapturedProfile, StepAnswer } from "./profile";
import { normalizeTargetTimeline } from "./profile";
import type { OnboardingFlags } from "./flags";
import type { StepRenderOutput } from "./model";
import type { ReportSlot, UploadRecord } from "./upload";
import type { ExtractionRow, FirstLookResult } from "./first-look";
import type { ReportDocument } from "@/lib/audit/types";
import type { DisputeStrategyOrder, DocumentationChecklistItem } from "./handoffs";
import { emptySlots } from "./upload";
import {
  mirrorDelete,
  mirrorSnapshot,
  mirrorUpsert,
} from "@/lib/integrations/supabase-client";
import { consumerUuid, uuidFor } from "@/lib/foundation/uuid";
import { looksLikeFullSsn } from "@/lib/foundation/masking";

export interface CaseManagerTask {
  id: string;
  sessionId: string;
  reason: string;
  raisedAtStep: StepId;
  detail: string;
  createdAt: string;
  /**
   * Session 6 additive change: a task starts "open" and becomes
   * "resolved" only through a staff release (test 31). No other
   * status exists; a task is never deleted.
   */
  status: "open" | "resolved";
}

/**
 * Contact details the consumer types during onboarding (2026-11-19
 * redesign). The consumer types them; nothing here is invented, and
 * nothing is collected without the consumer entering it.
 *
 * - `email` — account contact; also the address real notification
 *   email needs (the known "no consumer email stored" gap).
 * - `phone` — E.164-normalized when valid; also the address real
 *   notification text needs (the "no consumer phone stored" gap).
 *   `textConsent` is true only when the consumer grants express text
 *   consent on the phone screen; it is also recorded on the command
 *   center preferences (the same consent the notification engine
 *   checks), and STOP revokes it there.
 * - `mailingName` / `mailingAddress` — the name and address printed
 *   on dispute letters (the live letter preview shows exactly these
 *   values). No bureau address is ever used as the consumer's.
 * - `dateOfBirth` — ISO YYYY-MM-DD, printed on dispute letters in
 *   the identification block (drafting letterHeader). A missing value
 *   renders as a plain missing value, never invented data.
 * - `ssnLastFour` — exactly the last 4 digits of the SSN, stored as
 *   the 4 digits; the route returns it masked (•••-••-1234) and a
 *   full SSN is never accepted, stored, or echoed (I.7). Printed
 *   masked on dispute letters (drafting letterHeader).
 * - `trial` — the 3-day free trial state. `startedAt` is set when the
 *   consumer reaches the trial screen; `endsAt` is 3 days later;
 *   `cancelled` is set only by the consumer. No payment is collected
 *   here — billing stays OFF (CR-01) until counsel approves and a
 *   legal_approvals record exists.
 * - `notificationsAllowed` — the consumer's answer on the
 *   notifications screen (allow / later). A real browser
 *   Notification permission is not requested by this app.
 *
 * `contact` lives in the `record_snapshots` whole-aggregate row only
 * (no typed column) — no migration needed.
 */
export interface SessionContact {
  email: string | null;
  phone: string | null;
  textConsent: boolean;
  mailingFirstName: string | null;
  /** Middle name as on government ID (2026-11-22: full legal name).
   *  Null when the consumer has none or has not entered it. */
  mailingMiddleName?: string | null;
  mailingLastName: string | null;
  mailingStreet: string | null;
  mailingCity: string | null;
  mailingState: string | null;
  mailingZip: string | null;
  /** ISO YYYY-MM-DD date of birth, or null until the consumer enters it. */
  dateOfBirth: string | null;
  /** Last 4 digits of the SSN only, or null until the consumer enters it. */
  ssnLastFour: string | null;
  trial: {
    startedAt: string | null;
    endsAt: string | null;
    cancelled: boolean;
  };
  /** Billing behind the plan: Stripe (lib/billing/stripe) or a MyFreeScoreNow
   *  membership (lib/billing/mfsn-membership). */
  billing?: {
    /** Absent on records written before MyFreeScoreNow billing existed (= Stripe). */
    provider?: "stripe" | "mfsn";
    customerId: string | null;
    subscriptionId: string | null;
    /** Stripe subscription status: trialing, active, canceled, … */
    status: string | null;
    updatedAt: string;
  };
  notificationsAllowed: boolean | null;
  /** Onboarding screening answer: has anyone used the consumer's
   *  identity without permission? "yes" qualifies them for Identity
   *  Protection (sets flags.identity_theft); null until answered. */
  identityTheft?: IdentityTheftAnswer | null;
}

export type IdentityTheftAnswer = "yes" | "no" | "unsure";

export function emptyContact(): SessionContact {
  return {
    email: null,
    phone: null,
    textConsent: false,
    mailingFirstName: null,
    mailingMiddleName: null,
    mailingLastName: null,
    mailingStreet: null,
    mailingCity: null,
    mailingState: null,
    mailingZip: null,
    dateOfBirth: null,
    ssnLastFour: null,
    trial: { startedAt: null, endsAt: null, cancelled: false },
    notificationsAllowed: null,
  };
}

/** Email validation: one @, a domain with a dot, no spaces. */
export function validateEmail(value: string): { ok: true; normalized: string } | { ok: false; reason: string } {
  const normalized = value.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalized)) {
    return { ok: false, reason: "Enter a valid email address." };
  }
  return { ok: true, normalized };
}

/**
 * Phone validation: strip spaces, dashes, dots, and parentheses;
 * accept an optional leading + and 10–15 digits. A 10-digit US
 * number is normalized to +1…; anything else keeps its leading +.
 */
export function validatePhone(value: string): { ok: true; normalized: string } | { ok: false; reason: string } {
  const cleaned = value.replace(/[\s().-]/g, "");
  if (!/^\+?\d{10,15}$/.test(cleaned)) {
    return { ok: false, reason: "Enter a valid phone number." };
  }
  if (/^\d{10}$/.test(cleaned)) return { ok: true, normalized: `+1${cleaned}` };
  if (/^\d{11}$/.test(cleaned) && cleaned.startsWith("1")) return { ok: true, normalized: `+${cleaned}` };
  return { ok: true, normalized: cleaned.startsWith("+") ? cleaned : `+${cleaned}` };
}

/**
 * Date of birth validation: YYYY-MM-DD, a real calendar date
 * (2026-02-30 is rejected — the components must round-trip), in the
 * past, and no more than 120 years ago. The normalized value is the
 * ISO date itself.
 */
export function validateDateOfBirth(value: string): { ok: true; normalized: string } | { ok: false; reason: string } {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return { ok: false, reason: "Enter your date of birth as YYYY-MM-DD." };
  }
  const [year, month, day] = trimmed.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return { ok: false, reason: "Enter a real calendar date for your date of birth." };
  }
  const today = new Date().toISOString().slice(0, 10);
  if (trimmed >= today) {
    return { ok: false, reason: "Your date of birth must be in the past." };
  }
  const earliest = `${Number(today.slice(0, 4)) - 120}${today.slice(4)}`;
  if (trimmed < earliest) {
    return { ok: false, reason: "Your date of birth must be within the last 120 years." };
  }
  return { ok: true, normalized: trimmed };
}

/**
 * SSN last-4 validation: exactly 4 digits. A full SSN is never
 * accepted, stored, or echoed back (I.7): a 9-digit string, a
 * dashed XXX-XX-XXXX pattern, or any input of 5+ digits is rejected
 * with a clear error that does not contain the input.
 */
export function validateSsnLastFour(value: string): { ok: true; normalized: string } | { ok: false; reason: string } {
  const trimmed = value.trim();
  if (/^\d{4}$/.test(trimmed)) return { ok: true, normalized: trimmed };
  const digits = trimmed.replace(/\D/g, "");
  if (looksLikeFullSsn(trimmed) || digits.length >= 5) {
    return { ok: false, reason: "Enter only the last 4 digits of your SSN — never your full SSN." };
  }
  return { ok: false, reason: "Enter the last 4 digits of your SSN." };
}

/** Mailing address validation for the letter preview / letters. */
export function validateMailingAddress(input: {
  firstName?: string;
  lastName?: string;
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
}): { ok: true } | { ok: false; reason: string } {
  const firstName = (input.firstName ?? "").trim();
  const lastName = (input.lastName ?? "").trim();
  const street = (input.street ?? "").trim();
  const city = (input.city ?? "").trim();
  const state = (input.state ?? "").trim().toUpperCase();
  const zip = (input.zip ?? "").trim();
  if (!firstName || !lastName) return { ok: false, reason: "Enter your first and last name." };
  if (!street) return { ok: false, reason: "Enter your street address." };
  if (!city) return { ok: false, reason: "Enter your city." };
  if (!/^[A-Z]{2}$/.test(state)) return { ok: false, reason: "Enter a 2-letter state, like AL." };
  if (!/^\d{5}(-\d{4})?$/.test(zip)) return { ok: false, reason: "Enter a 5-digit ZIP code." };
  return { ok: true };
}

/** Stage A2 identity intake + consent (II.6; Tier 4, S1-20). The
 *  wizard opens it on skip or completion; it completes when the
 *  required identity fields are present and a consent is recorded
 *  (see `updateIdentityIntakeCompletion`). */
export interface IdentityIntakeState {
  status: "not_opened" | "open" | "complete";
  openedAt: string | null;
  openedBy: "wizard_skipped" | "wizard_completed" | null;
  completedAt: string | null;
}

/** VI.1 90-second target instrumentation (Tier 4, S1-16): first
 *  upload → First Look ready. Set once, when the scan first becomes
 *  ready; a second bureau's scan does not overwrite it. */
export interface FirstLookTiming {
  firstUploadAt: string;
  readyAt: string;
  readyMs: number;
  within90s: boolean;
}

export function emptyIdentityIntake(): IdentityIntakeState {
  return { status: "not_opened", openedAt: null, openedBy: null, completedAt: null };
}

/** One stored identity image (S3-04b): the S3 key plus the file
 *  name the consumer uploaded, so any page can show it as
 *  attached. Null until that kind has been uploaded. */
export interface StoredIdentityImage {
  s3Key: string;
  fileName: string;
}

export function emptyIdentityImages(): {
  photoId: StoredIdentityImage | null;
  proofOfAddress: StoredIdentityImage | null;
} {
  return { photoId: null, proofOfAddress: null };
}

/** A linked report-pull membership (MyFreeScoreNow). Lives in the
 *  session's whole-aggregate snapshot — no typed column needed. */
export interface ReportPullLink {
  provider: "mfsn";
  /** Email on the MFSN membership — the key MFSN pulls by. */
  memberEmail: string;
  linkedAt: string;
  /** Versions (sha-256 prefixes) of the exact consent texts accepted. */
  consentVersions: Record<string, string>;
  lastPullAt: string | null;
  lastPullOk: boolean | null;
  lastErrorCode: string | null;
  /** Provider report id per bureau from the last successful import. */
  lastReportIds: Partial<Record<"Experian" | "Equifax" | "TransUnion", string>>;
  /** Last time membership status was checked by the sync job. */
  lastStatusCheckAt: string | null;
  disconnectedAt: string | null;
}

export interface OnboardingSession {
  id: string;
  /** MyFreeScoreNow membership link, when the consumer linked one. */
  reportPull?: ReportPullLink | null;
  consumerId: string;
  currentStep: StepId;
  responses: Record<string, StepAnswer & { renderedAt: string; modelCalls: number; rendered?: StepRenderOutput }>;
  /** Model/static renders cached per step, held independent of the
   *  answer record (P1 Wave 2a): a modelRefresh for the step being
   *  read has no response record yet, so storing only on the record
   *  lost it and back navigation read the static render. The
   *  response record still keeps its own `rendered` copy (typed
   *  response rows mirror it); getRendered reads this map first
   *  and falls back to the record, so snapshots written before
   *  this map existed still serve their cached render. */
  renders: Record<string, StepRenderOutput>;
  profile: CapturedProfile;
  flags: OnboardingFlags;
  skippedSteps: StepId[];
  completed: boolean;
  /** Case-manager tasks raised immediately when needs_human fires (II.6). */
  caseManagerTasks: CaseManagerTask[];
  /** Model calls attempted for this session (0 while Anthropic is
   *  NOT_CONFIGURED — the fallback path makes no call). */
  modelCallsAttempted: number;
  /** VI.2 upload slots (Experian / Equifax / TransUnion) and records. */
  uploadSlots: ReportSlot[];
  uploadRecords: UploadRecord[];
  /** Stored extraction rows (Part III §5) for this session's reports.
   *  Empty until ingestion (Session 2) or a provider pull supplies them;
   *  the First Look scanner runs only on these rows, never on guesses. */
  extractionRows: ExtractionRow[];
  /** Last computed First Look result, or null before any scan. */
  firstLook: FirstLookResult | null;
  /** Contact details the consumer types (email, phone, mailing name
   *  and address, date of birth, SSN last 4, trial state,
   *  notification choice). Snapshot only. */
  contact: SessionContact;
  /** Report documents produced by real-report extraction (Pass 1,
   *  Wave 2). Structured data only — file bytes are never stored in
   *  the snapshot. The audit-run route reads these; the extraction
   *  pipeline writes them. Snapshot only, no migration. */
  reportDocuments: ReportDocument[];
  /** Real-report extraction state: "idle" before any upload,
   *  "reading" while the model reads the file, "ready" once validated
   *  documents are stored, "failed" when the read could not finish. */
  extractionStatus: "idle" | "reading" | "ready" | "failed";
  /** Plain-words reason for a failed extraction, or null. */
  extractionFailureReason: string | null;
  /** Page ranges that could not be read even after a chunk repair
   *  retry (extraction fix, 2026-11-19). Set only when the status
   *  is "ready" with a partial read; null otherwise. Each entry
   *  names the pages (or, for a text chunk, the lines — `label`
   *  reads "lines X–Y" and startPage/endPage hold the line numbers)
   *  and the structural reason — the UI maps the reason to plain
   *  words. The documents above cover every other page; nothing is
   *  silently dropped. */
  extractionPartial: { startPage: number; endPage: number; reason: string; label?: string }[] | null;
  /** Item counts from the last successful extraction, or null. */
  extractionCounts: { accounts: number; inquiries: number; publicRecords: number } | null;
  /** When the last successful extraction finished (ISO timestamp).
   *  Set by the extraction pipeline alongside extractionStatus
   *  "ready". A failed re-upload never overwrites the previous ready
   *  documents, so this still describes the stored documents in
   *  that state; it is null before any successful extraction and on
   *  sessions that predate the stamp. The game plan compares it
   *  with the stored audit run's createdAt (C-M5): an extraction
   *  newer than the run means the plan is stale and must be rebuilt. */
  extractionCompletedAt: string | null;
  /** Items the model could not attribute to a bureau in the last
   *  extraction — reported, never silently assigned. */
  extractionUnattributed: number;
  /** The unattributed items themselves (description + reason, as
   *  printed) — persisted so the audit can list them for review,
   *  exactly as the wizard's read status promises ("they'll be
   *  listed for review in your audit"). The count alone used to be
   *  stored and the items dropped, so the review list never
   *  existed. Sanitized strings only — see
   *  sanitizeUnattributedItems in the extraction pipeline. */
  extractionUnattributedItems: { description: string; reason: string }[];
  /** Id of the audit run produced from this session's documents. */
  auditRunId: string | null;
  /** I.9 handoff outputs, persisted on completion (Tier 4, S1-17):
   *  the Dispute Strategy order and the Supporting Documentation
   *  Checklist are stored records here (mirrored in the session
   *  snapshot), not just values returned in one API response. */
  disputeStrategy: DisputeStrategyOrder | null;
  documentationChecklistRecord: DocumentationChecklistItem[] | null;
  /** Id of the communication-history system event written on
   *  completion (II.6), or null before completion. */
  communicationEventId: string | null;
  /** Stage A2 identity intake + consent (II.6; S1-20). */
  identityIntake: IdentityIntakeState;
  /** Stored identity images (S3-04b), keyed by kind — the single
   *  shared record the wizard's documents step and the Documents
   *  page both read and write, so a license uploaded in one place
   *  shows as attached in the other. The S3 key is recorded ONLY
   *  after an S3 200; a failed upload leaves the slot null. */
  identityImages: {
    photoId: StoredIdentityImage | null;
    proofOfAddress: StoredIdentityImage | null;
  };
  /** VI.1 90-second timing, set when the First Look first becomes ready. */
  firstLookTiming: FirstLookTiming | null;
  /** When the first_look_ready notification was fired for this session. */
  firstLookNotifiedAt: string | null;
  /** When the reports_still_missing reminder was last fired. */
  reportsMissingReminderSentAt: string | null;
  /**
   * Session lifecycle (FA-007): sessions expire and can be revoked
   * and rotated. `expiresAt` is the end of the session's lifetime —
   * SESSION_TTL_MS after creation — enforced server-side by
   * getSession on every resolution, so an expired id reads as
   * "Session not found" everywhere (wizard, freeze, documents,
   * command center). `revokedAt` is set by revokeSession / rotation;
   * a revoked id is refused the same way, and the stamp survives
   * in the Postgres snapshot so a restart cannot resurrect it.
   * Both fields live in the record_snapshots whole-aggregate JSON,
   * so no DB migration is needed. Sessions created before this
   * shipped have no expiresAt in their stored snapshot; hydration
   * grants them one TTL from first load (see __hydrateFromRows) as
   * a one-time grace, instead of expiring live sessions at deploy.
   */
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Session lifetime (FA-007): 30 days from creation. Long enough
 *  that a consumer's multi-week dispute flow never expires
 *  mid-flow; short enough that a leaked id (URL history, shared
 *  link, shoulder-surf) does not grant permanent access. The TTL
 *  is enforced on every getSession call — there is no client-side
 *  expiry to bypass. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const sessions = new Map<string, OnboardingSession>();

// ---------------------------------------------------------------------------
// Supabase mirror (data layer). Every mutation of a session mirrors the
// whole aggregate: the session row first (responses / tasks / cards
// reference it), then profile, flags, tasks, responses, the First Look
// card, then the whole-aggregate snapshot. The mirror is fire-and-
// forget and never throws into the store; when Supabase is
// unconfigured it is a no-op.
// ---------------------------------------------------------------------------

const FLAG_NAMES = [
  "needs_human",
  "identity_theft",
  "active_lawsuit",
  "bankruptcy",
  "time_sensitive_deadline",
] as const;

type StoredResponse = StepAnswer & { renderedAt: string; modelCalls: number; rendered?: StepRenderOutput };

function sessionRow(session: OnboardingSession): Record<string, unknown> {
  return {
    id: uuidFor("onboarding_sessions", session.id),
    app_id: session.id,
    consumer_id: consumerUuid(session.consumerId),
    current_step: session.currentStep,
    minutes_remaining: null,
    updated_at: session.updatedAt,
  };
}

function profileRow(session: OnboardingSession): Record<string, unknown> {
  const p = session.profile;
  return {
    id: uuidFor("onboarding_profiles", session.consumerId),
    app_id: session.consumerId,
    consumer_id: consumerUuid(session.consumerId),
    goal_category: p.goal_category,
    goal_summary: p.goal_summary,
    target_timeline: p.target_timeline,
    documents_ready: p.documents_ready.length > 0,
    documents_ready_items: p.documents_ready,
    problem_types: p.problem_types,
    update_preference: p.update_preference,
    experience_level: p.experience_level,
    sentiment: p.sentiment,
    notes_for_team: p.notes_for_team,
    updated_at: session.updatedAt,
  };
}

function flagRow(session: OnboardingSession, flag: (typeof FLAG_NAMES)[number]): Record<string, unknown> {
  return {
    id: uuidFor("onboarding_flags", `${session.consumerId}:${flag}`),
    app_id: `${session.consumerId}:${flag}`,
    consumer_id: consumerUuid(session.consumerId),
    flag,
    detail: null,
  };
}

function responseRow(
  session: OnboardingSession,
  stepId: string,
  record: StoredResponse,
): Record<string, unknown> {
  return {
    id: uuidFor("onboarding_responses", `${session.id}:${stepId}`),
    app_id: `${session.id}:${stepId}`,
    session_id: uuidFor("onboarding_sessions", session.id),
    consumer_id: consumerUuid(session.consumerId),
    step_id: stepId,
    answer: record,
  };
}

function taskRow(session: OnboardingSession, task: CaseManagerTask): Record<string, unknown> {
  return {
    id: uuidFor("case_manager_tasks", task.id),
    app_id: task.id,
    session_id: uuidFor("onboarding_sessions", session.id),
    consumer_id: consumerUuid(session.consumerId),
    reason: task.reason,
    raised_at_step: task.raisedAtStep,
    detail: task.detail,
    // The 0002 check allows ('open','done'); the app status
    // "resolved" is stored as "done" and mapped back on hydration.
    status: task.status === "resolved" ? "done" : "open",
    created_at: task.createdAt,
  };
}

function firstLookRow(session: OnboardingSession): Record<string, unknown> | null {
  if (!session.firstLook || session.firstLook.status !== "ready") return null;
  return {
    id: uuidFor("first_look_cards", session.id),
    app_id: session.id,
    session_id: uuidFor("onboarding_sessions", session.id),
    consumer_id: consumerUuid(session.consumerId),
    report_id: null,
    status: "ready",
    payload: session.firstLook,
    updated_at: session.updatedAt,
  };
}

/** Mirror one session aggregate to Postgres (typed rows + snapshot). */
function mirrorSession(session: OnboardingSession): void {
  mirrorUpsert("onboarding_sessions", sessionRow(session));
  mirrorUpsert("onboarding_profiles", profileRow(session));
  for (const flag of FLAG_NAMES) {
    if (session.flags[flag]) {
      mirrorUpsert("onboarding_flags", flagRow(session, flag));
    } else {
      // Flags are re-detected per answer and can turn off; the row
      // for a flag that is no longer set is deleted.
      mirrorDelete(
        "onboarding_flags",
        "id",
        uuidFor("onboarding_flags", `${session.consumerId}:${flag}`),
      );
    }
  }
  for (const task of session.caseManagerTasks) {
    mirrorUpsert("case_manager_tasks", taskRow(session, task));
  }
  for (const [stepId, record] of Object.entries(session.responses)) {
    mirrorUpsert("onboarding_responses", responseRow(session, stepId, record));
  }
  const card = firstLookRow(session);
  if (card) mirrorUpsert("first_look_cards", card);
  mirrorSnapshot("onboarding_sessions", session.id, session.consumerId, session);
}

/**
 * Persist one session after a direct mutation outside saveResponse
 * (upload records, extraction rows, First Look, step advance /
 * completion — the routes mutate the session object in place).
 * saveResponse / createSession / updateCaseManagerTask mirror
 * themselves; this is for the mutation sites that do not go
 * through them.
 */
export function saveSession(session: OnboardingSession): void {
  sessions.set(session.id, session);
  session.updatedAt = new Date().toISOString();
  mirrorSession(session);
}

// ---------------------------------------------------------------------------
// Hydration (rebuild the in-memory maps from Postgres rows). Merge-only:
// a row never overwrites an entry that already exists in memory.
// Snapshots (loaded last) replace the typed reconstruction with the
// whole aggregate, which is the only copy that holds skipped steps,
// completion, upload records, extraction rows, and model-call counts.
// ---------------------------------------------------------------------------

function shellSession(id: string): OnboardingSession {
  const now = new Date().toISOString();
  return {
    id,
    consumerId: "",
    currentStep: "welcome",
    responses: {},
    renders: {},
    profile: {
      goal_category: "unknown",
      goal_summary: "",
      target_timeline: "unknown",
      documents_ready: [],
      problem_types: [],
      update_preference: "unknown",
      experience_level: "unknown",
      sentiment: "neutral",
      notes_for_team: "",
      source_label: "CONSUMER-PROVIDED INFORMATION",
    },
    flags: { needs_human: false, identity_theft: false, active_lawsuit: false, bankruptcy: false, time_sensitive_deadline: false },
    skippedSteps: [],
    completed: false,
    caseManagerTasks: [],
    modelCallsAttempted: 0,
    uploadSlots: emptySlots(),
    uploadRecords: [],
    extractionRows: [],
    firstLook: null,
    contact: emptyContact(),
    reportDocuments: [],
    extractionStatus: "idle",
    extractionFailureReason: null,
    extractionPartial: null,
    extractionCounts: null,
    extractionCompletedAt: null,
    extractionUnattributed: 0,
    extractionUnattributedItems: [],
    auditRunId: null,
    disputeStrategy: null,
    documentationChecklistRecord: null,
    communicationEventId: null,
    identityIntake: emptyIdentityIntake(),
    identityImages: emptyIdentityImages(),
    firstLookTiming: null,
    firstLookNotifiedAt: null,
    reportsMissingReminderSentAt: null,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

/** consumer uuid (from typed rows) -> consumer app id (from app_id). */
const consumerUuidIndex = new Map<string, string>();
/** session row uuid -> session app id (for joining child rows). */
const sessionUuidIndex = new Map<string, string>();
/** session app id -> consumer uuid (from the session row). */
const sessionConsumerUuid = new Map<string, string>();

export function __hydrateFromRows(table: string, rows: Record<string, unknown>[]): void {
  switch (table) {
    case "onboarding_sessions": {
      for (const row of rows) {
        const appId = row.app_id as string | undefined;
        if (!appId || sessions.has(appId)) continue;
        const session = shellSession(appId);
        session.currentStep = (row.current_step as StepId) ?? "welcome";
        session.createdAt = (row.created_at as string) ?? session.createdAt;
        session.updatedAt = (row.updated_at as string) ?? session.updatedAt;
        // consumerId is recovered from the profile pass (profiles carry
        // both the consumer uuid and the consumer app id).
        sessionUuidIndex.set(row.id as string, appId);
        if (row.consumer_id) sessionConsumerUuid.set(appId, row.consumer_id as string);
        sessions.set(appId, session);
      }
      break;
    }
    case "onboarding_profiles": {
      for (const row of rows) {
        const consumerId = row.app_id as string | undefined;
        const consumerUuidValue = row.consumer_id as string | undefined;
        if (!consumerId || !consumerUuidValue) continue;
        consumerUuidIndex.set(consumerUuidValue, consumerId);
      }
      // Resolve consumer ids on sessions using the session row's
      // consumer uuid (recorded in the sessions pass).
      for (const session of sessions.values()) {
        if (session.consumerId !== "") continue;
        const uuid = sessionConsumerUuid.get(session.id);
        if (!uuid) continue;
        const resolved = consumerUuidIndex.get(uuid);
        if (resolved) session.consumerId = resolved;
      }
      // Apply typed profile columns to the resolved sessions.
      for (const row of rows) {
        const consumerId = row.app_id as string | undefined;
        if (!consumerId) continue;
        for (const session of sessions.values()) {
          if (session.consumerId !== consumerId) continue;
          session.profile = {
            goal_category: (row.goal_category as CapturedProfile["goal_category"]) ?? "unknown",
            goal_summary: (row.goal_summary as string) ?? "",
            target_timeline: normalizeTargetTimeline(row.target_timeline),
            documents_ready: Array.isArray(row.documents_ready_items)
              ? (row.documents_ready_items as CapturedProfile["documents_ready"])
              : [],
            problem_types: Array.isArray(row.problem_types)
              ? (row.problem_types as CapturedProfile["problem_types"])
              : [],
            update_preference: (row.update_preference as CapturedProfile["update_preference"]) ?? "unknown",
            experience_level: (row.experience_level as CapturedProfile["experience_level"]) ?? "unknown",
            sentiment: (row.sentiment as CapturedProfile["sentiment"]) ?? "neutral",
            notes_for_team: (row.notes_for_team as string) ?? "",
            source_label: "CONSUMER-PROVIDED INFORMATION",
          };
        }
      }
      break;
    }
    case "onboarding_flags": {
      for (const row of rows) {
        const flag = row.flag as keyof OnboardingFlags | undefined;
        const consumerUuidValue = row.consumer_id as string | undefined;
        if (!flag || !consumerUuidValue) continue;
        const consumerId = consumerUuidIndex.get(consumerUuidValue);
        if (!consumerId) continue;
        for (const session of sessions.values()) {
          if (session.consumerId === consumerId) session.flags[flag] = true;
        }
      }
      break;
    }
    case "case_manager_tasks": {
      for (const row of rows) {
        const sessionId = sessionUuidIndex.get(row.session_id as string);
        const session = sessionId ? sessions.get(sessionId) : undefined;
        if (!session) continue;
        const taskId = row.app_id as string | undefined;
        if (!taskId || session.caseManagerTasks.some((t) => t.id === taskId)) continue;
        session.caseManagerTasks.push({
          id: taskId,
          sessionId: session.id,
          reason: (row.reason as string) ?? "",
          raisedAtStep: (row.raised_at_step as StepId) ?? "welcome",
          detail: (row.detail as string) ?? "",
          createdAt: (row.created_at as string) ?? session.createdAt,
          status: row.status === "done" ? "resolved" : "open",
        });
      }
      break;
    }
    case "onboarding_responses": {
      for (const row of rows) {
        const sessionId = sessionUuidIndex.get(row.session_id as string);
        const session = sessionId ? sessions.get(sessionId) : undefined;
        const stepId = row.step_id as string | undefined;
        const answer = row.answer as StoredResponse | undefined;
        if (!session || !stepId || !answer) continue;
        if (!session.responses[stepId]) session.responses[stepId] = answer;
      }
      break;
    }
    case "first_look_cards": {
      for (const row of rows) {
        const sessionId = sessionUuidIndex.get(row.session_id as string);
        const session = sessionId ? sessions.get(sessionId) : undefined;
        if (!session || session.firstLook) continue;
        if (row.status === "ready" && row.payload) {
          session.firstLook = row.payload as FirstLookResult;
        }
      }
      break;
    }
    case "record_snapshots": {
      for (const row of rows) {
        if (row.aggregate !== "onboarding_sessions") continue;
        const snapshot = row.snapshot as OnboardingSession | undefined;
        const appId = row.app_id as string | undefined;
        if (!snapshot || !appId) continue;
        // The snapshot is the whole aggregate: it replaces any typed
        // reconstruction (the only copy with upload records,
        // extraction rows, skipped steps, and completion).
        // Snapshots written before the contact field existed have no
        // `contact` — default it rather than leaving it undefined.
        // Snapshots written before dateOfBirth / ssnLastFour existed
        // have a `contact` without those fields — default them to
        // null so an old session never crashes on a missing field.
        if (!snapshot.contact) snapshot.contact = emptyContact();
        if (snapshot.contact.dateOfBirth === undefined) snapshot.contact.dateOfBirth = null;
        if (snapshot.contact.ssnLastFour === undefined) snapshot.contact.ssnLastFour = null;
        // Snapshots written before the independent render cache
        // existed have no `renders` — default it so an old session
        // never crashes on a missing field (getRendered also falls
        // back to the response record's cached render).
        if (!snapshot.renders) snapshot.renders = {};
        // Snapshots written before real-report extraction existed
        // have none of these fields — default them so an old session
        // never crashes on a missing field.
        if (!Array.isArray(snapshot.reportDocuments)) snapshot.reportDocuments = [];
        if (snapshot.extractionStatus === undefined) snapshot.extractionStatus = "idle";
        if (snapshot.extractionFailureReason === undefined) snapshot.extractionFailureReason = null;
        if (snapshot.extractionPartial === undefined) snapshot.extractionPartial = null;
        if (snapshot.extractionCounts === undefined) snapshot.extractionCounts = null;
        if (snapshot.extractionCompletedAt === undefined) snapshot.extractionCompletedAt = null;
        if (snapshot.extractionUnattributed === undefined) snapshot.extractionUnattributed = 0;
        if (!Array.isArray(snapshot.extractionUnattributedItems)) snapshot.extractionUnattributedItems = [];
        if (snapshot.auditRunId === undefined) snapshot.auditRunId = null;
        if (snapshot.disputeStrategy === undefined) snapshot.disputeStrategy = null;
        if (snapshot.documentationChecklistRecord === undefined) snapshot.documentationChecklistRecord = null;
        if (snapshot.communicationEventId === undefined) snapshot.communicationEventId = null;
        if (snapshot.identityIntake === undefined) snapshot.identityIntake = emptyIdentityIntake();
        if (!snapshot.identityImages) snapshot.identityImages = emptyIdentityImages();
        if (snapshot.identityImages.photoId === undefined) snapshot.identityImages.photoId = null;
        if (snapshot.identityImages.proofOfAddress === undefined) snapshot.identityImages.proofOfAddress = null;
        if (snapshot.firstLookTiming === undefined) snapshot.firstLookTiming = null;
        // Legacy stored profiles may carry the removed "under_30_days"
        // timeline (selection removed by owner instruction 2026-11-19);
        // normalize it to "unknown" on read so it is never presented.
        if (snapshot.profile) snapshot.profile.target_timeline = normalizeTargetTimeline(snapshot.profile.target_timeline);
        if (snapshot.firstLookNotifiedAt === undefined) snapshot.firstLookNotifiedAt = null;
        if (snapshot.reportsMissingReminderSentAt === undefined) snapshot.reportsMissingReminderSentAt = null;
        // Sessions stored before FA-007 have no lifecycle fields.
        // A missing expiresAt is a one-time grace, not a permanent
        // exemption: grant one TTL from first load, so a live
        // session is not expired by the deploy that introduces
        // expiry. Sessions minted after this always carry expiresAt.
        if (!snapshot.expiresAt) snapshot.expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
        if (snapshot.revokedAt === undefined) snapshot.revokedAt = null;
        sessions.set(appId, snapshot);
        const consumerUuidValue = consumerUuid(snapshot.consumerId);
        if (consumerUuidValue) consumerUuidIndex.set(consumerUuidValue, snapshot.consumerId);
      }
      break;
    }
    default:
      break;
  }
}

/** Consumer uuid -> consumer app id, built during hydration from the
 *  onboarding_profiles rows (and snapshot rows). Other stores use it
 *  to resolve the consumer app id for their typed rows. */
export function __consumerAppIdForUuid(uuid: string): string | undefined {
  return consumerUuidIndex.get(uuid);
}

/**
 * Session id entropy (FA-006): `sess_<UUID>` — 122 bits of
 * randomness from crypto.randomUUID(), replacing the old
 * `sess_<base36 time>_<8 base36 chars>` (~41 bits, timestamp
 * predictable). The format change is backward compatible: ids are
 * looked up by exact string, so sessions minted under the old
 * format keep resolving; only newly minted ids carry the stronger
 * format. The same applies to consumer ids below.
 */
export function newSessionId(): string {
  return `sess_${randomUUID()}`;
}

export function createSession(consumerId?: string): OnboardingSession {
  const now = new Date().toISOString();
  const session: OnboardingSession = {
    id: newSessionId(),
    consumerId: consumerId ?? `consumer_${randomUUID()}`,
    currentStep: "welcome",
    responses: {},
    renders: {},
    profile: {
      goal_category: "unknown",
      goal_summary: "",
      target_timeline: "unknown",
      documents_ready: [],
      problem_types: [],
      update_preference: "unknown",
      experience_level: "unknown",
      sentiment: "neutral",
      notes_for_team: "",
      source_label: "CONSUMER-PROVIDED INFORMATION",
    },
    flags: { needs_human: false, identity_theft: false, active_lawsuit: false, bankruptcy: false, time_sensitive_deadline: false },
    skippedSteps: [],
    completed: false,
    caseManagerTasks: [],
    modelCallsAttempted: 0,
    uploadSlots: emptySlots(),
    uploadRecords: [],
    extractionRows: [],
    firstLook: null,
    contact: emptyContact(),
    reportDocuments: [],
    extractionStatus: "idle",
    extractionFailureReason: null,
    extractionPartial: null,
    extractionCounts: null,
    extractionCompletedAt: null,
    extractionUnattributed: 0,
    extractionUnattributedItems: [],
    auditRunId: null,
    disputeStrategy: null,
    documentationChecklistRecord: null,
    communicationEventId: null,
    identityIntake: emptyIdentityIntake(),
    identityImages: emptyIdentityImages(),
    firstLookTiming: null,
    firstLookNotifiedAt: null,
    reportsMissingReminderSentAt: null,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    revokedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  sessions.set(session.id, session);
  mirrorSession(session);
  return session;
}

/**
 * True when the session's lifetime has ended. A session with no
 * expiresAt (stored before FA-007 and not yet hydrated) is treated
 * as live — hydration grants it one TTL — so this never expires a
 * session the store has not dated yet.
 */
export function isSessionExpired(session: OnboardingSession, now: Date = new Date()): boolean {
  if (!session.expiresAt) return false;
  const end = new Date(session.expiresAt).getTime();
  return !Number.isNaN(end) && end <= now.getTime();
}

/**
 * Resolve a session, enforcing its lifecycle (FA-007). An expired
 * or revoked id returns undefined — the same as an unknown id —
 * so every caller (wizard, freeze binding, document and
 * command-center guards) refuses it with its usual 404/403,
 * without any caller having to check expiry itself. An expired
 * entry is dropped from the in-memory map on sight; the stored
 * snapshot keeps its expiresAt, so a restart rehydrates it still
 * expired and it is refused again, never resurrected live.
 * Sessions survive navigation and reload within their TTL: this
 * changes nothing about a live session's id or consumer.
 */
export function getSession(id: string): OnboardingSession | undefined {
  const session = sessions.get(id);
  if (!session) return undefined;
  if (session.revokedAt) {
    retireSession(session);
    sessions.delete(id);
    return undefined;
  }
  if (isSessionExpired(session)) {
    retireSession(session);
    sessions.delete(id);
    return undefined;
  }
  return session;
}

/** The most recent session object per consumer that left the live map
 *  (revoked, expired or rotated) — the source a signed-in consumer's
 *  new session is carried over from. Process memory; after a restart
 *  hydration puts every stored session back in `sessions`. */
const retiredByConsumer = new Map<string, OnboardingSession>();

function retireSession(session: OnboardingSession): void {
  if (!session.consumerId) return;
  const prior = retiredByConsumer.get(session.consumerId);
  if (!prior || (prior.updatedAt ?? "") <= (session.updatedAt ?? "")) retiredByConsumer.set(session.consumerId, session);
}

/**
 * Customer sign-in (2026-11-22): after the password is verified, give
 * the consumer a fresh session carrying their whole case — profile,
 * contact, uploads, audit — from their most recent session, even one
 * that expired or was signed out. A still-live source is revoked so
 * only the new id works. Returns undefined when the consumer has no
 * session on record.
 */
export function reissueSessionForConsumer(consumerId: string): OnboardingSession | undefined {
  if (!consumerId) return undefined;
  let source: OnboardingSession | undefined = retiredByConsumer.get(consumerId);
  for (const candidate of sessions.values()) {
    if (candidate.consumerId !== consumerId) continue;
    if (!source || (source.updatedAt ?? "") <= (candidate.updatedAt ?? "")) source = candidate;
  }
  if (!source) return undefined;
  const now = new Date().toISOString();
  const issued: OnboardingSession = {
    ...source,
    id: newSessionId(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    revokedAt: null,
    updatedAt: now,
  };
  if (sessions.has(source.id) && !source.revokedAt) {
    source.revokedAt = now;
    mirrorSession(source);
  }
  sessions.delete(source.id);
  retireSession(source);
  sessions.set(issued.id, issued);
  mirrorSession(issued);
  return issued;
}

/**
 * Revoke a session (FA-007): the consumer-facing "end session"
 * action and the rotation primitive's first half. The revocation
 * is mirrored to the Postgres snapshot BEFORE the in-memory entry
 * is dropped, so a process restart rehydrates the session with
 * revokedAt set and getSession still refuses it. Returns false
 * when no such session exists.
 */
export function revokeSession(id: string): boolean {
  const session = sessions.get(id);
  if (!session) return false;
  session.revokedAt = new Date().toISOString();
  mirrorSession(session);
  retireSession(session);
  sessions.delete(id);
  return true;
}

/**
 * Rotate a session (FA-007): mint a fresh id for the same consumer
 * and revoke the old one. The rotated session carries the same
 * consumer, profile, contact, uploads, and audit state — only the
 * bearer id and the expiry change (a fresh TTL from rotation).
 * The old id is revoked (mirrored, so it stays revoked across a
 * restart) and never resolves again. Returns undefined when the
 * old id names no live session.
 */
export function rotateSession(id: string): OnboardingSession | undefined {
  const session = getSession(id);
  if (!session) return undefined;
  const now = new Date().toISOString();
  const rotated: OnboardingSession = {
    ...session,
    id: newSessionId(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
    revokedAt: null,
    updatedAt: now,
  };
  session.revokedAt = now;
  mirrorSession(session);
  retireSession(session);
  sessions.delete(id);
  sessions.set(rotated.id, rotated);
  mirrorSession(rotated);
  return rotated;
}

/**
 * Session 6 additive export: list every stored onboarding session.
 * The staff console (VII.1) builds its queues from real stored
 * state; it needs to see all sessions, not only one by id. No other
 * behaviour changes.
 */
export function listSessions(): OnboardingSession[] {
  return [...sessions.values()];
}

/**
 * Erasure (Forced Phase 1 (a)): delete every session for one
 * consumer, in memory and in Postgres. The typed mirror rows
 * carry consumer_id as the consumer uuid; the whole-record
 * snapshots carry it as the app id, so both are deleted. The
 * activity-log rows for the consumer are NOT deleted here — the
 * hash-chained log is the tamper-evident trail, and the erasure
 * itself is recorded there as a tombstone (see
 * lib/privacy/erasure.ts). Returns the number of sessions
 * deleted.
 */
export function deleteSessionsForConsumer(consumerId: string): number {
  const doomed = [...sessions.values()].filter((s) => s.consumerId === consumerId);
  for (const session of doomed) sessions.delete(session.id);
  if (doomed.length === 0) return 0;
  const uuid = consumerUuid(consumerId);
  // consumerUuid is null only for an empty id; the uuid-keyed
  // tables hold no row for one, so skip them then.
  if (uuid !== null) {
    for (const table of [
      "onboarding_sessions",
      "onboarding_profiles",
      "onboarding_flags",
      "case_manager_tasks",
      "onboarding_responses",
      "first_look_cards",
    ]) {
      mirrorDelete(table, "consumer_id", uuid);
    }
  }
  mirrorDelete("record_snapshots", "consumer_id", consumerId);
  return doomed.length;
}

/**
 * Session 6 additive export: update one case-manager task's status.
 * A task leaves the queue only through a staff release (test 31);
 * the staff console calls this after the release is logged.
 */
export function updateCaseManagerTask(
  sessionId: string,
  taskId: string,
  patch: Partial<Pick<CaseManagerTask, "status">>,
): CaseManagerTask {
  const session = sessions.get(sessionId);
  if (!session) throw new Error(`No onboarding session ${sessionId}.`);
  const task = session.caseManagerTasks.find((t) => t.id === taskId);
  if (!task) throw new Error(`No case-manager task ${taskId}.`);
  Object.assign(task, patch);
  session.updatedAt = new Date().toISOString();
  mirrorSession(session);
  return task;
}

/**
 * Cache a rendered step output. Back navigation re-renders from this
 * cache and does NOT call the model again unless the answer changed
 * (II.2). The cache key is the step id; saveResponse records whether
 * the answer changed, and the route only re-renders on a change.
 * The render is held independent of the answer record: the step
 * being read has no record yet, so a modelRefresh cached only on
 * the record would be returned for the visible swap-in but never
 * stored, and back navigation would read the static render.
 */
export function setRendered(session: OnboardingSession, stepId: string, output: StepRenderOutput): void {
  if (!session.renders) session.renders = {};
  session.renders[stepId] = output;
  const record = session.responses[stepId];
  if (record) record.rendered = output;
  mirrorSession(session);
}

export function getRendered(session: OnboardingSession, stepId: string): StepRenderOutput | undefined {
  return session.renders?.[stepId] ?? session.responses[stepId]?.rendered;
}

/** For tests: clear the local-only store between cases. */
export function __clearStoreForTests(): void {
  sessions.clear();
  retiredByConsumer.clear();
}

export interface SaveResult {
  /** True when the stored answer for this step changed (re-render needed). */
  answerChanged: boolean;
  /** True when a new case-manager task was created by this save. */
  caseManagerTaskCreated: boolean;
}

/**
 * Save one step's answer. A skipped step still creates the session row
 * and opens Stage A2 (II.6); missing profile fields stay "unknown".
 */
export function saveResponse(
  session: OnboardingSession,
  answer: StepAnswer,
  profile: CapturedProfile,
  flags: OnboardingFlags,
  taskDetail?: string,
): SaveResult {
  const previous = session.responses[answer.stepId];
  const answerChanged =
    !previous ||
    previous.text !== answer.text ||
    previous.quickReplies.join("|") !== answer.quickReplies.join("|") ||
    previous.skipped !== answer.skipped;
  session.responses[answer.stepId] = {
    ...answer,
    renderedAt: new Date().toISOString(),
    modelCalls: session.modelCallsAttempted,
  };
  session.profile = profile;
  // A "yes" on the identity-theft screening question is the
  // consumer's own answer: per-answer flag re-detection never
  // clears it.
  session.flags = session.contact.identityTheft === "yes" ? { ...flags, identity_theft: true } : flags;
  if (answer.skipped && !session.skippedSteps.includes(answer.stepId as StepId)) {
    session.skippedSteps.push(answer.stepId as StepId);
  }
  let caseManagerTaskCreated = false;
  if (flags.needs_human && !session.caseManagerTasks.some((t) => t.raisedAtStep === (answer.stepId as StepId))) {
    session.caseManagerTasks.push({
      id: `task_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      sessionId: session.id,
      reason: "needs_human flag raised during onboarding",
      raisedAtStep: answer.stepId as StepId,
      detail: taskDetail ?? "",
      createdAt: new Date().toISOString(),
      status: "open",
    });
    caseManagerTaskCreated = true;
  }
  session.updatedAt = new Date().toISOString();
  mirrorSession(session);
  return { answerChanged, caseManagerTaskCreated };
}
