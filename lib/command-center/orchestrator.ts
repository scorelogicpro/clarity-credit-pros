/**
 * Orchestrator — Master Prompt Part I (I.5, I.8, I.11), Part VI.5
 * (Next Best Action), Part III §12.
 *
 * The Command Center leads with exactly one primary action. The
 * orchestrator picks the first open item in the VI.5 priority order:
 *
 * 1. A case-team request or a red-flag notice requiring attention.
 * 2. A response or letter received in the mail to upload.
 * 3. A package ready to sign and send (VI.6).
 * 4. Confirmation cards waiting (VI.4).
 * 5. A freeze step requiring the consumer: identity verification, a
 *    portal step, an approval.
 * 6. Identity documents missing.
 * 7. Credit reports missing.
 * 8. A consent or approval awaiting a decision.
 * 9. Nothing required: "You're up to date. Next date: [computed date]
 *    — [what happens then]."
 *
 * Each action shows what to do, how long it takes, and why it matters,
 * in one sentence each. Completing it replaces it with the next.
 * Everything else on the screen is secondary. State 9 is a real state,
 * shown plainly; never invent a task to keep the consumer busy.
 *
 * Every count in the dashboard is a query against stored records. No
 * placeholder numbers, no estimated totals. Status values use exactly
 * the §12 tracking vocabulary. Next dates are computed from stored
 * receipt/mailing dates in code, never invented.
 *
 * Goal ordering (I.9, F-S5-09): the VI.5 fixed state order 1–9
 * governs — the goal never promotes an item to a higher state. The
 * goal orders items WITHIN a state only: when several items share a
 * state, the one whose finding does the most damage to the stated
 * goal (per `disputeStrategyOrder`, I.9) is surfaced first. Items
 * with no goal signal (freeze steps, unlinked approvals) keep their
 * stored order. The mapping from a finding to a goal problem type
 * (`problemTypeOfFinding`) is a ranking heuristic only — it never
 * creates, changes, or classifies a finding.
 */

import type { AuditRun, Finding } from "@/lib/audit/types";
import { examinedItemsCount } from "@/lib/audit/types";
import type { AccountCard } from "@/lib/audit/types";
import type { ConfirmationSet, DisputeDocument, ResponseAudit, TrackingLog } from "@/lib/documents/types";
import { computeFreezeDashboard, type AgencyDashboardRow } from "@/lib/freeze/dashboard";
import type { FreezeComplaint, FreezeConfirmation, FreezeFollowup, FreezeLift, FreezeRequest, FraudAlert, IdentityProtectionMode, TrackBOffer } from "@/lib/freeze/types";
import type { OnboardingSession } from "@/lib/onboarding/store";
import { disputeStrategyOrder } from "@/lib/onboarding/handoffs";
import type { ProblemType } from "@/lib/onboarding/profile";
import { uploadProgress } from "@/lib/onboarding/upload";
import { listMailReceived } from "./store";
import type {
  ActivityItem,
  DashboardSnapshot,
  EnforcementSummary,
  NextAction,
  ProtectionSummary,
} from "./types";

export interface OrchestratorInput {
  consumerId: string;
  /** Latest onboarding session, or null when onboarding never started. */
  session: OnboardingSession | null;
  /** Audit runs for this consumer, newest last. */
  audits: AuditRun[];
  confirmationSets: ConfirmationSet[];
  documents: DisputeDocument[];
  trackingLogs: TrackingLog[];
  responseAudits: ResponseAudit[];
  /** Freeze state, already assembled from the freeze store. */
  freezeRows: AgencyDashboardRow[];
  freezeRequests: FreezeRequest[];
  freezeConfirmations: FreezeConfirmation[];
  freezeFollowups: FreezeFollowup[];
  fraudAlerts: FraudAlert[];
  identityProtectionModes: IdentityProtectionMode[];
  /** Regulatory complaint drafts awaiting the consumer's approval
   *  (VI.5 state 8, F-S5-12). */
  freezeComplaints: FreezeComplaint[];
  /** Lifts/removals recorded as "requested" (VI.5 state 8, F-S5-12).
   *  A lift always carries its approval at creation (requestLift
   *  requires approvedAt), so a "requested" lift is not awaiting a
   *  consumer approval decision — it is awaiting the agency's
   *  confirmation evidence, which the consumer records. It is
   *  surfaced here as the pending lift step, never as an approval. */
  freezeLifts: FreezeLift[];
  /** Track B / disclosure offers awaiting accept/decline (VI.5 state
   *  8, F-S5-12). The offer IS the disclosure-retrieval decision
   *  (I.9: "offer Track B and disclosure retrieval (Module 5). Offer
   *  only; the consumer chooses") — no separate pending-disclosure
   *  record exists, so a pending offer is the surfaced item. */
  trackBOffers: TrackBOffer[];
  /** "Today" for deadline arithmetic (defaults to the real date). */
  now?: Date;
}

function daysBetween(from: Date, toIso: string): number {
  const to = new Date(`${toIso}T00:00:00Z`);
  return Math.ceil((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));
}

function latestAudit(input: OrchestratorInput): AuditRun | null {
  return input.audits.length > 0 ? input.audits[input.audits.length - 1] : null;
}

function reportsReceived(input: OrchestratorInput): number {
  const run = latestAudit(input);
  const fromRun = run ? run.bureausReceived.length : 0;
  const fromSlots = input.session ? uploadProgress(input.session).uploaded : 0;
  return Math.max(fromRun, fromSlots);
}

function readyPackages(input: OrchestratorInput): DisputeDocument[] {
  return input.documents.filter((d) => d.readiness === "MAIL-READY" && !d.signature);
}

/**
 * Map a finding to the onboarding goal problem type it most affects,
 * or null when no goal signal can be read from it. Ranking heuristic
 * only (F-S5-09): §6.1 is personal-information / mixed-file
 * ("not_mine"), §6.5 is inquiries, §6.6 is public records; account
 * sections are read by keyword (collection, charge-off, late
 * payment). Never creates, changes, or classifies a finding.
 */
export function problemTypeOfFinding(finding: Finding): ProblemType | null {
  if (finding.section === "6.1") return "not_mine";
  if (finding.section === "6.5") return "inquiries";
  if (finding.section === "6.6") return "public_records";
  const haystack = `${finding.fieldName} ${finding.detail} ${finding.reportedValue}`.toLowerCase();
  if (haystack.includes("collection")) return "collections";
  if (haystack.includes("charge-off") || haystack.includes("charged off")) return "charge_offs";
  if (
    haystack.includes("late") ||
    haystack.includes("delinquen") ||
    haystack.includes("payment history") ||
    haystack.includes("past due")
  ) {
    return "late_payments";
  }
  return null;
}

/** The goal's impact order (I.9), or null when no goal is recorded. */
export function goalImpactOrder(input: OrchestratorInput): ProblemType[] | null {
  const profile = input.session?.profile;
  if (!profile || profile.goal_category === "unknown") return null;
  return disputeStrategyOrder(profile).orderedProblemTypes;
}

/**
 * Rank of a finding's problem type in the goal's impact order:
 * lower is more damaging to the stated goal. Unranked findings
 * (null problem type, or a type the goal order does not list) sort
 * last and keep their relative order (stable sort).
 */
export function goalRank(input: OrchestratorInput, finding: Finding | undefined): number {
  const order = goalImpactOrder(input);
  if (!order || !finding) return Number.POSITIVE_INFINITY;
  const type = problemTypeOfFinding(finding);
  if (!type) return Number.POSITIVE_INFINITY;
  const index = order.indexOf(type);
  return index === -1 ? Number.POSITIVE_INFINITY : index;
}

/** Stable sort of candidates by goal rank (F-S5-09). */
function sortByGoal<T>(input: OrchestratorInput, items: T[], findingOf: (item: T) => Finding | undefined): T[] {
  return items
    .map((item, index) => ({ item, index, rank: goalRank(input, findingOf(item)) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.item);
}

/** A mail-received marker is open until a response is recorded for
 *  the consumer after the marker was created (a tracking progress
 *  note dated on or after the marker, mentioning a response), or the
 *  consumer resolves it on the Command Center. */
export function openMailMarkers(input: OrchestratorInput): { id: string; bureau: string | null; description: string }[] {
  const markers = listMailReceived(input.consumerId);
  return markers.filter((m) => {
    if (m.resolvedAt) return false;
    const markerDate = m.createdAt.slice(0, 10);
    for (const log of input.trackingLogs) {
      for (const row of log.rows) {
        if (m.bureau && row.bureau !== m.bureau) continue;
        for (const note of row.progressNotes) {
          if (note.date >= markerDate && /response received/i.test(note.note)) return false;
        }
      }
    }
    return true;
  });
}

/** The next computed date across open tracking rows, freeze follow-ups,
 *  and fraud-alert expiries — and what happens then. */
export function nextComputedDate(input: OrchestratorInput): { date: string; label: string } | null {
  const now = input.now ?? new Date();
  const candidates: { date: string; label: string }[] = [];
  for (const log of input.trackingLogs) {
    for (const row of log.rows) {
      if (!row.responseDeadline) continue;
      if (row.status === "Corrected-Deleted") continue;
      if (daysBetween(now, row.responseDeadline) < 0) continue;
      candidates.push({
        date: row.responseDeadline,
        label: `the response window ends for your dispute to ${row.bureau}`,
      });
    }
  }
  for (const followup of input.freezeFollowups) {
    if (!followup.dueAt) continue;
    const due = followup.dueAt.slice(0, 10);
    if (daysBetween(now, due) < 0) continue;
    candidates.push({ date: due, label: "a freeze follow-up is due" });
  }
  for (const alert of input.fraudAlerts) {
    const expiry = alert.expiresAt.slice(0, 10);
    if (daysBetween(now, expiry) < 0) continue;
    candidates.push({ date: expiry, label: "your fraud alert expires" });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.date.localeCompare(b.date));
  return candidates[0];
}

/** Select the single primary action, per the VI.5 priority order. */
export function selectNextAction(input: OrchestratorInput): NextAction {
  // S2-28: the old fire-and-forget model call was removed here.
  // The deterministic orchestrator is the audited path; a one-line
  // summary call cannot review anything.
  const now = input.now ?? new Date();
  const session = input.session;

  // 1 — case-team request or red-flag notice.
  const openTasks = session?.caseManagerTasks.filter((t) => t.status === "open") ?? [];
  const redFlag =
    session !== null &&
    (session.flags.needs_human || session.flags.active_lawsuit || session.flags.bankruptcy);
  if (openTasks.length > 0 || redFlag) {
    const task = openTasks[0];
    return {
      state: 1,
      title: "Your case team needs your attention",
      whatToDo: task
        ? `Review the case team request: ${task.reason}.`
        : "Review the red flag on your file with your case team.",
      howLong: "This takes about 2 minutes.",
      whyItMatters: "It may affect what we can dispute or freeze for you.",
      href: "/command-center",
      label: "Review the request",
      nextDate: null,
      nextDateLabel: null,
    };
  }

  // 2 — a response or letter received in the mail, to upload.
  const mail = openMailMarkers(input);
  if (mail.length > 0) {
    const marker = mail[0];
    return {
      state: 2,
      title: "You have mail to upload",
      whatToDo: `Upload the ${marker.bureau ? `${marker.bureau} ` : ""}response or letter you received${marker.description ? ` (${marker.description})` : ""}.`,
      howLong: "This takes about 2 minutes.",
      whyItMatters: "A response is only acted on once it is read against the original dispute.",
      href: "/documents",
      label: "Upload the response",
      nextDate: null,
      nextDateLabel: null,
    };
  }

  // 3 — a package ready to sign and send. When several packages are
  // ready, the goal orders them within the state (F-S5-09): the
  // package whose findings do the most damage to the stated goal
  // goes first. The VI.5 state order itself never changes.
  const run = latestAudit(input);
  const findingById = new Map((run?.findings ?? []).map((f) => [f.id, f]));
  const ready = sortByGoal(input, readyPackages(input), (doc) => {
    let best: Finding | undefined;
    for (const id of doc.findingIds) {
      const finding = findingById.get(id);
      if (finding && (best === undefined || goalRank(input, finding) < goalRank(input, best))) best = finding;
    }
    return best;
  });
  if (ready.length > 0) {
    const doc = ready[0];
    return {
      state: 3,
      title: `Sign and send your dispute to ${doc.recipientName}`,
      whatToDo: `Review the ${doc.findingIds.length}-item letter to ${doc.recipientName}, sign it, and send it by certified mail.`,
      howLong: "This takes about 5 minutes.",
      whyItMatters: "The dispute only starts once it is signed and mailed.",
      href: "/documents",
      label: "Review and sign",
      nextDate: null,
      nextDateLabel: null,
    };
  }

  // 4 — confirmation cards waiting. The goal orders the waiting
  // cards within the state (F-S5-09): the card whose finding most
  // affects the stated goal is named first. The count is unchanged.
  const waitingSets = input.confirmationSets;
  const waitingCards = waitingSets.flatMap((set) => set.cards.filter((c) => c.answer === null));
  const waiting = waitingCards.length;
  if (waiting > 0) {
    const orderedCards = sortByGoal(input, waitingCards, (card) => findingById.get(card.findingId));
    const first = orderedCards[0];
    const firstAccount = first?.accountPermanentId
      ? run?.accounts.find((a) => a.permanentId === first.accountPermanentId)
      : undefined;
    return {
      state: 4,
      title: `${waiting} quick question${waiting === 1 ? "" : "s"} before we prepare your letters`,
      whatToDo: firstAccount
        ? `Answer ${waiting} confirmation question${waiting === 1 ? "" : "s"} about what your reports show, starting with ${firstAccount.creditor}.`
        : `Answer ${waiting} confirmation question${waiting === 1 ? "" : "s"} about what your reports show.`,
      howLong: "This takes about 1 minute.",
      whyItMatters: "Nothing is alleged that you have not confirmed or your report does not show.",
      href: "/documents",
      label: "Answer the questions",
      nextDate: null,
      nextDateLabel: null,
    };
  }

  // 5 — a freeze step requiring the consumer (VI.5 verbatim:
  // identity verification, a portal step, an approval). A freeze
  // approval IS state 5 (F-S5-10): a generated request awaiting the
  // consumer's approval (AWAITING_CONSUMER_APPROVAL or
  // REQUEST_DRAFTED) is the "an approval" half of state 5, not
  // state 8. State 8 is the non-freeze consents bucket. The "portal
  // step" half cannot occur yet — no verified portals exist (F-S5-11,
  // bucket (b)) — so state 5 fires on manual-action requests, due
  // follow-ups, and freeze approvals.
  const freezeNeedsConsumer = input.freezeRequests.filter(
    (r) => r.status === "MANUAL_ACTION_REQUIRED",
  );
  const freezeApprovals = input.freezeRequests.filter(
    (r) => r.status === "AWAITING_CONSUMER_APPROVAL" || r.status === "REQUEST_DRAFTED",
  );
  const followupsDue = input.freezeFollowups.filter((f) => {
    const due = f.dueAt ? daysBetween(now, f.dueAt.slice(0, 10)) : null;
    return due !== null && due <= 0;
  });
  if (freezeNeedsConsumer.length > 0 || freezeApprovals.length > 0 || followupsDue.length > 0) {
    const request = freezeNeedsConsumer[0] ?? freezeApprovals[0];
    const isApproval = !freezeNeedsConsumer[0] && freezeApprovals.length > 0;
    return {
      state: 5,
      title: isApproval ? "A freeze approval is waiting for your decision" : "A freeze step needs you",
      whatToDo: isApproval
        ? `Decide whether to approve submitting the freeze request to ${freezeApprovals[0].agencyId}.`
        : request
          ? `Complete the manual step for your freeze request (${request.agencyId}).`
          : "Complete the freeze follow-up that is due.",
      howLong: isApproval ? "This takes about 1 minute." : "This takes about 5 minutes.",
      whyItMatters: isApproval
        ? "Nothing is submitted without your recorded approval."
        : "A freeze is only in place once the agency confirms it, and some steps only you can do.",
      href: "/freeze",
      label: isApproval ? "Review the approval" : "Complete the freeze step",
      nextDate: null,
      nextDateLabel: null,
    };
  }

  // 6 — identity documents missing. Readiness is read from ACTUAL
  // session uploads only (identityImages, recorded only after a
  // successful store). The legacy `documents_ready` self-report is
  // NOT consulted: the documents-step question that produced it was
  // removed 2026-11-20, and a pre-removal session whose owner once
  // clicked "ready" must not satisfy this state without ever
  // uploading (D-C1, P1-6). Such a session now fires state 6 until
  // the license and bill are actually uploaded. The `documents_ready`
  // field itself is untouched — the freeze I.9 handoff still reads
  // it as a prefill signal; only this state stops trusting it.
  const docsReady = new Set<string>();
  if (session?.identityImages.photoId) docsReady.add("photo_id");
  if (session?.identityImages.proofOfAddress) docsReady.add("proof_of_address");
  const missingIdentity = ["photo_id", "proof_of_address"].filter((k) => !docsReady.has(k));
  if (session !== null && missingIdentity.length > 0) {
    return {
      state: 6,
      title: "Your identity documents are missing",
      whatToDo: `Add your ${missingIdentity
        .map((k) => (k === "photo_id" ? "photo ID" : "proof of address (a recent utility bill or bank statement)"))
        .join(" and ")} so your letters can be mailed.`,
      howLong: "This takes about 2 minutes.",
      whyItMatters: "A letter without identity enclosures stays a draft and cannot be mailed.",
      href: "/onboarding",
      label: "Add my identity documents",
      nextDate: null,
      nextDateLabel: null,
    };
  }

  // 7 — credit reports missing.
  const received = reportsReceived(input);
  if (received < 3) {
    return {
      state: 7,
      title: `You have uploaded ${received} of 3 reports`,
      whatToDo: "Upload your remaining credit report(s) so we can compare all three bureaus.",
      howLong: "This takes about 10 minutes.",
      whyItMatters: "A one-bureau audit can only label findings as partial, and cross-bureau comparison cannot run.",
      href: "/onboarding",
      label: "Upload my reports",
      nextDate: null,
      nextDateLabel: null,
    };
  }

  // 8 — a consent or approval awaiting a decision (F-S5-12). After
  // the F-S5-10 move, freeze approvals are state 5, so state 8 is
  // the non-freeze consents bucket: a regulatory complaint draft
  // awaiting approval, a Track B / disclosure offer awaiting
  // accept/decline, and a lift/removal awaiting agency confirmation
  // evidence. Candidates are ordered by the goal within the state
  // (F-S5-09) where a finding link exists; unlinked candidates keep
  // their order.
  type State8Candidate = {
    kind: "complaint" | "track_b_offer" | "lift";
    title: string;
    whatToDo: string;
    label: string;
    finding: Finding | undefined;
  };
  const state8Candidates: State8Candidate[] = [];
  for (const complaint of input.freezeComplaints.filter((c) => c.status === "draft")) {
    state8Candidates.push({
      kind: "complaint",
      title: "A complaint draft is waiting for your approval",
      whatToDo: `Review the draft complaint to ${complaint.destination} about ${complaint.agencyId} and decide whether to approve it for submission.`,
      label: "Review the complaint",
      finding: undefined,
    });
  }
  for (const offer of input.trackBOffers.filter((o) => o.choice === "pending")) {
    state8Candidates.push({
      kind: "track_b_offer",
      title: "A Track B and disclosure offer is waiting for your decision",
      whatToDo:
        "Decide whether to accept Track B and disclosure retrieval for the account you said is not yours. Accepting offers the retrieval; it does not request anything yet.",
      label: "Review the offer",
      finding: findingById.get(offer.findingId),
    });
  }
  for (const lift of input.freezeLifts.filter((l) => l.status === "requested")) {
    state8Candidates.push({
      kind: "lift",
      title: `Your ${lift.kind === "temporary" ? "temporary lift" : "removal"} for ${lift.agencyId} is waiting on the agency`,
      whatToDo: `Record the agency's confirmation for your ${lift.kind === "temporary" ? "temporary lift" : "removal"} at ${lift.agencyId} when it arrives — the lift takes effect only with that evidence.`,
      label: "Review the lift",
      finding: undefined,
    });
  }
  const orderedState8 = sortByGoal(input, state8Candidates, (c) => c.finding);
  if (orderedState8.length > 0) {
    const first = orderedState8[0];
    return {
      state: 8,
      title: first.title,
      whatToDo: first.whatToDo,
      howLong: "This takes about 1 minute.",
      whyItMatters: "Nothing is submitted or changed without your recorded decision.",
      href: first.kind === "complaint" ? "/regulatory" : "/freeze",
      label: first.label,
      nextDate: null,
      nextDateLabel: null,
    };
  }

  // 9 — nothing required.
  const next = nextComputedDate(input);
  if (next) {
    return {
      state: 9,
      title: "You're up to date",
      whatToDo: `Nothing needs you right now. Your next date is ${next.date}.`,
      howLong: "No time needed.",
      whyItMatters: `On ${next.date}, ${next.label}.`,
      href: "/command-center",
      label: "You're up to date",
      nextDate: next.date,
      nextDateLabel: next.label,
    };
  }
  return {
    state: 9,
    title: "You're up to date",
    whatToDo: "Nothing needs you right now, and no dates are scheduled.",
    howLong: "No time needed.",
    whyItMatters: "We will notify you when something changes.",
    href: "/command-center",
    label: "You're up to date",
    nextDate: null,
    nextDateLabel: null,
  };
}

/** Enforcement summary (I.11) — counts from stored records only. */
export function buildEnforcementSummary(input: OrchestratorInput): EnforcementSummary {
  const now = input.now ?? new Date();
  const run = latestAudit(input);
  const findings = run?.findings ?? [];
  const findingsByClass: Record<string, number> = {};
  const findingsBySeverity: Record<string, number> = {};
  for (const f of findings) {
    findingsByClass[f.class] = (findingsByClass[f.class] ?? 0) + 1;
    findingsBySeverity[f.severity] = (findingsBySeverity[f.severity] ?? 0) + 1;
  }
  const rows = input.trackingLogs.flatMap((l) => l.rows);
  const openDeadlines = rows
    .filter((r) => r.responseDeadline && r.status !== "Corrected-Deleted")
    .map((r) => r.responseDeadline as string)
    .sort();
  const futureDeadlines = openDeadlines.filter((d) => daysBetween(now, d) >= 0);
  return {
    // One examined count, one definition, one source (chain fix
    // round 2): the stored executive summary's itemsExamined
    // (accounts + inquiries + public records). The old count read
    // run.items — per-FIELD extraction items, so every account
    // field counted and "Items examined: 4" could sit next to the
    // audit's "Accounts examined: 0" for the same read.
    itemsExamined: run ? examinedItemsCount(run.deliverables.executiveSummary) : 0,
    findingsByClass,
    findingsBySeverity,
    documentsReady: input.documents.filter((d) => d.readiness === "MAIL-READY").length,
    packagesMailed: input.documents.filter((d) => d.trackingNumber !== null).length,
    responsesReceived: input.responseAudits.length,
    correctedOrDeleted: rows.filter((r) => r.status === "Corrected-Deleted").length,
    pending: rows.filter((r) => r.status === "Dispute Sent" || r.status === "Still Pending").length,
    pastDeadline: rows.filter(
      (r) =>
        r.responseDeadline &&
        daysBetween(now, r.responseDeadline) < 0 &&
        (r.status === "Dispute Sent" || r.status === "Still Pending"),
    ).length,
    nextDeadline: futureDeadlines[0] ?? null,
    nextDeadlineDays: futureDeadlines[0] ? daysBetween(now, futureDeadlines[0]) : null,
    auditState: run ? (run.auditLabel === "full" ? "Full audit" : "Partial audit") : "Not started",
    reportsReceived: reportsReceived(input),
  };
}

/** Protection summary (I.11, Module 13) — counts from stored records. */
export function buildProtectionSummary(input: OrchestratorInput): ProtectionSummary {
  const counts = computeFreezeDashboard({ rows: input.freezeRows });
  const now = input.now ?? new Date();
  return {
    totalAgencies: counts.totalAgencies,
    initialSupportedSet: counts.initialSupportedSet,
    specialtyAgencies: counts.specialtyAgencies,
    bureauAgencies: counts.bureauAgencies,
    freezesConfirmed: counts.freezesConfirmed,
    requestsSubmitted: counts.requestsSubmitted,
    awaitingResponse: counts.awaitingResponse,
    manualActions: counts.manualActions,
    completionRate: counts.completionRate,
    eligibleAgencies: counts.eligibleAgencies,
    activeFraudAlerts: input.fraudAlerts.filter(
      (a) => new Date(a.expiresAt).getTime() > now.getTime(),
    ).length,
    identityProtectionModeOpen: input.identityProtectionModes.some((m) => m.status === "open"),
  };
}

/** Recent activity, newest first — from stored records only. */
export function buildActivityFeed(input: OrchestratorInput): ActivityItem[] {
  const items: ActivityItem[] = [];
  const session = input.session;
  if (session) {
    items.push({
      id: `activity-onboarding-${session.id}`,
      date: session.updatedAt.slice(0, 10),
      kind: "onboarding",
      text: session.completed
        ? "Onboarding completed."
        : `Onboarding in progress — step ${session.currentStep}.`,
      href: "/onboarding",
    });
  }
  for (const run of input.audits) {
    items.push({
      id: `activity-audit-${run.id}`,
      date: run.createdAt.slice(0, 10),
      kind: "audit",
      text: `Audit ${run.auditLabel === "full" ? "complete" : "partial"}: ${run.findings.length} finding${run.findings.length === 1 ? "" : "s"} across ${run.accounts.length} account${run.accounts.length === 1 ? "" : "s"}.`,
      href: "/audit",
    });
  }
  for (const set of input.confirmationSets) {
    const answered = set.cards.filter((c) => c.answer !== null).length;
    items.push({
      id: `activity-confirm-${set.id}`,
      date: set.updatedAt.slice(0, 10),
      kind: "confirmation",
      text: `Confirmation checklist: ${answered} of ${set.cards.length} answered.`,
      href: "/documents",
    });
  }
  for (const doc of input.documents) {
    items.push({
      id: `activity-doc-${doc.id}`,
      date: (doc.mailDate ?? doc.createdAt).slice(0, 10),
      kind: doc.trackingNumber ? "mailing" : "document",
      text: doc.trackingNumber
        ? `Dispute to ${doc.recipientName} mailed${doc.mailDate ? ` on ${doc.mailDate}` : ""}.`
        : `Dispute to ${doc.recipientName} drafted (${doc.readiness}).`,
      href: "/documents",
    });
  }
  for (const log of input.trackingLogs) {
    for (const row of log.rows) {
      for (const note of row.progressNotes.slice(-1)) {
        items.push({
          id: `activity-track-${row.findingId}-${note.date}`,
          date: note.date,
          kind: "response",
          text: `${row.accountName} (${row.bureau}): ${note.note}`,
          href: "/documents",
        });
      }
    }
  }
  for (const request of input.freezeRequests) {
    items.push({
      id: `activity-freeze-${request.id}`,
      date: request.updatedAt.slice(0, 10),
      kind: "freeze",
      text: `Freeze request for ${request.agencyId}: ${request.status}.`,
      href: "/freeze",
    });
  }
  for (const confirmation of input.freezeConfirmations) {
    items.push({
      id: `activity-freeze-confirm-${confirmation.id}`,
      date: confirmation.confirmedAt.slice(0, 10),
      kind: "freeze",
      text: `Freeze confirmed at ${confirmation.agencyId}, effective ${confirmation.evidence.effectiveDate ?? "the recorded date"}.`,
      href: "/freeze",
    });
  }
  for (const alert of input.fraudAlerts) {
    items.push({
      id: `activity-alert-${alert.id}`,
      date: alert.placedAt.slice(0, 10),
      kind: "alert",
      text: `Fraud alert placed (${alert.type}), expires ${alert.expiresAt.slice(0, 10)}.`,
      href: "/freeze",
    });
  }
  items.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  return items.slice(0, 10);
}

/** Full dashboard snapshot for one consumer. */
export function buildDashboard(input: OrchestratorInput): DashboardSnapshot {
  const run = latestAudit(input);
  const cards = { beingDisputed: 0, needsYourAnswer: 0, looksAccurate: 0 };
  if (run) {
    for (const card of run.cards) {
      if (card.group === "Being disputed") cards.beingDisputed += 1;
      else if (card.group === "Needs your answer") cards.needsYourAnswer += 1;
      else cards.looksAccurate += 1;
    }
  }
  const emptyNotes: string[] = [];
  if (!run) emptyNotes.push("No report uploaded yet — the audit has not run.");
  if (input.documents.length === 0) emptyNotes.push("No dispute documents yet — documents are drafted after confirmation.");
  if (input.freezeRequests.length === 0) emptyNotes.push("No freeze requests yet.");
  if (input.trackingLogs.length === 0) emptyNotes.push("No tracking log yet — tracking opens when the first document is drafted.");
  return {
    consumerId: input.consumerId,
    generatedAt: (input.now ?? new Date()).toISOString(),
    nextAction: selectNextAction(input),
    enforcement: buildEnforcementSummary(input),
    protection: buildProtectionSummary(input),
    cards,
    accountCards: run?.cards ?? [],
    activity: buildActivityFeed(input),
    emptyNotes,
  };
}
