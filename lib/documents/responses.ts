/**
 * Response audit & escalation — Master Prompt Part III §12; §11.3
 * documents F, J, K; exit test 10's escalation side.
 *
 * When a bureau, creditor, or collector responds: (1) compare the
 * response to the original dispute item by item; (2) list issues
 * addressed; (3) list issues unanswered; (4) compare against the
 * evidence supplied; (5) identify newly reported or changed
 * information, including any DOFD or status movement; (6) identify
 * remaining inaccuracies; (7) assess whether the investigation
 * duties appear satisfied — timeliness, written results, updated
 * report, treatment of the evidence, dispute notation, reinsertion
 * notice; (8) state next steps. Check for a frivolous/irrelevant
 * determination and whether its notice requirements were met.
 *
 * Escalation ladder: (1) CRA dispute · (2) § 1681i(a)(7)
 * verification-procedure request · (3) follow-up dispute with new
 * evidence · (4) CFPB complaint · (5) state AG complaint ·
 * (6) attorney referral. Attorney referral is flagged when the
 * record shows: reporting continued after documented notice and a
 * completed reinvestigation; reinsertion without notice; a missed
 * statutory deadline; an unblocked identity-theft item after a
 * complete § 1681c-2 submission; documented re-aging.
 */

import { createHash } from "crypto";
import type { Finding } from "@/lib/audit/types";
import type {
  BureauResponse,
  ConsumerProfile,
  DisputeDocument,
  Escalation,
  EscalationStep,
  ResponseAudit,
  TrackingLog,
  TrackingRow,
} from "./types";
import { DOCUMENT_TITLES } from "./types";

export interface AuditResponseInput {
  response: BureauResponse;
  findings: Finding[];
  trackingRow: TrackingRow;
  /** Was the response received by the computed deadline? */
  receivedByDeadline: boolean;
  /** Did the response include written results with an updated report? */
  writtenResultsWithReport: boolean;
  /** Did the response show the evidence was considered? */
  evidenceConsidered: boolean;
  /** Is the item still reported, unchanged, after the response? */
  stillReportedUnchanged: boolean;
  /** New or changed information in the response (DOFD/status moves).
   *  Optional: when omitted and `responseValues` is supplied, steps
   *  5–6 are COMPUTED from the response document compared against
   *  the stored findings (S3-13) instead of copied from the caller. */
  newlyReported?: string[];
  /** Inaccuracies that remain after the response. Optional — see
   *  newlyReported. */
  remainingInaccuracies?: string[];
  /** The response's updated report values, keyed by finding id:
   *  what the response says the item now reports. Compared against
   *  the stored findings to compute steps 5–6 (S3-13). */
  responseValues?: Record<string, { reportedValue?: string; status?: string; dofd?: string }>;
  /** Was the item previously deleted and now back? (FX-10) */
  previouslyDeleted: boolean;
  /** A complete § 1681c-2 submission was made for an identity-theft
   *  item and the item is still reported unblocked (S3-14). */
  identityTheftBlockSubmitted?: boolean;
}

/** §12 response audit steps 5–6, computed (S3-13): compare the
 *  response's updated report values against the stored findings.
 *  A DOFD or status movement is a newly reported change; a finding
 *  whose reported value is unchanged and still carries the defect
 *  is a remaining inaccuracy. Nothing here trusts the caller's
 *  words — only the two recorded values. */
export function computeResponseDiff(input: {
  findings: Finding[];
  responseValues: Record<string, { reportedValue?: string; status?: string; dofd?: string }>;
}): { newlyReported: string[]; remainingInaccuracies: string[] } {
  const newlyReported: string[] = [];
  const remainingInaccuracies: string[] = [];
  for (const finding of input.findings) {
    const updated = input.responseValues[finding.id];
    if (!updated) {
      // No updated value was supplied for this finding: the response
      // says nothing new about it, and the defect stands.
      remainingInaccuracies.push(`${finding.itemPermanentId}: ${finding.detail}`);
      continue;
    }
    const changes: string[] = [];
    if (typeof updated.reportedValue === "string" && updated.reportedValue !== finding.reportedValue) {
      changes.push(`reported value changed from "${finding.reportedValue}" to "${updated.reportedValue}"`);
    }
    if (typeof updated.dofd === "string") {
      const oldDofd = /(\d{4}-\d{2}-\d{2})/.exec(finding.reportedValue)?.[1] ?? null;
      if (oldDofd && updated.dofd !== oldDofd) {
        changes.push(`DOFD moved from ${oldDofd} to ${updated.dofd}${updated.dofd > oldDofd ? " (later — re-aging)" : ""}`);
      } else if (!oldDofd && finding.fieldName === "date_of_first_delinquency") {
        changes.push(`DOFD now reported as ${updated.dofd}`);
      }
    }
    if (typeof updated.status === "string") {
      const oldStatus = finding.fieldName === "status" ? finding.reportedValue : null;
      if (oldStatus && updated.status !== oldStatus) {
        changes.push(`status moved from "${oldStatus}" to "${updated.status}"`);
      }
    }
    if (changes.length > 0) {
      newlyReported.push(`${finding.itemPermanentId}: ${changes.join("; ")}`);
    }
    // The inaccuracy remains when the updated value still carries
    // the defect: the value is unchanged, or the response supplies
    // no value that resolves it.
    const valueNow = updated.reportedValue ?? finding.reportedValue;
    if (valueNow === finding.reportedValue && changes.length === 0) {
      remainingInaccuracies.push(`${finding.itemPermanentId}: ${finding.detail}`);
    } else if (typeof updated.reportedValue === "string" && updated.reportedValue === finding.reportedValue) {
      remainingInaccuracies.push(`${finding.itemPermanentId}: ${finding.detail}`);
    }
  }
  return { newlyReported, remainingInaccuracies };
}

/** §9 / §12 ladder step 3 repeat guard (S3-18): is a fresh dispute
 *  of this finding a repeat that restates an already-investigated
 *  allegation without new or relevant information? Returns the
 *  blocking reason, or null when a fresh dispute is justified. A
 *  CRA may treat a restated allegation as frivolous under
 *  § 1681i(a)(3). Justified when: the item was never disputed; new
 *  evidence is supplied for it; or the response audit lists it
 *  among the unaddressed issues (the §12 ladder step 3 follow-up). */
export function repeatDisputeBlocked(input: {
  findingId: string;
  trackingLog?: TrackingLog | null;
  newEvidence?: string | null;
  responseAudits?: ResponseAudit[];
}): string | null {
  const row = input.trackingLog?.rows.find((r) => r.findingId === input.findingId);
  if (!row || row.status === "Not Started") return null;
  if (input.newEvidence && input.newEvidence.trim().length > 0) return null;
  if ((input.responseAudits ?? []).some((a) => a.issuesUnanswered.includes(input.findingId))) return null;
  return `This item was already disputed (tracking status "${row.status}", dispute round ${row.disputeRound}) and no new or relevant information has been supplied for it. A repeat dispute restating the same allegation may be treated as frivolous under 15 U.S.C. § 1681i(a)(3). Supply new evidence, or identify the unaddressed issue from the response audit, to dispute it again.`;
}

export function auditResponse(input: AuditResponseInput): ResponseAudit {
  const { response, findings, trackingRow } = input;
  // S3-13: steps 5–6 are computed from the response document
  // compared against the stored findings when the caller supplies
  // response values; caller-supplied lists are used only when no
  // response document is given (the route still accepts them for
  // responses that arrive by mail with no updated report attached).
  const computed =
    input.newlyReported === undefined && input.remainingInaccuracies === undefined && input.responseValues
      ? computeResponseDiff({ findings, responseValues: input.responseValues })
      : null;
  const newlyReported = computed?.newlyReported ?? input.newlyReported ?? [];
  const remainingInaccuracies = computed?.remainingInaccuracies ?? input.remainingInaccuracies ?? [];
  const addressed: string[] = [];
  const unanswered: string[] = [];
  for (const finding of findings) {
    if (response.findingIds.includes(finding.id)) {
      if (response.type === "deleted" || response.type === "corrected") addressed.push(finding.id);
      else if (response.type === "verified") unanswered.push(finding.id);
      else unanswered.push(finding.id);
    }
  }
  // A "verified" response with no substance answers nothing (§12,
  // FX-07): the issues stay unanswered and Document J is proposed.
  const frivolousClaimed = response.type === "frivolous";
  const reinsertionDetected = input.previouslyDeleted && response.reinsertionClaimed;
  const dutiesSatisfied = {
    timeliness: input.receivedByDeadline,
    writtenResults: input.writtenResultsWithReport,
    updatedReport: response.updatedReportEnclosed,
    evidenceConsidered: input.evidenceConsidered,
    disputeNotation: response.type !== "verified" || input.evidenceConsidered,
    reinsertionNotice: !reinsertionDetected || response.reinsertionNoticeGiven === true,
  };
  const attorneyReferralFlag =
    reinsertionDetected ||
    (!input.receivedByDeadline && input.stillReportedUnchanged) ||
    (response.type === "verified" && input.stillReportedUnchanged && remainingInaccuracies.length > 0 && !input.receivedByDeadline) ||
    // S3-14: an unblocked identity-theft item after a complete
    // § 1681c-2 submission — a Block-remedy finding still reported
    // unchanged after the submission was made.
    (input.identityTheftBlockSubmitted === true &&
      findings.some((f) => f.remedy === "Block") &&
      input.stillReportedUnchanged) ||
    // S3-14: documented re-aging — a §6.3 DOFD finding on the
    // record, or a computed DOFD movement to a later date.
    findings.some((f) => f.section === "6.3" && f.fieldName === "date_of_first_delinquency" && /later|moved|re-?aging/i.test(f.detail)) ||
    newlyReported.some((n) => /DOFD moved.*later — re-aging/i.test(n));

  const nextSteps: string[] = [];
  const proposedDocuments: ("J" | "F" | "K")[] = [];
  if (response.type === "verified") {
    nextSteps.push("The bureau reported the item 'verified' without substantive response. Request the verification procedure under 15 U.S.C. § 1681i(a)(7).");
    proposedDocuments.push("J");
  }
  if (frivolousClaimed) {
    nextSteps.push(
      response.frivolousNoticeGiven
        ? "The dispute was deemed frivolous/irrelevant and notice was given. A follow-up dispute needs new or relevant information the bureau has not yet considered."
        : "The dispute was deemed frivolous/irrelevant, but the required notice was not given. The determination's notice requirements were not met — record that and follow up.",
    );
    proposedDocuments.push("J");
  }
  if (reinsertionDetected) {
    nextSteps.push("A previously deleted item has reappeared without the required reinsertion notice under 15 U.S.C. § 1681i(a)(5)(B). Flag for attorney referral and dispute the reinsertion.");
    proposedDocuments.push("F", "K");
  }
  if (response.type === "deleted" || response.type === "corrected") {
    nextSteps.push("The response states the item was deleted or corrected. Confirm from the updated report enclosed before closing the item — a status changes only from response evidence, never from time passing.");
  }
  if (!input.receivedByDeadline) {
    nextSteps.push("No written results arrived within the computed response period. The item is escalation-ready under §12.");
    proposedDocuments.push("F");
  }
  if (remainingInaccuracies.length > 0 && response.type !== "deleted") {
    nextSteps.push(`Remaining inaccuracies: ${remainingInaccuracies.join("; ")}`);
  }

  return {
    id: `resp-audit-${createHash("sha256").update(`${response.id}:${new Date().toISOString()}`).digest("hex").slice(0, 12)}`,
    responseId: response.id,
    issuesAddressed: addressed,
    issuesUnanswered: unanswered,
    evidenceCompared: `Compared the response against ${findings.length} disputed finding(s) for ${trackingRow.accountName}, ${trackingRow.accountLastFour ? `ending ${trackingRow.accountLastFour}` : "account number not printed on the report"} (${trackingRow.bureau}).`,
    newlyReported,
    remainingInaccuracies,
    dutiesSatisfied,
    frivolousDetermination: {
      claimed: frivolousClaimed,
      noticeRequirementsMet: frivolousClaimed ? response.frivolousNoticeGiven : null,
    },
    reinsertionDetected,
    attorneyReferralFlag,
    nextSteps,
    proposedDocuments: [...new Set(proposedDocuments)],
  };
}

/** A status changes to Corrected/Deleted only from response
 *  evidence: the response states deletion/correction AND an updated
 *  report is enclosed (FX-08). A bare claim without the report is
 *  not enough. */
export function outcomeFromResponse(response: BureauResponse): "Corrected-Deleted" | "Response Received" {
  if ((response.type === "deleted" || response.type === "corrected") && response.updatedReportEnclosed) {
    return "Corrected-Deleted";
  }
  return "Response Received";
}

/** Escalation ladder (§12): propose the next step for a finding.
 *  `identityTheftUnblocked` — an identity-theft item still
 *  reported after a complete § 1681c-2 submission — and
 *  `reagingDocumented` — a DOFD moved later on the record — are
 *  attorney-referral triggers (S3-14), computable from the stored
 *  findings and audits. */
export function proposeEscalation(input: {
  findingId: string;
  audit: ResponseAudit;
  pastDeadlineNoResponse: boolean;
  verifiedWithoutSubstance: boolean;
  identityTheftUnblocked?: boolean;
  reagingDocumented?: boolean;
}): Escalation | null {
  let step: EscalationStep | null = null;
  let reason = "";
  if (input.audit.attorneyReferralFlag || input.identityTheftUnblocked === true || input.reagingDocumented === true) {
    step = "attorney_referral";
    reason =
      input.identityTheftUnblocked === true
        ? "An identity-theft item remains unblocked after a complete § 1681c-2 submission."
        : input.reagingDocumented === true
          ? "The record shows documented re-aging — the date of first delinquency was moved later."
          : "The record shows reinsertion without notice, a missed statutory deadline, or reporting continued after documented notice and a completed reinvestigation.";
  } else if (input.pastDeadlineNoResponse) {
    step = "cfpb_complaint";
    reason = "No written results arrived within the computed response period. Escalate to a CFPB complaint.";
  } else if (input.verifiedWithoutSubstance) {
    step = "verification_procedure";
    reason = "The item was 'verified' without substantive response. Request the verification procedure under § 1681i(a)(7).";
  }
  if (!step) return null;
  return {
    id: `esc-${createHash("sha256").update(`${input.findingId}:${step}:${new Date().toISOString()}`).digest("hex").slice(0, 12)}`,
    findingId: input.findingId,
    step,
    reason,
    createdAt: new Date().toISOString(),
  };
}

/** S6-05 (VII.1): propose the §12 ladder step for a finding whose
 *  computed response deadline has passed with no response recorded
 *  — the silent-deadline case. `recordResponse` only proposes an
 *  escalation when a response (or an explicit `no_response`
 *  record) arrives; a bureau that simply never responds must still
 *  produce an escalation, and a queue row must still name its step.
 *  Reuses proposeEscalation with a minimal audit: no response was
 *  audited, so the only triggers available are the attorney-referral
 *  flags computed from the stored record (re-aging / identity-theft
 *  block) — otherwise a missed deadline proposes a CFPB complaint
 *  (Doc F, §12 ladder step 4), exactly as proposeEscalation does
 *  for `pastDeadlineNoResponse`. Returns null only when a step
 *  cannot be proposed from the record (never for a plain missed
 *  deadline). Pure: it builds the escalation, it does not save it. */
export function proposePastDeadlineEscalation(input: {
  findingId: string;
  attorneyReferral?: boolean;
  reagingDocumented?: boolean;
  identityTheftUnblocked?: boolean;
  /** A response was received but audited as verified-without-
   *  substance: the step is the § 1681i(a)(7) verification-
   *  procedure request (Doc J, ladder step 2) instead of a CFPB
   *  complaint. Pass `responseReceived: true` for that case so the
   *  missed-deadline branch does not take precedence over it. */
  verifiedWithoutSubstance?: boolean;
  responseReceived?: boolean;
}): Escalation | null {
  const audit: ResponseAudit = {
    id: `resp-audit-past-deadline-${input.findingId}`,
    responseId: `no-response:${input.findingId}`,
    issuesAddressed: [],
    issuesUnanswered: [input.findingId],
    evidenceCompared: "No response was recorded for this finding; the computed response deadline passed.",
    newlyReported: [],
    remainingInaccuracies: [input.findingId],
    dutiesSatisfied: {
      timeliness: false,
      writtenResults: false,
      updatedReport: false,
      evidenceConsidered: false,
      disputeNotation: false,
      reinsertionNotice: true,
    },
    frivolousDetermination: { claimed: false, noticeRequirementsMet: null },
    reinsertionDetected: false,
    attorneyReferralFlag: input.attorneyReferral === true,
    nextSteps: ["No written results arrived within the computed response period. The item is escalation-ready under §12."],
    proposedDocuments: ["F"],
  };
  return proposeEscalation({
    findingId: input.findingId,
    audit,
    pastDeadlineNoResponse: input.responseReceived !== true,
    verifiedWithoutSubstance: input.verifiedWithoutSubstance === true,
    identityTheftUnblocked: input.identityTheftUnblocked,
    reagingDocumented: input.reagingDocumented,
  });
}

/** Document J — verification-procedure request / follow-up dispute
 *  (§11.3 J, §12 ladder step 2). Sent after a "verified" response,
 *  or as a follow-up only with new evidence or an unaddressed issue
 *  the response audit identified. */
export function buildVerificationRequest(input: {
  profile: ConsumerProfile;
  findings: Finding[];
  audit: ResponseAudit;
  bureauName: string;
  bureauAddress: string;
  newEvidence: string | null;
}): { body: string; authorityIds: string[] } {
  const lines: string[] = [
    "SENT VIA USPS CERTIFIED MAIL — RETURN RECEIPT REQUESTED",
    "",
    `${input.profile.legalName}`,
    `${input.profile.street}`,
    `${input.profile.city}, ${input.profile.state} ${input.profile.zip}`,
    "",
    `${input.bureauName}`,
    `${input.bureauAddress}`,
    "",
    `RE: ${DOCUMENT_TITLES["J"]}`,
    `SSN: •••-••-${input.profile.ssnLastFour}`,
    `Date of birth: ${input.profile.dateOfBirth}`,
    "",
    "I am writing about my earlier dispute, which you reported as 'verified'. Under 15 U.S.C. § 1681i(a)(7), please provide a description of the procedure used to determine the accuracy and completeness of the information, including the business name, address, and telephone number of any furnisher contacted, within 15 days of my request.",
    "",
    ...input.findings.flatMap((f) => [
      `ITEM ${f.itemPermanentId} — ${f.exhibit}`,
      `Reported: ${f.reportedValue}`,
      `Conflict: ${f.detail}`,
      `Response audit: ${input.audit.issuesUnanswered.includes(f.id) ? "this issue was not answered by your response." : "this issue was addressed."}`,
      "",
    ]),
    input.newEvidence
      ? `NEW EVIDENCE: ${input.newEvidence} This follow-up dispute rests on evidence your earlier reinvestigation did not consider.`
      : "This request concerns the unaddressed issues identified in the response audit above.",
    "",
    "Sincerely,",
    "",
    "[Signature]",
    `${input.profile.legalName}`,
    "Date signed: [Date signed]",
  ];
  return { body: lines.join("\n"), authorityIds: ["fcra-1681i", "fcra-1681e-b"] };
}

/** The §12 "What happened" category for one finding (S3-07):
 *  Derogatory Accounts / Public Records / Late Payments /
 *  Inquiries. A finding is categorised by what it is about, not by
 *  its section alone: charge-offs, collections, and derogatory
 *  accounts are derogatory; §6.6 records are public records; late
 *  marks are late payments; §6.5 items are inquiries. */
export function complaintCategory(finding: Finding): "Derogatory Accounts" | "Public Records" | "Late Payments" | "Inquiries" {
  if (finding.section === "6.6") return "Public Records";
  if (finding.section === "6.5" || finding.fieldName === "inquiry") return "Inquiries";
  if (/late/i.test(finding.fieldName) || /late/i.test(finding.detail)) return "Late Payments";
  return "Derogatory Accounts";
}

/** Document F — CFPB complaint (§11.3 F, §12 ladder step 4). One
 *  per company, first person, with dates from the tracking log.
 *  "What happened" is grouped by the four §12 categories, each item
 *  with account, furnisher, defect, prior dispute dates from the
 *  tracking log, and the response or absence of one. Harm is stated
 *  only as the consumer has confirmed it. */
export function buildCfpbComplaint(input: {
  profile: ConsumerProfile;
  companyName: string;
  findings: Finding[];
  priorDisputeDates: { dateSent: string | null; dateReceived: string | null; response: string }[];
  desiredResolution: string;
  confirmedHarm: string | null;
  /** Creditor / furnisher name per finding id, from the stored
   *  extraction (the finding itself carries no creditor). */
  creditorByFinding?: Map<string, string>;
  /** Prior-dispute record per finding id (dates + response), from
   *  the tracking log. Falls back to `priorDisputeDates` when a
   *  finding has no entry. */
  priorDisputeByFinding?: Map<string, { dateSent: string | null; dateReceived: string | null; response: string }>;
}): { body: string; authorityIds: string[] } {
  const categories = ["Derogatory Accounts", "Public Records", "Late Payments", "Inquiries"] as const;
  const whatHappened: string[] = [];
  for (const category of categories) {
    const items = input.findings.filter((f) => complaintCategory(f) === category);
    if (items.length === 0) continue;
    whatHappened.push(`${category}`);
    for (const f of items) {
      const creditor = input.creditorByFinding?.get(f.id) ?? "the furnisher of this account";
      const prior = input.priorDisputeByFinding?.get(f.id);
      const sent = prior?.dateSent ?? input.priorDisputeDates[0]?.dateSent ?? "not recorded";
      const received = prior?.dateReceived ?? input.priorDisputeDates[0]?.dateReceived ?? "not recorded";
      const response = prior?.response ?? input.priorDisputeDates[0]?.response ?? "no response recorded";
      whatHappened.push(
        `- ${f.itemPermanentId} (${f.bureau}), account with ${creditor}: ${f.detail} Reported value: ${f.reportedValue}. Prior dispute sent: ${sent ?? "not recorded"}, received: ${received ?? "not recorded"}, response: ${response}.`,
      );
    }
    whatHappened.push("");
  }
  const lines: string[] = [
    "CONSUMER FINANCIAL PROTECTION BUREAU COMPLAINT",
    "",
    "CONSUMER INFORMATION",
    `${input.profile.legalName}, ${input.profile.street}, ${input.profile.city}, ${input.profile.state} ${input.profile.zip}, ${input.profile.phone}, ${input.profile.email}`,
    "",
    "COMPANY",
    `${input.companyName}`,
    "",
    "WHAT HAPPENED",
    ...whatHappened,
    "PRIOR DISPUTES",
    ...input.priorDisputeDates.map((d) => `- Sent: ${d.dateSent ?? "not recorded"}, received: ${d.dateReceived ?? "not recorded"}, response: ${d.response}.`),
    "",
    input.confirmedHarm ? `HARM (as I have confirmed it): ${input.confirmedHarm}` : "HARM: I have not confirmed a specific harm to state here.",
    "",
    "DESIRED RESOLUTION",
    input.desiredResolution,
    "",
    "DOCUMENTS TO ATTACH",
    "Copies of the dispute letters, the certified-mail receipts, the bureau responses, and the marked report pages.",
  ];
  return { body: lines.join("\n"), authorityIds: ["fcra-1681i", "fcra-1681e-b"] };
}

/** Document K — State Attorney General / other regulator complaint
 *  (§11.3 K, §12 ladder step 5). One per company per matter, first
 *  person: facts, dates, prior disputes, documents, resolution
 *  sought. The regulator is named by the caller (the consumer's
 *  state Attorney General, or another regulator); the complaint is
 *  never generated without consumer approval (the escalation flow
 *  enforces that — see lib/documents/escalation.ts). */
export function buildAgComplaint(input: {
  profile: ConsumerProfile;
  companyName: string;
  regulatorName: string;
  findings: Finding[];
  priorDisputeDates: { dateSent: string | null; dateReceived: string | null; response: string }[];
  desiredResolution: string;
  confirmedHarm: string | null;
  creditorByFinding?: Map<string, string>;
  priorDisputeByFinding?: Map<string, { dateSent: string | null; dateReceived: string | null; response: string }>;
}): { body: string; authorityIds: string[] } {
  const lines: string[] = [
    `${input.regulatorName.toUpperCase()} — CONSUMER COMPLAINT`,
    "",
    "CONSUMER INFORMATION",
    `${input.profile.legalName}, ${input.profile.street}, ${input.profile.city}, ${input.profile.state} ${input.profile.zip}, ${input.profile.phone}, ${input.profile.email}`,
    "",
    "COMPANY",
    `${input.companyName}`,
    "",
    "FACTS",
    ...input.findings.map((f) => {
      const creditor = input.creditorByFinding?.get(f.id) ?? "the furnisher of this account";
      return `- ${f.itemPermanentId} (${f.bureau}), account with ${creditor}: ${f.detail} Reported value: ${f.reportedValue}.`;
    }),
    "",
    "DATES AND PRIOR DISPUTES",
    ...input.priorDisputeDates.map((d) => `- Sent: ${d.dateSent ?? "not recorded"}, received: ${d.dateReceived ?? "not recorded"}, response: ${d.response}.`),
    "",
    input.confirmedHarm ? `HARM (as I have confirmed it): ${input.confirmedHarm}` : "HARM: I have not confirmed a specific harm to state here.",
    "",
    "RESOLUTION SOUGHT",
    input.desiredResolution,
    "",
    "DOCUMENTS TO ATTACH",
    "Copies of the dispute letters, the certified-mail receipts, the bureau responses, and the marked report pages.",
  ];
  return { body: lines.join("\n"), authorityIds: ["fcra-1681i", "fcra-1681e-b"] };
}

export type { DisputeDocument };
