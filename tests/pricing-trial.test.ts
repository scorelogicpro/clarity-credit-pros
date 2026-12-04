/**
 * Pricing + redesign tests — 2026-11-19.
 *
 * - 3-day free trial, then $49/month, NO $99 setup fee (michael).
 * - Merged 3-bureau upload: one file, all three slots, one S3 key.
 * - Contact validation for the post-core wizard screens (email,
 *   phone, mailing address) and the trial clock.
 * - Bureau addresses: the single source (lib/documents/bureau-
 *   addresses.ts) is what the drafting engine cites.
 */

import { describe, it, expect } from "vitest";
import {
  MONTHLY_CENTS,
  TRIAL_DAYS,
  planTotalCents,
  trialCancelledCents,
  trialEndsAt,
} from "../lib/marketing/content";
import {
  emptySlots,
  recordMergedUpload,
  recordUpload,
  uploadProgress,
} from "../lib/onboarding/upload";
import {
  buildMergedUploadKey,
  buildUploadKey,
  isValidS3Key,
} from "../lib/integrations/file-store";
import {
  createSession,
  emptyContact,
  validateEmail,
  validateMailingAddress,
  validatePhone,
  __clearStoreForTests,
} from "../lib/onboarding/store";
import { BUREAU_ADDRESSES } from "../lib/documents/bureau-addresses";
import { BUREAU_ADDRESSES as DRAFTING_ADDRESSES } from "../lib/documents/drafting";

describe("Pricing — MyFreeScoreNow plan $49.99/month (Clarity Credit Pros), no setup fee", () => {
  it("monthly is $49.99; the 3-day trial constant remains for the Stripe path", () => {
    expect(TRIAL_DAYS).toBe(3);
    expect(MONTHLY_CENTS).toBe(4999);
  });

  it("plan math: $49.99 per month, months clamped to 1–24", () => {
    expect(planTotalCents("monthly", 1)).toBe(4999);
    expect(planTotalCents("monthly", 24)).toBe(4999 * 24);
    expect(planTotalCents("monthly", 0)).toBe(4999);
    expect(planTotalCents("monthly", 99)).toBe(4999 * 24);
  });

  it("cancelling inside the trial costs $0", () => {
    expect(trialCancelledCents()).toBe(0);
  });

  it("trial ends exactly 3 days after it starts", () => {
    expect(trialEndsAt(new Date("2026-11-19T12:00:00.000Z"))).toBe("2026-11-22T12:00:00.000Z");
  });
});

describe("Merged 3-bureau upload", () => {
  it("one merged file marks all three slots and returns one record per bureau", () => {
    const { slots, records, validation } = recordMergedUpload(emptySlots(), {
      fileName: "all-three.pdf",
      fileType: "application/pdf",
      fileSizeBytes: 12345,
    });
    expect(validation.ok).toBe(true);
    expect(records).toHaveLength(3);
    expect(records.map((r) => r.bureau)).toEqual(["Experian", "Equifax", "TransUnion"]);
    for (const record of records) {
      expect(record.merged).toBe(true);
      expect(record.fileName).toBe("all-three.pdf");
      expect(record.stored).toBe("session-only");
      expect(record.s3Key).toBeNull();
    }
    expect(slots.every((s) => s.status === "uploaded")).toBe(true);
    expect(uploadProgress({ uploadSlots: slots, extractionRows: [] }).label).toBe("3 of 3 uploaded");
  });

  it("a merged file with a bad type or size is rejected and marks nothing", () => {
    const badType = recordMergedUpload(emptySlots(), {
      fileName: "report.exe",
      fileType: "application/x-msdownload",
      fileSizeBytes: 100,
    });
    expect(badType.validation.ok).toBe(false);
    expect(badType.records).toHaveLength(0);
    expect(badType.slots.every((s) => s.status === "empty")).toBe(true);

    const tooBig = recordMergedUpload(emptySlots(), {
      fileName: "huge.pdf",
      fileType: "application/pdf",
      fileSizeBytes: 26 * 1024 * 1024,
    });
    expect(tooBig.validation.ok).toBe(false);
    expect(tooBig.records).toHaveLength(0);
  });

  it("a single-bureau upload is not merged", () => {
    const { record } = recordUpload(emptySlots(), {
      bureau: "Experian",
      fileName: "experian.pdf",
      fileType: "application/pdf",
      fileSizeBytes: 100,
    });
    expect(record?.merged).toBe(false);
  });

  it("merged S3 key uses the merged/ segment and never collides with a per-bureau key", () => {
    const merged = buildMergedUploadKey("consumer_1", "sess_1", "all-three.pdf");
    expect(merged).toBe("uploads/consumer_1/sess_1/merged/all-three.pdf");
    expect(isValidS3Key(merged)).toBe(true);
    for (const bureau of ["Experian", "Equifax", "TransUnion"] as const) {
      expect(buildUploadKey("consumer_1", "sess_1", bureau, "all-three.pdf")).not.toBe(merged);
    }
  });
});

describe("Contact validation (post-core wizard screens)", () => {
  it("email: accepts a normal address, rejects missing @ / domain / spaces", () => {
    expect(validateEmail("jordan@example.com")).toEqual({ ok: true, normalized: "jordan@example.com" });
    expect(validateEmail("  Jordan@Example.COM ").ok).toBe(true);
    expect(validateEmail("not-an-email").ok).toBe(false);
    expect(validateEmail("a@b").ok).toBe(false);
    expect(validateEmail("a @b.com").ok).toBe(false);
  });

  it("phone: 10-digit US normalizes to +1, rejects too-short and letters", () => {
    expect(validatePhone("(555) 555-0100")).toEqual({ ok: true, normalized: "+15555550100" });
    expect(validatePhone("5555550100")).toEqual({ ok: true, normalized: "+15555550100" });
    expect(validatePhone("+44 20 7946 0958")).toEqual({ ok: true, normalized: "+442079460958" });
    expect(validatePhone("555-0100").ok).toBe(false);
    expect(validatePhone("call me").ok).toBe(false);
  });

  it("mailing address: all six fields required, 2-letter state, 5-digit ZIP", () => {
    const good = {
      firstName: "Jordan",
      lastName: "Lee",
      street: "123 Main St",
      city: "Springfield",
      state: "IL",
      zip: "62701",
    };
    expect(validateMailingAddress(good)).toEqual({ ok: true });
    expect(validateMailingAddress({ ...good, zip: "62701-1234" }).ok).toBe(true);
    expect(validateMailingAddress({ ...good, firstName: "" }).ok).toBe(false);
    expect(validateMailingAddress({ ...good, street: "" }).ok).toBe(false);
    expect(validateMailingAddress({ ...good, state: "Alabama" }).ok).toBe(false);
    expect(validateMailingAddress({ ...good, zip: "3654" }).ok).toBe(false);
    expect(validateMailingAddress({ ...good, zip: "ABCDE" }).ok).toBe(false);
  });

  it("new sessions start with an empty contact (nothing prefilled)", () => {
    __clearStoreForTests();
    const session = createSession("consumer_test_contact");
    expect(session.contact).toEqual(emptyContact());
    expect(session.contact.email).toBeNull();
    expect(session.contact.phone).toBeNull();
    expect(session.contact.textConsent).toBe(false);
    expect(session.contact.trial.startedAt).toBeNull();
    expect(session.contact.trial.cancelled).toBe(false);
    expect(session.contact.notificationsAllowed).toBeNull();
    __clearStoreForTests();
  });
});

describe("Bureau addresses — one source for preview and drafting", () => {
  it("the preview addresses are the drafting engine's addresses", () => {
    expect(BUREAU_ADDRESSES).toEqual(DRAFTING_ADDRESSES);
  });

  it("all three bureaus have a published dispute address", () => {
    expect(BUREAU_ADDRESSES.Experian.address).toBe("P.O. Box 4500, Allen, TX 75013");
    expect(BUREAU_ADDRESSES.Equifax.address).toBe("P.O. Box 740256, Atlanta, GA 30374-0256");
    expect(BUREAU_ADDRESSES.TransUnion.address).toBe("P.O. Box 2000, Chester, PA 19016");
  });
});
