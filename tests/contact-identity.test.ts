/**
 * Contact identity tests — DOB + SSN last-4 (Pass 1, slice 1).
 *
 * The onboarding wizard collects a SessionContact but had no date of
 * birth and no SSN last-4, so drafted letters fell back to synthetic
 * fixture values. The contact now carries both, validated on save,
 * and the drafting engine prints them from the profile it is given.
 *
 * Synthetic data only: DOB 1990-06-15 and last-four 1234 belong to
 * no real person. No real consumer data, no full SSN, and no full
 * account number anywhere in this file.
 */

import { describe, it, expect, beforeEach } from "vitest";
import {
  createSession,
  emptyContact,
  getSession,
  validateDateOfBirth,
  validateSsnLastFour,
  __clearStoreForTests,
  __hydrateFromRows,
} from "../lib/onboarding/store";
import { maskSsnLastFour } from "../lib/foundation/masking";
import { POST } from "@/app/api/onboarding/contact/route";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits } from "@/lib/audit/store";
import { buildConfirmationCards } from "@/lib/documents/confirmation";
import { draftDocuments } from "@/lib/documents/drafting";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";
import { clearDocumentsStore } from "@/lib/documents/store";

const ENCLOSURES = { photoId: true, proofOfAddress: true };

function postContact(body: Record<string, unknown>) {
  return POST(
    new Request("http://localhost/api/onboarding/contact", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("validateDateOfBirth", () => {
  it("accepts a valid past date and normalizes it to ISO", () => {
    const result = validateDateOfBirth("1990-06-15");
    expect(result).toEqual({ ok: true, normalized: "1990-06-15" });
  });

  it("rejects a non-ISO format", () => {
    expect(validateDateOfBirth("06/15/1990").ok).toBe(false);
    expect(validateDateOfBirth("1990-6-15").ok).toBe(false);
    expect(validateDateOfBirth("June 15, 1990").ok).toBe(false);
  });

  it("rejects an impossible calendar date", () => {
    expect(validateDateOfBirth("2026-02-30").ok).toBe(false);
    expect(validateDateOfBirth("2025-02-29").ok).toBe(false);
    expect(validateDateOfBirth("1990-13-01").ok).toBe(false);
  });

  it("rejects a future date and today", () => {
    const today = new Date().toISOString().slice(0, 10);
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    expect(validateDateOfBirth(tomorrow).ok).toBe(false);
    expect(validateDateOfBirth(today).ok).toBe(false);
    expect(validateDateOfBirth("2999-01-01").ok).toBe(false);
  });

  it("rejects a date more than 120 years ago", () => {
    expect(validateDateOfBirth("1900-01-01").ok).toBe(false);
    expect(validateDateOfBirth("1800-06-15").ok).toBe(false);
  });
});

describe("validateSsnLastFour", () => {
  it("accepts exactly 4 digits", () => {
    expect(validateSsnLastFour("1234")).toEqual({ ok: true, normalized: "1234" });
  });

  it("rejects a 9-digit full SSN without echoing it", () => {
    const result = validateSsnLastFour("123456789");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).not.toContain("123456789");
      expect(result.reason).toMatch(/last 4/i);
    }
  });

  it("rejects a dashed full SSN without echoing it", () => {
    const result = validateSsnLastFour("123-45-6789");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).not.toContain("123-45-6789");
      expect(result.reason).not.toContain("12345");
    }
  });

  it("rejects any input of 5+ digits", () => {
    expect(validateSsnLastFour("12345").ok).toBe(false);
    expect(validateSsnLastFour("123456").ok).toBe(false);
    expect(validateSsnLastFour("12345").ok).toBe(false);
  });

  it("rejects fewer than 4 digits and non-digits", () => {
    expect(validateSsnLastFour("123").ok).toBe(false);
    expect(validateSsnLastFour("12a4").ok).toBe(false);
    expect(validateSsnLastFour("").ok).toBe(false);
  });
});

describe("maskSsnLastFour", () => {
  it("produces the •••-••-1234 form", () => {
    expect(maskSsnLastFour("1234")).toBe("•••-••-1234");
  });
});

describe("SessionContact identity fields", () => {
  beforeEach(() => {
    __clearStoreForTests();
  });

  it("new contacts start with dateOfBirth and ssnLastFour null", () => {
    expect(emptyContact().dateOfBirth).toBeNull();
    expect(emptyContact().ssnLastFour).toBeNull();
    const session = createSession("consumer_test_identity");
    expect(session.contact.dateOfBirth).toBeNull();
    expect(session.contact.ssnLastFour).toBeNull();
  });

  it("hydrating an old snapshot without the fields defaults them to null", () => {
    const session = createSession("consumer_test_identity_old");
    // An old snapshot: contact saved before dateOfBirth / ssnLastFour existed.
    const { dateOfBirth: _dob, ssnLastFour: _ssn, ...oldContact } = session.contact;
    void _dob;
    void _ssn;
    __hydrateFromRows("record_snapshots", [
      {
        aggregate: "onboarding_sessions",
        app_id: session.id,
        snapshot: { ...session, contact: oldContact },
      },
    ]);
    const hydrated = getSession(session.id)!;
    expect(hydrated.contact.dateOfBirth).toBeNull();
    expect(hydrated.contact.ssnLastFour).toBeNull();
    // The fields the old snapshot did have survive hydration.
    expect(hydrated.contact.email).toBe(session.contact.email);
  });
});

describe("POST /api/onboarding/contact — date of birth and SSN last-4", () => {
  beforeEach(() => {
    __clearStoreForTests();
  });

  it("400s for a full SSN and never echoes it back", async () => {
    const session = createSession("consumer_test_identity_route");
    const res = await postContact({ sessionId: session.id, ssnLastFour: "123456789" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).not.toContain("123456789");
    expect(getSession(session.id)!.contact.ssnLastFour).toBeNull();

    const dashed = await postContact({ sessionId: session.id, ssnLastFour: "123-45-6789" });
    expect(dashed.status).toBe(400);
    const dashedBody = (await dashed.json()) as { error: string };
    expect(dashedBody.error).not.toContain("123-45-6789");
    expect(getSession(session.id)!.contact.ssnLastFour).toBeNull();
  });

  it("400s for a bad date of birth", async () => {
    const session = createSession("consumer_test_identity_route_dob");
    const res = await postContact({ sessionId: session.id, dateOfBirth: "2026-02-30" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error.length).toBeGreaterThan(0);
    expect(getSession(session.id)!.contact.dateOfBirth).toBeNull();

    const future = await postContact({ sessionId: session.id, dateOfBirth: "2999-01-01" });
    expect(future.status).toBe(400);
    expect(getSession(session.id)!.contact.dateOfBirth).toBeNull();
  });

  it("saves DOB and SSN last-4 independently; the response shows the masked SSN", async () => {
    const session = createSession("consumer_test_identity_route_ok");
    const dobRes = await postContact({ sessionId: session.id, dateOfBirth: "1990-06-15" });
    expect(dobRes.status).toBe(200);
    const dobBody = (await dobRes.json()) as {
      contact: { dateOfBirth: string | null; ssnLastFour: string | null };
    };
    expect(dobBody.contact.dateOfBirth).toBe("1990-06-15");
    expect(dobBody.contact.ssnLastFour).toBeNull();

    const ssnRes = await postContact({ sessionId: session.id, ssnLastFour: "1234" });
    expect(ssnRes.status).toBe(200);
    const ssnBody = (await ssnRes.json()) as {
      contact: { dateOfBirth: string | null; ssnLastFour: string | null };
    };
    expect(ssnBody.contact.ssnLastFour).toBe("•••-••-1234");
    // The DOB saved on its own is still there.
    expect(ssnBody.contact.dateOfBirth).toBe("1990-06-15");
    // Stored server-side as the 4 digits; masked only on the way out.
    expect(getSession(session.id)!.contact.ssnLastFour).toBe("1234");
    expect(getSession(session.id)!.contact.dateOfBirth).toBe("1990-06-15");
  });

  it("mentions the new fields when nothing is supplied", async () => {
    const session = createSession("consumer_test_identity_route_empty");
    const res = await postContact({ sessionId: session.id });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/date of birth/i);
    expect(body.error).toMatch(/SSN last 4/i);
  });
});

describe("drafting uses the profile's DOB and masked SSN last-4", () => {
  beforeEach(() => {
    clearAudits();
    clearDocumentsStore();
  });

  it("prints the consumer's own DOB and masked last-4 in the identification block", () => {
    const run = runAudit({ consumerId: "test-contact-identity", reports: FX_01 });
    const set = buildConfirmationCards(run, "test-contact-identity");
    const profile = { ...SYNTHETIC_CONSUMER, dateOfBirth: "1990-06-15", ssnLastFour: "1234" };
    const { documents } = draftDocuments({ run, confirmationSet: set, profile, identityEnclosures: ENCLOSURES });
    expect(documents.length).toBeGreaterThan(0);
    for (const doc of documents) {
      expect(doc.body).toContain("SSN: •••-••-1234");
      expect(doc.body).toContain("Date of birth: 1990-06-15");
      // No fixture DOB / SSN from the synthetic consumer leaks in.
      expect(doc.body).not.toContain("1985-04-12");
      expect(doc.body).not.toContain("6789");
    }
  });

  it("a missing DOB / SSN last-4 renders as a plain missing value, never fixture data", () => {
    const run = runAudit({ consumerId: "test-contact-identity", reports: FX_01 });
    const set = buildConfirmationCards(run, "test-contact-identity");
    const profile = {
      legalName: "Jordan Lee",
      street: "123 Main St",
      city: "Springfield",
      state: "IL",
      zip: "62701",
      phone: "555-123-4567",
      email: "jordan@example.com",
      dateOfBirth: "",
      ssnLastFour: "",
    };
    const { documents } = draftDocuments({ run, confirmationSet: set, profile, identityEnclosures: ENCLOSURES });
    expect(documents.length).toBeGreaterThan(0);
    for (const doc of documents) {
      expect(doc.body).toContain("Jordan Lee");
      expect(doc.body).toContain("SSN: •••-••-");
      expect(doc.body).toContain("Date of birth: ");
      expect(doc.body).not.toContain("Alex Morgan");
      expect(doc.body).not.toContain("1985-04-12");
      expect(doc.body).not.toContain("6789");
    }
  });
});
