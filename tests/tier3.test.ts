import { describe, it, expect } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import type { AuditRun, Finding, ReportDocument } from "@/lib/audit/types";
import { mapAuthorities, scanDeliverableText } from "@/lib/audit/legal";
import { buildConfirmationCards, answerCard, cardIsDisputable, reviewSet, looksAccurateCount } from "@/lib/documents/confirmation";
import { draftDocuments, dataElementReview, itemBlock } from "@/lib/documents/drafting";
import { runDocumentQualityGate } from "@/lib/documents/quality";
import { signDocument, recordDocumentOpened } from "@/lib/documents/signing";
import {
  auditResponse,
  buildAgComplaint,
  buildCfpbComplaint,
  complaintCategory,
  computeResponseDiff,
  proposeEscalation,
  repeatDisputeBlocked,
} from "@/lib/documents/responses";
import {
  buildEscalationStrategy,
  draftComplaintDocuments,
  draftVerificationRequest,
} from "@/lib/documents/escalation";
import {
  certifiedMailDeliveryWindow,
  groupSameDayPackages,
  mailChecklist,
  mailingInstructions,
} from "@/lib/documents/mailing";
import { renderLetterHtml } from "@/lib/documents/render-html";
import { classifyModeB, generateModeBLetter } from "@/lib/documents/mode-b";
import { openTrackingLogForAudit } from "@/lib/documents/engine";
import {
  answerConfirmation,
  draftPackage,
  prepareConfirmationSet,
  recordResponse,
  regenerateByLetter,
  signAndSend,
} from "@/lib/documents/engine";
import { SYNTHETIC_CONSUMER, FX_07_RESPONSE } from "@/lib/documents/fixtures";
import { clearAudits, saveAudit } from "@/lib/audit/store";
import { clearDocumentsStore, getConfirmationSet, getDocument, getSavedSignature, listDocuments, listTrackingLogs, saveDocument, saveTrackingLog } from "@/lib/documents/store";
import { markDocumentSent } from "@/lib/documents/tracking";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";

const ENCLOSURES = { photoId: true, proofOfAddress: true };
const IMAGE_KEYS = { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" };

function fx01Run(): AuditRun {
  clearAudits();
  clearDocumentsStore();
  return runAudit({ consumerId: "test-3", reports: FX_01 });
}

/** A synthetic knowledge-dependent finding, built on an FX-01 account. */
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

function trackingRowFor(run: AuditRun, findingId: string) {
  const finding = run.findings.find((f) => f.id === findingId)!;
  return {
    auditId: run.id,
    findingId,
    accountName: "",
    accountLastFour: "",
    bureau: finding.bureau,
    type: "",
    lastDateOfActivity: null,
    furnisherAddress: null,
    status: "Dispute Sent" as const,
    dateSent: "2026-11-10",
    deliveryMethod: "USPS Certified Mail",
    trackingNumber: "9407110200000000000001",
    dateReceived: "2026-11-14",
    responseDeadline: "2026-12-14",
    responseDeadlineBasis: "35 days from confirmed delivery",
    disputeRound: 1,
    progressNotes: [],
  };
}

/** One Revolving account, balance over its limit, assigned from an
 *  original creditor — the facts that support a TILA argument. */
function overLimitReports(): ReportDocument[] {
  const account = {
    creditor: "First Bank Card",
    accountLastFour: "1234",
    accountType: "Revolving",
    responsibility: "Individual",
    status: "Open",
    paymentStatus: "Current",
    balance: 2500,
    highCredit: 5000,
    creditLimit: 2000,
    pastDue: 0,
    dateOpened: "2019-03-01",
    dateOfLastPayment: "2026-10-15",
    dateReported: "2026-11-01",
    originalCreditor: "Jordan Bank",
  };
  const content = {
    personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-07-22" },
    addresses: [{ street: "123 Main St", city: "Springfield", state: "IL", zip: "62701", current: true }],
    accounts: [account],
    inquiries: [],
    publicRecords: [],
  };
  return [
    { bureau: "Experian", reportDate: "2026-11-10", reportNumber: "T3-EXP", pages: [{ pageNumber: 1, readable: true }], content },
  ] as ReportDocument[];
}

describe("Tier 3 — S3-01 retired-claims detector (Session 3, §2, test 6)", () => {
  const blocked = [
    ["high balance / original amount on an installment loan", "The high balance on this installment loan is prohibited by federal law."],
    ["inquiry unlawful because no account was opened", "This inquiry is unlawful because no account was ever opened."],
    ["stale date reported on a closed account", "The date reported is stale on this closed account, which is a violation."],
    ["every direct dispute triggers § 1681s-2(b)", "Every direct consumer dispute triggers § 1681s-2(b) duties."],
    ["any access beyond this dispute is an impermissible purpose", "Any access to my file beyond this dispute is an impermissible purpose."],
    ["bureau must certify accuracy of the remaining file", "The bureau must certify the accuracy of the remaining file."],
    ["per-violation multiplier as settled law", "You are entitled to $1,000 per violation."],
  ] as const;
  for (const [label, text] of blocked) {
    it(`blocks: ${label}`, () => {
      const failures = scanDeliverableText(text);
      expect(failures.length).toBeGreaterThan(0);
      expect(failures.join(" ")).toMatch(/Retired claim/);
    });
  }

  it("passes the legitimate request-form wording (letters only request written confirmation)", () => {
    expect(scanDeliverableText("I request written confirmation of the accuracy of my file.")).toEqual([]);
  });

  it("passes a neutral mention of per-violation damages with no amount and no entitlement", () => {
    expect(scanDeliverableText("Statutory damages may be assessed per violation under some provisions.")).toEqual([]);
  });
});

describe("Tier 3 — S3-06 Doc E (FCRA/TILA hybrid, §11.3 E)", () => {
  it("mapAuthorities assigns TILA only on a furnisher-routed credit-account terms finding", () => {
    const base = { section: "6.2", tag: "M2-STRUCT-LOGIC", fieldName: "balance", recipient: "CRA+Furnisher" as const, accountType: "Revolving", originalCreditor: "Jordan Bank" };
    const ids = mapAuthorities(base);
    expect(ids).toContain("tila-1638");
    expect(ids).toContain("tila-1641");
    // Plain-CRA recipient: TILA is never asserted against a CRA.
    expect(mapAuthorities({ ...base, recipient: "CRA" })).not.toContain("tila-1638");
    // Not a terms field, not a credit account, not an account at all.
    expect(mapAuthorities({ ...base, fieldName: "inquiry" })).not.toContain("tila-1638");
    expect(mapAuthorities({ ...base, accountType: "Public Record" })).not.toContain("tila-1638");
    expect(mapAuthorities({ ...base, section: "6.5", fieldName: "balance" })).not.toContain("tila-1638");
    // A §6.8 cross-bureau lead is about the bureaus' records, not the creditor's disclosures.
    expect(mapAuthorities({ ...base, section: "6.8" })).not.toContain("tila-1638");
    // No assignee without an original creditor.
    expect(mapAuthorities({ ...base, originalCreditor: undefined })).not.toContain("tila-1641");
  });

  it("Doc E fires from a real audit: over-limit Revolving balance + documentary proof + original creditor", () => {
    clearAudits();
    clearDocumentsStore();
    const first = runAudit({ consumerId: "test-tila", reports: overLimitReports() });
    const balance = first.findings.find((f) => f.fieldName === "balance")!;
    expect(balance).toBeDefined();
    // Without proof the finding is CRA-only and carries no TILA authority.
    expect(balance.authorityIds).not.toContain("tila-1638");
    const run = runAudit({
      consumerId: "test-tila",
      reports: overLimitReports(),
      documentaryProofItemIds: [balance.itemPermanentId],
    });
    const tilaFinding = run.findings.find((f) => f.fieldName === "balance")!;
    expect(tilaFinding.recipient).toBe("CRA+Furnisher");
    expect(tilaFinding.authorityIds).toContain("tila-1638");
    expect(tilaFinding.authorityIds).toContain("tila-1641");
    expect(run.qualityGate.passed).toBe(true);
    const set = buildConfirmationCards(run, "test-tila");
    const card = set.cards.find((c) => c.findingId === tilaFinding.id)!;
    expect(cardIsDisputable(card)).toBe(true);
    const { documents } = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES, identityImageKeys: IMAGE_KEYS });
    const docE = documents.find((d) => d.letter === "E")!;
    expect(docE).toBeDefined();
    expect(docE.qualityGate.passed).toBe(true);
    expect(docE.body).toMatch(/First Bank Card/);
    expect(docE.body).toMatch(/15 U\.S\.C\. § 1638/);
  });
});

describe("Tier 3 — S3-07/09/10/15 unreachable documents (§11.3 F/J/K, §12, §14 I)", () => {
  it("Doc F: 'What happened' is grouped by the four §12 categories, with account, furnisher, dates, and response", () => {
    const run = fx01Run();
    const findings = [
      knowledgeFinding({ id: "F-DEROG", section: "6.2", fieldName: "balance", reportedValue: "$2,500", detail: "Balance is wrong on a charged-off account.", authorityIds: ["fcra-1681i"] }),
      knowledgeFinding({ id: "F-PR", section: "6.6", fieldName: "public_record", reportedValue: "Judgment", detail: "A judgment that is not mine.", authorityIds: ["fcra-1681i"] }),
      knowledgeFinding({ id: "F-LATE", section: "6.2", fieldName: "late_payment", reportedValue: "30 days late", detail: "Late mark on a payment made on time.", authorityIds: ["fcra-1681i"] }),
      knowledgeFinding({ id: "F-INQ", section: "6.5", fieldName: "inquiry", reportedValue: "Inquiry by Unknown Bank", detail: "An inquiry with no account opened.", authorityIds: ["fcra-1681b"] }),
    ];
    expect(complaintCategory(findings[0])).toBe("Derogatory Accounts");
    expect(complaintCategory(findings[1])).toBe("Public Records");
    expect(complaintCategory(findings[2])).toBe("Late Payments");
    expect(complaintCategory(findings[3])).toBe("Inquiries");
    const { body } = buildCfpbComplaint({
      profile: SYNTHETIC_CONSUMER,
      companyName: "Old Store Card",
      findings,
      priorDisputeDates: [{ dateSent: "2026-11-10", dateReceived: "2026-11-14", response: "Verified without substance." }],
      desiredResolution: "Delete the inaccurate items and report the result in writing.",
      confirmedHarm: null,
      creditorByFinding: new Map(findings.map((f) => [f.id, "Old Store Card"])),
    });
    for (const heading of ["Derogatory Accounts", "Public Records", "Late Payments", "Inquiries"]) {
      expect(body).toContain(heading);
    }
    expect(body).toContain("Old Store Card");
    expect(body).toContain("2026-11-10");
    expect(body).toContain("Verified without substance.");
  });

  it("Doc F/K: one per company per matter, only with consumer approval; a second request returns the existing document", () => {
    const run = fx01Run();
    const set = prepareConfirmationSet(run, "test-3");
    const approval = [{ type: "F" as const, companyName: "Old Store Card" }];
    const first = draftComplaintDocuments({
      run,
      confirmationSetId: set.id,
      profile: SYNTHETIC_CONSUMER,
      approvals: approval,
      desiredResolution: "Delete the inaccurate items and report the result in writing.",
    });
    expect(first.documents.length).toBe(1);
    expect(first.documents[0].letter).toBe("F");
    expect(first.documents[0].qualityGate.passed).toBe(true);
    // No approval for this company: nothing is generated.
    const none = draftComplaintDocuments({
      run,
      confirmationSetId: set.id,
      profile: SYNTHETIC_CONSUMER,
      approvals: [],
      desiredResolution: "Delete the inaccurate items.",
    });
    expect(none.documents).toEqual([]);
    // Same approval again: the existing complaint, not a duplicate.
    const second = draftComplaintDocuments({
      run,
      confirmationSetId: set.id,
      profile: SYNTHETIC_CONSUMER,
      approvals: approval,
      desiredResolution: "Delete the inaccurate items and report the result in writing.",
    });
    expect(second.documents).toEqual([]);
    expect(second.existing.length).toBe(1);
    expect(second.existing[0].id).toBe(first.documents[0].id);
    // Doc K: same company, regulator complaint, gate passes (portal-filed, no postal address).
    const k = draftComplaintDocuments({
      run,
      confirmationSetId: set.id,
      profile: SYNTHETIC_CONSUMER,
      approvals: [{ type: "K" as const, companyName: "Old Store Card", regulatorName: "Illinois Attorney General" }],
      desiredResolution: "Delete the inaccurate items and report the result in writing.",
    });
    expect(k.documents.length).toBe(1);
    expect(k.documents[0].letter).toBe("K");
    expect(k.documents[0].body).toMatch(/ILLINOIS ATTORNEY GENERAL/);
    expect(k.documents[0].qualityGate.passed).toBe(true);
    // The AG builder carries facts, dates, prior disputes, documents, resolution sought.
    const { body } = buildAgComplaint({
      profile: SYNTHETIC_CONSUMER,
      companyName: "Old Store Card",
      regulatorName: "Illinois Attorney General",
      findings: run.findings.slice(0, 1),
      priorDisputeDates: [{ dateSent: "2026-11-10", dateReceived: "2026-11-14", response: "Verified." }],
      desiredResolution: "Delete the item.",
      confirmedHarm: null,
    });
    expect(body).toMatch(/FACTS/);
    expect(body).toMatch(/DATES AND PRIOR DISPUTES/);
    expect(body).toMatch(/RESOLUTION SOUGHT/);
    expect(body).toMatch(/DOCUMENTS TO ATTACH/);
  });

  it("Doc J: built from the response audit's unaddressed issues + new evidence, with the 15-day request language", () => {
    const run = fx01Run();
    const set = prepareConfirmationSet(run, "test-3");
    const finding = run.findings[0];
    const response = { ...FX_07_RESPONSE, findingIds: [finding.id] };
    const audit = auditResponse({
      response,
      findings: [finding],
      trackingRow: trackingRowFor(run, finding.id),
      receivedByDeadline: true,
      writtenResultsWithReport: false,
      evidenceConsidered: false,
      stillReportedUnchanged: true,
      previouslyDeleted: false,
    });
    expect(audit.issuesUnanswered).toContain(finding.id);
    const doc = draftVerificationRequest({
      run,
      confirmationSetId: set.id,
      profile: SYNTHETIC_CONSUMER,
      audit,
      bureau: finding.bureau,
      newEvidence: "Payoff letter dated 2026-10-01 showing a $0 balance.",
    });
    expect(doc).not.toBeNull();
    expect(doc!.letter).toBe("J");
    expect(doc!.body).toMatch(/within 15 days of my request/);
    expect(doc!.body).toMatch(/Payoff letter dated 2026-10-01/);
    expect(doc!.body).toMatch(/15 U\.S\.C\. § 1681i\(a\)\(7\)/);
    // Nothing unaddressed and no new evidence: no Doc J.
    const addressedAudit = { ...audit, issuesUnanswered: [] };
    expect(
      draftVerificationRequest({ run, confirmationSetId: set.id, profile: SYNTHETIC_CONSUMER, audit: addressedAudit, bureau: finding.bureau, newEvidence: null }),
    ).toBeNull();
  });

  it("Deliverable I: the Escalation Strategy is produced from escalation rows + response audits", () => {
    const run = fx01Run();
    const finding = run.findings[0];
    const strategy = buildEscalationStrategy({
      run,
      escalations: [{ id: "esc-1", findingId: finding.id, step: "cfpb_complaint", reason: "Verified without substance.", createdAt: "2026-12-06T00:00:00.000Z" }],
      responseAudits: [
        {
          id: "resp-audit-1",
          responseId: "FX-07",
          issuesAddressed: [],
          issuesUnanswered: [finding.id],
          evidenceCompared: "none",
          newlyReported: [],
          remainingInaccuracies: [finding.id],
          dutiesSatisfied: { timeliness: true, writtenResults: false, updatedReport: false, evidenceConsidered: false, disputeNotation: false, reinsertionNotice: false },
          frivolousDetermination: { claimed: false, noticeRequirementsMet: null },
          reinsertionDetected: false,
          attorneyReferralFlag: false,
          nextSteps: ["File a CFPB complaint."],
          proposedDocuments: ["F"],
        },
      ],
    });
    expect(strategy.entries.length).toBe(1);
    expect(strategy.entries[0].currentStep).toBe("cfpb_complaint");
    expect(strategy.entries[0].nextDocument).toBe("F");
    expect(strategy.entries[0].reason).toMatch(/Verified without substance/);
    expect(strategy.summary).toMatch(/1 item\(s\) on the escalation ladder/);
    const empty = buildEscalationStrategy({ run, escalations: [], responseAudits: [] });
    expect(empty.entries).toEqual([]);
    expect(empty.summary).toMatch(/No escalations are open/);
  });
});

describe("Tier 3 — S3-02 confirmation cards (VI.4, test 26)", () => {
  it("orders cards by impact on the consumer's stated goal, then by severity", () => {
    const run = fx01Run();
    const balance = knowledgeFinding({ id: "F-BAL", fieldName: "balance", reportedValue: "$2,500", detail: "Balance is wrong.", severity: "Low" });
    const derogatory = knowledgeFinding({ id: "F-DER", fieldName: "date_of_first_delinquency", reportedValue: "2021-05-01", detail: "Charge-off account past its reporting period.", severity: "Low" });
    const run2: AuditRun = { ...run, findings: [balance, derogatory] };
    const noGoal = buildConfirmationCards(run2, "test-3");
    // Same severity, no goal: insertion order is kept.
    expect(noGoal.cards.map((c) => c.findingId)).toEqual(["F-BAL", "F-DER"]);
    // Goal "home": the derogatory item outranks the plain balance item.
    const withGoal = buildConfirmationCards(run2, "test-3", "home");
    expect(withGoal.cards.map((c) => c.findingId)).toEqual(["F-DER", "F-BAL"]);
  });

  it("the answer route accepts a supplementary §7 questionId and regenerates documents from it", async () => {
    const run = fx01Run();
    const late = knowledgeFinding({ id: "F-LATE0001", detail: "Status says late, but the payment history is all OK.", reportedValue: "Late" });
    const runWithLate: AuditRun = { ...run, findings: [...run.findings, late] };
    saveAudit(runWithLate);
    const set = prepareConfirmationSet(runWithLate, "test-3");
    const lateCard = set.cards.find((c) => c.findingId === late.id)!;
    answerConfirmation(set.id, lateCard.id, "no");
    draftPackage({
      run: runWithLate,
      confirmationSet: getConfirmationSet(set.id)!,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: IMAGE_KEYS,
    });
    const balanceQ = lateCard.questions.find((q) => q.question === "Is the balance accurate?")!;
    const session = createSession("test-3");
    const res = await import("@/app/api/documents/confirmations/answer/route").then(({ POST }) =>
      POST(
        new Request("http://localhost/api/documents/confirmations/answer", {
          method: "POST",
          body: JSON.stringify({ setId: set.id, cardId: lateCard.id, answer: "no", questionId: balanceQ.id, sessionId: session.id }),
        }),
      ),
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.regenerated.length).toBeGreaterThan(0);
    expect(data.regenerated.find((r: { documentId: string }) => r.documentId)).toBeDefined();
  });

  it("the review shows a 'looks accurate' count alongside ready and held", () => {
    const run = fx01Run();
    const set = buildConfirmationCards(run, "test-3");
    const review = reviewSet(set, run);
    // FX-01 has three distinct accounts; only Old Store Card carries
    // findings — First Bank Card and Auto Finance look accurate.
    expect(review.looksAccurate).toBe(2);
    expect(review.ready.length).toBe(3);
    expect(review.held.length).toBe(1);
    // Without a run the count is honestly 0, not invented.
    expect(reviewSet(set).looksAccurate).toBe(0);
    expect(looksAccurateCount(run)).toBe(2);
  });

  it("changing an answer regenerates every document that used it, with a real version bump", async () => {
    const run = fx01Run();
    const late = knowledgeFinding({ id: "F-LATE0001", detail: "Status says late, but the payment history is all OK.", reportedValue: "Late" });
    const runWithLate: AuditRun = { ...run, findings: [...run.findings, late] };
    saveAudit(runWithLate);
    const set = prepareConfirmationSet(runWithLate, "test-3");
    const lateCard = set.cards.find((c) => c.findingId === late.id)!;
    const answered = answerConfirmation(set.id, lateCard.id, "no");
    expect(answered.set.cards.find((c) => c.id === lateCard.id)?.answer).toBe("no");
    const { documents } = draftPackage({
      run: runWithLate,
      confirmationSet: answered.set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: IMAGE_KEYS,
    });
    const lateDoc = documents.find((d) => d.findingIds.includes(late.id))!;
    expect(lateDoc.version).toBe(1);
    // Answer a supplementary §7 question: the letter regenerates as version 2.
    const balanceQuestion = lateCard.questions.find((q) => q.question === "Is the balance accurate?")!;
    const changed = answerConfirmation(set.id, lateCard.id, "no", { questionId: balanceQuestion.id });
    expect(changed.regenerated.length).toBeGreaterThan(0);
    const regenerated = changed.regenerated.find((r) => r.documentId === lateDoc.id)!;
    expect(regenerated.version).toBe(2);
    expect(getDocument(lateDoc.id)!.version).toBe(2);
    // Now answer the primary question the other way: the item is
    // accurate after all, so its letter can no longer be regenerated
    // and is removed rather than left stale.
    const removed = answerConfirmation(set.id, lateCard.id, "yes");
    expect(removed.removed.some((r) => r.documentId === lateDoc.id)).toBe(true);
    expect(getDocument(lateDoc.id)).toBeUndefined();
  });
});

describe("Tier 3 — S3-03 §7 confirmation checklist", () => {
  it("asks the full per-item set, and a balance finding is asked whether the balance is accurate", () => {
    const run = fx01Run();
    const balance = knowledgeFinding({ id: "F-BAL0001", fieldName: "balance", reportedValue: "$2,500", detail: "Balance is wrong.", needsConfirmation: true });
    const run2: AuditRun = { ...run, findings: [...run.findings, balance] };
    const set = buildConfirmationCards(run2, "test-3");
    const card = set.cards.find((c) => c.findingId === balance.id)!;
    expect(card.question).toBe("Is the balance accurate?");
    const questions = card.questions.map((q) => q.question);
    for (const expected of [
      "Is this account yours?",
      "Did you open it?",
      "Is the balance accurate?",
      "Were the reported late payments late?",
      "Has it been paid, settled, or discharged?",
      "Previously disputed?",
      "Response received?",
      "Documents available?",
    ]) {
      expect(questions).toContain(expected);
    }
    expect(card.questions.length).toBe(8);
    // Answering the balance question "no" (it is the primary
    // question on a balance finding) confirms the defect.
    const answered = answerCard(set, card.id, "no");
    expect(cardIsDisputable(answered.cards.find((c) => c.id === card.id)!)).toBe(true);
    // A supplementary answer alone is recorded on the §7 set without
    // changing the primary answer.
    const balanceQ = card.questions.find((q) => q.question === "Is the balance accurate?")!;
    const supplementary = answerCard(set, card.id, "no", { questionId: balanceQ.id });
    const after = supplementary.cards.find((c) => c.id === card.id)!;
    expect(after.questions.find((q) => q.id === balanceQ.id)?.answer).toBe("no");
    expect(after.answer).toBeNull();
  });
});

describe("Tier 3 — S3-05 §11.2 DATA-ELEMENT REVIEW", () => {
  it("lists every element the report shows as consistent or inconsistent — with a reason", () => {
    const run = fx01Run();
    const account = run.accounts.find((a) => a.creditor === "Old Store Card")!;
    const finding = run.findings.find((f) => f.accountPermanentId === account.permanentId && f.fieldName === "date_of_first_delinquency")!;
    const review = dataElementReview(finding, account.input);
    expect(review).not.toBeNull();
    // Only elements the report shows are listed: this account shows
    // status, responsibility, DOFD, balance, past due, high credit,
    // and date reported — it shows no payment rating, payment amount,
    // or special comment, so those are omitted, not invented.
    for (const element of ["status", "responsibility", "DOFD", "balance", "past due", "high credit", "date reported"]) {
      expect(review!).toContain(element);
    }
    for (const element of ["payment rating", "payment amount", "special comment"]) {
      expect(review!).not.toContain(element);
    }
    expect(review!).toMatch(/DOFD: inconsistent — /);
    expect(review!).toMatch(/balance: consistent/);
    const block = itemBlock(finding, null, undefined, undefined, account.input);
    expect(block).toContain("DATA-ELEMENT REVIEW");
    expect(block).toContain("status:");
  });

  it("omits elements the report does not show", () => {
    const finding = knowledgeFinding({ id: "F-NOACCT", fieldName: "status", reportedValue: "Late", detail: "Status is wrong." });
    expect(dataElementReview(finding, null)).toBeNull();
  });
});

describe("Tier 3 — S3-04 §11.1 mail-ready format", () => {
  it("renders printable HTML at 8.5x11 with print CSS and the text layout", () => {
    const run = fx01Run();
    const set = buildConfirmationCards(run, "test-3");
    const { documents } = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES, identityImageKeys: IMAGE_KEYS });
    const doc = documents[0];
    const { html, imagesMissing } = renderLetterHtml(doc, { identityImages: {} });
    expect(html).toContain("@page");
    expect(html).toContain("8.5in 11in");
    expect(html).toContain("Georgia");
    expect(html).toContain(doc.title);
    // No placeholder image is ever output.
    expect(html).not.toContain("placeholder");
    expect(html).not.toContain("<img");
    // Identity images that exist are embedded at the spec sizes.
    const dataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const withImages = renderLetterHtml(doc, { identityImages: { photoId: dataUrl, proofOfAddress: dataUrl } });
    expect(withImages.html).toContain(dataUrl);
    expect(withImages.html).toContain("6.5in");
    expect(withImages.html).toContain("7.5in");
    expect(withImages.imagesMissing).toEqual([]);
    // A claimed image whose bytes cannot be resolved is reported missing, never faked.
    const missing = renderLetterHtml(doc, { identityImages: {} });
    expect(missing.imagesMissing).toEqual(["photoId", "proofOfAddress"]);
  });

  it("uses the bureau dispute address printed on the report when one appears", () => {
    const run = fx01Run();
    const runWithAddress: AuditRun = {
      ...run,
      reports: run.reports.map((r) => (r.bureau === "Experian" ? { ...r, bureauDisputeAddress: "P.O. Box 4500, Allen, TX 75013" } : r)),
    };
    const set = buildConfirmationCards(runWithAddress, "test-3");
    const { documents } = draftDocuments({ run: runWithAddress, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES, identityImageKeys: IMAGE_KEYS });
    const experian = documents.find((d) => d.bureau === "Experian" && d.letter === "D")!;
    expect(experian.recipientAddress).toBe("P.O. Box 4500, Allen, TX 75013");
    const equifax = documents.find((d) => d.bureau === "Equifax" && d.letter === "D")!;
    expect(equifax.recipientAddress).not.toBe("P.O. Box 4500, Allen, TX 75013");
  });

  it("the draft route refuses attestation without the uploaded image keys (400)", async () => {
    const run = fx01Run();
    const set = prepareConfirmationSet(run, "test-3");
    // FA-002: drafting needs the run owner's session; the session
    // carries a complete contact so the route reaches the
    // image-key check (the 400 under test) instead of the
    // profile-completeness 400.
    const session = createSession("test-3");
    session.contact.mailingFirstName = "Jordan";
    session.contact.mailingLastName = "Lee";
    session.contact.mailingStreet = "123 Main St";
    session.contact.mailingCity = "Springfield";
    session.contact.mailingState = "IL";
    session.contact.mailingZip = "62701";
    session.contact.email = "jordan.lee@example.com";
    session.contact.phone = "555-987-6543";
    session.contact.dateOfBirth = "1990-01-15";
    session.contact.ssnLastFour = "1234";
    const res = await import("@/app/api/documents/draft/route").then(({ POST }) =>
      POST(
        new Request("http://localhost/api/documents/draft", {
          method: "POST",
          body: JSON.stringify({
            auditRunId: run.id,
            setId: set.id,
            sessionId: session.id,
            identityEnclosures: { photoId: true, proofOfAddress: true },
          }),
        }),
      ),
    );
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toMatch(/no uploaded photo ID image key/);
  });

  it("the identity-images route fails honestly when S3 is not configured (503, never recorded as supplied)", async () => {
    __clearStoreForTests();
    const session = createSession("test-identity-consumer");
    const res = await import("@/app/api/documents/identity-images/route").then(({ POST }) =>
      POST(
        new Request("http://localhost/api/documents/identity-images", {
          method: "POST",
          body: JSON.stringify({
            sessionId: session.id,
            kind: "photo-id",
            fileName: "id.jpg",
            fileType: "image/jpeg",
            fileData: Buffer.from("fake-bytes").toString("base64"),
          }),
        }),
      ),
    );
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toMatch(/Supabase Storage is not configured/);
  });
});

describe("Tier 3 — S3-11/S3-12 package honesty (§11.4)", () => {
  it("derives the checklist from real artifacts: marked pages false until page crops exist", () => {
    const run = fx01Run();
    const set = buildConfirmationCards(run, "test-3");
    const { documents } = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES, identityImageKeys: IMAGE_KEYS });
    const doc = documents.find((d) => d.letter === "D")!;
    const checklist = mailChecklist(doc);
    const marked = checklist.find((c) => c.item === "Marked report pages for this recipient")!;
    expect(marked.done).toBe(false);
    const evidence = checklist.find((c) => c.item === "Supporting evidence listed in the letter")!;
    expect(evidence.done).toBe(true);
    const signed = checklist.find((c) => c.item === "Signed letter")!;
    expect(signed.done).toBe(false);
  });

  it("produces the §11.4 mailing instructions", () => {
    const instructions = mailingInstructions();
    expect(instructions.join(" ")).toMatch(/Print on white paper; send copies and keep the originals/);
    expect(instructions.join(" ")).toMatch(/mail all bureau envelopes the same day/i);
    // C-m3 (P2): the uncited "35 days of confirmed delivery" line is
    // gone — the escalation line now names the receipt-based deadline
    // Tracking computes (30 days from receipt, 45 in the two cases
    // Tracking names), never a new number.
    expect(instructions.join(" ")).not.toMatch(/35 days/);
    expect(instructions.join(" ")).toMatch(/response deadline shown in Tracking/);
    expect(instructions.join(" ")).toMatch(/verified.*without substance.*Document J/);
    expect(instructions.join(" ")).toMatch(/reinvestigation period runs from the bureau's receipt/);
  });
});

describe("Tier 3 — S3-13/14/16/17/18 response and ordering (§12/§13/§9)", () => {
  it("computes response steps 5–6 from the response document: DOFD/status movement and remaining inaccuracies", () => {
    const run = fx01Run();
    const finding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    const { newlyReported, remainingInaccuracies } = computeResponseDiff({
      findings: [finding],
      responseValues: { [finding.id]: { reportedValue: finding.reportedValue, dofd: "2021-09-01" } },
    });
    expect(newlyReported.join(" ")).toMatch(/DOFD moved from 2017-01-01 to 2021-09-01 \(later — re-aging\)/);
    const unchanged = computeResponseDiff({
      findings: [finding],
      responseValues: { [finding.id]: { reportedValue: finding.reportedValue } },
    });
    expect(unchanged.newlyReported).toEqual([]);
    expect(unchanged.remainingInaccuracies.length).toBe(1);
  });

  it("recordResponse updates EVERY covered finding's row and proposes one escalation per finding", async () => {
    const run = fx01Run();
    const set = prepareConfirmationSet(run, "test-3");
    const { trackingLog } = draftPackage({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: IMAGE_KEYS,
    });
    const covered = run.findings.slice(0, 2);
    const response = { ...FX_07_RESPONSE, findingIds: covered.map((f) => f.id) };
    const result = recordResponse({
      response,
      findings: covered,
      trackingRow: trackingRowFor(run, covered[0].id),
      receivedByDeadline: true,
      writtenResultsWithReport: false,
      evidenceConsidered: false,
      stillReportedUnchanged: true,
      previouslyDeleted: false,
      consumerId: "test-3",
    });
    expect(result.audit.issuesUnanswered).toEqual(expect.arrayContaining(covered.map((f) => f.id)));
    // Both rows moved — not only the first.
    for (const finding of covered) {
      const row = result.trackingLog!.rows.find((r) => r.findingId === finding.id)!;
      expect(row.status).toBe("Response Received");
    }
    expect(result.escalations.length).toBe(covered.length);
    expect(trackingLog.id).toBe(result.trackingLog!.id);
  });

  it("attorney-referral triggers: unblocked identity-theft item after a complete §1681c-2 submission, and documented re-aging", () => {
    const run = fx01Run();
    const blockFinding = knowledgeFinding({ id: "F-BLOCK", remedy: "Block", section: "6.1", fieldName: "identity", reportedValue: "Alex Morgan", detail: "Identity theft item." });
    const audit = auditResponse({
      response: { ...FX_07_RESPONSE, findingIds: [blockFinding.id] },
      findings: [blockFinding],
      trackingRow: trackingRowFor(run, run.findings[0].id),
      receivedByDeadline: true,
      writtenResultsWithReport: false,
      evidenceConsidered: false,
      stillReportedUnchanged: true,
      previouslyDeleted: false,
      identityTheftBlockSubmitted: true,
    });
    expect(audit.attorneyReferralFlag).toBe(true);
    // Without the submission, the same item does not trigger.
    const noSubmission = auditResponse({
      response: { ...FX_07_RESPONSE, findingIds: [blockFinding.id] },
      findings: [blockFinding],
      trackingRow: trackingRowFor(run, run.findings[0].id),
      receivedByDeadline: true,
      writtenResultsWithReport: false,
      evidenceConsidered: false,
      stillReportedUnchanged: true,
      previouslyDeleted: false,
    });
    expect(noSubmission.attorneyReferralFlag).toBe(false);
    // Re-aging through the computed diff.
    const dofdFinding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    const reagingAudit = auditResponse({
      response: { ...FX_07_RESPONSE, findingIds: [dofdFinding.id] },
      findings: [dofdFinding],
      trackingRow: trackingRowFor(run, dofdFinding.id),
      receivedByDeadline: true,
      writtenResultsWithReport: true,
      evidenceConsidered: true,
      stillReportedUnchanged: false,
      previouslyDeleted: false,
      responseValues: { [dofdFinding.id]: { reportedValue: dofdFinding.reportedValue, dofd: "2021-09-01" } },
    });
    expect(reagingAudit.newlyReported.join(" ")).toMatch(/re-aging/);
    expect(reagingAudit.attorneyReferralFlag).toBe(true);
    const escalation = proposeEscalation({
      findingId: dofdFinding.id,
      audit: reagingAudit,
      pastDeadlineNoResponse: false,
      verifiedWithoutSubstance: false,
      reagingDocumented: true,
    });
    expect(escalation?.step).toBe("attorney_referral");
    expect(escalation?.reason).toMatch(/re-aging/);
  });

  it("the tracking log opens at audit completion, with every item 'Not Started', and drafting reuses it", () => {
    const run = fx01Run();
    const log = openTrackingLogForAudit(run, "test-3");
    expect(log.rows.length).toBe(run.findings.length);
    for (const row of log.rows) expect(row.status).toBe("Not Started");
    // Idempotent: a second call returns the same log, never a duplicate.
    expect(openTrackingLogForAudit(run, "test-3").id).toBe(log.id);
    const set = prepareConfirmationSet(run, "test-3");
    const { trackingLog } = draftPackage({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: IMAGE_KEYS,
    });
    expect(trackingLog.id).toBe(log.id);
  });

  it("regenerate-by-letter rebuilds one named document as a new version", () => {
    const run = fx01Run();
    const set = prepareConfirmationSet(run, "test-3");
    const { documents } = draftPackage({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: IMAGE_KEYS,
    });
    const doc = documents.find((d) => d.letter === "D")!;
    const regenerated = regenerateByLetter(doc.id);
    expect(regenerated.id).toBe(doc.id);
    expect(regenerated.version).toBe(2);
    expect(getDocument(doc.id)!.version).toBe(2);
  });

  it("the repeat-dispute guard blocks a restated allegation without new information, and allows it with new evidence", () => {
    const run = fx01Run();
    const set = prepareConfirmationSet(run, "test-3");
    const first = draftPackage({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: IMAGE_KEYS,
    });
    const doc = first.documents.find((d) => d.letter === "D")!;
    const findingId = doc.findingIds[0];
    // Mail it, so the tracking row leaves "Not Started".
    const mailed = { ...doc, trackingNumber: "9407110200000000000001", mailDate: "2026-11-10" };
    saveDocument(mailed);
    const log = listTrackingLogs().find((l) => l.auditRunId === run.id)!;
    saveTrackingLog(markDocumentSent(log, mailed, "2026-11-10"));
    const blocked = repeatDisputeBlocked({ findingId, trackingLog: listTrackingLogs().find((l) => l.auditRunId === run.id)! });
    expect(blocked).toMatch(/1681i\(a\)\(3\)/);
    expect(blocked).toMatch(/no new or relevant information/);
    // New evidence justifies the repeat.
    expect(repeatDisputeBlocked({ findingId, trackingLog: listTrackingLogs().find((l) => l.auditRunId === run.id)!, newEvidence: "Payoff letter dated 2026-10-01." })).toBeNull();
    // And drafting honors the guard: the finding is skipped on a fresh call.
    const second = draftPackage({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: IMAGE_KEYS,
      repeatDisputeGuard: { trackingLog: listTrackingLogs().find((l) => l.auditRunId === run.id)! },
    });
    expect(second.skipped.some((s) => s.findingId === findingId && /1681i\(a\)\(3\)/.test(s.reason))).toBe(true);
    for (const d of second.documents) expect(d.findingIds).not.toContain(findingId);
  });
});

describe("Tier 3 — S3-19 §3 Mode B targeted letter", () => {
  it("classifies the issue first, across the §13 classification set", () => {
    expect(classifyModeB("An inquiry appears even though I never applied for this account.")).toBe("Inquiry / Permissible Purpose");
    expect(classifyModeB("The date of first delinquency moved from 2021 to 2023.")).toBe("DOFD Missing or Changed (Re-Aging)");
    expect(classifyModeB("The balance is $2,500 but the past due amount is $2,500 too.")).toBe("Balance vs. Past-Due");
    expect(classifyModeB("My account shows a different balance at each bureau.")).toBe("Cross-Bureau Inconsistency");
    expect(classifyModeB("Something about this tradeline does not add up.")).toBe("other structural, logical, or temporal conflict");
  });

  it("uses only the supplied facts and drafts around an absent fact as an investigation demand", () => {
    const result = generateModeBLetter({
      profile: SYNTHETIC_CONSUMER,
      bureau: "Experian",
      bureauAddress: "P.O. Box 4500, Allen, TX 75013",
      issueContradiction: "The balance is wrong, but I do not know the correct balance.",
    });
    expect(result.classification).toBe("other structural, logical, or temporal conflict");
    expect(result.document.body).toContain("The balance is wrong, but I do not know the correct balance.");
    expect(result.document.body).toContain("Not reported");
    // No invented account, date, or amount.
    expect(result.document.body).not.toMatch(/\$\d{1,3}(,\d{3})*(\.\d{2})?/);
    // Consumer statement (2026-11-22): a free-text issue names no
    // stored account, field, reported value, or document, so those
    // are marked blanks — and the gate holds the letter until the
    // consumer completes them. Nothing is guessed to pass the gate.
    expect(result.document.body).toContain("I am submitting this dispute on my own behalf.");
    expect(result.document.body).toContain("[IDENTIFY THE ACCOUNT AND THE EXACT FIELD YOU DISPUTE]");
    expect(result.document.body).toContain("[LIST EACH SUPPORTING DOCUMENT YOU ARE ENCLOSING FOR THIS ITEM]");
    expect(result.qualityGate.passed).toBe(false);
    expect(result.qualityGate.failures.join(" ")).toMatch(/Unpermitted placeholder/);
    expect(result.mailingChecklist.length).toBeGreaterThan(0);
    expect(result.readiness).not.toMatch(/^MAIL-READY/);
  });

  it("the route states the classification first, then the letter, gate, and single-envelope checklist", async () => {
    const res = await import("@/app/api/documents/mode-b/route").then(({ POST }) =>
      POST(
        new Request("http://localhost/api/documents/mode-b", {
          method: "POST",
          body: JSON.stringify({
            consumer: SYNTHETIC_CONSUMER,
            bureau: "Experian",
            bureauAddress: "P.O. Box 4500, Allen, TX 75013",
            issueContradiction: "An inquiry appears even though I never applied for this account.",
          }),
        }),
      ),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.classification).toBe("Inquiry / Permissible Purpose");
    expect(data.letter).toContain("An inquiry appears even though I never applied for this account.");
    // Held until the consumer names the item, value and documents.
    expect(data.qualityGate.passed).toBe(false);
    expect(Array.isArray(data.mailingChecklist)).toBe(true);
    // A full SSN is rejected outright.
    const bad = await import("@/app/api/documents/mode-b/route").then(({ POST }) =>
      POST(
        new Request("http://localhost/api/documents/mode-b", {
          method: "POST",
          body: JSON.stringify({
            consumer: SYNTHETIC_CONSUMER,
            bureau: "Experian",
            bureauAddress: "P.O. Box 4500, Allen, TX 75013",
            issueContradiction: "My SSN is 123-45-6789 and the balance is wrong.",
          }),
        }),
      ),
    );
    expect(bad.status).toBe(400);
  });
});

describe("Tier 3 — S3-20/21/22/23/24/25 VI.6", () => {
  const DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  function signedDocSetup() {
    const run = fx01Run();
    const set = prepareConfirmationSet(run, "test-3");
    const { documents } = draftPackage({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: IMAGE_KEYS,
    });
    return { run, set, doc: documents.find((d) => d.letter === "D")! };
  }

  it("draw-a-signature: a drawn signature needs the canvas image; with it, signing works", () => {
    const { doc } = signedDocSetup();
    const opened = recordDocumentOpened(doc);
    const without = signDocument(opened, {
      signatureText: "Alex Morgan",
      method: "drawn",
      signatureImage: null,
      statementChecked: true,
      openedAt: opened.openedAt,
      consumerId: "test-3",
    });
    expect(without.ok).toBe(false);
    if (!without.ok) expect(without.error).toMatch(/draw your signature/);
    const withImage = signDocument(opened, {
      signatureText: "Alex Morgan",
      method: "drawn",
      signatureImage: DATA_URL,
      statementChecked: true,
      openedAt: opened.openedAt,
      consumerId: "test-3",
    });
    expect(withImage.ok).toBe(true);
    if (withImage.ok) expect(withImage.event.signatureImage).toBe(DATA_URL);
  });

  it("saved-signature reuse: saved on request, never auto-applied; per-document tap only", async () => {
    const { doc } = signedDocSetup();
    expect(getSavedSignature("test-3")).toBeUndefined();
    const { openDocument } = await import("@/lib/documents/engine");
    openDocument(doc.id);
    const result = await signAndSend({
      documentId: doc.id,
      consumerId: "test-3",
      signatureText: "Alex Morgan",
      method: "typed",
      saveSignature: true,
      statementChecked: true,
      mailVia: "manual",
      trackingNumber: "9407110200000000000001",
      mailDate: "2026-11-10",
    });
    expect(result.mail.status).toBe("mailed_manual");
    const saved = getSavedSignature("test-3")!;
    expect(saved.signatureText).toBe("Alex Morgan");
    // The next document does not carry the signature until the consumer taps to apply it.
    const { documents } = listDocuments().length > 0 ? { documents: listDocuments() } : { documents: [] };
    const other = documents.find((d) => d.id !== doc.id && d.letter === "D");
    if (other) expect(other.signature).toBeNull();
    // The delivery window is an estimate from the mail date (Tue 2026-11-10 → Thu 11-12 to Tue 11-17).
    expect(result.deliveryWindow).not.toBeNull();
    expect(result.deliveryWindow!.earliest).toBe("2026-11-12");
    expect(result.deliveryWindow!.latest).toBe("2026-11-17");
    expect(result.deliveryWindow!.label).toMatch(/estimate from the mail date/);
    expect(result.deliveryWindow!.label).toMatch(/Check your USPS tracking and record the delivery date/);
    expect(result.deliveryWindow!.label).not.toMatch(/We'll tell you the day it's delivered/);
  });

  it("same-day grouping: bureau envelopes mailed the same day form one batch", () => {
    const run = fx01Run();
    const set = prepareConfirmationSet(run, "test-3");
    const { documents } = draftPackage({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: IMAGE_KEYS,
    });
    const mailed = documents.map((d) => ({ ...d, mailDate: "2026-11-10", trackingNumber: "9407110200000000000001" }));
    const groups = groupSameDayPackages(mailed);
    expect(groups.length).toBe(1);
    expect(groups[0].mailDate).toBe("2026-11-10");
    expect(groups[0].bureauCount).toBe(3);
    const waiting = groupSameDayPackages(documents);
    expect(waiting.length).toBe(1);
    expect(waiting[0].mailDate).toBeNull();
  });

  it("download control: no archived letter answers 409; a foreign consumer answers 403", async () => {
    __clearStoreForTests();
    const session = createSession("test-3");
    const { doc } = signedDocSetup();
    const noArchive = await import("@/app/api/documents/[id]/download/route").then(({ GET }) =>
      GET(new Request(`http://localhost/api/documents/${doc.id}/download?sessionId=${session.id}`), { params: { id: doc.id } }),
    );
    expect(noArchive.status).toBe(409);
    const otherSession = createSession("other-consumer");
    const foreign = await import("@/app/api/documents/[id]/download/route").then(({ GET }) =>
      GET(new Request(`http://localhost/api/documents/${doc.id}/download?sessionId=${otherSession.id}`), { params: { id: doc.id } }),
    );
    expect(foreign.status).toBe(403);
  });

  it("notarization: the affidavit carries a notary block only when the consumer asks for it", () => {
    const run = fx01Run();
    const late = knowledgeFinding({ id: "F-LATE0001", detail: "Status says late, but the payment history is all OK.", reportedValue: "Late" });
    const runWithLate: AuditRun = { ...run, findings: [...run.findings, late] };
    const set0 = prepareConfirmationSet(runWithLate, "test-3");
    const lateCard = set0.cards.find((c) => c.findingId === late.id)!;
    const set = answerConfirmation(set0.id, lateCard.id, "no").set;
    const plain = draftPackage({
      run: runWithLate,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: IMAGE_KEYS,
    });
    const affidavit = plain.documents.find((d) => d.letter === "C")!;
    expect(affidavit.body).toMatch(/28 U\.S\.C\. § 1746/);
    expect(affidavit.body).not.toMatch(/NOTARY/);
    expect(affidavit.body).not.toMatch(/Jurat/);
    const notarized = draftDocuments({
      run: runWithLate,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      identityImageKeys: IMAGE_KEYS,
      notarizeAffidavit: true,
    });
    const affidavit2 = notarized.documents.find((d) => d.letter === "C")!;
    expect(affidavit2.body).toMatch(/NOTARY/);
    expect(affidavit2.body).toMatch(/Jurat: \[Notary jurat\]/);
  });

  it("the escalate route returns the strategy alongside the complaints, and the regenerate route bumps the version", async () => {
    const run = fx01Run();
    const set = prepareConfirmationSet(run, "test-3");
    // FA-003: escalation needs the run owner's session.
    const session = createSession("test-3");
    const res = await import("@/app/api/documents/escalate/route").then(({ POST }) =>
      POST(
        new Request("http://localhost/api/documents/escalate", {
          method: "POST",
          body: JSON.stringify({
            auditRunId: run.id,
            confirmationSetId: set.id,
            sessionId: session.id,
            profile: SYNTHETIC_CONSUMER,
            approvals: [{ type: "F", companyName: "Old Store Card" }],
            desiredResolution: "Delete the inaccurate items and report the result in writing.",
          }),
        }),
      ),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.complaints.length).toBe(1);
    expect(data.escalationStrategy.summary).toBeDefined();
    const docId = data.complaints[0].id as string;
    const regen = await import("@/app/api/documents/regenerate/route").then(({ POST }) =>
      POST(new Request("http://localhost/api/documents/regenerate", { method: "POST", body: JSON.stringify({ documentId: docId, sessionId: session.id }) })),
    );
    expect(regen.status).toBe(200);
    const regenData = await regen.json();
    expect(regenData.version).toBe(2);
    // Regenerating the escalation document again still works (the stored body inputs rebuild it).
    const regen2 = await import("@/app/api/documents/regenerate/route").then(({ POST }) =>
      POST(new Request("http://localhost/api/documents/regenerate", { method: "POST", body: JSON.stringify({ documentId: docId, sessionId: session.id }) })),
    );
    expect(regen2.status).toBe(200);
    expect((await regen2.json()).version).toBe(3);
  });
});
