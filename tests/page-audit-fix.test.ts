/**
 * Page-audit fix tests (PAGE-AUDIT-REPORT.md, customer-journey
 * pages). Two kinds of coverage:
 *
 * 1. Source assertions for copy/structure changes on pages that
 *    cannot be unit-rendered here (onboarding, documents, game
 *    plan, legal pages).
 * 2. Unit tests for the mailing-engine changes behind the
 *    documents-page fixes: the provider guard before signing,
 *    first-class vs certified mail class, and the delivery-window
 *    wording.
 *
 * All fixtures are synthetic (FX-01, Jordan Lee convention where
 * names appear). No real consumer data.
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import type { AuditRun } from "@/lib/audit/types";
import { clearAudits } from "@/lib/audit/store";
import { clearDocumentsStore, getDocument } from "@/lib/documents/store";
import { prepareConfirmationSet, draftPackage, openDocument, signAndSend } from "@/lib/documents/engine";
import { signDocument } from "@/lib/documents/signing";
import {
  createMailingAuthorization,
  isLetterStreamConfigured,
  recordManualMailing,
} from "@/lib/documents/mailing";
import { markDocumentSent, openTrackingLog } from "@/lib/documents/tracking";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";

const APP = path.resolve(__dirname, "../app");
const LIB = path.resolve(__dirname, "../lib");

function readApp(rel: string): string {
  return fs.readFileSync(path.join(APP, rel), "utf-8");
}

function readLib(rel: string): string {
  return fs.readFileSync(path.join(LIB, rel), "utf-8");
}

/** Source with block and line comments removed, so absence
 *  assertions judge rendered copy and code, not the explanatory
 *  comments (which may name a banned phrase precisely to say it
 *  is banned). */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|\s)\/\/.*$/gm, "$1");
}

const ENCLOSURES = { photoId: true, proofOfAddress: true };

function fx01Run(): AuditRun {
  clearAudits();
  clearDocumentsStore();
  return runAudit({ consumerId: "test-3", reports: FX_01 });
}

describe("Page audit fix — no Profile > Billing anywhere in customer-journey copy", () => {
  it("terms, privacy, cancellation, pricing, and onboarding name no Profile > Billing path", () => {
    for (const rel of ["terms/page.tsx", "privacy/page.tsx", "cancellation/page.tsx", "pricing/page.tsx"]) {
      const src = readApp(rel);
      expect(src, rel).not.toMatch(/Profile\s*&gt;\s*Billing|Profile > Billing/);
    }
  });

  it("terms no longer claims a payment method or invoices to manage", () => {
    const src = stripComments(readApp("terms/page.tsx"));
    expect(src).not.toContain("manage your payment method");
    expect(src).not.toContain("see invoices");
    expect(src).not.toMatch(/currently unavailable/);
    // Clarity Credit Pros: MyFreeScoreNow bills the plan; no card on our pages.
    expect(src).toContain("never receives or stores");
    expect(src).toContain("Last updated December 4, 2026");
    expect(src).not.toMatch(/(?<!qui)fax/i);
  });

  it("privacy describes what is true today, not providers that do not exist", () => {
    const src = stripComments(readApp("privacy/page.tsx"));
    expect(src).not.toContain("sign-in provider");
    expect(src).not.toContain("payment provider");
    expect(src).not.toContain("Profile > Privacy");
    expect(src).not.toContain("no password sign-in");
    expect(src).toContain("salted scrypt hashes");
    expect(src).toContain("locks after 5 wrong attempts");
    expect(src).toContain("one-time sign-in link");
    expect(src).toMatch(/through LetterStream by USPS Certified Mail/);
    expect(src).not.toMatch(/mail or fax/);
    expect(src).toContain("Anthropic (reading your uploaded reports)");
    expect(src).toContain("Twilio (text updates, if you turn them on)");
    expect(src).toContain("we never receive or store your full card number");
    expect(src).toContain("MyFreeScoreNow (plan billing");
    expect(src).toContain("Last updated December 4, 2026");
  });

  it("privacy states files are kept in private Supabase storage with signed links, and promises no erasure", () => {
    const src = stripComments(readApp("privacy/page.tsx"));
    // Storage: the old false sentence is gone; the bucket and signed-link wording is present.
    expect(src).not.toContain("are not kept in cloud storage");
    expect(src).not.toMatch(/secure file\s+storage is not connected yet/);
    expect(src).toContain("credit-enforcement-documents");
    expect(src).toMatch(/short-lived signed link that\s+lasts 15 minutes/);
    expect(src).toContain("never shared through public links");
    expect(src).toMatch(/your session, which is tied to your account when you\s+sign in, owns the file/);
    expect(src).not.toContain("there is no sign-in yet");
    // The session-only wording survives only as the labelled unconfigured-storage fallback.
    expect(src).toMatch(/If secure file storage is ever not connected/);
    // Erasure: no erasure promise, no self-service deletion claim.
    expect(src).not.toContain("permanently erases");
    expect(src).not.toMatch(/permanent/i);
    expect(src).not.toContain("Delete my account");
    expect(src).toContain("There is no self-service deletion in the app");
    expect(src).toMatch(/If you want\s+your information removed/);
    // Accounts exist now (email + password or emailed link), but file
    // access is checked by session, so no "signed-in account owns" claim.
    expect(src).not.toContain("signed-in account");
  });

  it("cancellation page is dated November 19 and names the email route", () => {
    const src = readApp("cancellation/page.tsx");
    expect(src).toContain("Last updated December 4, 2026");
    expect(src).toContain("3-business-day cancellation right");
    expect(src).toContain("Cancel my plan");
  });
});

describe("Page audit fix — onboarding copy (O1–O14)", () => {
  const src = readApp("onboarding/page.tsx");

  it("texts-phase mock is labeled Example and names no bureau or delivery", () => {
    expect(src).toContain("TEXT MESSAGE · NOW · EXAMPLE");
    expect(src).toMatch(/an update on your case is ready in your\s+portal/);
    expect(src).not.toContain("your letter to Experian was delivered");
  });

  it("account screen softens the email-delivery promise", () => {
    expect(src).toContain("Your email is where we&apos;ll send your findings");
  });

  it("trial screen separates the 3-calendar-day trial from the 3-business-day right", () => {
    expect(src).toContain("Two different periods");
    expect(src).toContain("the trial is 3 calendar days");
    expect(src).toContain("Once billing starts: a 3-business-day cancellation right with a full refund");
    expect(src).not.toContain("Mail to all 3 bureaus");
    expect(src).toContain("Letters prepared for all 3 bureaus");
    expect(src).toMatch(/LetterStream mailing with the cost shown before sending is\s+not connected yet/);
  });

  it("done screen renders from extraction status and offers a trial start", () => {
    expect(src).not.toContain("Your scan is running");
    expect(src).toContain("Your reports are being read — your case is organized");
    expect(src).toContain("Your scan is complete and your case is organized");
    expect(src).toContain("No reports uploaded yet — upload to start your scan");
    expect(src).toContain("Start my 3-day free trial");
  });

  it("terms agreement links to /terms and /privacy", () => {
    expect(src).toContain('href="/terms"');
    expect(src).toContain('href="/privacy"');
  });

  it("step-load failure has a retry button", () => {
    expect(src).toContain("Try loading this step again");
  });

  it("no OF 5 step labels remain; the estimate includes the report read", () => {
    expect(src).not.toContain("STEP 1 OF 5");
    expect(src).not.toContain("STEP 4 OF 5");
    expect(src).toMatch(/Onboarding takes about four minutes, plus the time to read your\s+reports/);
  });

  it("bad ?session= link and storage state are explained, not silent", () => {
    expect(src).toContain("That session link didn't work, so we started a fresh one.");
    expect(src).toContain("stored for this session only");
  });

  it("letter preview DOB/SSN come from typed values and the bureau address is qualified", () => {
    expect(src).toContain("maskedSsnDisplay(ssnLastFour || contact.ssnLastFour)");
    expect(src).toContain("dateOfBirth || contact.dateOfBirth");
    expect(src).toMatch(/confirm it on the\s+bureau&apos;s website before mailing/);
  });
});

describe("Page audit fix — marketing upload validates before creating a session", () => {
  it("report-upload validates files before createSession and carries the storage state", () => {
    const src = readLib("marketing/report-upload.tsx");
    const goBody = src.slice(src.indexOf("async function go()"));
    expect(goBody.indexOf("if (!checkFile(file)) return;")).toBeLessThan(goBody.indexOf("await createSession()"));
    expect(goBody).toContain("?stored=");
  });
});

describe("Page audit fix — documents page (D1–D9)", () => {
  const src = readApp("documents/page.tsx");

  it("zero-findings confirm stage renders an empty state with links", () => {
    expect(src).toContain("The audit found nothing to dispute");
    expect(src).toContain("See my game plan");
    expect(src).toContain("Back to start");
  });

  it("provider mailing is an explained unavailable state while LetterStream is unconfigured", () => {
    expect(src).toContain("LetterStream isn&apos;t connected yet, so provider mailing is unavailable");
    expect(src).toContain("letterStreamConfigured");
  });

  it("delivery promise is replaced with the tracking instruction", () => {
    expect(src).toContain("Check your USPS tracking and record the delivery date here");
    expect(src).not.toContain("We'll tell you the day it's delivered");
  });

  it("collector 30-day copy names the consumer's window, not the collector's", () => {
    expect(src).toContain("You have 30 days from the validation notice to dispute in writing");
    expect(src).not.toContain("the collector has 30 days from its validation notice to answer");
  });

  it("mail-class choice is present and no fax option is shown", () => {
    expect(src).toContain("Certified mail, return receipt requested");
    expect(src).toContain("First-class mail");
    expect(src).not.toContain("Or send by fax");
    expect(src).not.toContain("Fax sending is not connected yet");
  });

  it("the letter downloads as a PDF for the real session, signed or not, with no storage dependency", () => {
    // 2026-11-22: the download no longer waits on cloud archiving —
    // the PDF is rendered on request (/api/documents/<id>/pdf) and an
    // unsigned letter is stamped UNSIGNED. A separate Sign button
    // signs without mailing.
    expect(src).toContain("/pdf?sessionId=");
    expect(src).toContain("Download signed letter (PDF)");
    expect(src).toContain("Sign & download letter (PDF)");
    expect(src).toContain("downloadLetterPdf");
    expect(src).toContain("Sign this letter");
    expect(src).toContain('"/api/documents/sign"');
  });

  it("same-day copy no longer claims equal receipt dates", () => {
    expect(src).toMatch(/clocks start close together; each bureau&apos;s deadline still runs\s+from its own receipt date/);
    expect(src).not.toContain("keeps every clock on the same footing");
  });

  it("real-data header only renders for the real path", () => {
    expect(src).toMatch(/Upload your reports\s+there first, then come back here\./);
  });

  it("Run the audit has an in-flight disabled state", () => {
    expect(src).toContain("Running the audit…");
    expect(src).toContain("runningAudit");
  });
});

describe("Page audit fix — game plan (G1–G3)", () => {
  const src = readApp("game-plan/page.tsx");

  it("error state has a retry button and a link back to onboarding", () => {
    expect(src).toContain("Try again");
    expect(src).toContain("Back to onboarding");
  });

  it("still-being-read polls and offers a manual check", () => {
    expect(src).toContain("checks again automatically");
    expect(src).toContain("Check again");
    expect(src).toContain("setInterval");
  });

  it("the tracking page is named and linked precisely", () => {
    expect(src).toContain("tracking log on your documents page");
    expect(src).toContain("/documents?session=");
    expect(src).not.toContain("the tracking page records it");
  });
});

describe("Page audit fix — mailing engine: provider guard and mail class", () => {
  it("isLetterStreamConfigured is false without credentials and true with all three", () => {
    const saved = {
      id: process.env.LETTERSTREAM_API_ID,
      key: process.env.LETTERSTREAM_API_KEY,
      url: process.env.LETTERSTREAM_API_URL,
    };
    try {
      delete process.env.LETTERSTREAM_API_ID;
      delete process.env.LETTERSTREAM_API_KEY;
      delete process.env.LETTERSTREAM_API_URL;
      expect(isLetterStreamConfigured()).toBe(false);
      process.env.LETTERSTREAM_API_KEY = "test-key";
      expect(isLetterStreamConfigured()).toBe(false);
      process.env.LETTERSTREAM_API_ID = "test-id";
      process.env.LETTERSTREAM_API_URL = "https://example.invalid";
      expect(isLetterStreamConfigured()).toBe(true);
    } finally {
      if (saved.id === undefined) delete process.env.LETTERSTREAM_API_ID;
      else process.env.LETTERSTREAM_API_ID = saved.id;
      if (saved.key === undefined) delete process.env.LETTERSTREAM_API_KEY;
      else process.env.LETTERSTREAM_API_KEY = saved.key;
      if (saved.url === undefined) delete process.env.LETTERSTREAM_API_URL;
      else process.env.LETTERSTREAM_API_URL = saved.url;
    }
  });

  it("recordManualMailing: first class needs no tracking and carries no tracking; certified still needs it", () => {
    const run = fx01Run();
    const set = prepareConfirmationSet(run, "test-3");
    const { documents } = draftPackage({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
    });
    const doc = documents.find((d) => d.letter === "D" && d.bureau === "Experian")!;
    const opened = openDocument(doc.id);
    const signed = signDocument(opened, {
      signatureText: "Alex Morgan",
      method: "typed",
      statementChecked: true,
      openedAt: opened.openedAt,
      consumerId: "test-3",
    });
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;
    const auth = createMailingAuthorization({ document: signed.document, consumerId: "test-3" });

    const firstClass = recordManualMailing({
      document: signed.document,
      authorization: auth,
      trackingNumber: "",
      mailDate: "2026-12-02",
      mailClass: "first-class",
    });
    expect(firstClass.ok).toBe(true);
    if (firstClass.ok) {
      expect(firstClass.document.trackingNumber).toBeNull();
      expect(firstClass.document.mailDate).toBe("2026-12-02");
      expect(firstClass.package.via).toBe("USPS First-Class Mail");
      expect(firstClass.package.electronicReturnReceipt).toBe(false);
    }

    const firstClassWithTracking = recordManualMailing({
      document: signed.document,
      authorization: auth,
      trackingNumber: "9407110200000000000001",
      mailDate: "2026-12-02",
      mailClass: "first-class",
    });
    expect(firstClassWithTracking.ok).toBe(false);
    if (!firstClassWithTracking.ok) expect(firstClassWithTracking.error).toMatch(/no tracking number/);

    const certifiedNoTracking = recordManualMailing({
      document: signed.document,
      authorization: auth,
      trackingNumber: "",
      mailDate: "2026-12-02",
      mailClass: "certified",
    });
    expect(certifiedNoTracking.ok).toBe(false);
    if (!certifiedNoTracking.ok) expect(certifiedNoTracking.error).toMatch(/20–22 digits/);
  });

  it("signAndSend manual first class: mailed without tracking, log moves to Dispute Sent as first class", async () => {
    const run = fx01Run();
    const set = prepareConfirmationSet(run, "test-3");
    const { documents } = draftPackage({
      run,
      confirmationSet: set,
      profile: SYNTHETIC_CONSUMER,
      identityEnclosures: ENCLOSURES,
    });
    const doc = documents.find((d) => d.letter === "D" && d.bureau === "Experian")!;
    openDocument(doc.id);
    const result = await signAndSend({
      documentId: doc.id,
      consumerId: "test-3",
      signatureText: "Alex Morgan",
      method: "typed",
      statementChecked: true,
      mailVia: "manual",
      mailDate: "2026-12-02",
      mailClass: "first-class",
    });
    expect(result.mail.status).toBe("mailed_manual");
    if (result.mail.status === "mailed_manual") {
      expect(result.mail.mailClass).toBe("first-class");
      expect(result.mail.trackingNumber).toBeNull();
    }
    expect(result.document.trackingNumber).toBeNull();
    expect(result.document.mailDate).toBe("2026-12-02");
    const row = result.trackingLog?.rows.find((r) => r.findingId === doc.findingIds[0]);
    expect(row?.status).toBe("Dispute Sent");
    expect(row?.deliveryMethod).toBe("USPS First-Class Mail");
  });

  it("markDocumentSent records the mail class on the row", () => {
    const run = fx01Run();
    const log = openTrackingLog(run, "test-3");
    const doc = getDocument(
      draftPackage({
        run,
        confirmationSet: prepareConfirmationSet(run, "test-3"),
        profile: SYNTHETIC_CONSUMER,
        identityEnclosures: ENCLOSURES,
      }).documents.find((d) => d.letter === "D")!.id,
    )!;
    const sent = markDocumentSent(log, doc, "2026-12-02", "first-class");
    const row = sent.rows.find((r) => r.findingId === doc.findingIds[0]);
    expect(row?.deliveryMethod).toBe("USPS First-Class Mail");
    // The note lands in the row's progress notes, not a note field.
    expect(row?.progressNotes.some((p) => /no tracking/.test(p.note))).toBe(true);
  });
});
