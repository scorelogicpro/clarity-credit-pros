/**
 * Escalation documents (Session 3, §12 ladder): Doc F (CFPB
 * complaint), Doc J (verification-procedure request / follow-up
 * dispute), Doc K (State AG / other regulator complaint), and
 * Deliverable I (the consolidated Escalation Strategy, §14 I).
 *
 * Nothing in this module generates a complaint on its own: Docs F
 * and K are produced only when the consumer has approved them
 * (nothing is generated because an internal reminder expired), and
 * Doc J is produced only from a response audit — the unaddressed
 * issues it records plus any new evidence the consumer supplied.
 * One complaint per company per matter; a second request for the
 * same company and matter returns the existing document instead of
 * duplicating it.
 */
import type { AuditRun, Bureau, Finding } from "@/lib/audit/types";
import { BUREAU_ADDRESSES } from "./bureau-addresses";
import { toDisputeDocument } from "./drafting";
import type { IdentityEnclosures } from "./drafting";
import { buildAgComplaint, buildCfpbComplaint, buildVerificationRequest } from "./responses";
import { listDocuments, listEscalations, listResponseAudits, saveDocument } from "./store";
import type {
  ConsumerProfile,
  DisputeDocument,
  Escalation,
  EscalationStrategy,
  EscalationStrategyEntry,
  ResponseAudit,
  TrackingLog,
} from "./types";

/** Prior-dispute dates for one finding, from the tracking log. */
export function priorDisputeDatesForFinding(
  trackingLog: TrackingLog | null | undefined,
  findingId: string,
): { dateSent: string | null; dateReceived: string | null; response: string } {
  const row = trackingLog?.rows.find((r) => r.findingId === findingId);
  if (!row) return { dateSent: null, dateReceived: null, response: "no prior dispute recorded" };
  // The tracking row carries no response text of its own: the
  // latest progress note is the recorded response, if any.
  const lastNote = row.progressNotes[row.progressNotes.length - 1];
  return {
    dateSent: row.dateSent,
    dateReceived: row.dateReceived,
    response: lastNote ? `${lastNote.date}: ${lastNote.note}` : "no response recorded",
  };
}

function priorDisputeDates(trackingLog: TrackingLog | null | undefined, findingIds: string[]) {
  const dates = findingIds.map((id) => priorDisputeDatesForFinding(trackingLog, id));
  return dates.length > 0 ? dates : [{ dateSent: null, dateReceived: null, response: "no prior dispute recorded" }];
}

/** One complaint per company per matter: an existing Doc F or K
 *  for the same company (recipient name) and the same findings is
 *  the existing document, not a new one. */
function existingComplaint(letter: "F" | "K", companyName: string, findingIds: string[]): DisputeDocument | undefined {
  return listDocuments().find(
    (d) =>
      d.letter === letter &&
      d.recipientName === companyName &&
      d.findingIds.length === findingIds.length &&
      d.findingIds.every((id) => findingIds.includes(id)),
  );
}

function creditorMap(run: AuditRun): Map<string, string> {
  const map = new Map<string, string>();
  for (const finding of run.findings) {
    const account = run.accounts.find((a) => a.permanentId === finding.accountPermanentId);
    if (account) map.set(finding.id, account.creditor);
  }
  return map;
}

export interface ComplaintApproval {
  /** "F" = CFPB complaint, "K" = State AG / other regulator complaint. */
  type: "F" | "K";
  companyName: string;
  /** Doc K only: the regulator the complaint is filed with (the
   *  consumer's State Attorney General, or another regulator). */
  regulatorName?: string;
}

/**
 * Draft complaint documents (S3-07 Doc F, S3-10 Doc K). `approvals`
 * are the consumer's explicit approvals — one per company per
 * matter. A complaint for a company that has not been approved is
 * never generated. Returns the created documents and, per approval
 * that produced nothing new, the existing document it resolved to.
 */
export function draftComplaintDocuments(input: {
  run: AuditRun;
  confirmationSetId: string;
  profile: ConsumerProfile;
  approvals: ComplaintApproval[];
  trackingLog?: TrackingLog | null;
  desiredResolution: string;
  confirmedHarm?: string | null;
  identityEnclosures?: IdentityEnclosures;
  identityImageKeys?: { photoId: string | null; proofOfAddress: string | null };
  /** Regeneration (S3-17): bypass the one-per-company dedupe so
   *  the stored document can be rebuilt as a new version. */
  force?: boolean;
}): { documents: DisputeDocument[]; existing: DisputeDocument[]; skipped: string[] } {
  const enclosures = input.identityEnclosures ?? { photoId: false, proofOfAddress: false };
  const creditors = creditorMap(input.run);
  const documents: DisputeDocument[] = [];
  const existing: DisputeDocument[] = [];
  const skipped: string[] = [];
  for (const approval of input.approvals) {
    const findings = input.run.findings.filter((f) => {
      const creditor = creditors.get(f.id);
      return creditor === approval.companyName;
    });
    if (findings.length === 0) {
      skipped.push(`No findings for ${approval.companyName} — no ${approval.type === "F" ? "CFPB" : "regulator"} complaint generated.`);
      continue;
    }
    const findingIds = findings.map((f) => f.id);
    const already = input.force ? undefined : existingComplaint(approval.type, approval.companyName, findingIds);
    if (already) {
      existing.push(already);
      continue;
    }
    const dates = priorDisputeDates(input.trackingLog, findingIds);
    const byFinding = new Map(findingIds.map((id) => [id, priorDisputeDatesForFinding(input.trackingLog, id)]));
    const common = {
      profile: input.profile,
      companyName: approval.companyName,
      findings,
      priorDisputeDates: dates,
      desiredResolution: input.desiredResolution,
      confirmedHarm: input.confirmedHarm ?? null,
      creditorByFinding: creditors,
      priorDisputeByFinding: byFinding,
    };
    const { body, authorityIds } =
      approval.type === "F"
        ? buildCfpbComplaint(common)
        : buildAgComplaint({ ...common, regulatorName: approval.regulatorName ?? "State Attorney General" });
    const doc = toDisputeDocument({
      run: input.run,
      confirmationSetId: input.confirmationSetId,
      consumerId: input.run.consumerId,
      bureau: null,
      letter: approval.type,
      recipientType: approval.type === "F" ? "CFPB" : "Attorney General",
      recipientName: approval.companyName,
      // Complaints are filed through the regulator's own portal, not
      // mailed: no postal address is recorded, and none is invented.
      recipientAddress: approval.type === "F" ? "Consumer Financial Protection Bureau (filed online)" : "State Attorney General (filed online)",
      profile: input.profile,
      findings,
      body,
      authorityIds,
      enclosures,
      furnisherCheckId: null,
      disputableFindingIds: new Set(findingIds),
      identityImageKeys: input.identityImageKeys,
    });
    saveDocument(doc);
    documents.push(doc);
  }
  return { documents, existing, skipped };
}

/**
 * Draft a Doc J verification-procedure request (S3-09) from a
 * response audit: the audit's unaddressed issues plus any new
 * evidence the consumer supplied, including the 15-day request
 * language. Returns null when the audit leaves nothing
 * unaddressed and no new evidence was supplied.
 */
export function draftVerificationRequest(input: {
  run: AuditRun;
  confirmationSetId: string;
  profile: ConsumerProfile;
  audit: ResponseAudit;
  bureau: Bureau;
  newEvidence?: string | null;
  identityEnclosures?: IdentityEnclosures;
  identityImageKeys?: { photoId: string | null; proofOfAddress: string | null };
}): DisputeDocument | null {
  const unaddressed = input.audit.issuesUnanswered
    .map((id) => input.run.findings.find((f) => f.id === id))
    .filter((f): f is NonNullable<typeof f> => f !== undefined);
  const newEvidence = input.newEvidence?.trim() || null;
  if (unaddressed.length === 0 && !newEvidence) return null;
  const bureauAddress =
    input.run.reports.find((r) => r.bureau === input.bureau)?.bureauDisputeAddress ??
    BUREAU_ADDRESSES[input.bureau].address;
  const { body, authorityIds } = buildVerificationRequest({
    profile: input.profile,
    findings: unaddressed,
    audit: input.audit,
    bureauName: BUREAU_ADDRESSES[input.bureau].name,
    bureauAddress,
    newEvidence,
  });
  const doc = toDisputeDocument({
    run: input.run,
    confirmationSetId: input.confirmationSetId,
    consumerId: input.run.consumerId,
    bureau: input.bureau,
    letter: "J",
    recipientType: "CRA",
    recipientName: BUREAU_ADDRESSES[input.bureau].name,
    recipientAddress: bureauAddress,
    profile: input.profile,
    findings: unaddressed,
    body,
    authorityIds,
    enclosures: input.identityEnclosures ?? { photoId: false, proofOfAddress: false },
    furnisherCheckId: null,
    disputableFindingIds: new Set(unaddressed.map((f) => f.id)),
    identityImageKeys: input.identityImageKeys,
  });
  saveDocument(doc);
  return doc;
}

/**
 * Deliverable I — Escalation Strategy (§14 I / §12). One
 * consolidated entry per escalation row, in ladder order, each
 * with the response audit behind it and the next step in plain
 * language. Produced at audit/draft time from the escalation rows
 * + response audits + tracking log.
 */
export function buildEscalationStrategy(input: {
  run: AuditRun;
  trackingLog?: TrackingLog | null;
  escalations?: Escalation[];
  responseAudits?: ResponseAudit[];
}): EscalationStrategy {
  const escalations = input.escalations ?? listEscalations();
  const audits = input.responseAudits ?? listResponseAudits();
  const entries: EscalationStrategyEntry[] = escalations
    .filter((e) => input.run.findings.some((f) => f.id === e.findingId))
    .map((e) => {
      const finding = input.run.findings.find((f) => f.id === e.findingId)!;
      const audit = audits.find((a) => a.issuesUnanswered.includes(e.findingId) || a.issuesAddressed.includes(e.findingId));
      const row = input.trackingLog?.rows.find((r) => r.findingId === e.findingId);
      const account = input.run.accounts.find((a) => a.permanentId === finding.accountPermanentId);
      const nextDocument: "J" | "F" | "K" | null =
        e.step === "follow_up_dispute" || e.step === "verification_procedure"
          ? "J"
          : e.step === "cfpb_complaint"
            ? "F"
            : e.step === "attorney_general"
              ? "K"
              : null;
      return {
        findingId: e.findingId,
        itemPermanentId: finding.itemPermanentId,
        bureau: finding.bureau,
        accountName: account?.creditor ?? "Unknown account",
        currentStep: e.step,
        nextStep:
          e.step === "attorney_referral"
            ? "Attorney referral — the record supports taking this item to counsel; no further self-dispute is recommended."
            : e.step === "attorney_general"
              ? "File a State Attorney General / regulator complaint (Document K) for the company behind this item, with consumer approval."
              : e.step === "cfpb_complaint"
                ? "File a CFPB complaint (Document F) for the company behind this item, with consumer approval."
                : e.step === "follow_up_dispute"
                  ? "Send a follow-up dispute (Document J) restating the unaddressed issues with the new evidence."
                  : false
                    ? "Gather more evidence for this item before the next step."
                    : "Monitor for a response; escalate when the reinvestigation deadline passes without written results.",
        nextDocument,
        deadlineBasis: row?.dateReceived ?? row?.dateSent ?? null,
        responseDeadline: row?.responseDeadline ?? null,
        attorneyReferral: e.step === "attorney_referral" || audit?.attorneyReferralFlag === true,
        reason: audit
          ? `${e.reason} Response audit: ${audit.issuesAddressed.length} issue(s) addressed, ${audit.issuesUnanswered.length} unanswered.`
          : e.reason,
      };
    });
  const ladderOrder = ["cra_dispute", "verification_procedure", "follow_up_dispute", "cfpb_complaint", "attorney_general", "attorney_referral"] as const;
  entries.sort((a, b) => ladderOrder.indexOf(a.currentStep) - ladderOrder.indexOf(b.currentStep));
  return {
    auditRunId: input.run.id,
    consumerId: input.run.consumerId,
    createdAt: new Date().toISOString(),
    entries,
    summary:
      entries.length === 0
        ? "No escalations are open. Nothing on this audit has reached a ladder step yet."
        : `${entries.length} item(s) on the escalation ladder: ${entries.map((e) => `${e.itemPermanentId} — ${e.currentStep}`).join("; ")}.`,
  };
}

/**
 * Regenerate an escalation document (S3-17, Docs F/J/K): the
 * §11 dispute-letter machinery cannot rebuild these, because they
 * are generated from a response audit or a consumer approval, not
 * from the confirmation set. Rebuild from the stored document's
 * own inputs — the response audit for a J, the stored complaint
 * body for an F or K — and bump the version. Returns null when
 * the document can no longer be regenerated.
 */
export function regenerateEscalationDocument(input: {
  doc: DisputeDocument;
  run: AuditRun;
  trackingLog?: TrackingLog | null;
}): DisputeDocument | null {
  const { doc, run } = input;
  const findings = doc.findingIds
    .map((id) => run.findings.find((f) => f.id === id))
    .filter((f): f is NonNullable<typeof f> => f !== undefined);
  if (findings.length === 0) return null;
  const enclosures = {
    photoId: !doc.missingEnclosures.includes("government-issued photo ID"),
    proofOfAddress: !doc.missingEnclosures.includes("proof of current address"),
  };
  let rebuilt: DisputeDocument | null = null;
  if (doc.letter === "J" && doc.bureau) {
    const audit = listResponseAudits().find((a) =>
      doc.findingIds.some((id) => a.issuesUnanswered.includes(id) || a.issuesAddressed.includes(id)),
    );
    if (!audit) return null;
    const re = draftVerificationRequest({
      run,
      confirmationSetId: doc.confirmationSetId,
      profile: doc.consumer,
      audit,
      bureau: doc.bureau,
      newEvidence: null,
      identityEnclosures: enclosures,
      identityImageKeys: doc.identityImageKeys,
    });
    rebuilt = re;
  } else if (doc.letter === "F" || doc.letter === "K") {
    const desired = /DESIRED RESOLUTION\n([\s\S]*?)\n\nDOCUMENTS TO ATTACH/.exec(doc.body)?.[1]?.trim() ??
      /RESOLUTION SOUGHT\n([\s\S]*?)\n\nDOCUMENTS TO ATTACH/.exec(doc.body)?.[1]?.trim() ??
      "Correct or delete the inaccurate items and report the result in writing.";
    const harm = /HARM \(as I have confirmed it\): ([^\n]+)/.exec(doc.body)?.[1] ?? null;
    const regulator = doc.letter === "K" ? /^(.+?) — CONSUMER COMPLAINT/.exec(doc.body)?.[1] ?? "State Attorney General" : undefined;
    const { documents } = draftComplaintDocuments({
      run,
      confirmationSetId: doc.confirmationSetId,
      profile: doc.consumer,
      approvals: [{ type: doc.letter, companyName: doc.recipientName, regulatorName: regulator }],
      trackingLog: input.trackingLog,
      desiredResolution: desired,
      confirmedHarm: harm,
      identityEnclosures: enclosures,
      identityImageKeys: doc.identityImageKeys,
      force: true,
    });
    rebuilt = documents[0] ?? null;
  }
  if (!rebuilt) return null;
  const bumped: DisputeDocument = {
    ...rebuilt,
    version: doc.version + 1,
    signature: null,
    openedAt: null,
    mailingAuthorization: null,
    trackingNumber: null,
    mailDate: null,
    s3Key: null,
    s3StoredAt: null,
    createdAt: doc.createdAt,
  };
  saveDocument(bumped);
  return bumped;
}
