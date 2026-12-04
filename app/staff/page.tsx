/**
 * Staff console — Master Prompt Part VII.
 *
 * Queues, case view, side-by-side review, compliance view, and
 * administration — all from real stored records in Sessions 0–5.
 * Identifiers are masked by default (I.7). Nothing in a review
 * queue is sent until released (VII.6, test 31).
 *
 * Staff sign-in (Phase 2, item 5): each staff member signs in
 * with their own email + password account (POST
 * /api/staff/auth/sign-in), and every action and load below is
 * disabled until then — the /api/staff/* endpoints refuse with
 * 403 without a session, and the server is the enforcement; this
 * UI is only the visible half. The actor is the signed-in session,
 * never a picker: the four synthetic test identities are gone from
 * this page and can never sign in. With no staff accounts at all,
 * nobody can sign in — provisioning the first account is the
 * owner's action (scripts/provision-staff.mjs).
 *
 * The console shows real records only. No demo data in production
 * (VII.6): there is no seed button here, and the fixture-seeding
 * route refuses in production. Fixture seeding is test/CLI-only —
 * the scenario builder lives in lib/command-center/fixtures and is
 * exercised by the test suites.
 */
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { STAFF_SIGN_IN_REQUIRED_MESSAGE } from "@/lib/staff/auth";
import { readJsonResponse } from "@/lib/http/safe-json";
import type { AdminView, CaseView, ComplianceView, ConsumerScreenView } from "@/lib/staff/types";

type Tab = "queues" | "case" | "review" | "compliance" | "admin";

async function postJson(path: string, body: Record<string, unknown>) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await readJsonResponse(res)) ?? {};
  if (!res.ok) throw new Error(data.error ?? `Request to ${path} failed (${res.status}).`);
  return data;
}

async function getJson(path: string) {
  const res = await fetch(path);
  const data = (await readJsonResponse(res)) ?? {};
  if (!res.ok) throw new Error(data.error ?? `Request to ${path} failed (${res.status}).`);
  return data;
}

interface QueueRow {
  id: string;
  queue: string;
  consumerId: string;
  itemKey: string;
  itemType: string;
  title: string;
  detail: string;
  gate?: string;
  ageHours: number;
  slaDueAt: string;
  slaBreached: boolean;
  consumerGoal: string;
  consumerDeadline: string;
  assignedReviewerId: string | null;
}

/** The raw record behind a formatted summary — collapsed by
 *  default, so staff read the summary first and open the JSON only
 *  when they need the full record. */
function ShowRaw({ data }: { data: unknown }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-3">
      <button type="button" className="rounded-[28px] glass-btn px-2 py-1 text-xs" onClick={() => setOpen((v) => !v)}>
        {open ? "Hide raw record" : "Show raw record"}
      </button>
      {open && <pre className="mt-2 overflow-auto rounded-[28px] glass-panel p-4 text-xs">{JSON.stringify(data, null, 2)}</pre>}
    </div>
  );
}

export default function StaffPage() {
  // Signed-in staff member, from GET /api/staff/auth/status on
  // load and from POST /api/staff/auth/sign-in. Empty until
  // someone signs in — every action and load below is disabled
  // until then, and the server refuses them with 403 too.
  const [staffSignedIn, setStaffSignedIn] = useState(false);
  const [staffId, setStaffId] = useState("");
  const [staffName, setStaffName] = useState("");
  const [staffRole, setStaffRole] = useState("");
  const [signInEmail, setSignInEmail] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [signInError, setSignInError] = useState("");
  const [tab, setTab] = useState<Tab>("queues");
  const [message, setMessage] = useState("");
  const [queues, setQueues] = useState<Record<string, QueueRow[]> | null>(null);
  const [consumers, setConsumers] = useState<{ consumerId: string; legalName: string; ssnLastFourMasked: string; goal: string }[]>([]);
  const [caseView, setCaseView] = useState<Record<string, unknown> | null>(null);
  const [review, setReview] = useState<Record<string, unknown> | null>(null);
  const [compliance, setCompliance] = useState<Record<string, unknown> | null>(null);
  const [admin, setAdmin] = useState<Record<string, unknown> | null>(null);
  const [docId, setDocId] = useState("");
  const [consumerId, setConsumerId] = useState("");
  const [reason, setReason] = useState("");
  // S6-10: the statement under the cursor — the selected body line
  // (click or hover) highlights the statements that state its
  // finding, via the review screen's lineStatementMap.
  const [selectedLine, setSelectedLine] = useState<number | null>(null);
  const [consumerScreen, setConsumerScreen] = useState<Record<string, unknown> | null>(null);
  const [replyBody, setReplyBody] = useState("");
  // Structured correction (VII.2): staff do not free-edit legal
  // text — a correction names the finding and the record it
  // corrects, and the document regenerates from it on re-draft.
  const [corrFindingId, setCorrFindingId] = useState("");
  const [corrTarget, setCorrTarget] = useState("finding");
  const [corrField, setCorrField] = useState("detail");
  const [corrValue, setCorrValue] = useState("");
  const [corrAction, setCorrAction] = useState("add");
  // Which read-only load is in flight, if any — load buttons are
  // disabled while fetching so a slow fetch never looks like a dead
  // click and double-clicks cannot fire two loads.
  const [busy, setBusy] = useState<string | null>(null);
  // The audit-trail export text, once fetched — rendered below and
  // downloaded as a file (Blocker 5). Stays null while the export
  // button is disabled until staff sign-in.
  const [exportText, setExportText] = useState<string | null>(null);

  // On load, ask the server who is signed in (if anyone).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await getJson("/api/staff/auth/status");
        if (cancelled) return;
        if (data.signedIn && data.staff) {
          setStaffSignedIn(true);
          setStaffId(data.staff.id);
          setStaffName(data.staff.name);
          setStaffRole(data.staff.role);
        }
      } catch {
        // No session — the sign-in form stays up. The server is the
        // enforcement; a failed status read changes nothing here.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function signIn() {
    setSignInError("");
    try {
      const data = await postJson("/api/staff/auth/sign-in", { email: signInEmail, password: signInPassword });
      setStaffSignedIn(true);
      setStaffId(data.staff.id);
      setStaffName(data.staff.name);
      setStaffRole(data.staff.role);
      setSignInPassword("");
      setMessage(`Signed in as ${data.staff.name} (${data.staff.role}).`);
    } catch (e) {
      setSignInError((e as Error).message);
    }
  }

  async function signOut() {
    try {
      await postJson("/api/staff/auth/sign-out", {});
    } catch {
      // Sign-out never fails the UI: the cookie is cleared
      // server-side or was already gone.
    }
    setStaffSignedIn(false);
    setStaffId("");
    setStaffName("");
    setStaffRole("");
    setMessage("Signed out.");
  }

  async function loadQueues() {
    setBusy("queues");
    try {
      const data = await getJson("/api/staff/queues");
      setQueues(data.queues);
      setMessage("");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function loadConsumers() {
    setBusy("consumers");
    try {
      const data = await getJson(`/api/staff/consumers`);
      setConsumers(data.consumers);
      if (data.consumers.length > 0 && !consumerId) setConsumerId(data.consumers[0].consumerId);
      setMessage("");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function loadCase(id: string) {
    setBusy("case");
    try {
      setCaseView(await getJson(`/api/staff/case?consumerId=${encodeURIComponent(id)}`));
      setMessage("");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function loadReview(id: string) {
    setBusy("review");
    try {
      setReview(await getJson(`/api/staff/review?documentId=${encodeURIComponent(id)}`));
      setSelectedLine(null);
      setMessage("");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function loadConsumerScreen(id: string) {
    setBusy("consumer-screen");
    try {
      setConsumerScreen(await getJson(`/api/staff/consumer-screen?consumerId=${encodeURIComponent(id)}`));
      setMessage("");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function sendReply(id: string) {
    try {
      await postJson("/api/staff/messages", { consumerId: id, body: replyBody });
      setReplyBody("");
      setMessage("Reply sent in the message thread.");
      await loadCase(id);
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  async function loadCompliance() {
    setBusy("compliance");
    try {
      setCompliance(await getJson(`/api/staff/compliance`));
      setMessage("");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function loadAdmin() {
    setBusy("admin");
    try {
      setAdmin(await getJson(`/api/staff/admin`));
      setMessage("");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function exportAuditTrail() {
    // Implemented fully — renders the export below AND downloads it
    // as audit-trail-<consumerId>.txt — but the button stays disabled
    // until staff sign-in: the server refuses the export with 403
    // until then, so this cannot run while unauthenticated.
    try {
      const d = await postJson("/api/staff/compliance", { consumerId });
      const text = d.export as string;
      setExportText(text);
      setMessage(`Export ready: ${text.length} characters.`);
      const blob = new Blob([text], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `audit-trail-${consumerId}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  async function act(action: string, itemKey: string, extra: Record<string, unknown> = {}) {
    try {
      const data = await postJson("/api/staff/decisions", { action, itemKey, ...extra });
      setMessage(`${action} recorded: ${JSON.stringify(data).slice(0, 200)}`);
      await loadQueues();
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  const queueList = queues ? Object.entries(queues) : [];
  // The formatted summaries below read typed views; the state holds
  // the raw JSON (kept for the "Show raw record" toggle).
  const caseSummary = (caseView as unknown as CaseView | null) ?? null;
  const screenSummary = (consumerScreen as unknown as ConsumerScreenView | null) ?? null;
  const complianceSummary = (compliance as unknown as ComplianceView | null) ?? null;
  const adminSummary = (admin as unknown as AdminView | null) ?? null;

  return (
    <main id="main-content" className="mx-auto max-w-6xl px-4 py-8">
      <header className="mb-6">
        <p className="text-sm text-chrome">
          <Link href="/" className="underline">Home</Link> ·{" "}
          <Link href="/command-center" className="underline">Command Center</Link>
        </p>
        <h1 className="mt-2 text-3xl font-bold">Staff console</h1>
        <p className="mt-1 text-chrome">
          Review queues, release controls, side-by-side review, compliance, administration.
          Real stored records only — masked identifiers by default.
        </p>
        {adminSummary ? (
          <p className="mt-2 text-sm">
            <a href="/api/staff/contacts?format=csv" className="underline">
              Download every captured email (CSV)
            </a>{" "}
            <span className="text-chrome">— onboarding signups and footer leads, logged to the staff activity log.</span>
          </p>
        ) : null}
      </header>

      <section className="mb-6 rounded-[28px] border border-white/25 p-4">
        {staffSignedIn ? (
          <>
            <p className="text-sm">
              Signed in as <strong>{staffName}</strong> — {staffRole}
            </p>
            <button type="button" className="mt-2 rounded-[28px] glass-btn px-3 py-1 text-sm" onClick={() => void signOut()}>
              Sign out
            </button>
          </>
        ) : (
          <>
            <label className="mr-2 text-sm" htmlFor="staff-email">Staff sign-in — your own email and password</label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                id="staff-email"
                type="email"
                autoComplete="username"
                className="rounded-[28px] glass-panel px-3 py-1 text-sm text-graphite"
                placeholder="you@claritycreditpros.com"
                value={signInEmail}
                onChange={(e) => setSignInEmail(e.target.value)}
              />
              <input
                id="staff-password"
                type="password"
                autoComplete="current-password"
                className="rounded-[28px] glass-panel px-3 py-1 text-sm text-graphite"
                placeholder="Password"
                value={signInPassword}
                onChange={(e) => setSignInPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void signIn();
                }}
              />
              <button type="button" className="rounded-[28px] glass-btn px-3 py-1 text-sm" onClick={() => void signIn()}>
                Sign in
              </button>
            </div>
            {signInError && <p className="mt-2 text-sm text-red-700">{signInError}</p>}
          </>
        )}
        <p className="mt-2 text-sm text-amber-700">{STAFF_SIGN_IN_REQUIRED_MESSAGE}</p>
        <p className="mt-1 text-sm text-chrome">
          Staff actions are disabled until you sign in. Reading queues, cases, reviews,
          compliance, and admin views is disabled too — no staff records are shown until then.
        </p>
      </section>

      {message && <p className="mb-4 rounded-[28px] border border-amber-500 bg-amber-100 p-3 text-sm">{message}</p>}

      <nav className="mb-4 flex flex-wrap gap-2">
        {(["queues", "case", "review", "compliance", "admin"] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            className={`rounded-[28px] px-3 py-1 text-sm ${tab === t ? "glass-btn-primary font-semibold" : "glass-panel"}`}
            onClick={() => setTab(t)}
          >
            {t === "queues" ? "Queues" : t === "case" ? "Case view" : t === "review" ? "Review" : t === "compliance" ? "Compliance" : "Admin"}
          </button>
        ))}
      </nav>

      {tab === "queues" && (
        <section>
          <button type="button" className="mb-4 rounded-[28px] glass-btn px-3 py-1 text-sm" disabled={!staffSignedIn || busy !== null} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void loadQueues()}>
            {busy === "queues" ? "Loading…" : "Load queues"}
          </button>
          {queueList.length === 0 && <p className="text-chrome">No queues loaded yet. Load the queues to see the current review work.</p>}
          {queueList.map(([kind, rows]) => (
            <div key={kind} className="mb-6">
              <h2 className="text-lg font-semibold">{kind} ({rows.length})</h2>
              {rows.length === 0 && <p className="text-sm text-chrome">Empty.</p>}
              <ul className="space-y-2">
                {rows.map((r) => (
                  <li key={r.id} className="rounded-[28px] border border-white/25 p-3 text-sm">
                    <p className="font-semibold">{r.title}</p>
                    <p className="text-chrome">{r.detail}</p>
                    <p className="text-chrome">
                      Age {r.ageHours}h · SLA due {r.slaDueAt}{r.slaBreached ? " — SLA breached" : ""} · Goal: {r.consumerGoal} · Deadline: {r.consumerDeadline}
                      {r.gate ? ` · Gate: ${r.gate}` : ""} · Assigned: {r.assignedReviewerId ?? "unassigned"}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" className="rounded-[28px] glass-btn px-2 py-1 disabled:opacity-50" disabled={!staffSignedIn} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void act("assign", r.itemKey, { assigneeId: staffId })}>Assign to me</button>
                      {/* S6-09: a role never sees a release action it
                          cannot perform — release buttons render only
                          for roles with the release capability. */}
                      {staffRole !== "case_manager" && r.itemType === "finding" && (
                        <button type="button" className="rounded-[28px] glass-btn px-2 py-1 disabled:opacity-50" disabled={!staffSignedIn} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void act("release", r.itemKey)}>Release finding</button>
                      )}
                      {staffRole !== "case_manager" && r.itemType === "document" && (
                        <>
                          <button type="button" className="rounded-[28px] glass-btn px-2 py-1 disabled:opacity-50" disabled={!staffSignedIn} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void act("release_document", r.itemKey)}>Release document</button>
                          <button type="button" className="rounded-[28px] glass-btn px-2 py-1 disabled:opacity-50" disabled={!staffSignedIn || reason.trim().length === 0} title={staffSignedIn ? "Write a reason first — rejection needs one." : STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void act("reject_document", r.itemKey, { reason })}>Reject to drafting</button>
                        </>
                      )}
                      {r.itemType === "task" && (
                        <button type="button" className="rounded-[28px] glass-btn px-2 py-1 disabled:opacity-50" disabled={!staffSignedIn} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void act("resolve_task", r.itemKey)}>Resolve task</button>
                      )}
                      <button type="button" className="rounded-[28px] glass-btn px-2 py-1 disabled:opacity-50" disabled={!staffSignedIn} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void act("hold", r.itemKey, { reason })}>Hold</button>
                      {r.itemType === "finding" && (
                        <button type="button" className="rounded-[28px] glass-btn px-2 py-1 disabled:opacity-50" disabled={!staffSignedIn} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void act("request_input", r.itemKey, { question: "Is this account yours?", disputesIf: "no" })}>Request consumer input</button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <label className="mt-2 block text-sm">
            Reason (for reject / hold)
            <input className="ml-2 rounded-[28px] glass-panel px-2 py-1 text-graphite" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Required for rejection" />
          </label>
          <p className="mt-1 text-xs text-chrome">“Reject to drafting” stays disabled until a reason is written — a rejection is never recorded with a reason nobody entered.</p>
        </section>
      )}

      {tab === "case" && (
        <section>
          <button type="button" className="mb-4 rounded-[28px] glass-btn px-3 py-1 text-sm" disabled={!staffSignedIn || busy !== null} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void loadConsumers()}>
            {busy === "consumers" ? "Loading…" : "Load consumers"}
          </button>
          <ul className="mb-4 space-y-1">
            {consumers.map((c) => (
              <li key={c.consumerId}>
                <button type="button" className="underline disabled:opacity-50" disabled={!staffSignedIn || busy !== null} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => { setConsumerId(c.consumerId); void loadCase(c.consumerId); }}>
                  {c.legalName} — {c.ssnLastFourMasked} — {c.goal}
                </button>
              </li>
            ))}
          </ul>
          {caseSummary && (
            <div className="rounded-[28px] border border-white/25 p-4 text-sm">
              <h2 className="font-semibold">Case summary</h2>
              <p className="mt-2">Consumer: {caseSummary.legalName} — {caseSummary.ssnLastFourMasked}</p>
              <p>Goal: {caseSummary.goal} · Timeline: {caseSummary.targetTimeline}</p>
              <p>Track A (disputes): {caseSummary.trackAStage} · Track B (freeze): {caseSummary.trackBStage}</p>
              <h3 className="mt-3 font-semibold">Account cards ({caseSummary.accountCards.length})</h3>
              {caseSummary.accountCards.length === 0 ? (
                <p className="text-chrome">No account cards — no audit run for this consumer yet.</p>
              ) : (
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {caseSummary.accountCards.map((card) => (
                    <li key={card.id}>
                      {card.title} — {card.group} ({card.findingCount} finding{card.findingCount === 1 ? "" : "s"})
                      {card.findings.length > 0 && (
                        <ul className="list-disc pl-5 text-chrome">
                          {card.findings.map((f) => (
                            <li key={f.findingId}>{f.field}: {f.reportedValue} — {f.class} (exhibit {f.exhibit})</li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <h3 className="mt-3 font-semibold">Documents ({caseSummary.documents.length})</h3>
              {caseSummary.documents.length === 0 ? (
                <p className="text-chrome">No documents yet.</p>
              ) : (
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {caseSummary.documents.map((d) => (
                    <li key={d.id}>Doc {d.letter} — {d.title} · v{d.version} · {d.readiness} · {d.reviewState}</li>
                  ))}
                </ul>
              )}
              <h3 className="mt-3 font-semibold">Tracking rows ({caseSummary.trackingRows.length})</h3>
              {caseSummary.trackingRows.length === 0 ? (
                <p className="text-chrome">Nothing tracked yet.</p>
              ) : (
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {caseSummary.trackingRows.map((row, i) => (
                    <li key={`${row.findingId}-${i}`}>
                      {row.findingId} — {row.status}
                      {row.responseDeadline ? ` · response due ${row.responseDeadline}` : ""}
                      {row.trackingNumber ? ` · tracking ${row.trackingNumber}` : ""}
                    </li>
                  ))}
                </ul>
              )}
              <h3 className="mt-3 font-semibold">Freezes ({caseSummary.freezes.length})</h3>
              {caseSummary.freezes.length === 0 ? (
                <p className="text-chrome">No freeze requests.</p>
              ) : (
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {caseSummary.freezes.map((f, i) => (
                    <li key={`${f.agencyId}-${i}`}>{f.agencyId} — {f.status}{f.evidence ? ` · ${f.evidence}` : ""}</li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-chrome">
                Mailings: {caseSummary.mailings.length} · Consent records: {caseSummary.consentRecords.length} ·
                Notifications: {caseSummary.notifications.length} · Messages: {caseSummary.messageThread.length} ·
                Activity entries: {caseSummary.activityCount}
              </p>
              <ShowRaw data={caseView} />
            </div>
          )}
          {caseView && (
            <div className="mt-4 space-y-4">
              <div>
                <button type="button" className="rounded-[28px] glass-btn px-3 py-1 text-sm" disabled={!staffSignedIn || busy !== null} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void loadConsumerScreen(consumerId)}>
                  {busy === "consumer-screen" ? "Loading…" : "View the consumer's screen (read-only)"}
                </button>
                {screenSummary && (
                  <div className="mt-2 rounded-[28px] border border-white/25 p-4 text-sm">
                    <p className="font-semibold">Consumer&apos;s screen — read-only. No action can be taken from this view.</p>
                    <p className="mt-2">{screenSummary.note}</p>
                    {screenSummary.dashboard ? (
                      <div className="mt-2">
                        <p>Next action: {screenSummary.dashboard.nextAction.title} — {screenSummary.dashboard.nextAction.whatToDo}</p>
                        <p className="mt-1">
                          Cards: {screenSummary.dashboard.cards.beingDisputed} being disputed ·{" "}
                          {screenSummary.dashboard.cards.needsYourAnswer} need your answer ·{" "}
                          {screenSummary.dashboard.cards.looksAccurate} look accurate
                        </p>
                        <p className="mt-1">
                          Enforcement: {screenSummary.dashboard.enforcement.itemsExamined} items examined ·{" "}
                          {screenSummary.dashboard.enforcement.documentsReady} documents ready ·{" "}
                          {screenSummary.dashboard.enforcement.packagesMailed} packages mailed ·{" "}
                          {screenSummary.dashboard.enforcement.responsesReceived} responses received
                        </p>
                        <p className="mt-1">
                          Protection: {screenSummary.dashboard.protection.freezesConfirmed} freezes confirmed ·{" "}
                          {screenSummary.dashboard.protection.requestsSubmitted} requests submitted
                        </p>
                        {screenSummary.dashboard.emptyNotes.length > 0 && (
                          <ul className="mt-1 list-disc pl-5 text-chrome">
                            {screenSummary.dashboard.emptyNotes.map((n, i) => (
                              <li key={i}>{n}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : (
                      <p className="mt-2 text-chrome">No dashboard — this consumer has no stored records yet.</p>
                    )}
                    <ShowRaw data={consumerScreen} />
                  </div>
                )}
              </div>
              <div className="rounded-[28px] border border-white/25 p-4 text-sm">
                <h2 className="font-semibold">Reply in the message thread</h2>
                <label className="mt-2 block">
                  Your reply
                  <textarea className="mt-1 w-full rounded-[28px] glass-panel px-2 py-1 text-graphite" rows={3} value={replyBody} onChange={(e) => setReplyBody(e.target.value)} placeholder="Write to the consumer…" />
                </label>
                <button type="button" className="mt-2 rounded-[28px] glass-btn px-3 py-1 disabled:opacity-50" disabled={!staffSignedIn} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void sendReply(consumerId)}>
                  Send reply
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {tab === "review" && (
        <section>
          <label className="mr-2 text-sm" htmlFor="doc-id">Document ID</label>
          <input id="doc-id" className="rounded-[28px] glass-panel px-2 py-1 text-graphite" value={docId} onChange={(e) => setDocId(e.target.value)} placeholder="doc-…" />
          <button type="button" className="ml-2 rounded-[28px] glass-btn px-3 py-1 text-sm" disabled={!staffSignedIn || busy !== null} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void loadReview(docId)}>
            {busy === "review" ? "Loading…" : "Open review screen"}
          </button>
          {review && (
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <div>
                <h2 className="font-semibold">Letter (left) — click or hover a line to see its source</h2>
                <ul className="mt-2 space-y-1">
                  {((review as { bodyLines?: string[] }).bodyLines ?? []).map((line, i) => {
                    const linked = ((review as { lineStatementMap?: number[][] }).lineStatementMap ?? [])[i] ?? [];
                    return (
                      <li key={i}>
                        <button
                          type="button"
                          className={`block w-full rounded-[28px] px-2 py-1 text-left text-xs whitespace-pre-wrap ${selectedLine === i ? "bg-neon/10 font-semibold" : "glass-panel"}`}
                          onClick={() => setSelectedLine(i)}
                          onMouseEnter={() => setSelectedLine(i)}
                        >
                          {line}
                          {linked.length > 0 && <span className="ml-2 text-chrome">→ {linked.length} source{linked.length === 1 ? "" : "s"}</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
              <div>
                <h2 className="font-semibold">Sources (right){selectedLine !== null ? ` — for line ${selectedLine + 1}` : " — select a letter line"}</h2>
                <ul className="mt-2 space-y-2">
                  {((review as { statements?: { kind: string; text: string; findingId: string | null; source: Record<string, unknown> }[] }).statements ?? []).map((st, i) => {
                    const linked = selectedLine === null ? false : (((review as { lineStatementMap?: number[][] }).lineStatementMap ?? [])[selectedLine] ?? []).includes(i);
                    return (
                      <li key={i} className={`rounded-[28px] border p-3 text-xs ${selectedLine !== null && linked ? "border-neon bg-neon/10" : "border-white/25 glass-panel"}`}>
                        <p className="font-semibold">{st.kind}{st.findingId ? ` — ${st.findingId}` : ""}</p>
                        <p className="mt-1 whitespace-pre-wrap">{st.text}</p>
                        <p className="mt-1 text-chrome">
                          Exhibit: {String(st.source.exhibit ?? "—")} · Reported: {String(st.source.reportedValue ?? "—")}
                          {st.source.confirmedFact ? ` · Confirmed: ${String(st.source.confirmedFact)} (${String(st.source.confirmedAt ?? "")})` : ""}
                          {st.source.authorityCitation ? ` · ${String(st.source.authorityCitation)} (verified ${String(st.source.authorityVerificationDate ?? "")})` : ""}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          )}
          <div className="mt-4 space-y-2 rounded-[28px] border border-white/25 p-4 text-sm">
            <h2 className="font-semibold">Record a correction (VII.2)</h2>
            <p className="text-xs text-chrome">
              Staff do not free-edit legal text. A correction is applied to the finding, the confirmed fact, or
              the cited authority — then re-draft the document so the letter regenerates from the corrected
              record as a new version.
            </p>
            <label className="block">
              Finding ID
              <input className="ml-2 rounded-[28px] glass-panel px-2 py-1 text-graphite" value={corrFindingId} onChange={(e) => setCorrFindingId(e.target.value)} placeholder="F-…" />
            </label>
            <label className="block">
              Correct the
              <select className="ml-2 rounded-[28px] glass-panel px-2 py-1 text-graphite" value={corrTarget} onChange={(e) => setCorrTarget(e.target.value)}>
                <option value="finding">finding (corrected value / detail / remedy)</option>
                <option value="fact">confirmed fact (must be one of the reported values)</option>
                <option value="authority">cited authority (verified rows only)</option>
              </select>
            </label>
            {corrTarget === "finding" && (
              <label className="block">
                Field
                <select className="ml-2 rounded-[28px] glass-panel px-2 py-1 text-graphite" value={corrField} onChange={(e) => setCorrField(e.target.value)}>
                  <option value="detail">detail</option>
                  <option value="correctedValue">corrected value</option>
                  <option value="remedy">remedy</option>
                </select>
              </label>
            )}
            {corrTarget === "authority" && (
              <label className="block">
                Action
                <select className="ml-2 rounded-[28px] glass-panel px-2 py-1 text-graphite" value={corrAction} onChange={(e) => setCorrAction(e.target.value)}>
                  <option value="add">add authority</option>
                  <option value="remove">remove authority</option>
                </select>
              </label>
            )}
            <label className="block">
              Corrected value
              <input className="ml-2 w-96 max-w-full rounded-[28px] glass-panel px-2 py-1 text-graphite" value={corrValue} onChange={(e) => setCorrValue(e.target.value)} placeholder="The corrected value, fact, or authority id" />
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                className="rounded-[28px] glass-panel px-3 py-1 disabled:opacity-50"
                disabled={!staffSignedIn}
                title={STAFF_SIGN_IN_REQUIRED_MESSAGE}
                onClick={() => void act("correction", `document:${docId}`, { correction: { findingId: corrFindingId, target: corrTarget, field: corrField, value: corrValue, action: corrAction } })}
              >
                Record correction
              </button>
              <button type="button" className="rounded-[28px] glass-btn px-3 py-1 disabled:opacity-50" disabled={!staffSignedIn} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void act("redrafted", `document:${docId}`)}>
                Re-draft document
              </button>
            </div>
          </div>
        </section>
      )}

      {tab === "compliance" && (
        <section>
          <button type="button" className="mb-4 rounded-[28px] glass-btn px-3 py-1 text-sm" disabled={!staffSignedIn || busy !== null} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void loadCompliance()}>
            {busy === "compliance" ? "Loading…" : "Load compliance view"}
          </button>
          {complianceSummary && (
            <div className="rounded-[28px] border border-white/25 p-4 text-sm">
              <h2 className="font-semibold">Compliance summary</h2>
              <h3 className="mt-3 font-semibold">Quality-gate failures by type ({complianceSummary.gateFailuresByType.length})</h3>
              {complianceSummary.gateFailuresByType.length === 0 ? (
                <p className="text-chrome">No gate failures recorded.</p>
              ) : (
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {complianceSummary.gateFailuresByType.map((b, i) => (
                    <li key={i}>Week {b.week} — {b.type}: {b.count}</li>
                  ))}
                </ul>
              )}
              <p className="mt-2">Retired-claims hits: {complianceSummary.retiredClaimsHits.length}</p>
              {complianceSummary.retiredClaimsHits.length > 0 && (
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {complianceSummary.retiredClaimsHits.map((h, i) => (
                    <li key={i}>Document {h.documentId} — {h.hit} ({h.recordedAt})</li>
                  ))}
                </ul>
              )}
              <h3 className="mt-3 font-semibold">§ 1022.43 furnisher checks ({complianceSummary.furnisherChecks.length})</h3>
              {complianceSummary.furnisherChecks.length === 0 ? (
                <p className="text-chrome">No furnisher checks recorded.</p>
              ) : (
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {complianceSummary.furnisherChecks.map((c) => (
                    <li key={c.furnisherCheckId ?? c.findingId}>
                      {c.furnisherName} — {c.outcome === "applicable" ? "applicable" : c.outcome === "cro_exception" ? "credit-repair-organization exception" : "not applicable"} ({c.recordedAt})
                    </li>
                  ))}
                </ul>
              )}
              <h3 className="mt-3 font-semibold">
                CROA checkpoints — {complianceSummary.croaCheckpoints.filter((c) => c.status === "recorded").length} recorded /{" "}
                {complianceSummary.croaCheckpoints.filter((c) => c.status === "not_recorded").length} not recorded
              </h3>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {complianceSummary.croaCheckpoints.map((c, i) => (
                  <li key={i}>{c.consumerId} — {c.checkpoint}: {c.status === "recorded" ? "recorded" : "not recorded"}</li>
                ))}
              </ul>
              <h3 className="mt-3 font-semibold">Consent defects ({complianceSummary.consentDefects.length})</h3>
              {complianceSummary.consentDefects.length === 0 ? (
                <p className="text-chrome">No consent defects.</p>
              ) : (
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {complianceSummary.consentDefects.map((d, i) => (
                    <li key={i}>{d.kind} — {d.detail}</li>
                  ))}
                </ul>
              )}
              <p className="mt-2">Notification log entries: {complianceSummary.notificationLog.length}</p>
              <ShowRaw data={compliance} />
            </div>
          )}
          {consumerId && (
            <button
              type="button"
              className="mt-4 rounded-[28px] glass-panel px-3 py-1 text-sm disabled:opacity-50"
              disabled={!staffSignedIn}
              title={STAFF_SIGN_IN_REQUIRED_MESSAGE}
              onClick={() => void exportAuditTrail()}
            >
              Export this consumer&apos;s audit trail
            </button>
          )}
          {exportText && (
            <div className="mt-4">
              <p className="text-sm font-semibold">Audit trail export — {exportText.length} characters (also downloaded as audit-trail-{consumerId}.txt)</p>
              <pre className="mt-2 overflow-auto rounded-[28px] glass-panel p-4 text-xs">{exportText}</pre>
            </div>
          )}
        </section>
      )}

      {tab === "admin" && (
        <section>
          <button type="button" className="mb-4 rounded-[28px] glass-btn px-3 py-1 text-sm" disabled={!staffSignedIn || busy !== null} title={STAFF_SIGN_IN_REQUIRED_MESSAGE} onClick={() => void loadAdmin()}>
            {busy === "admin" ? "Loading…" : "Load admin view"}
          </button>
          {adminSummary && (
            <div className="rounded-[28px] border border-white/25 p-4 text-sm">
              <h2 className="font-semibold">Admin summary</h2>
              <p className="mt-2">
                Legal authorities: {adminSummary.authorities.length} rows ·{" "}
                {adminSummary.authorities.filter((a) => a.verified).length} verified and citable ·{" "}
                {adminSummary.authorities.filter((a) => !a.verified).length} unverified (never citable)
              </p>
              {adminSummary.authorities.filter((a) => !a.verified).length > 0 && (
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {adminSummary.authorities.filter((a) => !a.verified).map((a) => (
                    <li key={a.id}>{a.id} — {a.citation}</li>
                  ))}
                </ul>
              )}
              <h3 className="mt-3 font-semibold">Agencies ({adminSummary.agencies.length})</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {adminSummary.agencies.map((a) => (
                  <li key={a.id}>
                    {a.name} — {a.unverifiedFields.length > 0 ? `UNVERIFIED fields: ${a.unverifiedFields.join(", ")}` : "verified"} · re-verification due: {a.reVerificationDue}
                  </li>
                ))}
              </ul>
              <h3 className="mt-3 font-semibold">Walkthrough steps ({adminSummary.walkthroughSteps.length})</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {adminSummary.walkthroughSteps.map((s, i) => (
                  <li key={i}>{s.title} — last verified {s.lastVerified ?? "not recorded"}</li>
                ))}
              </ul>
              <p className="mt-2">
                Recipient addresses: {adminSummary.recipientAddresses.length} · Notification templates:{" "}
                {adminSummary.notificationTemplates.length} · Fixture run available: {adminSummary.fixtureRunAvailable ? "yes" : "no"}
              </p>
              <h3 className="mt-3 font-semibold">Roles</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {adminSummary.roles.map((r) => (
                  <li key={r.role}>
                    {r.role} — {r.consoleAccess ? "console access" : "no console access"}
                    {r.capabilities.length > 0 ? `: ${r.capabilities.join(", ")}` : ""}
                  </li>
                ))}
              </ul>
              <ShowRaw data={admin} />
            </div>
          )}
        </section>
      )}
    </main>
  );
}
