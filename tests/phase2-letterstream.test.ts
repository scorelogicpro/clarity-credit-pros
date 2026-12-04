/**
 * Phase 2 item 1 — LetterStream: provider adapter, mock provider,
 * health check, and tracking webhook.
 *
 * The adapter ships with the HTTP provider (plain fetch, no SDK)
 * and a test-only mock provider that returns SYNTHETIC tracking
 * numbers and never touches the network. Nothing here calls the
 * live LetterStream API: the mock path is exercised with fake
 * credentials, and the HTTP path is exercised with an injected
 * fake fetch. The webhook route records delivery events on the
 * tracking log rows that carry the tracking number — a "delivered"
 * event sets the receipt date and recalculates the response
 * deadline; other events add a dated note only.
 *
 * Run: npm test (this file is part of the suite).
 */

import { withoutTrackingBlock } from "@/lib/documents/letter-text";
import { cleanField, letterStreamHash, splitUsAddress, trackingNumberIn, __setLetterStreamClientFetchForTests } from "@/lib/documents/letterstream";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { buildConfirmationCards } from "@/lib/documents/confirmation";
import { draftDocuments } from "@/lib/documents/drafting";
import { recordDocumentOpened, signDocument } from "@/lib/documents/signing";
import {
  __resetLetterStreamForTests,
  __setEnclosureLoaderForTests,
  attemptLetterStreamSend,
  refreshLetterStreamTracking,
  createMailingAuthorization,
  createMockLetterStreamProvider,
  letterStreamHealth,
  recordLetterStreamDeliveryEvent,
} from "@/lib/documents/mailing";
import { markDocumentSent, openTrackingLog } from "@/lib/documents/tracking";
import {
  clearDocumentsStore,
  getTrackingLog,
  listTrackingLogs,
  saveTrackingLog,
} from "@/lib/documents/store";
import { clearAudits } from "@/lib/audit/store";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";
import type { DisputeDocument } from "@/lib/documents/types";
import { POST as letterStreamWebhook } from "@/app/api/letterstream/webhook/route";

const ENCLOSURES = { photoId: true, proofOfAddress: true };
const LETTERSTREAM_ENV = ["LETTERSTREAM_API_ID", "LETTERSTREAM_API_KEY", "LETTERSTREAM_API_URL", "LETTERSTREAM_WEBHOOK_SECRET"] as const;

const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

function setLetterStreamEnv(): void {
  process.env.LETTERSTREAM_API_ID = "fake-letterstream-id";
  process.env.LETTERSTREAM_API_KEY = "fake-letterstream-key";
  process.env.LETTERSTREAM_API_URL = "https://api.letterstream.test";
}

/** A signed, MAIL-READY Doc D for the synthetic FX-01 consumer. */
function mailReadyDoc(): { document: DisputeDocument; authorization: ReturnType<typeof createMailingAuthorization> } {
  clearAudits();
  clearDocumentsStore();
  const run = runAudit({ consumerId: "test-3", reports: FX_01 });
  const set = buildConfirmationCards(run, "test-3");
  const { documents } = draftDocuments({ run, confirmationSet: set, profile: SYNTHETIC_CONSUMER, identityEnclosures: ENCLOSURES });
  const doc = documents.find((d) => d.letter === "D" && d.bureau === "Experian")!;
  const opened = recordDocumentOpened(doc);
  const signed = signDocument(opened, { signatureText: "Alex Morgan", method: "typed", statementChecked: true, openedAt: opened.openedAt, consumerId: "test-3" });
  if (!signed.ok) throw new Error("signing failed in LetterStream test setup");
  const document: DisputeDocument = { ...signed.document, readiness: "MAIL-READY" };
  const authorization = createMailingAuthorization({ document, consumerId: "test-3" });
  return { document, authorization };
}

describe("LetterStream health check", () => {
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    saved = {};
    for (const name of LETTERSTREAM_ENV) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    __resetLetterStreamForTests();
  });

  afterEach(() => {
    for (const name of LETTERSTREAM_ENV) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name]!;
    }
    __resetLetterStreamForTests();
  });

  it("reports MISSING_CREDENTIAL without credentials and names what is missing", () => {
    const health = letterStreamHealth();
    expect(health.state).toBe("MISSING_CREDENTIAL");
    expect(health.missing).toEqual(["LETTERSTREAM_API_ID", "LETTERSTREAM_API_KEY", "LETTERSTREAM_API_URL"]);
    expect(health.webhookSecretConfigured).toBe(false);
    expect(JSON.stringify(health)).not.toContain("fake-letterstream-key");
  });

  it("reports CONFIGURED_UNVERIFIED with credentials — never verified until a real submission succeeds", () => {
    setLetterStreamEnv();
    const health = letterStreamHealth();
    expect(health.state).toBe("CONFIGURED_UNVERIFIED");
    expect(health.missing).toEqual([]);
    expect(health.note).toMatch(/CONFIGURED_UNVERIFIED/);
    process.env.LETTERSTREAM_WEBHOOK_SECRET = "fake-webhook-secret";
    expect(letterStreamHealth().webhookSecretConfigured).toBe(true);
  });
});

describe("LetterStream provider send", () => {
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    saved = {};
    for (const name of LETTERSTREAM_ENV) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    __resetLetterStreamForTests();
  });

  afterEach(() => {
    for (const name of LETTERSTREAM_ENV) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name]!;
    }
    __resetLetterStreamForTests();
  });

  it("refuses with PROVIDER_NOT_CONFIGURED when no credentials are on file — even with the mock provider", async () => {
    const { document, authorization } = mailReadyDoc();
    const mock = createMockLetterStreamProvider();
    const result = await attemptLetterStreamSend({ document, authorization }, mock);
    expect(result.status).toBe("provider_not_configured");
    if (result.status === "provider_not_configured") expect(result.code).toBe("PROVIDER_NOT_CONFIGURED");
    expect(mock.sentJobs).toHaveLength(0);
  });

  it("mock provider mails with a SYNTHETIC tracking number and records the job", async () => {
    setLetterStreamEnv();
    const { document, authorization } = mailReadyDoc();
    const mock = createMockLetterStreamProvider();
    expect(mock.name).toMatch(/SYNTHETIC/);
    const result = await attemptLetterStreamSend({ document, authorization }, mock);
    expect(result.status).toBe("mailed");
    if (result.status === "mailed") {
      expect(result.trackingNumber).toMatch(/^9407\d{18}$/);
      expect(result.package.mailedBy).toBe("provider");
      expect(result.package.status).toBe("Mailed");
    }
    expect(mock.sentJobs).toHaveLength(1);
    expect(mock.sentJobs[0].documentId).toBe(document.id);
  });

  it("HTTP provider submits to LetterStream's real API (spec Oct 2026) and records the job — tracking follows later", async () => {
    setLetterStreamEnv();
    const { document, authorization } = mailReadyDoc();
    __setEnclosureLoaderForTests(async () => ({
      enclosures: [
        { kind: "photoId", label: "copy of government-issued photo ID (driver's license)", bytes: PNG_1PX, contentType: "image/png" },
        { kind: "proofOfAddress", label: "copy of proof of current address (utility bill)", bytes: PNG_1PX, contentType: "image/png" },
      ],
      missing: [],
    }));
    let seen: { url: string; form: FormData } | null = null;
    __setLetterStreamClientFetchForTests(async (url, init) => {
      seen = { url, form: init.body };
      return {
        ok: true,
        status: 200,
        text: async () =>
          '<?xml version="1.0"?><messages id="x"><message type="info"><code>-100</code><details>Success</details><batch>b</batch><quantity>1</quantity><cost>8.12</cost><doc><id>1234567890123456</id><job>117001</job><cost>8.12</cost></doc></message></messages>',
      };
    });
    const result = await attemptLetterStreamSend({ document, authorization });
    expect(result.status).toBe("mailed");
    if (result.status === "mailed") {
      expect(result.trackingNumber).toBeNull();
      expect(result.providerJobId).toBe("117001");
      expect(result.providerDocId).toBe("1234567890123456");
    }
    const form = seen!.form;
    expect(seen!.url).toBe("https://api.letterstream.test");
    // Auth: h = md5(base64(last6(t) + key + first6(t))).
    const t = String(form.get("t"));
    expect(t).toMatch(/^\d{10,18}$/);
    expect(form.get("a")).toBe("fake-letterstream-id");
    expect(form.get("h")).toBe(letterStreamHash(t, "fake-letterstream-key"));
    expect(form.get("mailtype")).toBe("certified");
    expect(form.get("coversheet")).toBe("Y");
    expect(Number(form.get("pages"))).toBeGreaterThanOrEqual(2);
    // to[] = docid:name1:name2:addr1:addr2:city:state:zip — Experian's P.O. box.
    expect(String(form.get("to[]"))).toMatch(/^\d{10,20}:Experian::P\.O\. Box 4500::Allen:TX:75013$/);
    expect(String(form.get("from")).split(":")).toHaveLength(7);
    expect(form.get("single_file")).toBeInstanceOf(Blob);
  });

  it("HTTP provider refuses on a login failure, an error code, or missing ID / utility bill", async () => {
    setLetterStreamEnv();
    const { document, authorization } = mailReadyDoc();
    __setEnclosureLoaderForTests(async () => ({ enclosures: [], missing: ["Copy of proof of current address (utility bill)"] }));
    const missing = await attemptLetterStreamSend({ document, authorization });
    expect(missing.status).toBe("refused");
    if (missing.status === "refused") expect(missing.code).toBe("ENCLOSURES_MISSING");

    __setEnclosureLoaderForTests(async () => ({
      enclosures: [
        { kind: "photoId", label: "id", bytes: PNG_1PX, contentType: "image/png" },
        { kind: "proofOfAddress", label: "bill", bytes: PNG_1PX, contentType: "image/png" },
      ],
      missing: [],
    }));
    __setLetterStreamClientFetchForTests(async () => ({ ok: true, status: 200, text: async () => "BAD 051010 08:14:56" }));
    const bad = await attemptLetterStreamSend({ document, authorization });
    expect(bad.status).toBe("refused");
    if (bad.status === "refused") expect(bad.code).toBe("AUTH_BAD");

    __setLetterStreamClientFetchForTests(async () => ({
      ok: true,
      status: 200,
      text: async () => "<messages><message type=\"error\"><code>-305</code><details>Invalid zip</details></message></messages>",
    }));
    const err = await attemptLetterStreamSend({ document, authorization });
    expect(err.status).toBe("refused");
    if (err.status === "refused") expect(err.code).toBe("LS_-305");
  });

  it("a -911 (prepaid balance too low) is accepted and held, never resent", async () => {
    setLetterStreamEnv();
    const { document, authorization } = mailReadyDoc();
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
      text: async () => "<messages><message type=\"error\"><code>-911</code><details>Warning: Insufficient funding.</details></message></messages>",
    }));
    const held = await attemptLetterStreamSend({ document, authorization });
    expect(held.status).toBe("mailed");
    if (held.status === "mailed") expect(held.note).toMatch(/prepaid balance/);
  });

  it("splits one-line US addresses and strips the : and | delimiters", () => {
    expect(splitUsAddress("P.O. Box 740256, Atlanta, GA 30374-0256")).toEqual({ addr1: "P.O. Box 740256", addr2: "", city: "Atlanta", state: "GA", zip: "30374-0256" });
    expect(splitUsAddress("456 Oak Ave, Apt 2, Springfield, IL 62701")).toMatchObject({ addr1: "456 Oak Ave", addr2: "Apt 2" });
    expect(splitUsAddress("nowhere")).toBeNull();
    expect(cleanField("A: B | C")).toBe("A B C");
  });

  it("reads the USPS number from a trackx answer (20 or 22 digits)", () => {
    expect(trackingNumberIn('{"tracking":"9207190142980468301468","status":"In Transit"}')).toBe("9207190142980468301468");
    expect(trackingNumberIn("71147344282010607726 delivered")).toBe("71147344282010607726");
    expect(trackingNumberIn("{\"status\":\"In production\"}")).toBeNull();
  });
});

describe("LetterStream delivery webhook", () => {
  const TRACKING = "9407111899560000000011";
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    saved = {};
    for (const name of LETTERSTREAM_ENV) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    clearAudits();
    clearDocumentsStore();
    // A tracking log with a row carrying the tracking number.
    const run = runAudit({ consumerId: "test-3", reports: FX_01 });
    const log = openTrackingLog(run, "test-3");
    const doc = { trackingNumber: TRACKING, findingIds: run.findings.map((f) => f.id) } as unknown as DisputeDocument;
    saveTrackingLog(markDocumentSent(log, doc, "2026-11-20"));
  });

  afterEach(() => {
    for (const name of LETTERSTREAM_ENV) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name]!;
    }
    clearDocumentsStore();
  });

  it("a delivered event sets the receipt date and recalculates the response deadline", () => {
    const result = recordLetterStreamDeliveryEvent({ trackingNumber: TRACKING, event: "delivered", eventDate: "2026-11-24", providerJobId: "ls-job-1" });
    expect(result.matched).toBe(true);
    expect(result.rowsUpdated).toBeGreaterThan(0);
    const log = listTrackingLogs()[0];
    const row = log.rows.find((r) => r.trackingNumber === TRACKING)!;
    expect(row.dateReceived).toBe("2026-11-24");
    expect(row.responseDeadline).toBe("2026-12-24");
    expect(row.status).toBe("Dispute Sent");
    expect(row.progressNotes[row.progressNotes.length - 1].note).toMatch(/delivered 2026-11-24/);
  });

  it("in-transit and failed events add a note only and never change the status", () => {
    const inTransit = recordLetterStreamDeliveryEvent({ trackingNumber: TRACKING, event: "in_transit", eventDate: "2026-11-22" });
    expect(inTransit.matched).toBe(true);
    const failed = recordLetterStreamDeliveryEvent({ trackingNumber: TRACKING, event: "failed", eventDate: "2026-11-23" });
    expect(failed.matched).toBe(true);
    const log = getTrackingLog(listTrackingLogs()[0].id)!;
    const row = log.rows.find((r) => r.trackingNumber === TRACKING)!;
    expect(row.status).toBe("Dispute Sent");
    expect(row.dateReceived).toBeNull();
  });

  it("an unknown tracking number or unknown event is reported as not recorded, never claimed", () => {
    const unknownNumber = recordLetterStreamDeliveryEvent({ trackingNumber: "9407000000000000000000", event: "delivered", eventDate: "2026-11-24" });
    expect(unknownNumber.matched).toBe(false);
    const unknownEvent = recordLetterStreamDeliveryEvent({ trackingNumber: TRACKING, event: "teleported", eventDate: "2026-11-24" });
    expect(unknownEvent.matched).toBe(false);
    expect(unknownEvent.note).toMatch(/Unknown LetterStream event/);
  });

  it("the webhook route refuses a wrong secret with 401 and accepts the right one", async () => {
    process.env.LETTERSTREAM_WEBHOOK_SECRET = "correct-secret";
    const wrong = await letterStreamWebhook(
      new Request("https://test.invalid/api/letterstream/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "x-letterstream-webhook-secret": "wrong-secret" },
        body: JSON.stringify({ trackingNumber: TRACKING, event: "delivered", eventDate: "2026-11-24" }),
      }),
    );
    expect(wrong.status).toBe(401);
    const right = await letterStreamWebhook(
      new Request("https://test.invalid/api/letterstream/webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "x-letterstream-webhook-secret": "correct-secret" },
        body: JSON.stringify({ trackingNumber: TRACKING, event: "delivered", eventDate: "2026-11-24" }),
      }),
    );
    expect(right.status).toBe(200);
    const data = (await right.json()) as { matched: boolean; signatureVerified: boolean };
    expect(data.matched).toBe(true);
    expect(data.signatureVerified).toBe(true);
  });

  it("the webhook route accepts unsigned events while no secret is configured — and says so", async () => {
    const res = await letterStreamWebhook(
      new Request("https://test.invalid/api/letterstream/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tracking_number: TRACKING, event_type: "in_transit", event_date: "2026-11-22" }),
      }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { matched: boolean; signatureVerified: boolean; signatureNote: string };
    expect(data.matched).toBe(true);
    expect(data.signatureVerified).toBe(false);
    expect(data.signatureNote).toMatch(/accepted unsigned/);
  });
});

describe("2026-11-22 — first-class option and no tracking blanks on letters", () => {
  it("LetterStream gets mailtype=firstclass for first class and certified by default", async () => {
    setLetterStreamEnv();
    const { document, authorization } = mailReadyDoc();
    __setEnclosureLoaderForTests(async () => ({
      enclosures: [
        { kind: "photoId", label: "id", bytes: PNG_1PX, contentType: "image/png" },
        { kind: "proofOfAddress", label: "bill", bytes: PNG_1PX, contentType: "image/png" },
      ],
      missing: [],
    }));
    const types: string[] = [];
    __setLetterStreamClientFetchForTests(async (_url, init) => {
      types.push(String(init.body.get("mailtype")));
      return { ok: true, status: 200, text: async () => "<messages><message><code>-100</code><doc><id>111</id><job>9</job></doc></message></messages>" };
    });
    const first = await attemptLetterStreamSend({ document, authorization, mailClass: "first-class" });
    const cert = await attemptLetterStreamSend({ document, authorization });
    expect(types).toEqual(["firstclass", "certified"]);
    if (first.status === "mailed") expect(first.note).toMatch(/First-Class Mail \(no tracking number\)/);
    expect(cert.status).toBe("mailed");
  });

  it("first-class LetterStream letters are never polled for tracking", async () => {
    let calls = 0;
    __setLetterStreamClientFetchForTests(async () => {
      calls++;
      return { ok: true, status: 200, text: async () => "{}" };
    });
    setLetterStreamEnv();
    const { document } = mailReadyDoc();
    const doc = { ...document, trackingNumber: null, letterStream: { docId: "1", job: "2", submittedAt: "x", lastCheckedAt: null, note: null, mailClass: "first-class" as const } };
    await refreshLetterStreamTracking([doc], () => undefined);
    expect(calls).toBe(0);
  });

  it("new letters have no tracking blanks; old letters have them stripped when shown", () => {
    const { document } = mailReadyDoc();
    expect(document.body).not.toContain("CERTIFIED MAIL TRACKING");
    expect(document.body).not.toContain("[Tracking number]");
    const old = "Sincerely,\n\n[Signature]\nJordan\nDate signed: [Date signed]\n\nCERTIFIED MAIL TRACKING\nTracking #: [Tracking number]\nDate mailed: [Date mailed]\nDelivery confirmed: [Delivery confirmed]\nReturn receipt received: [Return receipt received]";
    const cleaned = withoutTrackingBlock(old);
    expect(cleaned).toBe("Sincerely,\n\n[Signature]\nJordan\nDate signed: [Date signed]");
  });
});

describe("LetterStream push — connection test and body formats", () => {
  it("answers the GET/HEAD connection test with 200", async () => {
    const { GET, HEAD } = await import("@/app/api/letterstream/webhook/route");
    expect((await GET()).status).toBe(200);
    expect((await HEAD()).status).toBe(200);
  });
  it("accepts form-encoded and empty pushes with 200, and the secret as ?secret=", async () => {
    process.env.LETTERSTREAM_WEBHOOK_SECRET = "s3";
    const form = await letterStreamWebhook(
      new Request("https://test.invalid/api/letterstream/webhook?secret=s3", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "job=12345&status=in_transit&status_date=2026-11-22",
      }),
    );
    expect(form.status).toBe(200);
    const empty = await letterStreamWebhook(new Request("https://test.invalid/api/letterstream/webhook?secret=s3", { method: "POST", body: "" }));
    expect(empty.status).toBe(200);
    expect(((await empty.json()) as { matched: boolean }).matched).toBe(false);
    const wrong = await letterStreamWebhook(new Request("https://test.invalid/api/letterstream/webhook?secret=nope", { method: "POST", body: "job=1" }));
    expect(wrong.status).toBe(401);
    delete process.env.LETTERSTREAM_WEBHOOK_SECRET;
  });
});

describe("LetterStream API Callback contract (key, api_version, timestamp, json)", () => {
  const post = (fields: Record<string, string>) =>
    letterStreamWebhook(
      new Request("https://test.invalid/api/letterstream/webhook", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(fields).toString(),
      }),
    );
  it("heartbeat: 200 with exactly {success:true, reason:'Received data'}", async () => {
    process.env.LETTERSTREAM_WEBHOOK_SECRET = "authstring";
    const res = await post({ key: "authstring", api_version: "1", timestamp: "1795431445", json: "" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, reason: "Received data" });
    delete process.env.LETTERSTREAM_WEBHOOK_SECRET;
  });
  it("a wrong key is refused with success:false and nothing recorded", async () => {
    process.env.LETTERSTREAM_WEBHOOK_SECRET = "authstring";
    const res = await post({ key: "wrong", api_version: "1", timestamp: "1", json: "[]" });
    expect(((await res.json()) as { success: boolean }).success).toBe(false);
    delete process.env.LETTERSTREAM_WEBHOOK_SECRET;
  });
  it("accepts an md5(secret+timestamp) key", async () => {
    const { createHash } = await import("crypto");
    const { letterStreamKeyMatches } = await import("@/lib/integrations/letterstream-push");
    expect(letterStreamKeyMatches(createHash("md5").update("authstring" + "99").digest("hex"), "99", "authstring")).toBe(true);
  });
  it("maps USPS scans and dates", async () => {
    const { eventForScan, isoScanDate } = await import("@/lib/integrations/letterstream-push");
    expect(eventForScan("Delivered, Left with Individual", "01")).toBe("delivered");
    expect(eventForScan("Arrived at USPS Regional Facility", "10")).toBe("in_transit");
    expect(eventForScan("Return to Sender", "21")).toBe("returned");
    expect(eventForScan("Accepted at USPS Origin Facility", "03")).toBe("accepted");
    expect(eventForScan("Undeliverable as Addressed", "04")).toBe("failed");
    expect(isoScanDate("11/20/2026 14:33")).toBe("2026-11-20");
    expect(isoScanDate("2026-11-20 14:33:00")).toBe("2026-11-20");
  });
});
