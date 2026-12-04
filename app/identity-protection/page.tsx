/**
 * Identity Protection — Master Prompt Part IV Module 10, I.9.
 *
 * Opens from the identity_theft flag on the consumer's own
 * onboarding session (?session=). The profile comes from that
 * session — the session contact and goal, the same mapping the
 * onboarding auto-open uses (lib/onboarding/identity-mode.ts) —
 * and the consumer's name is shown on the page. There is no
 * hardcoded profile here: with no session, no mode opens at all.
 *
 * The mode is restored on mount (GET /api/freeze/mode), and opening
 * is idempotent server-side, so a refresh never loses or resets
 * ticked elements. Each § 1681c-2 element needs its evidence
 * reference recorded before it counts as in hand; a checkbox alone
 * never flips eligibility.
 */
"use client";

import { useEffect, useState } from "react";
import type { FreezeConsumerProfile } from "@/lib/freeze/types";
import { NON_JSON_ERROR_MESSAGE, readJsonResponse } from "@/lib/http/safe-json";
import { resolveOnboardingSessionId, storeOnboardingSessionId } from "@/lib/command-center/session";

interface SessionContact {
  mailingFirstName: string | null;
  mailingLastName: string | null;
  mailingStreet: string | null;
  mailingCity: string | null;
  mailingState: string | null;
  mailingZip: string | null;
  dateOfBirth: string | null;
  email: string | null;
  phone: string | null;
  /** The session endpoint returns the last four masked; never sent back. */
  ssnLastFour: string | null;
}

interface SessionSummary {
  sessionId: string;
  consumerId: string;
  profile: { goal_category: string };
  flags: { identity_theft: boolean };
  contact: SessionContact;
}

interface Mode {
  id: string;
  status: string;
  openedAt: string;
  confirmationQuestions: string[];
  actionPlan: { step: string; documentationRequired: string }[];
  elements: Record<string, boolean>;
  elementEvidence?: Record<string, string | null>;
  blockRequestEligible: boolean;
}

const ELEMENT_LABELS: Record<string, string> = {
  proofOfIdentity: "Proof of identity",
  identityTheftReport: "Identity theft report",
  identificationOfInformation: "Identification of the information to be blocked",
  consumerStatement: "Your statement that the information does not relate to any transaction by you",
};

/** What evidence puts each element in hand (shown beside the checkbox). */
const ELEMENT_EVIDENCE_HINTS: Record<string, string> = {
  proofOfIdentity: "Evidence: the proof-of-identity document you will send (e.g. driver's licence).",
  identityTheftReport: "Evidence: your FTC Identity Theft Report number.",
  identificationOfInformation: "Evidence: the account or information identified to be blocked.",
  consumerStatement: "Evidence: your signed statement that the information does not relate to any transaction by you.",
};

function evidenceFromMode(mode: Mode): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(ELEMENT_LABELS)) {
    out[key] = mode.elementEvidence?.[key] ?? "";
  }
  return out;
}

/**
 * Build the freeze profile from the onboarding session, mirroring
 * lib/onboarding/identity-mode.ts. The SSN last four is never sent:
 * the session endpoint returns it masked, and a masked value is not
 * four digits — the mode open does not need it.
 */
function freezeProfileFromSession(session: SessionSummary): FreezeConsumerProfile {
  const contact = session.contact;
  const address = [contact.mailingStreet, [contact.mailingCity, contact.mailingState].filter(Boolean).join(" "), contact.mailingZip]
    .filter(Boolean)
    .join(", ");
  return {
    consumerId: session.consumerId,
    legalFirstName: contact.mailingFirstName ?? "",
    legalLastName: contact.mailingLastName ?? "",
    previousNames: [],
    currentAddress: address,
    previousAddresses: [],
    dateOfBirth: contact.dateOfBirth ?? "",
    email: contact.email ?? "",
    telephone: contact.phone ?? "",
    stateOfResidence: contact.mailingState ?? "",
    ssnLastFour: null,
    identityTheftOccurred: true,
    // The session carries no FTC-report flag; the element's evidence
    // is recorded on this page, never assumed from the profile.
    ftcIdentityTheftReport: false,
    policeReport: false,
    selectedAgencyIds: [],
    reusedFields: [],
    pendingApplication: ["home", "auto", "rental", "business_funding"].includes(session.profile.goal_category),
    timingNoticeAcknowledged: false,
    goalCategory: session.profile.goal_category,
    prepareAuthorized: false,
    submitAuthorized: false,
    prepareAuthorizationId: null,
    submitAuthorizationId: null,
  };
}

/** The recovery plan, in order. Each step names the law behind it. */
const RECOVERY_STEPS: { title: string; body: string; law: string; action?: { label: string; href: string; external?: boolean } }[] = [
  {
    title: "Report it to the FTC",
    body: "File at IdentityTheft.gov. It takes about 15 minutes and produces your FTC Identity Theft Report — the document the bureaus and creditors ask for in every step below. Save the PDF and note the report number.",
    law: "15 U.S.C. § 1681a(q)(4) · 16 C.F.R. § 603.3",
    action: { label: "Open IdentityTheft.gov", href: "https://www.identitytheft.gov", external: true },
  },
  {
    title: "Place a fraud alert",
    body: "Call or go online to one bureau — it must tell the other two. An initial alert lasts 1 year; with your FTC report you can place an extended alert that lasts 7 years. Lenders must verify it's really you before opening credit.",
    law: "15 U.S.C. § 1681c-1(a)–(b)",
  },
  {
    title: "Freeze your credit",
    body: "A freeze stops new accounts from being opened in your name. It's free, placed within 1 business day by phone or online, and lifted within 1 hour when you need it. Freeze Center covers the three bureaus and the specialty agencies.",
    law: "15 U.S.C. § 1681c-1(i)",
    action: { label: "Open Freeze Center", href: "/freeze" },
  },
  {
    title: "Block the accounts that aren't yours",
    body: "Send each bureau proof of identity, your FTC report, the accounts to block, and your statement that they aren't yours. The bureau must block them within 4 business days. Track all four pieces below — the block request is ready once each one is in hand.",
    law: "15 U.S.C. § 1681c-2(a)",
  },
  {
    title: "Get the fraud records from each business",
    body: "Any business that opened an account with your identity must send you the application and transaction records within 30 days of your written request with proof of identity and your FTC report. Those records show exactly what was used.",
    law: "15 U.S.C. § 1681g(e)",
  },
  {
    title: "Tell each creditor to stop reporting it",
    body: "Send your FTC report to the address the creditor lists for identity theft. Once they have it, they may not report the fraudulent account to any bureau again.",
    law: "15 U.S.C. § 1681s-2(a)(6)",
  },
  {
    title: "Keep a record of everything",
    body: "Log every call, letter and report number with the date. Some creditors also ask for a police report — file one locally if they do. Your Documents page keeps copies of everything you upload.",
    law: "Your paper trail is your evidence",
    action: { label: "Open Documents", href: "/documents" },
  },
];

const WARNING_SIGNS = [
  "An account on your report you never opened",
  "A hard inquiry from a lender you never applied to",
  "An address, name or employer on your report that was never yours",
  "Collection letters or calls about debts you don't recognize",
  "Bills, cards or tax notices in your name you didn't expect",
];

export default function IdentityProtectionPage() {
  const [sessionState, setSessionState] = useState<"loading" | "no-session" | "error" | "loaded">("loading");
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [evidenceDrafts, setEvidenceDrafts] = useState<Record<string, string>>({});
  const [opening, setOpening] = useState(false);
  const [message, setMessage] = useState("");
  const [qualifying, setQualifying] = useState(false);
  const [answeredNo, setAnsweredNo] = useState(false);

  // Load the onboarding session — the ?session= param when the
  // link carries it, otherwise the tab's stored session. The page
  // used to resolve from the URL alone, so arriving through the
  // header nav lost the session and the profile was always empty.
  // No session, no profile, no mode.
  useEffect(() => {
    const id = resolveOnboardingSessionId(window.location.search);
    if (!id) {
      setSessionState("no-session");
      return;
    }
    storeOnboardingSessionId(id);
    fetch(`/api/onboarding/session?id=${encodeURIComponent(id)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`Session ${res.status}`);
        const data = await readJsonResponse(res);
        if (!data) throw new Error(NON_JSON_ERROR_MESSAGE);
        return data as SessionSummary;
      })
      .then((data) => {
        setSession(data);
        setSessionState("loaded");
      })
      .catch(() => setSessionState("error"));
  }, []);

  // Restore an already-open mode on mount, so a refresh never loses it.
  useEffect(() => {
    if (!session) return;
    fetch(`/api/freeze/mode?consumerId=${encodeURIComponent(session.consumerId)}&sessionId=${encodeURIComponent(session.sessionId)}`)
      .then((res) => readJsonResponse(res))
      .then((data) => {
        if (data?.mode) {
          setMode(data.mode as Mode);
          setEvidenceDrafts(evidenceFromMode(data.mode as Mode));
        }
      })
      .catch(() => {});
  }, [session]);

  const displayName =
    session && (session.contact.mailingFirstName || session.contact.mailingLastName)
      ? [session.contact.mailingFirstName, session.contact.mailingLastName].filter(Boolean).join(" ")
      : "Name not on file yet";
  const flagSet = session?.flags.identity_theft === true;
  const canOpen = sessionState === "loaded" && flagSet && !opening;

  // Screening answer from this page (same field as onboarding).
  async function answerScreening(answer: "yes" | "no") {
    if (!session || qualifying) return;
    setQualifying(true);
    setMessage("");
    try {
      const res = await fetch("/api/onboarding/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.sessionId, identityTheft: answer }),
      });
      const data = await readJsonResponse(res);
      if (!res.ok) throw new Error(data?.error ?? "Your answer did not save.");
      setSession({ ...session, flags: { ...session.flags, identity_theft: data?.flags?.identity_theft === true } });
      setAnsweredNo(answer === "no");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Your answer did not save. Try again.");
    } finally {
      setQualifying(false);
    }
  }

  async function openMode() {
    if (!session || opening) return;
    setOpening(true);
    try {
      const res = await fetch("/api/freeze/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: session.sessionId,
          consumerId: session.consumerId,
          identityTheft: session.flags.identity_theft,
          profile: freezeProfileFromSession(session),
        }),
      });
      const data = await readJsonResponse(res);
      if (data?.mode) {
        setMode(data.mode as Mode);
        setEvidenceDrafts(evidenceFromMode(data.mode as Mode));
        setMessage("Identity Protection Mode is open. The identity-theft questions were added to the confirmation checklist.");
      } else {
        setMessage(data?.note ?? "Mode did not open.");
      }
    } catch {
      setMessage("Mode did not open. Try again.");
    } finally {
      setOpening(false);
    }
  }

  async function patchMode(key: string, value: boolean | null, evidence: string | null) {
    if (!mode || !session) return;
    try {
      const res = await fetch("/api/freeze/mode", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: session.sessionId,
          consumerId: session.consumerId,
          modeId: mode.id,
          elements: value === null ? {} : { [key]: value },
          evidence: { [key]: evidence },
        }),
      });
      const data = await readJsonResponse(res);
      if (data?.mode) {
        setMode(data.mode as Mode);
        setEvidenceDrafts(evidenceFromMode(data.mode as Mode));
        setMessage(
          data.note ??
            (data.mode.blockRequestEligible
              ? "All four § 1681c-2 elements are now in hand. A block request may be drafted."
              : "Element updated. A block request is not drafted until all four § 1681c-2 elements are in hand."),
        );
      } else {
        setMessage(data?.error ?? "Element update failed.");
      }
    } catch {
      setMessage("Element update failed. Try again.");
    }
  }

  async function toggleElement(key: string, value: boolean) {
    await patchMode(key, value, evidenceDrafts[key] ?? null);
  }

  async function saveEvidence(key: string) {
    if (!mode) return;
    const draft = evidenceDrafts[key] ?? "";
    if ((mode.elementEvidence?.[key] ?? "") === draft) return;
    await patchMode(key, null, draft.trim() === "" ? null : draft);
  }

  return (
    <main id="main-content" className="mx-auto max-w-4xl px-6 py-12">
      <h1 className="sr-only">Identity Protection</h1>

      {sessionState === "loading" && <p className="text-sm text-chrome">Loading your account…</p>}

      {(sessionState === "no-session" || sessionState === "error") && (
        <section className="rounded-[28px] glass-panel p-6">
          <h2 className="text-2xl font-semibold tracking-tight">Identity Protection is part of your account</h2>
          <p className="mt-2 text-chrome">
            It opens for members who tell us their identity was used without permission. Start your free
            scan and answer one question during setup — if it applies, your recovery plan is waiting here.
          </p>
          <p className="mt-2 text-sm text-chrome">Open this from your onboarding session — no profile is loaded here.</p>
          <a href="/onboarding" className="mt-4 inline-block rounded-[28px] glass-btn-primary px-5 py-3 font-semibold text-white">
            Start your free credit review
          </a>
        </section>
      )}

      {sessionState === "loaded" && !flagSet && (
        <section className="rounded-[28px] glass-panel p-6">
          <h2 className="text-2xl font-semibold tracking-tight">Is someone using your identity?</h2>
          <p className="mt-1 text-sm text-chrome">Identity theft hasn&apos;t been flagged on this onboarding session yet.</p>
          <p className="mt-2 text-chrome">
            Identity Protection is for identity theft. If any of these are true for you, answer yes:
          </p>
          <ul className="mt-4 space-y-2">
            {WARNING_SIGNS.map((sign) => (
              <li key={sign} className="flex gap-3 text-sm">
                <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-neon" />
                {sign}
              </li>
            ))}
          </ul>
          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={qualifying}
              onClick={() => answerScreening("yes")}
              className="rounded-[28px] glass-btn-primary px-5 py-3 font-semibold text-white disabled:opacity-50"
            >
              Yes, this happened to me
            </button>
            <button
              type="button"
              disabled={qualifying}
              onClick={() => answerScreening("no")}
              className="rounded-[28px] glass-panel px-5 py-3 font-semibold disabled:opacity-50"
            >
              No, none of these
            </button>
          </div>
          {answeredNo && (
            <p className="mt-4 text-sm text-chrome">
              Good — you don&apos;t need Identity Protection. A free credit freeze still keeps new accounts
              from being opened in your name:{" "}
              <a className="underline" href="/freeze">Freeze Center</a>.
            </p>
          )}
        </section>
      )}

      {message && <p role="status" className="mt-4 rounded-[28px] glass-panel p-4 text-sm">{message}</p>}

      {sessionState === "loaded" && flagSet && (
        <>
          <section>
            <p className="text-sm text-chrome">
              For: <strong className="text-graphite">{displayName}</strong>
            </p>
            <h2 className="mt-1 text-3xl font-semibold tracking-tight">Your identity recovery plan</h2>
            <p className="mt-2 max-w-[68ch] text-chrome">
              Work through these in order. The first three take under an hour and stop new damage; the
              rest remove what&apos;s already on your report.
            </p>
            <ol className="mt-6 space-y-4">
              {RECOVERY_STEPS.map((step, i) => (
                <li key={step.title} className="rounded-[24px] glass-panel p-5">
                  <div className="flex gap-4">
                    <span
                      aria-hidden="true"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
                      style={{ background: "#15161b", color: "#f3f3f6" }}
                    >
                      {i + 1}
                    </span>
                    <div>
                      <h3 className="text-lg font-semibold">{step.title}</h3>
                      <p className="mt-1 max-w-[68ch] text-sm leading-relaxed text-chrome">{step.body}</p>
                      <p className="mt-2 text-xs font-medium text-neon">{step.law}</p>
                      {step.action && (
                        <a
                          href={step.action.href}
                          {...(step.action.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                          className="mt-3 inline-block rounded-[20px] glass-panel px-4 py-2 text-sm font-semibold"
                        >
                          {step.action.label}
                        </a>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section className="mt-10 rounded-[28px] glass-panel p-6">
            <h2 className="text-2xl font-semibold tracking-tight">Track your block request</h2>
            <p className="mt-2 max-w-[68ch] text-sm text-chrome">
              Open your tracker to record the four pieces a block request needs. Each piece counts once its
              evidence is recorded — for example, your FTC report number.
            </p>
            <button
              className="mt-4 rounded-[28px] glass-btn-primary px-5 py-3 font-semibold text-white disabled:opacity-50"
              onClick={openMode}
              disabled={!canOpen}
            >
              {opening ? "Opening…" : mode ? "Tracker open" : "Open my tracker"}
            </button>

            {mode && (
              <div className="mt-6 space-y-6">
                <div>
                  <h3 className="text-lg font-semibold">The four pieces (§ 1681c-2)</h3>
                  <p className="mt-1 text-sm text-chrome">
                    {mode.blockRequestEligible
                      ? "All four are in hand — your block request can be drafted."
                      : "Record the evidence for each piece, then tick it. The block request is drafted once all four are in hand."}
                  </p>
                  <p className="mt-1 text-sm text-chrome">
                    Ticking a box without the document is a false record — record the evidence first.
                  </p>
                  <div className="mt-4 space-y-4">
                    {Object.entries(mode.elements).map(([key, value]) => {
                      const draft = evidenceDrafts[key] ?? "";
                      const needsEvidence = !value && draft.trim() === "";
                      return (
                        <div key={key} className="rounded-[20px] border border-graphite/10 p-4">
                          <label className="flex items-center gap-3 text-sm font-medium">
                            <input
                              type="checkbox"
                              checked={value}
                              disabled={needsEvidence}
                              title={needsEvidence ? "Record the evidence reference first" : undefined}
                              onChange={(e) => toggleElement(key, e.target.checked)}
                            />
                            I confirm I have: {ELEMENT_LABELS[key] ?? key}
                          </label>
                          <p className="mt-1 pl-7 text-xs text-chrome">{ELEMENT_EVIDENCE_HINTS[key] ?? ""}</p>
                          <input
                            type="text"
                            className="mt-2 w-full rounded-[16px] glass-input px-3 py-2 text-sm"
                            value={draft}
                            placeholder="Evidence reference — e.g. FTC report number"
                            aria-label={`Evidence for ${ELEMENT_LABELS[key] ?? key}`}
                            onChange={(e) => setEvidenceDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                            onBlur={() => saveEvidence(key)}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                {mode.actionPlan.length > 0 && (
                  <div>
                    <h3 className="text-lg font-semibold">Documents each step needs</h3>
                    <ul className="mt-2 space-y-2 text-sm">
                      {mode.actionPlan.map((step, i) => (
                        <li key={i}>
                          <strong>{step.step}</strong>
                          <span className="block text-chrome">{step.documentationRequired}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {mode.confirmationQuestions.length > 0 && (
                  <div>
                    <h3 className="text-lg font-semibold">Questions we&apos;ll confirm with you</h3>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                      {mode.confirmationQuestions.map((q) => (
                        <li key={q}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}
