/**
 * Documents real-path gating + draft-route session profile.
 *
 * Synthetic data only (repo convention: Jordan Lee / 123 Main St /
 * Springfield IL 62701 / jordan@example.com). No real consumer data.
 *
 * Covers the pure gating decision (resolveDocumentsMode) and the
 * draft route's server-side profile resolution from a stored
 * onboarding session (profileFromSession + POST { sessionId }).
 */

import { describe, it, expect } from "vitest";
import { resolveDocumentsMode } from "@/lib/documents/mode";
import type { ExtractionStatus } from "@/lib/documents/mode";
import { extractSsnLastFour, formatPhoneForLetter, profileFromSession } from "@/lib/documents/profile-from-session";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import type { OnboardingSession } from "@/lib/onboarding/store";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits } from "@/lib/audit/store";
import { prepareConfirmationSet } from "@/lib/documents/engine";
import { clearDocumentsStore, getDocument } from "@/lib/documents/store";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";

describe("resolveDocumentsMode — real by default, demo only on explicit choice", () => {
  const base = { sessionId: "sess_test", extractionStatus: "idle" as ExtractionStatus | null, hasRealRun: false, demoChosen: false };
  it("no session → needs-session (never demo data)", () => {
    expect(resolveDocumentsMode({ ...base, sessionId: null })).toBe("needs-session");
    expect(resolveDocumentsMode({ ...base, sessionId: "" })).toBe("needs-session");
  });
  it("session + extraction ready → real", () => {
    expect(resolveDocumentsMode({ ...base, extractionStatus: "ready" })).toBe("real");
  });
  it("session + extraction idle / reading / failed / unknown → needs-upload", () => {
    expect(resolveDocumentsMode({ ...base, extractionStatus: "idle" })).toBe("needs-upload");
    expect(resolveDocumentsMode({ ...base, extractionStatus: "reading" })).toBe("needs-upload");
    expect(resolveDocumentsMode({ ...base, extractionStatus: "failed" })).toBe("needs-upload");
    expect(resolveDocumentsMode({ ...base, extractionStatus: null })).toBe("needs-upload");
  });
  it("session + existing real run → real even when extraction is not ready", () => {
    expect(resolveDocumentsMode({ ...base, extractionStatus: "idle", hasRealRun: true })).toBe("real");
    expect(resolveDocumentsMode({ ...base, extractionStatus: null, hasRealRun: true })).toBe("real");
  });
  it("explicit demo choice → demo, even when real data exists; otherwise demo never wins", () => {
    expect(resolveDocumentsMode({ ...base, extractionStatus: "ready", demoChosen: true })).toBe("demo");
    expect(resolveDocumentsMode({ ...base, extractionStatus: "ready", demoChosen: false })).toBe("real");
    expect(resolveDocumentsMode({ ...base, sessionId: null, demoChosen: true })).toBe("demo");
  });
});

describe("extractSsnLastFour — raw four digits or the masked •••-••-1234 form only", () => {
  it("accepts raw last four and the masked form", () => {
    expect(extractSsnLastFour("1234")).toBe("1234");
    expect(extractSsnLastFour("•••-••-1234")).toBe("1234");
  });
  it("rejects anything that is not a last-four, including a full SSN", () => {
    expect(extractSsnLastFour("123-45-6789")).toBeNull();
    expect(extractSsnLastFour("123456789")).toBeNull();
    expect(extractSsnLastFour("")).toBeNull();
    expect(extractSsnLastFour(null)).toBeNull();
    expect(extractSsnLastFour(undefined)).toBeNull();
  });
});

/** A stored session for the synthetic consumer Jordan Lee. */
function jordanSession(overrides: Record<string, unknown> = {}): OnboardingSession {
  __clearStoreForTests();
  const session = createSession("jordan-consumer");
  Object.assign(session.contact, {
    email: "jordan@example.com",
    phone: "+15551234567",
    mailingFirstName: "Jordan",
    mailingLastName: "Lee",
    mailingStreet: "123 Main St",
    mailingCity: "Springfield",
    mailingState: "IL",
    mailingZip: "62701",
    dateOfBirth: "1990-01-15",
    ssnLastFour: "1234",
    ...overrides,
  });
  return session;
}

describe("formatPhoneForLetter — E.164 stored phone in display form, so the §14 gate does not read it as an account number", () => {
  it("formats 10-digit US numbers and leaves anything else exactly as stored", () => {
    expect(formatPhoneForLetter("+15551234567")).toBe("(555) 123-4567");
    expect(formatPhoneForLetter("5551234567")).toBe("(555) 123-4567");
    expect(formatPhoneForLetter("555-123-4567")).toBe("(555) 123-4567");
    expect(formatPhoneForLetter("+442071234567")).toBe("+442071234567");
    expect(formatPhoneForLetter("")).toBe("");
  });
});

describe("profileFromSession — server-side profile from the stored session", () => {
  it("builds the profile from mailing name/address, phone, email, DOB and SSN last four", () => {
    const session = jordanSession();
    session.uploadRecords = [
      {
        bureau: "Experian",
        fileName: "experian.pdf",
        fileType: "application/pdf",
        fileSizeBytes: 1234,
        reportDate: null,
        reportNumberLastFour: "•••• 4321",
        uploadedAt: new Date().toISOString(),
        stored: "session-only",
        s3Key: null,
        merged: false,
      },
    ];
    const built = profileFromSession(session);
    expect("profile" in built).toBe(true);
    if (!("profile" in built)) return;
    expect(built.profile.legalName).toBe("Jordan Lee");
    expect(built.profile.street).toBe("123 Main St");
    expect(built.profile.city).toBe("Springfield");
    expect(built.profile.state).toBe("IL");
    expect(built.profile.zip).toBe("62701");
    expect(built.profile.phone).toBe("(555) 123-4567"); // E.164 stored, display form in the letter
    expect(built.profile.email).toBe("jordan@example.com");
    expect(built.profile.dateOfBirth).toBe("1990-01-15");
    expect(built.profile.ssnLastFour).toBe("1234");
    expect(built.profile.reportNumbers?.Experian).toBe("•••• 4321");
  });

  it("accepts the masked ssnLastFour form •••-••-1234", () => {
    const built = profileFromSession(jordanSession({ ssnLastFour: "•••-••-1234" }));
    expect("profile" in built).toBe(true);
    if ("profile" in built) expect(built.profile.ssnLastFour).toBe("1234");
  });

  it("missing DOB, SSN last four, or mailing name/address → 400-style error naming onboarding, never invented values", () => {
    for (const overrides of [
      { dateOfBirth: null },
      { ssnLastFour: null },
      { ssnLastFour: "123-45-6789" },
      { mailingFirstName: null, mailingLastName: null },
      { mailingStreet: null },
      { mailingZip: null },
    ]) {
      const built = profileFromSession(jordanSession(overrides));
      expect("error" in built).toBe(true);
      if ("error" in built) {
        expect(built.error).toMatch(/onboarding/);
        expect(built.error).not.toContain("Jordan");
      }
    }
  });
});

describe("POST /api/documents/draft with { sessionId }", () => {
  function postDraft(body: Record<string, unknown>) {
    return import("@/app/api/documents/draft/route").then(({ POST }) =>
      POST(new Request("http://localhost/api/documents/draft", { method: "POST", body: JSON.stringify(body) })),
    );
  }

  it("drafts from the session profile: letter names Jordan Lee, never the demo consumer, and the response carries no SSN", async () => {
    clearAudits();
    clearDocumentsStore();
    const session = jordanSession();
    const run = runAudit({ consumerId: "jordan-consumer", reports: FX_01 });
    const set = prepareConfirmationSet(run, "jordan-consumer");
    const res = await postDraft({
      auditRunId: run.id,
      setId: set.id,
      sessionId: session.id,
      identityEnclosures: { photoId: true, proofOfAddress: true },
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data.documents)).toBe(true);
    expect(data.documents.length).toBeGreaterThan(0);
    // The real-path letters pass the §14 quality gate (the stored
    // E.164 phone must not be read as an unmasked account number).
    for (const d of data.documents as { qualityGate: { passed: boolean; failures: string[] }; readiness: string }[]) {
      expect(d.qualityGate.passed, `gate failures: ${d.qualityGate.failures.join(" ")}`).toBe(true);
      expect(d.readiness).toBe("MAIL-READY");
    }
    expect(JSON.stringify(data)).not.toContain("1234");
    const first = data.documents[0] as { id: string };
    const doc = getDocument(first.id);
    expect(doc).toBeDefined();
    expect(doc!.body).toContain("Jordan Lee");
    expect(doc!.body).toContain("123 Main St");
    expect(doc!.body).toContain("•••-••-1234");
    expect(doc!.body).not.toContain("Alex Morgan");
  });

  it("incomplete session contact → 400 telling the consumer to add the details in onboarding", async () => {
    clearAudits();
    clearDocumentsStore();
    const session = jordanSession({ dateOfBirth: null, ssnLastFour: null });
    const run = runAudit({ consumerId: "jordan-consumer", reports: FX_01 });
    const set = prepareConfirmationSet(run, "jordan-consumer");
    const res = await postDraft({
      auditRunId: run.id,
      setId: set.id,
      sessionId: session.id,
      identityEnclosures: { photoId: true, proofOfAddress: true },
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
    });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toMatch(/onboarding/);
    expect(data.error).toMatch(/date of birth/);
  });

  it("unknown sessionId → 404", async () => {
    clearAudits();
    clearDocumentsStore();
    const run = runAudit({ consumerId: "jordan-consumer", reports: FX_01 });
    const set = prepareConfirmationSet(run, "jordan-consumer");
    const res = await postDraft({
      auditRunId: run.id,
      setId: set.id,
      sessionId: "no-such-session",
      identityEnclosures: { photoId: true, proofOfAddress: true },
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
    });
    expect(res.status).toBe(404);
  });

  it("existing { profile } path still works unchanged — for the demo run only (FA-002)", async () => {
    clearAudits();
    clearDocumentsStore();
    const run = runAudit({ consumerId: "synthetic-consumer", reports: FX_01 });
    const set = prepareConfirmationSet(run, "synthetic-consumer");
    const res = await postDraft({
      auditRunId: run.id,
      setId: set.id,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: { photoId: true, proofOfAddress: true },
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.documents.length).toBeGreaterThan(0);
  });

  it("neither profile nor sessionId → 400 profile is required (demo run); a real run without a session is 403", async () => {
    clearAudits();
    clearDocumentsStore();
    const demoRun = runAudit({ consumerId: "synthetic-consumer", reports: FX_01 });
    const demoSet = prepareConfirmationSet(demoRun, "synthetic-consumer");
    const res = await postDraft({
      auditRunId: demoRun.id,
      setId: demoSet.id,
      identityEnclosures: { photoId: true, proofOfAddress: true },
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/profile is required/);
    const realRun = runAudit({ consumerId: "test-3", reports: FX_01 });
    const realSet = prepareConfirmationSet(realRun, "test-3");
    const refused = await postDraft({
      auditRunId: realRun.id,
      setId: realSet.id,
      identityEnclosures: { photoId: true, proofOfAddress: true },
      identityImageKeys: { photoId: "identity/test-consumer/photo-id.jpg", proofOfAddress: "identity/test-consumer/proof-of-address.jpg" },
    });
    expect(refused.status).toBe(403);
  });
});
