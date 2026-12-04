/**
 * 2026-11-22 fixes (michael):
 *  1. Every disputed account in a letter names the account: creditor,
 *     masked account number, and that bureau's reported values.
 *  2. A letter can be signed without mailing it (the signature card).
 *  3. Every letter downloads as a PDF — signature in place, the
 *     driver's license and utility bill embedded at the bottom.
 *  4. The Freeze Center reuses the name, address, DOB and SSN last
 *     four from setup, even after a server restart.
 *  5. Freeze letters use the agency's verified address — no typing.
 */

import { beforeEach, describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { PDFDocument } from "pdf-lib";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits } from "@/lib/audit/store";
import { draftPackage, openDocument, prepareConfirmationSet, signDocumentOnly } from "@/lib/documents/engine";
import { clearDocumentsStore, getAuthorizationForDocument, getDocument, getSavedSignature } from "@/lib/documents/store";
import { fieldLabel, itemIdentification } from "@/lib/documents/drafting";
import { renderLetterPdf } from "@/lib/documents/letter-pdf";
import { renderLetterHtml } from "@/lib/documents/render-html";
import { renderFreezeRequestHtml } from "@/lib/freeze/render-html";
import { identityImageKeysFor } from "@/lib/documents/enclosures";
import { applyPrefillToProfile, buildPrefillPlan } from "@/lib/freeze/prefill";
import { emptyFreezeProfile } from "@/lib/freeze/profile-form";
import { __clearIntakeRegistryForTests } from "@/lib/foundation/intake-fields";
import { createSession } from "@/lib/onboarding/store";
import { clearStaffStore } from "@/lib/staff/store";
import type { ConsumerProfile, DisputeDocument } from "@/lib/documents/types";

const CONSUMER = "test-letters-1122";
const PROFILE: ConsumerProfile = {
  legalName: "Jordan Lee",
  street: "456 Oak Ave",
  city: "Springfield",
  state: "IL",
  zip: "62701",
  phone: "555-987-6543",
  email: "jordan.lee@example.com",
  dateOfBirth: "1990-01-15",
  ssnLastFour: "1234",
};
// 1×1 PNG and a minimal valid JPEG (baseline, 1×1).
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const JPEG_1PX = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  "base64",
);

function draftedDocs(): DisputeDocument[] {
  clearAudits();
  clearDocumentsStore();
  clearStaffStore();
  const run = runAudit({ consumerId: CONSUMER, reports: FX_01 });
  const set = prepareConfirmationSet(run, CONSUMER);
  return draftPackage({ run, confirmationSet: set, profile: PROFILE, identityEnclosures: { photoId: true, proofOfAddress: true } }).documents;
}

function imageCount(bytes: Uint8Array): number {
  return (Buffer.from(bytes).toString("latin1").match(/\/Subtype\s*\/Image/g) ?? []).length;
}

describe("1 — every disputed account is named in the letter", () => {
  it("each account item carries creditor, account ending, and the bureau's reported values", () => {
    const docs = draftedDocs().filter((d) => d.letter === "D");
    expect(docs.length).toBeGreaterThan(0);
    for (const doc of docs) {
      const items = doc.body.split("\n").filter((l) => l.startsWith("ITEM AC-"));
      expect(items.length).toBeGreaterThan(0);
      for (const line of items) {
        expect(line).toMatch(/^ITEM AC-[A-Z0-9]+ — .+ — (Acct ending \d{4}|Account number not reported)$/);
      }
      expect(doc.body).toMatch(new RegExp(`Reported by ${doc.bureau}: type .+ / status .+ / balance .+ / past due .+ / opened .+ / closed .+ / DOFD .+ / last reported .+`));
      // The findings summary names the account too.
      expect(doc.body).toMatch(/^- AC-[A-Z0-9]+ — .+, (account ending \d{4}|account number not reported): /m);
    }
  });

  it("a blank field prints \"Not reported\", never an invented value", () => {
    const lines = itemIdentification(
      { itemPermanentId: "AC-1", bureau: "Experian", fieldName: "balance", reportedValue: "x", exhibit: "Experian — AC-1 — 6.2 — Exhibit #1 — p.1" } as never,
      { creditor: "Test Bank", accountLastFour: null } as never,
    );
    expect(lines[0]).toBe("ITEM AC-1 — Test Bank — Account number not reported");
    expect(lines[1]).toContain("balance Not reported");
    expect(lines[1]).toContain("DOFD Not reported");
  });

  it("field names read as words", () => {
    expect(fieldLabel("date_of_first_delinquency")).toBe("Date of first delinquency");
    expect(fieldLabel("pastDue")).toBe("Past due");
  });
});

describe("2 — sign a letter without mailing it", () => {
  beforeEach(() => draftedDocs());

  it("records the signature and saves it for reuse; nothing is mailed", () => {
    const doc = draftedDocs().find((d) => d.letter === "D")!;
    openDocument(doc.id);
    const signed = signDocumentOnly({
      documentId: doc.id,
      consumerId: CONSUMER,
      signatureText: "Jordan Lee",
      method: "drawn",
      signatureImage: `data:image/png;base64,${PNG_1PX.toString("base64")}`,
      statementChecked: true,
      saveSignature: true,
    });
    expect(signed.signature?.method).toBe("drawn");
    expect(getDocument(doc.id)?.signature?.signatureText).toBe("Jordan Lee");
    expect(getDocument(doc.id)?.trackingNumber).toBeNull();
    expect(getAuthorizationForDocument(doc.id)).toBeFalsy();
    expect(getSavedSignature(CONSUMER)?.method).toBe("drawn");
  });

  it("refuses a letter that was never opened, and an unchecked statement", () => {
    const doc = draftedDocs().find((d) => d.letter === "D")!;
    expect(() =>
      signDocumentOnly({ documentId: doc.id, consumerId: CONSUMER, signatureText: "Jordan Lee", method: "typed", statementChecked: true }),
    ).toThrow(/did not open/);
    openDocument(doc.id);
    expect(() =>
      signDocumentOnly({ documentId: doc.id, consumerId: CONSUMER, signatureText: "Jordan Lee", method: "typed", statementChecked: false }),
    ).toThrow(/statement/);
  });

  it("the signing pad draws dark ink (a white mark disappears on white paper)", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../app/documents/page.tsx"), "utf-8");
    expect(src).toContain('ctx.strokeStyle = "#15161b"');
    expect(src).not.toContain('ctx.strokeStyle = "#fff"');
    expect(src).toContain("setPointerCapture");
  });
});

describe("3 — PDF download: signature in place, ID and utility bill at the bottom", () => {
  it("embeds the drawn signature and both identity images", async () => {
    const bytes = await renderLetterPdf({
      title: "Formal Dispute",
      body: "LETTER\n\nSincerely,\n\n[Signature]\nJordan Lee\nDate signed: [Date signed]",
      signature: { signatureText: "Jordan Lee", method: "drawn", signatureImage: `data:image/png;base64,${PNG_1PX.toString("base64")}`, signedAt: "2026-11-22T06:00:00Z" },
      enclosures: [
        { kind: "photoId", label: "copy of government-issued photo ID (driver's license)", bytes: JPEG_1PX, contentType: "image/jpeg" },
        { kind: "proofOfAddress", label: "copy of proof of current address (utility bill)", bytes: PNG_1PX, contentType: "image/png" },
      ],
      missingEnclosures: [],
    });
    // Signature + photo ID + utility bill (a PNG with transparency adds a mask object).
    expect(imageCount(bytes)).toBeGreaterThanOrEqual(3);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it("an unsigned letter keeps the blank, is stamped UNSIGNED, and names a missing image", async () => {
    const bytes = await renderLetterPdf({
      title: "Formal Dispute",
      body: "LETTER — § 1681i\n\n[Signature]",
      signature: null,
      unsignedNotice: "UNSIGNED — sign before mailing.",
      enclosures: [],
      missingEnclosures: ["Copy of proof of current address (utility bill)"],
    });
    expect(bytes.length).toBeGreaterThan(500);
    expect(imageCount(bytes)).toBe(0);
  });

  it("the printable dispute letter shows the signature and the current uploads", () => {
    const doc = draftedDocs().find((d) => d.letter === "D")!;
    const html = renderLetterHtml(
      { ...doc, signature: { id: "s", documentId: doc.id, documentVersion: 1, consumerId: CONSUMER, signatureText: "Jordan Lee", method: "typed", signatureImage: null, statementChecked: true, openedAt: "x", signedAt: "2026-11-22T06:00:00Z" } },
      { identityImages: { photoId: "data:image/png;base64,AAAA", proofOfAddress: "data:image/png;base64,BBBB" } },
    ).html;
    expect(html).toContain("/s/ Jordan Lee");
    expect(html).toContain("November 22, 2026");
    expect(html).toContain("driver's license");
    expect(html).toContain("utility bill");
    expect(html.indexOf('<figure class="identity-image photo-id"')).toBeGreaterThan(html.indexOf("/s/ Jordan Lee"));
    expect(html.indexOf('<figure class="identity-image proof-of-address"')).toBeGreaterThan(html.indexOf("/s/ Jordan Lee"));
  });

  it("current uploads on the session win over keys stamped at drafting", () => {
    const keys = identityImageKeysFor(
      { identityImages: { photoId: { s3Key: "new-id", fileName: "a.jpg" }, proofOfAddress: null } } as never,
      { photoId: "old-id", proofOfAddress: "old-poa" },
    );
    expect(keys).toEqual({ photoId: "new-id", proofOfAddress: "old-poa" });
  });

  it("freeze letters print the ID and utility bill at the bottom", () => {
    const html = renderFreezeRequestHtml(
      { id: "fr-1", agencyId: "chexsystems", createdAt: "2026-11-22", destinationSource: "verified", letterText: "SECURITY FREEZE REQUEST\n\nPlease place a freeze." } as never,
      { photoId: "data:image/png;base64,AAAA", proofOfAddress: "data:image/png;base64,BBBB" },
    );
    expect(html).toContain("Enclosed identity documents");
    expect(html.indexOf('<figure class="identity-image photo-id"')).toBeGreaterThan(html.indexOf("Please place a freeze."));
    expect(html.indexOf('<figure class="identity-image proof-of-address"')).toBeGreaterThan(html.indexOf("Please place a freeze."));
  });
});

describe("4 — Freeze Center reuses setup information after a restart", () => {
  it("re-registers fields from the stored session and copies them on one tap", () => {
    const session = createSession("test-freeze-prefill-1122");
    session.contact = {
      ...session.contact,
      mailingFirstName: "Jordan",
      mailingLastName: "Lee",
      mailingStreet: "456 Oak Ave",
      mailingCity: "Springfield",
      mailingState: "IL",
      mailingZip: "62701",
      dateOfBirth: "1990-01-15",
      ssnLastFour: "1234",
    };
    // A restart empties the in-memory registry; the session persists.
    __clearIntakeRegistryForTests();
    const plan = buildPrefillPlan(session.consumerId, session);
    const byName = Object.fromEntries(plan.map((f) => [f.module3Name, f]));
    expect(byName.legalFirstName.collected).toBe(true);
    expect(byName.currentAddress.preview).toContain("456 Oak Ave");
    expect(byName.ssnLastFour.preview).toContain("1234");
    expect(byName.ssnLastFour.preview).not.toBe("1234");
    const applied = applyPrefillToProfile({
      profile: emptyFreezeProfile(session.consumerId),
      consumerId: session.consumerId,
      session,
      permissions: Object.fromEntries(plan.filter((f) => f.collected).map((f) => [f.module3Name, true])),
    });
    expect(applied.profile.legalFirstName).toBe("Jordan");
    expect(applied.profile.legalLastName).toBe("Lee");
    expect(applied.profile.dateOfBirth).toBe("1990-01-15");
    expect(applied.profile.ssnLastFour).toBe("1234");
    expect(applied.profile.currentAddress).toContain("Springfield");
  });

  it("the Freeze Center page uses the customer's main session and offers the saved info", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../app/freeze/page.tsx"), "utf-8");
    expect(src).toContain("resolveOnboardingSessionId(window.location.search)");
    expect(src).toContain("Use this information");
    expect(src).toContain("/api/freeze/profile/prefill");
    expect(src).toContain("Your letter is addressed here automatically.");
  });
});

describe("5 — letter images are read straight from storage (live bug 2026-11-22)", () => {
  it("the PDF enclosures come from a direct server read — no signed link to break", async () => {
    const { __resetSupabaseStorageForTests, __setSupabaseStorageFetchForTests } = await import("@/lib/integrations/supabase-storage-client");
    const { loadPdfEnclosures } = await import("@/lib/documents/enclosures");
    const saved = { ...process.env };
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://fakeref.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "fake-key";
    process.env.SUPABASE_STORAGE_BUCKET = "bucket";
    delete process.env.STORAGE_PROVIDER;
    __resetSupabaseStorageForTests();
    const urls: string[] = [];
    __setSupabaseStorageFetchForTests(async (url) => {
      urls.push(url);
      const bytes = url.includes("photo-id") ? JPEG_1PX : PNG_1PX;
      return {
        status: 200,
        headers: { get: () => null } as never,
        text: async () => "",
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      };
    });
    try {
      const { enclosures, missing } = await loadPdfEnclosures({
        photoId: `identity/${CONSUMER}/photo-id-license.jpg`,
        proofOfAddress: `identity/${CONSUMER}/proof-of-address-bill.png`,
      });
      expect(missing).toEqual([]);
      expect(enclosures.map((e) => e.contentType)).toEqual(["image/jpeg", "image/png"]);
      expect(urls.every((u) => u.includes("/storage/v1/object/bucket/identity/") && !u.includes("/sign/"))).toBe(true);
      const pdf = await renderLetterPdf({ title: "T", body: "[Signature]", signature: { signatureText: "Jordan Lee", method: "typed", signedAt: "2026-11-22T06:00:00Z" }, enclosures, missingEnclosures: missing });
      expect(imageCount(pdf)).toBeGreaterThanOrEqual(2);
    } finally {
      __setSupabaseStorageFetchForTests(null);
      __resetSupabaseStorageForTests();
      process.env = saved;
    }
  });
});
