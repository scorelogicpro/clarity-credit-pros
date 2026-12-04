/**
 * Audit run API — Master Prompt Part III §3–§6, §8–§9, §14, I.8 stage A5.
 *
 * POST { consumerId, reports, goalSummary? } → runs the deterministic
 * audit engine (ingest → extract → §6 checks → §6.8 comparison →
 * §6.9 classification → legal mapping → §6.10 forensic records →
 * deliverables A–F, H, J → VI.3 account cards) and returns the run
 * summary. The full run is retrievable at GET /api/audit/[id].
 * FA-001: the persisted path requires the owning sessionId —
 * a bare consumerId is refused with 403, because the run and its
 * tracking log are filed under that consumer and the run reads
 * their freeze confirmations.
 *
 * POST { reports, persist: false } → the /audit page path: the same
 * engine, but the audit is NOT saved to any consumer — no tracking
 * log is opened and the run is filed under a per-run ephemeral id,
 * never the shared "ui-consumer" placeholder. The summary carries
 * persisted: false plus the grouped cards, so the page needs no
 * second fetch. Use this for ad-hoc page runs; use the session path
 * (or a real consumerId) for anything that must be kept.
 *
 * POST { sessionId } (Pass 1, Wave 2) → the same engine over the
 * session's stored extracted report documents: the session must have
 * non-empty reportDocuments (else 400 "No extracted report is stored
 * for this session yet."), the run id is recorded on the session as
 * auditRunId, and the returned summary has exactly the same shape as
 * the { consumerId, reports } path.
 *
 * POST { demoFixture: "FX-01" } (P1-4, G-M1 completion) → the same
 * engine over the FX-01 synthetic fixture, loaded server-side from
 * lib/audit/fixtures — the documents demo no longer fetches FX-01
 * through GET /api/audit/fixtures, so that GET is gated in
 * production. Only "FX-01" is accepted (the one fixture the demo
 * uses); it runs as the persisted synthetic-consumer run, exactly
 * as the demo's old client-side call did (tracking log opens; the
 * SAMPLE stamp and sign/send refusal live on the demo path
 * downstream). It cannot be combined with auditRunId or sessionId.
 *
 * POST { auditRunId, ... } (P0-7 re-classification) → re-runs §6.9
 * classification on a stored run from its own §6 leads, with the
 * inputs that only exist after the first audit: collectorNoticeDates
 * (the §1692g window), unsupportedItemIds / documentaryProofItemIds /
 * blockReadyItemIds (the §7 record), and — when setId is supplied —
 * those three lists derived server-side from the confirmation set
 * (deriveAuditInputsFromSet). The finding ids are unchanged, so
 * confirmation cards keep pointing at the same findings. No new
 * audit is minted and no §6 checks are re-run: legalName and
 * freezeConfirmations affect the §6 checks, not classification, so
 * they belong on a fresh run (session / reports path), not here.
 *
 * Session path (P0-7 / C-M2): the run receives the full
 * RunAuditInput the session holds — legalName from the session's
 * stored contact (mailing first + last name), freezeConfirmations
 * from the freeze store for the session's consumer (bureau freezes
 * and fraud alerts), and any blockReady / documentaryProof /
 * unsupported item ids supplied in the body. The page and persisted
 * paths accept the same body lists (and the persisted path also
 * reads freeze confirmations for its consumer).
 *
 * No dispute documents are generated here. The audit is Forensic
 * Auditor v2.0 (lib/audit/forensic-v2): the model runs the v2.0
 * prompt and code verifies every reported value against the report.
 * Without the model configured the request is refused (503).
 */

import { buildV2ReportView } from "@/lib/audit/forensic-v2/report";
import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { reclassifyAuditRun } from "@/lib/audit/engine";
import { runSessionAudit, freezeConfirmationsForConsumer } from "@/lib/audit/session-run";
import { FIXTURES } from "@/lib/audit/fixtures";
import { getAudit } from "@/lib/audit/store";
import type { ReclassifyOptions as ClassifyOptions } from "@/lib/audit/finding-source";
import { runForensicAudit } from "@/lib/audit/session-run";
import type { AuditRun } from "@/lib/audit/types";
import { AUDIT_MODEL_REQUIRED, testFindingSource } from "@/lib/audit/finding-source";
import { isForensicV2Available } from "@/lib/audit/forensic-v2/run";
import { examinedItemsCount, type ReportDocument } from "@/lib/audit/types";
import { deriveAuditInputsFromSet } from "@/lib/documents/confirmation";
import { openTrackingLogForAudit } from "@/lib/documents/engine";
import { getConfirmationSet } from "@/lib/documents/store";
import { listFraudAlerts, listFreezeConfirmations } from "@/lib/freeze/store";
import { getSession, saveSession } from "@/lib/onboarding/store";
import { ownsConsumerSession, sessionOwnsRecord, sessionRefusedResponse } from "@/lib/command-center/session-guard";
import { checkRateLimit } from "@/lib/http/rate-limit";
import type { OnboardingSession } from "@/lib/onboarding/store";
import type { Bureau } from "@/lib/onboarding/first-look";
import { ensureHydrated } from "@/lib/integrations/hydration";
import { withJsonErrors } from "@/lib/http/json-handler";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

function runSummary(run: AuditRun) {
  return {
    id: run.id,
    auditLabel: run.auditLabel,
    bureausReceived: run.bureausReceived,
    comparisonsNotRun: run.comparisonsNotRun,
    findings: run.findings.length,
    findingsByClass: run.deliverables.executiveSummary.findingsByClass,
    findingsBySeverity: run.deliverables.executiveSummary.findingsBySeverity,
    accountsExamined: run.deliverables.executiveSummary.accountsExamined,
    itemsExamined: examinedItemsCount(run.deliverables.executiveSummary),
    inquiries: run.deliverables.executiveSummary.inquiries,
    publicRecords: run.deliverables.executiveSummary.publicRecords,
    cards: run.cards.length,
    findingCards: run.findingCards.length,
    qualityGate: run.qualityGate,
    engine: run.engine,
    modelCalls: run.modelCalls,
    v2Report: buildV2ReportView(run),
  };
}

/** Group account / finding cards the way GET /api/audit/cards does,
 *  so a page-path (persist: false) run can carry its cards in the
 *  response instead of needing a second fetch. */
function groupCards<T extends { group: "Being disputed" | "Needs your answer" | "Looks accurate" }>(items: T[]) {
  return {
    "Being disputed": items.filter((c) => c.group === "Being disputed"),
    "Needs your answer": items.filter((c) => c.group === "Needs your answer"),
    "Looks accurate": items.filter((c) => c.group === "Looks accurate"),
  };
}

/** Strict YYYY-MM-DD validation (S2-18): the §1692g window is
 *  decided from a recorded validation-notice date, so a malformed
 *  date must be rejected, never guessed at. */
function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function parseCollectorNoticeDates(body: Record<string, unknown>): { dates?: Record<string, string>; error?: string } {
  const raw = body.collectorNoticeDates;
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) return { error: "collectorNoticeDates must be an object of account permanent id to YYYY-MM-DD date." };
  const dates: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== "string" || !isValidIsoDate(value)) {
      return { error: `collectorNoticeDates["${key}"] must be a YYYY-MM-DD date.` };
    }
    dates[key] = value;
  }
  return { dates };
}

/** A body field that must be an array of strings when supplied
 *  (blockReadyItemIds / documentaryProofItemIds /
 *  unsupportedItemIds). A non-array, or an array with a non-string
 *  member, is a 400 — a mistyped id list must never silently
 *  classify nothing. */
function parseStringArray(body: Record<string, unknown>, key: string): { values?: string[]; error?: string } {
  const raw = body[key];
  if (raw === undefined || raw === null) return {};
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== "string")) {
    return { error: `${key} must be an array of strings when supplied.` };
  }
  return { values: [...new Set(raw as string[])] };
}

/** Freeze / fraud-alert confirmations supplied in the body, in the
 *  engine's shape ({ bureau, effectiveDate, kind }). Validated the
 *  same way as the §1692g dates: a malformed entry is a 400, never
 *  a silently dropped confirmation. */
function parseFreezeConfirmations(body: Record<string, unknown>): {
  values?: { bureau: Bureau; effectiveDate: string; kind: "freeze" | "fraud_alert" }[];
  error?: string;
} {
  const raw = body.freezeConfirmations;
  if (raw === undefined || raw === null) return {};
  if (!Array.isArray(raw)) return { error: "freezeConfirmations must be an array when supplied." };
  const values: { bureau: Bureau; effectiveDate: string; kind: "freeze" | "fraud_alert" }[] = [];
  for (const [i, entry] of raw.entries()) {
    const e = entry as Partial<{ bureau: unknown; effectiveDate: unknown; kind: unknown }>;
    if (!e || typeof e !== "object") return { error: `freezeConfirmations[${i}] must be an object.` };
    if (e.bureau !== "Experian" && e.bureau !== "Equifax" && e.bureau !== "TransUnion") {
      return { error: `freezeConfirmations[${i}].bureau must be Experian, Equifax, or TransUnion.` };
    }
    if (typeof e.effectiveDate !== "string" || !isValidIsoDate(e.effectiveDate)) {
      return { error: `freezeConfirmations[${i}].effectiveDate must be a YYYY-MM-DD date.` };
    }
    if (e.kind !== "freeze" && e.kind !== "fraud_alert") {
      return { error: `freezeConfirmations[${i}].kind must be "freeze" or "fraud_alert".` };
    }
    values.push({ bureau: e.bureau, effectiveDate: e.effectiveDate, kind: e.kind });
  }
  return { values };
}

/** The session's legal name (§6.1, S2-08) and the freeze
 *  confirmations for a consumer now live in
 *  lib/audit/session-run.ts, shared with the extraction pipeline's
 *  auto-run — this route used to define both inline. */

export const POST = withJsonErrors(async function POST(request: Request) {
  // Forensic Auditor v2.0 is the only audit: without the model there
  // is nothing to run, so the request is refused plainly.
  if (!isForensicV2Available() && !testFindingSource()) {
    return NextResponse.json({ error: AUDIT_MODEL_REQUIRED }, { status: 503 });
  }
  // FA-006: the audit is model-backed compute on caller data, so
  // the route is rate-limited before any work is done.
  const limited = checkRateLimit(request, "sensitiveWrite");
  if (limited) return limited;
  await ensureHydrated();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("Request body must be JSON.");
  }
  const { consumerId: consumerIdInput, reports: reportsInput, goalSummary, sessionId, goalCategory, legalName, collectorNoticeDates, todayIso, persist, auditRunId, setId, blockReadyItemIds, documentaryProofItemIds, unsupportedItemIds, freezeConfirmations, demoFixture } = (body ?? {}) as {
    consumerId?: unknown;
    reports?: unknown;
    goalSummary?: unknown;
    sessionId?: unknown;
    goalCategory?: unknown;
    legalName?: unknown;
    collectorNoticeDates?: unknown;
    todayIso?: unknown;
    persist?: unknown;
    auditRunId?: unknown;
    setId?: unknown;
    blockReadyItemIds?: unknown;
    documentaryProofItemIds?: unknown;
    unsupportedItemIds?: unknown;
    freezeConfirmations?: unknown;
    demoFixture?: unknown;
  };
  // The demo flag supplies the reports + consumer, so both start
  // as the body's values and are replaced below when it is set.
  let consumerId = consumerIdInput;
  let reports = reportsInput;
  const noticeDates = parseCollectorNoticeDates(body as Record<string, unknown>);
  if (noticeDates.error) return badRequest(noticeDates.error);
  const blockReady = parseStringArray(body as Record<string, unknown>, "blockReadyItemIds");
  if (blockReady.error) return badRequest(blockReady.error);
  const documentaryProof = parseStringArray(body as Record<string, unknown>, "documentaryProofItemIds");
  if (documentaryProof.error) return badRequest(documentaryProof.error);
  const unsupported = parseStringArray(body as Record<string, unknown>, "unsupportedItemIds");
  if (unsupported.error) return badRequest(unsupported.error);
  const freezeBody = parseFreezeConfirmations(body as Record<string, unknown>);
  if (freezeBody.error) return badRequest(freezeBody.error);
  if (auditRunId !== undefined && auditRunId !== null && typeof auditRunId !== "string") {
    return badRequest("auditRunId must be a string when supplied.");
  }
  if (setId !== undefined && setId !== null && typeof setId !== "string") {
    return badRequest("setId must be a string when supplied.");
  }
  if (todayIso !== undefined && todayIso !== null && (typeof todayIso !== "string" || !isValidIsoDate(todayIso))) {
    return badRequest("todayIso must be a YYYY-MM-DD date when supplied.");
  }
  if (goalCategory !== undefined && goalCategory !== null && typeof goalCategory !== "string") {
    return badRequest("goalCategory must be a string when supplied.");
  }
  if (legalName !== undefined && legalName !== null && typeof legalName !== "string") {
    return badRequest("legalName must be a string when supplied.");
  }
  // Demo path (P1-4, G-M1 completion): POST { demoFixture:
  // "FX-01" } runs the audit on the FX-01 synthetic fixture,
  // loaded server-side from the fixtures module — the documents
  // demo no longer fetches FX-01 through GET /api/audit/fixtures,
  // so that GET is gated in production. Only "FX-01" is accepted
  // (the one fixture the demo uses); it runs as the persisted
  // synthetic-consumer run below, exactly as the demo's old
  // client-side call did. It cannot be combined with auditRunId
  // or sessionId.
  if (demoFixture !== undefined && demoFixture !== null) {
    if (demoFixture !== "FX-01") {
      return badRequest("demoFixture must be \"FX-01\" when supplied.");
    }
    if (
      (typeof auditRunId === "string" && auditRunId.length > 0) ||
      (typeof sessionId === "string" && sessionId.length > 0)
    ) {
      return badRequest("demoFixture cannot be combined with auditRunId or sessionId.");
    }
    if (persist === false) {
      return badRequest("demoFixture runs the persisted demo path; persist: false does not apply to it.");
    }
    reports = FIXTURES["FX-01"].reports;
    consumerId = "synthetic-consumer";
  }
  // Re-classification branch (P0-7 / C-M1, C-M2): re-run §6.9 on a
  // stored run from its own leads, with the inputs that only exist
  // after the first audit. When setId is supplied, the §7 lists
  // are derived from that confirmation set and unioned with any
  // lists supplied in the body — the set is the record, the body
  // is an addition, never a replacement.
  if (typeof auditRunId === "string" && auditRunId.length > 0) {
    const run = getAudit(auditRunId);
    if (!run) return NextResponse.json({ error: `No audit run ${auditRunId}. Run the audit first.` }, { status: 404 });
    let derived = { unsupportedItemIds: [] as string[], documentaryProofItemIds: [] as string[], blockReadyItemIds: [] as string[] };
    if (typeof setId === "string" && setId.length > 0) {
      const set = getConfirmationSet(setId);
      if (!set) return NextResponse.json({ error: `No confirmation set ${setId}.` }, { status: 404 });
      derived = deriveAuditInputsFromSet(set);
    }
    // FA-003: re-classification mutates a stored run, so it needs
    // the run owner's session — the same rule as the document
    // routes. The demo consumer's runs stay re-classifiable
    // without a session (sessionOwnsRecord's exact-match demo
    // allowance, synthetic data only).
    const reclassSessionId = typeof sessionId === "string" ? sessionId : "";
    if (!sessionOwnsRecord(reclassSessionId, run.consumerId)) return sessionRefusedResponse();
    const options: ClassifyOptions = {
      collectorNoticeDates: noticeDates.dates,
      todayIso: (todayIso as string | undefined) ?? undefined,
      blockReadyItemIds: [...new Set([...(blockReady.values ?? []), ...derived.blockReadyItemIds])],
      documentaryProofItemIds: [...new Set([...(documentaryProof.values ?? []), ...derived.documentaryProofItemIds])],
      unsupportedItemIds: [...new Set([...(unsupported.values ?? []), ...derived.unsupportedItemIds])],
    };
    const updated = reclassifyAuditRun(run, options);
    return NextResponse.json({ ...runSummary(updated), reclassified: true });
  }
  // Session path: run the audit over the session's stored extracted
  // report documents (real-report pipeline). The documents page
  // calls this after extraction is ready. FA-001: this branch
  // applies only when the caller supplies NO reports — a call
  // that supplies reports AND a sessionId is a persisted-path run
  // authorized by that session (the session is checked against
  // the consumerId below), not a run over the session's stored
  // documents. Without that split, a persisted run could never
  // carry its authorizing session: this branch would refuse it
  // with 400 for having no stored documents. The run itself lives
  // in lib/audit/session-run.ts, shared with the extraction
  // pipeline's auto-run — the route and the pipeline must not
  // drift apart.
  if (typeof sessionId === "string" && sessionId.length > 0 && reports === undefined) {
    const session = getSession(sessionId);
    if (!session) return NextResponse.json({ error: "Session not found." }, { status: 404 });
    if (!session.reportDocuments || session.reportDocuments.length === 0) {
      return badRequest("No extracted report is stored for this session yet.");
    }
    const run = await runSessionAudit(session, {
      // P0-7 / C-M2: the full RunAuditInput the session holds.
      // legalName drives the §6.1 name check; freeze confirmations
      // drive the §6.5 effective-date check. A body-supplied
      // legalName / freeze list wins over the stored one.
      legalName: (legalName as string | null) ?? undefined,
      freezeConfirmations: freezeBody.values,
      collectorNoticeDates: noticeDates.dates,
      todayIso: (todayIso as string | undefined) ?? undefined,
      blockReadyItemIds: blockReady.values,
      documentaryProofItemIds: documentaryProof.values,
      unsupportedItemIds: unsupported.values,
    });
    // runSessionAudit returns null only when the session holds no
    // documents — already rejected above — so this is unreachable
    // in practice; guard it so a null can never reach runSummary.
    if (!run) return badRequest("No extracted report is stored for this session yet.");
    return NextResponse.json(runSummary(run));
  }
  // Report validation is shared by the page path and the persisted
  // path below — both run the same engine over the same input.
  if (!Array.isArray(reports) || reports.length === 0) {
    return badRequest("reports must be a non-empty array of structured report documents.");
  }
  for (const [i, report] of reports.entries()) {
    const r = report as Partial<ReportDocument>;
    if (!r || typeof r.bureau !== "string" || typeof r.reportDate !== "string" || !Array.isArray(r.pages) || typeof r.content !== "object") {
      return badRequest(`reports[${i}] is not a valid report document (bureau, reportDate, pages, content are required).`);
    }
  }
  if (goalSummary !== undefined && goalSummary !== null && typeof goalSummary !== "string") {
    return badRequest("goalSummary must be a string when supplied.");
  }
  // Page path (the /audit page, persist: false): the visitor's
  // reports are audited WITHOUT saving the audit to any consumer.
  // No tracking log is opened, nothing is recorded on a session,
  // and the run is never filed under a shared fake id — the old page
  // sent consumerId "ui-consumer", so every visitor's real report
  // audit landed under one shared id, mixed with every other
  // visitor's and unreachable from their own session. The engine
  // takes a consumerId, so this path passes a per-run ephemeral id
  // that is never reused and is excluded from the staff consumer
  // list; the run still sits in the engine's in-memory map (that is
  // what the cards view reads), so this is "in-memory only", not
  // zero-storage — full non-persistence needs a persist flag
  // threaded through lib/audit/engine.ts (saveAudit), which this
  // route cannot do from here. The cards ride along in the response
  // so the page never needs a second fetch for an unsaved run.
  if (persist === false) {
    const run = await runForensicAudit({
      consumerId: `page-run-${randomUUID()}`,
      reports: reports as ReportDocument[],
      goalSummary: (goalSummary as string | null) ?? null,
      goalCategory: (goalCategory as string | null) ?? null,
      legalName: (legalName as string | null) ?? null,
      freezeConfirmations: freezeBody.values,
      collectorNoticeDates: noticeDates.dates,
      todayIso: (todayIso as string | undefined) ?? undefined,
      blockReadyItemIds: blockReady.values,
      documentaryProofItemIds: documentaryProof.values,
      unsupportedItemIds: unsupported.values,
    });
    return NextResponse.json({
      ...runSummary(run),
      persisted: false,
      cardsByGroup: groupCards(run.cards),
      findingCardsByGroup: groupCards(run.findingCards),
    });
  }
  if (typeof consumerId !== "string" || consumerId.length === 0) {
    return badRequest("consumerId is required.");
  }
  if (consumerId === "ui-consumer") {
    return badRequest(
      "consumerId \"ui-consumer\" is a shared placeholder, not a consumer. Page audits run with persist: false instead; session audits use the session's real consumer id.",
    );
  }
  // FA-001: the persisted path mints a stored run + tracking log
  // under the named consumer and reads that consumer's freeze
  // confirmations into it, so a bare consumerId is refused. The
  // caller must present the owning session (ownsConsumerSession —
  // the demo consumer keeps its exact-match allowance, synthetic
  // data only). The 400s above still fire first, so a missing or
  // placeholder consumerId keeps its old message.
  if (!ownsConsumerSession(typeof sessionId === "string" ? sessionId : "", consumerId)) {
    return sessionRefusedResponse();
  }
  const run = await runForensicAudit({
    consumerId,
    reports: reports as ReportDocument[],
    goalSummary: (goalSummary as string | null) ?? null,
    goalCategory: (goalCategory as string | null) ?? null,
    legalName: (legalName as string | null) ?? null,
    freezeConfirmations: freezeBody.values ?? freezeConfirmationsForConsumer(consumerId),
    collectorNoticeDates: noticeDates.dates,
    todayIso: (todayIso as string | undefined) ?? undefined,
    blockReadyItemIds: blockReady.values,
    documentaryProofItemIds: documentaryProof.values,
    unsupportedItemIds: unsupported.values,
  });
  // S3-16 (§13 Mode A step 6; I.8 stage A5 exit gate): the
  // tracking log opens at audit completion, with every item
  // "Not Started", and is carried through drafting.
  openTrackingLogForAudit(run, consumerId);
  return NextResponse.json(runSummary(run));
});
