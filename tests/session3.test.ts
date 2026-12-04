import { describe, it, expect } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { FX_01, FX_02 } from "@/lib/audit/fixtures";
import type { AuditRun, Finding } from "@/lib/audit/types";
import { buildConfirmationCards, answerCard, cardIsDisputable, reviewSet } from "@/lib/documents/confirmation";
import { draftDocuments, collectorWindow } from "@/lib/documents/drafting";
import { runDocumentQualityGate } from "@/lib/documents/quality";
import { recordFurnisherCheck } from "@/lib/documents/furnisher";
import { signDocument, recordDocumentOpened } from "@/lib/documents/signing";
import { attemptLetterStreamSend, createMailingAuthorization, authorizationMatches } from "@/lib/documents/mailing";
import { computeResponseDeadline, openTrackingLog, updateTrackingRow, summaryOfProgress } from "@/lib/documents/tracking";
import { auditResponse, outcomeFromResponse, proposeEscalation } from "@/lib/documents/responses";
import { SYNTHETIC_CONSUMER, FX_07_RESPONSE, FX_08_RESPONSE, FX_09_RESPONSE, FX_10_RESPONSE, FX_11_TIMELY_NOTICE_DATE, FX_11_LATE_NOTICE_DATE, FX_11_TODAY, FX_15_DEFECTS } from "@/lib/documents/fixtures";
import { MIGRATIONS } from "@/lib/foundation/migrations";
import { clearAudits } from "@/lib/audit/store";
import { clearDocumentsStore, getAuthorizationForDocument, getDocument } from "@/lib/documents/store";
import {
  prepareConfirmationSet,
  draftPackage,
  openDocument,
  signAndSend,
  verifyActivityLog,
} from "@/lib/documents/engine";

const ENCLOSURES = { photoId: true, proofOfAddress: true };
const NO_ENCLOSURES = { photoId: false, proofOfAddress: false };

function fx01Run(): AuditRun {
  clearAudits();
  clearDocumentsStore();
  return runAudit({ consumerId: "test-3", reports: FX_01 });
}

/** A synthetic knowledge-dependent finding, built on an FX-01
 *  account, for questions the fixture findings do not ask. */
function knowledgeFinding(overrides: Partial<Finding> & { id: string }): Finding {
  return {
    itemPermanentId: "AC-TEST0001",
    accountPermanentId: "AC-TEST0001",
    bureau: "Experian",
    section: "6.2",
    tag: "M2-STRUCT-LOGIC",
    fieldName: "status",
    reportedValue: "Late",
    detail: "Status says late, but the payment history is all OK.",
    exhibit: "Experian — AC-TEST0001 — 6.2 — Exhibit #1 — p.1",
    class: "Potential inaccuracy requiring verification",
    severity: "Moderate",
    confidence: "Low",
    confidenceReason: "The lead depends on consumer knowledge.",
    remedy: "Investigate/verify",
    correctedValue: null,
    authorityIds: ["fcra-1681i", "fcra-1681e-b"],
    recipient: "CRA",
    needsConfirmation: true,
    faceOfReport: false,
    sourceLabel: "REPORT-SHOWN",
    confirmationState: "UNCONFIRMED",
    ...overrides,
  };
}

describe("Session 3 — Documents, signing, mailing, tracking (Part III §7–§13, VI.4, VI.6)", () => {
  it("Exit test 26 — confirmation cards show one item at a time, save each answer, pre-mark face-of-report items ready, and hold 'Not sure' out of every document", () => {
    const run = fx01Run();
    expect(run.findings.length).toBe(4);
    const set = buildConfirmationCards(run, "test-3");
    expect(set.cards.length).toBe(4);
    // One item per card, one question at a time.
    for (const card of set.cards) expect(card.question.length).toBeGreaterThan(0);
    // Face-of-report items (the 3 obsolete findings) are pre-marked ready.
    const ready = set.cards.filter((c) => c.faceOfReport);
    expect(ready.length).toBe(3);
    for (const card of ready) expect(card.answer).toBe("ready");
    // The knowledge-dependent item (name variation) waits for an answer.
    const pi = set.cards.find((c) => c.kind === "personal_info")!;
    expect(pi.answer).toBeNull();
    expect(pi.pickOptions).toContain("Alic Morgan");
    // Save on every tap: answering "Not sure" holds the item out.
    const answered = answerCard(set, pi.id, "not_sure");
    const piAfter = answered.cards.find((c) => c.id === pi.id)!;
    expect(piAfter.answer).toBe("not_sure");
    expect(piAfter.answeredAt).not.toBeNull();
    expect(cardIsDisputable(piAfter)).toBe(false);
    const review = reviewSet(answered);
    expect(review.progress).toEqual({ answered: 4, total: 4 });
    expect(review.held.map((c) => c.id)).toContain(pi.id);
    expect(review.ready.length).toBe(3);
  });

  it("Exit test 5 — no document is generated for a knowledge-dependent item before the consumer confirms it", () => {
    const run = fx01Run();
    const set = buildConfirmationCards(run, "test-3");
    // No answers at all: only the face-of-report (obsolete) findings draft.
    const { documents, heldOut } = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    const piFinding = run.findings.find((f) => f.accountPermanentId === null)!;
    expect(heldOut).toContain(piFinding.id);
    for (const doc of documents) expect(doc.findingIds).not.toContain(piFinding.id);
    // The three obsolete findings (one per bureau) each draft a Doc D.
    const dLetters = documents.filter((d) => d.letter === "D");
    expect(dLetters.length).toBe(3);
    expect(dLetters.map((d) => d.bureau).sort()).toEqual(["Equifax", "Experian", "TransUnion"]);
    // Answering "yes" to "Was this payment late?" confirms the late
    // mark is accurate — the item is NOT disputed.
    const run2 = fx01Run();
    const late = knowledgeFinding({ id: "F-LATE0001", detail: "Status says late, but the payment history is all OK.", reportedValue: "Late" });
    const runWithLate: AuditRun = { ...run2, findings: [...run2.findings, late] };
    const set2 = buildConfirmationCards(runWithLate, "test-3");
    const lateCard = set2.cards.find((c) => c.findingId === late.id)!;
    expect(lateCard.question).toBe("Was this payment late?");
    const answered = answerCard(set2, lateCard.id, "yes");
    const { documents: docs2 } = draftDocuments({ run: runWithLate, confirmationSet: answered, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    for (const doc of docs2) expect(doc.findingIds).not.toContain(late.id);
    // Answering "no" confirms the defect — now it drafts.
    const answeredNo = answerCard(set2, lateCard.id, "no");
    const { documents: docs3 } = draftDocuments({ run: runWithLate, confirmationSet: answeredNo, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    expect(docs3.some((d) => d.findingIds.includes(late.id))).toBe(true);
  });

  it("Exit test 7 — a letter without identity images is delivered marked DRAFT — NOT MAIL-READY", () => {
    const run = fx01Run();
    const set = buildConfirmationCards(run, "test-3");
    const { documents: draftDocs } = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: NO_ENCLOSURES });
    expect(draftDocs.length).toBeGreaterThan(0);
    for (const doc of draftDocs) {
      expect(doc.readiness).toBe("DRAFT — NOT MAIL-READY: identity enclosures outstanding");
      expect(doc.missingEnclosures).toEqual(["government-issued photo ID", "proof of current address"]);
      // The gate itself passes — readiness is a separate state.
      expect(doc.qualityGate.passed).toBe(true);
    }
    const { documents: readyDocs } = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    for (const doc of readyDocs) expect(doc.readiness).toBe("MAIL-READY");
  });

  it("Exit test 6 — the quality gate blocks a retired claim, an unverified citation, another recipient's item, an unmasked account number, and a full SSN", () => {
    const run = fx01Run();
    const set = buildConfirmationCards(run, "test-3");
    const { documents } = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    const doc = documents.find((d) => d.letter === "D" && d.bureau === "Experian")!;
    expect(doc.qualityGate.passed).toBe(true);
    const disputable = new Set(doc.findingIds);
    const base = { findings: run.findings, disputableFindingIds: disputable };

    const retired = runDocumentQualityGate({ ...doc, body: `${doc.body}\n${FX_15_DEFECTS.retiredClaim}` }, base);
    expect(retired.gate.passed).toBe(false);
    expect(retired.gate.failures.join(" ")).toMatch(/Retired claim/);
    expect(retired.readiness).toBe("GATE-BLOCKED");

    const unverified = runDocumentQualityGate({ ...doc, authorityIds: [...doc.authorityIds, "case-richardson"] }, base);
    expect(unverified.gate.passed).toBe(false);
    expect(unverified.gate.failures.join(" ")).toMatch(/unverified/);

    const ssn = runDocumentQualityGate({ ...doc, body: `${doc.body}\n${FX_15_DEFECTS.fullSsn}` }, base);
    expect(ssn.gate.passed).toBe(false);
    expect(ssn.gate.failures.join(" ")).toMatch(/Full SSN/);

    const acct = runDocumentQualityGate({ ...doc, body: `${doc.body}\n${FX_15_DEFECTS.unmaskedAccountNumber}` }, base);
    expect(acct.gate.passed).toBe(false);
    expect(acct.gate.failures.join(" ")).toMatch(/Unmasked account number/);

    // Another bureau's item: an Equifax finding in an Experian letter.
    const equifaxFinding = run.findings.find((f) => f.bureau === "Equifax")!;
    const otherBureau = runDocumentQualityGate({ ...doc, findingIds: [...doc.findingIds, equifaxFinding.id] }, base);
    expect(otherBureau.gate.passed).toBe(false);
    expect(otherBureau.gate.failures.join(" ")).toMatch(/another recipient's item|not to this letter's recipient/);

    // An unconfirmed allegation: a finding the consumer never confirmed.
    const piFinding = run.findings.find((f) => f.accountPermanentId === null)!;
    const unconfirmed = runDocumentQualityGate({ ...doc, findingIds: [...doc.findingIds, piFinding.id] }, base);
    expect(unconfirmed.gate.passed).toBe(false);
    expect(unconfirmed.gate.failures.join(" ")).toMatch(/not confirmed/);
  });

  it("Exit test 8 — a furnisher letter is not produced until the § 1022.43 check is recorded", () => {
    const run = fx01Run();
    const furnisherFinding = knowledgeFinding({
      id: "F-FURN0001",
      bureau: "Experian",
      fieldName: "balance",
      reportedValue: "$320",
      detail: "The balance is wrong and the furnisher's own statement shows a lower balance.",
      recipient: "Furnisher",
      needsConfirmation: false,
      faceOfReport: true,
    });
    const runF: AuditRun = { ...run, findings: [...run.findings, furnisherFinding] };
    const set = buildConfirmationCards(runF, "test-3");
    // No check recorded: no Doc G, and the skip reason names § 1022.43.
    const noCheck = draftDocuments({ run: runF, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    expect(noCheck.documents.some((d) => d.letter === "G")).toBe(false);
    expect(noCheck.skipped.find((s) => s.findingId === furnisherFinding.id)?.reason).toMatch(/1022\.43/);
    // Check recorded but not applicable: still no Doc G.
    const badCheck = recordFurnisherCheck({
      finding: furnisherFinding,
      furnisherName: "Credit Union Visa",
      furnisherAddress: "PO Box 500, Springfield, IL 62701",
      coveredSubject: true,
      sentToDesignatedAddress: true,
      identifiesAccount: true,
      identifiesDisputedInformation: true,
      statesBasis: true,
      includesSupportingDocumentation: false,
      exceptionApplies: null,
    });
    expect(badCheck.applicable).toBe(false);
    const notApplicable = draftDocuments({ run: runF, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES, furnisherChecks: new Map([[furnisherFinding.id, badCheck]]) });
    expect(notApplicable.documents.some((d) => d.letter === "G")).toBe(false);
    // Check recorded and applicable: Doc G is produced and passes the gate.
    const goodCheck = recordFurnisherCheck({
      finding: furnisherFinding,
      furnisherName: "Credit Union Visa",
      furnisherAddress: "PO Box 500, Springfield, IL 62701",
      coveredSubject: true,
      sentToDesignatedAddress: true,
      identifiesAccount: true,
      identifiesDisputedInformation: true,
      statesBasis: true,
      includesSupportingDocumentation: true,
      exceptionApplies: null,
    });
    expect(goodCheck.applicable).toBe(true);
    const withCheck = draftDocuments({ run: runF, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES, furnisherChecks: new Map([[furnisherFinding.id, goodCheck]]) });
    const docG = withCheck.documents.find((d) => d.letter === "G")!;
    expect(docG).toBeDefined();
    expect(docG.qualityGate.passed).toBe(true);
    expect(docG.furnisherCheckId).toBe(goodCheck.id);
  });

  it("Exit test 9 — nothing is mailed without a matching authorization row holding approval, date, time, destination, and document list", () => {
    const run = fx01Run();
    const set = buildConfirmationCards(run, "test-3");
    const { documents } = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    const doc = documents.find((d) => d.letter === "D" && d.bureau === "Experian")!;
    const opened = recordDocumentOpened(doc);
    const signed = signDocument(opened, { signatureText: "Alex Morgan", method: "typed", statementChecked: true, openedAt: opened.openedAt, consumerId: "test-3" });
    expect(signed.ok).toBe(true);
    if (!signed.ok) throw new Error("signing failed in test 9");
    // No authorization row at all: refused.
    expect(authorizationMatches({ authorization: null, document: signed.document })).toMatch(/authorization/);
    // Authorization for a different document: refused.
    const auth = createMailingAuthorization({ document: signed.document, consumerId: "test-3" });
    expect(auth.approval).toBe(true);
    expect(auth.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(auth.time).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(auth.destination).toContain("Experian");
    expect(auth.documentList).toContain(doc.title);
    const wrongDoc = { ...signed.document, id: "doc-other", title: "Some other letter" };
    expect(authorizationMatches({ authorization: auth, document: wrongDoc })).toMatch(/different document/);
    expect(authorizationMatches({ authorization: auth, document: signed.document })).toBeNull();
    // Provider send with no authorization: refused, nothing mailed.
    return attemptLetterStreamSend({ document: signed.document, authorization: null }).then((result) => {
      expect(result.status).toBe("refused");
      if (result.status === "refused") expect(result.code).toBe("AUTHORIZATION_REQUIRED");
    });
  });

  it("Exit test 10 — the tracking log recalculates the response deadline from the recorded receipt date and applies the 45-day period where it applies", () => {
    const d30 = computeResponseDeadline({ receiptDate: "2026-12-01" });
    expect(d30).toEqual({ deadline: "2026-12-31", basis: expect.stringContaining("30 days"), days: 30 });
    const d45annual = computeResponseDeadline({ receiptDate: "2026-12-01", afterFreeAnnualReport: true });
    expect(d45annual.deadline).toBe("2027-01-15");
    expect(d45annual.days).toBe(45);
    expect(d45annual.basis).toMatch(/1681j/);
    const d45info = computeResponseDeadline({ receiptDate: "2026-12-01", additionalInfoSupplied: true });
    expect(d45info.deadline).toBe("2027-01-15");
    expect(d45info.days).toBe(45);
    // The log recalculates when the receipt (delivery) date is recorded.
    const run = fx01Run();
    const log = openTrackingLog(run, "test-3");
    const findingId = run.findings[0].id;
    const updated = updateTrackingRow(log, findingId, {
      status: "Dispute Sent",
      dateReceived: "2026-12-05",
      afterFreeAnnualReport: true,
      note: "Delivered by certified mail.",
    });
    const row = updated.rows.find((r) => r.findingId === findingId)!;
    expect(row.responseDeadline).toBe("2027-01-19");
    expect(row.responseDeadlineBasis).toMatch(/45 days/);
    const summary = summaryOfProgress(updated, "2027-01-20");
    expect(summary.pastDeadlineNoResponse).toContain(findingId);
  });

  it("Exit test 27 — Sign & Send produces a stored signature event, a mailing authorization row, and a tracking number; no signature without opening; no send without identity images", async () => {
    const run = fx01Run();
    const set = prepareConfirmationSet(run, "test-3");
    const { documents, trackingLog } = draftPackage({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    const doc = documents.find((d) => d.letter === "D" && d.bureau === "Experian")!;
    // No signature on a document the consumer did not open.
    const unopened = signDocument(doc, { signatureText: "Alex Morgan", method: "typed", statementChecked: true, openedAt: null, consumerId: "test-3" });
    expect(unopened.ok).toBe(false);
    if (!unopened.ok) expect(unopened.error).toMatch(/did not open/);
    // Provider path with LetterStream unconfigured: refuses BEFORE
    // signing — no signature event, no authorization row, nothing
    // mailed, and the document is left unsigned so the consumer can
    // still sign on the manual path afterwards.
    const opened = openDocument(doc.id);
    await expect(
      signAndSend({
        documentId: doc.id,
        consumerId: "test-3",
        signatureText: "Alex Morgan",
        method: "typed",
        statementChecked: true,
        mailVia: "provider",
      }),
    ).rejects.toThrow(/LetterStream is not connected/);
    expect(getDocument(doc.id)?.signature).toBeNull();
    expect(getAuthorizationForDocument(doc.id)).toBeUndefined();
    // Manual path: signature event + authorization row + tracking number.
    const manual = await signAndSend({
      documentId: doc.id,
      consumerId: "test-3",
      signatureText: "Alex Morgan",
      method: "typed",
      statementChecked: true,
      mailVia: "manual",
      trackingNumber: "9407110200000000000001",
      mailDate: "2026-12-02",
    });
    expect(manual.document.trackingNumber).toBe("9407110200000000000001");
    expect(manual.document.mailDate).toBe("2026-12-02");
    expect(manual.signature.id).toBeDefined();
    expect(manual.authorization.approval).toBe(true);
    expect(getDocument(doc.id)?.trackingNumber).toBe("9407110200000000000001");
    // The tracking log moved to Dispute Sent from the mailing evidence.
    const sentRow = manual.trackingLog?.rows.find((r) => r.findingId === doc.findingIds[0]);
    expect(sentRow?.status).toBe("Dispute Sent");
    expect(sentRow?.trackingNumber).toBe("9407110200000000000001");
    expect(verifyActivityLog()).toBe(true);
    void trackingLog;
    // A package without identity images cannot be sent at all.
    const run2 = fx01Run();
    const set2 = prepareConfirmationSet(run2, "test-3");
    const draft2 = draftPackage({ run: run2, confirmationSet: set2, profile: SYNTHETIC_CONSUMER, identityEnclosures: NO_ENCLOSURES });
    const draftDoc = draft2.documents.find((d) => d.letter === "D" && d.bureau === "Experian")!;
    openDocument(draftDoc.id);
    await expect(
      signAndSend({
        documentId: draftDoc.id,
        consumerId: "test-3",
        signatureText: "Alex Morgan",
        method: "typed",
        statementChecked: true,
        mailVia: "manual",
        trackingNumber: "9407110200000000000002",
        mailDate: "2026-12-02",
      }),
    ).rejects.toThrow(/NOT MAIL-READY/);
  });

  it("Test 16 (regression) — no block request is drafted until the § 1681c-2 elements are in hand", () => {
    const run = fx01Run();
    const notMine = knowledgeFinding({
      id: "F-NOTMINE01",
      fieldName: "account",
      reportedValue: "Old Store Card, ending 3333",
      detail: "The consumer says this account is not theirs.",
      needsConfirmation: true,
      faceOfReport: false,
    });
    const runI: AuditRun = { ...run, findings: [...run.findings, notMine] };
    const set = buildConfirmationCards(runI, "test-3");
    const card = set.cards.find((c) => c.findingId === notMine.id)!;
    expect(card.question).toBe("Is this account yours?");
    // "Not mine" with only one element: no Doc I.
    const partial = answerCard(set, card.id, "no", { identityTheft: { ftcReport: true } });
    const partialDraft = draftDocuments({ run: runI, confirmationSet: partial, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    expect(partialDraft.documents.some((d) => d.letter === "I")).toBe(false);
    // All four elements in hand: Doc I is produced, and the item is
    // not also disputed in Doc D to the same bureau.
    const complete = answerCard(set, card.id, "no", {
      identityTheft: { ftcReport: true, policeReport: true, proofOfIdentity: true, statementNotMine: true },
    });
    const fullDraft = draftDocuments({ run: runI, confirmationSet: complete, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    const docI = fullDraft.documents.find((d) => d.letter === "I")!;
    expect(docI).toBeDefined();
    expect(docI.qualityGate.passed).toBe(true);
    expect(docI.body).toMatch(/1681c-2/);
    for (const d of fullDraft.documents) {
      if (d.letter === "D") expect(d.findingIds).not.toContain(notMine.id);
    }
  });

  it("FX-07/08/09/10 — response audit: verified-no-substance proposes Doc J; deletion with updated report closes the item; frivolous notice is checked; reinsertion flags attorney referral", () => {
    const run = fx01Run();
    const finding = run.findings.find((f) => f.bureau === "Experian")!;
    const log = openTrackingLog(run, "test-3");
    const row = log.rows.find((r) => r.findingId === finding.id)!;
    const base = {
      findings: [finding],
      trackingRow: row,
      receivedByDeadline: true,
      writtenResultsWithReport: false,
      evidenceConsidered: false,
      stillReportedUnchanged: true,
      newlyReported: [] as string[],
      remainingInaccuracies: ["The balance is still reported as $410."],
      previouslyDeleted: false,
    };
    // FX-07: verified, no substance → Doc J proposed, issue unanswered.
    const audit07 = auditResponse({ ...base, response: { ...FX_07_RESPONSE, findingIds: [finding.id] } });
    expect(audit07.issuesUnanswered).toContain(finding.id);
    expect(audit07.proposedDocuments).toContain("J");
    expect(audit07.nextSteps.join(" ")).toMatch(/1681i\(a\)\(7\)/);
    // FX-08: deleted + updated report enclosed → Corrected/Deleted.
    expect(outcomeFromResponse({ ...FX_08_RESPONSE, findingIds: [finding.id] })).toBe("Corrected-Deleted");
    // The same claim without the enclosed report does NOT close it.
    expect(outcomeFromResponse({ ...FX_08_RESPONSE, findingIds: [finding.id], updatedReportEnclosed: false })).toBe("Response Received");
    // FX-09: frivolous with notice — notice requirements recorded.
    const audit09 = auditResponse({ ...base, response: { ...FX_09_RESPONSE, findingIds: [finding.id] } });
    expect(audit09.frivolousDetermination).toEqual({ claimed: true, noticeRequirementsMet: true });
    // FX-10: reinsertion without notice → attorney referral.
    const audit10 = auditResponse({
      ...base,
      response: { ...FX_10_RESPONSE, findingIds: [finding.id] },
      previouslyDeleted: true,
    });
    expect(audit10.reinsertionDetected).toBe(true);
    expect(audit10.attorneyReferralFlag).toBe(true);
    const esc = proposeEscalation({ findingId: finding.id, audit: audit10, pastDeadlineNoResponse: false, verifiedWithoutSubstance: false });
    expect(esc?.step).toBe("attorney_referral");
  });

  it("FX-11 — the § 1692g 30-day window decides the collector letter", () => {
    expect(collectorWindow(FX_11_TIMELY_NOTICE_DATE, FX_11_TODAY)).toEqual({ timely: true, daysSince: 19 });
    expect(collectorWindow(FX_11_LATE_NOTICE_DATE, FX_11_TODAY)).toEqual({ timely: false, daysSince: 80 });
    const run = fx01Run();
    const collectorFinding = knowledgeFinding({
      id: "F-COLL0001",
      bureau: "Experian",
      fieldName: "collection_balance",
      reportedValue: "$410",
      detail: "A collection account is reported by a collector.",
      recipient: "Collector",
      needsConfirmation: false,
      faceOfReport: true,
    });
    const runC: AuditRun = { ...run, findings: [...run.findings, collectorFinding] };
    const set = buildConfirmationCards(runC, "test-3");
    const collectorCard = set.cards.find((c) => c.findingId === collectorFinding.id)!;
    // The consumer-debt gate (fdcpa-1692c): a collector finding is
    // never pre-marked ready, even though the defect is visible on
    // the face of the report. It asks whether this is a consumer debt
    // being collected by a debt collector, and no collector letter is
    // drafted until the consumer answers "yes".
    expect(collectorCard.question).toMatch(/consumer debt being collected by a debt collector/);
    expect(collectorCard.answer).toBeNull();
    expect(cardIsDisputable(collectorCard)).toBe(false);
    const unanswered = draftDocuments({
      run: runC,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      collectorValidationNoticeDates: new Map([[collectorFinding.id, FX_11_TIMELY_NOTICE_DATE]]),
      todayIso: FX_11_TODAY,
    });
    expect(unanswered.documents.find((d) => d.letter === "H")).toBeUndefined();
    const answered = answerCard(set, collectorCard.id, "yes");
    const timely = draftDocuments({
      run: runC,
      confirmationSet: answered,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      collectorValidationNoticeDates: new Map([[collectorFinding.id, FX_11_TIMELY_NOTICE_DATE]]),
      collectorAddresses: new Map([[collectorFinding.id, "P.O. Box 123, Springfield, IL 62701"]]),
      todayIso: FX_11_TODAY,
    });
    const docH = timely.documents.find((d) => d.letter === "H")!;
    expect(docH).toBeDefined();
    expect(docH.body).toMatch(/cease collection until you mail verification/);
    expect(docH.qualityGate.passed).toBe(true);
    // The letter is addressed to the real collector address, never
    // to a placeholder string.
    expect(docH.recipientAddress).toBe("P.O. Box 123, Springfield, IL 62701");
    expect(docH.body).not.toContain("Address shown on the validation notice");
    const late = draftDocuments({
      run: runC,
      confirmationSet: answered,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      collectorValidationNoticeDates: new Map([[collectorFinding.id, FX_11_LATE_NOTICE_DATE]]),
      collectorAddresses: new Map([[collectorFinding.id, "P.O. Box 123, Springfield, IL 62701"]]),
      todayIso: FX_11_TODAY,
    });
    const docHLate = late.documents.find((d) => d.letter === "H")!;
    expect(docHLate.body).toMatch(/outside the 30-day window/);
    expect(docHLate.body).toMatch(/reported as disputed/);
    // Answering "no" (not a consumer debt, or not a debt collector)
    // holds the item out: no collector letter at all.
    const declined = answerCard(set, collectorCard.id, "no");
    const noLetter = draftDocuments({
      run: runC,
      confirmationSet: declined,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      collectorValidationNoticeDates: new Map([[collectorFinding.id, FX_11_TIMELY_NOTICE_DATE]]),
      todayIso: FX_11_TODAY,
    });
    expect(noLetter.documents.find((d) => d.letter === "H")).toBeUndefined();
  });

  it("Doc E — TILA arguments go only to the creditor/assignee, and the gate accepts the verified TILA rows", () => {
    const run = fx01Run();
    // The TILA finding belongs to a real account in the run: Doc E
    // cc's the creditor by name (C-m5, P2). The old fixture id
    // ("AC-TEST0001") resolved to no account, so the letter used to
    // cc the literal word "Furnisher" — a placeholder, not a name.
    const experianAccount = run.accounts.find((a) => a.bureau === "Experian")!;
    expect(experianAccount).toBeDefined();
    const tilaFinding = knowledgeFinding({
      id: "F-TILA0001",
      accountPermanentId: experianAccount.permanentId,
      bureau: "Experian",
      fieldName: "account_type",
      reportedValue: "Revolving",
      detail: "The account terms are misstated against the creditor's own disclosures.",
      authorityIds: ["tila-1638", "fcra-1681i", "fcra-1681e-b"],
      needsConfirmation: false,
      faceOfReport: true,
    });
    const runT: AuditRun = { ...run, findings: [...run.findings, tilaFinding] };
    const set = buildConfirmationCards(runT, "test-3");
    const { documents } = draftDocuments({ run: runT, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    const docE = documents.find((d) => d.letter === "E")!;
    expect(docE).toBeDefined();
    expect(docE.body).toMatch(/TILA arguments in this section are addressed to the creditor and assignee/);
    expect(docE.body).toContain(`cc: ${experianAccount.creditor}`);
    expect(docE.qualityGate.passed).toBe(true);
    expect(documents.filter((d) => d.letter === "D" && d.bureau === "Experian")[0].findingIds).not.toContain(tilaFinding.id);
  });

  it("Session 3 plumbing — migration 0004 additive, store round-trip, prior audit still green", async () => {
    const m = MIGRATIONS.find((x) => x.version === "0004");
    expect(m).toBeDefined();
    expect(m!.additive).toBe(true);
    expect(m!.name).toBe("session3_documents");
    const run = fx01Run();
    expect(run.findings.length).toBe(4);
    expect(run.qualityGate.passed).toBe(true);
    const clean = runAudit({ consumerId: "test-3-clean", reports: FX_02 });
    expect(clean.findings).toEqual([]);
    const set = prepareConfirmationSet(run, "test-3");
    expect(set.cards.length).toBe(4);
    const { documents } = draftPackage({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
    expect(documents.length).toBeGreaterThan(0);
    for (const doc of documents) expect(doc.qualityGate.passed).toBe(true);
  });
});
