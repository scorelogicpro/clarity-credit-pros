/**
 * Audit page — Master Prompt Part III §3–§6, §14, VI.3.
 *
 * Paste structured report JSON (bureau, reportDate, pages, content),
 * or load a synthetic sample fixture, and run the deterministic audit
 * engine. The page shows the audit label (full or PARTIAL, naming the
 * comparisons not run), the summary counts, and the account cards
 * grouped as Being disputed / Needs your answer / Looks accurate.
 * Tapping a card opens its §6.10 forensic record.
 *
 * No dispute documents are generated here (§7 confirmation and §11
 * documents are Session 3). The samples are synthetic fixtures only —
 * invented consumers, creditors, dates, and balances — because real
 * redacted fixtures are still Awaiting Integration.
 */
"use client";

import { ForensicV2Report } from "@/app/components/ForensicV2Report";
import { buildV2ReportView, type V2ReportView } from "@/lib/audit/forensic-v2/report";
import type { AuditRun } from "@/lib/audit/types";
import { useEffect, useState } from "react";
import { NON_JSON_ERROR_MESSAGE, postJson, readJsonResponse } from "@/lib/http/safe-json";
import { resolveOnboardingSessionId, storeOnboardingSessionId } from "@/lib/command-center/session";
import { examinedItemsCount } from "@/lib/audit/types";
import { AFTER_UPLOAD_STAGES, CLASS_EXPLAINED, GROUP_EXPLAINED, SEVERITY_EXPLAINED } from "@/lib/education/process-guide";

interface Card {
  accountPermanentId: string;
  forensicRecordId: string;
  group: "Being disputed" | "Needs your answer" | "Looks accurate";
  creditor: string;
  accountType: string;
  accountLastFour: string | null;
  accountNumberLabel?: string;
  bureausReporting: string[];
  reportedLine: string;
  doesNotLineUpLine: string;
  askingForLine: string;
  whyItMattersLine: string | null;
  status: string;
  /** S2-26: "Status: Not started — no next date yet; nothing has been sent." in Session 2. */
  statusLine: string;
  nextDate: string | null;
  yourMove: string;
  details: {
    accountPermanentId: string;
    creditor: string;
    accountLastFour: string | null;
    accountType: string;
    furnisherOrCollector: string;
    bureausReporting: string[];
    conflictingInformation: string[];
    fieldsRequiringInvestigation: string[];
    evidence: string[];
    authorityIds: string[];
    metro2Considerations: string[];
    potentialCraIssues: string[];
    potentialFurnisherIssues: string[];
    disputeStrategy: string;
    supportingDocumentationNeeded: string[];
    requestedCorrectiveAction: string;
    escalationIfUnresolved: string;
    overallClass: string;
  };
}

interface FindingCard {
  findingId: string;
  itemPermanentId: string;
  kind: string;
  group: "Being disputed" | "Needs your answer" | "Looks accurate";
  title: string;
  bureausReporting: string[];
  reportedLine: string;
  doesNotLineUpLine: string;
  askingForLine: string;
  whyItMattersLine: string | null;
  status: string;
  statusLine: string;
  nextDate: string | null;
  yourMove: string;
}

interface RunSummary {
  id: string;
  auditLabel: "full" | "PARTIAL";
  bureausReceived: string[];
  comparisonsNotRun: string[];
  findings: number;
  findingsByClass: Record<string, number>;
  findingsBySeverity: Record<string, number>;
  accountsExamined: number;
  /** The one examined count (chain fix round 2) — accounts +
   *  inquiries + public records, from the same stored summary the
   *  Command Center reads, so the two pages can no longer disagree. */
  itemsExamined: number;
  inquiries: number;
  publicRecords: number;
  cards: number;
  qualityGate: { passed: boolean; failures: string[] };
  engine: string;
  modelCalls: number;
  /** The v2.0 FINAL REPORT view (forensic-auditor-v2 runs). */
  v2Report?: V2ReportView | null;
  /** False for page runs: this audit is not saved to any consumer
   *  (persist: false) — see handleRunAudit. */
  persisted?: boolean;
  /** Grouped cards, carried in the response for unsaved page runs so
   *  the page needs no second fetch. */
  cardsByGroup?: Record<string, Card[]>;
  findingCardsByGroup?: Record<string, FindingCard[]>;
}

const GROUPS = ["Being disputed", "Needs your answer", "Looks accurate"] as const;

interface UnattributedItem {
  description: string;
  reason: string;
}

type SessionAuditState = "loading" | "no-session" | "reading" | "ready" | "no-documents" | "error";

/** The stored-run shape the audit detail API returns, trimmed to
 *  what the summary needs — mirrors runSummary in
 *  app/api/audit/run/route.ts. */
interface StoredRun {
  id: string;
  createdAt: string;
  auditLabel: "full" | "PARTIAL";
  bureausReceived: string[];
  comparisonsNotRun: string[];
  findings: unknown[];
  cards: unknown[];
  deliverables: {
    executiveSummary: {
      findingsByClass: Record<string, number>;
      findingsBySeverity: Record<string, number>;
      accountsExamined: number;
      inquiries: number;
      publicRecords: number;
      itemsExamined?: number;
    };
  };
  qualityGate: { passed: boolean; failures: string[] };
  engine: string;
  modelCalls: number;
}

function summaryFromRun(run: StoredRun): RunSummary {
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
    qualityGate: run.qualityGate,
    engine: run.engine,
    modelCalls: run.modelCalls,
    v2Report: buildV2ReportView(run as unknown as AuditRun),
    persisted: true,
  };
}

export default function AuditPage() {
  const [devTools, setDevTools] = useState(false);
  useEffect(() => {
    setDevTools(new URLSearchParams(window.location.search).get("tools") === "1");
  }, []);
  const [jsonText, setJsonText] = useState("");
  const [fixtureId, setFixtureId] = useState("FX-01");
  const [fixtureLabels, setFixtureLabels] = useState<{ id: string; label: string }[]>([]);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [cards, setCards] = useState<Record<string, Card[]>>({});
  const [findingCards, setFindingCards] = useState<Record<string, FindingCard[]>>({});
  const [openCard, setOpenCard] = useState<string | null>(null);
  const [reevaluateFor, setReevaluateFor] = useState<string | null>(null);
  const [reevaluateFacts, setReevaluateFacts] = useState("");
  const [reevaluateResult, setReevaluateResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // ---- Session audit — the real path ---------------------------------
  // The audit runs from the onboarding session's stored documents
  // and is saved to it, so it feeds the game plan and the dispute
  // letters. The paste form below stays as the manual/dev path.
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionState, setSessionState] = useState<SessionAuditState>("loading");
  const [sessionMessage, setSessionMessage] = useState("");
  const [unattributedItems, setUnattributedItems] = useState<UnattributedItem[]>([]);

  async function loadSessionCards(runId: string, sid: string) {
    const cardsRes = await fetch(
      `/api/audit/cards?id=${encodeURIComponent(runId)}&sessionId=${encodeURIComponent(sid)}`,
    );
    const cardsData = await readJsonResponse(cardsRes);
    if (!cardsData) throw new Error(NON_JSON_ERROR_MESSAGE);
    setCards(cardsData.cards as Record<string, Card[]>);
    setFindingCards((cardsData.findingCards as Record<string, FindingCard[]>) ?? {});
  }

  /** Load the audit for the resolved onboarding session: the stored
   *  run when one exists (rebuilt when the reports were re-read
   *  after it — the C-M5 staleness rule the game plan uses),
   *  otherwise a fresh run from the session's stored documents.
   *  A stored run is never re-run on sight: a re-run would mint a
   *  new run id and orphan the tracking log keyed to the old one. */
  async function loadSessionAudit() {
    const id = resolveOnboardingSessionId(window.location.search);
    if (!id) {
      setSessionState("no-session");
      return;
    }
    storeOnboardingSessionId(id);
    setSessionId(id);
    setSessionState("loading");
    setError(null);
    try {
      const [sessionRes, exRes] = await Promise.all([
        fetch(`/api/onboarding/session?id=${encodeURIComponent(id)}`),
        fetch(`/api/onboarding/extraction?sessionId=${encodeURIComponent(id)}`),
      ]);
      if (!sessionRes.ok) {
        setSessionState("error");
        setSessionMessage("We couldn't find your account on this device. Sign in again to see your audit.");
        return;
      }
      const session = await readJsonResponse(sessionRes);
      const ex = exRes.ok ? await readJsonResponse(exRes) : null;
      if (Array.isArray(ex?.unattributedItems)) {
        setUnattributedItems(ex.unattributedItems as UnattributedItem[]);
      }
      if (ex?.status === "reading") {
        setSessionState("reading");
        return;
      }
      if (typeof session?.auditRunId === "string" && session.auditRunId.length > 0) {
        const runRes = await fetch(
          `/api/audit/${encodeURIComponent(session.auditRunId)}?sessionId=${encodeURIComponent(id)}`,
        );
        if (runRes.ok) {
          const run = (await readJsonResponse(runRes)) as StoredRun | null;
          if (run) {
            // Stale stored run (C-M5): the reports were re-read
            // after it was built, so it is rebuilt below instead
            // of served.
            const extractionNewer =
              typeof ex?.completedAt === "string" &&
              typeof run.createdAt === "string" &&
              ex.completedAt > run.createdAt;
            if (!extractionNewer) {
              setSummary(summaryFromRun(run));
              await loadSessionCards(run.id, id);
              setSessionState("ready");
              return;
            }
          }
        }
      }
      if (ex?.status !== "ready") {
        setSessionState("no-documents");
        return;
      }
      let data: RunSummary;
      try {
        data = (await postJson("/api/audit/run", { sessionId: id })) as RunSummary;
      } catch (e) {
        setSessionState("no-documents");
        setSessionMessage(
          e instanceof Error ? e.message : "No extracted report is stored for this session yet.",
        );
        return;
      }
      setSummary(data);
      await loadSessionCards(data.id, id);
      setSessionState("ready");
    } catch (e) {
      setSessionState("error");
      setSessionMessage(e instanceof Error ? e.message : "The audit could not be loaded. Try again.");
    }
  }

  useEffect(() => {
    void loadSessionAudit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While the reports are still being read, re-check every 5s so
  // the page moves to the audit on its own when the read finishes.
  useEffect(() => {
    if (sessionState !== "reading") return;
    const timer = window.setInterval(() => void loadSessionAudit(), 5000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionState]);

  async function loadFixtureList() {
    const res = await fetch("/api/audit/fixtures");
    const data = await readJsonResponse(res);
    if (!data) throw new Error(NON_JSON_ERROR_MESSAGE);
    setFixtureLabels((data.fixtures as { id: string; label: string }[]).map((f) => ({ id: f.id, label: f.label })));
    return data.fixtures as { id: string; label: string; reports: unknown }[];
  }

  async function handleLoadSample() {
    setError(null);
    setBusy(true);
    try {
      const fixtures = fixtureLabels.length > 0 ? null : await loadFixtureList();
      let list: { id: string; label: string; reports: unknown }[];
      if (fixtures) {
        list = fixtures;
      } else {
        const listRes = await fetch("/api/audit/fixtures");
        const listData = await readJsonResponse(listRes);
        if (!listData) throw new Error(NON_JSON_ERROR_MESSAGE);
        list = listData.fixtures as { id: string; label: string; reports: unknown }[];
      }
      const chosen = list.find((f) => f.id === fixtureId) ?? list[0];
      setJsonText(JSON.stringify(chosen.reports, null, 2));
    } catch {
      setError("Could not load the synthetic sample. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRunAudit() {
    setError(null);
    setSummary(null);
    setCards({});
    setOpenCard(null);
    let reports: unknown;
    try {
      reports = JSON.parse(jsonText);
    } catch {
      setError("The report JSON could not be parsed. Paste structured report JSON, or load a synthetic sample first.");
      return;
    }
    setBusy(true);
    try {
      // Page runs are NOT saved to any consumer (persist: false):
      // the old page filed every run under one shared fake consumer
      // id. This audit is not saved — run it from your onboarding
      // session to keep it.
      const data = await postJson("/api/audit/run", { reports, persist: false });
      setSummary(data as RunSummary);
      // Unsaved page runs carry their grouped cards in the response;
      // fall back to the cards endpoint for any run that does not.
      if ((data as RunSummary).cardsByGroup) {
        setCards((data as RunSummary).cardsByGroup as Record<string, Card[]>);
        setFindingCards(((data as RunSummary).findingCardsByGroup ?? {}) as Record<string, FindingCard[]>);
      } else {
        const cardsRes = await fetch(`/api/audit/cards?id=${encodeURIComponent((data as RunSummary).id)}`);
        const cardsData = await readJsonResponse(cardsRes);
        if (!cardsData) throw new Error(NON_JSON_ERROR_MESSAGE);
        setCards(cardsData.cards as Record<string, Card[]>);
        setFindingCards((cardsData.findingCards as Record<string, FindingCard[]>) ?? {});
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The audit request failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  function toggleCard(id: string) {
    setOpenCard((current) => (current === id ? null : id));
  }

  /** S2-27: "This looks wrong" — the consumer says an item on a
   *  "Looks accurate" card is wrong. A confirmation card opens
   *  (the question below) and the item is re-evaluated on the
   *  facts they give. */
  async function handleReevaluate(card: Card) {
    if (reevaluateFacts.trim().length === 0) {
      setReevaluateResult("Say what is wrong and what record shows it, then submit.");
      return;
    }
    setBusy(true);
    try {
      const data = await postJson("/api/audit/reevaluate", {
        itemPermanentId: card.accountPermanentId,
        consumerFacts: reevaluateFacts,
        bureau: card.bureausReporting[0],
        accountPermanentId: card.accountPermanentId,
      });
      setReevaluateResult(`${data.confirmationCard.question} ${data.outcome}`);
    } catch (e) {
      setReevaluateResult(e instanceof Error ? e.message : "The re-evaluation request failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="main-content" className="mx-auto max-w-3xl px-6 py-12">
      {/* Header logo is the optimized 360x172 WebP (~53KB), as on every
          other page: the audit page is a tool page and needs no 506px
          display — the wizard shows the same logo at 253x121 from this
          file, and the audit header does the same. The 499KB original
          stays in public/ as the full-resolution source. */}
      <h1 className="sr-only">Forensic audit</h1>
      <h2 className="mt-4 text-3xl font-bold tracking-tight">Your three-bureau audit</h2>
      <p className="mt-3 max-w-3xl text-chrome">
        Every account, inquiry and personal detail on your Experian, Equifax and TransUnion reports, compared side by side.
        Each account gets a card: what&rsquo;s reported, what doesn&rsquo;t line up, and what to ask for. Confirm the facts
        and draft letters on the Documents page.
      </p>
      <p className="mt-3 text-sm text-chrome">
        Clarity Credit Pros is not a law firm and does not provide legal advice. No guarantee of deletion, score change, or any outcome.
      </p>

      {/* Session audit — the real path. The paste form below stays
          as the manual/dev path. */}
      <section className="mt-10">
        <h2 className="text-xl font-semibold">Your audit</h2>
        {sessionState === "loading" && <p className="mt-4 text-sm">Loading your audit…</p>}
        {sessionState === "no-session" && (
          <div className="mt-4 text-sm">
            <p>
              Upload your credit reports and your audit appears here.
            </p>
            <a
              href="/onboarding"
              className="mt-3 inline-block rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white"
            >
              Upload my reports
            </a>
          </div>
        )}
        {sessionState === "reading" && (
          <div className="mt-4 text-sm">
            <p>Your reports are still being read — the audit appears here when the read finishes.</p>
            <button
              type="button"
              onClick={() => void loadSessionAudit()}
              className="mt-3 rounded-[28px] glass-btn px-4 py-2 underline"
            >
              Check again
            </button>
          </div>
        )}
        {sessionState === "no-documents" && (
          <div className="mt-4 text-sm">
            <p>
              {sessionMessage ||
                "No report has been read yet. Upload your credit reports and the audit appears here."}
            </p>
            <a
              href={sessionId ? `/onboarding?session=${encodeURIComponent(sessionId)}` : "/onboarding"}
              className="mt-3 inline-block rounded-[28px] glass-btn-primary px-4 py-2 font-semibold text-white"
            >
              Upload my reports
            </a>
          </div>
        )}
        {sessionState === "error" && (
          <div className="mt-4 text-sm">
            <p>{sessionMessage}</p>
            <button
              type="button"
              onClick={() => void loadSessionAudit()}
              className="mt-3 rounded-[28px] glass-btn px-4 py-2 underline"
            >
              Try again
            </button>
          </div>
        )}
        {sessionState === "ready" && (
          <p className="mt-4 text-sm text-chrome">
            Your audit is saved. It feeds your game plan and your dispute letters.
          </p>
        )}
      </section>

      {/* Items the extraction could not match to a bureau — listed
          for review, never assigned to a bureau by guessing. */}
      {unattributedItems.length > 0 && (
        <section className="mt-10">
          <h2 className="text-xl font-semibold">Items to review — no bureau matched</h2>
          <p className="mt-2 text-sm text-chrome">
            {unattributedItems.length} item{unattributedItems.length === 1 ? "" : "s"} in your report
            couldn&apos;t be matched to a bureau, so {unattributedItems.length === 1 ? "it isn't" : "they aren't"}{" "}
            in the audit counts. {unattributedItems.length === 1 ? "It is" : "They are"} listed here for review —
            none was assigned to a bureau by guessing.
          </p>
          <ul className="mt-4 space-y-3">
            {unattributedItems.map((item, i) => (
              <li key={i} className="rounded-[28px] glass-panel p-4 text-sm">
                <p className="font-medium">{item.description}</p>
                {item.reason ? <p className="mt-1 text-chrome">{item.reason}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Raw-JSON and synthetic-sample tools are internal (?tools=1). */}
      {devTools && (
      <section className="mt-10">
        <h2 className="text-xl font-semibold">Reports</h2>
        <label className="mt-4 block text-sm" htmlFor="audit-json">
          Structured report JSON — an array of report documents (bureau, reportDate, pages, content). A full Social Security number is
          refused; only the last four may be supplied.
        </label>
        <textarea
          id="audit-json"
          className="mt-2 w-full rounded-[28px] glass-panel p-4 font-mono text-sm"
          rows={10}
          value={jsonText}
          onChange={(e) => setJsonText(e.target.value)}
          placeholder='[{"bureau":"Experian","reportDate":"2026-11-10","pages":[{"pageNumber":1,"readable":true}],"content":{...}}]'
        />
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <label className="text-sm" htmlFor="fixture-select">
            Synthetic sample
          </label>
          <select
            id="fixture-select"
            className="rounded-[28px] glass-panel p-2 text-sm"
            value={fixtureId}
            onChange={(e) => setFixtureId(e.target.value)}
          >
            {(fixtureLabels.length > 0 ? fixtureLabels : [{ id: "FX-01", label: "FX-01 — Defect catalog (three bureaus)" }]).map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
          <button className="rounded-[28px] glass-btn px-4 py-2 text-sm underline" onClick={handleLoadSample} disabled={busy}>
            Load synthetic sample
          </button>
          <button className="rounded-[28px] glass-btn-primary px-4 py-2 text-sm font-semibold text-white" onClick={handleRunAudit} disabled={busy}>
            {busy ? "Running…" : "Run audit"}
          </button>
        </div>
        <p className="mt-4 text-sm text-chrome">
          This audit is not saved — run it from your onboarding session to keep it.
        </p>
        {error ? <p className="mt-4 rounded-[28px] glass-panel p-4 text-sm text-red-400">{error}</p> : null}
      </section>
      )}

      {summary ? (
        <section className="mt-10 rounded-[28px] glass-panel p-4">
          <h2 className="text-xl font-semibold">Your audit, explained</h2>
          <p className="mt-2 text-sm">
            {AFTER_UPLOAD_STAGES.find((s) => s.id === "audit")!.body}
          </p>
          <h3 className="mt-4 font-semibold">What was examined</h3>
          <p className="mt-1 text-sm">
            {summary.bureausReceived.length === 3
              ? "All three bureau reports — Experian, Equifax and TransUnion — were read and compared side by side."
              : `${summary.bureausReceived.join(" and ") || "No"} report${summary.bureausReceived.length === 1 ? "" : "s"} read. With fewer than three reports, the bureau-to-bureau comparison is limited; upload the missing report${3 - summary.bureausReceived.length === 1 ? "" : "s"} for a full audit.`}{" "}
            {summary.accountsExamined} account{summary.accountsExamined === 1 ? "" : "s"}, {summary.inquiries} inquir
            {summary.inquiries === 1 ? "y" : "ies"} and {summary.publicRecords} public record{summary.publicRecords === 1 ? "" : "s"} were
            checked — {summary.itemsExamined} items in all.
          </p>
          <h3 className="mt-4 font-semibold">What was found</h3>
          {summary.findings === 0 ? (
            <p className="mt-1 text-sm">{CLASS_EXPLAINED["No identifiable reporting issue"]}</p>
          ) : (
            <>
              <p className="mt-1 text-sm">
                {summary.findings} finding{summary.findings === 1 ? "" : "s"}. Each one is a specific field on a specific
                account or item that the report gets wrong, leaves out or cannot support. Here is what each kind means:
              </p>
              <ul className="mt-2 space-y-2 text-sm">
                {Object.entries(summary.findingsByClass)
                  .filter(([, n]) => n > 0)
                  .map(([cls, n]) => (
                    <li key={cls} className="rounded-[20px] border border-white/15 p-3">
                      <p className="font-semibold">
                        {cls} — {n}
                      </p>
                      <p className="mt-1">{CLASS_EXPLAINED[cls as keyof typeof CLASS_EXPLAINED] ?? ""}</p>
                    </li>
                  ))}
              </ul>
              <p className="mt-3 text-sm">
                By severity:{" "}
                {Object.entries(summary.findingsBySeverity)
                  .filter(([, n]) => n > 0)
                  .map(([sev, n]) => `${sev} ${n}`)
                  .join(" · ")}
                .
              </p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-chrome">
                {Object.entries(SEVERITY_EXPLAINED).map(([sev, text]) => (
                  <li key={sev}>
                    <strong>{sev}:</strong> {text}
                  </li>
                ))}
              </ul>
            </>
          )}
          <h3 className="mt-4 font-semibold">How to read the account cards below</h3>
          <ul className="mt-1 space-y-1 text-sm">
            {Object.entries(GROUP_EXPLAINED).map(([group, text]) => (
              <li key={group}>
                <strong>{group}:</strong> {text}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm">
            Open any card to see its full forensic record: what each bureau reports, the exact fields that do not line
            up, the evidence on the page, the Metro 2® and FCRA points it raises, what the dispute asks for, the
            documents that support it, and what happens if the bureau does not fix it.
          </p>
          {sessionId ? (
            <a href={`/game-plan?session=${encodeURIComponent(sessionId)}`} className="mt-3 inline-block text-sm font-semibold text-neon underline">
              Next: your dispute game plan →
            </a>
          ) : null}
        </section>
      ) : null}

      {summary ? (
        <section className="mt-10">
          <h2 className="text-xl font-semibold">Audit summary</h2>
          <p className="mt-4">
            Label: <strong>{summary.auditLabel}</strong>
            {summary.auditLabel === "PARTIAL" ? " — this is a partial audit, not a full three-bureau audit." : ""}
          </p>
          <p className="mt-2 text-sm text-chrome">
            Bureaus received: {summary.bureausReceived.join(", ") || "none"}. Items examined: {summary.itemsExamined} (accounts:{" "}
            {summary.accountsExamined}, inquiries: {summary.inquiries}, public records: {summary.publicRecords}). Findings:{" "}
            {summary.findings}. Cards: {summary.cards}. Audit: Forensic Auditor v2.0; model calls: {summary.modelCalls}.
          </p>
          {summary.v2Report ? <ForensicV2Report view={summary.v2Report} /> : null}
          {summary.comparisonsNotRun.length > 0 ? (
            <div className="mt-4 rounded-[28px] glass-panel p-4">
              <p className="font-medium">Comparisons not run</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                {summary.comparisonsNotRun.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <div className="mt-4 rounded-[28px] glass-panel p-4">
            <p className="font-medium">Findings by class</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
              {Object.entries(summary.findingsByClass).map(([k, v]) => (
                <li key={k}>
                  {k}: {v}
                </li>
              ))}
              {Object.keys(summary.findingsByClass).length === 0 ? <li>No findings — nothing to dispute.</li> : null}
            </ul>
            <p className="mt-4 font-medium">Findings by severity</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
              {Object.entries(summary.findingsBySeverity).map(([k, v]) => (
                <li key={k}>
                  {k}: {v}
                </li>
              ))}
            </ul>
          </div>
          {summary.qualityGate.passed ? (
            <p className="mt-4 text-sm">Quality gate (§14): passed — no retired claims, no unverified citations, no unmasked identifiers.</p>
          ) : (
            <div className="mt-4 rounded-[28px] glass-panel p-4">
              <p className="font-medium">Quality gate (§14): failed — these deliverables are blocked</p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                {summary.qualityGate.failures.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      ) : null}

      {summary ? (
        <section className="mt-10">
          <h2 className="text-xl font-semibold">Account cards</h2>
          {GROUPS.map((group) => (
            <div key={group} className="mt-6">
              <h3 className="text-lg font-semibold">{group}</h3>
              <p className="mt-1 text-sm text-chrome">{GROUP_EXPLAINED[group]}</p>
              {(cards[group] ?? []).length === 0 ? (
                <p className="mt-2 text-sm text-chrome">No accounts in this group.</p>
              ) : (
                <ul className="mt-2 space-y-4">
                  {(cards[group] ?? []).map((card) => (
                    <li key={card.accountPermanentId} className="rounded-[28px] glass-panel p-4">
                      <button className="w-full text-left" onClick={() => toggleCard(card.accountPermanentId)}>
                        <span className="font-medium">
                          {card.creditor} — {card.accountType},{" "}
                          {card.accountNumberLabel ?? (card.accountLastFour ? `ending ${card.accountLastFour}` : "account number not printed on the report")}
                        </span>
                        <span className="block text-sm text-chrome">Reported by: {card.bureausReporting.join(", ")}</span>
                        <span className="mt-2 block text-sm">{card.reportedLine}</span>
                        <span className="mt-1 block text-sm">{card.doesNotLineUpLine}</span>
                        <span className="mt-1 block text-sm">{card.askingForLine}</span>
                        {card.whyItMattersLine ? <span className="mt-1 block text-sm">{card.whyItMattersLine}</span> : null}
                        <span className="mt-1 block text-sm">{card.statusLine ?? `Status: ${card.status}`}</span>
                        <span className="mt-2 block text-sm text-neon">{openCard === card.accountPermanentId ? "Hide forensic record ▲" : "Open forensic record ▼"}</span>
                      </button>
                      {openCard === card.accountPermanentId ? (
                        <div className="mt-4 border-t border-white/25 pt-4 text-sm">
                          <p>
                            <strong>Forensic record:</strong> {card.details.accountPermanentId} — {card.details.overallClass}
                          </p>
                          <p className="mt-2">
                            <strong>Furnisher / collector:</strong> {card.details.furnisherOrCollector}
                          </p>
                          <p className="mt-2">
                            <strong>What does not line up:</strong> {card.details.conflictingInformation.join(" ") || "Nothing conflicts."}
                          </p>
                          <p className="mt-2">
                            <strong>Fields needing investigation:</strong> {card.details.fieldsRequiringInvestigation.join(", ") || "None."}
                          </p>
                          <p className="mt-2">
                            <strong>Evidence:</strong> {card.details.evidence.join("; ") || "None."}
                          </p>
                          <p className="mt-2">
                            <strong>Authorities cited:</strong> {card.details.authorityIds.join(", ") || "None."}
                          </p>
                          {card.details.metro2Considerations.length > 0 ? (
                            <div className="mt-2">
                              <strong>Metro 2® reporting points:</strong>
                              <ul className="mt-1 list-disc space-y-1 pl-5">
                                {card.details.metro2Considerations.map((m) => (
                                  <li key={m}>{m}</li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {card.details.potentialCraIssues.length > 0 ? (
                            <div className="mt-2">
                              <strong>What the bureau did wrong:</strong>
                              <ul className="mt-1 list-disc space-y-1 pl-5">
                                {card.details.potentialCraIssues.map((m) => (
                                  <li key={m}>{m}</li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {card.details.potentialFurnisherIssues.length > 0 ? (
                            <div className="mt-2">
                              <strong>What the creditor or collector did wrong:</strong>
                              <ul className="mt-1 list-disc space-y-1 pl-5">
                                {card.details.potentialFurnisherIssues.map((m) => (
                                  <li key={m}>{m}</li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                          {card.details.disputeStrategy ? (
                            <p className="mt-2">
                              <strong>Dispute strategy:</strong> {card.details.disputeStrategy}
                            </p>
                          ) : null}
                          {card.details.supportingDocumentationNeeded.length > 0 ? (
                            <p className="mt-2">
                              <strong>Documents that support it:</strong> {card.details.supportingDocumentationNeeded.join("; ")}
                            </p>
                          ) : null}
                          <p className="mt-2">
                            <strong>Asking for:</strong> {card.details.requestedCorrectiveAction}
                          </p>
                          <p className="mt-2">
                            <strong>Your move:</strong> {card.yourMove}
                          </p>
                          <p className="mt-2">
                            <strong>If unresolved:</strong> {card.details.escalationIfUnresolved}
                          </p>
                        </div>
                      ) : null}
                      {group === "Looks accurate" ? (
                        <div className="mt-3 border-t border-white/25 pt-3">
                          {reevaluateFor === card.accountPermanentId ? (
                            <div>
                              <label className="block text-sm font-medium" htmlFor={`reeval-${card.accountPermanentId}`}>
                                What is wrong here, and what record shows it?
                              </label>
                              <textarea
                                id={`reeval-${card.accountPermanentId}`}
                                className="mt-1 w-full rounded-[28px] bg-white/5 p-2 text-sm"
                                rows={3}
                                value={reevaluateFacts}
                                onChange={(e) => setReevaluateFacts(e.target.value)}
                              />
                              <button className="mt-2 rounded-[28px] glass-btn-primary px-3 py-1 text-sm text-white" onClick={() => handleReevaluate(card)} disabled={busy}>
                                Submit for re-evaluation
                              </button>
                              {reevaluateResult ? <p className="mt-2 text-sm">{reevaluateResult}</p> : null}
                            </div>
                          ) : (
                            <button
                              className="rounded-[28px] border border-white/25 px-3 py-1 text-sm"
                              onClick={() => {
                                setReevaluateFor(card.accountPermanentId);
                                setReevaluateFacts("");
                                setReevaluateResult(null);
                              }}
                            >
                              This looks wrong — re-evaluate it
                            </button>
                          )}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </section>
      ) : null}

      {summary ? (
        <section className="mt-10">
          <h2 className="text-xl font-semibold">Finding cards — personal information, addresses, employment, inquiries, public records</h2>
          <p className="mt-2 text-sm text-chrome">
            One card per non-account finding: findings on personal information, addresses, employment, inquiries, and public records have no account to card, so they get a card of their own.
          </p>
          {GROUPS.map((group) => (
            <div key={group} className="mt-6">
              <h3 className="text-lg font-semibold">{group}</h3>
              {(findingCards[group] ?? []).length === 0 ? (
                <p className="mt-2 text-sm text-chrome">No findings in this group.</p>
              ) : (
                <ul className="mt-2 space-y-4">
                  {(findingCards[group] ?? []).map((card) => (
                    <li key={card.findingId} className="rounded-[28px] glass-panel p-4">
                      <span className="font-medium">{card.title}</span>
                      <span className="block text-sm text-chrome">Reported by: {card.bureausReporting.join(", ")}</span>
                      <span className="mt-2 block text-sm">{card.reportedLine}</span>
                      <span className="mt-1 block text-sm">{card.doesNotLineUpLine}</span>
                      <span className="mt-1 block text-sm">{card.askingForLine}</span>
                      {card.whyItMattersLine ? <span className="mt-1 block text-sm">{card.whyItMattersLine}</span> : null}
                      <span className="mt-1 block text-sm">{card.statusLine}</span>
                      <span className="mt-1 block text-sm">
                        <strong>Your move:</strong> {card.yourMove}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </section>
      ) : null}

      <section className="mt-10">
        <h2 className="text-xl font-semibold">Plain-language glossary</h2>
        <dl className="mt-4 space-y-2 text-sm">
          <div>
            <dt className="font-medium">Bureau</dt>
            <dd className="text-chrome">A credit bureau — Experian, Equifax, or TransUnion — is a company that collects and sells credit information about you.</dd>
          </div>
          <div>
            <dt className="font-medium">Furnisher</dt>
            <dd className="text-chrome">A furnisher is the company that reports an account to the bureaus — for example, a bank, lender, or collection agency.</dd>
          </div>
          <div>
            <dt className="font-medium">Charge-off</dt>
            <dd className="text-chrome">A charge-off is when a creditor writes off an account as a loss. The debt can still be collected and reported.</dd>
          </div>
          <div>
            <dt className="font-medium">Date of first delinquency</dt>
            <dd className="text-chrome">The date of first delinquency is the date of the first missed payment that led to the charge-off or collection. It anchors how long the item can stay on your report.</dd>
          </div>
          <div>
            <dt className="font-medium">Dispute</dt>
            <dd className="text-chrome">A dispute is a formal request asking a bureau to investigate information you say is inaccurate, incomplete, or unverifiable.</dd>
          </div>
        </dl>
      </section>
    </main>
  );
}
