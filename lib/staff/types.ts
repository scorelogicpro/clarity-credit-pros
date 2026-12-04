/**
 * Staff console types — Master Prompt Part VII, I.7.
 *
 * The console works ONLY on real stored state from Sessions 0–5. It
 * never invents a consumer, a case, or a status. Staff see masked
 * identifiers by default (I.7); unmasking is a logged, role-restricted
 * action. Every staff action is audit-logged with the actor named.
 *
 * Session 6 builds review queues, release controls, side-by-side
 * review, compliance view, and administration. It does NOT build
 * Session 7 verification.
 */

import type { Role } from "@/lib/foundation/permissions";

/** Staff roles that may open the console (I.7). Consumers and the AI
 *  agent role have no staff-console access. */
export const STAFF_ROLES = ["case_manager", "compliance_reviewer", "administrator"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export function isStaffRole(role: Role): role is StaffRole {
  return (STAFF_ROLES as readonly string[]).includes(role);
}

export interface StaffMember {
  id: string;
  name: string;
  role: StaffRole;
  /** Email of a real staff account; absent on the four synthetic
   *  test identities, which have no login. */
  email?: string;
  /** True for the four synthetic test identities in the console
   *  picker (STAFF_MEMBERS) — they can never sign in. False for a
   *  real staff account (lib/staff/accounts.ts). */
  synthetic: boolean;
}

/** VII.1 — one prioritized work list per role. */
export type ReviewQueueKind =
  | "needs_human"
  | "review_before_release"
  | "red_flags"
  | "responses_to_audit"
  | "escalation_ready"
  | "freeze_manual_actions"
  | "stuck_consumers";

export const REVIEW_QUEUE_KINDS: ReviewQueueKind[] = [
  "needs_human",
  "review_before_release",
  "red_flags",
  "responses_to_audit",
  "escalation_ready",
  "freeze_manual_actions",
  "stuck_consumers",
];

export const REVIEW_QUEUE_LABELS: Record<ReviewQueueKind, string> = {
  needs_human: "Needs human",
  review_before_release: "Review before release",
  red_flags: "Red flags",
  responses_to_audit: "Responses to audit",
  escalation_ready: "Escalation-ready",
  freeze_manual_actions: "Freeze manual actions",
  stuck_consumers: "Stuck consumers",
};

/** One row in a review queue (VII.1). Age and the service-level timer
 *  are computed from the stored record's timestamp, never invented. */
export interface ReviewQueueItem {
  id: string;
  queue: ReviewQueueKind;
  consumerId: string;
  /** What the item is, e.g. "finding:F-…", "document:doc-…",
   *  "task:task-…", "response:audit-…", "freeze:req-…". */
  itemKey: string;
  itemType: "finding" | "document" | "task" | "response" | "freeze_request" | "consumer";
  title: string;
  /** The triggering text (VII.1 Needs human) or the reason the item
   *  is in the queue. */
  detail: string;
  /** §12 ladder step proposed for an escalation-ready row (S6-05),
   *  computed from the tracking row + response history when no
   *  stored escalation names one. Absent on other queues. */
  escalationStep?: import("@/lib/documents/types").EscalationStep;
  /** Gate the consumer is stuck behind, for stuck_consumers rows. */
  gate?: string;
  createdAt: string;
  /** Hours since the record was created. */
  ageHours: number;
  /** Service-level deadline (createdAt + queue SLA), ISO timestamp. */
  slaDueAt: string;
  /** True when now is past slaDueAt. */
  slaBreached: boolean;
  consumerGoal: string;
  consumerDeadline: string;
  assignedReviewerId: string | null;
}

/** VII.2 decision. A release is logged with the reviewer's ID (test
 *  31); a rejection carries a required reason and returns the
 *  document to drafting (test 32). */
export type ReviewDecisionKind = "released" | "rejected" | "held" | "correction_recorded";

export interface ReviewDecision {
  id: string;
  itemKey: string;
  itemType: ReviewQueueItem["itemType"];
  consumerId: string;
  decision: ReviewDecisionKind;
  reviewerId: string;
  reviewerName: string;
  /** Required for rejections (test 32); optional otherwise. */
  reason: string | null;
  /** Document version the decision applies to, where the item is a
   *  document. A release covers only that version: a re-drafted
   *  document needs a fresh release. */
  documentVersion: number | null;
  createdAt: string;
}

/** Review state of one document in the console. */
export type DocumentReviewState = "awaiting_review" | "released" | "in_drafting" | "held";

export interface DocumentReviewRecord {
  documentId: string;
  state: DocumentReviewState;
  /** Reviewer who last returned it to drafting, if any. */
  returnedById: string | null;
  /** Reviewer who last recorded a correction on it, if any. Used by
   *  the two-person release rule (VII.6). */
  correctedById: string | null;
  reason: string | null;
  updatedAt: string;
}

/** ADDITIONAL LEGAL REVIEW REQUIRED outcome (test 31). Recorded by a
 *  reviewer; it blocks the item from leaving the platform until a
 *  compliance reviewer releases it. */
export interface LegalReviewOutcome {
  itemKey: string;
  consumerId: string;
  recordedById: string;
  reason: string;
  recordedAt: string;
  /** Release that clears the outcome, once logged. */
  clearedByDecisionId: string | null;
}

/** One statement in a letter beside its source (VII.2, test 32). */
export interface ReviewStatementSource {
  /** Stored exhibit label, e.g. "Experian — AC-… — 6.2 — Exhibit #1 — p.1". */
  exhibit: string | null;
  bureau: string | null;
  /** Page of the consumer's report the value was extracted from. */
  pageNumber: number | null;
  reportedValue: string | null;
  /** Consumer-confirmed fact, with its timestamp, where one exists. */
  confirmedFact: string | null;
  confirmedAt: string | null;
  /** Legal authority row, with its verification date, where cited. */
  authorityId: string | null;
  authorityCitation: string | null;
  authorityVerificationDate: string | null;
}

export interface ReviewStatement {
  kind: "reported_value" | "conflict" | "remedy" | "authority" | "confirmation";
  text: string;
  findingId: string | null;
  source: ReviewStatementSource;
}

export interface ReviewScreen {
  documentId: string;
  documentVersion: number;
  letter: string;
  title: string;
  recipientName: string;
  consumerId: string;
  readiness: string;
  gatePassed: boolean;
  gateFailures: string[];
  reviewState: DocumentReviewState;
  statements: ReviewStatement[];
  /** Body lines of the letter, in order, for the left-hand side. */
  bodyLines: string[];
  /** S6-10: per body line, the indexes of the statements that state
   *  the finding the line is about (the statement under the
   *  cursor). A line that states no finding maps to []. */
  lineStatementMap: number[][];
}

/** One consumer on one screen (VII.3). Identifiers masked by
 *  default; full identifiers are never stored outside the vault. */
export interface CaseView {
  consumerId: string;
  legalName: string;
  /** Masked: •••-••-1234. */
  ssnLastFourMasked: string;
  goal: string;
  targetTimeline: string;
  trackAStage: string;
  trackBStage: string;
  /** S6-16: per-card findings with field, reported value, class,
   *  and exhibit reference — the forensic record expanded. */
  accountCards: {
    id: string;
    title: string;
    group: string;
    findingCount: number;
    findings: { findingId: string; field: string; reportedValue: string; class: string; exhibit: string }[];
  }[];
  /** S6-17: progress notes (with timestamps) per tracking row. */
  trackingRows: {
    findingId: string;
    status: string;
    responseDeadline: string | null;
    trackingNumber: string | null;
    progressNotes: { date: string; note: string }[];
  }[];
  documents: { id: string; letter: string; title: string; version: number; readiness: string; reviewState: DocumentReviewState }[];
  /** S6-19: the stored receipt where one exists, per mailing. */
  mailings: {
    documentId: string;
    trackingNumber: string | null;
    mailDate: string | null;
    receipt: { kind: "provider" | "manual"; trackingNumber: string | null; mailDate: string; providerJobId: string | null; recordedAt: string; detail: string } | null;
  }[];
  freezes: { agencyId: string; status: string; evidence: string | null }[];
  /** S6-21: mailing authorizations plus freeze-submission (and any
   *  other recorded) authorization rows. */
  consentRecords: { scope: string; destination: string | null; documentIds: string[]; recordedAt: string; authorizationId?: string | null }[];
  notifications: { id: string; event: string; createdAt: string }[];
  /** S6-22: the consumer↔staff message thread. */
  messageThread: { id: string; sender: "consumer" | "staff"; staffId: string | null; body: string; createdAt: string }[];
  activityCount: number;
  /** S6-23: the activity log entries themselves (documents + freeze
   *  + staff actions, timestamped, hash-chained where applicable),
   *  in addition to the count. */
  activityLog: { id: string; actor: string; action: string; sourceRecord: string; targetRecord: string; detail: string; createdAt: string; hash: string }[];
  /** Full identifiers are vault-only (I.7); there is nothing to
   *  unmask from the local store. */
  fullIdentifiersAvailable: false;
}

/** S6-24: the consumer's Command Center, rendered read-only for
 *  staff (VII.3 "view the consumer's screen read-only"). The
 *  dashboard is the consumer's own rendering (Tier 6 grouped cards
 *  + counts); no action is enabled from it. */
export interface ConsumerScreenView {
  consumerId: string;
  readOnly: true;
  actionsEnabled: false;
  note: string;
  dashboard: import("@/lib/command-center/types").DashboardSnapshot | null;
}

/** VII.4 compliance view. Every figure is computed from stored
 *  records; a checkpoint with no stored record says so plainly. */
export interface GateFailureBucket {
  week: string;
  type: string;
  count: number;
}

export interface ComplianceView {
  gateFailuresByType: GateFailureBucket[];
  retiredClaimsHits: { documentId: string; hit: string; recordedAt: string }[];
  /** S6-26: the § 1022.43 check outcome with the check record —
   *  applicable / not applicable / credit-repair-organization
   *  exception + date — not only the check id. */
  furnisherChecks: {
    documentId: string | null;
    furnisherCheckId: string | null;
    letter: string | null;
    findingId: string;
    furnisherName: string;
    outcome: "applicable" | "not_applicable" | "cro_exception";
    exceptionApplies: string | null;
    recordedAt: string;
  }[];
  croaCheckpoints: { consumerId: string; checkpoint: string; status: "recorded" | "not_recorded"; detail: string }[];
  consentDefects: { kind: string; ref: string; detail: string }[];
  notificationLog: { id: string; consumerId: string; event: string; consentBasis: string; createdAt: string }[];
  exportAvailable: true;
}

/** VII.5 administration. */
export interface AdminView {
  authorities: { id: string; citation: string; verified: boolean; verificationDate: string | null }[];
  /** S6-32: verification history per agency (date, source,
   *  verifier, outcome) — empty where no event is recorded. */
  agencies: { id: string; name: string; unverifiedFields: string[]; reVerificationDue: string; verificationHistory: { date: string; source: string; verifierId: string; outcome: string; fields: string[] }[] }[];
  /** S6-33: stored, admin-editable walkthrough steps with a
   *  recorded last-verified date per step. */
  walkthroughSteps: { step: string; lastVerified: string | null; title: string; body: string; verified: boolean; verificationSource: string }[];
  /** S6-34: bureau + furnisher addresses, each with source and
   *  verification date — not derived from documents alone. */
  recipientAddresses: { name: string; address: string; kind: "bureau" | "furnisher"; source: string; verificationDate: string | null; sourceDocumentId?: string | null }[];
  /** S6-35: real template text per event kind, VI.7-validated. */
  notificationTemplates: { eventKind: string; body: string; preview: string; valid: boolean; failures: string[] }[];
  fixtureRunAvailable: true;
  roles: { role: string; consoleAccess: boolean; capabilities: string[] }[];
}
