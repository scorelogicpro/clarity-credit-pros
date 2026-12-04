import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { __setEnclosureLoaderForTests } from "@/lib/documents/mailing";
import { __setLetterStreamClientFetchForTests } from "@/lib/documents/letterstream";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits } from "@/lib/audit/store";
import { draftDocuments } from "@/lib/documents/drafting";
import { draftPackage, openDocument, prepareConfirmationSet, signAndSend } from "@/lib/documents/engine";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";
import { DEMO_SAMPLE_STAMP, isDemoDocument } from "@/lib/documents/mode";
import {
  clearDocumentsStore,
  getAuthorizationForDocument,
  getDocument,
  getSavedSignature,
} from "@/lib/documents/store";
import type { ConsumerProfile, DisputeDocument } from "@/lib/documents/types";
import { assertCanLeaveDocument } from "@/lib/staff/release";
import { clearStaffStore } from "@/lib/staff/store";

const ENCLOSURES = { photoId: true, proofOfAddress: true };
const TRACKING = "9407110200000000000001";

/** Real-path test consumer (synthetic fixture only): Jordan Lee,
 *  Springfield IL. Alex Morgan stays the established FX-01 demo
 *  identity and is used only for the demo path below. */
const JORDAN_LEE: ConsumerProfile = {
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

const REAL_CONSUMER_ID = "test-jordan-lee";
const DEMO_CONSUMER_ID = "synthetic-consumer";

function freshRun(consumerId: string) {
  clearAudits();
  clearDocumentsStore();
  clearStaffStore();
  return runAudit({ consumerId, reports: FX_01 });
}

/** A MAIL-READY Doc D (Experian) drafted on the real path. */
function realDoc(): DisputeDocument {
  const run = freshRun(REAL_CONSUMER_ID);
  const set = prepareConfirmationSet(run, REAL_CONSUMER_ID);
  const { documents } = draftPackage({
    run,
    confirmationSet: set,
    profile: JORDAN_LEE,
    identityEnclosures: ENCLOSURES,
  });
  const doc = documents.find((d) => d.letter === "D" && d.bureau === "Experian")!;
  expect(doc).toBeDefined();
  expect(doc.readiness).toBe("MAIL-READY");
  expect(doc.body).not.toContain(DEMO_SAMPLE_STAMP);
  expect(isDemoDocument(doc)).toBe(false);
  return doc;
}

/** A MAIL-READY Doc D (Experian) drafted on the demo path — the
 *  documents page's demo flow (FX-01 fixture, consumer id
 *  "synthetic-consumer", Alex Morgan profile). */
function demoDoc(): DisputeDocument {
  const run = freshRun(DEMO_CONSUMER_ID);
  const set = prepareConfirmationSet(run, DEMO_CONSUMER_ID);
  const { documents } = draftPackage({
    run,
    confirmationSet: set,
    profile: SYNTHETIC_CONSUMER,
    identityEnclosures: ENCLOSURES,
  });
  const doc = documents.find((d) => d.letter === "D" && d.bureau === "Experian")!;
  expect(doc).toBeDefined();
  expect(doc.readiness).toBe("MAIL-READY");
  return doc;
}

/** No signature, no mailing authorization, no saved signature, and
 *  nothing mailed on this document version. */
function expectNoRecords(documentId: string, consumerId: string): void {
  expect(getDocument(documentId)?.signature).toBeNull();
  expect(getAuthorizationForDocument(documentId)).toBeUndefined();
  expect(getSavedSignature(consumerId)).toBeUndefined();
  expect(getDocument(documentId)?.trackingNumber).toBeNull();
  expect(getDocument(documentId)?.mailDate).toBeNull();
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  delete process.env.LETTERSTREAM_API_ID;
  delete process.env.LETTERSTREAM_API_KEY;
  delete process.env.LETTERSTREAM_API_URL;
});

afterEach(() => {
  delete process.env.LETTERSTREAM_API_ID;
  delete process.env.LETTERSTREAM_API_KEY;
  delete process.env.LETTERSTREAM_API_URL;
  globalThis.fetch = originalFetch;
});

const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

describe("P0-2 + P0-3 — demo sign/send gate and signAndSend reorder (A-MA1 / C-M3)", () => {
  it("demo letters are stamped SAMPLE in the rendered text and flagged; real letters are not", () => {
    const doc = demoDoc();
    expect(doc.isDemo).toBe(true);
    expect(isDemoDocument(doc)).toBe(true);
    expect(doc.body.startsWith(`${DEMO_SAMPLE_STAMP}\n`)).toBe(true);
    expect(doc.body).toContain("It can never be signed or mailed.");

    // The explicit flag stamps a letter even for a non-demo
    // consumer id — the flag, not the profile, is what marks it.
    const run = freshRun(REAL_CONSUMER_ID);
    const set = prepareConfirmationSet(run, REAL_CONSUMER_ID);
    const { documents } = draftDocuments({
      run,
      confirmationSet: set,
      profile: JORDAN_LEE,
      identityEnclosures: ENCLOSURES,
      isDemo: true,
    });
    const flagged = documents.find((d) => d.letter === "D" && d.bureau === "Experian")!;
    expect(flagged.isDemo).toBe(true);
    expect(flagged.body.startsWith(`${DEMO_SAMPLE_STAMP}\n`)).toBe(true);

    // The consumer-id fallback recognises demo records drafted
    // before the flag existed — and nothing else. The Command
    // Center scenario consumer is a different id on purpose.
    expect(isDemoDocument({ consumerId: "synthetic-consumer" })).toBe(true);
    expect(isDemoDocument({ consumerId: "synthetic-consumer-1" })).toBe(false);
    expect(isDemoDocument({ isDemo: false, consumerId: REAL_CONSUMER_ID })).toBe(false);
  });

  it("demo sign/send (manual) is refused in plain words and records nothing — not even a saved signature", async () => {
    const doc = demoDoc();
    openDocument(doc.id);
    await expect(
      signAndSend({
        documentId: doc.id,
        consumerId: DEMO_CONSUMER_ID,
        signatureText: "Alex Morgan",
        method: "typed",
        statementChecked: true,
        saveSignature: true,
        mailVia: "manual",
        trackingNumber: TRACKING,
        mailDate: "2026-12-02",
      }),
    ).rejects.toThrow(/can never be signed or mailed/);
    expectNoRecords(doc.id, DEMO_CONSUMER_ID);
  });

  it("demo sign/send (provider) is refused as a demo letter — the demo gate precedes the provider gate — and records nothing", async () => {
    const doc = demoDoc();
    openDocument(doc.id);
    await expect(
      signAndSend({
        documentId: doc.id,
        consumerId: DEMO_CONSUMER_ID,
        signatureText: "Alex Morgan",
        method: "typed",
        statementChecked: true,
        mailVia: "provider",
      }),
    ).rejects.toThrow(/can never be signed or mailed/);
    expectNoRecords(doc.id, DEMO_CONSUMER_ID);
  });

  it("the staff release gate refuses a demo document — no release can authorize a sample", () => {
    const doc = demoDoc();
    expect(() => assertCanLeaveDocument(doc)).toThrow(/can never be signed or mailed/);
  });

  it("provider-refused send records no signature or authorization (mocked provider fetch, HTTP 500)", async () => {
    const doc = realDoc();
    openDocument(doc.id);
    process.env.LETTERSTREAM_API_ID = "test-api-id";
    process.env.LETTERSTREAM_API_KEY = "test-api-key";
    process.env.LETTERSTREAM_API_URL = "https://letterstream.example.test";
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({}), { status: 500 })) as typeof fetch;
    await expect(
      signAndSend({
        documentId: doc.id,
        consumerId: REAL_CONSUMER_ID,
        signatureText: "Jordan Lee",
        method: "typed",
        statementChecked: true,
        saveSignature: true,
        mailVia: "provider",
      }),
    ).rejects.toThrow(/Nothing was signed and nothing was mailed/);
    expectNoRecords(doc.id, REAL_CONSUMER_ID);
  });

  it("provider success records the signature and authorization — persistence happens after the outcome", async () => {
    const doc = realDoc();
    openDocument(doc.id);
    process.env.LETTERSTREAM_API_ID = "test-api-id";
    process.env.LETTERSTREAM_API_KEY = "test-api-key";
    process.env.LETTERSTREAM_API_URL = "https://letterstream.example.test";
    // LetterStream's real API (2026-11-22): XML answer, code -100; the
    // USPS tracking number arrives later, by doc id.
    __setEnclosureLoaderForTests(async () => ({
      enclosures: [
        { kind: "photoId", label: "id", bytes: PNG_1PX, contentType: "image/png" },
        { kind: "proofOfAddress", label: "bill", bytes: PNG_1PX, contentType: "image/png" },
      ],
      missing: [],
    }));
    __setLetterStreamClientFetchForTests(async () => ({
      ok: true,
      status: 200,
      text: async () => "<messages><message type=\"info\"><code>-100</code><details>Success</details><doc><id>555000111222</id><job>job-test-1</job></doc></message></messages>",
    }));
    const result = await signAndSend({
      documentId: doc.id,
      consumerId: REAL_CONSUMER_ID,
      signatureText: "Jordan Lee",
      method: "typed",
      statementChecked: true,
      mailVia: "provider",
    });
    expect(result.mail.status).toBe("mailed");
    expect(result.signature.id).toBeDefined();
    expect(result.authorization.approval).toBe(true);
    expect(getDocument(doc.id)?.signature).not.toBeNull();
    expect(getAuthorizationForDocument(doc.id)).toBeDefined();
    expect(getDocument(doc.id)?.trackingNumber).toBeNull();
    expect(getDocument(doc.id)?.letterStream?.docId).toBe("555000111222");
    expect(getDocument(doc.id)?.mailingReceipt?.providerJobId).toBe("job-test-1");
    __setEnclosureLoaderForTests(null);
    __setLetterStreamClientFetchForTests(null);
  });

  it("manual-validation failures record no signature or authorization", async () => {
    const doc = realDoc();
    openDocument(doc.id);
    const base = {
      documentId: doc.id,
      consumerId: REAL_CONSUMER_ID,
      signatureText: "Jordan Lee",
      method: "typed" as const,
      statementChecked: true,
      saveSignature: true,
      mailVia: "manual" as const,
    };
    // No mail date at all.
    await expect(signAndSend({ ...base })).rejects.toThrow(/mail date/);
    expectNoRecords(doc.id, REAL_CONSUMER_ID);
    // Certified mail with a tracking number that is not a USPS
    // tracking number.
    await expect(
      signAndSend({ ...base, trackingNumber: "123", mailDate: "2026-12-02" }),
    ).rejects.toThrow(/tracking number/);
    expectNoRecords(doc.id, REAL_CONSUMER_ID);
    // First class with a tracking number supplied — invented evidence.
    await expect(
      signAndSend({ ...base, trackingNumber: TRACKING, mailDate: "2026-12-02", mailClass: "first-class" as const }),
    ).rejects.toThrow(/First-class mail has no tracking number/);
    expectNoRecords(doc.id, REAL_CONSUMER_ID);
  });

  it("unconfigured-provider attempt throws before signing and records nothing (Fix A), and the same letter can still be sent manually", async () => {
    const doc = realDoc();
    openDocument(doc.id);
    await expect(
      signAndSend({
        documentId: doc.id,
        consumerId: REAL_CONSUMER_ID,
        signatureText: "Jordan Lee",
        method: "typed",
        statementChecked: true,
        mailVia: "provider",
      }),
    ).rejects.toThrow(/LetterStream is not connected/);
    expectNoRecords(doc.id, REAL_CONSUMER_ID);
    // The refused attempt left the letter unsigned, so the manual
    // path still works on the same document.
    const manual = await signAndSend({
      documentId: doc.id,
      consumerId: REAL_CONSUMER_ID,
      signatureText: "Jordan Lee",
      method: "typed",
      statementChecked: true,
      mailVia: "manual",
      trackingNumber: TRACKING,
      mailDate: "2026-12-02",
    });
    expect(manual.mail.status).toBe("mailed_manual");
    expect(getDocument(doc.id)?.signature).not.toBeNull();
  });

  it("successful manual send records the signature and authorization after the outcome", async () => {
    const doc = realDoc();
    openDocument(doc.id);
    const result = await signAndSend({
      documentId: doc.id,
      consumerId: REAL_CONSUMER_ID,
      signatureText: "Jordan Lee",
      method: "typed",
      statementChecked: true,
      saveSignature: true,
      mailVia: "manual",
      trackingNumber: TRACKING,
      mailDate: "2026-12-02",
    });
    expect(result.mail.status).toBe("mailed_manual");
    expect(result.document.trackingNumber).toBe(TRACKING);
    expect(result.document.mailDate).toBe("2026-12-02");
    expect(result.signature.id).toBeDefined();
    expect(result.authorization.approval).toBe(true);
    expect(getDocument(doc.id)?.signature?.id).toBe(result.signature.id);
    expect(getAuthorizationForDocument(doc.id)?.id).toBe(result.authorization.id);
    expect(getSavedSignature(REAL_CONSUMER_ID)?.signatureText).toBe("Jordan Lee");
    const sentRow = result.trackingLog?.rows.find((r) => r.findingId === doc.findingIds[0]);
    expect(sentRow?.status).toBe("Dispute Sent");
    expect(sentRow?.trackingNumber).toBe(TRACKING);
  });
});
