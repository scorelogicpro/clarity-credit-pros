"use client";

/**
 * Onboarding wizard — Master Prompt Part II, VI.1, VI.2.
 * Redesigned 2026-11-19 (same core, brighter theme, Cresla-style
 * step flow): progress dots, one question at a time, and four
 * screens after the seven core steps — your name on your letters
 * (with a live letter preview), phone number for text updates, the
 * 3-day free trial, and notifications.
 *
 * The seven core steps (welcome → goals → documents → process →
 * portal → timeline → complete) are UNCHANGED in behaviour: one
 * question per step, tap-to-answer chips, single_select advances on
 * tap, multi_select shows a Continue button. Back and Skip are always
 * available; skipping never blocks. State is saved after every step
 * via the server API, so leaving and returning resumes at the same
 * step. The model contract (II.4 prompt + II.5 validation) is
 * untouched — only the presentation changed.
 *
 * The documents step holds two identity upload boxes (VI.2): a
 * driver's license and a utility bill, each with an illustration
 * and a file picker (Files, Photos, or camera — never camera-only).
 * Each upload posts to POST /api/documents/identity-images and is
 * recorded on the session, so the Documents page shows the same
 * images as attached. The credit-report upload is back on this
 * step too — removed 2026-11-19 per owner (reports were
 * home-page-only), restored 2026-11-20 per owner instruction
 * ("There is now not a page to upload your credit reports in the
 * onboarding wizard. Fix it!"). One merged 3-bureau file, or three
 * separate files, wired to the existing POST /api/onboarding/upload
 * route and the extraction polling below. The step also shows a
 * compact report-status line. Upload never blocks Continue. The
 * First Look card (VI.1) slides in above the current step when a
 * report has been read; until then it says the first look is
 * being prepared — no placeholder result is ever shown.
 *
 * The post-core screens save real data through POST
 * /api/onboarding/contact: the consumer's email, phone (with express
 * text consent recorded on the command center preferences), mailing
 * name and address (shown live in the letter preview, using the
 * bureau addresses from lib/documents/bureau-addresses.ts), date of
 * birth and the last 4 of the SSN (shown masked in the letter
 * preview; a full SSN is never accepted), the trial
 * state, and the notification choice. No password, Apple, or Google
 * sign-in here — real account sign-in does not exist yet, and adding
 * dead buttons would violate I.16. No payment is collected on the
 * trial screen — billing stays OFF (CR-01).
 *
 * A session started on the marketing page (which uploads a report
 * first) is resumed here via ?session=<id>.
 *
 * Session 5 built the Command Center, so the complete step's portal
 * button is a real link to /command-center; the other real actions on
 * that screen are "Add my other reports" and the action items. Every
 * button performs a real action.
 */

import { AfterUploadGuide, type ReadProgressView, type StageState } from "@/app/components/ProcessGuide";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { identifyAnalyticsId, track } from "@/lib/analytics/posthog";
import Experience from "./experience/Experience";
import MfsnMembershipStep from "./MfsnMembershipStep";
import { createPortal } from "react-dom";
import { BUREAU_ADDRESSES } from "@/lib/documents/bureau-addresses";
import { StepRender, WizardStepRender } from "@/lib/onboarding/renders";
import { DisputeProcessTimeline } from "@/lib/marketing/infographics";
import { toEmbeddableImage } from "@/lib/documents/embeddable-image";
import { postJson, readJsonResponse } from "@/lib/http/safe-json";
import {
  readStoredOnboardingSessionId,
  resolveOnboardingSessionId,
  storeOnboardingSessionId,
  storeSignedInSessionId,
} from "@/lib/command-center/session";
import {
  reportFileRejection,
  typeForReportFile,
} from "@/lib/marketing/report-upload";

const STEP_ORDER = ["welcome", "goals", "documents", "process", "portal", "timeline", "complete"] as const;
type StepId = (typeof STEP_ORDER)[number];

const STEP_LABELS: Record<StepId, string> = {
  welcome: "Welcome",
  goals: "Goals",
  documents: "Documents",
  process: "Process",
  portal: "Portal",
  timeline: "Timeline",
  complete: "Done",
};

const BUREAUS = ["Experian", "Equifax", "TransUnion"] as const;
type Bureau = (typeof BUREAUS)[number];

/** Phases of the whole flow: account first, the 7 core steps, then
 *  letters / texts / trial / notifications, then done. */
type Phase = "account" | "core" | "letters" | "texts" | "trial" | "notifications" | "done";

interface SessionContact {
  email: string | null;
  phone: string | null;
  textConsent: boolean;
  mailingFirstName: string | null;
  mailingMiddleName?: string | null;
  mailingLastName: string | null;
  mailingStreet: string | null;
  mailingCity: string | null;
  mailingState: string | null;
  mailingZip: string | null;
  /** ISO YYYY-MM-DD date of birth, or null until the consumer enters it. */
  dateOfBirth: string | null;
  /** SSN last 4 as returned by the server: masked (•••-••-1234). */
  ssnLastFour: string | null;
  trial: { startedAt: string | null; endsAt: string | null; cancelled: boolean };
  notificationsAllowed: boolean | null;
  /** Identity-theft screening answer; "yes" unlocks Identity Protection. */
  identityTheft?: "yes" | "no" | "unsure" | null;
}

const IDENTITY_THEFT_OPTIONS: { value: "yes" | "no" | "unsure"; label: string }[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
  { value: "unsure", label: "Not sure" },
];

/** A stored-state value read from a response or a stored
 *  record: the wave-5 value is "stored"; records written before
 *  the rename carry the legacy "s3" — both mean stored (M2). */
function isStoredValue(value: string | null | undefined): boolean {
  return value === "stored" || value === "s3";
}

function emptyContact(): SessionContact {
  return {
    email: null,
    phone: null,
    textConsent: false,
    mailingFirstName: null,
    mailingLastName: null,
    mailingStreet: null,
    mailingCity: null,
    mailingState: null,
    mailingZip: null,
    dateOfBirth: null,
    ssnLastFour: null,
    trial: { startedAt: null, endsAt: null, cancelled: false },
    notificationsAllowed: null,
  };
}

/** Display form for a stored SSN last-4, whether the server sent the
 *  masked form (•••-••-1234) or the raw digits: only the masked form
 *  is ever rendered. */
function maskedSsnDisplay(value: string | null): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, "").slice(-4);
  return digits.length === 4 ? `•••-••-${digits}` : null;
}

/** First phase after `from` whose data is still missing. */
function nextUnfilledPhase(contact: SessionContact, from: Phase): Phase {
  const order: Phase[] = ["account", "letters", "texts", "trial", "notifications", "done"];
  const start = Math.max(0, order.indexOf(from));
  for (let i = start; i < order.length; i++) {
    const phase = order[i];
    if (phase === "account" && !contact.email) return "account";
    if (phase === "letters" && !contact.mailingFirstName) return "letters";
    if (phase === "texts" && !contact.phone) return "texts";
    if (phase === "trial" && !contact.trial.startedAt) return "trial";
    if (phase === "notifications" && contact.notificationsAllowed === null) return "notifications";
    if (phase === "done") return "done";
  }
  return "done";
}

interface StepRender {
  headline: string;
  message: string;
  /** Spoken by the talking avatar, and nothing else (S1-06). */
  avatar_script?: string;
  key_points: string[];
  next_question: string;
  input_type: "single_select" | "multi_select" | "text" | "none";
  quick_replies: string[];
  input_placeholder: string;
  action_items: string[];
  first_look_line: string;
  encouragement: string;
  cta_label: string;
  minutes_remaining: number;
}

interface FirstLook {
  status: "pending" | "ready";
  reason?: string;
  payload?: {
    reports_received: string[];
    reports_missing: string[];
    accounts_found: number;
    negative_items_found: number;
    items_to_investigate: number;
    cross_bureau_compared: boolean;
    examples: { account: string; plain: string }[];
    /** Report date per bureau (ISO), when the read detected one. */
    report_dates?: Record<string, string>;
    /** Beyond account rows (chain fix round 2) — see
     *  FirstLookPayload in lib/onboarding/model.ts. */
    inquiries_found?: number;
    public_records_found?: number;
    items_under_review?: number;
    accounts_missing_identifier?: number;
    under_review_examples?: { description: string; reason: string }[];
  };
}

interface Slot {
  bureau: string;
  status: "empty" | "uploaded" | "needs_retake";
  fileName: string | null;
  /** Detected from the file itself (VI.2 step 5): never guessed. */
  reportDate?: string | null;
  /** Masked report number, "•••• 1234" form. */
  reportNumberLastFour?: string | null;
  pageCount?: number | null;
  unreadablePages?: number[];
}

/** Read-aware upload progress as the server returns it
 *  (lib/onboarding/upload.ts `uploadProgress`): the card's headline,
 *  count, and per-bureau states all come from the bureaus actually
 *  read — never from slot status, which a merged upload marks for
 *  all three bureaus before any read. */
interface UploadCardProgress {
  uploaded: number;
  total: number;
  label: string;
  partial: boolean;
  received: string[];
  reading: boolean;
  readSettled: boolean;
  mergedPending: boolean;
  perBureau: {
    bureau: string;
    state: "received" | "awaiting-read" | "not-received";
    fileName: string | null;
    reportDate: string | null;
    pageCount: number | null;
    unreadablePages: number[];
  }[];
}

/** Identity image kinds (S3-04b) — the same kinds the Documents
 *  page uploads, recorded on the shared session record. */
type IdentityKind = "photo-id" | "proof-of-address";

/** One stored identity image as the session summary returns it:
 *  the S3 key plus the uploaded file name, for display. */
interface StoredIdentityImage {
  s3Key: string;
  fileName: string;
}

/** A report date for display ("June 1, 2026"); an unparseable value
 *  is shown as-is rather than reformatted or hidden. */
function formatReportDate(iso: string): string {
  const parsed = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

/** 3D render of a generic driver's license — never a real person's document. */
function DriversLicenseIllustration() {
  return <StepRender name="license" small />;
}

/** 3D render of a generic utility bill — never a real person's bill. */
function UtilityBillIllustration() {
  return <StepRender name="utility" small />;
}

/** One identity upload box (VI.2): illustration, label, file
 *  picker, upload state, uploaded file name, replace / remove.
 *  No `capture` attribute on the file input — with capture set,
 *  iOS opens the camera directly; without it the picker offers
 *  Files, Photos, or camera. */
function IdentityUploadBox(props: {
  kind: IdentityKind;
  title: string;
  description: string;
  illustration: React.ReactNode;
  stored: StoredIdentityImage | null;
  uploading: boolean;
  error: string;
  inputRef: React.RefObject<HTMLInputElement>;
  onUpload: (kind: IdentityKind, file: File) => void;
  onRemove: (kind: IdentityKind) => void;
}) {
  const { kind, title, description, illustration, stored, uploading, error, inputRef, onUpload, onRemove } = props;
  return (
    <div className="rounded-[28px] border border-chrome/30 glass-panel p-4">
      {illustration}
      <h3 className="mt-3 font-semibold">{title}</h3>
      <p className="mt-1 text-sm text-chrome">{description}</p>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        aria-label={`Choose your ${title.toLowerCase()} file`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onUpload(kind, file);
          e.target.value = "";
        }}
      />
      {stored ? (
        <div className="mt-3">
          <p className="text-sm">
            Uploaded — {stored.fileName} <span className="text-emerald-700">· Stored securely.</span>
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={uploading}
              onClick={() => inputRef.current?.click()}
              className="rounded-[28px] border border-neon/50 px-3 py-1 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-neon disabled:opacity-50"
            >
              {uploading ? "Uploading…" : "Replace"}
            </button>
            <button
              type="button"
              disabled={uploading}
              onClick={() => void onRemove(kind)}
              className="rounded-[28px] border border-chrome/40 px-3 py-1 text-xs font-semibold text-chrome focus:outline-none focus-visible:ring-2 focus-visible:ring-neon disabled:opacity-50"
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="mt-3 w-full rounded-[28px] border-2 border-dashed border-chrome/40 p-4 text-center text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon disabled:opacity-50"
        >
          {uploading ? "Uploading…" : "Choose a file from Files, Photos, or your camera."}
        </button>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-graphite">
          {error}
        </p>
      )}
    </div>
  );
}

/** Client pre-check for one identity image (B-M-3, P1-4): JPEG /
 *  PNG / WebP, up to 10 MB — the same limits the server enforces
 *  (lib/integrations/file-store.ts storeIdentityImageBytes). An
 *  iPhone HEIC photo is named as HEIC with the fix; HEIC does not
 *  work yet and is never claimed to. Returns the plain-words error
 *  or null when the file passes. A file whose browser reports no
 *  type is judged by its extension, like the report pre-check. */
function checkIdentityFile(file: File): string | null {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  if (type === "image/heic" || type === "image/heif" || name.endsWith(".heic") || name.endsWith(".heif")) {
    return "That photo is in HEIC format (the iPhone default), and this browser can't convert it. Open it in Photos, save or share it as a JPG, then upload the JPG.";
  }
  const typeOk = ["image/jpeg", "image/png", "image/webp"].includes(type);
  const extensionOk =
    name.endsWith(".jpg") || name.endsWith(".jpeg") || name.endsWith(".png") || name.endsWith(".webp");
  if (!typeOk && !extensionOk) {
    return "That file type is not accepted. Upload a JPG, PNG, or WebP photo.";
  }
  if (file.size === 0) return "That file looks empty. Choose the photo again.";
  if (file.size > 10 * 1024 * 1024) {
    return "That image is larger than 10 MB. Save it as a smaller JPG and try again.";
  }
  return null;
}

export default function OnboardingPage() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("account");
  // Signup sheet (account step): opened by every "Start your free scan".
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetFrom, setSheetFrom] = useState("direct");
  const [showPassword, setShowPassword] = useState(false);
  const [emailTouched, setEmailTouched] = useState(false);
  const sheetReturn = useRef<HTMLElement | null>(null);
  const [portalReady, setPortalReady] = useState(false);
  useEffect(() => setPortalReady(true), []);
  const openSheet = useCallback((from: string) => {
    sheetReturn.current = document.activeElement as HTMLElement | null;
    setSheetFrom(from);
    setSheetOpen(true);
    track("signup_started", { from });
  }, []);
  const closeSheet = useCallback(() => {
    setSheetOpen(false);
    sheetReturn.current?.focus?.();
  }, []);
  const [contact, setContact] = useState<SessionContact>(emptyContact());
  const [step, setStep] = useState<StepId>("welcome");
  const [rendered, setRendered] = useState<StepRender | null>(null);
  /** P1-1 (F-2) optimistic fallback: steps whose model refresh has
   *  already been attempted in this page session, so a step is never
   *  refreshed twice without an intervening answer change (an answer
   *  change clears the later steps — see submitStep). */
  const refreshedStepsRef = useRef<Set<StepId>>(new Set());
  /** Latest displayed step, for the swap-in guard: a model refresh
   *  that resolves after the consumer moved on must not overwrite
   *  the new step's render. */
  const stepRef = useRef<StepId>(step);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [progressLabel, setProgressLabel] = useState("");
  /** Read-aware upload card state (defect 1, 2026-11-21, second
   *  half): the headline, count, and per-bureau lines render from
   *  this, not from slot status. The old code kept only the
   *  upload-time label in state and the poll never refreshed it, so
   *  a merged file holding only Equifax showed "3 of 3 uploaded"
   *  on the card forever after the read. */
  const [uploadCard, setUploadCard] = useState<UploadCardProgress | null>(null);
  /** Stored identity images (S3-04b) — the shared record from
   *  the session: the wizard and the Documents page read and write
   *  the same images, so a license uploaded here shows as attached
   *  there and vice versa. */
  const [identityImages, setIdentityImages] = useState<{
    photoId: StoredIdentityImage | null;
    proofOfAddress: StoredIdentityImage | null;
  }>({ photoId: null, proofOfAddress: null });
  /** Per-box upload state, so one box can be busy while the other
   *  is idle. */
  const [identityUploading, setIdentityUploading] = useState<Record<IdentityKind, boolean>>({
    "photo-id": false,
    "proof-of-address": false,
  });
  const [identityUploadError, setIdentityUploadError] = useState<Record<IdentityKind, string>>({
    "photo-id": "",
    "proof-of-address": "",
  });
  /** Storage outcome of the last identity upload ("s3"), so the
   *  page states what actually happened to the file bytes.
   *  Identity images are stored ONLY on an S3 200 — there is no
   *  session-only fallback for them, so a failed upload says so
   *  instead of claiming storage. */
  const [identityStored, setIdentityStored] = useState<string | null>(null);
  const photoIdInputRef = useRef<HTMLInputElement>(null);
  const proofOfAddressInputRef = useRef<HTMLInputElement>(null);
  const [firstLook, setFirstLook] = useState<FirstLook | null>(null);
  /** Live page-by-page reading progress (2026-11-22). */
  const [readProgress, setReadProgress] = useState<ReadProgressView | null>(null);
  /** Stage A2 identity intake + consent (II.6, Tier 4 S1-20): opens
   *  when the wizard is skipped or completed; the page shows its
   *  next action on the completed screen. */
  const [stageA2, setStageA2] = useState<{ status: string; nextAction: string | null } | null>(null);
  /** Talking avatar (S1-06): reads avatar_script only, on tap. */
  const [listening, setListening] = useState(false);
  /** Real-report extraction state (Pass 1, Wave 2): the upload route
   *  returns "reading" and this page polls GET /api/onboarding/
   *  extraction every ~3s until the report is read or the read
   *  fails. Never a demo or fixture fallback — a failed read shows
   *  the plain-words reason and offers a re-upload. */
  const [extractionStatus, setExtractionStatus] = useState<"idle" | "reading" | "ready" | "failed">("idle");
  /** Mirror of extractionStatus for pollExtraction (B-M-5, P1-4):
   *  the poll needs the status at poll time, not the one its
   *  closure was created with, to tell a mid-read "idle" from a
   *  genuinely idle session. Synced by effect, and set directly at
   *  the two places that set "reading" (resume, upload) so a poll
   *  landing before the next render still reads it. */
  const extractionStatusRef = useRef<"idle" | "reading" | "ready" | "failed">("idle");
  useEffect(() => {
    extractionStatusRef.current = extractionStatus;
  }, [extractionStatus]);
  const [extractionFailureReason, setExtractionFailureReason] = useState<string | null>(null);
  /** Page ranges that could not be read even after a chunk repair
   *  retry, when the status is "ready" with a partial read. The
   *  rest of the report is in; the banner below names the failed
   *  pages — never silently dropped (extraction fix, 2026-11-19). */
  const [extractionPartial, setExtractionPartial] = useState<{ startPage: number; endPage: number; reason: string; label?: string }[] | null>(null);
  const [extractionCounts, setExtractionCounts] = useState<{ accounts: number; inquiries: number; publicRecords: number } | null>(null);
  const [extractionUnattributed, setExtractionUnattributed] = useState(0);
  const [recap, setRecap] = useState<string[]>([]);
  const [completed, setCompleted] = useState(false);
  /** Report upload (VI.2): one merged 3-bureau file, or three
   *  separate files — restored 2026-11-20 per owner instruction
   *  (removed 2026-11-19, when reports moved to the home page
   *  only). The upload route + extraction polling below are
   *  unchanged; this only puts the upload box back on this step. */
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mergedInputRef = useRef<HTMLInputElement>(null);
  const [uploadMode, setUploadMode] = useState<"merged" | "separate">("merged");
  /** Bureau chosen in the separate-file form (controlled, so the
   *  per-page retake action can pre-select it). */
  const [separateBureau, setSeparateBureau] = useState<Bureau>("Experian");
  /** Per-page retake note (VI.2 step 5, S1-12). */
  const [retakeNote, setRetakeNote] = useState<string | null>(null);
  /** Storage outcome of the last report upload ("s3" /
   *  "session-only"), so the panel states what actually happened
   *  to the file bytes. */
  const [lastStored, setLastStored] = useState<string | null>(null);

  // Talking avatar (S1-06): cancel any in-progress speech when the
  // step changes or the page unmounts. Speech is tap-to-listen only
  // — never auto-played — and a missing Web Speech API fails silently.
  useEffect(() => {
    return () => {
      try {
        if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
      } catch {
        // Silent failure: the avatar is optional.
      }
    };
  }, [step]);

  const speakAvatar = useCallback(() => {
    try {
      if (typeof window === "undefined" || !("speechSynthesis" in window) || !rendered?.avatar_script) return;
      const synth = window.speechSynthesis;
      if (listening) {
        synth.cancel();
        setListening(false);
        return;
      }
      const utterance = new SpeechSynthesisUtterance(rendered.avatar_script);
      utterance.onend = () => setListening(false);
      utterance.onerror = () => setListening(false);
      synth.cancel();
      synth.speak(utterance);
      setListening(true);
    } catch {
      setListening(false);
    }
  }, [rendered?.avatar_script, listening]);

  /** Upload one identity image (S3-04b) to the shared session
   *  record: the file's bytes go to the private S3 bucket and the
   *  returned key is what drafting records. A failed upload leaves
   *  the enclosure unclaimed — attestation alone never makes a
   *  letter MAIL-READY, and there is no session-only fallback for
   *  identity images, so the error is shown as-is. The Documents
   *  page reads the same record, so the image shows as attached
   *  there too. */
  const uploadIdentityImage = useCallback(
    async (kind: IdentityKind, file: File) => {
      if (!sessionId) return;
      const field = kind === "photo-id" ? "photoId" : "proofOfAddress";
      setIdentityUploadError((prev) => ({ ...prev, [kind]: "" }));
      // B-M-3 (P1-4): client type/size pre-check — the 10 MB cap
      // and the accepted types are checked here, before the file is
      // base64-encoded or sent, so a too-large or HEIC file fails
      // fast with plain words instead of after a full upload.
      // WebP / HEIC / oversized photos become a JPEG the letter PDF
      // can embed, before the checks run (2026-11-22).
      file = await toEmbeddableImage(file);
      const preCheckError = checkIdentityFile(file);
      if (preCheckError) {
        setIdentityUploadError((prev) => ({ ...prev, [kind]: preCheckError }));
        return;
      }
      setIdentityUploading((prev) => ({ ...prev, [kind]: true }));
      try {
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
          reader.onerror = () => reject(new Error("Could not read the file."));
          reader.readAsDataURL(file);
        });
        const res = await fetch("/api/documents/identity-images", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, kind, fileName: file.name, fileType: file.type, fileData: base64 }),
        });
        const result = await readJsonResponse(res);
        if (result === null) {
          setIdentityUploadError((prev) => ({ ...prev, [kind]: "That upload did not go through. Try again." }));
          return;
        }
        if (!res.ok) {
          setIdentityUploadError((prev) => ({ ...prev, [kind]: result.error ?? "The image could not be stored." }));
          return;
        }
        setIdentityImages((prev) => ({
          ...prev,
          [field]: { s3Key: result.s3Key as string, fileName: result.fileName as string },
        }));
        setIdentityStored(result.stored ?? "stored");
      } catch {
        setIdentityUploadError((prev) => ({ ...prev, [kind]: "That upload did not go through. Try again." }));
      } finally {
        setIdentityUploading((prev) => ({ ...prev, [kind]: false }));
      }
    },
    [sessionId],
  );

  /** Remove one identity image from the shared session record, so
   *  it no longer attaches to any letter on either page. The S3
   *  object itself is not deleted (no delete in the S3 client);
   *  unreferenced, it is never read or attached again. */
  const removeIdentityImage = useCallback(
    async (kind: IdentityKind) => {
      if (!sessionId) return;
      const field = kind === "photo-id" ? "photoId" : "proofOfAddress";
      setIdentityUploadError((prev) => ({ ...prev, [kind]: "" }));
      try {
        const res = await fetch("/api/documents/identity-images", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId, kind }),
        });
        if (!res.ok) {
          const result = (await readJsonResponse(res)) ?? {};
          setIdentityUploadError((prev) => ({ ...prev, [kind]: result.error ?? "That image could not be removed." }));
          return;
        }
        setIdentityImages((prev) => ({ ...prev, [field]: null }));
      } catch {
        setIdentityUploadError((prev) => ({ ...prev, [kind]: "That image could not be removed. Try again." }));
      }
    },
    [sessionId],
  );

  // Post-core screen fields (consumer-typed; saved via /api/onboarding/contact).
  const [email, setEmail] = useState("");
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
  const emailBad = emailTouched && email.trim().length > 0 && !emailOk;
  const [accountPassword, setAccountPassword] = useState("");
  const [phone, setPhone] = useState("");
  const [textConsentChecked, setTextConsentChecked] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [lastName, setLastName] = useState("");
  const [street, setStreet] = useState("");
  const [city, setCity] = useState("");
  const [stateAbbr, setStateAbbr] = useState("");
  const [zip, setZip] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [ssnLastFour, setSsnLastFour] = useState("");
  // Identity-theft screening (letters step): prefilled from the saved
  // answer so a returning consumer is never asked twice.
  const [identityTheft, setIdentityTheft] = useState<"yes" | "no" | "unsure" | null>(null);
  /** Inline error for the date-of-birth / SSN-last-4 fields, shown
   *  under the fields when the contact route rejects a value. */
  const [identityError, setIdentityError] = useState<string | null>(null);
  const [previewBureau, setPreviewBureau] = useState<Bureau>("Experian");

  /** Forced Phase 1 (d): the session is minted asynchronously on
   *  mount. Until it lands, every button that saves through
   *  saveContact stays disabled — a fast Continue tap before the
   *  mint used to make saveContact throw "No session yet", and the
   *  error was then wiped by the late mount loadStep, so the
   *  consumer saw a swallowed error and a step that may not have
   *  saved. The server also gates on session existence (409, see
   *  app/api/onboarding/contact/route.ts), so a save can never
   *  throw for a missing session on either side. */
  const sessionMinted = sessionId !== null;

  const saveContact = useCallback(
    async (patch: Record<string, unknown>) => {
      if (!sessionId) throw new Error("No session yet.");
      const data = await postJson("/api/onboarding/contact", { sessionId, ...patch });
      // Funnel: registration completes the first time an email is on file.
      if (typeof patch.email === "string" && !contact?.email && (data.contact as SessionContact)?.email) track("registration_completed");
      if (typeof data.analyticsId === "string") identifyAnalyticsId(data.analyticsId);
      setContact(data.contact as SessionContact);
      if (data.identityIntake) setStageA2(data.identityIntake);
      return data.contact as SessionContact;
    },
    [sessionId, contact?.email],
  );

  // Stripe Checkout (3-day $0 trial, then $49/month, card required).
  // The trial starts when Stripe confirms.
  // Shown right under the checkout button — the page-level error
  // banner sits at the top, out of view on this long step.
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  // Which paywall to render: MyFreeScoreNow membership (default) or the
  // inherited Stripe trial. Server-decided (BILLING_PROVIDER).
  const [billingMode, setBillingMode] = useState<"mfsn" | "stripe" | null>(null);
  useEffect(() => {
    fetch("/api/billing/provider", { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => setBillingMode(d.provider === "stripe" ? "stripe" : "mfsn"))
      .catch(() => setBillingMode("mfsn"));
  }, []);
  const startCheckout = useCallback(async () => {
    if (!sessionId) throw new Error("No session yet.");
    track("checkout_started");
    const data = await postJson("/api/billing/checkout", { sessionId });
    window.location.assign(data.url as string);
  }, [sessionId]);
  useEffect(() => {
    if (!sessionId) return;
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get("checkout");
    const checkoutSession = params.get("checkout_session");
    if (!outcome) return;
    const clean = () => {
      params.delete("checkout");
      params.delete("checkout_session");
      window.history.replaceState(null, "", `${window.location.pathname}${params.toString() ? `?${params}` : ""}`);
    };
    if (outcome === "success" && checkoutSession) {
      postJson("/api/billing/confirm", { sessionId, checkoutSession })
        .then((data) => {
          track("payment_completed", { plan: "dispute-plan-monthly", trial: true });
          setContact(data.contact as SessionContact);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Your checkout could not be confirmed. Refresh to try again."))
        .finally(clean);
    } else {
      track("checkout_abandoned");
      setError("Checkout was cancelled. Your trial has not started.");
      clean();
    }
  }, [sessionId]);

  const advancePhase = useCallback((from: Phase, freshContact?: SessionContact) => {
    setPhase(nextUnfilledPhase(freshContact ?? contact, from));
  }, [contact]);

  /** P1-1 (F-2): background model refresh for the step on screen.
   *  Fires after the static fallback is shown; when the model render
   *  validates, swap it in — but only if the consumer is still on
   *  that step. Any failure (unconfigured, timeout, invalid output)
   *  keeps the static fallback: the refresh never errors the wizard.
   *  The model call itself is unchanged (same model, 30s timeout,
   *  4096-token cap, II.5 validation) — it moved off the advance
   *  path, it was not skipped. */
  const refreshModelRender = useCallback(async (id: string, stepId: StepId) => {
    try {
      const data = await postJson("/api/onboarding/step", {
        sessionId: id,
        stepId,
        modelRefresh: true,
      });
      if (data.rendered?.source === "model" && stepRef.current === stepId) {
        setRendered(data.rendered);
      }
    } catch {
      // Keep the static fallback already on screen.
    }
  }, []);

  const loadStep = useCallback(
    async (id: string, stepId: StepId, renderOnly = false) => {
      setLoading(true);
      setError(null);
      try {
        const data = await postJson("/api/onboarding/step", {
          sessionId: id,
          stepId,
          renderOnly,
        });
        setRendered(data.rendered);
        // The displayed step is the step that was requested and rendered,
        // not the session's current step (e.g. jumping back to the
        // documents step from the First Look card).
        setStep(stepId);
        setSelected([]);
        setText("");
        // The model refresh for this step fires from the
        // display-time effect below, not here: the mount-time
        // load of the welcome step runs while the account screen
        // is still up, and a refresh fired then never swapped in
        // live. See the effect.
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Resume a session started on the marketing page (?session=),
        // otherwise the session this tab already stored — a reload
        // or a header-nav visit used to mint a brand-new session
        // and orphan the completed one, so every downstream page
        // lost it. Otherwise start a new one.
        const params = new URLSearchParams(window.location.search);
        const resumeId = params.get("session") ?? readStoredOnboardingSessionId();
        let session: {
          sessionId: string;
          uploadSlots?: Slot[];
          uploadProgress?: UploadCardProgress | null;
          firstLook?: FirstLook | null;
          currentStep?: string;
          answeredSteps?: string[];
          completed?: boolean;
          contact?: SessionContact | null;
          identityIntake?: { status: string };
          identityImages?: {
            photoId: StoredIdentityImage | null;
            proofOfAddress: StoredIdentityImage | null;
          } | null;
        };
        // F-7: the extraction status for a session id. Best-effort —
        // null on any failure; the wizard continues without it.
        const fetchExtraction = async (id: string) => {
          try {
            const exRes = await fetch(`/api/onboarding/extraction?sessionId=${encodeURIComponent(id)}`);
            if (!exRes.ok) return null;
            return await readJsonResponse(exRes);
          } catch {
            return null;
          }
        };
        let exData: Record<string, any> | null = null;
        if (resumeId) {
          // F-7: the extraction id is the resume id, so the session
          // and extraction-status fetches run in parallel instead
          // of one waiting on the other.
          const exPromise = fetchExtraction(resumeId);
          const res = await fetch(`/api/onboarding/session?id=${encodeURIComponent(resumeId)}`);
          if (res.ok) {
            const resumed = await readJsonResponse(res);
            if (resumed && typeof resumed.sessionId === "string") {
              session = resumed as typeof session;
              // The marketing upload redirects with ?stored= — the
              // storage disclosure the upload screen cannot show,
              // because the redirect replaces it in the same tick.
              // Show it here, on the landing screen.
              const stored = params.get("stored");
              if (isStoredValue(stored)) {
                setNote("Your report was uploaded and stored securely.");
              } else if (stored === "session-only") {
                setNote(
                  "Your report was uploaded — stored for this session only. Secure cloud storage is not connected yet, so nothing is stored in the cloud.",
                );
              }
            } else {
              // A non-JSON answer is treated like a broken link:
              // start fresh rather than crashing on the parse.
              setNote("That session link didn't work, so we started a fresh one.");
              session = await postJson("/api/onboarding/session", {});
            }
          } else {
            setNote("That session link didn't work, so we started a fresh one.");
            session = await postJson("/api/onboarding/session", {});
          }
          // The parallel fetch was for the resumed session; a fresh
          // session minted above has no extraction under the resume
          // id, so it gets its own fetch instead.
          exData =
            session.sessionId === resumeId ? await exPromise : await fetchExtraction(session.sessionId);
        } else {
          session = await postJson("/api/onboarding/session", {});
          exData = await fetchExtraction(session.sessionId);
          track("registration_started");
        }
        if (cancelled) return;
        setSessionId(session.sessionId);
        // Keep the id in the tab so navigation, reload, and the
        // downstream pages all resolve this same session.
        storeOnboardingSessionId(session.sessionId);
        setSlots(session.uploadSlots ?? []);
        setProgressLabel(session.uploadProgress?.label ?? "");
        setUploadCard(session.uploadProgress ?? null);
        setFirstLook(session.firstLook ?? null);
        // Stored identity images (S3-04b): the shared record, so a
        // license uploaded on the Documents page already shows as
        // attached here on resume.
        if (session.identityImages) {
          setIdentityImages({
            photoId: session.identityImages.photoId ?? null,
            proofOfAddress: session.identityImages.proofOfAddress ?? null,
          });
          if (session.identityImages.photoId || session.identityImages.proofOfAddress) {
            setIdentityStored("stored");
          }
        }
        // Stage A2 (II.6): resume shows the intake's next action.
        setStageA2(
          session.identityIntake
            ? {
                status: session.identityIntake.status,
                nextAction:
                  session.identityIntake.status === "open"
                    ? "Next: complete identity intake and consent — your name, address, and permissions for the next steps."
                    : null,
              }
            : null,
        );
        // Resume an in-flight extraction: if the report was still
        // being read when the consumer left, pick the poll back up.
        // (F-7: the status was fetched in parallel with the session
        // above; this only applies the result.)
        if (exData && !cancelled) {
          extractionStatusRef.current = exData.status ?? "idle";
          setExtractionStatus(exData.status ?? "idle");
          setExtractionCounts(exData.counts ?? null);
          setExtractionFailureReason(exData.failureReason ?? null);
          setExtractionUnattributed(typeof exData.unattributed === "number" ? exData.unattributed : 0);
          if (Array.isArray(exData.slots)) setSlots(exData.slots);
          if (exData.progress && typeof exData.progress.label === "string") {
            setUploadCard(exData.progress as UploadCardProgress);
            setProgressLabel(exData.progress.label);
          }
        }
        // Merge over defaults so a contact saved before dateOfBirth
        // / ssnLastFour existed never leaves those fields undefined.
        const savedContact = {
          ...emptyContact(),
          ...(session.contact ?? {}),
          trial: { ...emptyContact().trial, ...(session.contact?.trial ?? {}) },
        };
        setContact(savedContact);
        if (savedContact.identityTheft) setIdentityTheft(savedContact.identityTheft);
        if (session.completed) {
          setCompleted(true);
          setPhase(nextUnfilledPhase(savedContact, "letters"));
          setStep("complete");
        } else if (!savedContact.email) {
          setPhase("account");
        } else {
          setPhase("core");
        }
        const current = (session.currentStep ?? "welcome") as StepId;
        // If the session already has answers, resume at its saved step
        // by loading the cached render; otherwise render the first step.
        const answered = session.answeredSteps as string[];
        if (answered.includes(current)) {
          const res = await fetch(
            `/api/onboarding/step?sessionId=${session.sessionId}&stepId=${current}`,
          );
          if (res.ok) {
            const data = await readJsonResponse(res);
            if (data) {
              setRendered(data.rendered);
              setStep(current);
              return;
            }
          }
        }
        await loadStep(session.sessionId, current, true);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not start onboarding.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadStep]);

  /** P1-1 (F-2) follow-up — wizard fix 2026-11-21: the model
   *  refresh fires when the step is actually on screen. Before,
   *  loadStep fired it for the welcome step at mount, while the
   *  account screen was still up; the ~9s model call then spanned
   *  the account→core transition and the swap never landed on
   *  Step 1 — never observed working live (02:51, 15:06, 16:17
   *  walks), while Step 2, refreshed after an answer with the
   *  consumer watching, swapped in 02:51. Now every step's
   *  refresh fires here, once per step per page session, the
   *  moment its render is on screen in the core phase; an answer
   *  change clears the later steps (see submitStep), so an edited
   *  answer re-triggers a fresh refresh downstream. This also
   *  covers the resumed-session branch, which fires no refresh
   *  of its own. */
  useEffect(() => {
    if (phase !== "core" || !sessionId || !rendered) return;
    if (refreshedStepsRef.current.has(step)) return;
    refreshedStepsRef.current.add(step);
    void refreshModelRender(sessionId, step);
  }, [phase, step, sessionId, rendered, refreshModelRender]);

  const refreshFirstLook = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/onboarding/first-look?sessionId=${id}`);
      if (res.ok) {
        const data = await readJsonResponse(res);
        if (data) setFirstLook(data.firstLook);
      }
    } catch {
      // First Look is best-effort; the wizard continues without it.
    }
  }, []);

  /** One extraction-status poll. Returns the status it observed, so
   *  the polling effect knows when to stop. On "ready" the First
   *  Look is refreshed from the real rows the pipeline just stored.
   *  B-M-5 (P1-4): a poll that cannot reach the server, or gets a
   *  non-JSON answer, keeps the current state and returns
   *  "reading" — the next tick retries instead of silently
   *  abandoning the read. A poll that reports "idle" while a read
   *  is in flight is a failure, not a stop: the read ended without
   *  a result, so the status becomes "failed" with a plain-words
   *  retry instead of leaving First Look permanently missing. */
  const pollExtraction = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/onboarding/extraction?sessionId=${encodeURIComponent(id)}`);
      if (!res.ok) return "reading" as const;
      const data = await readJsonResponse(res);
      if (!data) return "reading" as const;
      const rp = data.readProgress && typeof data.readProgress.percent === "number" ? (data.readProgress as ReadProgressView) : null;
      setReadProgress(rp);
      // One report finishing marks the session "ready" while the
      // others are still being read: keep reading (and polling)
      // until every page of every report is in (2026-11-22).
      const rawStatus = (data.status ?? "idle") as "idle" | "reading" | "ready" | "failed";
      const status = rawStatus === "ready" && rp && rp.percent < 100 ? ("reading" as const) : rawStatus;
      if (status === "idle" && extractionStatusRef.current === "reading") {
        setExtractionStatus("failed");
        setExtractionFailureReason(
          "The read stopped before it finished. Upload the file again to retry — your earlier report stays saved.",
        );
        return "failed" as const;
      }
      setExtractionStatus(status);
      setExtractionCounts(data.counts ?? null);
      setExtractionFailureReason(data.failureReason ?? null);
      setExtractionPartial(Array.isArray(data.partial) ? data.partial : null);
      setExtractionUnattributed(typeof data.unattributed === "number" ? data.unattributed : 0);
      // Detection results land on the slots (S1-12): bureau, report
      // date/number, page count, unreadable pages.
      if (Array.isArray(data.slots)) setSlots(data.slots);
      // Read-aware card (defect 1, 2026-11-21, second half): the
      // poll used to refresh the slots but never the headline, so
      // the card kept the upload-time "3 of 3 uploaded" after the
      // read. The extraction route now returns the same progress
      // object as the session summary, and the headline/count
      // refresh from it on every tick.
      if (data.progress && typeof data.progress.label === "string") {
        setUploadCard(data.progress as UploadCardProgress);
        setProgressLabel(data.progress.label);
      }
      if (status === "ready") await refreshFirstLook(id);
      return status;
    } catch {
      // A failed poll keeps the current state; the next tick retries.
      return "reading" as const;
    }
  }, [refreshFirstLook]);

  // Poll while a report is being read; stop on ready / failed /
  // idle. A timeout chain, not an interval (B-M-5, P1-4): the next
  // tick is scheduled only after the previous poll settles, so a
  // slow poll can never overlap the next one — and the resume fetch
  // (which already returned the current status) is never
  // immediately re-fetched: the first tick lands a full 3s after
  // polling starts.
  useEffect(() => {
    if (extractionStatus !== "reading" || !sessionId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (stopped) return;
      const status = await pollExtraction(sessionId);
      if (stopped) return;
      if (status !== "reading") return;
      timer = setTimeout(tick, 3000);
    };
    timer = setTimeout(tick, 3000);
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [extractionStatus, sessionId, pollExtraction]);

  /** Per-page retake (VI.2 step 5, S1-12): pre-selects the bureau
   *  and the separate-file form, so the consumer uploads a clear
   *  photo of that page. It replaces that bureau's file; the other
   *  reports stay as they are. */
  const retakePage = useCallback((bureau: string, page: number) => {
    setUploadMode("separate");
    setSeparateBureau(bureau as Bureau);
    setRetakeNote(
      `Retake page ${page} of your ${bureau} report — upload a clear photo of that page. It replaces the ${bureau} file; your other reports stay as they are.`,
    );
  }, []);

  /** Upload one report file (merged, or one bureau's file): the
   *  bytes go to POST /api/onboarding/upload, which stores them
   *  and starts the extraction read; this page polls the
   *  extraction status until the report is read. Upload never
   *  blocks Continue — "Got it" still advances with nothing
   *  selected. No `capture` attribute on the file inputs (see the
   *  panel below): iOS must offer Files, Photos, or camera. */
  const uploadFile = useCallback(
    async (file: File, merged = false) => {
      if (!sessionId) return;
      // B-M-4 (P1-4): client type/size pre-check — the same check
      // the home-page upload already does (P0-5). A wrong file is
      // refused before a byte is base64-encoded or sent, and a file
      // whose browser reports no type is judged by its extension.
      // The check is reportFileRejection, shared with the picker
      // and the drag-and-drop path (P2-7), so a dropped file gets
      // exactly the same rejection as a picked one.
      const rejection = reportFileRejection(file);
      if (rejection) {
        setError(rejection);
        return;
      }
      setLoading(true);
      setError(null);
      const sizeBucket = file.size < 1e6 ? "<1MB" : file.size < 5e6 ? "1-5MB" : ">5MB";
      track("upload_started", { mode: merged ? "merged" : "separate", size: sizeBucket });
      try {
        // Send the file bytes (base64) so the server can store them
        // in private cloud storage when configured; without bytes
        // the upload is metadata only and recorded "session-only".
        const buf = new Uint8Array(await file.arrayBuffer());
        let binary = "";
        const CHUNK = 0x8000;
        for (let i = 0; i < buf.length; i += CHUNK) {
          binary += String.fromCharCode(...buf.subarray(i, i + CHUNK));
        }
        const data = await postJson("/api/onboarding/upload", {
          sessionId,
          ...(merged ? { merged: true } : { bureau: separateBureau }),
          fileName: file.name,
          fileType: typeForReportFile(file),
          fileSizeBytes: file.size,
          fileData: btoa(binary),
        });
        setSlots(data.slots);
        track("upload_completed", { mode: merged ? "merged" : "separate", stored: String(data.upload?.stored ?? "unknown") });
        setProgressLabel(data.progress.label);
        setUploadCard(data.progress as UploadCardProgress);
        setLastStored(data.upload?.stored ?? null);
        setFirstLook(data.firstLook);
        if (data.firstLook?.status === "ready") {
          await refreshFirstLook(sessionId);
        }
        // The upload route returns extractionStatus "reading": start
        // polling immediately (one fast poll, then the 3s interval)
        // so a quick read shows without waiting for the first tick.
        if (data.extractionStatus === "reading") {
          extractionStatusRef.current = "reading";
          setExtractionStatus("reading");
          setExtractionFailureReason(null);
          await pollExtraction(sessionId);
        }
      } catch (e) {
        track("upload_failed", { mode: merged ? "merged" : "separate" });
        setError(e instanceof Error ? e.message : "That upload did not go through. Try again.");
      } finally {
        setLoading(false);
      }
    },
    [sessionId, refreshFirstLook, pollExtraction, separateBureau],
  );

  const submitStep = useCallback(
    async (stepId: StepId, quickReplies: string[], value: string, skipped = false) => {
      if (!sessionId) return;
      setLoading(true);
      setError(null);
      setNote(null);
      try {
        const data = await postJson("/api/onboarding/step", {
          sessionId,
          stepId,
          quickReplies,
          text: value,
          skipped,
        });
        if (data.note) setNote(data.note);
        if (data.stageA2) setStageA2(data.stageA2);
        if (data.rendered) {
          // Stay on the answered step's render until the user moves on;
          // the server already advanced currentStep.
          setRendered(data.rendered);
        }
        // P1-1 (F-2): the answer just saved can change what the model
        // says on every later step, so their refreshes run again when
        // those steps are reached; the answered step itself keeps its
        // entry (its model render, if any, is replaced by the fresh
        // static render above, and back navigation reads that).
        for (const later of STEP_ORDER.slice(STEP_ORDER.indexOf(stepId) + 1)) {
          refreshedStepsRef.current.delete(later);
        }
        if (data.completed) {
          setCompleted(true);
          setRecap(data.recap ?? []);
          setStep("complete");
          if (data.rendered) setRendered(data.rendered);
          // Core done — move to the first post-core screen still
          // missing its data (letters, texts, trial, notifications).
          setPhase(nextUnfilledPhase(contact, "letters"));
        } else if (data.currentStep && data.currentStep !== stepId) {
          await loadStep(sessionId, data.currentStep as StepId, true);
        } else {
          setStep(stepId);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
      } finally {
        setLoading(false);
      }
    },
    [sessionId, loadStep, contact],
  );

  const goBack = useCallback(async () => {
    if (!sessionId) return;
    const i = STEP_ORDER.indexOf(step);
    if (i <= 0) return;
    const prev = STEP_ORDER[i - 1];
    setLoading(true);
    try {
      const res = await fetch(`/api/onboarding/step?sessionId=${sessionId}&stepId=${prev}`);
      if (res.ok) {
        const data = await readJsonResponse(res);
        if (data) {
          setRendered(data.rendered);
          setStep(prev);
          setSelected([]);
          setText("");
        } else {
          await loadStep(sessionId, prev, true);
        }
      } else {
        await loadStep(sessionId, prev, true);
      }
    } finally {
      setLoading(false);
    }
  }, [sessionId, step, loadStep]);

  const stepIndex = STEP_ORDER.indexOf(step);
  const progressPct = Math.round(((stepIndex + 1) / STEP_ORDER.length) * 100);

  // B-m-7: a crisis render is the static care response (headline "Help
  // is here, and you matter", 988 Lifeline) — the server holds the
  // step, so Skip would only re-render the crisis message. Back stays
  // as the way out.
  const isCrisisRender = rendered?.headline === "Help is here, and you matter";

  // The preview shows the values being typed, falling back to the
  // saved contact: it used to read the saved contact only, so a
  // name or address typed here never appeared until it was saved
  // (only the date of birth, which already fell back to the live
  // value, updated as typed).
  const senderName = [firstName || contact.mailingFirstName, middleName || contact.mailingMiddleName, lastName || contact.mailingLastName]
    .filter(Boolean)
    .join(" ");
  const senderAddress = [
    street || contact.mailingStreet,
    [(city || contact.mailingCity), (stateAbbr || contact.mailingState)].filter(Boolean).join(", "),
    zip || contact.mailingZip,
  ]
    .filter(Boolean)
    .join(" · ");

  const goToCoreDocuments = () => {
    setPhase("core");
    void loadStep(sessionId ?? "", "documents", true);
  };

  // Account step: the page is the signup experience; hide the app hero.
  useEffect(() => {
    document.body.classList.toggle("ob-entry-mode", phase === "account");
    return () => document.body.classList.remove("ob-entry-mode");
  }, [phase]);
  useEffect(() => {
    document.body.classList.toggle("ob-sheet-open", sheetOpen);
    if (!sheetOpen) return;
    const t = window.setTimeout(() => document.getElementById("account-email")?.focus(), 60);
    const trap = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const panel = document.querySelector(".ob-sheet__panel");
      const f = panel?.querySelectorAll<HTMLElement>("a[href],button:not([disabled]),input:not([disabled])");
      if (!f || f.length === 0) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", trap);
      document.body.classList.remove("ob-sheet-open");
    };
  }, [sheetOpen]);

  return (
    <main id="main-content" className={`mx-auto px-4 ${phase === "account" ? "ob-wide max-w-6xl py-2" : "max-w-2xl py-8"}`}>
      {phase !== "account" && (
        <p className="text-sm text-chrome">
          Onboarding takes about four minutes, plus the time to read your
          reports. Your answers shape your plan, and you can skip any step.
        </p>
      )}

      {error && phase !== "account" && (
        <p role="alert" className="mt-6 rounded-[28px] border border-neon/50 bg-neon/10 p-4 text-sm text-graphite">
          {error}
        </p>
      )}
      {note && <p className="mt-6 rounded-[28px] glass-panel p-4 text-sm text-chrome">{note}</p>}

      {/* ---------------------------------------------------------- */}
      {/* Account — your email (first screen, before the core steps). */}
      {/* ---------------------------------------------------------- */}
      {phase === "account" && (
        <>
        <Experience onStart={openSheet} />
        {portalReady && createPortal(
        <div
          className="ob-sheet"
          hidden={!sheetOpen}
          role="dialog"
          aria-modal="true"
          aria-labelledby="ob-sheet-title"
          onKeyDown={(e) => e.key === "Escape" && closeSheet()}
          onClick={(e) => e.target === e.currentTarget && closeSheet()}
        >
        <form className="ob-sheet__panel" noValidate onSubmit={(e) => e.preventDefault()}>
        <section id="ob-form" className="ob-form-card">
          <button type="button" className="ob-sheet__close" aria-label="Close" onClick={closeSheet}>
            ×
          </button>
          <ol className="ob-form-steps" aria-label="Step 1 of 4: open your file">
            <li className="is-on">Open file</li>
            <li>Upload reports</li>
            <li>Audit</li>
            <li>Your findings</li>
          </ol>
          <p className="text-sm font-semibold text-neon">Create your account</p>
          <h2 id="ob-sheet-title" className="glass-step-head mt-2 text-2xl font-bold">Open your enforcement file</h2>
          <StepRender name="account" className="mt-4" />
          {error && (
            <p role="alert" className="ob-field-err mt-3">
              {error}
            </p>
          )}
          <p className="mt-3 text-chrome">
            Your email is where we&apos;ll send your findings, your letters,
            and your case updates. Your password keeps your case yours.
          </p>
          <label className="mt-6 block text-sm font-medium" htmlFor="account-email">
            Email address
          </label>
          <input
            id="account-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => setEmailTouched(true)}
            placeholder="you@example.com"
            required
            aria-invalid={emailBad}
            aria-describedby={emailBad ? "account-email-err" : undefined}
            className="mt-2 w-full rounded-[28px] glass-panel px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
          />
          {emailBad && (
            <p id="account-email-err" className="ob-field-err">
              Enter a full email address, like name@example.com.
            </p>
          )}
          <label className="mt-4 block text-sm font-medium" htmlFor="account-password">
            Create a password
          </label>
          <div className="ob-pwwrap">
          <input
            id="account-password"
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            minLength={10}
            value={accountPassword}
            onChange={(e) => setAccountPassword(e.target.value)}
            aria-describedby="account-password-hint account-password-req"
            required
            className="mt-2 w-full rounded-[28px] glass-panel px-3 py-3 pr-20 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
          />
          <button type="button" className="ob-pwtoggle" aria-pressed={showPassword} onClick={() => setShowPassword((v) => !v)}>
            {showPassword ? "Hide" : "Show"}
          </button>
          </div>
          <p id="account-password-hint" className="mt-1 text-xs text-chrome">
            At least 10 characters. You&apos;ll use it to sign in to your case from any phone or computer.
          </p>
          <ul id="account-password-req" className="ob-pwreq" aria-live="polite">
            <li className={accountPassword.length >= 10 ? "is-ok" : undefined}>
              At least 10 characters{accountPassword.length > 0 && accountPassword.length < 10 ? ` (${10 - accountPassword.length} more)` : ""}
            </li>
            <li className={accountPassword.length > 0 && accountPassword.toLowerCase() !== email.trim().toLowerCase() ? "is-ok" : undefined}>Not the same as your email</li>
          </ul>
          <button
            type="submit"
            disabled={loading || !sessionMinted || !emailOk || accountPassword.length < 10 || accountPassword.toLowerCase() === email.trim().toLowerCase()}
            onClick={async (ev) => {
              ev.preventDefault();
              setLoading(true);
              setError(null);
              try {
                await saveContact({ email: email.trim() });
                // Sign-in password (2026-11-22): lets the customer come
                // back on any device. Saved after the email so the
                // account and the contact email always match.
                const res = await fetch("/api/account/password", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ sessionId, email: email.trim(), password: accountPassword }),
                });
                const data = (await res.json().catch(() => ({}))) as { error?: string };
                if (!res.ok) throw new Error(data.error ?? "Your password did not save. Try again.");
                if (sessionId) storeSignedInSessionId(sessionId);
                setAccountPassword("");
                track("signup_completed", { from: sheetFrom });
                setSheetOpen(false);
                setPhase("core");
                window.scrollTo({ top: 0 });
              } catch (e) {
                setError(e instanceof Error ? e.message : "That email did not save. Try again.");
              } finally {
                setLoading(false);
              }
            }}
            className="mt-4 w-full rounded-[28px] glass-btn-primary px-5 py-3 font-semibold text-white shadow-glow focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
          >
            {loading ? "Opening your file…" : "Open my free file"}
          </button>
          <ul className="ob-form-trust">
            <li>No card</li>
            <li>No credit pull</li>
            <li>You approve every letter</li>
          </ul>
          <p className="mt-3 text-sm text-chrome">
            By continuing you agree to the{" "}
            <Link href="/terms" className="text-neon underline">
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link href="/privacy" className="text-neon underline">
              Privacy Policy
            </Link>
            . Already have an account?{" "}
            <Link href="/sign-in" className="text-neon underline">
              Sign in
            </Link>
            .
          </p>
        </section>
        </form>
        </div>,
        document.body,
        )}
        </>
      )}

      {/* ---------------------------------------------------------- */}
      {/* Core — the seven model steps, one question at a time.       */}
      {/* ---------------------------------------------------------- */}
      {phase === "core" && (
        <>
          {/* Progress dots (II.2) — one dot per core step. */}
          <div className="mt-6" aria-label="Onboarding progress">
            <div className="flex justify-between text-xs text-chrome">
              <span>
                Step {stepIndex + 1} of {STEP_ORDER.length} — {STEP_LABELS[step]}
              </span>
              <span>{rendered ? `${rendered.minutes_remaining} min left` : ""}</span>
            </div>
            <ol className="mt-3 flex items-center gap-2" aria-label="Steps">
              {STEP_ORDER.map((s, i) => {
                const dotClass = `block h-3 w-3 rounded-full transition motion-reduce:transition-none ${
                  i < stepIndex
                    ? "glass-btn-primary"
                    : i === stepIndex
                      ? "bg-neonSoft ring-2 ring-neon ring-offset-2 ring-offset-white shadow-glowSm"
                      : "glass-panel ring-1 ring-chrome/40"
                }`;
                const label = `${STEP_LABELS[s]}${i === stepIndex ? " (current step)" : i < stepIndex ? " (completed)" : ""}`;
                return (
                  <li key={s}>
                    {i < stepIndex ? (
                      // Completed dots jump to that step (B-m-1): the
                      // render-only load records nothing, and answering
                      // the revisited step is treated as an edit — the
                      // server holds currentStep, so submitting returns
                      // the consumer to the furthest step reached.
                      <button
                        type="button"
                        aria-label={label}
                        onClick={() => void loadStep(sessionId ?? "", s, true)}
                        className={dotClass}
                      />
                    ) : (
                      // Current and future steps are not navigable —
                      // they are spans, not buttons, so tapping one
                      // does nothing instead of looking like a dead
                      // button.
                      <span aria-label={label} className={dotClass} />
                    )}
                  </li>
                );
              })}
              <li className="ml-2 text-xs text-chrome">{progressPct}%</li>
            </ol>
          </div>

          {/* First Look card (VI.1) — above the current step when ready. */}
          {firstLook && (
            <section aria-label="First Look" className="glass-panel--bright glass-sweep mt-6 rounded-[28px] border border-neon/40 glass-panel p-4 shadow-glowSm">
              <h2 className="text-lg font-semibold">First Look</h2>
              {firstLook.status === "ready" && firstLook.payload ? (
                <>
                  <p className="mt-2 text-sm">
                    {firstLook.payload.reports_received.length} of 3 uploaded —{" "}
                    {firstLook.payload.reports_received.join(", ")} read — {firstLook.payload.accounts_found} accounts found,{" "}
                    {firstLook.payload.negative_items_found} negative items, {firstLook.payload.items_to_investigate} things to
                    investigate.
                  </p>
                  {/* Beyond account rows (chain fix round 2): a completed
                      read can hold inquiries, public records, items
                      under review, and accounts whose number was never
                      printed — all of them belong on this card, or the
                      card would read empty for a read that found them. */}
                  {(firstLook.payload.inquiries_found ?? 0) > 0 || (firstLook.payload.public_records_found ?? 0) > 0 ? (
                    <p className="mt-1 text-sm">
                      {(firstLook.payload.inquiries_found ?? 0) > 0 &&
                        `${firstLook.payload.inquiries_found} ${firstLook.payload.inquiries_found === 1 ? "inquiry" : "inquiries"}`}
                      {(firstLook.payload.inquiries_found ?? 0) > 0 && (firstLook.payload.public_records_found ?? 0) > 0 && ", "}
                      {(firstLook.payload.public_records_found ?? 0) > 0 &&
                        `${firstLook.payload.public_records_found} ${firstLook.payload.public_records_found === 1 ? "public record" : "public records"}`}
                      .
                    </p>
                  ) : null}
                  {(firstLook.payload.accounts_missing_identifier ?? 0) > 0 && (
                    <p className="mt-1 text-sm">
                      {firstLook.payload.accounts_missing_identifier}{" "}
                      {firstLook.payload.accounts_missing_identifier === 1 ? "account has" : "accounts have"} no account number
                      printed on the report — listed in your audit for review.
                    </p>
                  )}
                  {(firstLook.payload.items_under_review ?? 0) > 0 && (
                    <div className="mt-2 text-sm">
                      <p>
                        {firstLook.payload.items_under_review}{" "}
                        {firstLook.payload.items_under_review === 1 ? "item" : "items"} could not be matched to a bureau —
                        listed in your audit for review:
                      </p>
                      <ul className="mt-1 space-y-1">
                        {(firstLook.payload.under_review_examples ?? []).map((item) => (
                          <li key={item.description}>
                            <span className="font-medium">{item.description}</span>
                            {item.reason ? `: ${item.reason}` : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {/* Report dates, as detected from the files (VI.1):
                      shown only for bureaus that have one — never guessed. */}
                  {firstLook.payload.report_dates &&
                    firstLook.payload.reports_received.some((b) => firstLook.payload?.report_dates?.[b]) && (
                      <p className="mt-1 text-sm text-chrome">
                        {firstLook.payload.reports_received
                          .filter((b) => firstLook.payload?.report_dates?.[b])
                          .map((b) => `${b} report dated ${formatReportDate(firstLook.payload!.report_dates![b])}`)
                          .join("; ")}
                        .
                      </p>
                    )}
                  {firstLook.payload.items_to_investigate === 0 ? (
                    <p className="mt-2 text-sm">No obvious conflicts in this report. The full audit goes deeper.</p>
                  ) : (
                    <ul className="mt-2 space-y-1 text-sm">
                      {firstLook.payload.examples.map((ex) => (
                        <li key={ex.account}>
                          <span className="font-medium">{ex.account}:</span> {ex.plain}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-2 text-xs text-chrome">
                    This is a first look at the reports received so far. The full audit compares all three bureaus and may
                    also show that some of these are reported correctly. Nothing here is disputed yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => loadStep(sessionId ?? "", "documents", true)}
                    className="mt-3 rounded-[28px] glass-btn-primary px-4 py-2 text-sm font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    Add my other reports
                  </button>
                </>
              ) : (
                <p className="mt-2 text-sm">
                  Your first look is being prepared. It appears here when your first report has been read.
                </p>
              )}
            </section>
          )}

          {loading && !rendered ? (
            <div aria-busy="true" className="mt-8 animate-pulse motion-reduce:animate-none space-y-3">
              <div className="h-6 w-2/3 rounded-[28px] glass-panel" />
              <div className="h-4 w-full rounded-[28px] glass-panel" />
              <div className="h-4 w-5/6 rounded-[28px] glass-panel" />
              <div className="h-4 w-4/6 rounded-[28px] glass-panel" />
              <p className="text-sm text-chrome">Loading your step…</p>
            </div>
          ) : rendered ? (
            <section aria-live="polite" className="mt-8">
              <h1 className="glass-step-head text-2xl font-bold">{rendered.headline}</h1>
              {/* Header illustration for this core step (the documents
                  step renders none here — it already has its two
                  identity illustrations below). */}
              <div className="mt-4">
                <WizardStepRender step={step} />
              </div>
              {/* Talking avatar (S1-06, optional): reads the step's
                  avatar_script aloud — and only that script — when
                  tapped. Never auto-plays; fails silently when the
                  Web Speech API is unavailable. */}
              {rendered.avatar_script && (
                <button
                  type="button"
                  onClick={speakAvatar}
                  aria-label={listening ? "Stop listening" : "Listen to this step"}
                  className="mt-3 rounded-full border border-neon/50 px-4 py-2 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
                >
                  {listening ? "Stop listening" : "Listen to this step"}
                </button>
              )}
              {rendered.message.split("\n\n").map((para, i) => (
                <p key={i} className="mt-4 text-chrome">
                  {para}
                </p>
              ))}
              {rendered.first_look_line && (
                <p className="mt-4 rounded-[28px] glass-panel p-3 text-sm">{rendered.first_look_line}</p>
              )}
              <ul className="mt-4 space-y-1 text-sm">
                {rendered.key_points.map((k) => (
                  <li key={k}>• {k}</li>
                ))}
              </ul>

              {step === "complete" && (
                <div className="mt-6 rounded-[28px] glass-panel p-4">
                  {completed && recap.length > 0 && (
                    <>
                      <h2 className="font-semibold">Your plan, in your words</h2>
                      <ul className="mt-2 space-y-1 text-sm text-chrome">
                        {recap.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  <h2 className="mt-4 font-semibold">Your first steps</h2>
                  <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
                    {rendered.action_items.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ol>
                  {/* Stage A2 (II.6, S1-20): the identity intake +
                      consent step that opened when the wizard was
                      skipped or completed. */}
                  {stageA2?.status === "open" && stageA2.nextAction && (
                    <p className="mt-4 rounded-[28px] border border-neon/40 glass-panel p-3 text-sm">{stageA2.nextAction}</p>
                  )}
                </div>
              )}

              {/* Identity upload boxes at the documents step (VI.2). */}
              {step === "documents" && !completed && (
                <div className="mt-6 rounded-[28px] border border-chrome/30 glass-panel p-4">
                  <h2 className="font-semibold">Your documents</h2>
                  <p className="mt-1 text-sm text-chrome">
                    A photo from your phone works for both. iPhone photos save as HEIC by default, and HEIC
                    doesn&rsquo;t upload yet — if yours won&rsquo;t upload, open it in Photos, save or share
                    it as a JPG, then upload the JPG.{" "}
                    {isStoredValue(identityStored)
                      ? "Your documents are stored securely in private cloud storage."
                      : "Uploads are stored securely in private cloud storage — if it is not connected yet, the upload will say so and nothing is stored."}
                  </p>

                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <IdentityUploadBox
                      kind="photo-id"
                      title="Driver's license"
                      description="A clear photo or scan of the front of your license. JPG, PNG, or WebP, up to 10 MB."
                      illustration={<DriversLicenseIllustration />}
                      stored={identityImages.photoId}
                      uploading={identityUploading["photo-id"]}
                      error={identityUploadError["photo-id"]}
                      inputRef={photoIdInputRef}
                      onUpload={uploadIdentityImage}
                      onRemove={removeIdentityImage}
                    />
                    <IdentityUploadBox
                      kind="proof-of-address"
                      title="Utility bill"
                      description="A utility bill dated within 60 days — electric, gas, water, or internet. JPG, PNG, or WebP, up to 10 MB."
                      illustration={<UtilityBillIllustration />}
                      stored={identityImages.proofOfAddress}
                      uploading={identityUploading["proof-of-address"]}
                      error={identityUploadError["proof-of-address"]}
                      inputRef={proofOfAddressInputRef}
                      onUpload={uploadIdentityImage}
                      onRemove={removeIdentityImage}
                    />
                  </div>

                  {/* Credit-report upload (VI.2) — restored
                      2026-11-20 per owner instruction (removed
                      2026-11-19, when reports moved to the home
                      page only). One merged 3-bureau file, or three
                      separate files. No `capture` attribute on the
                      file inputs — with capture set, iOS opens the
                      camera directly; without it the picker offers
                      Files, Photos, or camera. */}
                  <div className="mt-4 rounded-[28px] border border-chrome/30 glass-panel p-4">
                    <h2 className="font-semibold">Upload a report</h2>
                    <p className="mt-1 text-sm text-chrome">
                      {/* Headline from the read-aware card (defect 1,
                          2026-11-21, second half): the label counts
                          bureaus actually read — "1 of 3 uploaded"
                          after a single-bureau merged file — and
                          "File received" while a merged file is
                          still being read, never "3 of 3 uploaded"
                          before any bureau is read. */}
                      {progressLabel || "0 of 3 uploaded"}
                      {uploadCard?.reading
                        ? " — reading your reports…"
                        : " — one report is enough to start."}{" "}
                      {isStoredValue(lastStored)
                        ? "Your report is stored securely in private cloud storage."
                        : lastStored === "session-only"
                          ? "Held for this session only; storage is not connected yet, so nothing is stored in the cloud."
                          : "Files are stored securely in private cloud storage when it is connected; otherwise they are held for this session only."}
                    </p>

                    <div className="mt-4 flex gap-2" role="tablist" aria-label="Upload form">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={uploadMode === "merged"}
                        onClick={() => setUploadMode("merged")}
                        className={`rounded-full px-4 py-2 text-sm font-semibold ${
                          uploadMode === "merged" ? "glass-btn-primary text-white shadow-glowSm" : "border border-chrome/40"
                        }`}
                      >
                        One merged file
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={uploadMode === "separate"}
                        onClick={() => setUploadMode("separate")}
                        className={`rounded-full px-4 py-2 text-sm font-semibold ${
                          uploadMode === "separate" ? "glass-btn-primary text-white shadow-glowSm" : "border border-chrome/40"
                        }`}
                      >
                        Three separate files
                      </button>
                    </div>

                    {uploadMode === "merged" ? (
                      <>
                        <p className="mt-3 text-sm text-chrome">
                          One file with Experian, Equifax, and TransUnion in it.{" "}
                          {uploadCard?.readSettled
                            ? uploadCard.received.length === 3
                              ? "All three bureaus were found in this file."
                              : uploadCard.received.length > 0
                                ? `${uploadCard.received.join(", ")} found in this file. ${uploadCard.perBureau
                                    .filter((b) => b.state === "not-received")
                                    .map((b) => b.bureau)
                                    .join(", ")} ${uploadCard.perBureau.filter((b) => b.state === "not-received").length === 1 ? "was" : "were"} not in it — add ${uploadCard.perBureau.filter((b) => b.state === "not-received").length === 1 ? "it" : "them"} below.`
                                : "No bureau's section was found in this file — upload the reports again, or add them one bureau at a time below."
                            : "Each bureau is marked received only after its section is read."}
                        </p>
                        <div
                          role="button"
                          tabIndex={0}
                          aria-label="Upload area: drop a merged 3-bureau report file — PDF, image, text, or Word document — or press Enter to choose a file"
                          onClick={() => mergedInputRef.current?.click()}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") mergedInputRef.current?.click();
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragOver(true);
                          }}
                          onDragLeave={() => setDragOver(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setDragOver(false);
                            const file = e.dataTransfer.files?.[0];
                            if (file) void uploadFile(file, true);
                          }}
                          className={`mt-3 cursor-pointer rounded-[28px] border-2 border-dashed p-6 text-center text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon ${
                            dragOver ? "border-neon" : "border-chrome/40"
                          }`}
                        >
                          Drop your merged 3-bureau report here, or tap to choose a file from Files, Photos, or your camera. PDF, image, text (.txt), or Word (.docx) — up to 25 MB.
                        </div>
                        <input
                          ref={mergedInputRef}
                          type="file"
                          accept="application/pdf,image/png,image/jpeg,image/webp,.txt,.docx"
                          className="hidden"
                          aria-label="Choose a merged 3-bureau report file"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void uploadFile(file, true);
                            e.target.value = "";
                          }}
                        />
                      </>
                    ) : (
                      <>
                        <label htmlFor="bureau" className="mt-3 block text-sm font-medium">
                          Which bureau is this report from?
                        </label>
                        <select
                          id="bureau"
                          value={separateBureau}
                          onChange={(e) => setSeparateBureau(e.target.value as Bureau)}
                          className="mt-1 rounded-[28px] glass-input px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
                        >
                          <option value="Experian">Experian</option>
                          <option value="Equifax">Equifax</option>
                          <option value="TransUnion">TransUnion</option>
                        </select>
                        <div
                          role="button"
                          tabIndex={0}
                          aria-label="Upload area: drop a report file — PDF, image, text, or Word document — or press Enter to choose a file"
                          onClick={() => fileInputRef.current?.click()}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click();
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragOver(true);
                          }}
                          onDragLeave={() => setDragOver(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setDragOver(false);
                            const file = e.dataTransfer.files?.[0];
                            if (file) void uploadFile(file);
                          }}
                          className={`mt-3 cursor-pointer rounded-[28px] border-2 border-dashed p-6 text-center text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon ${
                            dragOver ? "border-neon" : "border-chrome/40"
                          }`}
                        >
                          Drop a report file here, or tap to choose a file from Files, Photos, or your camera. PDF, image, text (.txt), or Word (.docx) — up to 25 MB.
                        </div>
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="application/pdf,image/png,image/jpeg,image/webp,.txt,.docx"
                          className="hidden"
                          aria-label="Choose a credit report file"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) void uploadFile(file);
                            e.target.value = "";
                          }}
                        />
                      </>
                    )}
                    {/* What the file itself told us (VI.2 step 5,
                        S1-12): bureau, report date/number, page count,
                        and which pages could not be read — with a
                        retake action for exactly that page. The
                        status word comes from the read-aware card
                        (defect 1, 2026-11-21, second half): a bureau
                        whose section was never read shows "Not
                        received", never "Uploaded" from the slot the
                        merged file marked at upload time. File
                        details still come from the slot, which the
                        pipeline reconciles after the read. */}
                    <ul className="mt-3 space-y-2 text-sm">
                      {slots.map((s) => {
                        const cardBureau = uploadCard?.perBureau.find((b) => b.bureau === s.bureau);
                        const state = cardBureau?.state;
                        // Without a card (session still loading) the
                        // slot is the only truth available.
                        const showUploaded = state ? state === "received" : s.status === "uploaded";
                        const showAwaiting = state === "awaiting-read";
                        const showNotReceived = state === "not-received";
                        return (
                        <li key={s.bureau}>
                          <span>
                            {s.bureau}:{" "}
                            {showUploaded
                              ? `Uploaded${s.fileName ? ` — ${s.fileName}` : ""}`
                              : showAwaiting
                                ? `File received${s.fileName ? ` — ${s.fileName}` : ""}${uploadCard?.reading ? " — reading…" : ""}`
                                : showNotReceived
                                  ? "Not received"
                                  : s.status === "needs_retake"
                                    ? "Needs a retake"
                                    : "Empty"}
                            {showUploaded && s.reportDate ? ` · Report dated ${formatReportDate(s.reportDate)}` : ""}
                            {showUploaded && s.reportNumberLastFour ? ` · Report ${s.reportNumberLastFour}` : ""}
                            {showUploaded && typeof s.pageCount === "number" ? ` · ${s.pageCount} page${s.pageCount === 1 ? "" : "s"}` : ""}
                          </span>
                          {s.unreadablePages && s.unreadablePages.length > 0 && (
                            <span className="mt-1 block text-chrome">
                              Page{s.unreadablePages.length === 1 ? "" : "s"}{" "}
                              {s.unreadablePages.join(", ")} couldn&rsquo;t be read.{" "}
                              {s.unreadablePages.map((page) => (
                                <button
                                  key={page}
                                  type="button"
                                  onClick={() => retakePage(s.bureau, page)}
                                  className="mr-2 rounded-full border border-neon/50 px-2 py-1 text-xs font-semibold text-neon focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
                                >
                                  Retake page {page}
                                </button>
                              ))}
                            </span>
                          )}
                        </li>
                        );
                      })}
                    </ul>
                    {retakeNote && (
                      <p role="status" className="mt-2 rounded-[28px] glass-panel p-3 text-sm">
                        {retakeNote}
                      </p>
                    )}
                  </div>

                  {/* Report status (VI.2): where the uploaded reports
                      stand — the upload box above is where they come
                      from, and the home page still takes reports too.
                      Driven by the read-aware card (defect 1,
                      2026-11-21, second half): the count is bureaus
                      actually read, and a merged file still being
                      read shows as one file being read, never as
                      three uploaded reports. */}
                  {(uploadCard
                    ? uploadCard.perBureau.some((b) => b.state !== "not-received")
                    : slots.some((s) => s.status === "uploaded")) ? (
                    <p className="mt-4 text-sm">
                      {uploadCard?.readSettled ? (
                        <>
                          Your reports are uploaded ({progressLabel || "0 of 3 uploaded"}) —{" "}
                          {extractionStatus === "ready"
                            ? "they've been read. Your First Look is above."
                            : "they've been read."}
                        </>
                      ) : uploadCard?.reading ? (
                        <>Your {uploadCard.mergedPending ? "file is" : "reports are"} being read…</>
                      ) : (
                        <>
                          Your reports are uploaded ({progressLabel || "0 of 3 uploaded"}) —{" "}
                          they&apos;re being read.
                        </>
                      )}
                    </p>
                  ) : (
                    <p className="mt-4 text-sm">
                      No reports uploaded yet — choose a file above to start your audit.
                    </p>
                  )}

                  {/* Real-report reading status (Pass 1, Wave 2). The
                      First Look card above shows the real rows once
                      they land; nothing here falls back to demo or
                      fixture data. */}
                  {(extractionStatus !== "idle" || identityImages.photoId || identityImages.proofOfAddress) && (
                    <AfterUploadGuide
                      readProgress={readProgress}
                      reading={extractionStatus === "reading"}
                      states={((): Record<"documents" | "reading" | "linking" | "first-look" | "audit" | "game-plan", StageState> => {
                        const docsDone = Boolean(identityImages.photoId && identityImages.proofOfAddress);
                        const readDone = extractionStatus === "ready" && (!readProgress || readProgress.percent >= 100);
                        const reading = extractionStatus === "reading";
                        const lookReady = firstLook?.status === "ready";
                        return {
                          documents: docsDone ? "done" : "active",
                          reading: readDone ? "done" : reading ? "active" : "upcoming",
                          linking: readDone ? "done" : "upcoming",
                          "first-look": lookReady && readDone ? "done" : lookReady ? "active" : "upcoming",
                          audit: readDone ? "active" : "upcoming",
                          "game-plan": "upcoming",
                        };
                      })()}
                      links={
                        sessionId
                          ? {
                              audit: { href: `/audit?session=${encodeURIComponent(sessionId)}`, label: "Open your full audit" },
                            }
                          : undefined
                      }
                    />
                  )}
                  {extractionStatus === "failed" && (
                    <div role="alert" className="mt-3 rounded-[28px] border border-neon/50 bg-neon/10 p-3 text-sm">
                      <p>{extractionFailureReason ?? "We couldn't read this report yet."}</p>
                      <p className="mt-1 text-chrome">
                        Upload the file again above to retry — if an earlier report was read, it is still shown above.
                      </p>
                      <Link
                        href="/how-it-works"
                        className="mt-2 inline-block rounded-[28px] border border-neon/50 px-3 py-1 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
                      >
                        Get help getting your reports
                      </Link>
                    </div>
                  )}
                  {extractionStatus === "ready" && extractionCounts && (
                    <p className="mt-3 text-sm text-chrome">
                      Report read — {extractionCounts.accounts} accounts, {extractionCounts.inquiries} inquiries,{" "}
                      {extractionCounts.publicRecords} public records.
                      {extractionUnattributed > 0 &&
                        ` ${extractionUnattributed} item${extractionUnattributed === 1 ? "" : "s"} in your report couldn't be matched to a bureau, so ${extractionUnattributed === 1 ? "it isn't" : "they aren't"} in these counts — ${extractionUnattributed === 1 ? "it will" : "they'll"} be listed for review in your audit.`}
                    </p>
                  )}
                  {/* Partial read (extraction fix, 2026-11-19): some
                      pages could not be read even after a repair
                      retry. The rest is in and shown above — the
                      failed pages are named here, never silently
                      dropped, and a re-upload retries them. */}
                  {extractionStatus === "ready" && extractionPartial && extractionPartial.length > 0 && (
                    <div role="alert" className="mt-3 rounded-[28px] border border-neon/50 bg-neon/10 p-3 text-sm">
                      <p>
                        Part of your report couldn&rsquo;t be read yet —{" "}
                        {extractionPartial
                          .map((c) => c.label ?? `page${c.startPage === c.endPage ? "" : "s"} ${c.startPage}${c.startPage === c.endPage ? "" : `–${c.endPage}`}`)
                          .join(", ")}
                        . Everything else is in and shown above.
                      </p>
                      <p className="mt-1 text-chrome">
                        Upload the file again above to retry {extractionPartial.length === 1 ? "that part" : "those parts"} — your earlier report stays shown above meanwhile.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Question + answers. */}
              {rendered.input_type !== "none" && !completed && (
                <div className="mt-6">
                  <p className="font-medium">{rendered.next_question}</p>
                  {rendered.input_type === "text" ? (
                    <label className="mt-3 block">
                      <span className="sr-only">{rendered.next_question}</span>
                      <textarea
                        value={text}
                        onChange={(e) => setText(e.target.value)}
                        placeholder={rendered.input_placeholder}
                        rows={3}
                        className="w-full rounded-[28px] glass-panel px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
                      />
                    </label>
                  ) : (
                    <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Tap to answer">
                      {rendered.quick_replies.map((reply) => {
                        const active = selected.includes(reply);
                        return (
                          <button
                            key={reply}
                            type="button"
                            aria-pressed={active}
                            onClick={() => {
                              if (rendered.input_type === "single_select") {
                                void submitStep(step, [reply], reply);
                              } else {
                                setSelected((prev) =>
                                  prev.includes(reply) ? prev.filter((r) => r !== reply) : [...prev, reply],
                                );
                              }
                            }}
                            className={`rounded-full border px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                              active ? "border-neon glass-btn-primary text-white shadow-glowSm" : "border-chrome/40"
                            }`}
                          >
                            {reply}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {(rendered.input_type === "multi_select" || rendered.input_type === "text") && (
                    <button
                      type="button"
                      onClick={() => void submitStep(step, selected, text)}
                      disabled={loading}
                      className="mt-4 rounded-[28px] glass-btn-primary px-5 py-2 text-sm font-semibold text-white shadow-glowSm focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
                    >
                      {rendered.cta_label}
                    </button>
                  )}
                  <p className="mt-3 text-sm text-chrome">{rendered.encouragement}</p>
                </div>
              )}

              {/* No-question step (documents, owner instruction
                  2026-11-20): the step asks nothing, so the question
                  block above does not render — but the customer still
                  advances with the step's CTA. Keyed on the step, not
                  on input_type alone: a crisis render is also
                  input_type "none" and must NOT gain an advance
                  button (its only way out is Back — Skip is hidden
                  on the crisis render, B-m-7). */}
              {rendered.input_type === "none" && step === "documents" && !completed && (
                <div className="mt-6">
                  <button
                    type="button"
                    onClick={() => void submitStep(step, [], "")}
                    disabled={loading}
                    className="rounded-[28px] glass-btn-primary px-5 py-2 text-sm font-semibold text-white shadow-glowSm focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
                  >
                    {rendered.cta_label}
                  </button>
                  <p className="mt-3 text-sm text-chrome">{rendered.encouragement}</p>
                </div>
              )}

              {/* Navigation: Back and Skip are always available (II.2). */}
              <div className="mt-8 flex items-center gap-4">
                {stepIndex > 0 && !completed && (
                  <button
                    type="button"
                    onClick={() => void goBack()}
                    disabled={loading}
                    className="rounded-[28px] border border-chrome/40 px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
                  >
                    Back
                  </button>
                )}
                {!completed && step !== "complete" && !isCrisisRender && (
                  <button
                    type="button"
                    onClick={() => void submitStep(step, [], "", true)}
                    disabled={loading}
                    className="rounded-[28px] border border-chrome/40 px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
                  >
                    Skip this step
                  </button>
                )}
                {step === "complete" && !completed && (
                  <button
                    type="button"
                    onClick={() => void submitStep("complete", [], "")}
                    disabled={loading}
                    className="rounded-[28px] glass-btn-primary px-5 py-2 text-sm font-semibold text-white shadow-glowSm focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
                  >
                    Finish setup
                  </button>
                )}
              </div>

              {completed && (
                <div className="mt-8 flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => advancePhase("letters")}
                    className="rounded-[28px] glass-btn-primary px-5 py-2 text-sm font-semibold text-white shadow-glowSm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    Continue
                  </button>
                  <button
                    type="button"
                    onClick={goToCoreDocuments}
                    className="rounded-[28px] border border-chrome/40 px-5 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    Add my other reports
                  </button>
                  <Link
                    href={
                      sessionId ? `/command-center?session=${encodeURIComponent(sessionId)}` : "/command-center"
                    }
                    className="rounded-[28px] border border-chrome/40 px-5 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
                  >
                    Go to my portal — Command Center
                  </Link>
                  <Link className="text-sm text-neon underline" href="/status">
                    View foundation status
                  </Link>
                </div>
              )}
            </section>
          ) : !loading && error ? (
            // A step that failed to load used to leave a blank page
            // with no retry: the error banner at the top was the only
            // sign. Offer the retry here, in place.
            <div className="mt-8 rounded-[28px] border border-neon/40 glass-panel p-4">
              <p className="text-sm">This step could not be loaded.</p>
              <button
                type="button"
                onClick={() => void loadStep(sessionId ?? "", step, true)}
                className="mt-3 rounded-[28px] glass-btn-primary px-4 py-2 text-sm font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Try loading this step again
              </button>
            </div>
          ) : null}
        </>
      )}

      {/* ---------------------------------------------------------- */}
      {/* Letters — your name on your letters, live preview.          */}
      {/* ---------------------------------------------------------- */}
      {phase === "letters" && (
        <section aria-live="polite" className="mt-8">
          <p className="text-sm font-semibold tracking-widest text-neon">YOUR LETTERS</p>
          <h1 className="mt-3 text-2xl font-bold">Put your name on your letters</h1>
          <div className="mt-4">
            <StepRender name="letters" />
          </div>
          <p className="mt-3 text-chrome">
            This is the name and address printed on every dispute letter.
            The preview updates as you type.
          </p>

          <p className="mt-4 text-sm text-chrome">
            Enter your full legal name exactly as it appears on your driver&apos;s license. The bureaus match
            your letters to your file by name, so include your middle name.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <label className="block text-sm font-medium">
              First name
              <input
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                autoComplete="given-name"
                className="mt-1 w-full rounded-[28px] glass-panel px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
              />
            </label>
            <label className="block text-sm font-medium">
              Middle name
              <input
                value={middleName}
                onChange={(e) => setMiddleName(e.target.value)}
                autoComplete="additional-name"
                placeholder="Leave blank if none"
                className="mt-1 w-full rounded-[28px] glass-panel px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
              />
            </label>
            <label className="block text-sm font-medium">
              Last name
              <input
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                autoComplete="family-name"
                className="mt-1 w-full rounded-[28px] glass-panel px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
              />
            </label>
          </div>
          <label className="mt-3 block text-sm font-medium">
            Street address
            <input
              value={street}
              onChange={(e) => setStreet(e.target.value)}
              autoComplete="street-address"
              className="mt-1 w-full rounded-[28px] glass-panel px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
            />
          </label>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <label className="block text-sm font-medium">
              City
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                autoComplete="address-level2"
                className="mt-1 w-full rounded-[28px] glass-panel px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
              />
            </label>
            <label className="block text-sm font-medium">
              State
              <input
                value={stateAbbr}
                onChange={(e) => setStateAbbr(e.target.value.toUpperCase().slice(0, 2))}
                autoComplete="address-level1"
                placeholder="AL"
                className="mt-1 w-full rounded-[28px] glass-panel px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
              />
            </label>
            <label className="block text-sm font-medium">
              ZIP
              <input
                value={zip}
                onChange={(e) => setZip(e.target.value.slice(0, 10))}
                autoComplete="postal-code"
                inputMode="numeric"
                className="mt-1 w-full rounded-[28px] glass-panel px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
              />
            </label>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="block text-sm font-medium">
              Date of birth
              <input
                type="date"
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                autoComplete="bday"
                className="mt-1 w-full rounded-[28px] glass-panel px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
              />
            </label>
            <label className="block text-sm font-medium">
              Last 4 of your SSN
              <input
                value={ssnLastFour}
                onChange={(e) => setSsnLastFour(e.target.value.replace(/\D/g, ""))}
                onPaste={(e) => {
                  // A pasted full SSN (9 digits, or dashed
                  // XXX-XX-XXXX) is blocked here with the same
                  // wording the route rejects it with — it never
                  // enters the field or the request.
                  const pasted = e.clipboardData.getData("text");
                  const digits = pasted.replace(/\D/g, "");
                  if (digits.length >= 5 || /\d{3}-\d{2}-\d{4}/.test(pasted)) {
                    e.preventDefault();
                    setIdentityError("Enter only the last 4 digits of your SSN — never your full SSN.");
                  }
                }}
                inputMode="numeric"
                maxLength={4}
                autoComplete="off"
                placeholder="1234"
                className="mt-1 w-full rounded-[28px] glass-panel px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
              />
            </label>
          </div>
          <p className="mt-2 text-sm text-chrome">
            Your date of birth and the last 4 of your SSN identify you on
            your letters. Enter only the last 4 digits — never your full SSN.
          </p>
          {identityError && (
            <p role="alert" className="mt-3 rounded-[28px] border border-neon/50 bg-neon/10 p-3 text-sm text-graphite">
              {identityError}
            </p>
          )}
          <p className="mt-3 text-sm text-chrome">
            Only used on your letters and for your updates.
          </p>

          <fieldset className="mt-6 rounded-[24px] glass-panel p-5">
            <legend className="sr-only">Identity theft</legend>
            <p className="font-semibold">Has anyone used your name or Social Security number without your permission?</p>
            <p className="mt-1 text-sm text-chrome">
              For example: accounts you never opened, credit checks you didn&apos;t apply for, or
              addresses you never lived at on your report.
            </p>
            <div className="mt-3 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Has anyone used your identity without permission?">
              {IDENTITY_THEFT_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="radio"
                  aria-checked={identityTheft === o.value}
                  onClick={() => setIdentityTheft(o.value)}
                  className={`rounded-[20px] px-3 py-3 text-sm font-semibold transition ${
                    identityTheft === o.value ? "glass-btn-primary text-white shadow-glowSm" : "glass-panel text-graphite"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
            {identityTheft === "yes" && (
              <p className="mt-3 text-sm">
                Identity Protection is unlocked for you. It walks you through the FTC report, fraud
                alerts, freezes and blocking the accounts that aren&apos;t yours — find it in your menu
                after setup.
              </p>
            )}
            {identityTheft === "unsure" && (
              <p className="mt-3 text-sm text-chrome">
                That&apos;s fine. Identity Protection has a short checklist of warning signs you can
                go through anytime.
              </p>
            )}
          </fieldset>

          {/* Live letter preview — the consumer's own typed values,
              the bureau's published dispute address. This is a format
              preview, not a generated letter: real letters are drafted
              from the findings you confirm and you sign each one. */}
          <div className="mt-6 rounded-[28px] border border-white/25 bg-white p-5 text-sm text-neutral-800 shadow-glow">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="font-semibold">{senderName || "Your name"}</p>
                <p>{senderAddress || "Your address"}</p>
              </div>
              <div className="flex gap-1" role="tablist" aria-label="Preview bureau">
                {BUREAUS.map((b) => (
                  <button
                    key={b}
                    type="button"
                    role="tab"
                    aria-selected={previewBureau === b}
                    onClick={() => setPreviewBureau(b)}
                    className={`rounded-full px-2 py-1 text-xs font-semibold ${
                      previewBureau === b ? "glass-btn-primary text-white" : "bg-neutral-200 text-neutral-700"
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>
            <p className="mt-3">SSN: {maskedSsnDisplay(ssnLastFour || contact.ssnLastFour) ?? "Not provided yet"}</p>
            <p>Date of birth: {dateOfBirth || contact.dateOfBirth || "Not provided yet"}</p>
            <p className="mt-4 font-semibold">
              TO · {BUREAU_ADDRESSES[previewBureau].name.toUpperCase()}
            </p>
            <p>{BUREAU_ADDRESSES[previewBureau].address}</p>
            <p className="mt-1 text-xs text-neutral-500">
              Bureau dispute address as published — confirm it on the
              bureau&apos;s website before mailing.
            </p>
            <p className="mt-4 font-semibold">Re: Request for investigation</p>
            <p className="mt-3 text-neutral-600">
              Preview — this shows how your name and address appear on your
              letters. Your real letters are drafted from the findings you
              confirm, one per bureau, and you review and sign each one
              before anything is sent.
            </p>
            <p className="mt-6 font-[cursive] text-lg">{senderName || "Your signature"}</p>
            <p className="text-xs text-neutral-500">{senderName || "Your name"}</p>
          </div>

          <button
            type="button"
            disabled={loading || !sessionMinted || !identityTheft || !firstName.trim() || !lastName.trim() || !street.trim() || !city.trim() || !stateAbbr.trim() || !zip.trim()}
            onClick={async () => {
              setLoading(true);
              setError(null);
              setIdentityError(null);
              try {
                const fresh = await saveContact({
                  firstName: firstName.trim(),
                  middleName: middleName.trim(),
                  lastName: lastName.trim(),
                  street: street.trim(),
                  city: city.trim(),
                  state: stateAbbr.trim(),
                  zip: zip.trim(),
                  // Date of birth and SSN last-4 save on their own
                  // when entered; empty fields are not sent, so a
                  // previously saved value is never cleared.
                  ...(dateOfBirth ? { dateOfBirth } : {}),
                  ...(ssnLastFour ? { ssnLastFour } : {}),
                  ...(identityTheft ? { identityTheft } : {}),
                });
                setPhase(nextUnfilledPhase(fresh, "texts"));
              } catch (e) {
                const message = e instanceof Error ? e.message : "That address did not save. Try again.";
                // A date-of-birth / SSN rejection is shown inline
                // under those fields; anything else goes to the page
                // error banner, as before.
                if (/date of birth|SSN/i.test(message)) setIdentityError(message);
                else setError(message);
              } finally {
                setLoading(false);
              }
            }}
            className="mt-5 w-full rounded-[28px] glass-btn-primary px-5 py-3 font-semibold text-white shadow-glow focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
          >
            Add to my letters
          </button>
          <button
            type="button"
            onClick={() => setPhase(nextUnfilledPhase(contact, "texts"))}
            className="mt-3 w-full text-sm text-chrome underline"
          >
            Skip for now — I will add this later
          </button>
        </section>
      )}

      {/* ---------------------------------------------------------- */}
      {/* Texts — phone number for text updates.                      */}
      {/* ---------------------------------------------------------- */}
      {phase === "texts" && (
        <section aria-live="polite" className="mt-8">
          <p className="text-sm font-semibold tracking-widest text-neon">NEVER MISS AN UPDATE</p>
          <h1 className="mt-3 text-2xl font-bold">Never miss an update on your credit.</h1>
          <div className="mt-4">
            <StepRender name="texts" />
          </div>
          <p className="mt-3 text-chrome">
            Get a text when a letter is delivered, a response arrives, or
            your next step is ready. Reply STOP at any time to opt out.
          </p>
          <div className="mt-6 rounded-[28px] border border-white/25 glass-panel p-4">
            <p className="text-xs font-semibold tracking-widest text-neon">TEXT MESSAGE · NOW · EXAMPLE</p>
            <p className="mt-2 text-sm">
              Clarity Credit Pros: an update on your case is ready in your
              portal.
            </p>
          </div>
          <label className="mt-6 block text-sm font-medium" htmlFor="phone">
            Mobile number
          </label>
          <input
            id="phone"
            type="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="(555) 555-0100"
            className="mt-2 w-full rounded-[28px] glass-panel px-3 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
          />
          <label className="mt-4 flex items-start gap-3 text-sm text-chrome">
            <input
              type="checkbox"
              checked={textConsentChecked}
              onChange={(e) => setTextConsentChecked(e.target.checked)}
              className="mt-1 accent-neon"
            />
            <span>
              Yes, text me my updates. By entering your number you agree to
              receive texts about your case. Reply STOP to opt out at any
              time.
            </span>
          </label>
          <button
            type="button"
            disabled={loading || !sessionMinted || !phone.trim() || !textConsentChecked}
            onClick={async () => {
              setLoading(true);
              setError(null);
              try {
                const fresh = await saveContact({ phone: phone.trim(), textConsent: true });
                setPhase(nextUnfilledPhase(fresh, "trial"));
              } catch (e) {
                setError(e instanceof Error ? e.message : "That number did not save. Try again.");
              } finally {
                setLoading(false);
              }
            }}
            className="mt-5 w-full rounded-[28px] glass-btn-primary px-5 py-3 font-semibold text-white shadow-glow focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
          >
            Text me my updates
          </button>
          <button
            type="button"
            onClick={() => setPhase(nextUnfilledPhase(contact, "trial"))}
            className="mt-3 w-full text-sm text-chrome underline"
          >
            Skip — I will check the portal instead
          </button>
        </section>
      )}

      {/* ---------------------------------------------------------- */}
      {/* Trial — 3-day free trial paywall. No payment is collected.  */}
      {/* ---------------------------------------------------------- */}
      {phase === "trial" && billingMode === "mfsn" && (
        <MfsnMembershipStep
          sessionId={sessionMinted ? sessionId : null}
          defaultEmail={contact.email}
          onActivated={(trial) => setContact((c) => (c ? { ...c, trial } : c))}
          onContinue={() => setPhase(nextUnfilledPhase(contact, "notifications"))}
          onLater={() => setPhase(nextUnfilledPhase(contact, "notifications"))}
        />
      )}
      {phase === "trial" && billingMode === "stripe" && (
        <section aria-live="polite" className="mt-8">
          <p className="text-sm font-semibold tracking-widest text-neon">NO CHARGE TODAY · CANCEL BEFORE DAY 3</p>
          <h1 className="mt-3 text-2xl font-bold">
            Try free for 3 days. <span className="text-neon">$0 today.</span>
          </h1>
          <div className="mt-4">
            <StepRender name="trial" />
          </div>
          <p className="mt-3 text-chrome">
            Then $49 a month, only if you keep it. No setup fee. Cancel
            before the end of day 3 and you pay nothing.
          </p>
          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <div className="rounded-[28px] border border-white/25 glass-panel p-4">
              <p className="text-xs font-semibold tracking-widest text-neon">TODAY</p>
              <p className="mt-1 text-2xl font-bold">$0</p>
              <p className="mt-1 text-sm text-chrome">Start your free scan. No charge, no card.</p>
            </div>
            <div className="rounded-[28px] border border-white/25 glass-panel p-4">
              <p className="text-xs font-semibold tracking-widest text-neon">DAY 1–3</p>
              <p className="mt-1 text-2xl font-bold">Free trial</p>
              <p className="mt-1 text-sm text-chrome">Review your findings and your letters.</p>
            </div>
            <div className="rounded-[28px] border border-white/25 glass-panel p-4">
              <p className="text-xs font-semibold tracking-widest text-neon">DAY 3</p>
              <p className="mt-1 text-2xl font-bold">$49/mo</p>
              <p className="mt-1 text-sm text-chrome">The trial ends. Cancel before then and pay $0.</p>
            </div>
          </div>
          <ul className="mt-6 space-y-2 text-sm">
            <li>• Unlimited dispute letters</li>
            <li>• Letters prepared for all 3 bureaus — you mail them (certified, return receipt)</li>
            <li>• Response tracking and deadlines</li>
            <li>• Once billing starts: a 3-business-day cancellation right with a full refund</li>
          </ul>
          <p className="mt-4 text-sm text-chrome">
            Two different periods: the trial is 3 calendar days — cancel
            before the end of day 3 and you pay $0. Separately, once
            billing starts, a 3-business-day cancellation right with a full
            refund applies.
          </p>
          <p className="mt-3 text-sm">
            <Link href="/cancellation" className="text-neon underline">
              Read the full Cancellation Policy
            </Link>
          </p>
          {contact.trial.startedAt ? (
            <div className="mt-6 rounded-[28px] border border-neon/40 glass-panel p-4">
              <p className="text-sm">
                Your trial started{" "}
                {new Date(contact.trial.startedAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
                {contact.trial.endsAt
                  ? ` and ends ${new Date(contact.trial.endsAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`
                  : ""}
                . Cancel before then and you pay $0.
              </p>
              {contact.trial.cancelled ? (
                <p className="mt-2 text-sm text-chrome">Your trial is cancelled. You will not be charged.</p>
              ) : (
                <button
                  type="button"
                  disabled={loading || !sessionMinted}
                  onClick={async () => {
                    setLoading(true);
                    setError(null);
                    try {
                      const fresh = await saveContact({ trial: "cancel" });
                      setContact(fresh);
                    } catch (e) {
                      setError(e instanceof Error ? e.message : "Could not cancel the trial. Try again.");
                    } finally {
                      setLoading(false);
                    }
                  }}
                  className="mt-3 rounded-[28px] border border-chrome/40 px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
                >
                  Cancel my trial
                </button>
              )}
              <button
                type="button"
                onClick={() => setPhase(nextUnfilledPhase(contact, "notifications"))}
                className="mt-3 block w-full rounded-[28px] glass-btn-primary px-5 py-3 font-semibold text-white shadow-glow focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Continue
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                disabled={loading || !sessionMinted}
                onClick={async () => {
                  setLoading(true);
                  setError(null);
                  setCheckoutError(null);
                  try {
                    await startCheckout();
                  } catch (e) {
                    setCheckoutError(e instanceof Error ? e.message : "The trial did not start. Try again.");
                  } finally {
                    setLoading(false);
                  }
                }}
                className="mt-6 w-full rounded-[28px] glass-btn-primary px-5 py-3 font-semibold text-white shadow-glow focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
              >
                {loading ? "Opening secure checkout…" : "Try free for 3 days"}
              </button>
              {checkoutError && (
                <p role="alert" className="mt-3 rounded-[16px] border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
                  {checkoutError}
                </p>
              )}
              <p className="mt-3 text-sm text-chrome">
                Secure checkout on Stripe. $0 today — 3 days free, then
                $49/month, no setup fee. Cancel before day 3 and you pay
                $0. Card required to start the trial. Mailing is paid by you.
                LetterStream mailing with the cost shown before sending is
                not connected yet — for now, mail the letters yourself
                (certified, return receipt).
              </p>
              <button
                type="button"
                onClick={() => setPhase(nextUnfilledPhase(contact, "notifications"))}
                className="mt-3 w-full text-sm text-chrome underline"
              >
                I will decide later
              </button>
            </>
          )}
        </section>
      )}

      {/* ---------------------------------------------------------- */}
      {/* Notifications — allow or later.                             */}
      {/* ---------------------------------------------------------- */}
      {phase === "notifications" && (
        <section aria-live="polite" className="mt-8">
          <p className="text-sm font-semibold tracking-widest text-neon">DON&apos;T MISS YOUR UPDATES</p>
          <h1 className="mt-3 text-2xl font-bold">Don&apos;t miss your credit report updates.</h1>
          <div className="mt-4">
            <StepRender name="notifications" />
          </div>
          <p className="mt-3 text-chrome">
            Updates arrive by text or email — whichever you chose. These are
            the kinds of updates you will get:
          </p>
          {/* Lock-screen mock — example notifications, labelled as such. */}
          <div className="mx-auto mt-6 max-w-xs rounded-[32px] border border-white/25 glass-panel p-4 shadow-glow">
            <p className="text-center text-xs text-chrome">9:41 · Lock screen · Examples</p>
            <div className="mt-4 space-y-2">
              <div className="rounded-[28px] glass-panel p-3 text-sm">
                <p className="font-semibold">Clarity Credit Pros · now</p>
                <p className="text-chrome">Removed — an item was removed from your report.</p>
              </div>
              <div className="rounded-[28px] glass-panel p-3 text-sm">
                <p className="font-semibold">Clarity Credit Pros · now</p>
                <p className="text-chrome">Delivered — your letter was delivered.</p>
              </div>
              <div className="rounded-[28px] glass-panel p-3 text-sm">
                <p className="font-semibold">Clarity Credit Pros · now</p>
                <p className="text-chrome">Next step — a response is ready for your review.</p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap justify-center gap-2 text-xs">
              {["Removed", "Score", "Delivered", "Next step"].map((chip) => (
                <span key={chip} className="rounded-full border border-neon/50 px-3 py-1 text-neonSoft">
                  {chip}
                </span>
              ))}
            </div>
          </div>
          <button
            type="button"
            disabled={loading || !sessionMinted}
            onClick={async () => {
              setLoading(true);
              setError(null);
              try {
                const fresh = await saveContact({ notificationsAllowed: true });
                setContact(fresh);
                setPhase("done");
              } catch (e) {
                setError(e instanceof Error ? e.message : "That choice did not save. Try again.");
              } finally {
                setLoading(false);
              }
            }}
            className="mt-6 w-full rounded-[28px] glass-btn-primary px-5 py-3 font-semibold text-white shadow-glow focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
          >
            Allow notifications
          </button>
          <button
            type="button"
            disabled={loading || !sessionMinted}
            onClick={async () => {
              setLoading(true);
              setError(null);
              try {
                const fresh = await saveContact({ notificationsAllowed: false });
                setContact(fresh);
                setPhase("done");
              } catch (e) {
                setError(e instanceof Error ? e.message : "That choice did not save. Try again.");
              } finally {
                setLoading(false);
              }
            }}
            className="mt-3 w-full text-sm text-chrome underline"
          >
            Maybe later
          </button>
        </section>
      )}

      {/* ---------------------------------------------------------- */}
      {/* Done — recap, trial status, portal.                         */}
      {/* ---------------------------------------------------------- */}
      {phase === "done" && (
        <section aria-live="polite" className="mt-8">
          <h1 className="text-2xl font-bold">You&apos;re all set.</h1>
          <div className="mt-4">
            <StepRender name="done" />
          </div>
          {extractionStatus === "reading" ? (
            <p className="mt-3 text-chrome">
              Your reports are being read — your case is organized, and your
              scan will appear here when the read finishes.
            </p>
          ) : extractionStatus === "failed" ? (
            <>
              <p className="mt-3 text-chrome">
                Your reports could not be read
                {extractionFailureReason ? `: ${extractionFailureReason}` : "."} Upload
                them again to start your scan.
              </p>
              <button
                type="button"
                onClick={goToCoreDocuments}
                className="mt-3 rounded-[28px] glass-btn-primary px-5 py-2 text-sm font-semibold text-white shadow-glowSm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Upload my reports
              </button>
            </>
          ) : extractionStatus === "ready" ? (
            <p className="mt-3 text-chrome">
              Your scan is complete and your case is organized. Here is where
              things stand.
            </p>
          ) : (
            <>
              <p className="mt-3 text-chrome">
                No reports uploaded yet — upload to start your scan.
              </p>
              <button
                type="button"
                onClick={goToCoreDocuments}
                className="mt-3 rounded-[28px] glass-btn-primary px-5 py-2 text-sm font-semibold text-white shadow-glowSm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                Upload my reports
              </button>
            </>
          )}
          {recap.length > 0 && (
            <div className="mt-6 rounded-[28px] glass-panel p-4">
              <h2 className="font-semibold">Your plan, in your words</h2>
              <ul className="mt-2 space-y-1 text-sm text-chrome">
                {recap.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-6 rounded-[28px] border border-neon/40 glass-panel p-4">
            <h2 className="font-semibold">Your trial</h2>
            {contact.trial.startedAt ? (
              <p className="mt-2 text-sm text-chrome">
                {contact.trial.cancelled
                  ? "Your trial is cancelled — you will not be charged."
                  : `Your 3-day free trial runs until ${
                      contact.trial.endsAt
                        ? new Date(contact.trial.endsAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })
                        : "day 3"
                    }. Cancel before then and you pay $0. After the trial, $49 a month.`}
              </p>
            ) : (
              <>
                <p className="mt-2 text-sm text-chrome">
                  No trial started yet. You can start your 3-day free trial
                  anytime — then $49 a month, no setup fee.
                </p>
                <button
                  type="button"
                  disabled={loading || !sessionMinted}
                  onClick={async () => {
                    setLoading(true);
                    setError(null);
                    setCheckoutError(null);
                    try {
                      await startCheckout();
                    } catch (e) {
                      setCheckoutError(e instanceof Error ? e.message : "The trial did not start. Try again.");
                    } finally {
                      setLoading(false);
                    }
                  }}
                  className="mt-3 rounded-[28px] glass-btn-primary px-4 py-2 text-sm font-semibold text-white shadow-glow focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
                >
                  {loading ? "Opening secure checkout…" : "Start my 3-day free trial"}
                </button>
                {checkoutError && (
                  <p role="alert" className="mt-3 rounded-[16px] border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">
                    {checkoutError}
                  </p>
                )}
              </>
            )}
            <p className="mt-2 text-sm text-chrome">
              {contact.email ? `Updates go to ${contact.email}. ` : ""}
              {contact.phone ? `Texts go to ${contact.phone}. ` : ""}
              {contact.mailingFirstName ? `Letters are addressed to ${[contact.mailingFirstName, contact.mailingMiddleName, contact.mailingLastName].filter(Boolean).join(" ")}.` : ""}
            </p>
          </div>
          {/* Bonus strip: the 7-step dispute process, reused from the
              marketing infographics — the same steps the wizard just
              walked through, in one place on the done screen. */}
          <div className="mt-6">
            <h2 className="font-semibold">The dispute process, step by step</h2>
            <div className="mt-4">
              <DisputeProcessTimeline />
            </div>
          </div>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={goToCoreDocuments}
              className="rounded-[28px] glass-btn-primary px-5 py-2 text-sm font-semibold text-white shadow-glowSm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              Add my other reports
            </button>
            <Link
              href={sessionId ? `/command-center?session=${encodeURIComponent(sessionId)}` : "/command-center"}
              className="rounded-[28px] border border-chrome/40 px-5 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              Go to my portal — Command Center
            </Link>
            <Link className="text-sm text-neon underline" href="/status">
              View foundation status
            </Link>
          </div>
        </section>
      )}

      <p className="mt-10 text-xs text-chrome">
        Clarity Credit Pros is not a law firm and does not provide legal advice. No guarantee of deletion, score
        change, or any outcome.
      </p>
    </main>
  );
}
