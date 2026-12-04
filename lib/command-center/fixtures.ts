/**
 * Synthetic end-to-end scenario — Master Prompt Part VIII.
 *
 * Builds a coherent consumer journey through the REAL engines
 * (Sessions 1–4) with synthetic data only — invented consumer,
 * creditors, dates, and balances — because real redacted fixtures
 * are still Awaiting Integration. Nothing here is a real consumer,
 * a real mailing, or a real freeze.
 *
 * The scenario leaves the Command Center in a rich, verifiable
 * state: an onboarding session complete with 3 reports uploaded, a
 * full FX-01 audit (4 findings), a confirmation set with 1 card
 * still waiting, 3 drafted letters of which 2 were mailed manually,
 * 1 response recorded as corrected, 1 Experian freeze confirmed by
 * official written confirmation, 1 ChexSystems request with no
 * verified procedure, and an active initial fraud alert.
 *
 * The stores are cleared first, so the scenario is reproducible.
 */

import { FX_01 } from "@/lib/audit/fixtures";
import { runAudit } from "@/lib/audit/engine";
import { clearAudits } from "@/lib/audit/store";
import {
  answerConfirmation,
  draftPackage,
  openDocument,
  prepareConfirmationSet,
  recordResponse,
  signAndSend,
} from "@/lib/documents/engine";
import {
  clearDocumentsStore,
  getDocument,
  getTrackingLog,
  saveTrackingLog,
} from "@/lib/documents/store";
import { updateTrackingRow } from "@/lib/documents/tracking";
import type { ConsumerProfile } from "@/lib/documents/types";
import {
  approveAndSubmitRequest,
  generateRequest,
  runEligibility,
  saveProfile,
  verifyFreeze,
} from "@/lib/freeze/engine";
import { placeFraudAlert } from "@/lib/freeze/alerts";
import { clearFreezeStore, saveFraudAlert } from "@/lib/freeze/store";
import { scanFirstLook, type ExtractionRow } from "@/lib/onboarding/first-look";
import { __clearStoreForTests, createSession } from "@/lib/onboarding/store";
import { resumeMirror, suspendMirror } from "@/lib/integrations/supabase-client";
import { resumeAnthropicCalls, suspendAnthropicCalls } from "@/lib/integrations/anthropic-client";
import { resumeSmtpSends, suspendSmtpSends } from "@/lib/integrations/smtp-client";
import { resumeTwilioSends, suspendTwilioSends } from "@/lib/integrations/twilio-client";
import { clearCommandCenterStore } from "./store";
import { registerSession } from "./assemble";
import { grantTextConsent } from "./preferences";
import { fireEventNotification } from "./notifications";

export const SCENARIO_CONSUMER_ID = "synthetic-consumer-1";

const CONSUMER_PROFILE: ConsumerProfile = {
  legalName: "Alex Morgan",
  street: "100 Example Way",
  city: "Springfield",
  state: "IL",
  zip: "62701",
  phone: "555-010-1234",
  email: "alex.morgan@example.test",
  dateOfBirth: "1985-04-12",
  ssnLastFour: "1234",
};

const FREEZE_PROFILE = {
  consumerId: SCENARIO_CONSUMER_ID,
  legalFirstName: "Alex",
  legalLastName: "Morgan",
  middleName: "J",
  previousNames: ["Alex J. Rivera"],
  currentAddress: "100 Example Way, Springfield, IL 62701",
  previousAddresses: ["200 Old Road, Springfield, IL 62701"],
  dateOfBirth: "1985-04-12",
  email: "alex.morgan@example.test",
  telephone: "555-010-1234",
  stateOfResidence: "IL",
  identityTheftOccurred: true,
  ftcIdentityTheftReport: true,
  policeReport: false,
  selectedAgencyIds: ["experian", "equifax", "transunion", "chexsystems", "sagestream"],
  reusedFields: ["legalFirstName", "legalLastName", "currentAddress", "dateOfBirth", "email", "telephone"],
  pendingApplication: true,
  timingNoticeAcknowledged: true,
  goalCategory: "home",
  ssnLastFour: "1234",
  prepareAuthorized: true,
  submitAuthorized: true,
  prepareAuthorizationId: null,
  submitAuthorizationId: null,
};

export interface ScenarioResult {
  consumerId: string;
  sessionId: string;
  auditRunId: string;
  confirmationSetId: string;
  documentIds: string[];
  trackingLogId: string;
  freezeRequestId: string;
  notificationsFired: string[];
  notes: string[];
}

/** Build the scenario. Throws if any engine step fails. */
export async function buildScenario(): Promise<ScenarioResult> {
  // Synthetic data must never reach Postgres: suspend the mirror
  // while the scenario seeds (the stores are cleared first), and
  // always resume afterwards — even when a step throws. Model calls
  // are suspended for the same reason: synthetic runs must never
  // spend a real model call. Email/text sends are suspended too:
  // synthetic runs must never send a real message.
  suspendMirror();
  suspendAnthropicCalls();
  suspendSmtpSends();
  suspendTwilioSends();
  try {
    return await buildScenarioInner();
  } finally {
    resumeMirror();
    resumeAnthropicCalls();
    resumeSmtpSends();
    resumeTwilioSends();
  }
}

async function buildScenarioInner(): Promise<ScenarioResult> {
  const notes: string[] = [];
  const consumerId = SCENARIO_CONSUMER_ID;

  clearAudits();
  clearDocumentsStore();
  clearFreezeStore();
  __clearStoreForTests();
  clearCommandCenterStore();

  // --- Onboarding (Session 1): completed wizard, 3 reports uploaded.
  const session = createSession(consumerId);
  session.profile = {
    ...session.profile,
    goal_category: "home",
    goal_summary: "Buy a home",
    target_timeline: "1_3_months",
    documents_ready: ["photo_id", "proof_of_address", "credit_reports"],
    problem_types: ["late_payments", "collections"],
    update_preference: "text",
    experience_level: "first_timer",
    sentiment: "motivated",
    notes_for_team: "",
  };
  session.uploadSlots = session.uploadSlots.map((slot) => ({
    ...slot,
    status: "uploaded",
    fileName: `FX-01-${slot.bureau}.pdf`,
    reportDate: "2026-10-01",
    pageCount: 4,
  }));
  session.currentStep = "complete";
  session.completed = true;
  session.updatedAt = new Date().toISOString();
  registerSession(consumerId, session.id);

  // --- Audit (Session 2): full FX-01 run.
  const run = runAudit({ consumerId, reports: FX_01, goalSummary: "Buy a home" });
  if (run.auditLabel !== "full") throw new Error(`Scenario audit should be full, got ${run.auditLabel}.`);
  if (run.findings.length !== 4) throw new Error(`Scenario audit should have 4 findings, got ${run.findings.length}.`);

  // First Look (VI.1) over stored extraction rows from the audit.
  const rows: ExtractionRow[] = run.accounts.map((account) => ({
    permanentId: account.permanentId,
    bureau: account.bureau,
    accountName: account.creditor,
    accountLastFour: account.accountLastFour,
    accountType: account.input.accountType ?? "Not reported",
    status: account.input.status ?? "Not reported",
    category:
      (account.input.status ?? "").toLowerCase().includes("collection")
        ? "collection"
        : (account.input.status ?? "").toLowerCase().includes("charged off")
          ? "charge-off"
          : (account.input.status ?? "").toLowerCase().includes("late")
            ? "late"
            : "current",
    statusCurrentWithLateMarks:
      (account.input.status ?? "").toLowerCase().includes("current") &&
      Object.values(account.input.paymentHistory ?? {}).some((m) => ["30", "60", "90", "120+"].includes(m)),
    sourceLabel: "REPORT-SHOWN",
  }));
  session.extractionRows = rows;
  session.firstLook = scanFirstLook(rows, run.bureausReceived);
  if (session.firstLook.status !== "ready") throw new Error("Scenario First Look should be ready.");

  // --- Documents (Session 3): confirmations, draft, sign & mail two.
  const set = prepareConfirmationSet(run, consumerId);
  // Answer every knowledge-dependent card except the
  // personal-information card, which needs the consumer to pick the
  // correct value — so exactly one card is still waiting.
  for (const card of set.cards) {
    if (card.answer === null && card.kind !== "personal_info") {
      if (card.disputesIf === "yes" || card.disputesIf === "no") {
        answerConfirmation(set.id, card.id, card.disputesIf);
      }
    }
  }
  const waitingCards = set.cards.filter((c) => c.answer === null);
  if (waitingCards.length !== 1 || waitingCards[0].kind !== "personal_info") {
    throw new Error(`Scenario should leave exactly one personal-information card waiting, got ${waitingCards.length}.`);
  }
  const { documents, trackingLog } = draftPackage({
    run,
    confirmationSet: set,
    profile: CONSUMER_PROFILE,
    identityEnclosures: { photoId: true, proofOfAddress: true },
  });
  if (documents.length < 2) throw new Error(`Scenario should draft at least two documents, got ${documents.length}.`);
  notes.push(`${documents.length} document(s) drafted; tracking log opened.`);

  const mailed: string[] = [];
  for (const [i, doc] of documents.slice(0, 2).entries()) {
    openDocument(doc.id);
    const result = await signAndSend({
      documentId: doc.id,
      consumerId,
      signatureText: "Alex Morgan",
      method: "typed",
      statementChecked: true,
      mailVia: "manual",
      trackingNumber: `940711020000000000000${i + 1}`,
      mailDate: "2026-11-10",
    });
    if (result.mail.status !== "mailed_manual") throw new Error(`Scenario mailing ${i + 1} did not record.`);
    mailed.push(doc.id);
  }

  // Delivery recorded for the first mailed document (consumer-supplied
  // delivery confirmation), then a corrected response for one finding.
  const firstDoc = documents[0];
  // Re-read the stored log: signAndSend already updated the stored
  // rows to "Dispute Sent", and updating the stale draft-time log
  // object would overwrite those statuses back to "Not Started".
  const storedLog = getTrackingLog(trackingLog.id);
  if (!storedLog) throw new Error("Scenario tracking log missing after mailing.");
  const firstRow = storedLog.rows.find((r) => firstDoc.findingIds.includes(r.findingId));
  if (!firstRow) throw new Error("Scenario tracking log has no row for the first document.");
  const deliveredLog = updateTrackingRow(storedLog, firstRow.findingId, {
    dateReceived: "2026-11-14",
    note: "Delivered by USPS Certified Mail. Response window opened.",
  });
  saveTrackingLog(deliveredLog);
  const responseRow = deliveredLog.rows.find((r) => r.findingId === firstRow.findingId);
  if (!responseRow) throw new Error("Scenario lost the delivered row.");
  const responseFinding = run.findings.find((f) => f.id === firstRow.findingId);
  if (!responseFinding) throw new Error("Scenario finding missing for the response.");
  const response = recordResponse({
    consumerId,
    response: {
      id: "resp-synthetic-1",
      trackingRowId: firstRow.findingId,
      findingIds: [firstRow.findingId],
      receivedDate: "2026-11-16",
      type: "corrected",
      summary: "Bureau corrected the balance.",
      updatedReportEnclosed: true,
      frivolousNoticeGiven: null,
      reinsertionClaimed: false,
      reinsertionNoticeGiven: null,
    },
    findings: run.findings,
    trackingRow: responseRow,
    receivedByDeadline: true,
    writtenResultsWithReport: true,
    evidenceConsidered: true,
    stillReportedUnchanged: false,
    newlyReported: [],
    remainingInaccuracies: [],
    previouslyDeleted: false,
  });
  notes.push(`Response recorded for one finding (${response.audit.issuesAddressed.length} issue(s) addressed).`);

  // --- Freeze (Session 4): Experian confirmed, ChexSystems manual.
  saveProfile(FREEZE_PROFILE);
  const assessment = runEligibility({ consumerId, agencyId: "experian" });
  const destination = "Experian online freeze portal (consumer-provided destination)";
  const generated = generateRequest({
    consumerId,
    agencyId: "experian",
    template: "A",
    profile: FREEZE_PROFILE,
    assessmentId: assessment.id,
    consumerProvidedDestination: destination,
  });
  if (!generated.ok) throw new Error(`Scenario freeze request failed: ${generated.reason}.`);
  if (!generated.request) throw new Error("Scenario freeze request generated without a request.");
  const request = generated.request;
  const submitted = approveAndSubmitRequest({
    requestId: request.id,
    consumerId,
    channel: "consumer-action",
    authorizations: [
      {
        id: "auth-synthetic-1",
        consumerId,
        scope: "external_submission",
        granted: true,
        grantedAt: new Date().toISOString(),
        revokedAt: null,
        destination,
        documentIds: [request.id],
      },
    ],
  });
  if (!submitted.ok) throw new Error(`Scenario freeze submission failed: ${submitted.reason ?? "unknown"}.`);
  const confirmed = verifyFreeze({
    requestId: request.id,
    consumerId,
    agencyId: "experian",
    evidence: {
      kind: "official_written_confirmation",
      effectiveDate: "2026-11-16",
      confirmationNumber: "EXP-123456",
      agencyReferenceNumber: null,
      source: "Experian written confirmation letter",
      verificationDate: "2026-11-16",
      documentId: null,
    },
  });
  if (!confirmed.confirmed) throw new Error(`Scenario freeze confirmation failed: ${confirmed.reason}.`);
  // ChexSystems' procedure was verified 2026-11-21 (Phase 2,
  // item 9): the scenario outcome is now ADDITIONAL LEGAL REVIEW
  // REQUIRED — a verified procedure with an unpinned legal basis.
  const chex = runEligibility({ consumerId, agencyId: "chexsystems" });
  if (chex.outcome !== "ADDITIONAL LEGAL REVIEW REQUIRED") {
    throw new Error(`Scenario ChexSystems outcome should be ADDITIONAL LEGAL REVIEW REQUIRED, got ${chex.outcome}.`);
  }
  const alert = placeFraudAlert({
    consumerId,
    bureauId: "experian",
    type: "initial",
    confirmationNumber: "FA-987654",
    source: "Experian fraud alert confirmation",
    identityTheftReportOnFile: false,
    placedAt: "2026-11-16T00:00:00.000Z",
  });
  if (!alert.ok) throw new Error(`Scenario fraud alert failed: ${alert.reason ?? "unknown"}.`);
  // placeFraudAlert constructs the alert; the caller stores it.
  saveFraudAlert(alert.alert);
  notes.push("Experian freeze confirmed by official written confirmation; ChexSystems has no verified procedure; initial fraud alert active.");

  // --- Notifications (Session 5): fire the real events, text channel.
  const prefs = grantTextConsent(consumerId, "onboarding portal step", "text");
  const fired: string[] = [];
  const fire = async (event: Parameters<typeof fireEventNotification>[0]["event"], trigger: string, findingId?: string) => {
    const result = await fireEventNotification({ consumerId, event, triggerRecord: trigger, findingId, prefs });
    if (!result.ok) throw new Error(`Scenario notification ${event} failed: ${result.reason ?? "unknown"}.`);
    if (result.notification) fired.push(result.notification.id);
  };
  await fire("first_look_ready", session.id);
  await fire("audit_complete", run.id);
  await fire("confirmation_cards_waiting", set.id);
  await fire("mailed", documents[0].id);
  await fire("delivered", documents[0].id);
  await fire("response_received", response.audit.id, firstRow.findingId);
  await fire("item_corrected_or_deleted", `${trackingLog.id}:${firstRow.findingId}`);
  await fire("freeze_submitted", request.id);
  await fire("freeze_confirmed", request.id);
  // Re-read from the store: signAndSend does not mutate the local
  // draft objects, so only stored state says which doc is unsigned.
  const storedDocs = documents.map((d) => getDocument(d.id)).filter((d): d is NonNullable<typeof d> => Boolean(d));
  const readyDoc = storedDocs.find((d) => d.readiness === "MAIL-READY" && !d.signature);
  if (!readyDoc) throw new Error("Scenario should leave one document unsigned and ready to sign.");
  await fire("package_ready_to_sign", readyDoc.id);

  const finalLog = getTrackingLog(trackingLog.id);
  return {
    consumerId,
    sessionId: session.id,
    auditRunId: run.id,
    confirmationSetId: set.id,
    documentIds: documents.map((d) => d.id),
    trackingLogId: finalLog?.id ?? trackingLog.id,
    freezeRequestId: request.id,
    notificationsFired: fired,
    notes,
  };
}
