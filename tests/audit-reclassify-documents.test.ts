/**
 * P0-6 + P0-7 repairs (C-M1, C-M2, C-M4) + the documents-page slice
 * of P0-5 (G-E1, G-E2, documents-page safe-json).
 *
 * Synthetic data only (repo convention: Jordan Lee / Jordan
 * Collections LLC / 123 Main St / Springfield IL 62701 /
 * jordan@example.com). Alex Morgan appears only as the established
 * FX-01 demo identity, never as a test consumer.
 *
 * Covers:
 * - C-M1: a within-30-days validation-notice date routes a
 *   collection tradeline finding to Collector-only (Doc H with
 *   cease-collection language, no Doc D); outside the window — or
 *   no date — it stays CRA+Collector (Doc D, no Doc H). The §1692g
 *   rule itself is unchanged.
 * - C-M2: the session audit path receives the full RunAuditInput —
 *   legalName from the session contact drives the §6.1 name check,
 *   freeze confirmations from the freeze store drive the §6.5
 *   effective-date check; the re-classification branch accepts
 *   blockReady / documentaryProof / unsupported item ids, and
 *   derives them from a confirmation set (setId) when supplied.
 * - C-M4: an "Unsupported allegation" finding is never disputable
 *   (cardIsDisputable, reviewSet, drafting, quality gate) — the
 *   "never alleged" guarantee is enforced by code.
 * - G-E1 / G-E2 / safe-json: the documents page uses only
 *   lib/http/safe-json for fetches (no raw .json()), the demo
 *   loader is wrapped with a plain-words message + retry, and card
 *   answers are applied only after the server confirms the save.
 */

import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { POST as postAuditRun } from "@/app/api/audit/run/route";
import { runAudit, reclassifyAuditRun } from "@/lib/audit/engine";
import { clearAudits, getAudit } from "@/lib/audit/store";
import {
  answerCard,
  buildConfirmationCards,
  cardIsDisputable,
  deriveAuditInputsFromSet,
  reviewSet,
} from "@/lib/documents/confirmation";
import { draftDocuments } from "@/lib/documents/drafting";
import { answerConfirmation, prepareConfirmationSet, reviewConfirmation } from "@/lib/documents/engine";
import { runDocumentQualityGate } from "@/lib/documents/quality";
import { clearDocumentsStore } from "@/lib/documents/store";
import { clearFreezeStore, saveFreezeConfirmation } from "@/lib/freeze/store";
import { NON_JSON_ERROR_MESSAGE, postJson } from "@/lib/http/safe-json";
import {
  __clearStoreForTests,
  createSession,
  saveSession,
} from "@/lib/onboarding/store";
import type { ReportDocument } from "@/lib/audit/types";
import type { ConsumerProfile } from "@/lib/documents/types";

const JORDAN_LEE: ConsumerProfile = {
  legalName: "Jordan Lee",
  street: "123 Main St",
  city: "Springfield",
  state: "IL",
  zip: "62701",
  phone: "555-987-6543",
  email: "jordan.lee@example.com",
  dateOfBirth: "1990-01-15",
  ssnLastFour: "1234",
};

const TIMELY_NOTICE_DATE = "2026-11-01";
const LATE_NOTICE_DATE = "2026-09-01";
const TODAY = "2026-11-20";

/** Collection account with no DOFD — a tradeline-data lead, not a
 *  collector-conduct lead (same shape as the collector-recipient
 *  tests). */
const MISSING_DOFD_ACCOUNT = {
  creditor: "Jordan Collections LLC",
  accountLastFour: "5566",
  status: "Collection",
  paymentStatus: "Collection",
  balance: 400,
  disputeNotation: true,
};

function report(content: ReportDocument["content"], bureau: ReportDocument["bureau"] = "Experian"): ReportDocument {
  return {
    bureau,
    reportDate: "2026-11-10",
    pages: [{ pageNumber: 1, readable: true }],
    content,
  };
}

function postReq(body: unknown) {
  return new Request("http://localhost/api/audit/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  clearAudits();
  clearDocumentsStore();
  clearFreezeStore();
  __clearStoreForTests();
});

describe("C-M1 — §1692g within-30-days route is reachable", () => {
  it("within-window notice date → Collector-only; outside-window and no date → CRA+Collector", () => {
    const first = runAudit({
      consumerId: "test-cm1",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
    });
    const accountId = first.accounts[0].permanentId;
    const timely = runAudit({
      consumerId: "test-cm1-timely",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
      collectorNoticeDates: { [accountId]: TIMELY_NOTICE_DATE },
      todayIso: TODAY,
    });
    const timelyFinding = timely.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    expect(timelyFinding).toBeDefined();
    expect(timelyFinding.recipient).toBe("Collector");

    const late = runAudit({
      consumerId: "test-cm1-late",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
      collectorNoticeDates: { [accountId]: LATE_NOTICE_DATE },
      todayIso: TODAY,
    });
    expect(late.findings.find((f) => f.fieldName === "date_of_first_delinquency")!.recipient).toBe("CRA+Collector");

    const none = runAudit({
      consumerId: "test-cm1-none",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
      todayIso: TODAY,
    });
    expect(none.findings.find((f) => f.fieldName === "date_of_first_delinquency")!.recipient).toBe("CRA+Collector");
  });

  it("within-window end to end: Collector-only Doc H with cease-collection language, no Doc D for the finding", () => {
    const first = runAudit({
      consumerId: "test-cm1-e2e",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
    });
    const accountId = first.accounts[0].permanentId;
    const run = runAudit({
      consumerId: "test-cm1-e2e",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
      collectorNoticeDates: { [accountId]: TIMELY_NOTICE_DATE },
      todayIso: TODAY,
    });
    const finding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    const set = buildConfirmationCards(run, "test-cm1-e2e");
    const card = set.cards.find((c) => c.findingId === finding.id)!;
    // Collector-only findings take the consumer-debt gate question.
    expect(card.question).toBe("Is this a consumer debt being collected by a debt collector?");
    const answered = answerCard(set, card.id, "yes");
    const { documents, heldOut } = draftDocuments({
      run,
      confirmationSet: answered,
      profile: JORDAN_LEE,
      identityEnclosures: { photoId: true, proofOfAddress: true },
      collectorAddresses: new Map([[finding.id, "100 Collector Way, Springfield, IL 62701"]]),
      collectorValidationNoticeDates: new Map([[finding.id, TIMELY_NOTICE_DATE]]),
      todayIso: TODAY,
    });
    const docH = documents.find((d) => d.letter === "H")!;
    expect(docH).toBeDefined();
    expect(docH.findingIds).toContain(finding.id);
    expect(docH.body).toMatch(/within the 30-day window/i);
    expect(docH.body).toMatch(/cease collection/i);
    expect(documents.filter((d) => d.letter === "D" && d.findingIds.includes(finding.id))).toHaveLength(0);
    expect(heldOut).not.toContain(finding.id);
  });

  it("outside-window end to end: Doc D for the bureau half, no Doc H", () => {
    const first = runAudit({
      consumerId: "test-cm1-e2e-late",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
    });
    const accountId = first.accounts[0].permanentId;
    const run = runAudit({
      consumerId: "test-cm1-e2e-late",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
      collectorNoticeDates: { [accountId]: LATE_NOTICE_DATE },
      todayIso: TODAY,
    });
    const finding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    expect(finding.recipient).toBe("CRA+Collector");
    const set = buildConfirmationCards(run, "test-cm1-e2e-late");
    const { documents } = draftDocuments({
      run,
      confirmationSet: set,
      profile: JORDAN_LEE,
      identityEnclosures: { photoId: true, proofOfAddress: true },
    });
    expect(documents.some((d) => d.letter === "D" && d.findingIds.includes(finding.id))).toBe(true);
    expect(documents.some((d) => d.letter === "H" && d.findingIds.includes(finding.id))).toBe(false);
  });

  it("re-classification moves a stored run onto the Collector-only route without minting a new run", () => {
    const run = runAudit({
      consumerId: "test-cm1-reclass",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
      todayIso: TODAY,
    });
    const accountId = run.accounts[0].permanentId;
    const findingBefore = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    expect(findingBefore.recipient).toBe("CRA+Collector");
    const updated = reclassifyAuditRun(run, {
      collectorNoticeDates: { [accountId]: TIMELY_NOTICE_DATE },
      todayIso: TODAY,
    });
    expect(updated.id).toBe(run.id);
    const findingAfter = updated.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    expect(findingAfter.recipient).toBe("Collector");
    // Finding ids are unchanged, so confirmation cards keep pointing
    // at the same findings.
    expect(findingAfter.id).toBe(findingBefore.id);
    expect(getAudit(run.id)?.findings.find((f) => f.id === findingBefore.id)?.recipient).toBe("Collector");
  });
});

describe("C-M2 — the session audit path receives the full RunAuditInput", () => {
  it("legalName from the session contact drives the §6.1 name check", async () => {
    const session = createSession("test-cm2-legal");
    session.contact.mailingFirstName = "Jordan";
    session.contact.mailingLastName = "Lee";
    session.reportDocuments = [
      report({
        personalInfo: { legalName: "Alex Morgan", dateOfBirth: "1990-01-15" },
        addresses: [{ street: "123 Main St", city: "Springfield", state: "IL", zip: "62701", current: true }],
        accounts: [],
      }),
    ];
    saveSession(session);
    const res = await postAuditRun(postReq({ sessionId: session.id }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string };
    const run = getAudit(body.id)!;
    const nameFinding = run.findings.find((f) => f.fieldName === "legal_name")!;
    expect(nameFinding).toBeDefined();
    expect(nameFinding.detail).toContain("Jordan Lee");
    expect(nameFinding.detail).toContain("Alex Morgan");
  });

  it("freeze confirmations from the freeze store drive the §6.5 effective-date check", async () => {
    const session = createSession("test-cm2-freeze");
    session.reportDocuments = [
      report({
        personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-01-15" },
        addresses: [{ street: "123 Main St", city: "Springfield", state: "IL", zip: "62701", current: true }],
        accounts: [],
        inquiries: [{ company: "Unknown Lender", date: "2026-05-01", type: "hard" }],
      }),
    ];
    saveSession(session);
    // No freeze on file: no freeze-evidence lead.
    const without = await postAuditRun(postReq({ sessionId: session.id }));
    const withoutRun = getAudit(((await without.json()) as { id: string }).id)!;
    expect(withoutRun.findings.some((f) => f.detail.includes("freeze_confirmations"))).toBe(false);

    saveFreezeConfirmation({
      id: "fc-test-cm2",
      requestId: "fr-test-cm2",
      consumerId: "test-cm2-freeze",
      agencyId: "experian",
      evidence: {
        kind: "official_written_confirmation",
        effectiveDate: "2026-01-01",
        confirmationNumber: "C1",
        agencyReferenceNumber: null,
        source: null,
        verificationDate: null,
        documentId: null,
      },
      confirmedAt: "2026-01-02T00:00:00Z",
    });
    const withFreeze = await postAuditRun(postReq({ sessionId: session.id }));
    expect(withFreeze.status).toBe(200);
    const withRun = getAudit(((await withFreeze.json()) as { id: string }).id)!;
    const freezeFinding = withRun.findings.find((f) => f.detail.includes("freeze_confirmations"))!;
    expect(freezeFinding).toBeDefined();
    expect(freezeFinding.section).toBe("6.5");
    expect(freezeFinding.detail).toContain("confirmed effective 2026-01-01");
  });

  it("a body-supplied legalName wins on the page path and drives the §6.1 check", async () => {
    const res = await postAuditRun(
      postReq({
        reports: [report({ personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-01-15" }, accounts: [] })],
        legalName: "Alex Morgan",
        persist: false,
      }),
    );
    expect(res.status).toBe(200);
    const run = getAudit(((await res.json()) as { id: string }).id)!;
    const nameFinding = run.findings.find((f) => f.fieldName === "legal_name")!;
    expect(nameFinding).toBeDefined();
    expect(nameFinding.detail).toContain("Alex Morgan");
  });

  it("re-classification accepts unsupportedItemIds and the finding becomes Unsupported and non-disputable", async () => {
    const run = runAudit({
      consumerId: "test-cm2-unsupported",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
    });
    const finding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    expect(finding.class).not.toBe("Unsupported allegation");
    // FA-003: re-classification needs the run owner's session.
    const session = createSession("test-cm2-unsupported");
    const res = await postAuditRun(
      postReq({ auditRunId: run.id, sessionId: session.id, unsupportedItemIds: [finding.itemPermanentId] }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { reclassified: boolean };
    expect(body.reclassified).toBe(true);
    const updated = getAudit(run.id)!;
    const unsupportedFinding = updated.findings.find((f) => f.id === finding.id)!;
    expect(unsupportedFinding.class).toBe("Unsupported allegation");
    const set = buildConfirmationCards(updated, "test-cm2-unsupported");
    const card = set.cards.find((c) => c.findingId === finding.id)!;
    // Not pre-marked ready, and never disputable even with the class.
    expect(card.answer).toBeNull();
    expect(cardIsDisputable(card, unsupportedFinding.class)).toBe(false);
  });

  it("re-classification derives the §7 lists from the confirmation set (setId)", async () => {
    const run = runAudit({
      consumerId: "test-cm2-set",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
    });
    const finding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    const set = prepareConfirmationSet(run, "test-cm2-set");
    const card = set.cards.find((c) => c.findingId === finding.id)!;
    const docsQuestion = (card.questions ?? []).find((q) => q.question === "Documents available?")!;
    expect(docsQuestion).toBeDefined();
    answerConfirmation(set.id, card.id, "no", { questionId: docsQuestion.id });
    // FA-003: re-classification needs the run owner's session.
    const session = createSession("test-cm2-set");
    const res = await postAuditRun(postReq({ auditRunId: run.id, sessionId: session.id, setId: set.id }));
    expect(res.status).toBe(200);
    const updated = getAudit(run.id)!;
    expect(updated.findings.find((f) => f.id === finding.id)!.class).toBe("Unsupported allegation");
  });

  it("re-classification rejects a malformed item list and an unknown run", async () => {
    const run = runAudit({
      consumerId: "test-cm2-bad",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
    });
    // FA-003: the owning session rides along — the 400/404s below
    // are about the payload, and auth is checked after the run and
    // set load, so they still fire first.
    const session = createSession("test-cm2-bad");
    const badList = await postAuditRun(postReq({ auditRunId: run.id, sessionId: session.id, unsupportedItemIds: "not-an-array" }));
    expect(badList.status).toBe(400);
    const unknown = await postAuditRun(postReq({ auditRunId: "audit-does-not-exist", sessionId: session.id, unsupportedItemIds: [] }));
    expect(unknown.status).toBe(404);
    const badSet = await postAuditRun(postReq({ auditRunId: run.id, sessionId: session.id, setId: "set-does-not-exist" }));
    expect(badSet.status).toBe(404);
  });
});

describe("C-M2 — §7 answers translate into audit inputs", () => {
  function accountRun() {
    const run = runAudit({
      consumerId: "test-cm2-derive",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
    });
    return { run, finding: run.findings.find((f) => f.fieldName === "date_of_first_delinquency")! };
  }

  it("'Documents available?' = no → unsupported; = yes → documentary proof", () => {
    const { run, finding } = accountRun();
    const set = buildConfirmationCards(run, "test-cm2-derive");
    const card = set.cards.find((c) => c.findingId === finding.id)!;
    const docsQuestion = (card.questions ?? []).find((q) => q.question === "Documents available?")!;
    const no = answerCard(set, card.id, "no", { questionId: docsQuestion.id });
    expect(deriveAuditInputsFromSet(no).unsupportedItemIds).toContain(finding.itemPermanentId);
    expect(deriveAuditInputsFromSet(no).documentaryProofItemIds).not.toContain(finding.itemPermanentId);
    const yes = answerCard(set, card.id, "yes", { questionId: docsQuestion.id });
    expect(deriveAuditInputsFromSet(yes).documentaryProofItemIds).toContain(finding.itemPermanentId);
    expect(deriveAuditInputsFromSet(yes).unsupportedItemIds).not.toContain(finding.itemPermanentId);
  });

  it("a complete four-element identity-theft branch → block-ready", () => {
    const { run, finding } = accountRun();
    const set = buildConfirmationCards(run, "test-cm2-derive");
    const card = set.cards.find((c) => c.findingId === finding.id)!;
    const notMine = (card.questions ?? []).find((q) => q.question === "Is this account yours?")!;
    const answered = answerCard(set, card.id, "no", {
      questionId: notMine.id,
      identityTheft: { ftcReport: true, policeReport: true, proofOfIdentity: true, statementNotMine: true },
    });
    expect(deriveAuditInputsFromSet(answered).blockReadyItemIds).toContain(finding.itemPermanentId);
    const partial = answerCard(set, card.id, "no", {
      questionId: notMine.id,
      identityTheft: { ftcReport: true, policeReport: false, proofOfIdentity: true, statementNotMine: true },
    });
    expect(deriveAuditInputsFromSet(partial).blockReadyItemIds).not.toContain(finding.itemPermanentId);
  });

  it("an unanswered 'Documents available?' moves nothing", () => {
    const { run, finding } = accountRun();
    const set = buildConfirmationCards(run, "test-cm2-derive");
    const derived = deriveAuditInputsFromSet(set);
    expect(derived.unsupportedItemIds).not.toContain(finding.itemPermanentId);
    expect(derived.documentaryProofItemIds).not.toContain(finding.itemPermanentId);
    expect(derived.blockReadyItemIds).not.toContain(finding.itemPermanentId);
  });
});

describe("C-M4 — an Unsupported allegation is never alleged", () => {
  it("cardIsDisputable refuses it even when the card was answered yes, and reviewSet holds it out", () => {
    const run = runAudit({
      consumerId: "test-cm4",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
    });
    const finding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    const updated = reclassifyAuditRun(run, { unsupportedItemIds: [finding.itemPermanentId] });
    const set = buildConfirmationCards(updated, "test-cm4");
    const card = set.cards.find((c) => c.findingId === finding.id)!;
    const answered = answerCard(set, card.id, "yes");
    const answeredCard = answered.cards.find((c) => c.id === card.id)!;
    expect(cardIsDisputable(answeredCard, "Unsupported allegation")).toBe(false);
    // The guard is what does the work: a face-of-report card that
    // IS ready on the record is disputable with any other class,
    // and never disputable as Unsupported.
    const readyCard = {
      ...answeredCard,
      faceOfReport: true,
      answer: "ready" as const,
      questions: [],
    };
    expect(cardIsDisputable(readyCard, "Confirmed inaccuracy")).toBe(true);
    expect(cardIsDisputable(readyCard, "Unsupported allegation")).toBe(false);
    const review = reviewSet(answered, updated);
    expect(review.ready.some((c) => c.findingId === finding.id)).toBe(false);
    expect(review.held.some((c) => c.findingId === finding.id)).toBe(true);
    // The stored-set path agrees (prepareConfirmationSet saves the
    // set, so reviewConfirmation reads the same cards).
    const stored = prepareConfirmationSet(updated, "test-cm4");
    expect(reviewConfirmation(stored.id, updated).ready.some((c) => c.findingId === finding.id)).toBe(false);
  });

  it("drafting holds it out with an unsupported reason and produces no letter for it", () => {
    const run = runAudit({
      consumerId: "test-cm4-draft",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
    });
    const finding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    const updated = reclassifyAuditRun(run, { unsupportedItemIds: [finding.itemPermanentId] });
    const set = buildConfirmationCards(updated, "test-cm4-draft");
    const card = set.cards.find((c) => c.findingId === finding.id)!;
    const answered = answerCard(set, card.id, "yes");
    const { documents, heldOut, skipped } = draftDocuments({
      run: updated,
      confirmationSet: answered,
      profile: JORDAN_LEE,
      identityEnclosures: { photoId: true, proofOfAddress: true },
    });
    expect(documents.some((d) => d.findingIds.includes(finding.id))).toBe(false);
    expect(heldOut).toContain(finding.id);
    expect(skipped.find((s) => s.findingId === finding.id)?.reason).toMatch(/unsupported/i);
  });

  it("the quality gate fails a document that cites an Unsupported finding, even if it was marked disputable", () => {
    const run = runAudit({
      consumerId: "test-cm4-gate",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
    });
    const finding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    const updated = reclassifyAuditRun(run, { unsupportedItemIds: [finding.itemPermanentId] });
    const unsupported = updated.findings.find((f) => f.id === finding.id)!;
    const doc = {
      letter: "D",
      bureau: "Experian",
      recipientType: "CRA",
      recipientAddress: "1 Bureau Way, Springfield, IL 62701",
      findingIds: [unsupported.id],
      authorityIds: ["fcra-1681i"],
      body: `The balance is 400. The date of first delinquency is ${unsupported.reportedValue}. Please investigate.`,
    } as unknown as Parameters<typeof runDocumentQualityGate>[0];
    const { gate } = runDocumentQualityGate(doc, {
      findings: updated.findings,
      disputableFindingIds: new Set([unsupported.id]),
    });
    expect(gate.passed).toBe(false);
    expect(gate.failures.some((f) => /unsupported allegation/i.test(f))).toBe(true);
  });
});

describe("G-E1 / G-E2 / safe-json — documents page fetches", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const PAGE_PATH = path.resolve(__dirname, "../app/documents/page.tsx");
  const pageSrc = () => fs.readFileSync(PAGE_PATH, "utf-8");

  function functionSrc(src: string, name: string, endMarker: string): string {
    const start = src.indexOf(name);
    const end = src.indexOf(endMarker, start);
    return src.slice(start, end === -1 ? undefined : end);
  }

  it("no raw .json() call remains on the documents page — every fetch goes through safe-json", () => {
    const src = pageSrc();
    expect(src).toContain('from "@/lib/http/safe-json"');
    expect(src).toContain("postJson");
    expect(src).toContain("readJsonResponse");
    expect(src).not.toContain(".json()");
  });

  it("a non-JSON server answer yields a plain-words error, never a parser message", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response("<!DOCTYPE html><html><body>Server error</body></html>", {
          status: 500,
          headers: { "Content-Type": "text/html" },
        }),
    );
    await expect(postJson("/api/documents/confirmations/answer", {})).rejects.toThrow(NON_JSON_ERROR_MESSAGE);
    try {
      await postJson("/api/documents/confirmations/answer", {});
      expect.unreachable();
    } catch (e) {
      expect(e instanceof Error ? e.message : "").not.toMatch(/Unexpected token|DOCTYPE|is not valid JSON/);
    }
  });

  it("the demo loader is wrapped (try/catch, plain-words message, retry)", () => {
    const src = pageSrc();
    const demo = functionSrc(src, "async function loadAuditAndConfirmations", "async function answerSupplementary");
    expect(demo).toContain("try {");
    expect(demo).toContain("catch");
    expect(demo).toContain("The demo audit could not be loaded. Try again.");
    expect(demo).toContain("setDemoLoadFailed(true)");
    expect(src).toContain("Try the demo again");
    expect(src).toContain('role="alert"');
  });

  it("card answers are non-optimistic: applied only after the server confirms, with a plain-words failure message", () => {
    const src = pageSrc();
    const answer = functionSrc(src, "async function answerCurrent", "function furnisherAnswersFor");
    expect(answer).toContain("postJson(");
    expect(answer).toContain("setAnswering(true)");
    expect(answer).toContain("Your answer could not be saved. Try again.");
    // The local state update happens after the confirmed save.
    expect(answer.indexOf("postJson(")).toBeLessThan(answer.indexOf("setCards("));
    expect(answer.indexOf("postJson(")).toBeLessThan(answer.indexOf("setCardIndex("));
    const supplementary = functionSrc(src, "async function answerSupplementary", "async function answerCurrent");
    expect(supplementary).toContain("postJson(");
    expect(supplementary).toContain("Your answer could not be saved. Try again.");
    expect(supplementary.indexOf("postJson(")).toBeLessThan(supplementary.indexOf("setCards("));
  });

  it("prepareLetters re-classifies from the §7 set before drafting, and aborts on failure", () => {
    const src = pageSrc();
    const prepare = functionSrc(src, "async function prepareLetters", "async function openLetter");
    expect(prepare).toContain('postJson("/api/audit/run", { auditRunId, setId, sessionId })');
    expect(prepare).toContain("Your answers could not be applied to the audit. Try again.");
    expect(prepare.indexOf('"/api/audit/run"')).toBeLessThan(prepare.indexOf('"/api/documents/draft"'));
  });

  it("the C-M1 notice step asks for validation-notice dates before cards are built", () => {
    const src = pageSrc();
    expect(src).toContain("continueNoticeStep");
    expect(src).toContain("Validation notice date");
    expect(src).toContain("collectorNoticeDates: dates");
    expect(src).toContain("collectionAccountsForRun");
    // The real loader asks for the dates instead of building cards
    // straight from the first run.
    const real = functionSrc(src, "async function loadRealAuditAndConfirmations", "async function continueNoticeStep");
    expect(real).toContain("collectionAccountsForRun(run.id)");
    expect(real).toContain("setNoticeStep(");
  });
});
