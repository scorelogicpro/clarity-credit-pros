/**
 * Freeze Center — the customer flow for freezing the secondary bureaus.
 *
 * Five things, in order:
 *   1. Your information — the Module 3 intake, starting EMPTY. Nothing
 *      is prefilled, no mock profile, no canned consumer. The customer
 *      types their own name, address, date of birth, SSN last four
 *      (four digits only — a full SSN is refused, never stored), phone,
 *      email, and state, and authorizes preparing the correspondence
 *      explicitly.
 *   2. Make your freeze letters — pick which of the 15 specialty
 *      agencies to freeze (the three nationwide bureaus are NOT part
 *      of this flow), supply each agency's freeze address or portal
 *      from that agency's own website, and generate the letters
 *      (template A) from the information just entered. Nothing is sent
 *      for the customer: each letter prints, and the customer mails it.
 *   3. Reply to the agency — for an agency already written to, say
 *      what the agency said back and get the letter that answers it:
 *      identity verification (B), more documents (C), a denial (F),
 *      or a confirmation number with no written confirmation (G).
 *   4. Lift or remove a freeze — for a freeze already placed, ask
 *      how to temporarily lift it (I) or ask for it to be
 *      permanently removed (J). The letter asks; the lift or removal
 *      itself happens through the agency.
 *   5. Letters the agency sent you — upload a response letter the
 *      agency sent, tied to the right agency, with its storage status
 *      shown honestly. Remove or replace an upload from here.
 *
 * No dashboard, no directory, no filters, no relationship map on this
 * page — those are staff views, and they made the freeze look done
 * before the customer had typed anything. The underlying APIs and
 * lib/freeze modules are untouched; only this customer page changed.
 * Agency freeze procedures are UNVERIFIED — the letter is addressed
 * to a destination the customer supplies from the agency's own
 * website and is labelled consumer-provided.
 *
 * Template names shown here are copied from TEMPLATE_NAMES in
 * lib/freeze/requests.ts — the test suite asserts the two agree, so
 * a rename in either must change both. The full per-template
 * workflow mapping is TEMPLATE_WORKFLOW_TRIGGERS in that file.
 *
 * Session binding (wave 3, audit B1/B2/B3/B6/B7): on first visit
 * this page mints an onboarding session in the background
 * (POST /api/onboarding/session, the same path the home page uses)
 * and binds every freeze record to it — the freeze consumer id is
 * the session's consumerId, and the session id travels with every
 * freeze request. The customer never sees the onboarding wizard;
 * the session only anchors their freeze records to something they
 * own. The session id is kept in sessionStorage for the tab. If
 * the session cannot be started, the page says so in plain words
 * and does not proceed with unbound records. There is no fallback
 * to a per-visit random id: records made under one can never be
 * bound to a session afterwards.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { emptyFreezeProfile, missingFreezeProfileFields } from "@/lib/freeze/profile-form";
import { resolveOnboardingSessionId, storeOnboardingSessionId } from "@/lib/command-center/session";
import { StepRender } from "@/lib/onboarding/renders";
import { NON_JSON_ERROR_MESSAGE, readJsonResponse } from "@/lib/http/safe-json";
import type { FreezeConsumerProfile } from "@/lib/freeze/types";

/** The freeze-timing notice (I.9). Text is the same as
 *  `freezeTimingNotice` in lib/freeze/engine.ts — the test suite
 *  asserts the two agree, so a change to either must change both. */
const TIMING_NOTICE =
  "Before you place a freeze, know this: a freeze restricts new access to that agency's file, so a lender, landlord, or other party that needs to check that file will not be able to while the freeze is in place. A temporary lift is a separate action with its own procedure and timing — it is not instant and it is not automatic. Track B freezes are placed at each specialty agency individually; freezing one does not freeze the others. A freeze is never placed, lifted, or removed to manage a dispute outcome.";

interface SpecialtyAgencyOption {
  id: string;
  legalName: string;
  /** The agency's freeze mailing address from the Module 1 database,
   *  when it is verified from an official source (null otherwise). */
  verifiedAddress: string | null;
  /** The official source the address was verified from. */
  verifiedAddressSource: string | null;
  /** Freeze portal / official freeze-options page (2026-11-22). */
  freezeLink: { url: string; label: string; kind: "portal" | "options" } | null;
  phone: string | null;
  /** Verified fax, or null ("Not verified"). */
  fax: string | null;
  note: string | null;
  /** False: the agency takes no freeze letters (or none is confirmed). */
  acceptsLetters: boolean;
}

/** One field the customer already gave during setup, as the prefill
 *  plan lists it (sensitive values arrive masked). */
interface SharedInfoField {
  module3Name: string;
  label: string;
  preview: string | null;
}

interface DraftedLetter {
  agencyId: string;
  agencyName: string;
  requestId: string;
  destination: string;
  /** Template letter (A–L) this draft is. */
  template: "A" | "B" | "C" | "D" | "E" | "F" | "G" | "I" | "J";
}

interface FailedLetter {
  agencyId: string;
  agencyName: string;
  reason: string;
}

interface UploadedCorrespondence {
  id: string;
  agencyId: string;
  fileName: string | null;
  s3Key: string | null;
  description: string;
  receivedAt: string;
}

/** One Module 6 identity-document checklist item (C1): the
 *  documents the letters may claim enclosed — only the ones the
 *  consumer confirms here. */
interface ChecklistItem {
  document: string;
  requiredFor: string;
  ready: boolean;
}

/** One recorded disclosure request (C4, Module 5). */
interface DisclosureRecord {
  id: string;
  agencyId: string;
  status: string;
  requestedAt: string;
}

/** One stored follow-up reminder for a mailed letter (C6, Module 8). */
interface FollowupItem {
  id: string;
  day: number;
  dueAt: string;
  action: string;
  done: boolean;
  outcome: string | null;
}

/** What the agency said back, as the consumer reported it
 *  (audit §4 caveat, wave 4 item 14) — and the reply letter each
 *  report calls for. The state is recorded, not just UI state. */
const RESPONSE_STATE_OPTIONS: {
  state: "needs-more-identification" | "additional-documentation-required" | "denied" | "confirmation-number-issued";
  template: "B" | "C" | "F" | "G";
  label: string;
}[] = [
  { state: "needs-more-identification", template: "B", label: "Asked for identity verification" },
  { state: "additional-documentation-required", template: "C", label: "Asked for more documents" },
  { state: "denied", template: "F", label: "Denied my freeze" },
  { state: "confirmation-number-issued", template: "G", label: "Gave me a confirmation number" },
];

/** Evidence kinds that can prove a freeze was implemented (C5,
 *  Module 9). A mailing receipt, an unverified email, or an
 *  inference can never confirm a freeze, so they are not offered. */
const CONFIRMING_EVIDENCE_KINDS: { kind: string; label: string }[] = [
  { kind: "official_written_confirmation", label: "Official written confirmation (letter from the agency)" },
  { kind: "official_portal_confirmation", label: "Official portal confirmation (the agency's own portal)" },
  { kind: "authenticated_agency_communication", label: "Authenticated agency communication" },
  { kind: "agency_documentation", label: "Agency documentation identifying the implemented freeze" },
];

/** Display names for the templates this page can generate — copied
 *  from TEMPLATE_NAMES in lib/freeze/requests.ts (see the header
 *  comment). The page never imports that module: it pulls server
 *  code into the client bundle. */
const TEMPLATE_DISPLAY_NAMES: Record<DraftedLetter["template"], string> = {
  A: "Initial Security Freeze Request",
  B: "Identity Verification Response",
  C: "Additional Documentation Submission",
  D: "Failure to Acknowledge Request",
  E: "Delayed Processing Follow-Up",
  F: "Improper Freeze Denial",
  G: "Request for Written Confirmation",
  I: "Request for Temporary Lift Instructions",
  J: "Request for Permanent Freeze Removal",
};

/** What the agency said back, and the letter that answers it
 *  (P2-3: denial → F, identity verification → B, more documents →
 *  C, confirmation number → G). Only for an agency with a drafted
 *  letter — the reply reuses that letter's destination. D/E are not
 *  offered here: their trigger is a reminder day expiring, and the
 *  follow-up engine generates them. Wave 4 (item 14): each option
 *  is offered only for the recorded consumer-reported response
 *  state — the consumer records what the agency said first, and
 *  the recorded state is what the button acts on. */
const RESPONSE_OPTIONS: { template: "B" | "C" | "F" | "G"; label: string; when: string }[] = [
  { template: "B", label: "Asked for identity verification", when: "The agency asked you to prove who you are." },
  { template: "C", label: "Asked for more documents", when: "The agency asked for more documentation." },
  { template: "F", label: "Denied my freeze", when: "The agency said no to the freeze." },
  { template: "G", label: "Gave me a confirmation number", when: "The agency gave you a confirmation number but nothing in writing." },
];

/** Lift / removal letters (P2-3: lift/removal → I/J). The letter
 *  asks for instructions or for the removal — the lift or removal
 *  itself happens through the agency, not here. */
const LIFT_OPTIONS: {
  kind: "temporary" | "permanent";
  template: "I" | "J";
  label: string;
  ack: string;
}[] = [
  {
    kind: "temporary",
    template: "I",
    label: "Ask how to temporarily lift it",
    ack: "I understand a temporary lift is a separate action from the freeze — it is not instant, and the freeze is reinstated afterwards.",
  },
  {
    kind: "permanent",
    template: "J",
    label: "Ask for it to be permanently removed",
    ack: "I understand removing the freeze means my file will no longer be restricted, and a new freeze would need a new request.",
  },
];

/** What the correspondence route accepts: PDF and photos only, 25 MB
 *  maximum — the same limits as the rest of the app's uploads. */
const ACCEPTED_CORRESPONDENCE_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const MAX_CORRESPONDENCE_BYTES = 25 * 1024 * 1024;

const inputClass = "rounded-[28px] glass-input px-3 py-2 text-sm";

/** Shown at the SSN field when a longer value is pasted or typed:
 *  refused, never truncated into a last four. */
const SSN_LAST_FOUR_ONLY_ERROR =
  "Enter only the last four digits — a full Social Security number is never collected here.";

/** Map one plain-words item from `missingFreezeProfileFields` to
 *  the intake field it names, so the error can sit next to its
 *  input. Items with no field on this page (none today) map to null
 *  and stay in the top-of-page message only. */
function fieldKeyForMissingField(missing: string): string | null {
  if (missing === "legal first name") return "legalFirstName";
  if (missing === "legal last name") return "legalLastName";
  if (missing === "current address") return "currentAddress";
  if (missing.startsWith("date of birth")) return "dateOfBirth";
  if (missing.includes("Social Security") || missing.startsWith("SSN last four")) return "ssnLastFour";
  if (missing === "email address") return "email";
  if (missing === "telephone number") return "telephone";
  if (missing.startsWith("state of residence")) return "stateOfResidence";
  if (missing === "authorization to prepare freeze correspondence") return "prepareAuthorized";
  if (missing === "acknowledgment of the freeze-timing notice") return "timingNoticeAcknowledged";
  return null;
}

/** One labelled intake text input: a real `<label>` (id/htmlFor),
 *  the placeholder kept as a hint only, and a per-field error slot
 *  the input points at with aria-invalid + aria-describedby. */
function IntakeTextField(props: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  inputMode?: "numeric" | "tel" | "text";
  autoComplete?: string;
  placeholder?: string;
  maxLength?: number;
  hintId?: string;
  error?: string;
}) {
  const describedBy = [props.hintId, props.error ? `${props.id}-error` : undefined]
    .filter(Boolean)
    .join(" ");
  return (
    <label className="block text-sm" htmlFor={props.id}>
      {props.label}
      <input
        id={props.id}
        type={props.type ?? "text"}
        inputMode={props.inputMode}
        autoComplete={props.autoComplete}
        maxLength={props.maxLength}
        className={`${inputClass} mt-1 w-full`}
        placeholder={props.placeholder}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={describedBy || undefined}
      />
      {props.error && (
        <span id={`${props.id}-error`} className="mt-1 block text-sm text-red-400">
          {props.error}
        </span>
      )}
    </label>
  );
}

/** A stored-state value read from a response: the wave-5 value
 *  is "stored"; records written before the rename carry the
 *  legacy "s3" — both mean stored (M2). Local alias: the page
 *  never imports the server file-store module into the client
 *  bundle. */
function storedValue(value: unknown): "stored" | "session-only" {
  return value === "stored" || value === "s3" ? "stored" : "session-only";
}

/** Merge newly made letters into the drafted list without dropping
 *  earlier drafts (B8): re-running "Make freeze letters" replaces
 *  the same agency+template entry — that letter was just re-made —
 *  and keeps every other drafted letter, including reply/lift
 *  letters for other templates. Kept unexported: a Next.js page
 *  file may only export its default component, so the test suite
 *  pins this merge by source assertion (see
 *  tests/freeze-drafted-merge.test.ts), the way the repo pins other
 *  page code. */
const SAVED_LETTER_TEMPLATES = new Set(["A", "B", "C", "D", "E", "F", "G", "I", "J"]);

function mergeDraftedLetters(prev: DraftedLetter[], made: DraftedLetter[]): DraftedLetter[] {
  return [
    ...prev.filter((d) => !made.some((m) => m.agencyId === d.agencyId && m.template === d.template)),
    ...made,
  ];
}

/** Merge the "could not be made" list the same way: a retried
 *  agency's old failure goes away whether the retry succeeded (the
 *  agency is in `made`) or failed again (replaced by the new
 *  failure), and failures for agencies not retried stay put. */
function mergeFailedLetters(
  prev: FailedLetter[],
  made: DraftedLetter[],
  notMade: FailedLetter[],
): FailedLetter[] {
  return [
    ...prev.filter(
      (f) => !made.some((m) => m.agencyId === f.agencyId) && !notMade.some((n) => n.agencyId === f.agencyId),
    ),
    ...notMade,
  ];
}

export default function FreezePage() {
  // The background onboarding session that owns this visit's freeze
  // records (wave 3): the freeze consumer id is the session's
  // consumerId. Both ids are kept in sessionStorage for the tab.
  // Until the session exists, no freeze API call is made.
  const [sessionId, setSessionId] = useState("");
  const [consumerId, setConsumerId] = useState("");
  const [intake, setIntake] = useState<FreezeConsumerProfile>(() => emptyFreezeProfile(""));
  const [agencies, setAgencies] = useState<SpecialtyAgencyOption[]>([]);
  const [agenciesFailed, setAgenciesFailed] = useState(false);
  /** C23 — true while the agency list is still loading: the list
   *  area says so, and "Make freeze letters" stays disabled until
   *  the list resolves or fails. */
  const [agenciesLoading, setAgenciesLoading] = useState(true);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [destinations, setDestinations] = useState<Record<string, string>>({});
  /** Agencies whose verified address the customer chose to replace. */
  const [editingDestination, setEditingDestination] = useState<Record<string, boolean>>({});
  /** Name, address, DOB and SSN last four already given during setup
   *  (I.10 one intake): offered for one-tap reuse, never retyped. */
  const [sharedInfo, setSharedInfo] = useState<SharedInfoField[]>([]);
  const [sharedInfoState, setSharedInfoState] = useState<"none" | "offered" | "applied">("none");
  const [message, setMessageState] = useState("");
  /** True when the message above the intake is an error (role="alert"
   *  + focus) rather than a status update (role="status"). */
  const [messageIsError, setMessageIsError] = useState(false);
  /** Per-field errors from a failed completeness check, keyed by
   *  intake field — each is named next to its input. */
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const messageRef = useRef<HTMLParagraphElement>(null);
  /** One hidden file input per uploaded letter, for keyboard-operable
   *  Replace: the visible control is a real button that clicks it. */
  const replaceInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [drafted, setDrafted] = useState<DraftedLetter[]>([]);
  const [failed, setFailed] = useState<FailedLetter[]>([]);
  const [working, setWorking] = useState(false);
  const [uploads, setUploads] = useState<UploadedCorrespondence[]>([]);
  const [uploadsFailed, setUploadsFailed] = useState(false);
  /** C22 — the upload awaiting a remove confirmation: one click
   *  asks, the second confirms. Nothing is deleted on the first. */
  const [pendingRemoveId, setPendingRemoveId] = useState("");
  const [correspondenceAgency, setCorrespondenceAgency] = useState("");
  const [correspondenceDescription, setCorrespondenceDescription] = useState("");
  const [correspondenceFile, setCorrespondenceFile] = useState<File | null>(null);
  const [uploadingCorrespondence, setUploadingCorrespondence] = useState(false);
  const [liftAck, setLiftAck] = useState<Record<string, boolean>>({});
  /** C1 — the Module 6 identity-document checklist, and which of
   *  its documents the consumer confirmed they will enclose. Only
   *  confirmed documents are claimed in a letter. */
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [confirmedEnclosures, setConfirmedEnclosures] = useState<Record<string, boolean>>({});
  /** C3 — the Identity Protection Action Plan, when the
   *  identity-theft flag opened Identity Protection Mode. */
  const [identityMode, setIdentityMode] = useState<{ actionPlan: { step: string; documentationRequired: string }[] } | null>(null);
  /** C4 — disclosure requests recorded for this consumer. */
  const [disclosures, setDisclosures] = useState<DisclosureRecord[]>([]);
  const [requestingDisclosure, setRequestingDisclosure] = useState("");
  /** Item 14 — the recorded consumer-reported response state per agency. */
  const [recordedResponses, setRecordedResponses] = useState<Record<string, string>>({});
  const [responseChoice, setResponseChoice] = useState<Record<string, string>>({});
  const [recordingResponse, setRecordingResponse] = useState("");
  /** C5 — agencies with a FREEZE_CONFIRMED request, and the
   *  per-letter confirmation form state. */
  const [confirmedAgencies, setConfirmedAgencies] = useState<string[]>([]);
  const [confirmForm, setConfirmForm] = useState<
    Record<string, { effectiveDate: string; kind: string; confirmationNumber: string; source: string }>
  >({});
  const [confirmingRequest, setConfirmingRequest] = useState("");
  /** C6 — letters the consumer mailed, and their follow-up reminders. */
  const [mailedRequests, setMailedRequests] = useState<string[]>([]);
  const [followupsByRequest, setFollowupsByRequest] = useState<Record<string, FollowupItem[]>>({});
  const [mailingRequest, setMailingRequest] = useState("");
  const [completingFollowup, setCompletingFollowup] = useState("");

  /** Status message: announced politely, no focus move. */
  function setMessage(text: string) {
    setMessageIsError(false);
    setMessageState(text);
  }

  /** Error message: announced assertively, and focus moves to it. */
  function setErrorMessage(text: string) {
    setMessageIsError(true);
    setMessageState(text);
  }

  /** Update intake fields and clear the per-field error of any field
   *  the customer just edited. */
  function updateIntake(patch: Partial<FreezeConsumerProfile>) {
    setIntake((prev) => ({ ...prev, ...patch }));
    setFieldErrors((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(patch)) delete next[key];
      return next;
    });
  }

  /** Report a failed completeness check: the top-of-page message
   *  names every missing field, and each one is also named next to
   *  its input, with aria-invalid + aria-describedby there. */
  function reportMissingFields(missing: string[]) {
    const errors: Record<string, string> = {};
    for (const item of missing) {
      const key = fieldKeyForMissingField(item);
      if (key) errors[key] = item.charAt(0).toUpperCase() + item.slice(1);
    }
    setFieldErrors(errors);
    setErrorMessage(`Before letters can be made, fill in: ${missing.join("; ")}.`);
  }

  /** Start the background session that owns this visit's freeze
   *  records (wave 3): reuse the stored session for this tab when
   *  it still exists, otherwise mint a fresh onboarding session.
   *  The customer never sees the wizard — the session only anchors
   *  their freeze records. Returns the ids, or null when no session
   *  could be started; there is no fallback to an unbound id. */
  async function startFreezeSession(): Promise<{ sessionId: string; consumerId: string } | null> {
    try {
      // The customer's main session (the one onboarding opened) owns
      // their personal information and identity uploads: use it, so
      // nothing entered during setup is asked again here.
      const mainSessionId = resolveOnboardingSessionId(window.location.search);
      if (mainSessionId) {
        const mainRes = await fetch(`/api/onboarding/session?id=${encodeURIComponent(mainSessionId)}`);
        if (mainRes.ok) {
          const mainData = await readJsonResponse(mainRes);
          if (typeof mainData?.consumerId === "string" && mainData.consumerId.length > 0) {
            storeOnboardingSessionId(mainSessionId);
            sessionStorage.setItem("freeze-session-id", mainSessionId);
            sessionStorage.setItem("freeze-consumer-id", mainData.consumerId);
            return { sessionId: mainSessionId, consumerId: mainData.consumerId as string };
          }
        }
      }
      const storedSessionId = sessionStorage.getItem("freeze-session-id");
      const storedConsumerId = sessionStorage.getItem("freeze-consumer-id");
      if (storedSessionId && storedConsumerId) {
        const verifyRes = await fetch(`/api/onboarding/session?id=${encodeURIComponent(storedSessionId)}`);
        if (verifyRes.ok) {
          const verifyData = await readJsonResponse(verifyRes);
          if (verifyData?.consumerId === storedConsumerId) {
            return { sessionId: storedSessionId, consumerId: storedConsumerId };
          }
        }
        // A stored session that no longer exists (or belongs to
        // someone else) is dropped — mint a fresh one below.
        sessionStorage.removeItem("freeze-session-id");
        sessionStorage.removeItem("freeze-consumer-id");
      }
      const res = await fetch("/api/onboarding/session", { method: "POST" });
      if (!res.ok) return null;
      const data = await readJsonResponse(res);
      if (!data?.sessionId || !data?.consumerId) return null;
      const minted = { sessionId: data.sessionId as string, consumerId: data.consumerId as string };
      sessionStorage.setItem("freeze-session-id", minted.sessionId);
      sessionStorage.setItem("freeze-consumer-id", minted.consumerId);
      return minted;
    } catch {
      return null;
    }
  }

  useEffect(() => {
    let cancelled = false;
    void startFreezeSession().then((started) => {
      if (cancelled) return;
      if (!started) {
        setErrorMessage(
          "We could not start your freeze session, so your information and letters cannot be saved yet. Check your connection and reload the page to try again.",
        );
        return;
      }
      setSessionId(started.sessionId);
      setConsumerId(started.consumerId);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (sessionId) void loadAgencies();
  }, [sessionId]);

  useEffect(() => {
    if (consumerId && sessionId) void loadSharedInfo();
  }, [consumerId, sessionId]);

  // Saved letters (2026-11-22): letters are stored on the server, so
  // reopening the Freeze Center — another tab, a new device after
  // signing in — lists every letter already made for this customer.
  const [savedLettersLoaded, setSavedLettersLoaded] = useState(false);
  useEffect(() => {
    if (!consumerId || !sessionId || agencies.length === 0 || savedLettersLoaded) return;
    setSavedLettersLoaded(true);
    void (async () => {
      try {
        const res = await fetch(
          `/api/freeze/requests?consumerId=${encodeURIComponent(consumerId)}&sessionId=${encodeURIComponent(sessionId)}`,
        );
        const data = (await readJsonResponse(res)) as { requests?: Array<{ id: string; agencyId: string; template: string; destination?: string; createdAt?: string }> } | null;
        const saved = (data?.requests ?? [])
          .filter((r) => SAVED_LETTER_TEMPLATES.has(r.template))
          .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""))
          .map((r): DraftedLetter => ({
            agencyId: r.agencyId,
            agencyName: agencies.find((a) => a.id === r.agencyId)?.legalName ?? r.agencyId,
            requestId: r.id,
            destination: r.destination ?? "",
            template: r.template as DraftedLetter["template"],
          }));
        if (saved.length > 0) setDrafted((prev) => mergeDraftedLetters(saved, prev));
      } catch {
        // The list still fills as new letters are made.
      }
    })();
  }, [consumerId, sessionId, agencies, savedLettersLoaded]);

  useEffect(() => {
    if (consumerId) {
      void loadCorrespondence();
      void loadChecklist();
      void loadIdentityMode();
      void loadDisclosures();
      void loadRequestsState();
      void loadRecordedResponses();
    }
  }, [consumerId]);

  /** When the message is an error, move focus to it so a keyboard
   *  or screen-reader user hears the failure where they are. */
  useEffect(() => {
    if (messageIsError && message) messageRef.current?.focus();
  }, [message, messageIsError]);

  async function loadAgencies() {
    if (!sessionId) return;
    setAgenciesFailed(false);
    setAgenciesLoading(true);
    try {
      const res = await fetch(`/api/freeze/agencies?sessionId=${encodeURIComponent(sessionId)}`);
      const data = await readJsonResponse(res);
      if (!data) throw new Error(NON_JSON_ERROR_MESSAGE);
      const specialty = (data.agencies ?? []).filter(
        (a: { kind: string; id: string; legalName: string }) => a.kind === "specialty",
      );
      setAgencies(
        specialty.map(
          (a: {
            id: string;
            legalName: string;
            freezeLink?: { url: string; label: string; kind: "portal" | "options" } | null;
            consumerNote?: string | null;
            acceptsFreezeLetters?: boolean;
            contact?: {
              freezeMailingAddress?: { value?: string | null; verified?: boolean; source?: string | null };
              verifiedTelephone?: { value?: string | null; verified?: boolean };
              verifiedFax?: { value?: string | null; verified?: boolean };
            };
          }) => {
            const mail = a.contact?.freezeMailingAddress;
            const verified = mail?.verified === true && typeof mail.value === "string" && mail.value.trim().length > 0;
            const phone = a.contact?.verifiedTelephone;
            const fax = a.contact?.verifiedFax;
            return {
              id: a.id,
              legalName: a.legalName,
              verifiedAddress: verified ? (mail!.value as string).trim() : null,
              verifiedAddressSource: verified ? (mail?.source ?? null) : null,
              freezeLink: a.freezeLink && /^https:\/\//.test(a.freezeLink.url) ? a.freezeLink : null,
              phone: phone?.verified && phone.value ? phone.value : null,
              fax: fax?.verified && fax.value ? fax.value : null,
              note: a.consumerNote ?? null,
              acceptsLetters: a.acceptsFreezeLetters !== false,
            };
          },
        ),
      );
      if (specialty.length === 0) setAgenciesFailed(true);
    } catch {
      setAgenciesFailed(true);
      setErrorMessage("Could not load the list of secondary bureaus. Check your connection and try again.");
    } finally {
      setAgenciesLoading(false);
    }
  }

  /** C21 — "Print letter" prints: once the printable letter
   *  loads in the new window, the browser print dialog opens.
   *  If the window cannot open or print, the message says so. */
  async function printLetter(requestId: string) {
    try {
      const res = await fetch(
        `/api/freeze/requests/${requestId}/html?consumerId=${consumerId}&sessionId=${encodeURIComponent(sessionId)}`,
      );
      const data = await readJsonResponse(res);
      if (!data) {
        setErrorMessage("The printable letter could not be loaded. Try again.");
        return;
      }
      if (data.html) {
        const win = window.open("", "_blank");
        if (win) {
          win.document.write(data.html);
          win.document.close();
          win.focus();
          win.print();
        } else {
          setErrorMessage("The browser blocked the print window.");
        }
      } else {
        setErrorMessage(data.error ?? "Could not load the printable letter.");
      }
    } catch {
      setErrorMessage("The printable letter could not be loaded. Try again.");
    }
  }

  function fileToBase64(file: File): Promise<string | null> {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const comma = result.indexOf(",");
        resolve(comma >= 0 ? result.slice(comma + 1) : null);
      };
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
  }

  /** Removed uploads stay in the store as an audit trail with a null
   *  file name — they are hidden here, never shown as uploads. */
  function visibleUploads(list: UploadedCorrespondence[]): UploadedCorrespondence[] {
    return list.filter((u) => u.fileName !== null);
  }

  async function loadCorrespondence() {
    if (!sessionId) return;
    setUploadsFailed(false);
    try {
      const res = await fetch(
        `/api/freeze/correspondence?consumerId=${encodeURIComponent(consumerId)}&sessionId=${encodeURIComponent(sessionId)}`,
      );
      const data = await readJsonResponse(res);
      if (!data) throw new Error(NON_JSON_ERROR_MESSAGE);
      setUploads(visibleUploads((data.correspondence ?? []) as UploadedCorrespondence[]));
    } catch {
      setUploadsFailed(true);
    }
  }

  /** C1/C16 — load the Module 6 identity-document checklist so
   *  the page shows it (not just builds it on save). The checklist
   *  is generated by an explicit POST: the deliverables GET is
   *  read-only and never builds anything. */
  async function loadChecklist() {
    if (!sessionId) return;
    try {
      const res = await fetch("/api/freeze/deliverables", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, consumerId }),
      });
      const data = await readJsonResponse(res);
      if (data?.identityChecklist?.items) {
        setChecklist(data.identityChecklist.items as ChecklistItem[]);
      }
    } catch {
      // The checklist is an addition to the letters, not a gate:
      // when it cannot load, letters still claim no enclosures.
    }
  }

  /** C3 — load an already-open Identity Protection Mode, if the
   *  identity-theft flag opened one on an earlier save. */
  async function loadIdentityMode() {
    if (!sessionId) return;
    try {
      const res = await fetch(
        `/api/freeze/mode?consumerId=${encodeURIComponent(consumerId)}&sessionId=${encodeURIComponent(sessionId)}`,
      );
      const data = await readJsonResponse(res);
      if (data?.mode) setIdentityMode(data.mode as { actionPlan: { step: string; documentationRequired: string }[] });
    } catch {
      // No mode yet — the flag opens one on the next save.
    }
  }

  /** C4 — load the consumer's recorded disclosure requests. */
  async function loadDisclosures() {
    if (!sessionId) return;
    try {
      const res = await fetch(
        `/api/freeze/disclosures?consumerId=${encodeURIComponent(consumerId)}&sessionId=${encodeURIComponent(sessionId)}`,
      );
      const data = await readJsonResponse(res);
      if (Array.isArray(data?.disclosures)) setDisclosures(data.disclosures as DisclosureRecord[]);
    } catch {
      // Disclosure requests are optional; a failed load hides the list, not the offer.
    }
  }

  /** C5/C12 — load the consumer's requests: which agencies have a
   *  FREEZE_CONFIRMED request (lift letters need one), and which
   *  requests were already recorded as mailed (C6). */
  async function loadRequestsState() {
    if (!sessionId) return;
    try {
      const res = await fetch(
        `/api/freeze/requests?consumerId=${encodeURIComponent(consumerId)}&sessionId=${encodeURIComponent(sessionId)}`,
      );
      const data = await readJsonResponse(res);
      const requests = (data?.requests ?? []) as { id: string; agencyId: string; status: string }[];
      setConfirmedAgencies(
        requests.filter((r) => r.status === "FREEZE_CONFIRMED").map((r) => r.agencyId),
      );
      setMailedRequests(requests.filter((r) => r.status === "SUBMITTED").map((r) => r.id));
      for (const request of requests.filter((r) => r.status === "SUBMITTED")) {
        void loadFollowups(request.id);
      }
    } catch {
      // Confirmation and lift gating fall back to the
      // per-letter state recorded in this visit.
    }
  }

  /** Item 14 — load the recorded consumer-reported response states. */
  async function loadRecordedResponses() {
    if (!sessionId) return;
    try {
      const res = await fetch(
        `/api/freeze/response-state?consumerId=${encodeURIComponent(consumerId)}&sessionId=${encodeURIComponent(sessionId)}`,
      );
      const data = await readJsonResponse(res);
      const map: Record<string, string> = {};
      for (const r of (data?.responses ?? []) as { agencyId: string; state: string }[]) {
        map[r.agencyId] = r.state;
      }
      setRecordedResponses(map);
    } catch {
      // A failed load leaves the reply flow unrecorded, not broken.
    }
  }

  /** C6 — load the Day 0–30 internal reminder schedule for a mailed request. */
  async function loadFollowups(requestId: string) {
    if (!sessionId) return;
    try {
      const res = await fetch(
        `/api/freeze/followups?requestId=${encodeURIComponent(requestId)}&sessionId=${encodeURIComponent(sessionId)}`,
      );
      const data = await readJsonResponse(res);
      if (Array.isArray(data?.followups)) {
        setFollowupsByRequest((prev) => ({ ...prev, [requestId]: data.followups as FollowupItem[] }));
      }
    } catch {
      // Reminders are shown when they load; a failed load is not an error on the letter.
    }
  }

  function correspondenceFileProblem(file: File): string | null {
    if (!ACCEPTED_CORRESPONDENCE_TYPES.includes(file.type)) {
      return "Only PDF and photo files are accepted for agency letters.";
    }
    if (file.size <= 0) return "That file looks empty. Choose the letter file again.";
    if (file.size > MAX_CORRESPONDENCE_BYTES) return "That file is larger than 25 MB. Save the letter as a smaller PDF and try again.";
    return null;
  }

  /** Send one file to the correspondence route. Returns the saved
   *  record, or null with the message already shown. The route saves
   *  the record even when the file bytes could not be stored — the
   *  message says so plainly instead of claiming a stored file. */
  async function postCorrespondenceFile(input: {
    agencyId: string;
    file: File;
    description: string;
  }): Promise<UploadedCorrespondence | null> {
    const problem = correspondenceFileProblem(input.file);
    if (problem) {
      setErrorMessage(problem);
      return null;
    }
    const fileData = await fileToBase64(input.file);
    if (!fileData) {
      setErrorMessage("That file could not be read. Choose the letter file again.");
      return null;
    }
    try {
      const res = await fetch("/api/freeze/correspondence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          consumerId,
          agencyId: input.agencyId,
          fileName: input.file.name,
          fileType: input.file.type,
          fileData,
          description: input.description.trim(),
        }),
      });
      const data = await readJsonResponse(res);
      if (!data?.correspondence) {
        setErrorMessage(data?.error ?? "The letter could not be uploaded. Check your connection and try again.");
        return null;
      }
      const record = data.correspondence as UploadedCorrespondence;
      if (storedValue(data.stored) === "stored") {
        setMessage(`Uploaded — ${record.fileName ?? input.file.name} · Stored securely.`);
      } else {
        setErrorMessage(
          `Saved as a record, but the file itself was not stored: ${data.note ?? "storage is not configured."} The letter is listed below from its record only.`,
        );
      }
      return record;
    } catch {
      setErrorMessage("The letter could not be uploaded. Check your connection and try again.");
      return null;
    }
  }

  async function uploadCorrespondence() {
    if (uploadingCorrespondence) return;
    if (!consumerId) {
      setErrorMessage("Still starting up — try again in a moment.");
      return;
    }
    if (!correspondenceAgency) {
      setErrorMessage("Choose which secondary bureau the letter came from.");
      return;
    }
    if (!correspondenceFile) {
      setErrorMessage("Choose the letter file to upload.");
      return;
    }
    setUploadingCorrespondence(true);
    try {
      const record = await postCorrespondenceFile({
        agencyId: correspondenceAgency,
        file: correspondenceFile,
        description: correspondenceDescription,
      });
      if (record) {
        setUploads((prev) => [record, ...prev.filter((u) => u.id !== record.id)]);
        setCorrespondenceFile(null);
        setCorrespondenceDescription("");
      }
    } finally {
      setUploadingCorrespondence(false);
    }
  }

  /** C14 — open a stored agency letter again: the route mints a
   *  15-minute signed link after the session-ownership check. A
   *  record-only upload has nothing to download, and the button
   *  is not shown for it — the list says so in plain words. */
  async function downloadCorrespondence(upload: UploadedCorrespondence) {
    if (!consumerId || !upload.s3Key) return;
    try {
      const res = await fetch(
        `/api/freeze/correspondence/download?id=${encodeURIComponent(upload.id)}&consumerId=${encodeURIComponent(consumerId)}&sessionId=${encodeURIComponent(sessionId)}`,
      );
      const data = await readJsonResponse(res);
      if (data?.url) {
        window.open(data.url as string, "_blank", "noopener");
      } else {
        setErrorMessage(data?.error ?? "That letter could not be downloaded. Try again.");
      }
    } catch {
      setErrorMessage("That letter could not be downloaded. Check your connection and try again.");
    }
  }

  /** C15/C22 — remove one upload. The first click asks; the
   *  second confirms and deletes. The stored file copy is deleted
   *  too: the message says so only once the server confirms the
   *  stored copy is gone, and when the stored delete fails the
   *  letter stays in the list and the message says why. */
  async function removeCorrespondence(id: string, fileName: string | null) {
    if (!consumerId) return;
    if (pendingRemoveId !== id) {
      setPendingRemoveId(id);
      return;
    }
    setPendingRemoveId("");
    try {
      const res = await fetch("/api/freeze/correspondence", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, sessionId, consumerId }),
      });
      const data = await readJsonResponse(res);
      if (!data?.ok) {
        setErrorMessage(data?.error ?? "That letter could not be removed. Try again.");
        return;
      }
      setUploads((prev) => prev.filter((u) => u.id !== id));
      setMessage(
        data.storedFileDeleted
          ? `Removed ${fileName ?? "the letter"} from your uploads. The stored file copy was deleted too.`
          : `Removed ${fileName ?? "the letter"} from your uploads. There was no stored file copy — it was saved as a record only.`,
      );
    } catch {
      setErrorMessage("That letter could not be removed. Check your connection and try again.");
    }
  }

  async function replaceCorrespondence(oldId: string, agencyId: string, file: File) {
    if (uploadingCorrespondence) return;
    if (!consumerId) {
      setErrorMessage("Still starting up — try again in a moment.");
      return;
    }
    setUploadingCorrespondence(true);
    try {
      const record = await postCorrespondenceFile({ agencyId, file, description: "" });
      if (!record) return;
      // The new upload replaces the old one: drop the old record so
      // the list shows one current letter per upload, not both.
      // The old record is dropped only when the server confirms
      // the removal — including its stored copy (C15). When the
      // removal fails, both letters stay listed and the message
      // says so.
      try {
        const removeRes = await fetch("/api/freeze/correspondence", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: oldId, sessionId, consumerId }),
        });
        const removeData = await readJsonResponse(removeRes);
        if (!removeData?.ok) throw new Error(removeData?.error ?? "The old letter could not be removed.");
      } catch {
        // The new letter is already saved; a failed remove of the old
        // one leaves both listed, and the message says so.
        setUploads((prev) => [record, ...prev.filter((u) => u.id !== record.id)]);
        setErrorMessage("The new letter was uploaded, but the old one could not be removed — both are listed below.");
        return;
      }
      setUploads((prev) => [record, ...prev.filter((u) => u.id !== record.id && u.id !== oldId)]);
    } finally {
      setUploadingCorrespondence(false);
    }
  }

  /** I.10 one intake: load what this customer already gave us. A
   *  saved freeze profile fills the form; otherwise the fields setup
   *  collected (name, address, date of birth, SSN last four, phone,
   *  email, state) are offered for reuse with one tap. */
  async function loadSharedInfo() {
    if (!consumerId || !sessionId) return;
    try {
      const profRes = await fetch(
        `/api/freeze/profile?consumerId=${encodeURIComponent(consumerId)}&sessionId=${encodeURIComponent(sessionId)}`,
      );
      const profData = await readJsonResponse(profRes);
      const saved = profData?.profile as FreezeConsumerProfile | null | undefined;
      if (saved && (saved.legalFirstName ?? "").trim().length > 0) {
        setIntake((prev) => ({ ...prev, ...saved }));
        setSharedInfoState("applied");
        return;
      }
      const planRes = await fetch(
        `/api/freeze/profile/prefill?consumerId=${encodeURIComponent(consumerId)}&sessionId=${encodeURIComponent(sessionId)}`,
      );
      const planData = await readJsonResponse(planRes);
      const fields = ((planData?.fields ?? []) as { module3Name: string; label: string; collected: boolean; preview: string | null }[])
        .filter((f) => f.collected && typeof f.preview === "string" && f.preview.length > 0)
        .map((f) => ({ module3Name: f.module3Name, label: f.label, preview: f.preview }));
      setSharedInfo(fields);
      setSharedInfoState(fields.length > 0 ? "offered" : "none");
    } catch {
      // The form still works by typing; nothing is lost.
    }
  }

  /** Copy the setup information into the freeze profile — the
   *  customer's tap is the reuse permission (Module 3 smart intake). */
  async function applySharedInfo() {
    if (!consumerId || !sessionId || sharedInfo.length === 0) return;
    const permissions: Record<string, boolean> = {};
    for (const f of sharedInfo) permissions[f.module3Name] = true;
    try {
      const res = await fetch("/api/freeze/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, consumerId, profile: {}, reuse: { sessionId, permissions } }),
      });
      const data = await readJsonResponse(res);
      if (!data?.profile) {
        setErrorMessage(data?.error ?? "Your saved information could not be loaded — type it below instead.");
        return;
      }
      const filled = data.profile as FreezeConsumerProfile;
      setIntake((prev) => ({ ...prev, ...filled }));
      setFieldErrors({});
      setSharedInfoState("applied");
      setMessage("Your information from setup is filled in below. Check it, and fill in anything still blank.");
    } catch {
      setErrorMessage("Your saved information could not be loaded — type it below instead.");
    }
  }

  /** Save the intake profile as it stands, or null with the message
   *  already shown. No letter of any template is ever made from an
   *  incomplete profile. */
  async function saveCurrentProfile(pickedAgencyIds: string[]): Promise<FreezeConsumerProfile | null> {
    const missing = missingFreezeProfileFields(intake);
    if (missing.length > 0) {
      reportMissingFields(missing);
      return null;
    }
    const profile: FreezeConsumerProfile = {
      ...intake,
      consumerId,
      selectedAgencyIds: pickedAgencyIds,
    };
    const saveRes = await fetch("/api/freeze/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, consumerId, profile }),
    });
    const saveData = await readJsonResponse(saveRes);
    if (!saveData?.profile) {
      setErrorMessage(saveData?.error ?? "Your information could not be saved.");
      return null;
    }
    const saved = saveData.profile as FreezeConsumerProfile;
    // C1 — the checklist is rebuilt on save; reload it so the
    // documents-to-enclose list matches the saved profile.
    void loadChecklist();
    // C3 — when the consumer says identity theft occurred, open
    // Identity Protection Mode (Module 10) and surface its Action
    // Plan. The flag alone does nothing without this call.
    if (saved.identityTheftOccurred) {
      try {
        const modeRes = await fetch("/api/freeze/mode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, consumerId, identityTheft: true, profile: saved }),
        });
        const modeData = await readJsonResponse(modeRes);
        if (modeData?.mode) {
          setIdentityMode(modeData.mode as { actionPlan: { step: string; documentationRequired: string }[] });
        }
      } catch {
        // The letters still generate; the plan is offered again on the next save.
      }
    }
    return saved;
  }

  /** Generate one letter of any template this page offers, for one
   *  agency, addressed to the consumer-provided destination the
   *  original letter used. Returns the new request id, or null with
   *  the reason. */
  async function generateLetterForAgency(input: {
    agency: SpecialtyAgencyOption;
    template: DraftedLetter["template"];
    /** A destination the customer typed; null uses the agency's
     *  verified freeze address from the directory. */
    destination: string | null;
    savedProfile: FreezeConsumerProfile;
  }): Promise<{ ok: true; requestId: string } | { ok: false; reason: string }> {
    const { agency, template, destination, savedProfile } = input;
    const assessRes = await fetch("/api/freeze/eligibility", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, consumerId, agencyId: agency.id, stateOfResidence: savedProfile.stateOfResidence }),
    });
    const assessData = await readJsonResponse(assessRes);
    if (!assessData?.assessment) {
      return { ok: false, reason: assessData?.error ?? "Eligibility could not be checked for this agency." };
    }
    const genRes = await fetch("/api/freeze/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        consumerId,
        agencyId: agency.id,
        template,
        profile: savedProfile,
        assessmentId: assessData.assessment.id,
        ...(destination ? { consumerProvidedDestination: destination } : {}),
        // C1 — only the documents the consumer confirmed enclosed
        // are claimed in the letter; nothing confirmed means the
        // letter claims no enclosures.
        confirmedEnclosures: checklist
          .filter((item) => confirmedEnclosures[item.document] === true)
          .map((item) => item.document),
      }),
    });
    const genData = await readJsonResponse(genRes);
    if (genData?.request) {
      return { ok: true, requestId: genData.request.id };
    }
    return {
      ok: false,
      reason: `${genData?.error ?? "Letter could not be made."} ${(genData?.manualAction ?? []).join(" ")}`.trim(),
    };
  }

  /** Make a reply or lift/remove letter for an agency with a drafted
   *  letter. The new letter joins the drafted list, printable like
   *  the rest; a failure joins the "could not be made" list. */
  async function makeTemplateLetter(agencyId: string, template: DraftedLetter["template"]) {
    if (working) return;
    if (!consumerId) {
      setErrorMessage("Still starting up — try again in a moment.");
      return;
    }
    const agency = agencies.find((a) => a.id === agencyId);
    const original = drafted.find((d) => d.agencyId === agencyId);
    if (!agency || !original) {
      setErrorMessage("Make a freeze letter for that agency first — reply letters are written for an agency you have already written to.");
      return;
    }
    setWorking(true);
    setMessage("Making your letter…");
    try {
      const savedProfile = await saveCurrentProfile([agencyId]);
      if (!savedProfile) return;
      const result = await generateLetterForAgency({
        agency,
        template,
        destination: original.destination === agency.verifiedAddress ? null : original.destination,
        savedProfile,
      });
      if (result.ok) {
        setDrafted((prev) => [
          ...prev,
          { agencyId, agencyName: agency.legalName, requestId: result.requestId, destination: original.destination, template },
        ]);
        setMessage(`Your ${TEMPLATE_DISPLAY_NAMES[template]} letter for ${agency.legalName} is ready — print it and mail it to the address on the letter.`);
      } else {
        setFailed((prev) => [...prev, { agencyId, agencyName: agency.legalName, reason: result.reason }]);
        setErrorMessage(`That letter could not be made for ${agency.legalName} — see below for why.`);
      }
    } catch {
      setErrorMessage("Your letter could not be made. Check your connection and try again.");
    } finally {
      setWorking(false);
    }
  }

  /** Item 14 — record what the agency said back, as the consumer
   *  reports it. The report is stored; the matching reply letter
   *  is offered only for the recorded state. */
  async function recordResponse(agencyId: string) {
    const state = responseChoice[agencyId];
    if (!state) {
      setErrorMessage("Choose what the agency said before recording it.");
      return;
    }
    if (!consumerId) {
      setErrorMessage("Still starting up — try again in a moment.");
      return;
    }
    const letter = drafted.find((d) => d.agencyId === agencyId);
    setRecordingResponse(agencyId);
    try {
      const res = await fetch("/api/freeze/response-state", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          consumerId,
          agencyId,
          state,
          requestId: letter?.requestId ?? null,
        }),
      });
      const data = await readJsonResponse(res);
      if (!data?.response) {
        setErrorMessage(data?.error ?? "That could not be recorded. Try again.");
        return;
      }
      setRecordedResponses((prev) => ({ ...prev, [agencyId]: state }));
      setMessage("Recorded — what the agency said is now saved with that agency, and the letter that answers it is offered below.");
    } catch {
      setErrorMessage("That could not be recorded. Check your connection and try again.");
    } finally {
      setRecordingResponse("");
    }
  }

  /** C4 — request a consumer disclosure from one agency, before
   *  freezing it (Module 5). Optional; the request is recorded. */
  async function requestDisclosure(agencyId: string) {
    if (!consumerId) {
      setErrorMessage("Still starting up — try again in a moment.");
      return;
    }
    setRequestingDisclosure(agencyId);
    try {
      const res = await fetch("/api/freeze/disclosures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "request",
          sessionId,
          consumerId,
          agencyId,
          deliveryMethod: "mail",
        }),
      });
      const data = await readJsonResponse(res);
      if (!data?.disclosure) {
        setErrorMessage(data?.error ?? "The disclosure request could not be recorded. Try again.");
        return;
      }
      setDisclosures((prev) => [data.disclosure as DisclosureRecord, ...prev.filter((d) => d.id !== data.disclosure.id)]);
      setMessage("Disclosure requested — the agency will send your consumer disclosure by mail. A freeze is still a separate step; no file existing at an agency is not a freeze.");
    } catch {
      setErrorMessage("The disclosure request could not be recorded. Check your connection and try again.");
    } finally {
      setRequestingDisclosure("");
    }
  }

  /** C5 — record a freeze confirmation (Module 9, Stage B8):
   *  effective date + source + confirmation number, with
   *  evidence the server gates (a mailing receipt, an unverified
   *  email, or an inference can never confirm a freeze). */
  async function recordConfirmation(letter: DraftedLetter) {
    if (!consumerId) {
      setErrorMessage("Still starting up — try again in a moment.");
      return;
    }
    const form = confirmForm[letter.requestId] ?? {
      effectiveDate: "",
      kind: "official_written_confirmation",
      confirmationNumber: "",
      source: "",
    };
    if (!form.effectiveDate) {
      setErrorMessage("Enter the effective date from the agency's confirmation.");
      return;
    }
    if (!form.source.trim()) {
      setErrorMessage("Say where the confirmation came from — the letter, portal, or message that confirmed it.");
      return;
    }
    setConfirmingRequest(letter.requestId);
    try {
      const res = await fetch("/api/freeze/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          consumerId,
          requestId: letter.requestId,
          agencyId: letter.agencyId,
          evidence: {
            kind: form.kind,
            effectiveDate: form.effectiveDate,
            confirmationNumber: form.confirmationNumber.trim() || null,
            agencyReferenceNumber: null,
            source: form.source.trim(),
            verificationDate: form.effectiveDate,
            documentId: null,
          },
        }),
      });
      const data = await readJsonResponse(res);
      if (!data?.confirmed) {
        setErrorMessage(data?.reason ?? "That confirmation could not be recorded.");
        return;
      }
      setConfirmedAgencies((prev) => (prev.includes(letter.agencyId) ? prev : [...prev, letter.agencyId]));
      setMessage(`Freeze confirmed for ${letter.agencyName} — effective ${form.effectiveDate}. Lift and removal letters are now available for this agency.`);
    } catch {
      setErrorMessage("That confirmation could not be recorded. Check your connection and try again.");
    } finally {
      setConfirmingRequest("");
    }
  }

  /** C6 — the consumer mailed a printed letter: record a
   *  consumer-action submission (the consumer submits it
   *  themselves through the agency's own channels) and surface
   *  the Day 0–30 internal reminder schedule. The submission is
   *  recorded from the standing submit authorization given in §1;
   *  without it, the server refuses and says so. */
  async function markMailed(letter: DraftedLetter) {
    if (!consumerId) {
      setErrorMessage("Still starting up — try again in a moment.");
      return;
    }
    setMailingRequest(letter.requestId);
    try {
      const res = await fetch("/api/freeze/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          consumerId,
          requestId: letter.requestId,
          channel: "consumer-action",
          authorizations: [],
        }),
      });
      const data = await readJsonResponse(res);
      if (!data?.submission) {
        setErrorMessage(
          `${data?.error ?? "That mailing could not be recorded."} ${(data?.manualAction ?? []).join(" ")}`.trim(),
        );
        return;
      }
      setMailedRequests((prev) => (prev.includes(letter.requestId) ? prev : [...prev, letter.requestId]));
      await loadFollowups(letter.requestId);
      setMessage(
        `Recorded as mailed for ${letter.agencyName} — you submitted it yourself through the agency's own channels. The freeze is not confirmed until the agency confirms it; the reminders below are internal only, not deadlines.`,
      );
    } catch {
      setErrorMessage("That mailing could not be recorded. Check your connection and try again.");
    } finally {
      setMailingRequest("");
    }
  }

  /** C6 — complete one follow-up reminder. When its day and state
   *  call for a letter (Day 5 → D, Day 15 → E), the letter is
   *  generated and joins the drafted list, printable like the
   *  rest. Day 30 escalates for review instead of generating. */
  async function completeFollowup(followup: FollowupItem, letter: DraftedLetter) {
    if (!consumerId) {
      setErrorMessage("Still starting up — try again in a moment.");
      return;
    }
    setCompletingFollowup(followup.id);
    try {
      const res = await fetch("/api/freeze/followups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId,
          followupId: followup.id,
          action: "complete",
          state: "no-response",
        }),
      });
      const data = await readJsonResponse(res);
      if (!data?.followup) {
        setErrorMessage(data?.error ?? "That reminder could not be completed. Try again.");
        return;
      }
      await loadFollowups(letter.requestId);
      if (data.correspondence) {
        const template = data.correspondence.template as "C" | "D" | "E";
        setDrafted((prev) => [
          ...prev,
          {
            agencyId: letter.agencyId,
            agencyName: letter.agencyName,
            requestId: data.correspondence.freezeRequestId as string,
            destination: letter.destination,
            template,
          },
        ]);
        setMessage(`Follow-up letter (Template ${template}) is ready — print it and mail it to the address on the letter.`);
      } else {
        setMessage(data.note ?? "Reminder completed — this one calls for no letter.");
      }
    } catch {
      setErrorMessage("That reminder could not be completed. Check your connection and try again.");
    } finally {
      setCompletingFollowup("");
    }
  }

  async function makeLetters() {
    if (working) return;
    if (!consumerId) {
      setErrorMessage("Still starting up — try again in a moment.");
      return;
    }
    // No letter is ever made from an incomplete profile: the page
    // names every missing field in plain words and stops.
    const missing = missingFreezeProfileFields(intake);
    if (missing.length > 0) {
      reportMissingFields(missing);
      return;
    }
    const picked = agencies.filter((a) => selected[a.id]);
    if (picked.length === 0) {
      setErrorMessage("Choose at least one secondary bureau to freeze.");
      return;
    }
    /** The customer's typed address wins; otherwise the agency's
     *  verified address from the directory is used. */
    const typedDestination = (a: SpecialtyAgencyOption): string | null => {
      const typed = (destinations[a.id] ?? "").trim();
      if (a.verifiedAddress && !editingDestination[a.id]) return null;
      return typed.length > 0 ? typed : null;
    };
    const missingDestination = picked.filter((a) => !a.verifiedAddress && !typedDestination(a));
    if (missingDestination.length > 0) {
      setErrorMessage(
        `No verified freeze address is on file for: ${missingDestination.map((a) => a.legalName).join("; ")}. Enter that agency's freeze address or portal from its own website.`,
      );
      return;
    }
    setWorking(true);
    setMessage("Saving your information and making your letters…");
    try {
      const savedProfile = await saveCurrentProfile(picked.map((a) => a.id));
      if (!savedProfile) return;
      const made: DraftedLetter[] = [];
      const notMade: FailedLetter[] = [];
      for (const agency of picked) {
        const typed = typedDestination(agency);
        const result = await generateLetterForAgency({ agency, template: "A", destination: typed, savedProfile });
        if (result.ok) {
          made.push({
            agencyId: agency.id,
            agencyName: agency.legalName,
            requestId: result.requestId,
            destination: typed ?? agency.verifiedAddress ?? "",
            template: "A",
          });
        } else {
          notMade.push({ agencyId: agency.id, agencyName: agency.legalName, reason: result.reason });
        }
      }
      // B8: merge, never replace — a re-run keeps earlier drafted
      // letters (and the §3/§4 eligibility derived from `drafted`).
      setDrafted((prev) => mergeDraftedLetters(prev, made));
      // Each freeze letter recorded its disclosure request on the server.
      void loadDisclosures();
      setFailed((prev) => mergeFailedLetters(prev, made, notMade));
      setMessage(
        made.length > 0
          ? `${made.length} letter${made.length === 1 ? "" : "s"} ready — print each one and mail it to the address on the letter.`
          : "No letters could be made — see below for why.",
      );
    } catch {
      setErrorMessage("Your letters could not be made. Check your connection and try again.");
    } finally {
      setWorking(false);
    }
  }

  /** One entry per agency with a drafted letter, for the reply and
   *  lift/remove sections — an agency can hold several letters. */
  const draftedAgencies = drafted.filter(
    (d, i, arr) => arr.findIndex((x) => x.agencyId === d.agencyId) === i,
  );

  return (
    <main id="main-content" className="mx-auto max-w-4xl px-6 py-12">
      <h1 className="sr-only">Freeze Center</h1>
      <p className="mt-4 text-chrome">Freeze the secondary bureaus that hold your data.</p>
      <p className="mt-2 text-sm text-chrome">
        Two steps to your first letters: tell us who you are, then make your freeze letters.
        Reply and lift options appear after your first letters are made. Nothing is sent for you —
        you print each letter and mail it yourself. A full Social Security number is never asked
        for or stored; only the last four digits.
      </p>
      <p className="mt-2 text-sm text-chrome">
        Your letters are saved to your account — sign in on any device to see them here again.
      </p>

      {message && (
        <p
          ref={messageRef}
          tabIndex={-1}
          role={messageIsError ? "alert" : "status"}
          className="mt-4 rounded-[28px] glass-panel p-4 text-sm"
        >
          {message}
        </p>
      )}

      <section className="mt-6 rounded-[28px] glass-panel p-4">
        <StepRender name="freezeicon" className="mb-4" />
        <h2 className="text-lg font-semibold">1. Your information</h2>
        {sharedInfoState === "offered" && (
          <div className="mt-3 rounded-[28px] glass-input p-3 text-sm">
            <p className="font-medium">You already gave us this during setup:</p>
            <ul className="mt-1 space-y-0.5">
              {sharedInfo.map((f) => (
                <li key={f.module3Name}>
                  <span className="text-chrome">{f.label}:</span> {f.preview}
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="mt-2 rounded-[28px] glass-btn-primary px-4 py-2 min-h-11 font-medium text-white"
              onClick={() => void applySharedInfo()}
            >
              Use this information
            </button>
          </div>
        )}
        {sharedInfoState === "applied" && (
          <p className="mt-2 text-sm text-chrome">Filled in from the information you already gave us. Change anything that is out of date.</p>
        )}
        <p id="freeze-ssn-hint" className="text-sm text-chrome">
          This is what the letters are made from. The SSN last four is four digits only — a full
          Social Security number is refused and never stored. The letters print the actual last
          four once you enter it.
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <IntakeTextField
            id="freeze-first-name"
            label="Legal first name"
            autoComplete="given-name"
            placeholder="Legal first name"
            value={intake.legalFirstName}
            onChange={(value) => updateIntake({ legalFirstName: value })}
            error={fieldErrors.legalFirstName}
          />
          <IntakeTextField
            id="freeze-last-name"
            label="Legal last name"
            autoComplete="family-name"
            placeholder="Legal last name"
            value={intake.legalLastName}
            onChange={(value) => updateIntake({ legalLastName: value })}
            error={fieldErrors.legalLastName}
          />
          <IntakeTextField
            id="freeze-middle-name"
            label="Middle name (optional)"
            autoComplete="additional-name"
            placeholder="Middle name (optional)"
            value={intake.middleName ?? ""}
            onChange={(value) => updateIntake({ middleName: value })}
          />
          <IntakeTextField
            id="freeze-previous-names"
            label="Previous names (optional, separated by commas)"
            autoComplete="off"
            placeholder="Previous names (optional, separated by commas)"
            value={intake.previousNames.join(", ")}
            onChange={(value) =>
              updateIntake({
                previousNames: value
                  .split(",")
                  .map((n) => n.trim())
                  .filter(Boolean),
              })
            }
          />
          <IntakeTextField
            id="freeze-previous-addresses"
            label="Previous addresses (optional, separated by commas)"
            autoComplete="off"
            placeholder="Previous addresses (optional, separated by commas)"
            value={intake.previousAddresses.join(", ")}
            onChange={(value) =>
              updateIntake({
                previousAddresses: value
                  .split(",")
                  .map((n) => n.trim())
                  .filter(Boolean),
              })
            }
          />
          <IntakeTextField
            id="freeze-address"
            label="Current address"
            autoComplete="street-address"
            placeholder="Current address"
            value={intake.currentAddress}
            onChange={(value) => updateIntake({ currentAddress: value })}
            error={fieldErrors.currentAddress}
          />
          <IntakeTextField
            id="freeze-dob"
            label="Date of birth"
            type="date"
            autoComplete="bday"
            value={intake.dateOfBirth}
            onChange={(value) => updateIntake({ dateOfBirth: value })}
            error={fieldErrors.dateOfBirth}
          />
          <label className="block text-sm" htmlFor="freeze-ssn-last-four">
            SSN last four (4 digits)
            <input
              id="freeze-ssn-last-four"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              className={`${inputClass} mt-1 w-full`}
              placeholder="SSN last four (4 digits)"
              value={intake.ssnLastFour ?? ""}
              onChange={(e) => {
                const next = e.target.value;
                if (next.length > 4 || /\D/.test(next)) {
                  // Refuse, never truncate: a longer value (a pasted
                  // full SSN) or a non-digit is not stored; the field
                  // keeps its previous value and says so.
                  setFieldErrors((prev) => ({ ...prev, ssnLastFour: SSN_LAST_FOUR_ONLY_ERROR }));
                  return;
                }
                updateIntake({ ssnLastFour: next });
              }}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData("text");
                const el = e.currentTarget;
                const selected = (el.selectionEnd ?? el.value.length) - (el.selectionStart ?? 0);
                if (el.value.length - selected + pasted.length > 4 || /\D/.test(pasted)) {
                  // Refuse the paste outright: maxLength would
                  // otherwise truncate a full SSN to its first four
                  // digits and store those as if they were the last
                  // four.
                  e.preventDefault();
                  setFieldErrors((prev) => ({ ...prev, ssnLastFour: SSN_LAST_FOUR_ONLY_ERROR }));
                }
              }}
              aria-invalid={fieldErrors.ssnLastFour ? true : undefined}
              aria-describedby={
                ["freeze-ssn-hint", fieldErrors.ssnLastFour ? "freeze-ssn-last-four-error" : undefined]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
            />
            {fieldErrors.ssnLastFour && (
              <span id="freeze-ssn-last-four-error" className="mt-1 block text-sm text-red-400">
                {fieldErrors.ssnLastFour}
              </span>
            )}
          </label>
          <IntakeTextField
            id="freeze-email"
            label="Email"
            type="email"
            autoComplete="email"
            placeholder="Email"
            value={intake.email}
            onChange={(value) => updateIntake({ email: value })}
            error={fieldErrors.email}
          />
          <IntakeTextField
            id="freeze-telephone"
            label="Telephone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="Telephone"
            value={intake.telephone}
            onChange={(value) => updateIntake({ telephone: value })}
            error={fieldErrors.telephone}
          />
          <IntakeTextField
            id="freeze-state"
            label="State of residence (e.g. IL)"
            autoComplete="address-level1"
            placeholder="State of residence (e.g. IL)"
            value={intake.stateOfResidence}
            onChange={(value) => updateIntake({ stateOfResidence: value })}
            error={fieldErrors.stateOfResidence}
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0 accent-neon" checked={intake.identityTheftOccurred} onChange={(e) => updateIntake({ identityTheftOccurred: e.target.checked })} />
            Identity theft occurred
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0 accent-neon" checked={intake.ftcIdentityTheftReport} onChange={(e) => updateIntake({ ftcIdentityTheftReport: e.target.checked })} />
            FTC Identity Theft Report filed
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0 accent-neon" checked={intake.policeReport} onChange={(e) => updateIntake({ policeReport: e.target.checked })} />
            Police report filed
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0 accent-neon" checked={intake.pendingApplication} onChange={(e) => updateIntake({ pendingApplication: e.target.checked })} />
            I have a credit application pending (or about to apply)
          </label>
        </div>
        {intake.pendingApplication && (
          <div className="mt-3 rounded-[28px] glass-panel p-3 text-sm">
            <p>{TIMING_NOTICE}</p>
            <label className="mt-2 flex items-center gap-2">
              <input
                type="checkbox"
                className="size-5 shrink-0 accent-neon"
                checked={intake.timingNoticeAcknowledged}
                onChange={(e) => updateIntake({ timingNoticeAcknowledged: e.target.checked })}
                aria-invalid={fieldErrors.timingNoticeAcknowledged ? true : undefined}
                aria-describedby={fieldErrors.timingNoticeAcknowledged ? "freeze-timing-notice-error" : undefined}
              />
              I understand — a freeze can block a lender or landlord from checking that file
            </label>
            {fieldErrors.timingNoticeAcknowledged && (
              <p id="freeze-timing-notice-error" className="mt-2 text-sm text-red-400">
                {fieldErrors.timingNoticeAcknowledged}
              </p>
            )}
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-neon"
              checked={intake.prepareAuthorized}
              onChange={(e) => updateIntake({ prepareAuthorized: e.target.checked })}
              aria-invalid={fieldErrors.prepareAuthorized ? true : undefined}
              aria-describedby={fieldErrors.prepareAuthorized ? "freeze-prepare-authorized-error" : undefined}
            />
            I authorize preparing freeze correspondence for me
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-5 shrink-0 accent-neon" checked={intake.submitAuthorized} onChange={(e) => updateIntake({ submitAuthorized: e.target.checked })} />
            I authorize submitting freeze requests for me in a future step (standing authorization only — nothing is submitted from this page; you print each letter and mail it yourself)
          </label>
        </div>
        {fieldErrors.prepareAuthorized && (
          <p id="freeze-prepare-authorized-error" className="mt-2 text-sm text-red-400">
            {fieldErrors.prepareAuthorized}
          </p>
        )}
        <button
          type="button"
          className="mt-4 rounded-[28px] glass-btn-primary px-4 py-2 font-medium text-white"
          onClick={() => document.getElementById("freeze-section-2")?.scrollIntoView({ behavior: "smooth" })}
        >
          Continue to choose bureaus
        </button>
        <p className="mt-2 text-sm text-chrome">
          Saving is optional — your information is saved when you make your letters.
        </p>
      </section>

      {checklist.length > 0 && (
        <section className="mt-10 rounded-[28px] glass-panel p-4">
          <h2 className="text-lg font-semibold">Documents to enclose with your letters</h2>
          <p className="text-sm text-chrome">
            Tick the documents you will actually enclose with each letter. A letter claims only
            the documents you tick here — when nothing is ticked, the letter claims no enclosures.
            Tick nothing you are not sending.
          </p>
          <ul className="mt-3 space-y-2">
            {checklist.map((item) => (
              <li key={item.document}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-neon"
                    checked={confirmedEnclosures[item.document] === true}
                    onChange={(e) =>
                      setConfirmedEnclosures({ ...confirmedEnclosures, [item.document]: e.target.checked })
                    }
                  />
                  {item.document}
                  <span className="text-chrome">— for {item.requiredFor}</span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      {identityMode && (
        <section className="mt-10 rounded-[28px] glass-panel p-4">
          <h2 className="text-lg font-semibold">Identity Protection Action Plan</h2>
          <p className="text-sm text-chrome">
            Identity theft was reported, so this plan is open. No identity-theft block is drafted
            until all four § 1681c-2 elements are in hand — proof of identity, an identity theft
            report, identification of the information, and your statement that it does not relate
            to any transaction by you.
          </p>
          <p className="mt-2 text-sm text-chrome">
            Fraud alerts are not security freezes. An initial fraud alert lasts 1 year; an
            extended fraud alert lasts 7 years and needs an identity theft report on file. Fraud
            alerts apply at the nationwide bureaus only.
          </p>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">
            {identityMode.actionPlan.map((step, i) => (
              <li key={i}>
                {step.step}
                <span className="text-chrome"> — needs: {step.documentationRequired}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section id="freeze-section-2" className="mt-10 rounded-[28px] glass-panel p-4">
        <h2 className="text-lg font-semibold">2. Make your freeze letters</h2>
        <p className="text-sm text-chrome">
          Freeze each secondary bureau online with its button, or check the agencies to get a ready-to-mail letter addressed to each one&apos;s freeze mailing address. Each letter also requests your consumer disclosure — a copy of what the agency holds about you — so there is no separate step. Doing both is fine. Agencies that do not take freeze letters show how to freeze them instead. Fax numbers are not verified for any of these agencies, so do not fax.
        </p>
        {agenciesLoading && !agenciesFailed && (
          <p className="mt-3 text-sm">Loading the list…</p>
        )}
        {agenciesFailed && (
          <div className="mt-3">
            <p className="text-sm">The list of secondary bureaus could not be loaded.</p>
            <button className="mt-2 rounded-[28px] glass-btn px-4 py-2 text-sm" onClick={loadAgencies}>
              Try loading the agencies again
            </button>
          </div>
        )}
        {agencies.length > 0 && (
          <>
            <button
              type="button"
              className="mt-3 rounded-full border border-neon/50 px-4 py-2 text-sm font-semibold"
              onClick={() =>
                setSelected(Object.fromEntries(agencies.filter((a) => a.acceptsLetters && a.verifiedAddress).map((a) => [a.id, true])))
              }
            >
              Select every agency that takes freeze letters
            </button>
            <ul className="mt-3 space-y-3">
              {agencies.map((agency) => (
                <li key={agency.id} className="rounded-[28px] glass-input p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      {agency.acceptsLetters ? (
                        <label className="flex items-center gap-2 text-base font-semibold">
                          <input
                            type="checkbox"
                            className="size-5 shrink-0 accent-neon"
                            checked={selected[agency.id] === true}
                            onChange={(e) => setSelected({ ...selected, [agency.id]: e.target.checked })}
                          />
                          {agency.legalName}
                        </label>
                      ) : (
                        <p className="text-base font-semibold">{agency.legalName}</p>
                      )}
                      {agency.note && <p className="mt-1 text-sm text-chrome">{agency.note}</p>}
                    </div>
                    {agency.freezeLink && (
                      <a
                        href={agency.freezeLink.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="max-w-full rounded-full glass-btn-primary px-4 py-2 text-center text-sm font-semibold text-white shadow-glowSm sm:shrink-0"
                      >
                        {agency.freezeLink.label} ↗
                      </a>
                    )}
                  </div>
                  <dl className="mt-3 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                    <dt className="font-medium">Mail freeze letters to</dt>
                    <dd>{agency.acceptsLetters && agency.verifiedAddress ? agency.verifiedAddress : agency.acceptsLetters ? "No verified mailing address — enter one below" : "No freeze letter for this agency"}</dd>
                    <dt className="font-medium">Phone</dt>
                    <dd>{agency.phone ?? "Not verified"}</dd>
                    <dt className="font-medium">Fax</dt>
                    <dd>{agency.fax ?? "Not verified — do not fax"}</dd>
                  </dl>
                  {selected[agency.id] && agency.verifiedAddress && !editingDestination[agency.id] && (
                    <p className="mt-2 text-xs text-chrome">
                      Your letter is addressed here automatically.{" "}
                      <button
                        type="button"
                        className="underline"
                        onClick={() => setEditingDestination({ ...editingDestination, [agency.id]: true })}
                      >
                        Use a different address
                      </button>
                    </p>
                  )}
                  {selected[agency.id] && (!agency.verifiedAddress || editingDestination[agency.id]) && (
                    <label className="mt-2 block text-sm" htmlFor={`freeze-destination-${agency.id}`}>
                      {agency.verifiedAddress
                        ? "Different freeze address"
                        : "Enter this agency's freeze mailing address from its own website"}
                      <input
                        id={`freeze-destination-${agency.id}`}
                        className={`${inputClass} mt-1 w-full`}
                        placeholder="Freeze mailing address, from this agency's own website"
                        value={destinations[agency.id] ?? ""}
                        onChange={(e) => setDestinations({ ...destinations, [agency.id]: e.target.value })}
                      />
                    </label>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        <button className="mt-4 rounded-[28px] glass-btn-primary px-4 py-2 font-medium text-white" onClick={makeLetters} disabled={working || agenciesLoading}>
          {working ? "Making your letters…" : agenciesLoading ? "Loading the list…" : "Make freeze letters"}
        </button>
      </section>

      {drafted.length > 0 && (
        <section className="mt-10 rounded-[28px] glass-panel p-4">
          <h2 className="text-lg font-semibold">Your letters — ready to print and mail</h2>
          <p className="mt-2 text-sm text-chrome">
            After you mail it… Mail each letter yourself — first class or certified mail with
            return receipt are both mailing choices. Certified mail gives you a tracking record
            and a return receipt; first class has no tracking. No delivery time is promised here.
            When the agency confirms the freeze, record it with the confirmation form on the
            letter above.
          </p>
          <ul className="mt-2 space-y-3 text-sm">
            {drafted.map((letter) => {
              const form = confirmForm[letter.requestId] ?? {
                effectiveDate: "",
                kind: "official_written_confirmation",
                confirmationNumber: "",
                source: "",
              };
              const isMailed = mailedRequests.includes(letter.requestId);
              const isConfirmed = confirmedAgencies.includes(letter.agencyId);
              const followups = followupsByRequest[letter.requestId] ?? [];
              return (
                <li key={letter.requestId} className="rounded-[28px] glass-input p-3">
                  <p>
                    <strong>{letter.agencyName}</strong> — Template {letter.template}: {TEMPLATE_DISPLAY_NAMES[letter.template]}
                  </p>
                  {letter.template === "A" && (
                    <p className="mt-1 text-xs text-chrome">
                      Also requests your consumer disclosure
                      {(() => {
                        const d = disclosures.find((x) => x.agencyId === letter.agencyId);
                        return d ? ` — requested ${d.requestedAt.slice(0, 10)}, status: ${d.status}` : "";
                      })()}
                      . A disclosure is not a freeze: an agency reporting no file on you has not confirmed a freeze.
                    </p>
                  )}
                  <p className="text-chrome">Reference: {letter.requestId}</p>
                  <p className="text-chrome">Mail to: {letter.destination}</p>
                  {isConfirmed && (
                    <p className="mt-1 text-sm">Freeze confirmed for this agency — lift and removal letters are available below.</p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button className="rounded-[28px] glass-btn-primary px-3 py-2 min-h-11 text-sm font-medium text-white" onClick={() => printLetter(letter.requestId)}>
                      Print letter
                    </button>
                    {sessionId && (
                      <a
                        className="rounded-[28px] glass-btn px-3 py-2 min-h-11 text-sm inline-flex items-center"
                        href={`/api/freeze/requests/${encodeURIComponent(letter.requestId)}/pdf?sessionId=${encodeURIComponent(sessionId)}`}
                        download
                      >
                        Download PDF
                      </a>
                    )}
                    {!isMailed && letter.template === "A" && (
                      <button
                        className="rounded-[28px] glass-btn px-3 py-2 min-h-11 text-sm"
                        onClick={() => markMailed(letter)}
                        disabled={mailingRequest === letter.requestId}
                      >
                        {mailingRequest === letter.requestId ? "Recording…" : "I mailed this letter"}
                      </button>
                    )}
                  </div>
                  {isMailed && followups.length > 0 && (
                    <div className="mt-3">
                      <p className="font-medium">Reminders after mailing</p>
                      <p className="text-chrome">
                        Internal reminders only — not deadlines, and an expired reminder never
                        declares the agency noncompliant.
                      </p>
                      <ul className="mt-2 space-y-2">
                        {followups.map((followup) => (
                          <li key={followup.id} className="rounded-[28px] glass-input p-3">
                            <p>
                              Day {followup.day} — due {followup.dueAt.slice(0, 10)}: {followup.action}
                            </p>
                            <p className="text-chrome">
                              {followup.day === 5
                                ? "If there is still no acknowledgment, this reminder calls for Template D (Failure to Acknowledge Request)."
                                : followup.day === 10
                                  ? "If the agency asked for more documents, this reminder calls for Template C (Additional Documentation Submission)."
                                  : followup.day === 15
                                    ? "If there is still no response, this reminder calls for Template E (Delayed Processing Follow-Up)."
                                    : followup.day === 30
                                      ? "Day 30 escalates for legal and procedural review instead of generating a letter."
                                      : "This reminder calls for no letter."}
                            </p>
                            {followup.done ? (
                              <p className="mt-1 text-chrome">Done — {followup.outcome ?? ""}</p>
                            ) : (
                              (followup.day === 5 || followup.day === 15) && (
                                <button
                                  className="mt-2 rounded-[28px] glass-btn px-3 py-2 min-h-11 text-sm"
                                  onClick={() => completeFollowup(followup, letter)}
                                  disabled={completingFollowup === followup.id}
                                >
                                  {completingFollowup === followup.id ? "Making…" : "Generate this follow-up letter"}
                                </button>
                              )
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {!isConfirmed && letter.template === "A" && (
                    <div className="mt-3">
                      <p className="font-medium">Record the freeze confirmation</p>
                      <p className="text-chrome">
                        When the agency confirms the freeze, record it here with its effective
                        date and source. A mailing receipt, an unverified email, or a guess
                        cannot confirm a freeze.
                      </p>
                      <div className="mt-2 grid gap-2">
                        <label className="block text-sm">
                          Effective date
                          <input
                            type="date"
                            className={`${inputClass} mt-1 w-full`}
                            value={form.effectiveDate}
                            onChange={(e) =>
                              setConfirmForm({ ...confirmForm, [letter.requestId]: { ...form, effectiveDate: e.target.value } })
                            }
                          />
                        </label>
                        <label className="block text-sm">
                          What confirmed it?
                          <select
                            className={`${inputClass} mt-1 w-full`}
                            value={form.kind}
                            onChange={(e) =>
                              setConfirmForm({ ...confirmForm, [letter.requestId]: { ...form, kind: e.target.value } })
                            }
                          >
                            {CONFIRMING_EVIDENCE_KINDS.map((k) => (
                              <option key={k.kind} value={k.kind}>
                                {k.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="block text-sm">
                          Confirmation number (if the agency gave one)
                          <input
                            className={`${inputClass} mt-1 w-full`}
                            placeholder="Confirmation number (if the agency gave one)"
                            value={form.confirmationNumber}
                            onChange={(e) =>
                              setConfirmForm({ ...confirmForm, [letter.requestId]: { ...form, confirmationNumber: e.target.value } })
                            }
                          />
                        </label>
                        <label className="block text-sm">
                          Where did the confirmation come from?
                          <input
                            className={`${inputClass} mt-1 w-full`}
                            placeholder="Where did the confirmation come from?"
                            value={form.source}
                            onChange={(e) =>
                              setConfirmForm({ ...confirmForm, [letter.requestId]: { ...form, source: e.target.value } })
                            }
                          />
                        </label>
                      </div>
                      <button
                        className="mt-2 rounded-[28px] glass-btn px-3 py-2 min-h-11 text-sm"
                        onClick={() => recordConfirmation(letter)}
                        disabled={confirmingRequest === letter.requestId}
                      >
                        {confirmingRequest === letter.requestId ? "Recording…" : "Record confirmation"}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {failed.length > 0 && (
        <section className="mt-10 rounded-[28px] glass-panel p-4">
          <h2 className="text-lg font-semibold">Could not be made</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {failed.map((f, i) => (
              <li key={`${f.agencyId}-${i}`}>
                <strong>{f.agencyName}:</strong> {f.reason}
              </li>
            ))}
          </ul>
        </section>
      )}
      {drafted.length > 0 && (
        <section className="mt-10 rounded-[28px] glass-panel p-4">
          <h2 className="text-lg font-semibold">3. Reply to the agency</h2>
          <p className="text-sm text-chrome">
            If an agency wrote back about a letter above, say what it said and get the letter that
            answers it. Each reply reuses the address on the original letter and prints the same
            way. No reply letter is sent for you. What the agency said is recorded as your
            report of it — the reply letter is offered only for what you recorded.
          </p>
          <ul className="mt-3 space-y-3">
            {draftedAgencies.map((letter) => {
              const recorded = recordedResponses[letter.agencyId];
              const matching = RESPONSE_STATE_OPTIONS.find((o) => o.state === recorded);
              return (
                <li key={letter.agencyId} className="rounded-[28px] glass-input p-3">
                  <p className="text-sm font-medium">{letter.agencyName}</p>
                  <p className="mt-1 text-sm text-chrome">What did the agency say?</p>
                  <label className="mt-2 block text-sm">
                    What the agency said, as you report it
                    <select
                      className={`${inputClass} mt-1 w-full`}
                      value={responseChoice[letter.agencyId] ?? recorded ?? ""}
                      onChange={(e) => setResponseChoice({ ...responseChoice, [letter.agencyId]: e.target.value })}
                    >
                      <option value="">Choose what the agency said</option>
                      {RESPONSE_STATE_OPTIONS.map((option) => (
                        <option key={option.state} value={option.state}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="mt-2 rounded-[28px] glass-btn px-3 py-2 min-h-11 text-sm"
                    onClick={() => recordResponse(letter.agencyId)}
                    disabled={recordingResponse === letter.agencyId}
                  >
                    {recordingResponse === letter.agencyId ? "Recording…" : "Record what the agency said"}
                  </button>
                  {recorded && matching && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <p className="w-full text-sm text-chrome">
                        Recorded: {matching.label}. This is your report of what the agency said.
                      </p>
                      {RESPONSE_OPTIONS.filter((option) => option.template === matching.template).map((option) => (
                        <div key={option.template}>
                          <button
                            className="rounded-[28px] glass-btn px-3 py-2 min-h-11 text-sm"
                            onClick={() => makeTemplateLetter(letter.agencyId, option.template)}
                            disabled={working}
                          >
                            {option.label} — Template {option.template}
                          </button>
                          <p className="mt-1 text-sm text-chrome">{option.when}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  {!recorded && (
                    <p className="mt-2 text-sm text-chrome">
                      Record what the agency said first — the reply letter is offered only for the recorded response.
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {drafted.length > 0 && (
        <section className="mt-10 rounded-[28px] glass-panel p-4">
          <h2 className="text-lg font-semibold">4. Lift or remove a freeze</h2>
          <p className="text-sm text-chrome">
            For a freeze already placed. The letter asks for the instructions or the removal — the
            lift or removal itself happens through the agency, not here, and only counts once the
            agency confirms it.
          </p>
          <ul className="mt-3 space-y-3">
            {draftedAgencies.map((letter) => {
              const isConfirmed = confirmedAgencies.includes(letter.agencyId);
              return (
                <li key={letter.agencyId} className="rounded-[28px] glass-input p-3">
                  <p className="text-sm font-medium">{letter.agencyName}</p>
                  {!isConfirmed && (
                    <p className="mt-1 text-sm text-chrome">
                      Lift and removal letters are meaningful only if the freeze was placed and
                      confirmed — no confirmation is recorded for this agency yet. Record the
                      confirmation on the letter above first.
                    </p>
                  )}
                  {LIFT_OPTIONS.map((option) => (
                    <div key={option.template} className="mt-3">
                      <label className="flex items-start gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="mt-1 size-5 shrink-0 accent-neon"
                          checked={liftAck[`${letter.agencyId}:${option.kind}`] === true}
                          onChange={(e) =>
                            setLiftAck({ ...liftAck, [`${letter.agencyId}:${option.kind}`]: e.target.checked })
                          }
                        />
                        {option.ack}
                      </label>
                      <button
                        className="mt-2 rounded-[28px] glass-btn px-3 py-2 min-h-11 text-sm"
                        onClick={() => makeTemplateLetter(letter.agencyId, option.template)}
                        disabled={working || !isConfirmed || liftAck[`${letter.agencyId}:${option.kind}`] !== true}
                      >
                        {option.label} — Template {option.template}
                      </button>
                    </div>
                  ))}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="mt-10 rounded-[28px] glass-panel p-4">
        <h2 className="text-lg font-semibold">5. Letters the agency sent you</h2>
        <p className="text-sm text-chrome">
          Upload a letter a secondary bureau sent you — a denial, a confirmation, a request for
          documents — so it is kept with the right agency. PDF or photo, up to 25 MB. Nothing is
          sent anywhere; the letter is stored for your own records.
        </p>
        {agenciesFailed ? (
          <div className="mt-3">
            <p className="text-sm">
              The list of secondary bureaus could not be loaded, so a letter cannot be tied to an
              agency yet.
            </p>
            <button className="mt-2 rounded-[28px] glass-btn px-4 py-2 text-sm" onClick={loadAgencies}>
              Try loading the agencies again
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-2">
            {agenciesLoading && <p className="text-sm">Loading the list…</p>}
            <label className="block text-sm">
              Which secondary bureau sent it?
              <select
                className={`${inputClass} mt-1 w-full`}
                value={correspondenceAgency}
                onChange={(e) => setCorrespondenceAgency(e.target.value)}
                disabled={agenciesLoading}
              >
                <option value="">Choose a secondary bureau</option>
                {agencies.map((agency) => (
                  <option key={agency.id} value={agency.id}>
                    {agency.legalName}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm" htmlFor="correspondence-description">
              What is this letter about? (optional — e.g. denial letter)
              <input
                id="correspondence-description"
                className={`${inputClass} mt-1 w-full`}
                placeholder="What is this letter about? (optional — e.g. denial letter)"
                value={correspondenceDescription}
                onChange={(e) => setCorrespondenceDescription(e.target.value)}
              />
            </label>
            <label className="block text-sm">
              Letter file (PDF or photo)
              <input
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                className="mt-1 block w-full rounded-[28px] glass-input px-3 py-2 text-sm"
                onChange={(e) => setCorrespondenceFile(e.target.files?.[0] ?? null)}
              />
            </label>
            {correspondenceFile && <p className="text-sm">Chosen: {correspondenceFile.name}</p>}
            <button
              className="rounded-[28px] glass-btn-primary px-4 py-2 font-medium text-white"
              onClick={uploadCorrespondence}
              disabled={uploadingCorrespondence}
            >
              {uploadingCorrespondence ? "Uploading…" : "Upload the letter"}
            </button>
            <p className="text-sm text-chrome">
              If file storage is not set up yet, the letter is still saved as a record with its
              description — the message after uploading will say so plainly.
            </p>
          </div>
        )}
        {uploadsFailed && (
          <div className="mt-3">
            <p className="text-sm">Your uploaded letters could not be loaded.</p>
            <button className="mt-2 rounded-[28px] glass-btn px-4 py-2 text-sm" onClick={loadCorrespondence}>
              Try loading them again
            </button>
          </div>
        )}
        {uploads.length > 0 && (
          <ul className="mt-3 space-y-3">
            {uploads.map((upload) => {
              const agencyName =
                agencies.find((a) => a.id === upload.agencyId)?.legalName ?? "Unknown bureau";
              return (
                <li key={upload.id} className="rounded-[28px] glass-input p-3 text-sm">
                  <p>
                    <strong>{upload.fileName ?? "Letter"}</strong> — {agencyName}
                  </p>
                  <p className="text-chrome">{upload.description}</p>
                  <p className="text-chrome">
                    Received {upload.receivedAt.slice(0, 10)} ·{" "}
                    {upload.s3Key ? "Stored securely" : "Record only — the file itself was not stored"}
                  </p>
                  {!upload.s3Key && (
                    <p className="text-chrome">Nothing to download — the file itself was not stored.</p>
                  )}
                  {pendingRemoveId === upload.id && (
                    <p className="mt-2 text-sm">
                      Remove this letter? The stored file copy is deleted too.
                    </p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {upload.s3Key && (
                      <button
                        className="rounded-[28px] glass-btn px-3 py-2 min-h-11 text-sm"
                        onClick={() => downloadCorrespondence(upload)}
                      >
                        Download
                      </button>
                    )}
                    <button
                      className="rounded-[28px] glass-btn px-3 py-2 min-h-11 text-sm"
                      onClick={() => removeCorrespondence(upload.id, upload.fileName)}
                    >
                      {pendingRemoveId === upload.id ? "Yes, remove it" : "Remove"}
                    </button>
                    {pendingRemoveId === upload.id && (
                      <button
                        className="rounded-[28px] glass-btn px-3 py-2 min-h-11 text-sm"
                        onClick={() => setPendingRemoveId("")}
                      >
                        Keep it
                      </button>
                    )}
                    <button
                      type="button"
                      className="rounded-[28px] glass-btn px-3 py-2 min-h-11 text-sm"
                      onClick={() => replaceInputRefs.current[upload.id]?.click()}
                    >
                      Replace
                    </button>
                    <input
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.webp"
                      className="hidden"
                      ref={(el) => {
                        replaceInputRefs.current[upload.id] = el;
                      }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void replaceCorrespondence(upload.id, upload.agencyId, file);
                      }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-sm text-chrome">
          Removing a letter removes it from your list here and deletes the stored file copy too.
          A letter saved as a record only has no stored copy to delete.
        </p>
      </section>
    </main>
  );
}
