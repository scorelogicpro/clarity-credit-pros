/**
 * Documents-step rework tests (2026-11-19, report box restored 2026-11-20).
 *
 * The wizard's Documents step has two identity upload boxes
 * (driver's license, utility bill) with SVG illustrations, wired
 * to the existing POST /api/documents/identity-images backend —
 * and, restored 2026-11-20 per owner instruction, the credit
 * report upload box (one merged file, or three separate files),
 * wired to the existing POST /api/onboarding/upload route and the
 * extraction polling. The walkthrough and "I'm stuck" helpers
 * still live in the home-page upload entry, and the step shows a
 * compact report-status line. The wizard and the Documents page
 * share one stored identity-image record on the session.
 *
 * Synthetic test data only (Jordan Lee / Springfield IL naming is
 * never used here — file names are generic). No real consumer data,
 * no live S3: the S3 fetch is mocked and fake credentials are used.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  __resetS3ForTests,
  __setS3FetchForTests,
  type S3FetchFn,
} from "@/lib/integrations/s3-client";
import { __clearStoreForTests, createSession, getSession } from "@/lib/onboarding/store";
import { STEP_DEFINITIONS, wordCount } from "@/lib/onboarding/steps";

const ROOT = path.resolve(__dirname, "..");

function src(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

// Fake credential markers — never real values.
const FAKE_ACCESS_KEY = "AKIDEXAMPLELEAKCHECK0000";
const FAKE_SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
const FAKE_BUCKET = "credit-enforcement-documents-test";

const S3_ENV = ["AWS_REGION", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "S3_BUCKET"] as const;

function setS3Env(): void {
  process.env.AWS_REGION = "us-east-2";
  process.env.AWS_ACCESS_KEY_ID = FAKE_ACCESS_KEY;
  process.env.AWS_SECRET_ACCESS_KEY = FAKE_SECRET;
  process.env.S3_BUCKET = FAKE_BUCKET;
  // Pin the S3 path: the live default is Supabase Storage.
  process.env.STORAGE_PROVIDER = "s3";
}

function clearS3Env(): void {
  for (const name of S3_ENV) delete process.env[name];
}

function okFetch(status = 200): S3FetchFn {
  return async () => ({
    status,
    headers: { get: () => null },
    text: async () => "",
    arrayBuffer: async () => new ArrayBuffer(0),
  });
}

async function postIdentityImage(
  sessionId: string,
  kind: "photo-id" | "proof-of-address",
  fileName: string,
  fileType: string,
) {
  const { POST } = await import("@/app/api/documents/identity-images/route");
  return POST(
    new Request("http://localhost/api/documents/identity-images", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId,
        kind,
        fileName,
        fileType,
        fileData: Buffer.from("fake-image-bytes").toString("base64"),
      }),
    }),
  );
}

async function getIdentityImages(sessionId: string) {
  const { GET } = await import("@/app/api/documents/identity-images/route");
  return GET(new Request(`http://localhost/api/documents/identity-images?sessionId=${encodeURIComponent(sessionId)}`));
}

describe("Documents step — report box restored alongside the identity boxes", () => {
  const page = src("app/onboarding/page.tsx");

  it("has two identity upload boxes with pictures, labels, and file inputs", () => {
    expect(page).toContain("Driver's license");
    expect(page).toContain("Utility bill");
    expect(page).toContain("DriversLicenseIllustration");
    expect(page).toContain("UtilityBillIllustration");
    expect(page).toContain("Choose your ${title.toLowerCase()} file");
    // 3D renders of generic documents — never a photo of a real one.
    expect(page).toContain('<StepRender name="license" small />');
    expect(page).toContain('<StepRender name="utility" small />');
  });

  it("has the 'Upload a report' box again — merged file or three separate files", () => {
    // Restored 2026-11-20 per owner instruction (removed
    // 2026-11-19, when reports moved to the home page only).
    expect(page).toContain("Upload a report");
    expect(page).toContain("One merged file");
    expect(page).toContain("Three separate files");
    expect(page).toContain("Drop your merged 3-bureau report here");
    expect(page).toContain("Drop a report file here");
    expect(page).toContain("/api/onboarding/upload");
    expect(page).toContain("Which bureau is this report from?");
    // Per-bureau slots with retake actions for unreadable pages.
    expect(page).toContain("Retake page");
    expect(page).toContain("couldn&rsquo;t be read");
  });

  it("the report upload accepts PDFs, text, and Word files and has no capture attribute", () => {
    // P2-7: .txt and .docx join the report accept list.
    expect(page).toContain('accept="application/pdf,image/png,image/jpeg,image/webp,.txt,.docx"');
    expect(page).toContain("Choose a merged 3-bureau report file");
    expect(page).toContain("Choose a credit report file");
    expect(page).toContain("choose a file from Files, Photos, or your camera");
    expect(page).not.toMatch(/capture\s*=/);
  });

  it("identity boxes post to the identity-images route and show the stored state", () => {
    expect(page).toContain('fetch("/api/documents/identity-images"');
    expect(page).toContain('method: "POST"');
    expect(page).toContain("Stored securely.");
    expect(page).toContain("stored securely in private cloud storage");
  });

  it("boxes show upload state, uploaded file name, replace and remove", () => {
    expect(page).toContain("Uploading…");
    expect(page).toContain("Uploaded —");
    expect(page).toContain("Replace");
    expect(page).toContain("Remove");
    expect(page).toContain('method: "DELETE"');
  });

  it("shows a report-status line — uploaded count, or a pointer to the upload box when none", () => {
    expect(page).toContain("Your reports are uploaded (");
    // Fix round 2026-11-21 (defect 1, second half): the status line
    // is read-aware now — a merged file still being read says
    // "being read…", a settled read says "they've been read".
    expect(page).toContain("being read");
    expect(page).toContain("they've been read.");
    expect(page).toContain("No reports uploaded yet —");
    expect(page).toContain("choose a file above to start your audit");
  });

  it("keeps the First Look card and the report-reading status untouched", () => {
    expect(page).toContain("First Look");
    // 2026-11-22: the one-line reading note became the step-by-step
    // guide with a live page progress bar.
    expect(page).toContain("<AfterUploadGuide");
    expect(page).toContain("readProgress");
    expect(page).toContain("Report read —");
    expect(page).toContain("be read yet");
  });

  it("no capture attribute anywhere in the wizard, the boxes, or the documents page", () => {
    for (const rel of [
      "app/onboarding/page.tsx",
      "lib/marketing/report-upload.tsx",
      "app/documents/page.tsx",
    ]) {
      expect(src(rel), `${rel}: no capture attribute on file inputs`).not.toMatch(/capture\s*=/);
    }
  });

  it("identity inputs accept images only (the backend is image-only), and offer Files / Photos / camera", () => {
    // The identity boxes are image-only; the report box (above)
    // is the one that accepts PDFs. P2-7 adds .txt/.docx to it.
    expect(page).toContain("image/jpeg,image/png,image/webp");
    expect(page).toContain('accept="application/pdf,image/png,image/jpeg,image/webp,.txt,.docx"');
    // B-M-3 (P1-4): the boxes now state the 10 MB cap the server
    // enforces, so the limit is visible before a file is picked.
    expect(page).toContain("JPG, PNG, or WebP, up to 10 MB.");
    expect(page).toContain("Choose a file from Files, Photos, or your camera.");
  });
});

describe("Documents step — help moved to the home-page upload entry", () => {
  const upload = src("lib/marketing/report-upload.tsx");
  const page = src("app/onboarding/page.tsx");

  it("the walkthrough and stuck helpers live in the marketing upload entry", () => {
    expect(upload).toContain("How to get your reports");
    expect(upload).toContain("stuck getting my reports");
    expect(upload).toContain("WALKTHROUGH_STEPS");
    expect(upload).toContain("AnnualCreditReport.com");
    expect(upload).toContain("1-877-322-8228");
    expect(upload).toContain("P.O. Box 105281");
    expect(upload).toContain("Message the case team");
  });

  it("the wizard no longer carries the walkthrough or stuck panels", () => {
    expect(page).not.toContain("How to get your reports");
    expect(page).not.toContain("I’m stuck getting my reports");
    expect(page).not.toContain("WALKTHROUGH_STEPS");
    expect(page).not.toContain("1-877-322-8228");
    expect(page).not.toContain("Message the case team");
  });
});

describe("Documents step — spoken copy directs to reports, license, and bill here", () => {
  it("documents message names the reports, license, and bill here", () => {
    const def = STEP_DEFINITIONS.documents;
    expect(def.message).toMatch(/credit reports/i);
    expect(def.message).toMatch(/driver’s license/i);
    expect(def.message).toMatch(/utility bill/i);
    expect(def.message).toMatch(/one report is enough to start/i);
    expect(def.avatarScript).toMatch(/credit reports/i);
    expect(def.headline).toMatch(/reports, license, and a bill/i);
  });

  it("keeps the II.4/II.5 contract: no question on this step, and message rails", () => {
    const def = STEP_DEFINITIONS.documents;
    // Owner instruction 2026-11-20: the "Which of these do you have
    // ready right now?" question (and its five quick replies) was
    // removed — the license and bill boxes are the whole action.
    expect(def.nextQuestion).toBe("");
    expect(def.inputType).toBe("none");
    expect(def.quickReplies).toEqual([]);
    expect(def.minutesRemaining).toBe(3);
    expect(def.ctaLabel).toBe("Next");
    expect(wordCount(def.message)).toBeGreaterThanOrEqual(90);
    expect(wordCount(def.message)).toBeLessThanOrEqual(150);
    expect(def.message.split("\n\n")).toHaveLength(2);
    expect(def.message).not.toContain("?");
    expect(def.keyPoints).toHaveLength(3);
  });
});

describe("Identity images — shared record between wizard and Documents page", () => {
  beforeEach(() => {
    __resetS3ForTests();
    __clearStoreForTests();
    setS3Env();
    __setS3FetchForTests(okFetch(200));
  });

  afterEach(() => {
    __resetS3ForTests();
    __clearStoreForTests();
    clearS3Env();
    delete process.env.STORAGE_PROVIDER;
  });

  it("POST stores the image, returns stored 's3', and records it on the session", async () => {
    const session = createSession("test-identity-consumer");
    const res = await postIdentityImage(session.id, "photo-id", "license.jpg", "image/jpeg");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.stored).toBe("stored");
    expect(data.s3Key).toBe("identity/test-identity-consumer/photo-id-license.jpg");
    expect(data.fileName).toBe("license.jpg");
    const stored = getSession(session.id)!;
    expect(stored.identityImages.photoId).toEqual({ s3Key: data.s3Key, fileName: "license.jpg" });
    expect(stored.identityImages.proofOfAddress).toBeNull();
  });

  it("GET returns what POST stored — the read both pages use on load", async () => {
    const session = createSession("test-identity-consumer");
    await postIdentityImage(session.id, "photo-id", "license.jpg", "image/jpeg");
    await postIdentityImage(session.id, "proof-of-address", "utility-bill.png", "image/png");
    const res = await getIdentityImages(session.id);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.photoId).toEqual({
      s3Key: "identity/test-identity-consumer/photo-id-license.jpg",
      fileName: "license.jpg",
    });
    expect(data.proofOfAddress).toEqual({
      s3Key: "identity/test-identity-consumer/proof-of-address-utility-bill.png",
      fileName: "utility-bill.png",
    });
  });

  it("the session summary carries the same images, so the wizard and Documents page agree", async () => {
    const session = createSession("test-identity-consumer");
    await postIdentityImage(session.id, "photo-id", "license.jpg", "image/jpeg");
    const { GET } = await import("@/app/api/onboarding/session/route");
    const res = await GET(new Request(`http://localhost/api/onboarding/session?id=${encodeURIComponent(session.id)}`));
    expect(res.status).toBe(200);
    const summary = await res.json();
    expect(summary.identityImages.photoId).toEqual({
      s3Key: "identity/test-identity-consumer/photo-id-license.jpg",
      fileName: "license.jpg",
    });
    expect(summary.identityImages.proofOfAddress).toBeNull();
  });

  it("DELETE clears one kind and leaves the other attached", async () => {
    const session = createSession("test-identity-consumer");
    await postIdentityImage(session.id, "photo-id", "license.jpg", "image/jpeg");
    await postIdentityImage(session.id, "proof-of-address", "utility-bill.png", "image/png");
    const { DELETE } = await import("@/app/api/documents/identity-images/route");
    const res = await DELETE(
      new Request("http://localhost/api/documents/identity-images", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, kind: "photo-id" }),
      }),
    );
    expect(res.status).toBe(200);
    const after = await getIdentityImages(session.id);
    const data = await after.json();
    expect(data.photoId).toBeNull();
    expect(data.proofOfAddress).not.toBeNull();
    expect(getSession(session.id)!.identityImages.photoId).toBeNull();
  });

  it("a re-upload replaces the stored image for that kind", async () => {
    const session = createSession("test-identity-consumer");
    await postIdentityImage(session.id, "photo-id", "license-old.jpg", "image/jpeg");
    await postIdentityImage(session.id, "photo-id", "license-new.jpg", "image/jpeg");
    const data = await (await getIdentityImages(session.id)).json();
    expect(data.photoId.fileName).toBe("license-new.jpg");
    expect(data.photoId.s3Key).toBe("identity/test-identity-consumer/photo-id-license-new.jpg");
  });

  it("when S3 is not configured the upload fails honestly and nothing is recorded", async () => {
    clearS3Env();
    __resetS3ForTests();
    const session = createSession("test-identity-consumer");
    const res = await postIdentityImage(session.id, "photo-id", "license.jpg", "image/jpeg");
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toMatch(/S3 storage is not configured/);
    const stored = getSession(session.id)!;
    expect(stored.identityImages.photoId).toBeNull();
    const read = await getIdentityImages(session.id);
    expect((await read.json()).photoId).toBeNull();
  });

  it("a PDF is rejected by the image-only backend with a plain reason, never recorded", async () => {
    const session = createSession("test-identity-consumer");
    const res = await postIdentityImage(session.id, "photo-id", "license.pdf", "application/pdf");
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.error).toMatch(/JPEG, PNG, or WebP/);
    expect(getSession(session.id)!.identityImages.photoId).toBeNull();
  });

  it("GET needs a session id and a real session", async () => {
    const { GET } = await import("@/app/api/documents/identity-images/route");
    const missing = await GET(new Request("http://localhost/api/documents/identity-images"));
    expect(missing.status).toBe(400);
    const unknown = await getIdentityImages("no-such-session");
    expect(unknown.status).toBe(404);
  });

  it("the Documents page reads the same shared record on load", () => {
    const page = src("app/documents/page.tsx");
    expect(page).toContain("session.identityImages");
    expect(page).toContain("setPhotoIdKey(images.photoId.s3Key)");
    expect(page).toContain("setProofOfAddressKey(images.proofOfAddress.s3Key)");
    expect(page).toContain("Uploaded");
    expect(page).toContain("ready to attach.");
  });
});
