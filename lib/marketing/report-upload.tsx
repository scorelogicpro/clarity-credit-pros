"use client";

import { useRef, useState, type DragEvent } from "react";
import { NON_JSON_ERROR_MESSAGE, readJsonResponse } from "@/lib/http/safe-json";
import {
  WALKTHROUGH_OFFICIAL_URL,
  WALKTHROUGH_STEPS,
  walkthroughStatus,
} from "@/lib/onboarding/walkthrough";

const BUREAUS = ["Experian", "Equifax", "TransUnion"] as const;
type Bureau = (typeof BUREAUS)[number];

const MAX_BYTES = 25 * 1024 * 1024;
export const MAX_REPORT_BYTES = MAX_BYTES;
// PDF + photos + plain text + Word. No `capture` attribute on any
// file input in this file: with capture set, iOS opens the camera
// directly. Without it the picker offers Files, Photos, or camera —
// the choice michael asked for.
const ACCEPTED = ".pdf,.png,.jpg,.jpeg,.webp,.txt,.docx";

/** Accepted report file types (B-M-4): PDF, a photo (PNG/JPG/WebP),
 *  a plain-text report (.txt), or a Word report (.docx).
 *  A file is accepted when its MIME type is accepted OR its extension
 *  is accepted — some browsers report an empty type, and a picked
 *  file can carry a valid type with an odd name. The server
 *  re-validates on receipt (including a magic-byte sniff and, for
 *  .txt/.docx, content checks); this is only the client pre-check
 *  that stops a wrong-type file before a byte is base64-encoded or
 *  sent. */
export const ACCEPTED_REPORT_TYPES = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
  "text/plain",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];
export const ACCEPTED_REPORT_EXTENSIONS = [".pdf", ".png", ".jpg", ".jpeg", ".webp", ".txt", ".docx"];

export function isAcceptedReportFile(file: { name: string; type: string }): boolean {
  const typeOk = file.type !== "" && ACCEPTED_REPORT_TYPES.includes(file.type.toLowerCase());
  const extensionOk = ACCEPTED_REPORT_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext));
  return typeOk || extensionOk;
}

/** The MIME type to send for a report file (P1-4): the browser's
 *  type when it has one, otherwise the type its extension claims.
 *  The client pre-check accepts by extension (some browsers report
 *  an empty type), so sending "application/octet-stream" for such
 *  a file would make the server reject a file the client just
 *  accepted. The server still re-validates — this only keeps the
 *  two sides agreeing on what the file is. */
/** The plain-words rejection for a report file that fails the
 *  client pre-check, or null when the file passes. This is THE
 *  shared validation for both entry paths — the picker (checkFile
 *  below, and the wizard's uploadFile) and drag-and-drop (the drop
 *  handlers call it on the dropped file) — so a dropped wrong-type
 *  or oversized file gets exactly the same rejection as a picked
 *  one. Size first, then type, matching the server's order. */
export function reportFileRejection(file: { name: string; type: string; size: number }): string | null {
  if (file.size > MAX_BYTES) {
    return "That file is larger than 25 MB. Save the report as a smaller file and try again.";
  }
  if (!isAcceptedReportFile(file)) {
    return "That file type is not accepted. Upload a PDF, an image (PNG, JPG, or WebP), a text file (.txt), or a Word document (.docx).";
  }
  return null;
}

/** The first file carried by a drop event, or null when the drop
 *  carried no file. Kept separate from the DOM event so the picker
 *  and the drop path can be tested the same way: the component
 *  passes `e.dataTransfer`, the tests pass a fake one. Only the
 *  first file is taken — a multi-file drop reads the first and
 *  ignores the rest, the same as a picker that takes files[0]. */
export function firstDroppedFile(
  dataTransfer: { files?: ArrayLike<File> | null } | null | undefined,
): File | null {
  const files = dataTransfer?.files;
  if (!files || files.length === 0) return null;
  return files[0];
}

export function typeForReportFile(file: { name: string; type: string }): string {
  if (file.type !== "") return file.type;
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return "application/pdf";
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) return "image/jpeg";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".txt")) return "text/plain";
  if (name.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  return "application/octet-stream";
}

/**
 * Report upload entry on the marketing page — a REAL upload, not a
 * demo. Two forms, exactly as michael asked (2026-11-19):
 * - Merged: one file holding all three bureaus.
 * - Separate: three files, one per bureau.
 *
 * It creates a real onboarding session, uploads the file(s) to it
 * (bytes go to the private S3 bucket when configured; otherwise the
 * upload is recorded session-only and the UI says so), then sends
 * the consumer to the wizard at that session to continue. No bureau
 * username or password is ever asked for. No result is simulated:
 * until a file is uploaded there is nothing to show.
 */
export default function ReportUpload() {
  const [mode, setMode] = useState<"merged" | "separate">("merged");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Guided walkthrough (VI.2 step 2, S1-13) and stuck helpers
   *  (VI.2 step 8, S1-14), moved here from the wizard's documents
   *  step: reports are uploaded on the home page now, so the help
   *  for getting them lives here too. One short screen per step
   *  for requesting free reports at AnnualCreditReport.com, ending
   *  with how to save each report as a PDF. Steps are verified
   *  against the live official site and date-stamped; a stale
   *  verification says so. */
  const [showWalkthrough, setShowWalkthrough] = useState(false);
  const [walkthroughStep, setWalkthroughStep] = useState(0);
  const [showStuck, setShowStuck] = useState(false);
  const [caseMessage, setCaseMessage] = useState("");
  const [caseMessageSent, setCaseMessageSent] = useState(false);
  const [caseMessageError, setCaseMessageError] = useState<string | null>(null);
  /** Session created only when the consumer messages the case
   *  team from here — the home page has no session until an
   *  upload or a message creates one. */
  const [caseSessionId, setCaseSessionId] = useState<string | null>(null);
  const mergedRef = useRef<HTMLInputElement>(null);
  const bureauRefs = useRef<Record<Bureau, HTMLInputElement | null>>({
    Experian: null,
    Equifax: null,
    TransUnion: null,
  });

  async function createSession(): Promise<string> {
    const res = await fetch("/api/onboarding/session", { method: "POST" });
    if (!res.ok) throw new Error("Could not start a session. Try again.");
    const data = await readJsonResponse(res);
    if (!data) throw new Error(NON_JSON_ERROR_MESSAGE);
    return data.sessionId as string;
  }

  async function uploadOne(
    sessionId: string,
    file: File,
    opts: { bureau?: Bureau; merged?: boolean },
  ): Promise<{ stored: string; progress: string }> {
    const data = await file.arrayBuffer();
    const base64 = btoa(
      new Uint8Array(data).reduce((acc, byte) => acc + String.fromCharCode(byte), ""),
    );
    const res = await fetch("/api/onboarding/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        fileName: file.name,
        fileType: typeForReportFile(file),
        fileSizeBytes: file.size,
        fileData: base64,
        bureau: opts.bureau,
        merged: opts.merged === true,
      }),
    });
    if (!res.ok) {
      const data = (await readJsonResponse(res)) ?? {};
      throw new Error(data.error ?? "Upload failed.");
    }
    const out = await readJsonResponse(res);
    if (!out) throw new Error(NON_JSON_ERROR_MESSAGE);
    return { stored: out.upload?.stored ?? "session-only", progress: out.progress ?? "" };
  }

  /** B-M-4: the client used to base64-encode the whole file before
   *  any type check — a wrong-type file cost a full upload round
   *  trip and a server rejection. The type is checked here, in
   *  checkFile, before a session is created or a byte is sent.
   *  The check itself is reportFileRejection, shared with the
   *  drag-and-drop path (P2-7) and the wizard, so a dropped file
   *  gets exactly the same rejection as a picked one. */
  function checkFile(file: File | undefined | null): file is File {
    if (!file) {
      setError("Choose a file first.");
      return false;
    }
    const rejection = reportFileRejection(file);
    if (rejection) {
      setError(rejection);
      return false;
    }
    return true;
  }

  /** Which drop zone (if any) a file is being dragged over — the
   *  zone highlights while a drag is over it. */
  const [dragOver, setDragOver] = useState<string | null>(null);

  /** Drag-and-drop (P2-7): a dropped file takes the same path as a
   *  picked one — the same validation (reportFileRejection), the
   *  same input ref, the same `go()` upload. The file is placed on
   *  the input via DataTransfer so the existing submit flow picks
   *  it up unchanged; a rejected drop only sets the error, nothing
   *  is uploaded. A drop with no file does nothing. */
  function handleDrop(zone: string, e: DragEvent<HTMLDivElement>, input: HTMLInputElement | null | undefined) {
    e.preventDefault();
    setDragOver(null);
    const file = firstDroppedFile(e.dataTransfer);
    if (!file) return;
    const rejection = reportFileRejection(file);
    if (rejection) {
      setError(rejection);
      return;
    }
    if (input) {
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
    }
    setError(null);
    setStatus(`${file.name} ready — press "Upload and start my free scan".`);
  }

  /** Message the case team (VI.2 step 8, S1-14). Confirms only
   *  after the case-manager task is created. The home page has no
   *  session until one is needed, so the first message creates
   *  one and reuses it for later messages. */
  async function sendCaseMessage() {
    if (!caseMessage.trim()) return;
    setCaseMessageError(null);
    try {
      let id = caseSessionId;
      if (!id) {
        id = await createSession();
        setCaseSessionId(id);
      }
      const res = await fetch("/api/onboarding/case-message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: id, message: caseMessage.trim() }),
      });
      if (!res.ok) {
        const data = (await readJsonResponse(res)) ?? {};
        throw new Error(data.error ?? "That message did not send. Try again.");
      }
      setCaseMessageSent(true);
      setCaseMessage("");
    } catch (e) {
      setCaseMessageError(e instanceof Error ? e.message : "That message did not send. Try again.");
    }
  }

  async function go() {
    setError(null);
    setStatus(null);
    // Validate BEFORE creating a session: an empty submit used to
    // create an orphan session and then error. No session is created
    // until every chosen file passes validation.
    let mergedFile: File | undefined;
    let chosen: { bureau: Bureau; file: File }[] = [];
    if (mode === "merged") {
      const file = mergedRef.current?.files?.[0];
      if (!checkFile(file)) return;
      mergedFile = file;
    } else {
      const files = BUREAUS.map((b) => ({ bureau: b, file: bureauRefs.current[b]?.files?.[0] }));
      const picked = files.filter((f) => f.file);
      if (picked.length === 0) {
        setError("Choose at least one bureau report file.");
        return;
      }
      for (const { file } of picked) {
        if (!checkFile(file)) return;
      }
      chosen = picked as { bureau: Bureau; file: File }[];
    }
    setBusy(true);
    try {
      const sessionId = await createSession();
      // The status line below is replaced by the redirect in the
      // same tick, so the storage state travels with the redirect
      // (?stored=) and the onboarding landing screen shows it —
      // the disclosure is never visible here alone.
      let stored = "session-only";
      if (mode === "merged" && mergedFile) {
        setStatus("Uploading your merged report…");
        const out = await uploadOne(sessionId, mergedFile, { merged: true });
        stored = out.stored;
        setStatus(
          `All three bureaus received — ${out.progress}. ` +
            (out.stored === "stored" || out.stored === "s3" // "s3" is the legacy stored value (M2)
              ? "Stored securely."
              : "Stored for this session only (secure storage is not connected yet)."),
        );
      } else {
        for (const { bureau, file } of chosen) {
          setStatus(`Uploading your ${bureau} report…`);
          const out = await uploadOne(sessionId, file, { bureau });
          stored = out.stored;
        }
        setStatus(`${chosen.length} of 3 bureau reports uploaded.`);
      }
      window.location.href = `/onboarding?session=${encodeURIComponent(sessionId)}&stored=${encodeURIComponent(stored)}`;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-[32px] border border-white/25 glass-panel p-6 shadow-glow">
      <h3 className="text-xl font-semibold">Start with your report</h3>
      <p className="mt-2 text-sm text-chrome">
        Upload your 3-bureau report — one merged file, or three separate
        files. We never ask for your bureau username or password.
      </p>

      <div className="mt-4 flex gap-2" role="tablist" aria-label="Upload form">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "merged"}
          onClick={() => setMode("merged")}
          className={`rounded-full px-4 py-2 text-sm font-semibold ${
            mode === "merged" ? "glass-btn-primary text-white shadow-glowSm" : "border border-white/25 text-chrome"
          }`}
        >
          One merged file
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "separate"}
          onClick={() => setMode("separate")}
          className={`rounded-full px-4 py-2 text-sm font-semibold ${
            mode === "separate" ? "glass-btn-primary text-white shadow-glowSm" : "border border-white/25 text-chrome"
          }`}
        >
          Three separate files
        </button>
      </div>
      <p className="mt-3 text-xs text-chrome">
        Choose a file from Files, Photos, or your camera — PDFs,
        photos, text files, and Word documents all work. You can
        also drop a file onto the upload area below.
      </p>

      {mode === "merged" ? (
        <div
          className="mt-4"
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver("merged");
          }}
          onDragLeave={() => setDragOver(null)}
          onDrop={(e) => handleDrop("merged", e, mergedRef.current)}
        >
          <label className="block text-sm font-medium" htmlFor="merged-file">
            Your 3-bureau report (PDF, image, text, or Word, up to 25 MB)
          </label>
          <input
            id="merged-file"
            ref={mergedRef}
            type="file"
            accept={ACCEPTED}
            className={`mt-2 w-full rounded-[28px] border px-3 py-2 text-sm ${
              dragOver === "merged" ? "border-neon glass-panel" : "border-white/25 glass-panel"
            }`}
          />
          <p className="mt-2 text-xs text-chrome">
            One file with Experian, Equifax, and TransUnion in it. All three
            slots are marked uploaded from this one file. Or drop the file
            here — it will be checked the same way as a picked file.
          </p>
        </div>
      ) : (
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {BUREAUS.map((bureau) => (
            <div
              key={bureau}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(bureau);
              }}
              onDragLeave={() => setDragOver(null)}
              onDrop={(e) => handleDrop(bureau, e, bureauRefs.current[bureau])}
            >
              <label className="block text-sm font-medium" htmlFor={`file-${bureau}`}>
                {bureau}
              </label>
              <input
                id={`file-${bureau}`}
                ref={(el) => {
                  bureauRefs.current[bureau] = el;
                }}
                type="file"
                accept={ACCEPTED}
                className={`mt-2 w-full rounded-[28px] border px-3 py-2 text-sm ${
                  dragOver === bureau ? "border-neon glass-panel" : "border-white/25 glass-panel"
                }`}
              />
              <p className="mt-1 text-xs text-chrome">Or drop the {bureau} file here.</p>
            </div>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={go}
        disabled={busy}
        className="mt-5 w-full rounded-[28px] glass-btn-primary px-6 py-3 font-semibold text-white shadow-glow transition hover:bg-neonSoft disabled:opacity-60"
      >
        {busy ? "Uploading…" : "Upload and start my free scan"}
      </button>
      {status && <p className="mt-3 text-sm text-chrome">{status}</p>}
      {error && (
        <p className="mt-3 rounded-[28px] border border-neon/50 bg-neon/10 px-3 py-2 text-sm text-graphite" role="alert">
          {error}
        </p>
      )}
      <p className="mt-3 text-xs text-chrome">
        Your report is used only to find Metro 2 and FCRA issues on your own
        accounts. You review every finding and approve every letter.
      </p>

      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setShowWalkthrough((v) => !v)}
          aria-expanded={showWalkthrough}
          className="rounded-full border border-neon/50 px-4 py-2 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
        >
          {showWalkthrough ? "Hide the walkthrough" : "How to get your reports"}
        </button>
        <button
          type="button"
          onClick={() => setShowStuck((v) => !v)}
          aria-expanded={showStuck}
          className="rounded-full border border-white/25 px-4 py-2 text-sm font-semibold text-chrome focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
        >
          I&rsquo;m stuck getting my reports
        </button>
      </div>
      {showWalkthrough && (
        <div className="mt-3 rounded-[28px] border border-neon/40 glass-panel p-4">
          <p className="text-sm font-semibold">
            Step {walkthroughStep + 1} of {WALKTHROUGH_STEPS.length}: {WALKTHROUGH_STEPS[walkthroughStep].title}
          </p>
          <p className="mt-2 text-sm text-chrome">{WALKTHROUGH_STEPS[walkthroughStep].body}</p>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              disabled={walkthroughStep === 0}
              onClick={() => setWalkthroughStep((n) => Math.max(0, n - 1))}
              className="rounded-[28px] border border-white/25 px-3 py-1 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon disabled:opacity-50"
            >
              Back
            </button>
            <button
              type="button"
              disabled={walkthroughStep === WALKTHROUGH_STEPS.length - 1}
              onClick={() => setWalkthroughStep((n) => Math.min(WALKTHROUGH_STEPS.length - 1, n + 1))}
              className="rounded-[28px] glass-btn-primary px-3 py-1 text-sm font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
            >
              Next
            </button>
            <span className="text-xs text-chrome">
              {walkthroughStep + 1} / {WALKTHROUGH_STEPS.length}
            </span>
          </div>
          <p className="mt-3 text-xs text-chrome">
            {walkthroughStatus()}{" "}
            <a
              href={WALKTHROUGH_OFFICIAL_URL}
              target="_blank"
              rel="noreferrer"
              className="underline focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
            >
              AnnualCreditReport.com
            </a>
          </p>
        </div>
      )}
      {showStuck && (
        <div className="mt-3 rounded-[28px] border border-neon/50 glass-panel p-4">
          <h3 className="font-semibold">Stuck getting your reports?</h3>
          <p className="mt-2 text-sm text-chrome">
            You can request your free reports by phone or by mail instead. By phone, call{" "}
            <strong className="text-graphite">1-877-322-8228</strong> — you will go through a verification
            process over the phone, and your report is typically mailed to you within 15 days. By mail,
            download the Annual Credit Report Request Form, print and complete it, and send it to{" "}
            <strong className="text-graphite">
              Annual Credit Report Request Service, P.O. Box 105281, Atlanta, GA 30348-5281
            </strong>{" "}
            — your report is typically mailed to you within 15 days. Braille, large print, and audio
            versions are available by calling the same number.
          </p>
          <p className="mt-2 text-sm text-chrome">
            Or message the case team and we will help you get unstuck:
          </p>
          {caseMessageSent ? (
            <p role="status" className="mt-2 text-sm">
              Message sent to the case team. They will follow up with you.
            </p>
          ) : (
            <>
              <label htmlFor="case-message" className="mt-2 block text-sm font-medium">
                Message the case team
              </label>
              <textarea
                id="case-message"
                value={caseMessage}
                onChange={(e) => setCaseMessage(e.target.value)}
                rows={3}
                placeholder="Tell us where you got stuck…"
                className="mt-1 w-full rounded-[28px] glass-panel px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-neon"
              />
              {caseMessageError && (
                <p role="alert" className="mt-1 text-sm text-graphite">
                  {caseMessageError}
                </p>
              )}
              <button
                type="button"
                disabled={!caseMessage.trim()}
                onClick={() => void sendCaseMessage()}
                className="mt-2 rounded-[28px] glass-btn-primary px-4 py-2 text-sm font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
              >
                Send message
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
