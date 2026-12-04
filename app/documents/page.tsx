/**
 * Documents page — Master Prompt Part III §7, §11, §12; VI.4–VI.6.
 *
 * Confirmation cards → review → letters → Sign & Send → tracking.
 * One card at a time, one question at a time; answers save on every
 * tap. Letters generate only from confirmed / face-of-report items.
 * The consumer must open a letter before signing is enabled, and
 * nothing is mailed without the signature and the authorization row.
 * LetterStream is NOT_CONFIGURED, so the provider path refuses with
 * PROVIDER_NOT_CONFIGURED and the manual path records the
 * consumer's own certified mailing from its tracking number.
 *
 * Real data by default: when the consumer arrives from their
 * onboarding session (?session=), the audit runs on THEIR reports
 * (POST /api/audit/run { sessionId }) and letters are drafted from
 * confirmed findings plus the consumer's real stored contact (the
 * draft route builds the profile server-side from the session).
 * The FX-01 synthetic fixture is available only behind the explicit
 * "Try the demo (synthetic data)" button, and never runs when real
 * data exists unless the consumer explicitly chooses it. Fixture
 * data is never presented as the consumer's audit.
 */
"use client";

import { toEmbeddableImage } from "@/lib/documents/embeddable-image";
import { withoutTrackingBlock } from "@/lib/documents/letter-text";
import { useEffect, useRef, useState } from "react";
import { NON_JSON_ERROR_MESSAGE, postJson, readJsonResponse } from "@/lib/http/safe-json";
import { resolveOnboardingSessionId, storeOnboardingSessionId } from "@/lib/command-center/session";
import { resolveDocumentsMode } from "@/lib/documents/mode";
import { evaluateFurnisherCheck, FURNISHER_CHECK_EXCEPTIONS } from "@/lib/documents/furnisher-check";
import type { FurnisherCheckAnswers } from "@/lib/documents/furnisher-check";
import type { ExtractionStatus } from "@/lib/documents/mode";

interface Card {
  id: string;
  findingId: string;
  recipient: string;
  kind: string;
  bureau: string;
  defect: string;
  creditor: string | null;
  /** Furnisher/creditor mailing address as printed on the report
   *  for this account, if shown — prefill for the § 1022.43
   *  dispute address. Null when the report shows none. */
  furnisherAddress: string | null;
  question: string;
  faceOfReport: boolean;
  answer: string | null;
  evidencePrompt: string;
  pickOptions: string[] | null;
  /** S3-03: the full §7 per-item question set — the primary
   *  question first, then the supplementary questions. */
  questions?: { id: string; question: string; answer: string | null }[];
}

interface DocSummary {
  id: string;
  letter: string;
  title: string;
  bureau: string | null;
  recipient: string;
  readiness: string;
  qualityGate: { passed: boolean; failures: string[] };
  findingIds: string[];
}

interface TrackingRow {
  findingId: string;
  accountName: string;
  bureau: string;
  status: string;
  trackingNumber: string | null;
  responseDeadline: string | null;
  responseDeadlineBasis: string | null;
}

const SYNTHETIC_PROFILE = {
  legalName: "Alex Morgan",
  street: "123 Main St",
  city: "Springfield",
  state: "IL",
  zip: "62701",
  phone: "555-123-4567",
  email: "alex.morgan@example.com",
  dateOfBirth: "1985-04-12",
  ssnLastFour: "6789",
  reportNumbers: { Experian: "FX-01-EXP", Equifax: "FX-01-EQF", TransUnion: "FX-01-TU" },
};

export default function DocumentsPage() {
  const [stage, setStage] = useState<"start" | "confirm" | "review" | "letters" | "sent">("start");
  const [auditRunId, setAuditRunId] = useState("");
  const [setId, setSetId] = useState("");
  const [cards, setCards] = useState<Card[]>([]);
  const pendingCards = cards.filter((c) => !c.faceOfReport);
  const readyCards = cards.filter((c) => c.faceOfReport);
  const [cardIndex, setCardIndex] = useState(0);
  /** 2026-11-22: only cards that need an answer are walked one by
   *  one. Face-of-report items are ready on the record alone — they
   *  go straight into the letters and are listed, collapsed, on the
   *  review screen. */
  const [showReadyList, setShowReadyList] = useState(false);
  const [readyCount, setReadyCount] = useState(0);
  const [heldCount, setHeldCount] = useState(0);
  const [looksAccurateCount, setLooksAccurateCount] = useState(0);
  const [docs, setDocs] = useState<DocSummary[]>([]);
  const [heldOut, setHeldOut] = useState<string[]>([]);
  const [openDoc, setOpenDoc] = useState<{ id: string; body: string; signed: boolean; archived: boolean } | null>(null);
  const [signatureText, setSignatureText] = useState("");
  const [statementChecked, setStatementChecked] = useState(false);
  const [photoId, setPhotoId] = useState(false);
  const [proofOfAddress, setProofOfAddress] = useState(false);
  /** S3 keys of the consumer's actual uploaded identity images
   *  (S3-04b). The checkboxes are gone: an enclosure counts as
   *  supplied only when its image was uploaded and stored. */
  const [photoIdKey, setPhotoIdKey] = useState<string | null>(null);
  const [proofOfAddressKey, setProofOfAddressKey] = useState<string | null>(null);
  /** Uploaded file names, for display next to the stored state. */
  const [photoIdFileName, setPhotoIdFileName] = useState<string | null>(null);
  const [proofOfAddressFileName, setProofOfAddressFileName] = useState<string | null>(null);
  const [identityUploadError, setIdentityUploadError] = useState("");
  /** Notarization is a consumer step outside the platform (S3-25):
   *  the affidavit closes under 28 U.S.C. § 1746 and needs no notary. */
  const [notarizeAffidavit, setNotarizeAffidavit] = useState(false);
  /** Draw-a-signature (S3-20) + saved-signature reuse (S3-21). */
  const [signatureMethod, setSignatureMethod] = useState<"typed" | "drawn">("typed");
  const [signatureImage, setSignatureImage] = useState<string | null>(null);
  const [saveSignature, setSaveSignature] = useState(false);
  const [savedSignature, setSavedSignature] = useState<{ signatureText: string; method: "typed" | "drawn"; signatureImage: string | null } | null>(null);
  const [deliveryWindow, setDeliveryWindow] = useState<string | null>(null);
  const [mailingInstructions, setMailingInstructions] = useState<string[]>([]);
  const [downloadState, setDownloadState] = useState<{ url: string | null; error: string | null }>({ url: null, error: null });
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  /** Validation-notice dates for confirmed collector findings, keyed by
   *  finding id. The date decides the § 1692g 30-day window in the Doc
   *  H collector letter; blank means no notice was received (the
   *  letter then takes the outside-window form). */
  const [collectorNoticeDates, setCollectorNoticeDates] = useState<Record<string, string>>({});
  /** Consumer-confirmed collector dispute addresses, keyed by finding
   *  id — the address shown on the validation notice, report, or
   *  statement (§11.1, the Doc G pattern). Prefilled on screen from
   *  the address printed on the report when the report shows one;
   *  the consumer confirms or corrects it here. Only edited
   *  (non-empty) values are sent: untouched cards fall back
   *  server-side to the address printed on the report, and when the
   *  report shows none either the Doc H letter is held and the
   *  reason is shown on the letters screen. */
  const [collectorAddresses, setCollectorAddresses] = useState<Record<string, string>>({});
  /** Why a finding produced no letter — shown on the letters screen,
   *  so a held letter is never silent. */
  const [skipped, setSkipped] = useState<{ findingId: string; reason: string }[]>([]);
  /** § 1022.43 check answers for furnisher-half findings, keyed by
   *  finding id. The furnisher name is prefilled from the creditor
   *  that reported the account (for a collection account, the
   *  collector) — the consumer confirms or corrects it — and the
   *  dispute address is prefilled from the furnisher address as
   *  printed on the report, when the report shows one. The six
   *  questions and the exception are answered here; the draft route
   *  records the check server-side. A check is only sent when the
   *  furnisher is named AND the dispute address is present — an
   *  unnamed or unaddressed check is never recorded, so no Doc G
   *  letter can be produced from it. */
  const [furnisherCheckAnswers, setFurnisherCheckAnswers] = useState<Record<string, FurnisherCheckAnswers>>({});
  const [trackingNumber, setTrackingNumber] = useState("");
  const [mailDate, setMailDate] = useState("");
  /** Mail class for the manual path: certified mail with return
   *  receipt (tracking number required) or first class (no tracking
   *  number exists). Chosen at send time. */
  const [mailClass, setMailClass] = useState<"certified" | "first-class">("certified");
  /** LetterStream mail class (2026-11-22): certified or first class. */
  const [providerMailClass, setProviderMailClass] = useState<"certified" | "first-class">("certified");
  /** In-flight guard for "Run the audit on my reports" (D9): a
   *  double-tap used to fire two audit runs. */
  const [runningAudit, setRunningAudit] = useState(false);
  /** LetterStream availability (D2): the provider button is only
   *  offered when the provider is actually connected. The safe
   *  default is unavailable — a failed status check hides the
   *  button rather than risking a refused attempt. */
  const [letterStreamConfigured, setLetterStreamConfigured] = useState(false);
  const [message, setMessage] = useState("");
  const [tracking, setTracking] = useState<TrackingRow[]>([]);
  const [summary, setSummary] = useState<Record<string, unknown> | null>(null);

  // ---- Real-path session state ---------------------------------------
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionLoaded, setSessionLoaded] = useState(false);
  const [docConsumerId, setDocConsumerId] = useState("synthetic-consumer");
  const [demoEntryAllowed, setDemoEntryAllowed] = useState(false);
  useEffect(() => {
    setDemoEntryAllowed(new URLSearchParams(window.location.search).get("demo") === "1");
  }, []);
  const [hasRealRun, setHasRealRun] = useState(false);
  const [extractionStatus, setExtractionStatus] = useState<ExtractionStatus | null>(null);
  const [extractionCounts, setExtractionCounts] = useState<{ accounts: number; inquiries: number; publicRecords: number } | null>(null);
  const [extractionBureaus, setExtractionBureaus] = useState<string[]>([]);
  const [extractionFailure, setExtractionFailure] = useState<string | null>(null);
  /** Page ranges that could not be read even after a chunk repair
   *  retry, when the read is otherwise ready (extraction fix,
   *  2026-11-19). Named in the ready box below, never silently
   *  dropped. */
  const [extractionPartial, setExtractionPartial] = useState<{ startPage: number; endPage: number; reason: string; label?: string }[] | null>(null);
  const [demoChosen, setDemoChosen] = useState(false);
  /** Which path produced the current audit run ("real" | "demo"). */
  const [activePath, setActivePath] = useState<"real" | "demo" | null>(null);
  /** In-flight guard for card answers (G-E2): a tap while an answer
   *  is saving is ignored, so one tap is one saved answer. */
  const [answering, setAnswering] = useState(false);
  /** The demo loader failed (G-E1): the demo box shows the failure
   *  and offers a retry instead of leaving a dead end. */
  const [demoLoadFailed, setDemoLoadFailed] = useState(false);
  /** C-M1 two-phase §1692g step: the first audit run found
   *  collection accounts, so the consumer is asked for each
   *  account's validation-notice date BEFORE confirmation cards
   *  are built. The audit is then re-run with those dates, so a
   *  within-30-days finding is classified Collector-only from the
   *  start — no card is ever built on the wrong recipient. A blank
   *  date means no notice was received (outside-window route). */
  const [noticeStep, setNoticeStep] = useState<{
    kind: "real" | "demo";
    accounts: { accountPermanentId: string; creditor: string; bureau: string }[];
  } | null>(null);
  const [noticeStepDates, setNoticeStepDates] = useState<Record<string, string>>({});

  const mode = resolveDocumentsMode({ sessionId, extractionStatus, hasRealRun, demoChosen });

  // LetterStream availability (D2): read from /api/status once.
  // The engine refuses a provider attempt before signing when the
  // provider is unconfigured, so this only decides whether the
  // button is offered at all.
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/status");
        if (!res.ok) return;
        const data = await readJsonResponse(res);
        if (!data) return;
        const integrations = Array.isArray(data.integrations) ? data.integrations : [];
        const letterStream = integrations.find(
          (i: { name?: string; state?: string }) =>
            typeof i.name === "string" && i.name.startsWith("LetterStream"),
        );
        if (letterStream && letterStream.state !== "NOT_CONFIGURED") setLetterStreamConfigured(true);
      } catch {
        // Unknown provider state — the button stays hidden.
      }
    })();
  }, []);

  useEffect(() => {
    // The id comes from ?session= when the link carries it,
    // otherwise from the tab's stored session: the page used to
    // resolve from the URL alone, so arriving through the header
    // nav lost the session and the documents were always empty.
    const id = resolveOnboardingSessionId(window.location.search);
    if (!id) {
      setSessionLoaded(true);
      return;
    }
    storeOnboardingSessionId(id);
    setSessionId(id);
    // F-7: the extraction status for a session id. Best-effort —
    // null on any failure; the page continues without it. The
    // session and extraction-status fetches run in parallel — both
    // are keyed by the same ?session= id, so neither waits on the
    // other.
    const fetchExtraction = async () => {
      try {
        const exRes = await fetch(`/api/onboarding/extraction?sessionId=${encodeURIComponent(id)}`);
        if (!exRes.ok) return null;
        return await readJsonResponse(exRes);
      } catch {
        return null;
      }
    };
    const exPromise = fetchExtraction();
    (async () => {
      try {
        const sessionRes = await fetch(`/api/onboarding/session?id=${encodeURIComponent(id)}`);
        if (!sessionRes.ok) {
          setMessage("That onboarding session could not be found. Open your documents from your onboarding session.");
          setSessionLoaded(true);
          return;
        }
        const session = await readJsonResponse(sessionRes);
        if (!session) {
          setMessage("Your session could not be loaded. Open your documents from your onboarding session.");
          setSessionLoaded(true);
          return;
        }
        if (typeof session.consumerId === "string" && session.consumerId.length > 0) {
          setDocConsumerId(session.consumerId);
        }
        // Stored identity images (S3-04b): the shared record — a
        // license uploaded in the wizard already shows as attached
        // here, and vice versa. The wizard and this page read and
        // write the same session.identityImages.
        const images = session.identityImages as
          | { photoId: { s3Key: string; fileName: string } | null; proofOfAddress: { s3Key: string; fileName: string } | null }
          | null
          | undefined;
        if (images?.photoId) {
          setPhotoIdKey(images.photoId.s3Key);
          setPhotoIdFileName(images.photoId.fileName);
          setPhotoId(true);
        }
        if (images?.proofOfAddress) {
          setProofOfAddressKey(images.proofOfAddress.s3Key);
          setProofOfAddressFileName(images.proofOfAddress.fileName);
          setProofOfAddress(true);
        }
        // The audit-run side records the session's auditRunId when an
        // audit has run for it; read it loosely — the field is added
        // by that side and may not exist on older sessions.
        if (typeof session.auditRunId === "string" && session.auditRunId.length > 0) {
          setHasRealRun(true);
        }
      } catch {
        setMessage("Your session could not be loaded. Open your documents from your onboarding session.");
        setSessionLoaded(true);
        return;
      }
      // Extraction state gates the real-path button. The extraction
      // endpoint is built by a sibling change; a 404 means it is not
      // there yet, and is treated as "idle" (no report read yet)
      // rather than an error. (F-7: fetched in parallel with the
      // session above; this only applies the result.)
      const ex = await exPromise;
      if (ex) {
        if (typeof ex.status === "string") setExtractionStatus(ex.status as ExtractionStatus);
        if (ex.counts && typeof ex.counts === "object") setExtractionCounts(ex.counts);
        if (Array.isArray(ex.bureaus)) setExtractionBureaus(ex.bureaus);
        if (typeof ex.failureReason === "string") setExtractionFailure(ex.failureReason);
        if (Array.isArray(ex.partial)) setExtractionPartial(ex.partial);
      } else {
        setExtractionStatus("idle");
      }
      setSessionLoaded(true);
    })();
  }, []);

  /** Collection accounts on a stored audit run, grouped by account
   *  (C-M1): the accounts whose findings need a validation-notice
   *  date before cards are built. Returns null when the run cannot
   *  be read — the caller then shows a plain-words message instead
   *  of proceeding on an unknown classification. */
  async function collectionAccountsForRun(runId: string): Promise<{ accountPermanentId: string; creditor: string; bureau: string }[] | null> {
    // The audit-detail route requires the owning session id. The
    // real path has one; the demo path does not, and the guard
    // allows the demo consumer (synthetic data only) without one.
    const url = sessionId
      ? `/api/audit/${encodeURIComponent(runId)}?sessionId=${encodeURIComponent(sessionId)}`
      : `/api/audit/${encodeURIComponent(runId)}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const run = await readJsonResponse(res);
    if (!run || !Array.isArray(run.findings) || !Array.isArray(run.accounts)) return null;
    const byAccount = new Map<string, { accountPermanentId: string; creditor: string; bureau: string }>();
    for (const finding of run.findings as { recipient?: string; accountPermanentId?: string | null; bureau?: string }[]) {
      if (finding.recipient !== "CRA+Collector" || !finding.accountPermanentId) continue;
      if (byAccount.has(finding.accountPermanentId)) continue;
      const account = (run.accounts as { permanentId: string; creditor: string }[]).find(
        (a) => a.permanentId === finding.accountPermanentId,
      );
      byAccount.set(finding.accountPermanentId, {
        accountPermanentId: finding.accountPermanentId,
        creditor: account?.creditor ?? "Collection account",
        bureau: finding.bureau ?? "",
      });
    }
    return [...byAccount.values()];
  }

  /** Build the confirmation cards for a finished audit run and move
   *  to the confirm stage. Shared by the real path, the demo path,
   *  and the C-M1 second run — the cards are always built from the
   *  run the notice dates were classified into. */
  async function loadConfirmations(runId: string, consumerId: string, path: "real" | "demo") {
    // The confirmations route requires the owning session id. The
    // real path sends it; the demo path has no session to send, and
    // the guard allows the demo consumer (synthetic data only).
    const confirmations = await postJson("/api/documents/confirmations", {
      auditRunId: runId,
      consumerId,
      ...(sessionId ? { sessionId } : {}),
    });
    if (confirmations.error) {
      setMessage(confirmations.error);
      return;
    }
    setAuditRunId(runId);
    setActivePath(path);
    setDocConsumerId(consumerId);
    setSetId(confirmations.id);
    setCards(confirmations.cardsDetail as Card[]);
    setReadyCount(confirmations.ready);
    setHeldCount(confirmations.held);
    setLooksAccurateCount(confirmations.looksAccurate ?? 0);
    setCardIndex(0);
    const all = confirmations.cardsDetail as Card[];
    // Nothing needs an answer → straight to the review screen.
    setStage(all.length > 0 && all.every((c) => c.faceOfReport) ? "review" : "confirm");
  }

  async function loadRealAuditAndConfirmations() {
    if (!sessionId || runningAudit) return;
    setRunningAudit(true);
    setMessage("");
    try {
      const run = await postJson("/api/audit/run", { sessionId });
      if (run.error) {
        setMessage(run.error);
        return;
      }
      // C-M1: a first pass over the run finds the collection
      // accounts; their notice dates are collected now, before any
      // card exists, and the audit is re-run with them (see
      // continueNoticeStep). With no collection accounts the cards
      // are built straight from this run.
      const collections = await collectionAccountsForRun(run.id);
      if (collections === null) {
        setMessage(NON_JSON_ERROR_MESSAGE);
        return;
      }
      if (collections.length > 0) {
        setNoticeStep({ kind: "real", accounts: collections });
        setNoticeStepDates({});
        return;
      }
      await loadConfirmations(run.id, docConsumerId, "real");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : NON_JSON_ERROR_MESSAGE);
    } finally {
      setRunningAudit(false);
    }
  }

  /** C-M1 second run: the audit, re-run with the validation-notice
   *  dates the consumer just entered, keyed by account. A blank
   *  date is no notice — that account keeps the outside-window
   *  CRA+Collector route. The cards are then built from this run,
   *  so a within-30-days finding arrives as Collector-only with
   *  its consumer-debt gate question, never as a bureau dispute. */
  async function continueNoticeStep(datesOverride?: Record<string, string>) {
    if (!noticeStep || runningAudit) return;
    const step = noticeStep;
    const dates = Object.fromEntries(
      Object.entries(datesOverride ?? noticeStepDates).filter(([, v]) => v.length > 0),
    );
    setNoticeStep(null);
    setRunningAudit(true);
    setMessage("");
    try {
      if (step.kind === "real") {
        if (!sessionId) {
          setMessage("Your session could not be loaded. Open your documents from your onboarding session.");
          setNoticeStep(step);
          return;
        }
        const run = await postJson("/api/audit/run", { sessionId, collectorNoticeDates: dates });
        if (run.error) {
          setMessage(run.error);
          setNoticeStep(step);
          return;
        }
        await loadConfirmations(run.id, docConsumerId, "real");
      } else {
        // P1-4 (G-M1): the demo runs FX-01 server-side — the
        // server loads the fixture from its own fixtures module,
        // so the demo never fetches it through the (now
        // production-gated) GET /api/audit/fixtures endpoint.
        const run = await postJson("/api/audit/run", {
          demoFixture: "FX-01",
          collectorNoticeDates: dates,
        });
        if (run.error) {
          setMessage(run.error);
          setNoticeStep(step);
          return;
        }
        await loadConfirmations(run.id, "synthetic-consumer", "demo");
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : NON_JSON_ERROR_MESSAGE);
      setNoticeStep(step);
    } finally {
      setRunningAudit(false);
    }
  }

  async function loadAuditAndConfirmations() {
    setMessage("");
    setDemoLoadFailed(false);
    try {
      // P1-4 (G-M1): the demo runs FX-01 server-side — POST
      // /api/audit/run { demoFixture: "FX-01" } loads the fixture
      // from the server's own fixtures module. The demo no longer
      // fetches FX-01 through GET /api/audit/fixtures, which is
      // gated in production. The rest of the flow is unchanged:
      // C-M1 notice dates, confirmation cards, SAMPLE stamp,
      // sign/send refusal.
      const run = await postJson("/api/audit/run", {
        demoFixture: "FX-01",
      });
      if (run.error) {
        setMessage(run.error);
        setDemoLoadFailed(true);
        return;
      }
      // C-M1, as on the real path: collection accounts get their
      // notice dates asked before any card is built.
      const collections = await collectionAccountsForRun(run.id);
      if (collections === null) {
        setMessage(NON_JSON_ERROR_MESSAGE);
        setDemoLoadFailed(true);
        return;
      }
      if (collections.length > 0) {
        setNoticeStep({ kind: "demo", accounts: collections });
        setNoticeStepDates({});
        return;
      }
      await loadConfirmations(run.id, "synthetic-consumer", "demo");
    } catch (e) {
      // G-E1: a failed demo fetch used to be a silent dead end —
      // no try/catch, no message, no way back. Now it is a
      // plain-words message and the demo button stays on screen to
      // retry. A non-JSON answer never surfaces as a parser error.
      setMessage(e instanceof Error ? e.message : "The demo audit could not be loaded. Try again.");
      setDemoLoadFailed(true);
    }
  }

  /** Answer one supplementary §7 question on the current card
   *  (S3-03). Supplementary answers never advance the card — the
   *  consumer answers as many as apply, then moves on. A changed
   *  answer can regenerate documents already drafted from it, so
   *  the response is surfaced when it does. */
  async function answerSupplementary(questionId: string, answer: "yes" | "no" | "not_sure") {
    const card = pendingCards[cardIndex];
    // G-E2: nothing is marked answered until the server confirms
    // it. A failed POST leaves the card exactly as it was, with a
    // plain-words message — the consumer taps again to retry, and
    // the UI never shows an answer the server never stored.
    if (answering) return;
    setAnswering(true);
    try {
      const data = await postJson("/api/documents/confirmations/answer", {
        setId,
        cardId: card.id,
        answer,
        questionId,
        ...(sessionId ? { sessionId } : {}),
      });
      if (data.error) {
        setMessage(data.error);
        return;
      }
      setReadyCount(data.ready);
      setHeldCount(data.held);
      setLooksAccurateCount(data.looksAccurate ?? looksAccurateCount);
      setCards((prev) =>
        prev.map((c) =>
          c.id === card.id
            ? { ...c, questions: (c.questions ?? []).map((q) => (q.id === questionId ? { ...q, answer } : q)) }
            : c,
        ),
      );
      if (data.regenerated?.length > 0 || data.removed?.length > 0) {
        setMessage(
          `Your answer changed a letter already prepared: ${data.regenerated.length} regenerated, ${data.removed.length} removed because the item can no longer be drafted.`,
        );
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Your answer could not be saved. Try again.");
    } finally {
      setAnswering(false);
    }
  }

  async function answerCurrent(answer: "yes" | "no" | "not_sure", pickedValue?: string) {
    const card = pendingCards[cardIndex];
    // G-E2: as above — the answer is applied to local state and
    // the card advances only after the server confirms the save.
    // A failed POST shows a plain-words message and stays on this
    // card, so the answer is never shown as recorded when it was
    // not. The guard also stops a double-tap saving twice.
    if (answering) return;
    setAnswering(true);
    try {
      const data = await postJson("/api/documents/confirmations/answer", {
        setId,
        cardId: card.id,
        answer,
        pickedValue,
        ...(sessionId ? { sessionId } : {}),
      });
      if (data.error) {
        setMessage(data.error);
        return;
      }
      setReadyCount(data.ready);
      setHeldCount(data.held);
      setLooksAccurateCount(data.looksAccurate ?? looksAccurateCount);
      setCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, answer } : c)));
      if (cardIndex + 1 < pendingCards.length) setCardIndex(cardIndex + 1);
      else setStage("review");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Your answer could not be saved. Try again.");
    } finally {
      setAnswering(false);
    }
  }

  /** Effective § 1022.43 answers for one card: the consumer's stored
   *  answers, or defaults (furnisher name prefilled from the creditor,
   *  dispute address prefilled from the address printed on the
   *  report, every question unanswered, no exception). The live
   *  preview on the page and the recorded check on the server use
   *  the same rule (evaluateFurnisherCheck), so the preview can
   *  never promise a letter the check would not produce. */
  function furnisherAnswersFor(card: Card): FurnisherCheckAnswers {
    return (
      furnisherCheckAnswers[card.findingId] ?? {
        furnisherName: card.creditor ?? "",
        furnisherAddress: card.furnisherAddress ?? "",
        coveredSubject: false,
        sentToDesignatedAddress: false,
        identifiesAccount: false,
        identifiesDisputedInformation: false,
        statesBasis: false,
        includesSupportingDocumentation: false,
        exceptionApplies: null,
      }
    );
  }

  function setFurnisherAnswer(card: Card, patch: Partial<FurnisherCheckAnswers>) {
    setFurnisherCheckAnswers((prev) => ({ ...prev, [card.findingId]: { ...furnisherAnswersFor(card), ...patch } }));
  }

  /** The six § 1022.43 questions, in the consumer's own words. */
  const FURNISHER_CHECK_QUESTIONS: { key: keyof Omit<FurnisherCheckAnswers, "furnisherName" | "furnisherAddress" | "exceptionApplies">; label: string }[] = [
    { key: "coveredSubject", label: "This dispute is about the account itself — what is owed, the terms, the payment history, or other information about creditworthiness." },
    { key: "sentToDesignatedAddress", label: "I will send this to the address the furnisher designates for disputes — the one shown on my report or statement — or to one of its business addresses if it designates none." },
    { key: "identifiesAccount", label: "The letter identifies the account (creditor and account number)." },
    { key: "identifiesDisputedInformation", label: "The letter identifies the specific information I dispute." },
    { key: "statesBasis", label: "The letter states the basis for the dispute." },
    { key: "includesSupportingDocumentation", label: "I will enclose supporting documentation with the letter (for example, the statement or payment record that shows the correct information)." },
  ];

  /** Upload one identity image (S3-04b): the file's bytes go to
   *  the private S3 bucket and the returned key is what drafting
   *  records. A failed upload leaves the enclosure unclaimed —
   *  attestation alone never makes a letter MAIL-READY. The demo
   *  has no session, so uploads need the real path. */
  async function uploadIdentityImage(kind: "photo-id" | "proof-of-address", file: File) {
    setIdentityUploadError("");
    if (!sessionId) {
      setIdentityUploadError("Identity images need your real session — the demo drafts letters without them. Open your documents from your onboarding session to attach images.");
      return;
    }
    // WebP / HEIC / oversized photos become a JPEG the letter PDF can embed (2026-11-22).
    file = await toEmbeddableImage(file);
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(new Error("Could not read the file."));
      reader.readAsDataURL(file);
    });
    try {
      const result = await postJson("/api/documents/identity-images", {
        sessionId,
        kind,
        fileName: file.name,
        fileType: file.type,
        fileData: base64,
      });
      if (kind === "photo-id") {
        setPhotoIdKey(result.s3Key as string);
        setPhotoIdFileName(result.fileName as string);
        setPhotoId(true);
      } else {
        setProofOfAddressKey(result.s3Key as string);
        setProofOfAddressFileName(result.fileName as string);
        setProofOfAddress(true);
      }
    } catch (e) {
      setIdentityUploadError(e instanceof Error ? e.message : "The image could not be stored.");
    }
  }

  /** Remove one identity image from the shared session record, so
   *  it no longer attaches to any letter — here or in the wizard.
   *  The S3 object itself is not deleted (no delete in the S3
   *  client); unreferenced, it is never read or attached again. */
  async function removeIdentityImage(kind: "photo-id" | "proof-of-address") {
    setIdentityUploadError("");
    if (!sessionId) {
      setIdentityUploadError("Identity images need your real session — open your documents from your onboarding session to remove images.");
      return;
    }
    const res = await fetch("/api/documents/identity-images", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, kind }),
    });
    const result = (await readJsonResponse(res)) ?? {};
    if (!res.ok) {
      setIdentityUploadError(result.error ?? "The image could not be removed.");
      return;
    }
    if (kind === "photo-id") {
      setPhotoIdKey(null);
      setPhotoIdFileName(null);
      setPhotoId(false);
    } else {
      setProofOfAddressKey(null);
      setProofOfAddressFileName(null);
      setProofOfAddress(false);
    }
  }

  /** Draw-a-signature canvas (S3-20): pointer drawing on a 2x
   *  backing store so the mark stays legible in print. */
  function canvasPos(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return { x: (e.clientX - rect.left) * (canvas.width / rect.width), y: (e.clientY - rect.top) * (canvas.height / rect.height) };
  }
  function drawStart(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture is a nicety; drawing works without it.
    }
    drawingRef.current = true;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { x, y } = canvasPos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // Dark ink: the mark is printed on white paper in the letter.
    ctx.strokeStyle = "#15161b";
    // A tap with no movement still leaves a visible dot.
    ctx.lineTo(x + 0.1, y + 0.1);
    ctx.stroke();
  }
  function drawMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const { x, y } = canvasPos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  }
  function drawEnd() {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    setSignatureImage(canvas.toDataURL("image/png"));
  }
  function clearSignature() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    setSignatureImage(null);
  }

  /** Saved signature (S3-21): loaded once when the letters stage
   *  opens; applying it still takes a tap per document. The owning
   *  session id is sent when the page has one (real path); the demo
   *  path has none and the guard allows the demo consumer. */
  async function loadSavedSignature() {
    if (!docConsumerId) return;
    try {
      const res = await fetch(
        `/api/documents/saved-signature?consumerId=${encodeURIComponent(docConsumerId)}${sessionId ? `&sessionId=${encodeURIComponent(sessionId)}` : ""}`,
      );
      if (!res.ok) return;
      const data = await readJsonResponse(res);
      if (data?.saved) setSavedSignature(data.saved as { signatureText: string; method: "typed" | "drawn"; signatureImage: string | null });
    } catch {
      // No saved signature is shown — signing still works by typing.
    }
  }

  async function prepareLetters() {
    // P0-7 / C-M2: before drafting, the §7 record is applied to
    // the audit (re-classification from the confirmation set):
    // "Documents available?" = "no" marks the item unsupported,
    // "yes" records documentary proof, and a complete four-element
    // identity-theft branch marks the item block-ready. The route
    // derives all three from the set server-side. If that step
    // fails, no letter is drafted from the stale classification —
    // the consumer tries again instead.
    if (auditRunId && setId) {
      try {
        // FA-001/FA-003: re-classification needs the run owner's
        // session (the route refuses without it); sessionId is
        // undefined on the demo path and JSON drops it there, and
        // the demo run is re-classifiable without a session.
        await postJson("/api/audit/run", { auditRunId, setId, sessionId });
      } catch (e) {
        setMessage(e instanceof Error ? e.message : "Your answers could not be applied to the audit. Try again.");
        return;
      }
    }
    const collectorValidationNoticeDates = Object.fromEntries(
      Object.entries(collectorNoticeDates).filter(([, v]) => v.length > 0),
    );
    const collectorAddressesPayload = Object.fromEntries(
      Object.entries(collectorAddresses).filter(([, v]) => v.length > 0),
    );
    // § 1022.43 answers are only sent when the furnisher is named
    // AND the dispute address is present — an unnamed or
    // unaddressed check is never recorded, so no Doc G letter can
    // be produced from it. A named, addressed check that does not
    // apply is still sent: the server records it as not applicable
    // and the draft result carries the honest reason in `skipped`.
    const furnisherCheckAnswersPayload = cards
      .filter((c) => (c.recipient === "CRA+Collector" || c.recipient === "Furnisher" || c.recipient === "CRA+Furnisher") && (c.answer === "yes" || c.answer === "ready"))
      .map((c) => ({ findingId: c.findingId, ...furnisherAnswersFor(c) }))
      .filter((a) => a.furnisherName.trim().length > 0 && a.furnisherAddress.trim().length > 0);
    const identityImageKeys = { photoId: photoIdKey, proofOfAddress: proofOfAddressKey };
    let data: Record<string, any>;
    try {
      data = await postJson(
        "/api/documents/draft",
        activePath === "real" && sessionId
          ? { auditRunId, setId, sessionId, identityEnclosures: { photoId, proofOfAddress }, identityImageKeys, collectorValidationNoticeDates, collectorAddresses: collectorAddressesPayload, furnisherCheckAnswers: furnisherCheckAnswersPayload, notarizeAffidavit }
          : { auditRunId, setId, profile: SYNTHETIC_PROFILE, identityEnclosures: { photoId, proofOfAddress }, identityImageKeys, collectorValidationNoticeDates, collectorAddresses: collectorAddressesPayload, furnisherCheckAnswers: furnisherCheckAnswersPayload, notarizeAffidavit },
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Your letters could not be prepared. Try again.");
      return;
    }
    if (data.error) {
      setMessage(data.error);
      return;
    }
    setDocs(data.documents as DocSummary[]);
    setHeldOut(data.heldOut as string[]);
    setSkipped((data.skipped as { findingId: string; reason: string }[]) ?? []);
    setMailingInstructions((data.mailingInstructions as string[]) ?? []);
    setStage("letters");
    void loadSavedSignature();
  }

  async function openLetter(docId: string, retried = false) {
    let doc: Record<string, any> | null;
    try {
      const docUrl = sessionId
        ? `/api/documents/${encodeURIComponent(docId)}?sessionId=${encodeURIComponent(sessionId)}`
        : `/api/documents/${encodeURIComponent(docId)}`;
      const res = await fetch(docUrl);
      if (res.status === 404 && !retried) {
        // The letter on screen is older than the server's copy (the
        // list was prepared before a restart or a re-draft). Letter
        // ids come from the items they cover, so preparing the
        // letters again restores the same id — then open it.
        setMessage("Refreshing your letters…");
        await prepareLetters();
        setMessage("");
        await openLetter(docId, true);
        return;
      }
      if (!res.ok) {
        const errData = await readJsonResponse(res);
        setMessage(errData?.error ?? NON_JSON_ERROR_MESSAGE);
        return;
      }
      doc = await readJsonResponse(res);
    } catch {
      setMessage(NON_JSON_ERROR_MESSAGE);
      return;
    }
    if (!doc) {
      setMessage(NON_JSON_ERROR_MESSAGE);
      return;
    }
    if (doc.error) {
      setMessage(doc.error);
      return;
    }
    try {
      await postJson("/api/documents/open", {
        documentId: docId,
        ...(sessionId ? { sessionId } : {}),
      });
    } catch {
      // Opening the letter does not depend on the open record.
    }
    setOpenDoc({
      id: docId,
      body: doc.body as string,
      signed: doc.signature != null,
      archived: typeof doc.s3Key === "string" && doc.s3Key.length > 0,
    });
    // Bring the opened letter (and its Previous / Next buttons) into view.
    setTimeout(() => document.getElementById("open-letter")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    // The banner must not promise signing in the demo: every sign/send
    // control is disabled there (demoActive), so a demo letter says so.
    // `demoActive` is the same flag the controls use — one source of
    // truth for "demo is active". The real-letter wording is unchanged.
    setMessage(
      demoActive
        ? "Letter opened. This is a sample — signing and sending are disabled for demo letters."
        : "Letter opened. You can sign it now.",
    );
  }

  /** Re-read the open letter's signed/archived flags after a failed
   *  send: the signature may already be recorded even though the
   *  mailing failed, and the download block must say so. */
  async function refreshOpenDoc(docId: string) {
    try {
      const docUrl = sessionId
        ? `/api/documents/${encodeURIComponent(docId)}?sessionId=${encodeURIComponent(sessionId)}`
        : `/api/documents/${encodeURIComponent(docId)}`;
      const res = await fetch(docUrl);
      if (!res.ok) return;
      const doc = await readJsonResponse(res);
      if (!doc) return;
      setOpenDoc((prev) =>
        prev && prev.id === docId
          ? {
              ...prev,
              signed: doc.signature != null,
              archived: typeof doc.s3Key === "string" && doc.s3Key.length > 0,
            }
          : prev,
      );
    } catch {
      // Download gating stays as it was — the letter itself is unchanged.
    }
  }

  /** Sign this letter without mailing it (VI.6 step 5): the
   *  consumer prints the signed PDF and mails it, then records the
   *  certified-mail receipt on the manual path below. */
  async function signOnly(): Promise<boolean> {
    if (!openDoc) {
      setMessage("Open the letter first — no signature is applied to a document you did not open.");
      return false;
    }
    if (!statementChecked) {
      setMessage("Check the box \"Everything in this letter is true to the best of my knowledge.\" before signing.");
      return false;
    }
    if (signatureMethod === "drawn" && !signatureImage) {
      setMessage("Draw your signature in the white box first.");
      return false;
    }
    if (signatureText.trim().length === 0) {
      setMessage(signatureMethod === "drawn" ? "Type your name under the drawn signature." : "Type your signature first.");
      return false;
    }
    let data: Record<string, any>;
    try {
      data = await postJson("/api/documents/sign", {
        documentId: openDoc.id,
        consumerId: docConsumerId,
        signatureText,
        method: signatureMethod,
        signatureImage: signatureMethod === "drawn" ? signatureImage : undefined,
        saveSignature,
        statementChecked,
        ...(sessionId ? { sessionId } : {}),
      });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "The letter could not be signed. Try again.");
      return false;
    }
    if (data.error) {
      if (String(data.error).includes("RELEASE_REQUIRED")) {
        await refreshLettersWithoutHeldItems();
        return false;
      }
      setMessage(String(data.error));
      return false;
    }
    setMessage("Signed. Download the signed letter below, print it, and mail it — then record the certified-mail receipt.");
    await refreshOpenDoc(openDoc.id);
    if (saveSignature) void loadSavedSignature();
    return true;
  }

  /** The letter as a PDF, every time with the signature in place and
   *  the driver's license and utility bill embedded at the bottom: an
   *  unsigned letter is signed first from the signature card, and a
   *  missing upload stops the download with what to add. */
  async function downloadLetterPdf() {
    if (!openDoc || !sessionId) return;
    if (!photoIdKey || !proofOfAddressKey) {
      const need = [!photoIdKey ? "your driver's license" : null, !proofOfAddressKey ? "your utility bill" : null].filter(Boolean).join(" and ");
      setMessage(`Upload ${need} first (Identity documents, above) — the downloaded letter carries both images at the bottom.`);
      return;
    }
    if (!openDoc.signed) {
      const signed = await signOnly();
      if (!signed) return;
    }
    setMessage("Preparing your signed letter with your driver's license and utility bill attached…");
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(openDoc.id)}/pdf?sessionId=${encodeURIComponent(sessionId)}`);
      if (!res.ok) {
        const err = await readJsonResponse(res);
        if (String(err?.detail ?? err?.error ?? "").includes("RELEASE_REQUIRED") || /staff review/i.test(String(err?.error ?? ""))) {
          await refreshLettersWithoutHeldItems();
          return;
        }
        setMessage(err?.error ?? "The letter could not be downloaded. Try again.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const i = docs.findIndex((d) => d.id === openDoc.id);
      a.download = i >= 0 ? `Letter-${docs[i].letter}-${String(docs[i].recipient).replace(/[^A-Za-z0-9]+/g, "-")}.pdf` : `${openDoc.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setMessage("Downloaded your signed letter with your driver's license and utility bill attached.");
    } catch {
      setMessage("The letter could not be downloaded. Check your connection and try again.");
    }
  }

  /** A letter that still holds an item waiting for staff review cannot
   *  leave. Prepare the letters again — the consumer draft route holds
   *  those items out — and tell the consumer what happened. */
  async function refreshLettersWithoutHeldItems() {
    setMessage("Some items in this letter are waiting for staff review. Preparing your letters again without them…");
    setOpenDoc(null);
    await prepareLetters();
    setMessage(
      "Your letters were prepared again. Items waiting for staff review were moved out — they are added once released. Open a letter to sign, download, or send it.",
    );
  }

  async function signAndSend(mailVia: "provider" | "manual") {
    if (!openDoc) {
      setMessage("Open the letter first — no signature is applied to a document you did not open.");
      return;
    }
    let data: Record<string, any>;
    try {
      data = await postJson("/api/documents/sign-send", {
        documentId: openDoc.id,
        consumerId: docConsumerId,
        signatureText,
        method: signatureMethod,
        signatureImage: signatureMethod === "drawn" ? signatureImage : undefined,
        saveSignature,
        statementChecked,
        mailVia,
        trackingNumber: mailVia === "manual" && mailClass === "certified" ? trackingNumber : undefined,
        mailDate: mailVia === "manual" ? mailDate : undefined,
        mailClass: mailVia === "manual" ? mailClass : providerMailClass,
        ...(sessionId ? { sessionId } : {}),
      });
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "The letter could not be sent. Try again.");
      await refreshOpenDoc(openDoc.id);
      return;
    }
    if (data.error) {
      // FA-013: a gated letter is not an error to retry. The items
      // waiting for staff review are moved out of the letters (they
      // are added back once released) and the letters are prepared
      // again, so the rest can be signed and sent now.
      if (String(data.error).includes("RELEASE_REQUIRED")) {
        await refreshLettersWithoutHeldItems();
        return;
      }
      setMessage(data.error);
      // The signature may already be recorded even though the
      // mailing failed — refresh the open letter's state so the
      // download block below stays truthful.
      await refreshOpenDoc(openDoc.id);
      return;
    }
    if (data.mail?.status === "provider_not_configured") {
      setMessage(`${data.mail.message} Use the manual path below with your certified-mail receipt.`);
      return;
    }
    // S3-24: the Certified Mail delivery-window estimate, labeled
    // as an estimate from the mail date — no carrier was consulted.
    setDeliveryWindow(typeof data.deliveryWindow?.label === "string" ? (data.deliveryWindow.label as string) : null);
    setDownloadState({ url: null, error: null });
    if (mailVia === "provider" && data.mail?.status === "mailed" && !data.trackingNumber) {
      setMessage(
        providerMailClass === "first-class"
          ? `Signed and sent to LetterStream by USPS First-Class Mail. ${data.mail.note ?? ""} First class has no tracking number — the response clock runs from the bureau's receipt.`
          : `Signed and sent to LetterStream by USPS Certified Mail with electronic return receipt. ${data.mail.note ?? ""} The USPS tracking number appears on your Tracking page once LetterStream prints and mails it.`,
      );
      setStage("sent");
      await loadTracking();
      return;
    }
    if (data.mail?.status === "mailed_manual" && data.mail.mailClass === "first-class") {
      setMessage(
        `Signed and mailed by first-class mail on ${data.mail.mailDate}. First class has no tracking — the response clock runs from the bureau's receipt.`,
      );
    } else {
      setMessage(
        `Signed and mailed. Tracking ${data.trackingNumber}. Check your USPS tracking and record the delivery date here — the response clock runs from delivery.`,
      );
    }
    setStage("sent");
    await loadTracking();
  }

  /** Download the signed letter (S3-23): available after signing
   *  + S3 archiving, per the download route's own rules. A letter
   *  that was never archived answers 409 with the reason — shown
   *  here, not hidden. */
  async function downloadLetter(docId: string) {
    if (!sessionId) {
      setDownloadState({ url: null, error: "Downloads need your real session — the demo has no archived letter to download." });
      return;
    }
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/download?sessionId=${encodeURIComponent(sessionId)}`);
      const data = await readJsonResponse(res);
      if (!res.ok) {
        setDownloadState({ url: null, error: data?.error ?? "The letter could not be downloaded." });
        return;
      }
      if (!data) {
        setDownloadState({ url: null, error: NON_JSON_ERROR_MESSAGE });
        return;
      }
      setDownloadState({ url: data.downloadUrl as string, error: null });
    } catch {
      setDownloadState({ url: null, error: NON_JSON_ERROR_MESSAGE });
    }
  }

  async function loadTracking() {
    try {
      const trackingUrl = sessionId
        ? `/api/documents/tracking?auditRunId=${encodeURIComponent(auditRunId)}&sessionId=${encodeURIComponent(sessionId)}`
        : `/api/documents/tracking?auditRunId=${encodeURIComponent(auditRunId)}`;
      const res = await fetch(trackingUrl);
      if (!res.ok) return;
      const data = await readJsonResponse(res);
      if (data && !data.error) {
        setTracking(data.log.rows as TrackingRow[]);
        setSummary(data.summary as Record<string, unknown>);
      }
    } catch {
      // Tracking stays as it was — the letters themselves are unchanged.
    }
  }

  const card = pendingCards[cardIndex];
  const realReady = mode === "real";
  const needsUpload = mode === "needs-upload";
  const needsSession = mode === "needs-session";
  const isDemo = mode === "demo";
  /** Demo letters are samples only: sign/send controls stay
   *  disabled in the demo (the engine refuses them too), whether
   *  the demo was entered from the start screen or is the path
   *  that produced the letters on screen. */
  const demoActive = isDemo || activePath === "demo";

  return (
    <main id="main-content" className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="sr-only">Documents — confirm, sign &amp; send</h1>
      {isDemo ? (
        <p className="mt-4 text-chrome">
          Synthetic demo only: the audit runs on the FX-01 fixture (invented consumer, creditors, dates, and
          balances). LetterStream is not connected, so provider mailing refuses and the manual path is used.
          Demo letters are samples only — they can never be signed or mailed. No letter is mailed without
          your signature and your authorization.
        </p>
      ) : realReady ? (
        <p className="mt-4 text-chrome">
          Your letters are built from your own reports and your own confirmed answers — real creditor names,
          real account last fours, real bureaus. LetterStream is not connected, so provider mailing refuses
          and the manual path is used. No letter is mailed without your signature and your authorization.
        </p>
      ) : (
        <p className="mt-4 text-chrome">
          Your documents are built from the credit reports in your onboarding session. Upload your reports
          there first, then come back here.
        </p>
      )}

      {message && <p className="mt-4 rounded-[28px] border border-neon/40 bg-neon/10 p-3 text-sm">{message}</p>}

      {stage === "start" && (
        <section className="mt-6 space-y-4">
          {!sessionLoaded && <p className="text-sm text-chrome">Loading your session…</p>}

          {/* C-M1 §1692g step: the audit found collection accounts.
              One date per account, from the collector's validation
              notice. Within 30 days, the dispute goes to the
              collector alone, with a cease-collection request; leave
              it blank when no notice was received and the dispute
              goes to the bureau and the collector together. */}
          {noticeStep && (
            <div className="rounded-[28px] glass-panel p-4">
              <h2 className="text-xl font-semibold">Collector validation notices</h2>
              <p className="mt-2 text-sm">
                Your audit found collection accounts. You have 30 days from the validation notice to dispute
                in writing — if you do, the collector must stop collecting until it verifies the debt. Enter
                the date from the notice for each account below. If you never received a validation notice,
                leave it blank.
              </p>
              <div className="mt-4 space-y-3">
                {noticeStep.accounts.map((account) => (
                  <label key={account.accountPermanentId} className="block text-sm">
                    <span className="block font-medium">
                      {account.creditor}
                      {account.bureau ? ` · ${account.bureau}` : ""}
                    </span>
                    <span className="block text-xs text-chrome">Validation notice date — the date on the collector&apos;s notice</span>
                    <input
                      type="date"
                      value={noticeStepDates[account.accountPermanentId] ?? ""}
                      onChange={(e) =>
                        setNoticeStepDates((prev) => ({ ...prev, [account.accountPermanentId]: e.target.value }))
                      }
                      className="mt-1 rounded-[28px] border border-white/25 glass-input px-3 py-2"
                    />
                  </label>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void continueNoticeStep()}
                  disabled={runningAudit}
                  className="rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white disabled:opacity-50"
                >
                  {runningAudit ? "Building your cards…" : "Continue — build my confirmation cards"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNoticeStepDates({});
                    void continueNoticeStep({});
                  }}
                  disabled={runningAudit}
                  className="rounded-[28px] border border-white/25 px-4 py-2 disabled:opacity-50"
                >
                  Skip — I have no notice dates
                </button>
              </div>
            </div>
          )}

          {sessionLoaded && needsSession && (
            <div className="rounded-[28px] glass-panel p-4">
              <h2 className="text-xl font-semibold">Open your documents from your onboarding session</h2>
              <p className="mt-2 text-sm">
                Your documents are built from the credit reports in your onboarding session. Go back to
                onboarding to upload your reports, then come back here.
              </p>
              <a href="/onboarding" className="mt-3 inline-block rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white">
                Back to onboarding
              </a>
            </div>
          )}

          {sessionLoaded && needsUpload && (
            <div className="rounded-[28px] glass-panel p-4">
              <h2 className="text-xl font-semibold">Your reports have not been read yet</h2>
              <p className="mt-2 text-sm">
                {extractionStatus === "reading"
                  ? "Your reports are still being read — check back in a moment."
                  : extractionStatus === "failed"
                    ? `Your reports could not be read${extractionFailure ? `: ${extractionFailure}` : "."} Upload your credit reports again to try again.`
                    : "No report has been read yet — upload your credit reports first."}
              </p>
              {extractionStatus !== "reading" && (
                <a
                  href={`/onboarding?session=${encodeURIComponent(sessionId ?? "")}`}
                  className="mt-4 inline-block rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white"
                >
                  Upload my reports
                </a>
              )}
              <p className="mt-3 text-xs text-chrome">The audit runs here as soon as at least one report is read.</p>
            </div>
          )}

          {sessionLoaded && realReady && (
            <div className="rounded-[28px] glass-panel p-4">
              <h2 className="text-xl font-semibold">Your reports are ready</h2>
              <p className="mt-2 text-sm">
                {extractionBureaus.length > 0 ? `${extractionBureaus.join(", ")} read` : "Your reports have been read"}
                {extractionCounts
                  ? ` · ${extractionCounts.accounts} account(s), ${extractionCounts.inquiries} inquir(ies), ${extractionCounts.publicRecords} public record(s)`
                  : ""}
                {hasRealRun ? " · Your reports already have an audit — running again refreshes your confirmation cards." : "."}
              </p>
              {extractionPartial && extractionPartial.length > 0 && (
                <p role="alert" className="mt-2 rounded-[28px] border border-neon/50 bg-neon/10 p-3 text-sm">
                  Part of your report couldn&rsquo;t be read yet —{" "}
                  {extractionPartial
                    .map((c) => c.label ?? `page${c.startPage === c.endPage ? "" : "s"} ${c.startPage}${c.startPage === c.endPage ? "" : `–${c.endPage}`}`)
                    .join(", ")}
                  . The audit below covers everything else. Upload the file again from onboarding to retry{" "}
                  {extractionPartial.length === 1 ? "that part" : "those parts"}.
                </p>
              )}
              <button
                type="button"
                onClick={loadRealAuditAndConfirmations}
                disabled={runningAudit}
                className="mt-4 rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white disabled:opacity-50"
              >
                {runningAudit ? "Running the audit…" : "Run the audit on my reports"}
              </button>
              <a
                href={`/game-plan?session=${encodeURIComponent(sessionId ?? "")}`}
                className="ml-3 inline-block rounded-[28px] border border-white/25 px-4 py-2"
              >
                See my game plan
              </a>
            </div>
          )}

          {sessionLoaded && isDemo && (
            <div className="rounded-[28px] glass-panel p-4">
              <h2 className="text-xl font-semibold">Synthetic demo</h2>
              <p className="mt-2 text-sm">
                This runs the FX-01 fixture — an invented consumer with invented creditors, dates, and balances.
                It is not your audit.
              </p>
              {demoLoadFailed && (
                <p role="alert" className="mt-2 rounded-[28px] border border-neon/40 bg-neon/10 p-3 text-sm">
                  The demo audit could not be loaded. Try again — if it keeps failing, come back in a few
                  minutes.
                </p>
              )}
              <button
                type="button"
                onClick={loadAuditAndConfirmations}
                className="mt-4 rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white"
              >
                {demoLoadFailed ? "Try the demo again" : "Run the FX-01 audit and build my confirmation cards"}
              </button>
              {sessionId && (
                <button
                  type="button"
                  onClick={() => setDemoChosen(false)}
                  className="ml-3 mt-4 rounded-[28px] border border-white/25 px-4 py-2"
                >
                  Back to my reports
                </button>
              )}
            </div>
          )}

          {/* The synthetic demo is internal (?demo=1); customers see the
              sample-data simulator on the landing page instead. */}
          {sessionLoaded && !isDemo && demoEntryAllowed && (
            <div>
              <button
                type="button"
                onClick={() => setDemoChosen(true)}
                className="rounded-[28px] border border-white/25 px-4 py-2 text-sm"
              >
                Try the demo (synthetic data)
              </button>
              <p className="mt-2 text-xs text-chrome">
                The demo uses the synthetic FX-01 fixture — invented consumer, creditors, dates, and balances.
                It never replaces your real audit.
              </p>
            </div>
          )}
        </section>
      )}

      {stage === "confirm" && cards.length === 0 && (
        <section className="mt-6 rounded-[28px] glass-panel p-4">
          <h2 className="text-xl font-semibold">The audit found nothing to dispute</h2>
          <p className="mt-2 text-sm">
            No confirmation questions — there is nothing to confirm and no letters to prepare from this audit.
            Your reports were read; nothing on them needs a dispute.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            {sessionId && (
              <a
                href={`/game-plan?session=${encodeURIComponent(sessionId)}`}
                className="rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white"
              >
                See my game plan
              </a>
            )}
            <button type="button" onClick={() => setStage("start")} className="rounded-[28px] border border-white/25 px-4 py-2">
              Back to start
            </button>
          </div>
        </section>
      )}

      {stage === "confirm" && card && (
        <section className="mt-6 rounded-[28px] glass-panel p-4">
          <p className="text-sm text-chrome">
            Question {cardIndex + 1} of {pendingCards.length} — {readyCards.length} item(s) are already ready with no answer
            needed · {readyCount} ready, {heldCount} held, {looksAccurateCount} look accurate
          </p>
          <h2 className="mt-2 text-xl font-semibold">{card.question}</h2>
          <p className="mt-2 text-sm">{card.defect}</p>
          <p className="mt-1 text-xs text-chrome">{card.bureau ? `Reported by ${card.bureau}.` : "Identity Protection Mode question — not reported by a bureau."}</p>
          {card.faceOfReport && (
            <p className="mt-2 text-sm text-green-400">Ready — no answer needed. This is visible on the report itself.</p>
          )}
          {card.pickOptions && card.pickOptions.length > 0 && (
            <div className="mt-3">
              <p className="text-xs text-chrome">
                Tap the correct value — the others will be disputed. If you don&apos;t know which is
                correct, choose Not sure and this item stays out of every letter.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {card.pickOptions.map((opt) => (
                  <button key={opt} type="button" disabled={answering} onClick={() => answerCurrent("yes", opt)} className="rounded-[28px] border border-white/25 px-3 py-1 text-sm disabled:opacity-50">
                    {opt}
                  </button>
                ))}
                <button type="button" disabled={answering} onClick={() => answerCurrent("not_sure")} className="rounded-[28px] border border-white/25 px-3 py-1 text-sm disabled:opacity-50">
                  Not sure
                </button>
              </div>
            </div>
          )}
          {!card.faceOfReport && !(card.pickOptions && card.pickOptions.length > 0) && (
            <div className="mt-3 flex gap-2">
              <button type="button" disabled={answering} onClick={() => answerCurrent("yes")} className="rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white disabled:opacity-50">
                Yes
              </button>
              <button type="button" disabled={answering} onClick={() => answerCurrent("no")} className="rounded-[28px] border border-white/25 px-4 py-2 disabled:opacity-50">
                No
              </button>
              <button type="button" disabled={answering} onClick={() => answerCurrent("not_sure")} className="rounded-[28px] border border-white/25 px-4 py-2 disabled:opacity-50">
                Not sure
              </button>
            </div>
          )}
          {card.faceOfReport && (
            <button type="button" onClick={() => (cardIndex + 1 < pendingCards.length ? setCardIndex(cardIndex + 1) : setStage("review"))} className="mt-3 rounded-[28px] border border-white/25 px-4 py-2">
              Next
            </button>
          )}
          {!card.faceOfReport && <p className="mt-3 text-xs text-chrome">What would help you check: {card.evidencePrompt}</p>}
          <button type="button" onClick={() => setStage("review")} className="mt-3 block text-sm text-neon underline">
            Skip the rest for now and prepare letters — unanswered items stay out of the letters
          </button>
          {(card.questions ?? []).length > 1 && (
            <div className="mt-5 border-t border-white/25 pt-3">
              <h3 className="text-sm font-semibold">A few more checks on this item</h3>
              <p className="mt-1 text-xs text-chrome">
                Answer the ones that apply — they shape what the letters say. “Not sure” holds the item out of
                every letter until you know.
              </p>
              <div className="mt-3 space-y-3">
                {(card.questions ?? []).slice(1).map((q) => (
                  <div key={q.id} className="rounded-[28px] glass-panel p-3">
                    <p className="text-sm">{q.question}</p>
                    <div className="mt-2 flex gap-2">
                      <button type="button" disabled={answering} onClick={() => void answerSupplementary(q.id, "yes")} className={`rounded-[28px] px-3 py-1 text-sm ${q.answer === "yes" ? "glass-btn-primary font-semibold text-white" : "border border-white/25"}`}>
                        Yes
                      </button>
                      <button type="button" disabled={answering} onClick={() => void answerSupplementary(q.id, "no")} className={`rounded-[28px] px-3 py-1 text-sm ${q.answer === "no" ? "glass-btn-primary font-semibold text-white" : "border border-white/25"}`}>
                        No
                      </button>
                      <button type="button" disabled={answering} onClick={() => void answerSupplementary(q.id, "not_sure")} className={`rounded-[28px] px-3 py-1 text-sm ${q.answer === "not_sure" ? "glass-btn-primary font-semibold text-white" : "border border-white/25"}`}>
                        Not sure
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <button type="button" onClick={() => (cardIndex + 1 < pendingCards.length ? setCardIndex(cardIndex + 1) : setStage("review"))} className="mt-3 rounded-[28px] border border-white/25 px-4 py-2">
                Continue
              </button>
            </div>
          )}
        </section>
      )}

      {stage === "review" && (
        <section className="mt-6 rounded-[28px] glass-panel p-4">
          <h2 className="text-xl font-semibold">Review before we prepare your letters</h2>
          <p className="mt-2 text-sm">
            {readyCount} item(s) will be disputed. {heldCount} item(s) are held — unanswered or “Not sure” — and
            will not appear in any letter. {looksAccurateCount} account(s) look accurate — nothing to dispute there.
          </p>
          {readyCards.length > 0 && (
            <div className="mt-3 rounded-[20px] border border-white/15 p-3 text-sm">
              <button type="button" onClick={() => setShowReadyList((v) => !v)} className="font-semibold">
                {showReadyList ? "▾" : "▸"} {readyCards.length} item(s) ready with no answer needed — visible on the report itself
              </button>
              {showReadyList && (
                <ul className="mt-2 max-h-80 space-y-1 overflow-y-auto">
                  {readyCards.map((c) => (
                    <li key={c.id} className="text-xs">
                      <span className="text-chrome">{c.bureau ?? ""}</span> — {c.defect}
                    </li>
                  ))}
                </ul>
              )}
              {pendingCards.some((c) => c.answer === null) && (
                <button type="button" onClick={() => { setCardIndex(pendingCards.findIndex((c) => c.answer === null)); setStage("confirm"); }} className="mt-2 block text-neon underline">
                  Answer the {pendingCards.filter((c) => c.answer === null).length} question(s) still open
                </button>
              )}
            </div>
          )}
          <div className="mt-4 space-y-3 text-sm">
            <h3 className="font-semibold">Identity images</h3>
            <p className="text-xs text-chrome">
              A letter is not mail-ready until your actual photo ID and proof-of-address images are attached —
              checking a box is not enough. Upload each image; it is stored in the private bucket and printed
              with the letter. Without both, letters are marked DRAFT — NOT MAIL-READY and cannot be sent.
            </p>
            <label className="block">
              <span className="block">Government-issued photo ID image</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void uploadIdentityImage("photo-id", file);
                }}
                className="mt-1 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
              />
              {photoIdKey && (
                <span className="mt-1 block text-xs text-emerald-700">
                  Uploaded{photoIdFileName ? ` — ${photoIdFileName}` : ""} — ready to attach.{" "}
                  <button type="button" onClick={() => void removeIdentityImage("photo-id")} className="underline">
                    Remove
                  </button>
                </span>
              )}
            </label>
            <label className="block">
              <span className="block">Proof of current address image (utility bill or equivalent)</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void uploadIdentityImage("proof-of-address", file);
                }}
                className="mt-1 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
              />
              {proofOfAddressKey && (
                <span className="mt-1 block text-xs text-emerald-700">
                  Uploaded{proofOfAddressFileName ? ` — ${proofOfAddressFileName}` : ""} — ready to attach.{" "}
                  <button type="button" onClick={() => void removeIdentityImage("proof-of-address")} className="underline">
                    Remove
                  </button>
                </span>
              )}
            </label>
            {identityUploadError && <p className="text-xs text-amber-700">{identityUploadError}</p>}
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={notarizeAffidavit} onChange={(e) => setNotarizeAffidavit(e.target.checked)} className="mt-1" />
              <span>
                Add a notary block to the affidavit. Notarization is a step you take outside this platform — the
                affidavit closes under 28 U.S.C. § 1746 and needs no notary.
              </span>
            </label>
          </div>
          {cards.filter((c) => c.recipient === "Collector" && c.answer === "yes").length > 0 && (
            <div className="mt-4 space-y-3 text-sm">
              <h3 className="font-semibold">Collector validation notices</h3>
              <p className="text-xs text-chrome">
                You have 30 days from the validation notice to dispute in writing — if you do, the collector
                must stop collecting until it verifies the debt. The date on the notice decides which form the
                letter takes. Enter the date from the notice for each item below. If you never received a
                validation notice, leave it blank: the letter then asks the collector to validate the debt and
                to report the account as disputed.
              </p>
              {cards
                .filter((c) => c.recipient === "Collector" && c.answer === "yes")
                .map((c) => (
                  <div key={c.findingId} className="space-y-2 rounded-[28px] glass-panel p-3">
                    <p className="font-medium">
                      {c.bureau} · {c.defect.length > 80 ? `${c.defect.slice(0, 80)}…` : c.defect}
                    </p>
                    <label className="block">
                      <span className="block">
                        Validation notice date — the date on the collector&apos;s notice
                      </span>
                      <input
                        type="date"
                        value={collectorNoticeDates[c.findingId] ?? ""}
                        onChange={(e) => setCollectorNoticeDates((prev) => ({ ...prev, [c.findingId]: e.target.value }))}
                        className="mt-1 rounded-[28px] border border-white/25 glass-input px-3 py-2"
                      />
                    </label>
                    <label className="block">
                      <span className="block">
                        Collector dispute address — the address shown on the validation notice, report, or
                        statement. This is where the collector letter goes.
                      </span>
                      <input
                        type="text"
                        value={collectorAddresses[c.findingId] ?? c.furnisherAddress ?? ""}
                        placeholder="Street, City, State ZIP — as printed on your report, notice, or statement"
                        onChange={(e) => setCollectorAddresses((prev) => ({ ...prev, [c.findingId]: e.target.value }))}
                        className="mt-1 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                      />
                    </label>
                    {c.furnisherAddress === null && (collectorAddresses[c.findingId] ?? "").trim().length === 0 && (
                      <p className="text-xs text-amber-700">
                        Your report shows no address for this collector, so enter it from the validation notice
                        or statement — without an address the collector letter cannot be prepared.
                      </p>
                    )}
                  </div>
                ))}
            </div>
          )}
          {cards.filter((c) => (c.recipient === "CRA+Collector" || c.recipient === "Furnisher" || c.recipient === "CRA+Furnisher") && (c.answer === "yes" || c.answer === "ready")).length > 0 && (
            <div className="mt-4 space-y-4 text-sm">
              <h3 className="font-semibold">Direct furnisher disputes — § 1022.43 check</h3>
              <p className="text-xs text-chrome">
                For these items the dispute goes to the bureau and, alongside it, directly to the company that
                furnished the information. A direct furnisher dispute is only available where § 1022.43 applies, so
                answer the questions for each item below. If the check does not apply, no furnisher letter is
                prepared — the bureau dispute still goes ahead — and the reason is shown here.
              </p>
              {cards
                .filter((c) => (c.recipient === "CRA+Collector" || c.recipient === "Furnisher" || c.recipient === "CRA+Furnisher") && (c.answer === "yes" || c.answer === "ready"))
                .map((c) => {
                  const answers = furnisherAnswersFor(c);
                  const evaluation = evaluateFurnisherCheck(answers);
                  return (
                    <div key={c.findingId} className="space-y-2 rounded-[28px] glass-panel p-3">
                      <p className="font-medium">
                        {c.bureau} · {c.defect.length > 80 ? `${c.defect.slice(0, 80)}…` : c.defect}
                      </p>
                      <label className="block">
                        <span className="block">Furnisher name — the company that reported this account</span>
                        <input
                          type="text"
                          value={answers.furnisherName}
                          onChange={(e) => setFurnisherAnswer(c, { furnisherName: e.target.value })}
                          className="mt-1 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                        />
                      </label>
                      <label className="block">
                        <span className="block">
                          Dispute address — the address the furnisher designates for disputes, as printed on your
                          report or statement (or one of its business addresses if it designates none). This is
                          where the furnisher letter goes.
                        </span>
                        <input
                          type="text"
                          value={answers.furnisherAddress}
                          placeholder="Street, City, State ZIP — as printed on your report or statement"
                          onChange={(e) => setFurnisherAnswer(c, { furnisherAddress: e.target.value })}
                          className="mt-1 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                        />
                      </label>
                      {FURNISHER_CHECK_QUESTIONS.map((q) => (
                        <label key={q.key} className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            checked={answers[q.key]}
                            onChange={(e) => setFurnisherAnswer(c, { [q.key]: e.target.checked })}
                            className="mt-1"
                          />
                          <span>{q.label}</span>
                        </label>
                      ))}
                      <label className="block">
                        <span className="block">Does one of these exceptions apply?</span>
                        <select
                          value={answers.exceptionApplies ?? ""}
                          onChange={(e) => setFurnisherAnswer(c, { exceptionApplies: e.target.value === "" ? null : e.target.value })}
                          className="mt-1 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                        >
                          <option value="">None of these apply</option>
                          {FURNISHER_CHECK_EXCEPTIONS.map((ex) => (
                            <option key={ex} value={ex}>
                              {ex === "credit-repair-organization-prepared dispute"
                                ? "This dispute was prepared by a credit repair organization"
                                : `This dispute concerns ${ex}`}
                            </option>
                          ))}
                        </select>
                      </label>
                      {answers.furnisherName.trim().length === 0 ? (
                        <p className="text-xs text-chrome">Enter the furnisher name to complete the check.</p>
                      ) : answers.furnisherAddress.trim().length === 0 ? (
                        <p className="text-xs text-chrome">
                          Enter the furnisher&apos;s dispute address — the letter cannot be addressed without it.
                          {c.furnisherAddress === null &&
                            " Your report shows no address for this furnisher, so enter it from your statement or the furnisher's notice."}
                        </p>
                      ) : evaluation.applicable ? (
                        <p className="text-xs text-emerald-700">
                          Direct dispute applies — a furnisher letter (Document G) will be prepared alongside the
                          bureau dispute.
                        </p>
                      ) : (
                        <p className="text-xs text-amber-700">Does not apply: {evaluation.reasons.join(" ")}</p>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
          <button type="button" onClick={prepareLetters} className="mt-4 rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white">
            Prepare my letters
          </button>
        </section>
      )}

      {stage === "letters" && (
        <section className="mt-6 space-y-4">
          <h2 className="text-xl font-semibold">Your letters</h2>
          {sessionId && (
            <p className="text-sm">
              <a href={`/game-plan?session=${encodeURIComponent(sessionId)}`} className="underline">
                See your game plan
              </a>{" "}
              — the sequenced strategy behind these letters, and what happens after the bureaus answer.
            </p>
          )}
          {heldOut.length > 0 && <p className="text-sm text-chrome">{heldOut.length} item(s) held out of every letter.</p>}
          {skipped.filter((s) => !heldOut.includes(s.findingId)).length > 0 && (
            <div className="rounded-[28px] border border-amber-500/40 p-3 text-sm">
              <h3 className="font-semibold">Not produced — needs something from you</h3>
              <ul className="mt-1 list-disc pl-5">
                {skipped
                  .filter((s) => !heldOut.includes(s.findingId))
                  .map((s) => (
                    <li key={s.findingId}>{s.reason}</li>
                  ))}
              </ul>
            </div>
          )}
          {docs.length === 0 && <p className="text-sm">No letters were prepared — nothing was confirmed or ready on the record.</p>}
          {docs.filter((d) => d.bureau !== null).length > 1 && (
            <div className="rounded-[28px] border border-neon/40 p-3 text-sm">
              <h3 className="font-semibold">Send together — same day</h3>
              <p className="mt-1">
                Mail all bureau envelopes the same day: {docs.filter((d) => d.bureau !== null).map((d) => `${d.letter} to ${d.bureau}`).join(", ")}.
                Mail the same day so the clocks start close together; each bureau&apos;s deadline still runs
                from its own receipt date.
              </p>
            </div>
          )}
          {mailingInstructions.length > 0 && (
            <div className="rounded-[28px] glass-panel p-3 text-sm">
              <h3 className="font-semibold">Mailing instructions</h3>
              <ul className="mt-1 list-disc pl-5">
                {mailingInstructions.map((instruction) => (
                  <li key={instruction}>{instruction}</li>
                ))}
              </ul>
            </div>
          )}
          {docs.map((doc) => (
            <article key={doc.id} className="rounded-[28px] glass-panel p-4">
              <h3 className="font-semibold">
                Document {doc.letter} — {doc.title}
              </h3>
              <p className="text-sm text-chrome">
                To: {doc.recipient} · {doc.findingIds.length} item(s) · {doc.readiness}
              </p>
              {!doc.qualityGate.passed && <p className="mt-1 text-sm text-red-400">Quality gate failed: {doc.qualityGate.failures.join(" ")}</p>}
              <button type="button" onClick={() => openLetter(doc.id)} className="mt-3 rounded-[28px] border border-white/25 px-4 py-2">
                Open letter
              </button>
            </article>
          ))}
          {openDoc && (
            <section id="open-letter" className="rounded-[28px] border border-neon/40 glass-panel p-4">
              {(() => {
                const i = docs.findIndex((d) => d.id === openDoc.id);
                const prev = i > 0 ? docs[i - 1] : null;
                const next = i >= 0 && i + 1 < docs.length ? docs[i + 1] : null;
                return (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-chrome">
                      Letter {i + 1} of {docs.length}
                      {i >= 0 ? ` — Document ${docs[i].letter} to ${docs[i].recipient}` : ""}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={!prev}
                        onClick={() => prev && void openLetter(prev.id)}
                        className="rounded-full border border-white/25 px-4 py-2 text-sm disabled:opacity-40"
                      >
                        ← Previous letter
                      </button>
                      <button
                        type="button"
                        disabled={!next}
                        onClick={() => next && void openLetter(next.id)}
                        className="rounded-full glass-btn-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
                      >
                        Next letter →
                      </button>
                    </div>
                  </div>
                );
              })()}
              <h3 className="font-semibold">Read the letter</h3>
              {demoActive && (
                <p role="alert" className="mt-2 rounded-[28px] border border-neon/40 bg-neon/10 p-3 text-sm">
                  SAMPLE — NOT FOR MAILING. This is a synthetic demo letter. It can never be signed or mailed —
                  you can draft, view, and download it, but signing and sending are disabled for demo letters.
                </p>
              )}
              {/* White-paper surface like the wizard's live letter
                  preview (G-D2): the letter reads on white paper,
                  not on glass. */}
              <pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded-[28px] border border-white/25 bg-white p-5 text-xs text-neutral-800 shadow-glow">{withoutTrackingBlock(openDoc.body)}</pre>
              <label className="mt-4 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={statementChecked}
                  onChange={(e) => setStatementChecked(e.target.checked)}
                  disabled={demoActive}
                  title={demoActive ? "Demo letters can never be signed — this is a sample only." : undefined}
                />
                Everything in this letter is true to the best of my knowledge.
              </label>
              <div className="mt-3 flex gap-2 text-sm">
                <button type="button" disabled={demoActive} title={demoActive ? "Demo letters can never be signed — this is a sample only." : undefined} onClick={() => setSignatureMethod("typed")} className={`rounded-[28px] border px-3 py-1 ${signatureMethod === "typed" ? "border-neon glass-btn-primary text-white" : "border-white/25"}`}>
                  Type signature
                </button>
                <button type="button" disabled={demoActive} title={demoActive ? "Demo letters can never be signed — this is a sample only." : undefined} onClick={() => setSignatureMethod("drawn")} className={`rounded-[28px] border px-3 py-1 ${signatureMethod === "drawn" ? "border-neon glass-btn-primary text-white" : "border-white/25"}`}>
                  Draw signature
                </button>
                {savedSignature && (
                  <button
                    type="button"
                    disabled={demoActive}
                    title={demoActive ? "Demo letters can never be signed — this is a sample only." : undefined}
                    onClick={() => {
                      setSignatureText(savedSignature.signatureText);
                      setSignatureMethod(savedSignature.method);
                      setSignatureImage(savedSignature.signatureImage);
                    }}
                    className="rounded-[28px] border border-white/25 px-3 py-1"
                  >
                    Use my saved signature
                  </button>
                )}
              </div>
              {signatureMethod === "typed" ? (
                <input
                  className="mt-2 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                  placeholder="Type your signature"
                  value={signatureText}
                  onChange={(e) => setSignatureText(e.target.value)}
                  disabled={demoActive}
                  title={demoActive ? "Demo letters can never be signed — this is a sample only." : undefined}
                />
              ) : (
                <div className="mt-2">
                  <canvas
                    ref={canvasRef}
                    width={600}
                    height={200}
                    onPointerDown={drawStart}
                    onPointerMove={drawMove}
                    onPointerUp={drawEnd}
                    onPointerCancel={drawEnd}
                    className="w-full touch-none rounded-[28px] border border-neutral-300 bg-white"
                    aria-label="Draw your signature"
                    style={demoActive ? { pointerEvents: "none", opacity: 0.5 } : undefined}
                  />
                  <div className="mt-1 flex items-center gap-3 text-xs text-chrome">
                    <button type="button" disabled={demoActive} onClick={clearSignature} className="rounded-[28px] border border-white/25 px-2 py-1">
                      Clear
                    </button>
                    <span>{signatureImage ? "Signature drawn — ready to sign." : "Draw your signature above."}</span>
                  </div>
                  <input
                    className="mt-2 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                    placeholder="Your name, as it appears under the signature"
                    value={signatureText}
                    onChange={(e) => setSignatureText(e.target.value)}
                    disabled={demoActive}
                    title={demoActive ? "Demo letters can never be signed — this is a sample only." : undefined}
                  />
                </div>
              )}
              <label className="mt-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={saveSignature} onChange={(e) => setSaveSignature(e.target.checked)} disabled={demoActive} title={demoActive ? "Demo letters can never be signed — this is a sample only." : undefined} />
                Save this signature to reuse on my other letters (you still tap to apply it to each one).
              </label>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={demoActive || openDoc.signed}
                  title={demoActive ? "Demo letters can never be signed — this is a sample only." : undefined}
                  onClick={() => void signOnly()}
                  className="rounded-[28px] glass-btn-primary px-5 py-2 font-semibold text-white disabled:opacity-60"
                >
                  {openDoc.signed ? "Signed ✓" : "Sign this letter"}
                </button>
                <span className="text-xs text-chrome">
                  {openDoc.signed
                    ? "Your signature is on this letter. Download it below to print and mail."
                    : "Signs this letter only. Nothing is mailed."}
                </span>
              </div>
              {letterStreamConfigured ? (
                <div className="mt-3 rounded-[28px] glass-panel p-3">
                  <h4 className="font-semibold text-sm">Mail it for me (LetterStream)</h4>
                  <p className="mt-1 text-xs text-chrome">
                    LetterStream prints your signed letter with your driver&apos;s license and utility bill and mails it for you.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-4 text-sm">
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        name={`provider-class-${openDoc.id}`}
                        checked={providerMailClass === "certified"}
                        disabled={demoActive}
                        onChange={() => setProviderMailClass("certified")}
                      />
                      Certified mail with electronic return receipt
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        name={`provider-class-${openDoc.id}`}
                        checked={providerMailClass === "first-class"}
                        disabled={demoActive}
                        onChange={() => setProviderMailClass("first-class")}
                      />
                      First-class mail
                    </label>
                  </div>
                  <p className="mt-1 text-xs text-chrome">
                    {providerMailClass === "certified"
                      ? "Proof of mailing and a signed delivery receipt. The USPS tracking number appears on your Tracking page once LetterStream mails it."
                      : "Lower cost. No tracking number and no delivery receipt."}
                  </p>
                  <button
                    type="button"
                    disabled={demoActive}
                    title={demoActive ? "Demo letters can never be signed or mailed — this is a sample only." : undefined}
                    onClick={() => signAndSend("provider")}
                    className="mt-3 rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white"
                  >
                    {providerMailClass === "certified" ? "Mail by USPS Certified Mail" : "Mail by USPS First-Class Mail"}
                  </button>
                </div>
              ) : (
                <div className="mt-3 rounded-[28px] glass-panel p-3">
                  <h4 className="font-semibold text-sm">Mail it for me (LetterStream)</h4>
                  <p className="mt-1 text-xs text-chrome">
                    LetterStream isn&apos;t connected yet, so provider mailing is unavailable — nothing was
                    sent and nothing was signed. The cost will be shown before sending once it is connected.
                    Sign below and mail it yourself instead.
                  </p>
                </div>
              )}
              <div className="mt-4 rounded-[28px] glass-panel p-3">
                <h4 className="font-semibold text-sm">{openDoc.signed ? "Download the signed letter" : "Download the letter"}</h4>
                <p className="mt-1 text-xs text-chrome">
                  {openDoc.signed
                    ? "A PDF with your signature and your driver's license and utility bill at the bottom, ready to print and mail."
                    : "Sign above (type or draw), then tap below — the letter is signed and downloads as a PDF with your signature and your driver's license and utility bill at the bottom."}
                </p>
                {sessionId && !demoActive ? (
                  <button
                    type="button"
                    onClick={() => void downloadLetterPdf()}
                    data-pdf-href={`/api/documents/${encodeURIComponent(openDoc.id)}/pdf?sessionId=${encodeURIComponent(sessionId)}`}
                    className="mt-2 inline-block rounded-[28px] glass-btn-primary px-4 py-2 text-sm font-semibold text-white"
                  >
                    {openDoc.signed ? "Download signed letter (PDF)" : "Sign & download letter (PDF)"}
                  </button>
                ) : (
                  <p className="mt-2 text-xs text-chrome">Downloads need your real session — the demo has no letter of yours to download.</p>
                )}
              </div>
              <div className="mt-4 rounded-[28px] glass-panel p-3">
                <h4 className="font-semibold text-sm">Or mail it yourself (manual path)</h4>
                <div className="mt-2 flex flex-wrap gap-4 text-sm">
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`mail-class-${openDoc.id}`}
                      checked={mailClass === "certified"}
                      disabled={demoActive}
                      onChange={() => setMailClass("certified")}
                    />
                    Certified mail, return receipt requested
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={`mail-class-${openDoc.id}`}
                      checked={mailClass === "first-class"}
                      disabled={demoActive}
                      onChange={() => {
                        setMailClass("first-class");
                        setTrackingNumber("");
                      }}
                    />
                    First-class mail
                  </label>
                </div>
                <p className="mt-1 text-xs text-chrome">
                  {mailClass === "certified"
                    ? "Certified mail gives you a tracking number and a return receipt — the response clock runs from the delivery date you record."
                    : "First class has no tracking number and no return receipt — record the mail date only. The response clock runs from the bureau's receipt."}
                </p>
                {mailClass === "certified" && (
                  <input
                    className="mt-2 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                    placeholder="USPS tracking number (20–22 digits)"
                    value={trackingNumber}
                    onChange={(e) => setTrackingNumber(e.target.value)}
                    disabled={demoActive}
                  />
                )}
                <input
                  className="mt-2 w-full rounded-[28px] border border-white/25 glass-input px-3 py-2"
                  placeholder="Mail date (YYYY-MM-DD)"
                  value={mailDate}
                  onChange={(e) => setMailDate(e.target.value)}
                  disabled={demoActive}
                />
                <button type="button" disabled={demoActive} title={demoActive ? "Demo letters can never be signed or mailed — this is a sample only." : undefined} onClick={() => signAndSend("manual")} className="mt-2 rounded-[28px] border border-white/25 px-4 py-2">
                  Record my mailing
                </button>
              </div>
            </section>
          )}
        </section>
      )}

      {stage === "sent" && (
        <section className="mt-6 rounded-[28px] glass-panel p-4">
          <h2 className="text-xl font-semibold">Tracking</h2>
          {deliveryWindow && <p className="mt-2 text-sm">{deliveryWindow}</p>}
          {summary && (
            <p className="mt-2 text-sm">
              Total: {String(summary.total)} · Corrected/deleted: {String(summary.correctedDeleted)} · Pending:{" "}
              {String(summary.pending)} · Still inaccurate: {String(summary.stillInaccurate)}
            </p>
          )}
          <button type="button" onClick={loadTracking} className="mt-3 rounded-[28px] border border-white/25 px-4 py-2">
            Refresh tracking
          </button>
          <ul className="mt-3 space-y-2 text-sm">
            {tracking.map((row) => (
              <li key={row.findingId} className="rounded-[28px] glass-panel p-2">
                {row.accountName} ({row.bureau}) — {row.status}
                {row.trackingNumber ? (
                  <>
                    {" · Tracking "}
                    <a
                      className="text-neon underline"
                      href={`https://tools.usps.com/go/TrackConfirmAction_input?qtc_tLabels1=${encodeURIComponent(row.trackingNumber)}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {row.trackingNumber}
                    </a>
                  </>
                ) : (
                  ""
                )}
                {row.responseDeadline ? ` · Response due ${row.responseDeadline}` : ""}
                {row.responseDeadlineBasis ? ` (${row.responseDeadlineBasis})` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
