import { beforeEach, describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits, listAudits } from "@/lib/audit/store";
import type { AuditRun, Finding, ReportDocument } from "@/lib/audit/types";
import { answerCard } from "@/lib/documents/confirmation";
import { draftPackage, openDocument, prepareConfirmationSet, signAndSend } from "@/lib/documents/engine";
import { draftDocuments } from "@/lib/documents/drafting";
import { SYNTHETIC_CONSUMER, FX_11_TIMELY_NOTICE_DATE, FX_11_TODAY } from "@/lib/documents/fixtures";
import { runDocumentQualityGate } from "@/lib/documents/quality";
import { clearDocumentsStore, getConfirmationSet, getDocument, saveConfirmationSet } from "@/lib/documents/store";
import type { ConfirmationSet, DisputeDocument } from "@/lib/documents/types";
import { clearStaffStore, getDocumentReview, getStaffMember } from "@/lib/staff/store";
import {
  buildDigest,
  fireEventNotification,
  flushQueuedNotifications,
  listQueuedNotifications,
  type FlushTransport,
} from "@/lib/command-center/notifications";
import {
  getOrDefaultPreferences,
  grantTextConsent,
  updatePreferences,
} from "@/lib/command-center/preferences";
import { clearCommandCenterStore, listNotifications } from "@/lib/command-center/store";
import { confirmLift, requestLift } from "@/lib/freeze/management";
import { clearFreezeStore } from "@/lib/freeze/store";
import { createSession, saveSession } from "@/lib/onboarding/store";
import {
  assertCanLeaveDocument,
  checkReleaseGateForDocument,
  markDocumentRedrafted,
  recordCorrection,
  releaseItem,
} from "@/lib/staff/release";
import { releaseDocument, rejectDocument } from "@/lib/staff/review";

const ENCLOSURES = { photoId: true, proofOfAddress: true };
const TRACKING = "9407110200000000000001";

const cr = getStaffMember("staff-cr-1")!;
const cr2 = getStaffMember("staff-cr-2")!;

/**
 * FX-01 run with the knowledge-dependent personal-information card
 * answered "yes" (consumer picks "Alic Morgan"), so drafting
 * produces a Doc A personal-information letter whose findingIds
 * include the one Low-confidence finding. (Same setup as the
 * Session 6 suite's fx01DocA.)
 */
function fx01DocA(): { docA: DisputeDocument; lowFindingId: string; set: ConfirmationSet } {
  clearAudits();
  clearDocumentsStore();
  const run = runAudit({ consumerId: "test-6", reports: FX_01 });
  expect(run.findings.length).toBe(4);
  const set0 = prepareConfirmationSet(run, "test-6");
  const pi = set0.cards.find((c) => c.kind === "personal_info")!;
  const set = answerCard(set0, pi.id, "yes", { pickedValue: "Alic Morgan" });
  saveConfirmationSet(set);
  const { documents } = draftPackage({
    run,
    confirmationSet: set,
    profile: SYNTHETIC_CONSUMER,
    identityEnclosures: ENCLOSURES,
  });
  const docA = documents.find((d) => d.letter === "A")!;
  expect(docA).toBeDefined();
  expect(docA.readiness).toBe("MAIL-READY");
  const low = run.findings.find((f) => f.confidence === "Low")!;
  expect(docA.findingIds).toContain(low.id);
  return { docA, lowFindingId: low.id, set };
}

async function signDocA(docA: DisputeDocument) {
  openDocument(docA.id);
  return signAndSend({
    documentId: docA.id,
    consumerId: "test-6",
    signatureText: "Alic Morgan",
    method: "typed",
    statementChecked: true,
    mailVia: "manual",
    trackingNumber: TRACKING,
    mailDate: "2026-11-17",
  });
}

describe("Tier 0 — S6-13 correction / regeneration (Session 6, VII.2)", () => {
  beforeEach(() => clearStaffStore());

  it("a finding correction is applied to the stored finding, and the re-draft regenerates the body as a new version", () => {
    const { docA, lowFindingId } = fx01DocA();
    const findingBefore = listAudits().flatMap((r) => r.findings).find((f) => f.id === lowFindingId)!;
    const oldDetail = findingBefore.detail;
    expect(docA.version).toBe(1);
    expect(docA.body).toContain(oldDetail);

    const result = recordCorrection(`document:${docA.id}`, cr, {
      findingId: lowFindingId,
      target: "finding",
      field: "detail",
      value: "Corrected detail: the name on the report is a misspelling of the consumer's legal name.",
    });
    expect(result.findingId).toBe(lowFindingId);
    expect(result.previousValue).toBe(oldDetail);
    // The correction is on the stored record, not just in a log.
    const findingAfter = listAudits().flatMap((r) => r.findings).find((f) => f.id === lowFindingId)!;
    expect(findingAfter.detail).toBe("Corrected detail: the name on the report is a misspelling of the consumer's legal name.");
    expect(getDocumentReview(docA.id)?.state).toBe("in_drafting");

    const redrafted = markDocumentRedrafted(docA.id, cr2);
    expect(redrafted.version).toBe(2);
    expect(redrafted.body).toContain("Corrected detail: the name on the report is a misspelling of the consumer's legal name.");
    expect(redrafted.body).not.toContain(oldDetail);
    expect(getDocument(docA.id)?.version).toBe(2);
    expect(getDocument(docA.id)?.body).toContain("Corrected detail: the name on the report is a misspelling of the consumer's legal name.");
    expect(getDocumentReview(docA.id)?.state).toBe("awaiting_review");
  });

  it("reject → correct → re-draft → release → send mails the regenerated body, not the rejected one", async () => {
    const { docA, lowFindingId } = fx01DocA();
    const rejectedBody = getDocument(docA.id)!.body;
    releaseItem(`finding:${lowFindingId}`, cr);
    rejectDocument(docA.id, cr, "Paragraph 2 names the wrong account.");
    recordCorrection(`document:${docA.id}`, cr, {
      findingId: lowFindingId,
      target: "finding",
      field: "detail",
      value: "Corrected detail: the account named in paragraph 2 is not the consumer's account.",
    });
    const redrafted = markDocumentRedrafted(docA.id, cr2);
    expect(redrafted.body).not.toBe(rejectedBody);
    expect(redrafted.body).toContain("Corrected detail: the account named in paragraph 2 is not the consumer's account.");
    const released = releaseDocument(docA.id, cr2);
    expect(released.decision).toBe("released");
    const result = await signDocA(docA);
    expect(result.mail.status).toBe("mailed_manual");
    expect(result.document.version).toBe(2);
    expect(result.document.body).toContain("Corrected detail: the account named in paragraph 2 is not the consumer's account.");
    expect(result.document.body).not.toBe(rejectedBody);
    expect(result.signature.documentVersion).toBe(2);
  });

  it("the release gate rejects a stale-version release, and a fresh release for the new version satisfies it", () => {
    const { docA, lowFindingId } = fx01DocA();
    // Releases stamped for version 1: the finding release and the
    // document release.
    releaseItem(`finding:${lowFindingId}`, cr, { documentVersion: 1 });
    releaseItem(`document:${docA.id}`, cr, { documentVersion: 1 });
    expect(() => assertCanLeaveDocument(getDocument(docA.id)!)).not.toThrow();

    rejectDocument(docA.id, cr, "Paragraph 2 names the wrong account.");
    recordCorrection(`document:${docA.id}`, cr, {
      findingId: lowFindingId,
      target: "finding",
      field: "detail",
      value: "Corrected detail: the reported name is misspelled.",
    });
    markDocumentRedrafted(docA.id, cr2);
    expect(getDocument(docA.id)?.version).toBe(2);

    const reasons = checkReleaseGateForDocument(getDocument(docA.id)!);
    expect(reasons.join(" ")).toMatch(/covers version 1, but the document is now version 2/);
    expect(() => assertCanLeaveDocument(getDocument(docA.id)!)).toThrow(/version 1.*version 2/);

    // Fresh releases stamped for the new version satisfy the gate.
    releaseItem(`finding:${lowFindingId}`, cr2, { documentVersion: 2 });
    releaseItem(`document:${docA.id}`, cr2, { documentVersion: 2 });
    expect(() => assertCanLeaveDocument(getDocument(docA.id)!)).not.toThrow();
  });

  it("a fact correction changes the confirmed fact, and the re-draft regenerates the letter from it", () => {
    const { docA, lowFindingId, set } = fx01DocA();
    const card = set.cards.find((c) => c.findingId === lowFindingId)!;
    expect(card.pickedValue).toBe("Alic Morgan");
    const other = card.pickOptions!.find((v) => v !== "Alic Morgan")!;
    expect(getDocument(docA.id)?.body).toContain("The correct value is: Alic Morgan.");

    recordCorrection(`document:${docA.id}`, cr, { findingId: lowFindingId, target: "fact", value: other });
    const stored = getConfirmationSet(set.id)!;
    expect(stored.cards.find((c) => c.findingId === lowFindingId)?.pickedValue).toBe(other);

    const redrafted = markDocumentRedrafted(docA.id, cr2);
    expect(redrafted.body).toContain(`The correct value is: ${other}.`);
    expect(redrafted.body).not.toContain("The correct value is: Alic Morgan.");
  });

  it("an authority correction adds a verified row to the finding and refuses an unverified one", () => {
    const { docA, lowFindingId } = fx01DocA();
    const findingBefore = listAudits().flatMap((r) => r.findings).find((f) => f.id === lowFindingId)!;
    expect(findingBefore.authorityIds).not.toContain("fcra-1681c");

    recordCorrection(`document:${docA.id}`, cr, {
      findingId: lowFindingId,
      target: "authority",
      action: "add",
      value: "fcra-1681c",
    });
    const findingAfter = listAudits().flatMap((r) => r.findings).find((f) => f.id === lowFindingId)!;
    expect(findingAfter.authorityIds).toContain("fcra-1681c");

    const redrafted = markDocumentRedrafted(docA.id, cr2);
    expect(redrafted.body).toContain("15 U.S.C. § 1681c");

    // Unverified rows are never citable.
    expect(() =>
      recordCorrection(`document:${docA.id}`, cr, {
        findingId: lowFindingId,
        target: "authority",
        action: "add",
        value: "case-richardson",
      }),
    ).toThrow(/not a verified, citable/);
    // A free-text note is not a correction.
    expect(() => recordCorrection(`document:${docA.id}`, cr, "Corrected the reported value." as never)).toThrow(
      /must name the finding/,
    );
    // A correction naming a finding outside the document is refused.
    expect(() =>
      recordCorrection(`document:${docA.id}`, cr, {
        findingId: "F-DOES-NOT-EXIST",
        target: "finding",
        field: "detail",
        value: "Nope.",
      }),
    ).toThrow(/is not in document/);
  });

  it("a re-draft clears the previous version's signature and mailing state", async () => {
    const { docA, lowFindingId } = fx01DocA();
    releaseItem(`finding:${lowFindingId}`, cr);
    releaseItem(`document:${docA.id}`, cr);
    const sent = await signDocA(docA);
    expect(sent.document.signature).not.toBeNull();
    expect(sent.document.trackingNumber).toBe(TRACKING);

    rejectDocument(docA.id, cr, "Paragraph 2 names the wrong account.");
    recordCorrection(`document:${docA.id}`, cr, {
      findingId: lowFindingId,
      target: "finding",
      field: "detail",
      value: "Corrected detail: the reported name is misspelled.",
    });
    const redrafted = markDocumentRedrafted(docA.id, cr2);
    expect(redrafted.signature).toBeNull();
    expect(redrafted.mailingAuthorization).toBeNull();
    expect(redrafted.trackingNumber).toBeNull();
    expect(redrafted.mailDate).toBeNull();
    expect(redrafted.s3Key).toBeNull();
  });
});

/** A stored run with one confirmed collector-conduct finding (§ 1692e(8)
 *  dispute-notation lead), from a collection account whose report
 *  entry optionally carries the collector's address. */
function collectorRun(withReportAddress: boolean): { run: AuditRun; set: ConfirmationSet; finding: Finding } {
  clearAudits();
  clearDocumentsStore();
  const account: Record<string, unknown> = {
    creditor: "Jordan Collections LLC",
    accountLastFour: "4455",
    status: "Collection",
    paymentStatus: "Collection",
    balance: 800,
    dofd: "2024-01-01",
    disputeNotation: false,
    remarks: "Consumer disputes this account; validation requested.",
  };
  if (withReportAddress) account.furnisherAddress = "P.O. Box 99, Springfield, IL 62701";
  const reportDoc: ReportDocument = {
    bureau: "Experian",
    reportDate: "2026-11-10",
    pages: [{ pageNumber: 1, readable: true }],
    content: { accounts: [account as never] },
  };
  const run = runAudit({ consumerId: "test-tier0", reports: [reportDoc] });
  const set0 = prepareConfirmationSet(run, "test-tier0");
  const finding = run.findings.find((f) => f.fieldName === "dispute_notation")!;
  expect(finding).toBeDefined();
  expect(finding.recipient).toBe("Collector");
  const card = set0.cards.find((c) => c.findingId === finding.id)!;
  const set = answerCard(set0, card.id, "yes");
  saveConfirmationSet(set);
  return { run, set, finding };
}

describe("Tier 0 — S3-08 / S3-26 Doc H address and no-notice letter (Session 3, §11.1 / §11.3 H)", () => {
  it("Doc H is addressed to the collector's real address from the report when no confirmed address is sent", () => {
    const { run, set, finding } = collectorRun(true);
    const { documents, skipped } = draftDocuments({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      collectorValidationNoticeDates: new Map([[finding.id, FX_11_TIMELY_NOTICE_DATE]]),
      todayIso: FX_11_TODAY,
    });
    expect(skipped.find((s) => s.findingId === finding.id)).toBeUndefined();
    const docH = documents.find((d) => d.letter === "H")!;
    expect(docH).toBeDefined();
    expect(docH.recipientAddress).toBe("P.O. Box 99, Springfield, IL 62701");
    expect(docH.body).toContain("P.O. Box 99, Springfield, IL 62701");
    expect(docH.body).not.toContain("Address shown on the validation notice");
    expect(docH.qualityGate.passed).toBe(true);
  });

  it("a consumer-confirmed collector address wins over the address printed on the report", () => {
    const { run, set, finding } = collectorRun(true);
    const { documents } = draftDocuments({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      collectorValidationNoticeDates: new Map([[finding.id, FX_11_TIMELY_NOTICE_DATE]]),
      collectorAddresses: new Map([[finding.id, "456 Corrected Ave, Springfield, IL 62701"]]),
      todayIso: FX_11_TODAY,
    });
    const docH = documents.find((d) => d.letter === "H")!;
    expect(docH.recipientAddress).toBe("456 Corrected Ave, Springfield, IL 62701");
    expect(docH.qualityGate.passed).toBe(true);
  });

  it("no collector address anywhere holds the letter, with the missing address named as an open item", () => {
    const { run, set, finding } = collectorRun(false);
    const { documents, skipped } = draftDocuments({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      collectorValidationNoticeDates: new Map([[finding.id, FX_11_TIMELY_NOTICE_DATE]]),
      todayIso: FX_11_TODAY,
    });
    expect(documents.find((d) => d.letter === "H")).toBeUndefined();
    const entry = skipped.find((s) => s.findingId === finding.id)!;
    expect(entry).toBeDefined();
    expect(entry.reason).toMatch(/No collector address is recorded/);
    expect(entry.reason).toMatch(/validation notice, report, or statement/);
  });

  it("the quality gate rejects a non-address recipient string, even without brackets", () => {
    const { run, set, finding } = collectorRun(true);
    const { documents } = draftDocuments({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      collectorValidationNoticeDates: new Map([[finding.id, FX_11_TIMELY_NOTICE_DATE]]),
      todayIso: FX_11_TODAY,
    });
    const docH = documents.find((d) => d.letter === "H")!;
    const { gate } = runDocumentQualityGate(
      { ...docH, recipientAddress: "Address shown on the validation notice" },
      { findings: run.findings, disputableFindingIds: new Set(docH.findingIds) },
    );
    expect(gate.passed).toBe(false);
    expect(gate.failures.join(" ")).toMatch(/not a postal address/);
  });

  it("no validation notice produces the outside-window Doc H the page promises", () => {
    const { run, set, finding } = collectorRun(true);
    const { documents, skipped } = draftDocuments({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
      // No collectorValidationNoticeDates at all: blank means no
      // notice was received.
      todayIso: FX_11_TODAY,
    });
    expect(skipped.find((s) => s.findingId === finding.id)).toBeUndefined();
    const docH = documents.find((d) => d.letter === "H")!;
    expect(docH).toBeDefined();
    expect(docH.body).toMatch(/NO VALIDATION NOTICE RECEIVED/);
    expect(docH.body).toMatch(/I never received a validation notice for this debt/);
    expect(docH.body).toMatch(/validate it/);
    expect(docH.body).toMatch(/reported as disputed/);
    // There is no notice to enclose.
    expect(docH.body).not.toContain("Copy of the validation notice");
    expect(docH.collectorNoticeDate).toBeNull();
    expect(docH.qualityGate.passed).toBe(true);
  });

  it("the letters screen renders the skip reasons the draft result carries", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../app/documents/page.tsx"), "utf-8");
    expect(src).toContain("setSkipped((data.skipped");
    expect(src).toContain("Not produced — needs something from you");
  });
});

describe("Tier 0 — F-S4-16 lift/removal without agency evidence (Session 4, Module 12)", () => {
  beforeEach(() => clearFreezeStore());

  const BASE = {
    requestId: "freq-tier0",
    consumerId: "test-tier0",
    agencyId: "experian",
    consequencesAcknowledged: true,
    approvedAt: "2026-11-17T00:00:00.000Z",
  } as const;
  const EVIDENCE = {
    confirmationNumber: "LIFT-123",
    source: "Experian online portal",
    kind: "official_portal_confirmation",
  } as const;

  it("consumer approval alone records a lift as requested — never active, never removed", () => {
    const temporary = requestLift({ ...BASE, kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15" });
    expect(temporary.ok).toBe(true);
    if (!temporary.ok) throw new Error("expected lift");
    expect(temporary.lift.status).toBe("requested");
    expect(temporary.lift.confirmationNumber).toBeNull();
    expect(temporary.pendingEvidence).toBe(true);

    const permanent = requestLift({ ...BASE, kind: "permanent" });
    expect(permanent.ok).toBe(true);
    if (!permanent.ok) throw new Error("expected lift");
    expect(permanent.lift.status).toBe("requested");
  });

  it("agency confirmation evidence activates a temporary lift and removes a permanent one", () => {
    const temporary = requestLift({ ...BASE, kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15", evidence: EVIDENCE });
    expect(temporary.ok).toBe(true);
    if (!temporary.ok) throw new Error("expected lift");
    expect(temporary.lift.status).toBe("active");
    expect(temporary.lift.confirmationNumber).toBe("LIFT-123");
    expect(temporary.lift.confirmationSource).toBe("Experian online portal");
    expect(temporary.lift.evidenceKind).toBe("official_portal_confirmation");
    expect(temporary.pendingEvidence).toBe(false);

    const permanent = requestLift({
      ...BASE,
      kind: "permanent",
      evidence: { confirmationNumber: "REM-9", source: "Agency letter dated 2026-11-17", kind: "official_written_confirmation" },
    });
    expect(permanent.ok).toBe(true);
    if (!permanent.ok) throw new Error("expected lift");
    expect(permanent.lift.status).toBe("removed");
  });

  it("the consumer's recorded confirmation from the agency's own channel counts as evidence; a number with no source does not", () => {
    const recorded = requestLift({
      ...BASE,
      kind: "temporary",
      liftStart: "2026-12-01",
      liftEnd: "2026-12-15",
      evidence: {
        confirmationNumber: "CALL-77",
        source: "Consumer-recorded confirmation from the agency phone call",
        kind: "consumer_recorded_confirmation",
      },
    });
    expect(recorded.ok).toBe(true);
    if (!recorded.ok) throw new Error("expected lift");
    expect(recorded.lift.status).toBe("active");

    expect(
      requestLift({ ...BASE, kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15", evidence: { confirmationNumber: "LIFT-123", source: "", kind: "official_portal_confirmation" } }).ok,
    ).toBe(false);
    expect(
      requestLift({ ...BASE, kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15", evidence: { confirmationNumber: "", source: "Experian online portal", kind: "official_portal_confirmation" } }).ok,
    ).toBe(false);
  });

  it("confirmLift moves a requested lift to active only with evidence, and only once", () => {
    const requested = requestLift({ ...BASE, kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15" });
    expect(requested.ok).toBe(true);
    if (!requested.ok) throw new Error("expected lift");

    const bad = confirmLift(requested.lift, { confirmationNumber: "", source: "Experian online portal", kind: "official_portal_confirmation" });
    expect(bad.ok).toBe(false);
    expect(requested.lift.status).toBe("requested");

    const confirmed = confirmLift(requested.lift, EVIDENCE);
    expect(confirmed.ok).toBe(true);
    if (!confirmed.ok) throw new Error("expected confirmation");
    expect(confirmed.lift.status).toBe("active");
    expect(confirmed.lift.confirmationNumber).toBe("LIFT-123");

    expect(confirmLift(confirmed.lift, EVIDENCE).ok).toBe(false);
  });

  it("a PIN value is refused on a lift request; PIN-procedure use is recorded as a boolean only", () => {
    expect(
      requestLift({ ...BASE, kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15", pinValue: "1234" } as never).ok,
    ).toBe(false);
    const withPin = requestLift({ ...BASE, kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15", evidence: EVIDENCE, pinProcedureUsed: true });
    expect(withPin.ok).toBe(true);
    if (!withPin.ok) throw new Error("expected lift");
    expect(withPin.lift.pinProcedureUsed).toBe(true);
  });

  it("the lifts API records requested without evidence, activates with evidence, and confirms in two steps", async () => {
    const { POST } = await import("@/app/api/freeze/lifts/route");
    // Wave 3: the lifts route requires the owning session id —
    // the create branch carries it, and the confirm branch (which
    // keys off the lift id) resolves the lift's owner from the
    // stored lift.
    const sessionId = createSession("test-tier0").id;
    const post = (body: Record<string, unknown>) =>
      POST(new Request("http://localhost/api/freeze/lifts", { method: "POST", body: JSON.stringify({ sessionId, ...body }) }));

    const requestedRes = await post({ ...BASE, kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15" });
    expect(requestedRes.status).toBe(200);
    const requestedData = (await requestedRes.json()) as { lift: { id: string; status: string }; pendingEvidence: boolean; message: string };
    expect(requestedData.lift.status).toBe("requested");
    expect(requestedData.pendingEvidence).toBe(true);
    expect(requestedData.message).toMatch(/only after agency confirmation evidence/);

    const confirmRes = await post({
      action: "confirm",
      liftId: requestedData.lift.id,
      confirmationNumber: "LIFT-123",
      confirmationSource: "Experian online portal",
      evidenceKind: "official_portal_confirmation",
    });
    expect(confirmRes.status).toBe(200);
    const confirmedData = (await confirmRes.json()) as { lift: { status: string } };
    expect(confirmedData.lift.status).toBe("active");

    // Confirming the same lift again is refused.
    const againRes = await post({
      action: "confirm",
      liftId: requestedData.lift.id,
      confirmationNumber: "LIFT-123",
      confirmationSource: "Experian online portal",
      evidenceKind: "official_portal_confirmation",
    });
    expect(againRes.status).toBe(422);

    // A bare confirmation number with no source is partial evidence:
    // refused, never recorded as a weaker confirmation.
    const partialRes = await post({ ...BASE, kind: "temporary", liftStart: "2026-12-01", liftEnd: "2026-12-15", confirmationNumber: "LIFT-9" });
    expect(partialRes.status).toBe(422);
  });
});

describe("Tier 0 — S6-41 seed button in the production console (Session 6, VII.6)", () => {
  it("no console page offers to seed synthetic data, and no page posts to the fixtures route", () => {
    const staffSrc = fs.readFileSync(path.resolve(__dirname, "../app/staff/page.tsx"), "utf-8");
    expect(staffSrc).not.toContain("Seed synthetic scenario");
    expect(staffSrc).not.toContain("/api/command-center/fixtures");
    // The Command Center carried the same injection path ("Load demo
    // state"); it is removed with the staff button — one route, one
    // VII.6 rule.
    const ccSrc = fs.readFileSync(path.resolve(__dirname, "../app/command-center/page.tsx"), "utf-8");
    expect(ccSrc).not.toContain("Load demo state");
    expect(ccSrc).not.toContain("/api/command-center/fixtures");
  });

  it("the fixtures route refuses in production and still seeds outside production", async () => {
    const { POST } = await import("@/app/api/command-center/fixtures/route");
    const prev = process.env.NODE_ENV;
    const env = process.env as Record<string, string | undefined>;
    try {
      env.NODE_ENV = "production";
      const refused = await POST();
      expect(refused.status).toBe(403);
      expect(((await refused.json()) as { error: string }).error).toMatch(/disabled in production/);
    } finally {
      env.NODE_ENV = prev;
    }
    const seeded = await POST();
    expect(seeded.status).toBe(200);
    const data = (await seeded.json()) as { scenario: { consumerId: string }; dashboard: unknown };
    expect(data.scenario.consumerId).toBe("synthetic-consumer-1");
    expect(data.dashboard).toBeDefined();
  });
});

describe("Tier 0 — fixture GET endpoints gated in production (G-M1, P1-7)", () => {
  it("all three fixture GETs refuse in production and still serve labelled synthetic fixtures outside production", async () => {
    const { GET: auditGet } = await import("@/app/api/audit/fixtures/route");
    const { GET: docsGet } = await import("@/app/api/documents/fixtures/route");
    const { GET: freezeGet } = await import("@/app/api/freeze/fixtures/route");
    const prev = process.env.NODE_ENV;
    const env = process.env as Record<string, string | undefined>;
    try {
      env.NODE_ENV = "production";
      // P1-4 (G-M1, Wave 2b): the audit fixture GET is gated like
      // the documents/freeze GETs now that the documents demo
      // loads FX-01 server-side (POST /api/audit/run
      // { demoFixture: "FX-01" }) instead of fetching it here.
      for (const get of [auditGet, docsGet, freezeGet]) {
        const refused = await get();
        expect(refused.status).toBe(403);
        expect(((await refused.json()) as { error: string }).error).toMatch(/disabled in production/);
      }
    } finally {
      env.NODE_ENV = prev;
    }
    const audit = await auditGet();
    expect(audit.status).toBe(200);
    const auditData = (await audit.json()) as { synthetic: boolean; fixtures: { id: string }[] };
    expect(auditData.synthetic).toBe(true);
    expect(auditData.fixtures.some((f) => f.id === "FX-01")).toBe(true);
    const docs = await docsGet();
    expect(docs.status).toBe(200);
    const docsData = (await docs.json()) as { fixtures: { id: string }[] };
    expect(docsData.fixtures.length).toBeGreaterThan(0);
    const freeze = await freezeGet();
    expect(freeze.status).toBe(200);
    const freezeData = (await freeze.json()) as { fixtures: { id: string }[] };
    expect(freezeData.fixtures.length).toBeGreaterThan(0);
  });
});

describe("Tier 0 — F-S5-08 digest and quiet-hours queues never delivered (Session 5, VI.7)", () => {
  // Midday, outside quiet hours (21:00–08:00 America/Chicago).
  const MIDDAY = new Date("2026-11-17T15:00:00Z");
  // 23:00 CST, inside quiet hours.
  const QUIET_NIGHT = new Date("2026-11-18T05:00:00Z");
  // 09:00 CST the next morning, quiet hours over.
  const MORNING_AFTER = new Date("2026-11-18T15:00:00Z");
  const PHONE = "+15550101234";
  const EMAIL = "alex.morgan@example.test";

  /** A fake provider transport that records what it was asked to send. */
  function fakeTransport() {
    const sentTexts: { to: string; body: string }[] = [];
    const sentEmails: { to: string; subject: string; textBody: string }[] = [];
    const transport: FlushTransport = {
      sendText: async (input) => {
        sentTexts.push(input);
        return { ok: true, messageSid: "SM-test-flush", providerResponse: "201 Created (sid SM-test-flush)" };
      },
      sendEmail: async (input) => {
        sentEmails.push(input);
        return { ok: true, providerResponse: "250 2.0.0 Ok" };
      },
    };
    return { transport, sentTexts, sentEmails };
  }

  /** Store prefs (channel both, digest on/off, text consent granted) and
   *  fire two real events for one consumer; returns their records. */
  async function fireTwoEvents(consumerId: string, digest: boolean, now: Date) {
    clearAudits();
    clearDocumentsStore();
    clearCommandCenterStore();
    updatePreferences(consumerId, { channel: "both", digest });
    grantTextConsent(consumerId, "command-center preferences");
    const prefs = getOrDefaultPreferences(consumerId);
    expect(prefs.channel).toBe("both");
    expect(prefs.digest).toBe(digest);
    const run = runAudit({ consumerId, reports: FX_01 });
    const set = prepareConfirmationSet(run, consumerId);
    const first = await fireEventNotification({ consumerId, event: "audit_complete", triggerRecord: run.id, prefs, now });
    expect(first.ok).toBe(true);
    const second = await fireEventNotification({ consumerId, event: "confirmation_cards_waiting", triggerRecord: set.id, prefs, now });
    expect(second.ok).toBe(true);
    return { run, set };
  }

  /** Seed the consumer's stored onboarding session contact (P1-4,
   *  Wave 2b): the flush resolves delivery addresses from stored
   *  records only — there is no caller-supplied address override
   *  anymore, so a test that expects delivery must put the address
   *  where the flush looks for it. */
  function seedContact(consumerId: string) {
    const session = createSession(consumerId);
    session.contact.email = EMAIL;
    session.contact.phone = PHONE;
    saveSession(session);
  }

  it("a digest-queued message is actually delivered as one digest after flush, and never twice", async () => {
    const consumerId = "c-flush-digest";
    await fireTwoEvents(consumerId, true, MIDDAY);
    seedContact(consumerId);
    const queued = listQueuedNotifications(consumerId);
    expect(queued.length).toBe(4); // two records × text + email
    expect(queued.every((q) => q.reason === "digest")).toBe(true);
    const previews = listNotifications(consumerId).map((n) => n.preview);

    const { transport, sentTexts, sentEmails } = fakeTransport();
    const result = await flushQueuedNotifications({ consumerId, now: MORNING_AFTER, transport });
    expect(result.delivered.length).toBe(4);
    expect(result.stillQueued).toEqual([]);
    expect(result.skipped).toEqual([]);
    // One digest per channel — the digest replaces the individual
    // messages, it does not re-send them one by one.
    expect(sentTexts.length).toBe(1);
    expect(sentEmails.length).toBe(1);
    expect(sentTexts[0].to).toBe(PHONE);
    expect(sentEmails[0].to).toBe(EMAIL);
    for (const preview of previews) {
      expect(sentTexts[0].body).toContain(preview);
      expect(sentEmails[0].textBody).toContain(preview);
    }
    // The original queued attempts stay on the record as the audit
    // trail, with the sent attempts appended after them.
    for (const record of listNotifications(consumerId)) {
      expect(record.deliveries.filter((d) => d.status === "queued_digest").length).toBe(2);
      expect(record.deliveries.filter((d) => d.status === "sent_text").length).toBe(1);
      expect(record.deliveries.filter((d) => d.status === "sent_email").length).toBe(1);
    }
    // Idempotent: a second flush sends nothing again.
    const again = await flushQueuedNotifications({ consumerId, now: MORNING_AFTER, transport });
    expect(again.delivered).toEqual([]);
    expect(again.stillQueued).toEqual([]);
    expect(sentTexts.length).toBe(1);
    expect(sentEmails.length).toBe(1);
  });

  it("buildDigest carries previews only — no body, no identifier the preview did not already clear", () => {
    const consumerId = "c-flush-digest-body";
    const queued = [
      { record: { consumerId, preview: "Your audit is complete.", body: "SECRET BODY", link: "/command-center" } as never, channel: "text" as const, queuedIndex: 0, reason: "digest" as const },
    ];
    const digest = buildDigest(consumerId, queued);
    expect(digest.textBody).toContain("Your audit is complete.");
    expect(digest.textBody).not.toContain("SECRET BODY");
    expect(digest.emailTextBody).not.toContain("SECRET BODY");
    expect(digest.emailHtmlBody).not.toContain("SECRET BODY");
  });

  it("a quiet-hours-queued message waits until quiet hours end, then delivers individually", async () => {
    const consumerId = "c-flush-quiet";
    await fireTwoEvents(consumerId, false, QUIET_NIGHT);
    seedContact(consumerId);
    const queued = listQueuedNotifications(consumerId);
    expect(queued.length).toBe(4);
    expect(queued.every((q) => q.reason === "quiet_hours")).toBe(true);
    const previews = listNotifications(consumerId).map((n) => n.preview);

    const { transport, sentTexts, sentEmails } = fakeTransport();
    // Still quiet hours: nothing goes out, nothing is lost.
    const held = await flushQueuedNotifications({ consumerId, now: QUIET_NIGHT, transport });
    expect(held.delivered).toEqual([]);
    expect(held.stillQueued.length).toBe(4);
    expect(sentTexts.length).toBe(0);
    expect(sentEmails.length).toBe(0);
    expect(listQueuedNotifications(consumerId).length).toBe(4);

    // Quiet hours over: each message delivers individually, once.
    const result = await flushQueuedNotifications({ consumerId, now: MORNING_AFTER, transport });
    expect(result.delivered.length).toBe(4);
    expect(result.stillQueued).toEqual([]);
    expect(sentTexts.length).toBe(2);
    expect(sentEmails.length).toBe(2);
    for (const preview of previews) {
      expect(sentTexts.map((s) => s.body)).toContain(preview);
      expect(sentEmails.map((s) => s.subject)).toContain(preview);
    }
    const again = await flushQueuedNotifications({ consumerId, now: MORNING_AFTER, transport });
    expect(again.delivered).toEqual([]);
    expect(sentTexts.length).toBe(2);
  });

  it("with no provider connected, a queued message stays queued — never marked sent, never dropped", async () => {
    const consumerId = "c-flush-provider";
    await fireTwoEvents(consumerId, true, MIDDAY);
    // The address is on file (stored contact), so the only reason
    // nothing goes out is the missing provider — that is what this
    // test proves.
    seedContact(consumerId);
    expect(listQueuedNotifications(consumerId).length).toBe(4);
    // Real provider paths, no transport injected: Twilio/SMTP are not
    // configured in this environment, so nothing can be sent.
    const result = await flushQueuedNotifications({ consumerId, now: MORNING_AFTER });
    expect(result.delivered).toEqual([]);
    expect(result.stillQueued.length).toBe(4);
    expect(listQueuedNotifications(consumerId).length).toBe(4);
    for (const record of listNotifications(consumerId)) {
      expect(record.deliveries.some((d) => d.status === "sent_text" || d.status === "sent_email")).toBe(false);
    }
  });

  it("a STOP reply blocks the queued text at flush time, and the email digest still delivers", async () => {
    const consumerId = "c-flush-stop";
    await fireTwoEvents(consumerId, true, MIDDAY);
    seedContact(consumerId);
    const { handleStopReply } = await import("@/lib/command-center/preferences");
    handleStopReply(consumerId);
    const { transport, sentTexts, sentEmails } = fakeTransport();
    const result = await flushQueuedNotifications({ consumerId, now: MORNING_AFTER, transport });
    expect(sentTexts.length).toBe(0);
    expect(sentEmails.length).toBe(1);
    expect(result.skipped.filter((e) => e.status === "blocked_stop").length).toBe(2);
    expect(result.delivered.filter((e) => e.status === "sent_email").length).toBe(2);
    for (const record of listNotifications(consumerId)) {
      expect(record.deliveries.filter((d) => d.status === "blocked_stop").length).toBe(1);
    }
  });

  it("the flush route reports the queued messages when no provider is connected", async () => {
    const consumerId = "c-flush-route";
    await fireTwoEvents(consumerId, true, MIDDAY);
    const { POST } = await import("@/app/api/command-center/notifications/flush/route");
    // P1-4 (Wave 2b): the route takes no caller-supplied address —
    // the body carries only the consumer, exactly like the Render
    // cron's empty-body call. No address is on file for this
    // consumer, so the messages stay queued for want of one.
    // FA-004: the call carries the cron secret and no `now` — the
    // flush runs on server time.
    const previousSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "test-cron-secret";
    // The route runs on server time; pin it outside quiet hours so the
    // result never depends on when the suite runs (it failed overnight).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MORNING_AFTER);
    const res = await POST(
      new Request("http://localhost/api/command-center/notifications/flush", {
        method: "POST",
        headers: { "content-type": "application/json", "x-cron-secret": "test-cron-secret" },
        body: JSON.stringify({ consumerId }),
      }),
    );
    vi.useRealTimers();
    if (previousSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previousSecret;
    expect(res.status).toBe(200);
    const data = (await res.json()) as { delivered: unknown[]; stillQueued: { notificationId: string; detail: string }[]; skipped: unknown[] };
    expect(data.delivered).toEqual([]);
    expect(data.stillQueued.length).toBe(4);
    expect(data.stillQueued.every((e) => /No (phone number|email address) is stored/.test(e.detail))).toBe(true);
    // Nothing was lost: the queue is intact after the route call.
    expect(listQueuedNotifications(consumerId).length).toBe(4);
  });

  it("the flush route ignores a caller-supplied address — it never sends to an address from the body", async () => {
    const consumerId = "c-flush-route-override";
    await fireTwoEvents(consumerId, true, MIDDAY);
    const { POST } = await import("@/app/api/command-center/notifications/flush/route");
    // An unauthenticated caller tries to direct the queued digest
    // to its own inbox/phone. The route must not use it: no address
    // is on file for this consumer, so everything stays queued.
    // FA-004: the call carries the cron secret (the address
    // override is still ignored — the route never reads it).
    const previousSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "test-cron-secret";
    // The route runs on server time; pin it outside quiet hours so the
    // result never depends on when the suite runs (it failed overnight).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MORNING_AFTER);
    const res = await POST(
      new Request("http://localhost/api/command-center/notifications/flush", {
        method: "POST",
        headers: { "content-type": "application/json", "x-cron-secret": "test-cron-secret" },
        body: JSON.stringify({
          consumerId,
          phoneNumber: PHONE,
          emailAddress: EMAIL,
        }),
      }),
    );
    vi.useRealTimers();
    if (previousSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previousSecret;
    expect(res.status).toBe(200);
    const data = (await res.json()) as { delivered: unknown[]; stillQueued: { detail: string }[]; skipped: unknown[] };
    expect(data.delivered).toEqual([]);
    expect(data.stillQueued.length).toBe(4);
    expect(data.stillQueued.every((e) => /No (phone number|email address) is stored/.test(e.detail))).toBe(true);
    expect(listQueuedNotifications(consumerId).length).toBe(4);
  });

  it("with no delivery address on file, a queued message stays queued — never sent, never dropped (D-C2, P1-3)", async () => {
    const consumerId = "c-flush-no-address";
    await fireTwoEvents(consumerId, true, MIDDAY);
    expect(listQueuedNotifications(consumerId).length).toBe(4);
    // A transport is injected (the providers would send), but no
    // address is supplied and no onboarding session exists for this
    // consumer, so there is nowhere to send to. The flush must not
    // invent an address, mark anything sent, or drop the queue.
    const { transport, sentTexts, sentEmails } = fakeTransport();
    const result = await flushQueuedNotifications({ consumerId, now: MORNING_AFTER, transport });
    expect(result.delivered).toEqual([]);
    expect(result.stillQueued.length).toBe(4);
    expect(result.stillQueued.every((e) => /No (phone number|email address) is stored/.test(e.detail))).toBe(true);
    expect(sentTexts.length).toBe(0);
    expect(sentEmails.length).toBe(0);
    expect(listQueuedNotifications(consumerId).length).toBe(4);
    for (const record of listNotifications(consumerId)) {
      expect(record.deliveries.some((d) => d.status === "sent_text" || d.status === "sent_email")).toBe(false);
      expect(record.deliveries.some((d) => d.status === "blocked_no_phone_on_file" || d.status === "blocked_no_email_on_file")).toBe(false);
    }
  });

  it("the flush resolves the consumer's stored session contact when no address is supplied (D-C2, P1-3)", async () => {
    // This is the scheduled path: the Render cron calls the flush
    // with an empty body, so the only address source is the stored
    // onboarding session contact.
    const consumerId = "c-flush-contact";
    await fireTwoEvents(consumerId, true, MIDDAY);
    const session = createSession(consumerId);
    session.contact.email = EMAIL;
    session.contact.phone = PHONE;
    saveSession(session);
    const { transport, sentTexts, sentEmails } = fakeTransport();
    const result = await flushQueuedNotifications({ consumerId, now: MORNING_AFTER, transport });
    expect(result.delivered.length).toBe(4);
    expect(result.stillQueued).toEqual([]);
    expect(sentTexts.length).toBe(1);
    expect(sentEmails.length).toBe(1);
    expect(sentTexts[0].to).toBe(PHONE);
    expect(sentEmails[0].to).toBe(EMAIL);
  });

  it("the flush route resolves the stored session contact when the caller supplies no address", async () => {
    const consumerId = "c-flush-route-contact";
    await fireTwoEvents(consumerId, true, MIDDAY);
    const session = createSession(consumerId);
    session.contact.email = EMAIL;
    session.contact.phone = PHONE;
    saveSession(session);
    const { POST } = await import("@/app/api/command-center/notifications/flush/route");
    // FA-004: the call carries the cron secret and no `now` — the
    // flush runs on server time.
    const previousSecret = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "test-cron-secret";
    // The route runs on server time; pin it outside quiet hours so the
    // result never depends on when the suite runs (it failed overnight).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(MORNING_AFTER);
    const res = await POST(
      new Request("http://localhost/api/command-center/notifications/flush", {
        method: "POST",
        headers: { "content-type": "application/json", "x-cron-secret": "test-cron-secret" },
        body: JSON.stringify({ consumerId }),
      }),
    );
    vi.useRealTimers();
    if (previousSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previousSecret;
    expect(res.status).toBe(200);
    const data = (await res.json()) as { delivered: unknown[]; stillQueued: { detail: string }[]; skipped: unknown[] };
    expect(data.delivered).toEqual([]);
    expect(data.stillQueued.length).toBe(4);
    // The address was resolved — otherwise the detail would say no
    // phone/email is stored. The send is held only because no
    // provider is connected in this environment.
    expect(data.stillQueued.every((e) => /No (text|email) provider is connected/.test(e.detail))).toBe(true);
    expect(listQueuedNotifications(consumerId).length).toBe(4);
  });
});
