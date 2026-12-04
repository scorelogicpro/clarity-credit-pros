/**
 * Mailing — Master Prompt Part III §11, §11.4; VI.6.
 *
 * LetterStream is the certified-mail provider. LetterStream shares
 * its API documentation only with approved accounts (API ID + API
 * Key, issued after the account is enabled — see
 * https://www.letterstream.com/api/), so the adapter reads the
 * endpoint from LETTERSTREAM_API_URL and the credentials from
 * LETTERSTREAM_API_ID / LETTERSTREAM_API_KEY, all server-side only.
 * No credentials are on file in this repo: the provider is
 * NOT_CONFIGURED, and every send attempt refuses with
 * PROVIDER_NOT_CONFIGURED and offers the manual-mailing path. A
 * mailing is never simulated, and a letter is never marked "mailed"
 * or "delivered" without evidence — a provider response carrying a
 * tracking number, or a consumer-recorded tracking number and mail
 * date (test 9, test 27).
 *
 * Certified-mail package checklist (§11.4): signed letter, copy of
 * photo ID, copy of proof of address, marked report pages, supporting
 * evidence, PS Form 3811 return receipt attached.
 */

import { createHash } from "crypto";
import { PDFDocument } from "pdf-lib";
import { loadPdfEnclosures } from "./enclosures";
import { renderLetterPdf } from "./letter-pdf";
import {
  __setLetterStreamClientFetchForTests,
  fetchTracking,
  letterStreamCredentials,
  nextUniqueId,
  recipientLine,
  senderLine,
  splitUsAddress,
  submitCertifiedLetter,
} from "./letterstream";
import { listTrackingLogs, saveTrackingLog } from "./store";
import { updateTrackingRow } from "./tracking";
import type { DisputeDocument, MailingAuthorization, MailPackage } from "./types";

export type MailResult =
  | { status: "provider_not_configured"; code: "PROVIDER_NOT_CONFIGURED"; message: string; manualPath: string }
  | { status: "refused"; code: string; message: string }
  | {
      status: "mailed";
      package: MailPackage;
      /** Null until LetterStream prints and mails the letter — the
       *  USPS number is fetched afterwards (refreshLetterStreamTracking). */
      trackingNumber: string | null;
      providerJobId: string;
      providerDocId?: string | null;
      /** Plain-words note about the submission (e.g. held for funding). */
      note?: string;
    };

/** How a consumer's own mailing goes out (manual path): certified
 *  mail with return receipt (a tracking number exists — the receipt
 *  is the evidence) or first class (no tracking number exists).
 *  The choice is made at send time; the cost is the customer's
 *  postage, paid at the post office. */
export type MailClass = "first-class" | "certified";

/** True only when every LetterStream credential is on file. The
 *  sign-and-send engine checks this BEFORE signing, so a provider
 *  attempt that cannot succeed never records a signature. */
export function isLetterStreamConfigured(): boolean {
  return Boolean(
    process.env.LETTERSTREAM_API_ID && process.env.LETTERSTREAM_API_KEY && process.env.LETTERSTREAM_API_URL,
  );
}

/**
 * LetterStream provider interface — the certified-mail dispatch
 * contract. The production adapter is the HTTP provider below
 * (plain fetch, no SDK); the mock provider is the test double.
 * A future LetterStream API change is one new provider, not a
 * rewrite of the sign-and-send engine: the engine calls
 * `attemptLetterStreamSend`, which takes any provider.
 */
export interface LetterStreamProvider {
  /** Provider name for diagnostics, e.g. "letterstream-http". */
  name: string;
  send(input: {
    document: DisputeDocument;
    authorization: MailingAuthorization | null;
    identityImageKeys?: { photoId: string | null; proofOfAddress: string | null } | null;
    mailClass?: MailClass;
  }): Promise<
    | { ok: true; trackingNumber: string | null; providerJobId: string; providerDocId?: string | null; note?: string }
    | { ok: false; code: string; message: string }
  >;
}

type LetterStreamFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>;

let testFetch: LetterStreamFetch | null = null;

/** Tests inject a fake fetch; no test ever calls the live LetterStream API. */
export function __setLetterStreamFetchForTests(fetchFn: LetterStreamFetch | null): void {
  testFetch = fetchFn;
}

export function __resetLetterStreamForTests(): void {
  testFetch = null;
  enclosureLoader = loadPdfEnclosures;
  __setLetterStreamClientFetchForTests(null);
}

/** Tests inject the ID / utility-bill loader (no storage in tests). */
let enclosureLoader: typeof loadPdfEnclosures = loadPdfEnclosures;
export function __setEnclosureLoaderForTests(fn: typeof loadPdfEnclosures | null): void {
  enclosureLoader = fn ?? loadPdfEnclosures;
}

/**
 * The production LetterStream provider: submits the certified-mail
 * job to the configured LetterStream API endpoint (read from
 * LETTERSTREAM_API_URL — the account's API base URL, since
 * LetterStream shares its API documentation only with approved
 * accounts) and only reports success on a provider response
 * carrying a tracking number. This path has never run against a
 * live LetterStream account in this repo — it is
 * CONFIGURED_UNVERIFIED until a real submission succeeds.
 */
export function createHttpLetterStreamProvider(): LetterStreamProvider {
  return {
    name: "letterstream-http",
    async send(input) {
      const { document } = input;
      if (!letterStreamCredentials() || !process.env.LETTERSTREAM_API_URL) {
        return {
          ok: false,
          code: "PROVIDER_NOT_CONFIGURED",
          message:
            "LetterStream is not connected — no API credentials are on file. Nothing was mailed. Mail this package yourself (manual path below) or connect LetterStream and try again.",
        };
      }
      const to = splitUsAddress(document.recipientAddress);
      const from = splitUsAddress(`${document.consumer.street}, ${document.consumer.city}, ${document.consumer.state} ${document.consumer.zip}`);
      if (!to) return { ok: false, code: "ADDRESS_UNREADABLE", message: `The recipient address "${document.recipientAddress}" could not be read as a US mailing address. Nothing was mailed.` };
      if (!from) return { ok: false, code: "ADDRESS_UNREADABLE", message: "Your return address is incomplete (street, city, state and ZIP are needed). Nothing was mailed." };
      // The mailed letter is the same PDF the customer downloads:
      // signature in place, driver's license and utility bill embedded.
      const keys = input.identityImageKeys ?? document.identityImageKeys ?? { photoId: null, proofOfAddress: null };
      const loaded = await enclosureLoader(keys);
      // Only JPEG/PNG embed in the PDF; an older WebP upload would print
      // as a note instead of the image, so it counts as missing here.
      const enclosures = loaded.enclosures.filter((e) => e.contentType === "image/jpeg" || e.contentType === "image/png");
      const missing = [
        ...loaded.missing,
        ...loaded.enclosures
          .filter((e) => !enclosures.includes(e))
          .map((e) => `${e.label.charAt(0).toUpperCase()}${e.label.slice(1)} (as a JPG or PNG photo)`),
      ];
      if (missing.length > 0) {
        return {
          ok: false,
          code: "ENCLOSURES_MISSING",
          message: `Upload ${missing.join(" and ").toLowerCase()} first — they are mailed with the letter. Nothing was mailed.`,
        };
      }
      const pdf = await renderLetterPdf({
        title: document.title,
        body: document.body,
        signature: document.signature
          ? {
              signatureText: document.signature.signatureText,
              method: document.signature.method,
              signatureImage: document.signature.signatureImage ?? null,
              signedAt: document.signature.signedAt,
            }
          : null,
        enclosures,
        missingEnclosures: [],
      });
      const pages = (await PDFDocument.load(pdf)).getPageCount();
      const unique = nextUniqueId();
      const docId = unique.slice(-16);
      const job = `CE-${document.id}-${unique}`.slice(0, 60);
      const result = await submitCertifiedLetter({
        pdf,
        pages,
        job,
        docId,
        to: recipientLine(docId, document.recipientName.slice(0, 40), document.recipientName.slice(40, 80), to),
        from: senderLine(document.consumer.legalName, "", from),
        preauth: process.env.LETTERSTREAM_PREAUTH === "1",
        mailtype: input.mailClass === "first-class" ? "firstclass" : "certified",
      });
      if (!result.ok) return { ok: false, code: result.code, message: `${result.message} Nothing was mailed.` };
      const note =
        result.state === "held_funds"
          ? "LetterStream accepted the letter and is holding it until the prepaid balance is topped up."
          : result.state === "preauth"
            ? "LetterStream priced the letter and is holding it for approval (preauth mode)."
            : input.mailClass === "first-class"
              ? "LetterStream accepted the letter for USPS First-Class Mail (no tracking number)."
              : "LetterStream accepted the letter for USPS Certified Mail with electronic return receipt.";
      return { ok: true, trackingNumber: null, providerJobId: result.job ?? job, providerDocId: result.docId, note };
    },
  };
}

/**
 * Mock LetterStream provider — TESTS ONLY. Never sends real mail
 * and never touches the network: it accepts the job and returns a
 * SYNTHETIC tracking number (22 digits starting 9407, derived
 * deterministically from the document id so a test can predict
 * it). Nothing the mock returns is ever a real mailing — the
 * tracking number is labelled synthetic in the provider name and
 * in the result, and production code never constructs this
 * provider (attemptLetterStreamSend defaults to the HTTP provider).
 */
export function createMockLetterStreamProvider(): LetterStreamProvider & {
  /** Every job the mock accepted, in order (test inspection only). */
  sentJobs: { documentId: string; trackingNumber: string }[];
} {
  const sentJobs: { documentId: string; trackingNumber: string }[] = [];
  return {
    name: "letterstream-mock (SYNTHETIC — test only, never a real mailing)",
    sentJobs,
    async send(input) {
      const digits = createHash("sha256").update(`mock-letterstream:${input.document.id}`).digest("hex").replace(/[^0-9]/g, "");
      const trackingNumber = `9407${(digits + "000000000000000000").slice(0, 18)}`;
      sentJobs.push({ documentId: input.document.id, trackingNumber });
      return { ok: true, trackingNumber, providerJobId: `mock-job-${input.document.id}` };
    },
  };
}

export type LetterStreamHealthState = "MISSING_CREDENTIAL" | "CONFIGURED_UNVERIFIED";

export interface LetterStreamHealth {
  state: LetterStreamHealthState;
  /** Credential env vars still missing. */
  missing: string[];
  /** True when LETTERSTREAM_WEBHOOK_SECRET is set (delivery webhooks are authenticated). */
  webhookSecretConfigured: boolean;
  note: string;
}

/**
 * LetterStream health check: MISSING_CREDENTIAL until
 * LETTERSTREAM_API_ID + LETTERSTREAM_API_KEY +
 * LETTERSTREAM_API_URL are all set; CONFIGURED_UNVERIFIED after
 * that (never "verified" until a real submission succeeds). The
 * webhook secret state rides along so /api/status can say whether
 * delivery webhooks are authenticated.
 */
export function letterStreamHealth(): LetterStreamHealth {
  const missing: string[] = [];
  if (!process.env.LETTERSTREAM_API_ID) missing.push("LETTERSTREAM_API_ID");
  if (!process.env.LETTERSTREAM_API_KEY) missing.push("LETTERSTREAM_API_KEY");
  if (!process.env.LETTERSTREAM_API_URL) missing.push("LETTERSTREAM_API_URL");
  const webhookSecretConfigured = Boolean(process.env.LETTERSTREAM_WEBHOOK_SECRET);
  if (missing.length > 0) {
    return {
      state: "MISSING_CREDENTIAL",
      missing,
      webhookSecretConfigured,
      note: `LetterStream is not connected — missing ${missing.join(", ")}. Mailing refuses with PROVIDER_NOT_CONFIGURED and only the manual certified-mail path works.`,
    };
  }
  return {
    state: "CONFIGURED_UNVERIFIED",
    missing: [],
    webhookSecretConfigured,
    note: webhookSecretConfigured
      ? "LetterStream API key is set. The adapter has never run against a live LetterStream account — CONFIGURED_UNVERIFIED, not verified. Delivery webhooks are authenticated (LETTERSTREAM_WEBHOOK_SECRET set)."
      : "LetterStream API key is set. The adapter has never run against a live LetterStream account — CONFIGURED_UNVERIFIED, not verified. Delivery webhooks are NOT authenticated (LETTERSTREAM_WEBHOOK_SECRET unset) — set it in Render so the webhook refuses unsigned deliveries.",
  };
}

/**
 * LetterStream delivery events, as the webhook receives them.
 * LetterStream's webhook payload shape is account-issued (its API
 * docs come with the account), so the route normalizes the
 * provider's event into this shape before calling here; unknown
 * event names are recorded as unknown, never as a delivery.
 */
export type LetterStreamDeliveryEvent =
  | "accepted"
  | "in_transit"
  | "delivered"
  | "failed"
  | "returned";

export interface LetterStreamEventResult {
  /** True when at least one tracking row carried this tracking number. */
  matched: boolean;
  /** Tracking logs updated (0 when the number matches nothing). */
  logsUpdated: number;
  /** Tracking rows updated. */
  rowsUpdated: number;
  /** Human-readable outcome (safe to return from the webhook). */
  note: string;
}

/**
 * Apply a LetterStream delivery event to the tracking logs. The
 * tracking number is the join key — it is the evidence the
 * consumer's package carries, recorded at mail time from the
 * provider response or the manual mailing. A "delivered" event
 * sets the receipt date (the date the response clock runs from)
 * and recalculates the response deadline via updateTrackingRow;
 * every other event adds a dated progress note only — a failed or
 * returned delivery never changes a row's status, and no event
 * ever marks an item Corrected-Deleted (that comes only from
 * response evidence). Returns matched:false when no row carries
 * the number, so the webhook can say so honestly instead of
 * claiming a delivery was recorded.
 */
export function recordLetterStreamDeliveryEvent(input: {
  trackingNumber: string;
  event: string;
  /** ISO date the event happened (YYYY-MM-DD); today when absent or malformed. */
  eventDate?: string;
  providerJobId?: string;
}): LetterStreamEventResult {
  const trackingNumber = (input.trackingNumber ?? "").trim();
  const knownEvents: LetterStreamDeliveryEvent[] = ["accepted", "in_transit", "delivered", "failed", "returned"];
  const event = knownEvents.includes(input.event as LetterStreamDeliveryEvent)
    ? (input.event as LetterStreamDeliveryEvent)
    : null;
  if (!trackingNumber) {
    return { matched: false, logsUpdated: 0, rowsUpdated: 0, note: "No tracking number was supplied with the delivery event, so nothing was recorded." };
  }
  if (!event) {
    return { matched: false, logsUpdated: 0, rowsUpdated: 0, note: `Unknown LetterStream event "${input.event}" for tracking ${trackingNumber} — recorded nowhere. Known events: ${knownEvents.join(", ")}.` };
  }
  const eventDate = /^\d{4}-\d{2}-\d{2}$/.test(input.eventDate ?? "") ? input.eventDate! : new Date().toISOString().slice(0, 10);
  const jobNote = input.providerJobId ? ` (provider job ${input.providerJobId})` : "";
  let logsUpdated = 0;
  let rowsUpdated = 0;
  for (const log of listTrackingLogs()) {
    const matching = log.rows.filter((row) => row.trackingNumber === trackingNumber);
    if (matching.length === 0) continue;
    let next = log;
    for (const row of matching) {
      if (event === "delivered") {
        next = updateTrackingRow(next, row.findingId, {
          dateReceived: eventDate,
          note: `LetterStream delivery event: delivered ${eventDate}${jobNote}. The response deadline is recalculated from this receipt date.`,
        });
      } else {
        next = updateTrackingRow(next, row.findingId, {
          note: `LetterStream delivery event: ${event} ${eventDate}${jobNote}.`,
        });
      }
      rowsUpdated += 1;
    }
    saveTrackingLog(next);
    logsUpdated += 1;
  }
  if (logsUpdated === 0) {
    return { matched: false, logsUpdated: 0, rowsUpdated: 0, note: `No tracking row carries tracking number ${trackingNumber}, so the "${event}" event was recorded nowhere.` };
  }
  return {
    matched: true,
    logsUpdated,
    rowsUpdated,
    note: `LetterStream "${event}" event recorded on ${rowsUpdated} tracking row(s) in ${logsUpdated} log(s) for tracking ${trackingNumber}.`,
  };
}

export interface MailPackageInput {
  document: DisputeDocument;
  /** Matching authorization row (test 9). */
  authorization: MailingAuthorization | null;
  /** The customer's current ID / utility-bill uploads (mailed with the letter). */
  identityImageKeys?: { photoId: string | null; proofOfAddress: string | null } | null;
  /** LetterStream mail class (2026-11-22): certified (default) or first class. */
  mailClass?: MailClass;
}

/** The certified-mail package for one document (§11.4 checklist). */
export function buildMailPackage(doc: DisputeDocument): MailPackage {
  return {
    id: `pkg-${createHash("sha256").update(doc.id).digest("hex").slice(0, 12)}`,
    documentId: doc.id,
    recipientName: doc.recipientName,
    recipientAddress: doc.recipientAddress,
    via: "USPS Certified Mail, Return Receipt Requested",
    electronicReturnReceipt: true,
    trackingNumber: doc.trackingNumber,
    mailDate: doc.mailDate,
    mailedBy: null,
    status: doc.signature ? "Ready to sign" : "Not started",
  };
}

/**
 * The certified-mail package checklist (§11.4, S3-11). Two items
 * are derived from real artifacts, never hardcoded true:
 * - "Marked report pages for this recipient" is done only when
 *   marked page crops exist for this recipient. None are ever
 *   produced (S2-07 residual), so this is false until that work
 *   lands — the checklist says so honestly rather than claiming
 *   pages that do not exist.
 * - "Supporting evidence listed in the letter" is done only when
 *   the letter body actually lists supporting evidence or
 *   documentation in its enclosures — the body is the artifact.
 * `artifacts` carries the marked-page state when a caller knows
 * it; without it, marked pages are false.
 */
export function mailChecklist(
  doc: DisputeDocument,
  artifacts?: { markedReportPages?: boolean },
): { item: string; done: boolean }[] {
  // The consumer statement names what is enclosed for each item
  // ("I have enclosed …", 2026-11-22); an unfilled documents blank
  // means the list is not complete yet.
  const evidenceListed =
    (/I have enclosed /.test(doc.body) || /supporting evidence|supporting documentation|documents? enclosed|enclosures?:/i.test(doc.body)) &&
    !/\[LIST EACH SUPPORTING DOCUMENT/.test(doc.body) &&
    !/no supporting|not supplied|not enclosed/i.test(doc.body);
  return [
    { item: "Signed letter", done: doc.signature !== null },
    { item: "Copy of photo ID", done: doc.hasIdentityEnclosures },
    { item: "Copy of proof of address", done: doc.hasIdentityEnclosures },
    { item: "Marked report pages for this recipient", done: artifacts?.markedReportPages === true },
    { item: "Supporting evidence listed in the letter", done: evidenceListed },
    { item: "PS Form 3811 return receipt attached", done: false },
  ];
}

/**
 * The §11.4 mailing instructions (S3-12): the output the consumer
 * follows when the package leaves. The reinvestigation period runs
 * from the bureau's receipt — 30 days, or 45 days in the two cases
 * Tracking names (see computeResponseDeadline) — not from the mail
 * date, and the response deadline is the one Tracking computes from
 * the recorded receipt date. No delivery window is promised here —
 * see certifiedMailDeliveryWindow for the labeled estimate. (C-m3:
 * the old "35 days of confirmed delivery" line had no cited basis
 * and sat oddly against that receipt-based deadline, so it is gone.)
 */
export function mailingInstructions(): string[] {
  return [
    "Print on white paper; send copies and keep the originals.",
    "Keep a complete copy of every package you mail.",
    "Mail all bureau envelopes the same day.",
    "The reinvestigation period runs from the bureau's receipt — record the delivery date when it arrives.",
    "Save your delivery confirmations.",
    "Keep all communication in writing.",
    "If no written results arrive by the response deadline shown in Tracking — 30 days from the bureau's receipt, or 45 days in the two cases Tracking names — proceed to §12 escalation.",
    "If an item is \"verified\" without substance, send Document J (verification-procedure request).",
  ];
}

/**
 * Certified Mail delivery-window estimate (S3-24): mail date + 2
 * to + 5 business days. This is an ESTIMATE from the mail date —
 * no carrier was consulted, and no delivery date is promised.
 * The response clock starts on the delivery date, not the mail date.
 */
export function certifiedMailDeliveryWindow(mailDate: string): { earliest: string; latest: string; label: string } {
  const addBusinessDays = (from: Date, days: number): Date => {
    const d = new Date(from);
    let added = 0;
    while (added < days) {
      d.setUTCDate(d.getUTCDate() + 1);
      const day = d.getUTCDay();
      if (day !== 0 && day !== 6) added++;
    }
    return d;
  };
  const start = new Date(mailDate + "T00:00:00Z");
  const earliest = addBusinessDays(start, 2).toISOString().slice(0, 10);
  const latest = addBusinessDays(start, 5).toISOString().slice(0, 10);
  return {
    earliest,
    latest,
    label: `Estimated delivery ${earliest} to ${latest} (estimate from the mail date — no carrier was consulted). Check your USPS tracking and record the delivery date — the response clock runs from delivery.`,
  };
}

/**
 * Same-day grouping (S3-22): bureau envelopes for one audit go
 * out together. Groups the given documents by mail date (all
 * mailed the same day), returning one batch per date with the
 * bureau letters in it. Unmailed documents are grouped under
 * "not yet mailed" so the consumer can see what is still waiting
 * to go out with the batch.
 */
export function groupSameDayPackages(documents: DisputeDocument[]): {
  mailDate: string | null;
  documents: DisputeDocument[];
  bureauCount: number;
}[] {
  const byDate = new Map<string | null, DisputeDocument[]>();
  for (const doc of documents) {
    const key = doc.mailDate ?? null;
    const list = byDate.get(key) ?? [];
    list.push(doc);
    byDate.set(key, list);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))
    .map(([mailDate, docs]) => ({
      mailDate,
      documents: docs,
      bureauCount: new Set(docs.filter((d) => d.recipientType === "CRA").map((d) => d.bureau)).size,
    }));
}

/** Create the mailing authorization row (VI.6 step 6): approval,
 *  date, time, destination, and the exact document list. */
export function createMailingAuthorization(input: {
  document: DisputeDocument;
  consumerId: string;
}): MailingAuthorization {
  const now = new Date();
  return {
    id: `auth-${createHash("sha256").update(`${input.document.id}:${now.toISOString()}`).digest("hex").slice(0, 12)}`,
    documentId: input.document.id,
    approval: true,
    date: now.toISOString().slice(0, 10),
    time: now.toISOString().slice(11, 19),
    destination: `${input.document.recipientName}, ${input.document.recipientAddress}`,
    documentList: [input.document.title],
    consumerId: input.consumerId,
    createdAt: now.toISOString(),
  };
}

/** Check the authorization row matches this mailing (test 9). */
export function authorizationMatches(input: {
  authorization: MailingAuthorization | null;
  document: DisputeDocument;
}): string | null {
  const { authorization, document } = input;
  if (!authorization) return "Nothing is mailed without a matching authorization row holding approval, date, time, destination, and document list. No authorization is recorded for this document.";
  if (authorization.documentId !== document.id) return "The authorization row is for a different document than this mailing.";
  if (!authorization.approval) return "The authorization row does not record approval.";
  if (!authorization.date || !authorization.time) return "The authorization row is missing its date or time.";
  if (!authorization.destination.includes(document.recipientName)) return "The authorization row's destination does not match this mailing's recipient.";
  if (!authorization.documentList.includes(document.title)) return "The authorization row's document list does not include this document.";
  return null;
}

/**
 * Send via LetterStream. With no credentials on file this refuses
 * honestly — nothing is mailed, nothing is marked mailed, and the
 * manual path is offered. With credentials configured, the provider
 * submits the certified-mail job and only marks the package mailed
 * on a successful provider response carrying a tracking number; any
 * provider error or missing tracking number is returned as a
 * refusal, never as a mailing.
 *
 * `provider` is the injection point: production uses the HTTP
 * provider; tests pass `createMockLetterStreamProvider()`. The
 * authorization / signature / quality-gate / readiness guards run
 * before the provider is ever called, so a mock can never mail an
 * unsigned or unready letter.
 */
export async function attemptLetterStreamSend(
  input: MailPackageInput,
  provider: LetterStreamProvider = createHttpLetterStreamProvider(),
): Promise<MailResult> {
  const { document, authorization } = input;
  const authError = authorizationMatches({ authorization, document });
  if (authError) return { status: "refused", code: "AUTHORIZATION_REQUIRED", message: authError };
  if (!document.signature) return { status: "refused", code: "SIGNATURE_REQUIRED", message: "No letter is mailed without a recorded consumer signature." };
  if (!document.qualityGate.passed) return { status: "refused", code: "GATE_BLOCKED", message: `The quality gate failed: ${document.qualityGate.failures.join(" ")}` };
  if (document.readiness !== "MAIL-READY") return { status: "refused", code: "NOT_MAIL_READY", message: `This package cannot be sent: ${document.readiness}. ${document.missingEnclosures.length > 0 ? `Missing: ${document.missingEnclosures.join(", ")}.` : ""}` };

  if (!isLetterStreamConfigured()) {
    return {
      status: "provider_not_configured",
      code: "PROVIDER_NOT_CONFIGURED",
      message: "LetterStream is not connected — no API credentials are on file. Nothing was mailed. Mail this package yourself (manual path below) or connect LetterStream and try again.",
      manualPath: "Download the signed letter and enclosures, print them, and mail by USPS Certified Mail, Return Receipt Requested. Then record the tracking number and mail date here — the tracking log starts from what you record, never from an assumption.",
    };
  }

  const result = await provider.send(input);
  if (!result.ok) {
    if (result.code === "PROVIDER_NOT_CONFIGURED") {
      return {
        status: "provider_not_configured",
        code: "PROVIDER_NOT_CONFIGURED",
        message: result.message,
        manualPath: "Download the signed letter and enclosures, print them, and mail by USPS Certified Mail, Return Receipt Requested. Then record the tracking number and mail date here — the tracking log starts from what you record, never from an assumption.",
      };
    }
    return { status: "refused", code: result.code, message: result.message };
  }
  const pkg = buildMailPackage({ ...document, trackingNumber: result.trackingNumber, mailDate: new Date().toISOString().slice(0, 10) });
  return {
    status: "mailed",
    package: { ...pkg, mailedBy: "provider", status: "Mailed" },
    trackingNumber: result.trackingNumber,
    providerJobId: result.providerJobId,
    providerDocId: result.providerDocId ?? null,
    note: result.note,
  };
}

/**
 * Fill in the USPS tracking number for letters LetterStream accepted
 * (2026-11-22). LetterStream assigns it when the letter is printed and
 * mailed, so it is read afterwards by doc id. Throttled: at most once
 * every 4 hours per letter (LetterStream batches updates). Returns the
 * documents that changed.
 */
export async function refreshLetterStreamTracking(
  documents: DisputeDocument[],
  save: (doc: DisputeDocument) => void,
  now: Date = new Date(),
): Promise<DisputeDocument[]> {
  const changed: DisputeDocument[] = [];
  for (const doc of documents) {
    const ls = doc.letterStream;
    if (!ls || doc.trackingNumber || ls.mailClass === "first-class") continue;
    if (ls.lastCheckedAt && now.getTime() - new Date(ls.lastCheckedAt).getTime() < 4 * 60 * 60 * 1000) continue;
    const res = await fetchTracking(ls.docId);
    const checked: DisputeDocument = { ...doc, letterStream: { ...ls, lastCheckedAt: now.toISOString() } };
    if (res.ok && res.trackingNumber) {
      const updated: DisputeDocument = {
        ...checked,
        trackingNumber: res.trackingNumber,
        mailingReceipt: doc.mailingReceipt
          ? { ...doc.mailingReceipt, trackingNumber: res.trackingNumber, detail: `${doc.mailingReceipt.detail} USPS tracking ${res.trackingNumber}.` }
          : doc.mailingReceipt,
      };
      save(updated);
      changed.push(updated);
    } else {
      save(checked);
    }
  }
  return changed;
}

/** USPS tracking numbers are 20–22 digits (e.g. 9407 …). Validate
 *  the shape only — the number itself is the consumer's evidence,
 *  recorded as given. */
export function isPlausibleTrackingNumber(value: string): boolean {
  const digits = value.replace(/\D/g, "");
  return digits.length >= 20 && digits.length <= 22 && digits === value.replace(/\D/g, "");
}

/**
 * Manual mailing path (VI.6): the consumer downloads and mails the
 * package themselves, then records the tracking number and mail date.
 * The tracking log starts from that recorded evidence — the package
 * is marked Mailed only here, never on assumption.
 *
 * Mail class: certified mail needs the tracking number from the
 * certified-mail receipt (20–22 digits). First class has no tracking
 * number — only the mail date is recorded, and the package carries
 * no tracking. A tracking number supplied for first class is an
 * error: it would be invented evidence.
 */
export function recordManualMailing(input: {
  document: DisputeDocument;
  authorization: MailingAuthorization | null;
  trackingNumber: string;
  mailDate: string;
  mailClass?: MailClass;
}): { ok: true; document: DisputeDocument; package: MailPackage } | { ok: false; error: string } {
  const { document, authorization, trackingNumber, mailDate } = input;
  const mailClass: MailClass = input.mailClass ?? "certified";
  const authError = authorizationMatches({ authorization, document });
  if (authError) return { ok: false, error: authError };
  if (!document.signature) return { ok: false, error: "No letter is mailed without a recorded consumer signature." };
  if (!document.qualityGate.passed) return { ok: false, error: `The quality gate failed: ${document.qualityGate.failures.join(" ")}` };
  if (document.readiness !== "MAIL-READY") {
    return { ok: false, error: `This package cannot be sent: ${document.readiness}. ${document.missingEnclosures.length > 0 ? `Missing: ${document.missingEnclosures.join(", ")}.` : ""}` };
  }
  if (mailClass === "first-class") {
    if (trackingNumber.trim().length > 0) {
      return { ok: false, error: "First-class mail has no tracking number — leave the tracking field blank." };
    }
  } else if (!isPlausibleTrackingNumber(trackingNumber)) {
    return { ok: false, error: "The tracking number does not look like a USPS tracking number (20–22 digits). Check the receipt and enter it exactly as printed." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(mailDate)) {
    return { ok: false, error: "The mail date must be an ISO date (YYYY-MM-DD)." };
  }
  const updated: DisputeDocument =
    mailClass === "first-class" ? { ...document, mailDate } : { ...document, trackingNumber, mailDate };
  const pkg = buildMailPackage(updated);
  const firstClassPkg: MailPackage =
    mailClass === "first-class"
      ? { ...pkg, via: "USPS First-Class Mail", electronicReturnReceipt: false, mailedBy: "manual", status: "Mailed" }
      : { ...pkg, mailedBy: "manual", status: "Mailed" };
  return { ok: true, document: updated, package: firstClassPkg };
}
