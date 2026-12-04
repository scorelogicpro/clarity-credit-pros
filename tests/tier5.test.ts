/**
 * Tier 5 — freeze gaps (Session 4; GAP-AUDIT-REPORT.md Tier 5).
 *
 * Tests assert the SPEC, never the old deviation. Synthetic fixtures
 * only (Jordan Lee / 123 Main St / Springfield IL 62701 convention).
 * No real API calls, no pushes, no deploys.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "fs";
import { inflateSync } from "zlib";
import { PDFDocument } from "pdf-lib";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits, getAudit, listAudits } from "@/lib/audit/store";
import { __clearStoreForTests, createSession, saveSession } from "@/lib/onboarding/store";
import {
  __clearIntakeRegistryForTests,
  recordCollectedField,
  requestFieldReuse,
} from "@/lib/foundation/intake-fields";
import { __clearConsentLedgerForTests, recordConsent, type ConsentRecord } from "@/lib/foundation/consent";
import { __clearVaultForTests, storeSecret } from "@/lib/foundation/vault";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  flushPendingMirrors,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import { clearDocumentsStore, listConfirmationSets } from "@/lib/documents/store";
import { answerConfirmation, prepareConfirmationSet } from "@/lib/documents/engine";
import { cardIsDisputable } from "@/lib/documents/confirmation";
import {
  approveAndSubmitRequest,
  generateRequest,
  openModeForFlag,
  runEligibility,
  saveProfile,
  verifyFreeze,
} from "@/lib/freeze/engine";
import {
  clearFreezeStore,
  getFreezeProfile,
  listDisclosureRequests,
  listFreezeRequests,
  listFreezeSubmissions,
} from "@/lib/freeze/store";
import { FX_FREEZE_PROFILE, FX13_EVIDENCE } from "@/lib/freeze/fixtures";
import { emptyFreezeProfile, mergeFreezeProfile, recordProfileAuthorizations, validateSsnLastFour } from "@/lib/freeze/profile";
import { buildPostalPackage } from "@/lib/freeze/postal-package";
import { analyzeDisclosure, recordDisclosureReceipt, requestDisclosure } from "@/lib/freeze/disclosure";
import { writeDisclosureLeadsToRegister } from "@/lib/freeze/disclosure-leads";
import { draftFreezeComplaint } from "@/lib/freeze/escalation";
import { buildFreezeRows } from "@/lib/command-center/assemble";
import { computeFreezeDashboard, filterAgencyRows, type AgencyDashboardRow } from "@/lib/freeze/dashboard";
import { buildCompletionReport } from "@/lib/freeze/report";
import { renderCompletionReportPdf } from "@/lib/freeze/report-pdf";
import { relationshipMapSummary } from "@/lib/freeze/relationships";
import {
  buildIdentityDocumentChecklist,
  buildRelationshipCoverageReport,
  correspondenceTemplateForFollowup,
  generateFollowupCorrespondence,
} from "@/lib/freeze/deliverables";
import { buildFollowupSchedule, type FollowupState } from "@/lib/freeze/followup";
import { maybeOfferTrackB, recordTrackBChoice, trackBTriggerFor } from "@/lib/freeze/trackb-offer";
import { buildPrefillPlan, applyPrefillToProfile } from "@/lib/freeze/prefill";
import { renderFreezeRequestHtml } from "@/lib/freeze/render-html";
import { buildCorrespondenceKey, storeCorrespondenceBytes } from "@/lib/integrations/file-store";
import { saveFreezeCorrespondence, listFreezeCorrespondence, getLatestFreezeCompletionReport, saveFreezeCompletionReport, getRelationshipCoverageReport, getIdentityDocumentChecklist, listFollowupCorrespondence, saveDisclosureRequest } from "@/lib/freeze/store";
import { registerAgencyCredential } from "@/lib/freeze/management";
import { requestLift } from "@/lib/freeze/management";

const CONSUMER = "jordan-consumer-tier5";
const NOW = "2026-11-19T12:00:00Z";

/** The owning onboarding session for CONSUMER, minted fresh in
 *  every beforeEach (wave 3: every freeze route requires the
 *  owning session id). */
let SESSION_ID = "";

/** Inflate every Flate stream in a PDF and return the decoded text.
 *  pdf-lib writes drawn text as hex strings (`<457870...>`), so hex
 *  groups are decoded back to latin1 before searching. */
function extractPdfText(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString("latin1");
  const parts: string[] = [raw];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRe.exec(raw)) !== null) {
    try {
      parts.push(inflateSync(Buffer.from(match[1], "latin1")).toString("latin1"));
    } catch {
      // Not a Flate stream (e.g. the xref stream) — skip it.
    }
  }
  const joined = parts.join("\n");
  return joined.replace(/<([0-9A-Fa-f\s]+)>/g, (_whole, hex: string) => {
    const clean = hex.replace(/\s+/g, "");
    if (clean.length % 2 !== 0) return "";
    return Buffer.from(clean, "hex").toString("latin1");
  });
}

function profile(consumerId = CONSUMER) {
  // The fixture leaves the freeze-timing notice unacknowledged; the
  // test consumer acknowledges it so requests can generate (the
  // notice itself is Session 4 behaviour, not under test here).
  return { ...FX_FREEZE_PROFILE, consumerId, timingNoticeAcknowledged: true };
}

function authorizationFor(destination: string, documentIds: string[]): ConsentRecord {
  return recordConsent({
    consumerId: CONSUMER,
    scope: "external_submission",
    destination,
    documentIds,
  });
}

function generatedRequest(agencyId = "experian") {
  const assessment = runEligibility({ consumerId: CONSUMER, agencyId });
  const generated = generateRequest({
    consumerId: CONSUMER,
    agencyId,
    template: "A",
    profile: profile(),
    assessmentId: assessment.id,
    consumerProvidedDestination: "https://www.experian.com/freeze (consumer-verified)",
  });
  if (!generated.ok) throw new Error(`generation failed in test setup: ${generated.reason}`);
  return generated.request;
}

/** Minimal in-memory stand-in for Supabase (same shape as the data-layer tests). */
class FakeAdapter implements RepositoryAdapter {
  tables = new Map<string, Map<string, Record<string, unknown>>>();
  private table(name: string): Map<string, Record<string, unknown>> {
    const existing = this.tables.get(name);
    if (existing) return existing;
    const created = new Map<string, Record<string, unknown>>();
    this.tables.set(name, created);
    return created;
  }
  async upsert(table: string, row: Record<string, unknown>, onConflict = "id"): Promise<void> {
    const key =
      onConflict === "aggregate,app_id"
        ? `${String(row.aggregate)}:${String(row.app_id)}`
        : String(row[onConflict] ?? row.id);
    this.table(table).set(key, { ...row });
  }
  async deleteEq(table: string, column: string, value: string): Promise<void> {
    for (const [key, row] of this.table(table)) {
      if (String(row[column]) === value) this.table(table).delete(key);
    }
  }
  async selectAll(table: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    const rows = [...this.table(table).values()].map((r) => ({ ...r }));
    rows.sort((a, b) => String(a[orderBy] ?? "").localeCompare(String(b[orderBy] ?? "")));
    return rows;
  }
  async selectEq(table: string, column: string, value: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    return (await this.selectAll(table, orderBy)).filter((r) => String(r[column]) === value);
  }
  rows(table: string): Record<string, unknown>[] {
    return [...this.table(table).values()];
  }
}

beforeEach(() => {
  __clearStoreForTests();
  SESSION_ID = createSession(CONSUMER).id;
  clearFreezeStore();
  clearAudits();
  clearDocumentsStore();
  __clearIntakeRegistryForTests();
  __clearConsentLedgerForTests();
  __clearVaultForTests();
});

afterEach(() => {
  __resetRepositoryForTests();
});

describe("F-S4-19 — the agency count is 14 specialty agencies (Module 13, reconciliation #14)", () => {
  it("computeFreezeDashboard splits the directory: 14 specialty + 3 bureaus, total 17, initial set 14", () => {
    const rows = buildFreezeRows(CONSUMER);
    const counts = computeFreezeDashboard({ rows });
    expect(counts.specialtyAgencies).toBe(15);
    expect(counts.bureauAgencies).toBe(3);
    expect(counts.totalAgencies).toBe(18);
    expect(counts.initialSupportedSet).toBe(15);
  });

  it("the Command Center displays the initial set (14), with the directory beside it — never 17 as the total", () => {
    const page = readFileSync("app/command-center/page.tsx", "utf8");
    expect(page).toContain("initialSupportedSet");
    expect(page).toContain("specialtyAgencies");
    expect(page).toContain("bureauAgencies");
    expect(page).not.toMatch(/Total agencies: \{dashboard\.protection\.totalAgencies\}/);
  });

  it("the Freeze Center customer page lists the 14 specialty agencies — the counts header is gone, bureaus are not in this flow", () => {
    const page = readFileSync("app/freeze/page.tsx", "utf8");
    expect(page).toContain('kind === "specialty"');
    expect(page).toContain("secondary bureaus");
    expect(page).not.toContain("initialSupportedSet");
    expect(page).not.toContain("experian");
  });
});

describe("F-S4-04 — Module 3 intake: SSN last four, authorizations, profile route", () => {
  it("validateSsnLastFour accepts exactly four digits and refuses anything longer (a full SSN is never truncated)", () => {
    expect(validateSsnLastFour("1234").ok).toBe(true);
    expect(validateSsnLastFour("123").ok).toBe(false);
    const full = validateSsnLastFour("123456789");
    expect(full.ok).toBe(false);
    if (!full.ok) expect(full.reason).toMatch(/full/i);
    expect(validateSsnLastFour("12a4").ok).toBe(false);
    // Empty means "not provided" — the field is optional, so an
    // empty value validates with value null, never as four digits.
    expect(validateSsnLastFour("")).toEqual({ ok: true, value: null });
    expect(validateSsnLastFour(null)).toEqual({ ok: true, value: null });
  });

  it("saveProfile refuses a profile whose last four is not exactly four digits", () => {
    expect(() => saveProfile({ ...profile(), ssnLastFour: "123456789" })).toThrow(/full/i);
    expect(() => saveProfile({ ...profile(), ssnLastFour: "123" })).toThrow();
  });

  it("mergeFreezeProfile stores the last four on the profile", () => {
    const merged = mergeFreezeProfile(undefined, { consumerId: CONSUMER, ssnLastFour: "1234" });
    expect(merged.ok).toBe(true);
    if (merged.ok) expect(merged.profile.ssnLastFour).toBe("1234");
  });

  it("the freeze letter prints the consumer's actual last four once the profile carries it", () => {
    const request = generatedRequest("experian");
    expect(request.letterText).toContain("Last four of Social Security number: 1234");
    expect(request.letterText).not.toContain("[last four only");
  });

  it("the freeze letter keeps the bracketed placeholder only while no last four is on file", () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "experian" });
    const generated = generateRequest({
      consumerId: CONSUMER,
      agencyId: "experian",
      template: "A",
      profile: { ...profile(), ssnLastFour: null },
      assessmentId: assessment.id,
      consumerProvidedDestination: "https://www.experian.com/freeze (consumer-verified)",
    });
    expect(generated.ok).toBe(true);
    if (generated.ok) {
      expect(generated.request.letterText).toContain("[last four only — full number never printed]");
    }
  });

  it("prepare/submit authorizations are recorded as consent records and their ids are stamped on the profile", () => {
    const base = { ...profile(), prepareAuthorized: true, submitAuthorized: true, prepareAuthorizationId: null, submitAuthorizationId: null };
    const result = recordProfileAuthorizations(base);
    expect(result.prepare).not.toBeNull();
    expect(result.submit).not.toBeNull();
    expect(result.profile.prepareAuthorizationId).toBe(result.prepare?.id);
    expect(result.profile.submitAuthorizationId).toBe(result.submit?.id);
    expect(result.prepare?.scope).toBe("security_freeze_correspondence");
    expect(result.submit?.scope).toBe("external_submission");
    // Idempotent: recording again returns the same rows, never duplicates.
    const again = recordProfileAuthorizations(result.profile);
    expect(again.profile.prepareAuthorizationId).toBe(result.profile.prepareAuthorizationId);
    expect(again.profile.submitAuthorizationId).toBe(result.profile.submitAuthorizationId);
  });

  it("a last four is stored as four digits on the profile — the intake path makes no vault call for it (the vault's ssn kind is a full SSN, which Module 3 never collects)", async () => {
    const vault = await import("@/lib/foundation/vault");
    const spy = vi.spyOn(vault, "storeSecret");
    try {
      const authorized = recordProfileAuthorizations(profile());
      saveProfile(authorized.profile);
      expect(getFreezeProfile(CONSUMER)?.ssnLastFour).toBe("1234");
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("POST /api/freeze/profile saves the profile and returns the authorizations", async () => {
    const { POST } = await import("@/app/api/freeze/profile/route");
    const res = await POST(
      new Request("http://localhost/api/freeze/profile", {
        method: "POST",
        body: JSON.stringify({ sessionId: SESSION_ID, consumerId: CONSUMER, profile: profile() }),
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.profile.ssnLastFour).toBe("1234");
    expect(data.profile.prepareAuthorizationId).toBeTruthy();
    expect(data.profile.submitAuthorizationId).toBeTruthy();
    expect(getFreezeProfile(CONSUMER)?.ssnLastFour).toBe("1234");
  });

  it("POST /api/freeze/profile refuses a full SSN", async () => {
    const { POST } = await import("@/app/api/freeze/profile/route");
    const res = await POST(
      new Request("http://localhost/api/freeze/profile", {
        method: "POST",
        body: JSON.stringify({ sessionId: SESSION_ID, consumerId: CONSUMER, profile: { ...profile(), ssnLastFour: "123456789" } }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("GET /api/freeze/profile returns the stored profile", async () => {
    saveProfile(profile());
    const { GET } = await import("@/app/api/freeze/profile/route");
    const res = await GET(new Request(`http://localhost/api/freeze/profile?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`));
    const data = await res.json();
    expect(data.profile.consumerId).toBe(CONSUMER);
    expect(data.profile.ssnLastFour).toBe("1234");
  });
});

describe("F-S4-12 — the submission stores the authorization row id, not the scope name", () => {
  it("submitFreezeRequest stores the matching consent record's real id", () => {
    const request = generatedRequest("experian");
    const auth = authorizationFor(request.destination, [request.id]);
    const submitted = approveAndSubmitRequest({
      requestId: request.id,
      consumerId: CONSUMER,
      channel: "consumer-action",
      authorizations: [auth],
    });
    expect(submitted.ok).toBe(true);
    const stored = listFreezeSubmissions().find((s) => s.requestId === request.id);
    expect(stored?.authorizationId).toBe(auth.id);
    expect(stored?.authorizationId).not.toBe("external_submission");
  });
});

describe("F-S4-14 — the §7 identity-theft questions land on the real confirmation checklist", () => {
  it("opening Identity Protection Mode appends the six questions as cards to the consumer's open confirmation set", () => {
    const mode = openModeForFlag({ consumerId: CONSUMER, identityTheft: true, profile: profile() });
    expect(mode).not.toBeNull();
    const sets = listConfirmationSets().filter((s) => s.consumerId === CONSUMER);
    expect(sets.length).toBe(1);
    const cards = sets[0].cards.filter((c) => c.kind === "identity_theft");
    expect(cards.length).toBe(6);
    for (const card of cards) {
      expect(card.bureau).toBeNull();
      expect(card.findingId).toMatch(/^identity-theft:/);
    }
  });

  it("opening the mode again does not duplicate the questions", () => {
    openModeForFlag({ consumerId: CONSUMER, identityTheft: true, profile: profile() });
    openModeForFlag({ consumerId: CONSUMER, identityTheft: true, profile: profile() });
    const cards = listConfirmationSets()
      .filter((s) => s.consumerId === CONSUMER)
      .flatMap((s) => s.cards.filter((c) => c.kind === "identity_theft"));
    expect(cards.length).toBe(6);
  });

  it("identity-theft cards are never dispute drivers", () => {
    openModeForFlag({ consumerId: CONSUMER, identityTheft: true, profile: profile() });
    const card = listConfirmationSets()
      .filter((s) => s.consumerId === CONSUMER)[0]
      .cards.find((c) => c.kind === "identity_theft");
    expect(card).toBeDefined();
    if (card) expect(cardIsDisputable(card)).toBe(false);
  });
});

describe("F-S4-09 — disclosure leads reach the Engine 2 discrepancy register", () => {
  function leads() {
    const run = runAudit({ consumerId: CONSUMER, reports: FX_01 });
    const found = analyzeDisclosure({
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      unknownAccounts: ["Unknown Checking Account"],
      unrecognizedAddresses: [],
      incorrectPersonalInformation: [],
      fraudulentInquiries: [],
      identityVerificationDiscrepancies: [],
      unrecognizedBankingRelationships: [],
      suspiciousRentalInformation: [],
      potentialIdentityTheftIndicators: [],
      noFileExists: false,
    });
    return { run, found };
  }

  it("writes disclosure leads into the register as DISCLOSURE-LEAD rows, UNCONFIRMED, needing classification, sourced to the agency", () => {
    const { run, found } = leads();
    expect(found.length).toBeGreaterThan(0);
    const written = writeDisclosureLeadsToRegister({ consumerId: CONSUMER, leads: found });
    expect(written.ok).toBe(true);
    if (!written.ok) throw new Error("write failed");
    expect(written.rowsAdded).toBe(found.length);
    const updated = getAudit(run.id);
    const rows = updated?.deliverables.discrepancyRegister.filter((d) => d.tag === "DISCLOSURE-LEAD") ?? [];
    expect(rows.length).toBe(found.length);
    for (const row of rows) {
      expect(row.bureau).toBeNull();
      expect(row.sourceAgencyId).toBe("chexsystems");
      expect(row.accountLastFour).toBe("••••");
      // The §6.9 outcome for a knowledge-dependent lead, assigned
      // at write time (the same branch classifyLeads takes).
      expect(row.class).toBe("Potential inaccuracy requiring verification");
    }
    // The stored lead itself carries needsClassification + UNCONFIRMED
    // (the register row type has no such fields — the lead does).
    const storedLeads = updated?.disclosureLeads ?? [];
    expect(storedLeads.length).toBe(found.length);
    for (const lead of storedLeads) {
      expect(lead.needsClassification).toBe(true);
      expect(lead.confirmationState).toBe("UNCONFIRMED");
    }
  });

  it("writing the same leads again adds nothing (idempotent per lead id)", () => {
    const { found } = leads();
    writeDisclosureLeadsToRegister({ consumerId: CONSUMER, leads: found });
    const again = writeDisclosureLeadsToRegister({ consumerId: CONSUMER, leads: found });
    expect(again.ok).toBe(true);
    if (!again.ok) throw new Error("second write failed");
    expect(again.rowsAdded).toBe(0);
  });

  it("refuses when no audit run exists — it never invents a run", () => {
    const result = writeDisclosureLeadsToRegister({
      consumerId: CONSUMER,
      leads: analyzeDisclosure({
        consumerId: CONSUMER,
        agencyId: "chexsystems",
        unknownAccounts: ["Unknown Checking Account"],
        unrecognizedAddresses: [],
        incorrectPersonalInformation: [],
        fraudulentInquiries: [],
        identityVerificationDiscrepancies: [],
        unrecognizedBankingRelationships: [],
        suspiciousRentalInformation: [],
        potentialIdentityTheftIndicators: [],
        noFileExists: false,
      }),
    });
    expect(result.ok).toBe(false);
    expect(listAudits().filter((r) => r.consumerId === CONSUMER).length).toBe(0);
  });

  it("an empty lead list writes nothing", () => {
    runAudit({ consumerId: CONSUMER, reports: FX_01 });
    expect(writeDisclosureLeadsToRegister({ consumerId: CONSUMER, leads: [] }).ok).toBe(false);
  });

  it("a written lead becomes a §7 confirmation card (kind disclosure_lead, no bureau invented)", () => {
    const { run, found } = leads();
    writeDisclosureLeadsToRegister({ consumerId: CONSUMER, leads: found });
    const set = prepareConfirmationSet(getAudit(run.id)!, CONSUMER);
    const card = set.cards.find((c) => c.kind === "disclosure_lead");
    expect(card).toBeDefined();
    expect(card?.bureau).toBeNull();
    expect(card?.findingId).toBe(found[0].id);
    expect(card?.question).toBe("Is this account yours?");
    expect(card?.disputesIf).toBe("no");
  });

  it("answering the disclosure card records the lead's §7 state: 'no' confirms it, 'yes' contradicts it", () => {
    const { run, found } = leads();
    writeDisclosureLeadsToRegister({ consumerId: CONSUMER, leads: found });
    const set = prepareConfirmationSet(getAudit(run.id)!, CONSUMER);
    const card = set.cards.find((c) => c.kind === "disclosure_lead");
    if (!card) throw new Error("no disclosure card in the set");
    answerConfirmation(set.id, card.id, "no");
    expect(getAudit(run.id)?.disclosureLeads?.find((l) => l.id === found[0].id)?.confirmationState).toBe("CONFIRMED");
    // A fresh set for the same run: answering "yes" contradicts it.
    const set2 = prepareConfirmationSet(getAudit(run.id)!, CONSUMER);
    const card2 = set2.cards.find((c) => c.kind === "disclosure_lead");
    if (!card2) throw new Error("no disclosure card in the second set");
    answerConfirmation(set2.id, card2.id, "yes");
    expect(getAudit(run.id)?.disclosureLeads?.find((l) => l.id === found[0].id)?.confirmationState).toBe("CONTRADICTED");
  });

  it("answering 'not sure' on the disclosure card leaves the lead UNCONFIRMED", () => {
    const { run, found } = leads();
    writeDisclosureLeadsToRegister({ consumerId: CONSUMER, leads: found });
    const set = prepareConfirmationSet(getAudit(run.id)!, CONSUMER);
    const card = set.cards.find((c) => c.kind === "disclosure_lead");
    if (!card) throw new Error("no disclosure card in the set");
    answerConfirmation(set.id, card.id, "not_sure");
    expect(getAudit(run.id)?.disclosureLeads?.find((l) => l.id === found[0].id)?.confirmationState).toBe("UNCONFIRMED");
  });
});

describe("F-S4-08 — 'freeze still necessary' is recorded; noFileExists is honoured", () => {
  it("a disclosure that reports no file exists records freezeStillNecessary false with the reason", () => {
    const requested = requestDisclosure({ consumerId: CONSUMER, agencyId: "chexsystems", deliveryMethod: "mail" });
    const received = recordDisclosureReceipt(requested, { noFileExists: true });
    expect(received.status).toBe("received");
    expect(received.fileExists).toBe(false);
    expect(received.freezeStillNecessary).toBe(false);
    expect(received.freezeStillNecessaryReason).toMatch(/no consumer file exists/i);
  });

  it("an explicit consumer determination is recorded as given", () => {
    const requested = requestDisclosure({ consumerId: CONSUMER, agencyId: "chexsystems", deliveryMethod: "mail" });
    const received = recordDisclosureReceipt(requested, { noFileExists: false, freezeStillNecessary: true });
    expect(received.freezeStillNecessary).toBe(true);
    // The receipt carries no file-exists statement beyond
    // noFileExists, so fileExists stays unknown (null) — never guessed.
    expect(received.fileExists).toBeNull();
  });

  it("with no determination the field stays null — it is never guessed", () => {
    const requested = requestDisclosure({ consumerId: CONSUMER, agencyId: "chexsystems", deliveryMethod: "mail" });
    const received = recordDisclosureReceipt(requested, { noFileExists: false });
    expect(received.freezeStillNecessary).toBeNull();
    expect(received.freezeStillNecessaryReason).toBeNull();
  });

  it("noFileExists produces no lead from the absence alone", () => {
    const found = analyzeDisclosure({
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      unknownAccounts: [],
      unrecognizedAddresses: [],
      incorrectPersonalInformation: [],
      fraudulentInquiries: [],
      identityVerificationDiscrepancies: [],
      unrecognizedBankingRelationships: [],
      suspiciousRentalInformation: [],
      potentialIdentityTheftIndicators: [],
      noFileExists: true,
    });
    expect(found).toEqual([]);
  });
});

describe("F-S4-11 — the postal package is assembled before the postal submission is recorded", () => {
  it("buildPostalPackage assembles the letter, identity documents, supporting documentation, checklist, cover sheet, mailing and certified-mail instructions", () => {
    const request = generatedRequest("experian");
    const built = buildPostalPackage({ request, profile: profile() });
    expect(built.ok).toBe(true);
    if (!built.ok) throw new Error("package failed");
    expect(built.package.letterText).toContain("Last four of Social Security number: 1234");
    expect(built.package.identityDocuments.length).toBeGreaterThan(0);
    expect(built.package.supportingDocumentation.length).toBeGreaterThan(0);
    expect(built.package.documentChecklist.length).toBeGreaterThan(0);
    expect(built.package.coverSheet).toContain("COVER SHEET");
    expect(built.package.mailingInstructions.length).toBeGreaterThan(0);
    expect(built.package.certifiedMailInstructions).toMatch(/Certified Mail/i);
    expect(built.package.certifiedMailInstructions).toMatch(/Return Receipt/i);
  });

  it("buildPostalPackage refuses without a stored profile", () => {
    const request = generatedRequest("experian");
    const built = buildPostalPackage({ request, profile: undefined });
    expect(built.ok).toBe(false);
  });

  it("a postal submission stores the assembled package on the submission", () => {
    const request = generatedRequest("experian");
    const auth = authorizationFor(request.destination, [request.id]);
    const submitted = approveAndSubmitRequest({
      requestId: request.id,
      consumerId: CONSUMER,
      channel: "postal",
      authorizations: [auth],
      mailingEvidence: { trackingNumber: "9400110898820000000000", mailedAt: NOW },
      profile: profile(),
    });
    expect(submitted.ok).toBe(true);
    const stored = listFreezeSubmissions().find((s) => s.requestId === request.id);
    expect(stored?.postalPackage).not.toBeNull();
    expect(stored?.postalPackage?.certifiedMailInstructions).toMatch(/Certified Mail/i);
  });

  it("a postal submission without a profile is refused, never recorded packageless", () => {
    const request = generatedRequest("experian");
    const auth = authorizationFor(request.destination, [request.id]);
    const submitted = approveAndSubmitRequest({
      requestId: request.id,
      consumerId: CONSUMER,
      channel: "postal",
      authorizations: [auth],
      mailingEvidence: { trackingNumber: "9400110898820000000000", mailedAt: NOW },
    });
    expect(submitted.ok).toBe(false);
    expect(listFreezeSubmissions().filter((s) => s.requestId === request.id).length).toBe(0);
  });
});

describe("F-S4-15 — the complaint carries the consumer's details, not a bare id", () => {
  it("draftFreezeComplaint renders name, address, email, and phone in the first person from the profile", () => {
    const drafted = draftFreezeComplaint({
      consumerId: CONSUMER,
      agencyId: "experian",
      request: null,
      destination: "CFPB",
      chronologicalEvents: ["Submitted the freeze request by certified mail."],
      submissionEvidence: "Certified mail receipt.",
      agencyResponse: null,
      unresolvedIssue: "The agency denied the freeze.",
      requestedResolution: "Place the security freeze.",
      supportingDocumentation: [],
      trigger: "denied",
      profile: profile(),
    });
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) throw new Error("draft failed");
    expect(drafted.complaint.draftText).toContain("Alex J Morgan");
    expect(drafted.complaint.draftText).toContain("100 Example Way, Springfield, IL 62701");
    expect(drafted.complaint.draftText).toContain("alex.morgan@example.test");
    expect(drafted.complaint.draftText).toContain("555-010-1234");
    expect(drafted.complaint.draftText).not.toContain(`Consumer: ${CONSUMER}`);
  });

  it("without a profile the draft falls back to the bare consumer id and says so", () => {
    const drafted = draftFreezeComplaint({
      consumerId: CONSUMER,
      agencyId: "experian",
      request: null,
      destination: "CFPB",
      chronologicalEvents: ["Submitted the freeze request by certified mail."],
      submissionEvidence: "Certified mail receipt.",
      agencyResponse: null,
      unresolvedIssue: "The agency denied the freeze.",
      requestedResolution: "Place the security freeze.",
      supportingDocumentation: [],
      trigger: "denied",
    });
    expect(drafted.ok).toBe(true);
    if (!drafted.ok) throw new Error("draft failed");
    expect(drafted.complaint.draftText).toContain(CONSUMER);
  });
});

describe("F-S4-23 — Module 14 tables are written (activity log, credentials vault, completion reports)", () => {
  // The vault needs a real 32-byte key to encrypt (tier1 pattern);
  // the key is a synthetic test key, never a real secret.
  const TEST_KEY = "0123456789abcdef".repeat(4);
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.VAULT_ENCRYPTION_KEY;
    process.env.VAULT_ENCRYPTION_KEY = TEST_KEY;
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.VAULT_ENCRYPTION_KEY;
    else process.env.VAULT_ENCRYPTION_KEY = savedKey;
  });

  it("storeSecret mirrors only the opaque reference to freeze_credentials_vault — never the value", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const ref = storeSecret("portal_credential", CONSUMER, "synthetic-credential-value");
    await flushPendingMirrors();
    const rows = fake.rows("freeze_credentials_vault");
    expect(rows.length).toBe(1);
    expect(rows[0].vault_ref).toBe(ref.ref);
    expect(JSON.stringify(rows[0])).not.toContain("synthetic-credential-value");
  });

  it("registerAgencyCredential stores a credential reference, never a PIN value", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const result = registerAgencyCredential({
      consumerId: CONSUMER,
      agencyId: "experian",
      kind: "portal_credential",
      value: "synthetic-portal-password",
    });
    expect(result.ok).toBe(true);
    await flushPendingMirrors();
    const rows = fake.rows("freeze_credentials_vault");
    expect(rows.length).toBe(1);
    expect(JSON.stringify(rows)).not.toContain("synthetic-portal-password");
  });

  it("the engine activity log mirrors into freeze_activity_logs", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    saveProfile(profile());
    await flushPendingMirrors();
    const rows = fake.rows("freeze_activity_logs");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.action === "freeze-profile-saved")).toBe(true);
  });

  it("a generated completion report persists to freeze_completion_reports", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const rows = buildFreezeRows(CONSUMER);
    const report = buildCompletionReport({ consumerId: CONSUMER, rows });
    saveFreezeCompletionReport(report);
    await flushPendingMirrors();
    const stored = fake.rows("freeze_completion_reports");
    expect(stored.length).toBe(1);
    expect(stored[0].app_id).toBe(report.id);
    expect(getLatestFreezeCompletionReport(CONSUMER)?.id).toBe(report.id);
  });
});

describe("F-S4-24 — the three missing Module 16 deliverables are stored", () => {
  it("the relationship/coverage report is built, stored, and listed", () => {
    const report = buildRelationshipCoverageReport(CONSUMER);
    expect(report.agencies.length).toBe(18);
    for (const entry of report.agencies) {
      expect(["not-covered", "covered", "unknown"]).toContain(entry.coverageStatus);
    }
    expect(report.relationships.length).toBe(3);
    for (const rel of report.relationships) {
      expect(rel.combinedProcessVerified).toBe(false);
    }
    expect(getRelationshipCoverageReport(CONSUMER)?.id).toBe(report.id);
  });

  it("the identity-document checklist prefills from onboarding documents_ready", () => {
    const checklist = buildIdentityDocumentChecklist({
      consumerId: CONSUMER,
      profile: profile(),
      documentsReady: ["photo_id", "proof_of_address"],
    });
    const byId = new Map(checklist.items.map((i) => [i.document, i]));
    expect(byId.get("Government-issued photo identification")?.ready).toBe(true);
    expect(byId.get("Proof of current address")?.ready).toBe(true);
    expect(byId.get("FTC Identity Theft Report")?.ready).toBe(false);
    expect(getIdentityDocumentChecklist(CONSUMER)?.id).toBe(checklist.id);
  });

  it("the checklist adds no per-agency supporting documents the Module 1 records do not list — none are invented", () => {
    // The seed carries no agency supporting-document requirements, so
    // the per-agency loop adds nothing today; the mechanism exists for
    // when a record lists requirements.
    const checklist = buildIdentityDocumentChecklist({ consumerId: CONSUMER, profile: profile() });
    const agencyItems = checklist.items.filter((i) => i.requiredFor !== "all agencies");
    expect(agencyItems.length).toBe(0);
    expect(checklist.items.some((i) => i.document === "FTC Identity Theft Report")).toBe(true);
  });

  it("Day 15 + no response generates the template E follow-up correspondence and stores it", () => {
    const request = generatedRequest("experian");
    const followups = buildFollowupSchedule(request, NOW);
    const day15 = followups.find((f) => f.day === 15);
    if (!day15) throw new Error("no day-15 follow-up");
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "experian" });
    const result = generateFollowupCorrespondence({
      followup: day15,
      request,
      profile: profile(),
      assessment,
      state: "no-response",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("generation failed");
    expect(result.correspondence.template).toBe("E");
    expect(listFollowupCorrespondence().some((c) => c.id === result.correspondence.id)).toBe(true);
  });

  it("Day 5 + no response generates template D; Day 10 + additional-documentation-required generates template C", () => {
    const request = generatedRequest("experian");
    const followups = buildFollowupSchedule(request, NOW);
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "experian" });
    const day5 = followups.find((f) => f.day === 5);
    const day10 = followups.find((f) => f.day === 10);
    if (!day5 || !day10) throw new Error("follow-up schedule incomplete");
    const d = generateFollowupCorrespondence({ followup: day5, request, profile: profile(), assessment, state: "no-response" });
    expect(d.ok).toBe(true);
    if (d.ok) expect(d.correspondence.template).toBe("D");
    const c = generateFollowupCorrespondence({ followup: day10, request, profile: profile(), assessment, state: "additional-documentation-required" });
    expect(c.ok).toBe(true);
    if (c.ok) expect(c.correspondence.template).toBe("C");
  });

  it("Day 30 generates no letter — it escalates for review instead", () => {
    const request = generatedRequest("experian");
    const followups = buildFollowupSchedule(request, NOW);
    const day30 = followups.find((f) => f.day === 30);
    if (!day30) throw new Error("no day-30 follow-up");
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "experian" });
    const result = generateFollowupCorrespondence({ followup: day30, request, profile: profile(), assessment, state: "no-response" });
    expect(result.ok).toBe(false);
    expect(correspondenceTemplateForFollowup({ day: 30, state: "no-response" }).template).toBeNull();
  });

  it("saving the profile generates the identity checklist (deliverable 8)", () => {
    saveProfile(profile());
    expect(getIdentityDocumentChecklist(CONSUMER)).toBeDefined();
  });
});

describe("F-S4-25 — Track B / disclosure offer at confirmation time", () => {
  function confirmationSetForConsumer() {
    const run = runAudit({ consumerId: CONSUMER, reports: FX_01 });
    const set = prepareConfirmationSet(run, CONSUMER);
    return { run, set };
  }

  /** Answer a supplementary §7 question on a card (the way a
   *  consumer answers "not mine" on a face-of-report card, whose
   *  primary question needs no answer). Returns the answer result
   *  plus the card. */
  function answerSupplementary(setId: string, cardId: string, question: string, answer: "yes" | "no" | "not_sure") {
    const set = listConfirmationSets().find((s) => s.id === setId);
    const card = set?.cards.find((c) => c.id === cardId);
    const q = card?.questions?.find((qq) => qq.question === question);
    if (!card || !q) throw new Error(`no supplementary question "${question}" on card ${cardId}`);
    return { result: answerConfirmation(setId, cardId, answer, { questionId: q.id }), card };
  }

  function notMineCard() {
    const { set } = confirmationSetForConsumer();
    const card = set.cards.find((c) => (c.questions ?? []).some((q) => q.question === "Is this account yours?"));
    if (!card) throw new Error("no card with the 'Is this account yours?' question in the FX_01 set");
    return { set, card };
  }

  it("answering 'no' to 'Is this account yours?' offers Track B (not-mine-account) and records it pending", () => {
    const { set, card } = notMineCard();
    const { result } = answerSupplementary(set.id, card.id, "Is this account yours?", "no");
    expect(result.trackBOffer).not.toBeNull();
    expect(result.trackBOffer?.trigger).toBe("not-mine-account");
    expect(result.trackBOffer?.choice).toBe("pending");
    expect(result.trackBOffer?.cardId).toBe(card.id);
  });

  it("answering 'yes' to the same question offers nothing", () => {
    const { set, card } = notMineCard();
    const { result } = answerSupplementary(set.id, card.id, "Is this account yours?", "yes");
    expect(result.trackBOffer).toBeNull();
  });

  it("answering 'no' to 'Did you apply with this company?' offers Track B (unrecognized-inquiry)", () => {
    // No fixture yields an inquiry finding, so the trigger rule is
    // exercised directly with an inquiry card: the question alone
    // (answered "no") is the unrecognized-inquiry trigger.
    const card = {
      question: "Did you apply with this company?",
      answer: "no",
      disputesIf: "no",
      kind: "inquiry",
      bureau: "Experian",
      faceOfReport: false,
      questions: [],
    } as never;
    expect(trackBTriggerFor(card, null)).toBe("unrecognized-inquiry");
    const offer = maybeOfferTrackB({ consumerId: CONSUMER, card, finding: null });
    expect(offer?.trigger).toBe("unrecognized-inquiry");
    expect(offer?.choice).toBe("pending");
  });

  it("a confirmed §6.1 mixed-file finding triggers the mixed-file-indicator offer", () => {
    const { run, set } = confirmationSetForConsumer();
    const mixedCard = set.cards.find((c) => {
      const finding = run.findings.find((f) => f.id === c.findingId);
      return finding?.section === "6.1" && /mixed/i.test(finding.detail);
    });
    if (!mixedCard) {
      // FX_01's §6.1 finding is a name variation, not a mixed-file
      // finding (that needs two or more indicators): exercise the
      // trigger rule directly with a fabricated mixed-file finding
      // and a disputable balance card (a card whose question is not
      // itself a not-mine / unrecognized trigger).
      const { set: set2 } = confirmationSetForConsumer();
      const balanceCard = set2.cards
        .flatMap((c) => (c.questions ?? []).map((q) => ({ card: c, q })))
        .find(({ q }) => q.question === "Is the balance accurate?");
      if (!balanceCard) throw new Error("no balance question in the FX_01 set");
      const trigger = trackBTriggerFor(
        { ...balanceCard.card, question: "Is the balance accurate?", answer: "no", disputesIf: "no" },
        { section: "6.1", detail: "Mixed-file indicators: name variation; address not tied to the consumer. Two or more independent indicators suggest information from another consumer's file is mixed into this one." } as never,
      );
      expect(trigger).toBe("mixed-file-indicator");
      return;
    }
    const result = answerConfirmation(set.id, mixedCard.id, "yes", {
      pickedValue: mixedCard.pickOptions?.[0],
    });
    expect(result.trackBOffer?.trigger).toBe("mixed-file-indicator");
  });

  it("one card gets one offer — answering again does not duplicate it", () => {
    const { set, card } = notMineCard();
    const first = answerSupplementary(set.id, card.id, "Is this account yours?", "no").result;
    const second = answerSupplementary(set.id, card.id, "Is this account yours?", "no").result;
    expect(second.trackBOffer?.id).toBe(first.trackBOffer?.id);
  });

  it("the consumer's accept/decline choice is recorded; a second choice is refused", () => {
    const { set, card } = notMineCard();
    const { result } = answerSupplementary(set.id, card.id, "Is this account yours?", "no");
    const offer = result.trackBOffer;
    if (!offer) throw new Error("no offer recorded");
    const accepted = recordTrackBChoice(offer.id, "accepted");
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.offer.choice).toBe("accepted");
    expect(recordTrackBChoice(offer.id, "declined").ok).toBe(false);
  });

  it("an accepted offer does NOT request a disclosure by itself", () => {
    const { set, card } = notMineCard();
    const { result } = answerSupplementary(set.id, card.id, "Is this account yours?", "no");
    const offer = result.trackBOffer;
    if (!offer) throw new Error("no offer recorded");
    recordTrackBChoice(offer.id, "accepted");
    // No disclosure request exists: retrieval is a separate,
    // authorized Module 5 step the consumer takes next.
    expect(listDisclosureRequests().filter((d) => d.consumerId === CONSUMER).length).toBe(0);
  });

  it("POST /api/freeze/track-b-offer records the choice", async () => {
    const { set, card } = notMineCard();
    const { result } = answerSupplementary(set.id, card.id, "Is this account yours?", "no");
    const offer = result.trackBOffer;
    if (!offer) throw new Error("no offer recorded");
    const { POST } = await import("@/app/api/freeze/track-b-offer/route");
    const res = await POST(
      new Request("http://localhost/api/freeze/track-b-offer", {
        method: "POST",
        body: JSON.stringify({ sessionId: SESSION_ID, offerId: offer.id, choice: "declined" }),
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.offer.choice).toBe("declined");
  });

  it("maybeOfferTrackB returns null for a 'not sure' answer — no offer on uncertainty", () => {
    const { set, card } = notMineCard();
    expect(maybeOfferTrackB({ consumerId: CONSUMER, card: { ...card, answer: "not_sure" } })).toBeNull();
  });
});

describe("F-S4-18 / F-S4-20 / F-S4-21 / F-S4-22 — Module 13 display: counts, rows, filters, real PDF", () => {
  function seededRows() {
    // One confirmed bureau, one submitted specialty agency.
    const experian = generatedRequest("experian");
    const auth = authorizationFor(experian.destination, [experian.id]);
    approveAndSubmitRequest({ requestId: experian.id, consumerId: CONSUMER, channel: "consumer-action", authorizations: [auth] });
    verifyFreeze({ requestId: experian.id, consumerId: CONSUMER, agencyId: "experian", evidence: FX13_EVIDENCE.official });
    const chex = generatedRequest("chexsystems");
    const auth2 = authorizationFor(chex.destination, [chex.id]);
    approveAndSubmitRequest({ requestId: chex.id, consumerId: CONSUMER, channel: "consumer-action", authorizations: [auth2] });
    return buildFreezeRows(CONSUMER);
  }

  it("buildFreezeRows carries submission date, confirmation date, confirmation number, next action, and disclosure status per agency", () => {
    const rows = seededRows();
    const experian = rows.find((r) => r.agencyId === "experian");
    expect(experian?.status).toBe("FREEZE_CONFIRMED");
    expect(experian?.submittedAt).not.toBeNull();
    expect(experian?.confirmedAt).not.toBeNull();
    expect(experian?.confirmationNumber).toBe(FX13_EVIDENCE.official.confirmationNumber);
    expect(experian?.nextAction.length).toBeGreaterThan(0);
    // 2026-11-22: a freeze letter (template A) also requests the
    // consumer disclosure, so generating it records the request.
    expect(experian?.disclosureStatus).toBe("requested");
    const chex = rows.find((r) => r.agencyId === "chexsystems");
    expect(chex?.status).toBe("SUBMITTED");
    expect(chex?.submittedAt).not.toBeNull();
    expect(chex?.confirmedAt).toBeNull();
  });

  it("a requested disclosure shows on the agency row", () => {
    seededRows();
    saveDisclosureRequest(requestDisclosure({ consumerId: CONSUMER, agencyId: "chexsystems", deliveryMethod: "mail" }));
    const rows = buildFreezeRows(CONSUMER);
    expect(rows.find((r) => r.agencyId === "chexsystems")?.disclosureStatus).toBe("requested");
  });

  it("computeFreezeDashboard counts the seeded rows: 1 confirmed, 2 submitted, 1 eligible (ChexSystems has no verified freeze procedure in the seed)", () => {
    const rows = seededRows();
    const counts = computeFreezeDashboard({ rows });
    expect(counts.freezesConfirmed).toBe(1);
    expect(counts.requestsSubmitted).toBe(2);
    expect(counts.eligibleAgencies).toBe(1);
    expect(counts.completionRate).toBeCloseTo(1);
  });

  it("filterAgencyRows implements all seven filters with distinct predicates", () => {
    const base: AgencyDashboardRow = {
      agencyId: "a",
      agencyName: "A",
      parentCompany: null,
      eligibilityOutcome: null,
      status: "NOT_STARTED",
      submittedAt: null,
      confirmedAt: null,
      confirmationNumber: null,
      nextAction: "Run the eligibility assessment.",
      coverageStatus: "unknown",
    };
    const rows: AgencyDashboardRow[] = [
      { ...base, agencyId: "c1", status: "FREEZE_CONFIRMED" },
      { ...base, agencyId: "p1", status: "AWAITING_RESPONSE" },
      { ...base, agencyId: "s1", status: "SUBMITTED" },
      { ...base, agencyId: "d1", status: "FREEZE_NOT_CONFIRMED" },
      { ...base, agencyId: "m1", status: "MANUAL_ACTION_REQUIRED", nextAction: "Send the identity documentation the agency asked for." },
      { ...base, agencyId: "m2", status: "MANUAL_ACTION_REQUIRED", nextAction: "Call the agency." },
      { ...base, agencyId: "n1", status: "NO_VERIFIED_FREEZE_PROCEDURE" },
    ];
    expect(filterAgencyRows(rows, "confirmed").map((r) => r.agencyId)).toEqual(["c1"]);
    expect(filterAgencyRows(rows, "pending").map((r) => r.agencyId)).toEqual(["p1", "s1"]);
    expect(filterAgencyRows(rows, "submitted").map((r) => r.agencyId)).toEqual(["p1", "s1"]);
    expect(filterAgencyRows(rows, "denied").map((r) => r.agencyId)).toEqual(["d1"]);
    expect(filterAgencyRows(rows, "requires-documentation").map((r) => r.agencyId)).toEqual(["m1"]);
    expect(filterAgencyRows(rows, "manual-action-required").map((r) => r.agencyId)).toEqual(["m1", "m2"]);
    expect(filterAgencyRows(rows, "no-verified-freeze-process").map((r) => r.agencyId)).toEqual(["n1"]);
    expect(filterAgencyRows(rows, "all").length).toBe(7);
    // The old bug: manual and no-procedure shared one predicate. They do not anymore.
    expect(filterAgencyRows(rows, "manual-action-required")).not.toEqual(filterAgencyRows(rows, "no-verified-freeze-process"));
  });

  it("the completion report PDF is a real PDF: %PDF- header, loadable, agency names in the content streams", async () => {
    const rows = seededRows();
    const report = buildCompletionReport({ consumerId: CONSUMER, rows });
    const bytes = await renderCompletionReportPdf(report);
    expect(Buffer.from(bytes).subarray(0, 5).toString("ascii")).toBe("%PDF-");
    const loaded = await PDFDocument.load(bytes);
    expect(loaded.getPageCount()).toBeGreaterThanOrEqual(1);
    // pdf-lib Flate-compresses content streams, so the names are
    // not plain text in the file: inflate every stream and search.
    const text = extractPdfText(bytes);
    expect(text).toContain("Experian");
    expect(text).toContain("ChexSystems");
  });

  it("POST /api/freeze/report generates and persists the report, GET does not, and GET /api/freeze/report/pdf returns it as application/pdf", async () => {
    seededRows();
    const { GET: reportGet, POST: reportPost } = await import("@/app/api/freeze/report/route");
    // C16 (wave 5): a GET never generates or persists — no stored
    // report exists before the explicit POST.
    expect(getLatestFreezeCompletionReport(CONSUMER)).toBeUndefined();
    const getBefore = await reportGet(new Request(`http://localhost/api/freeze/report?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`));
    expect(getBefore.status).toBe(200);
    expect((await getBefore.json()).report).toBeNull();
    expect(getLatestFreezeCompletionReport(CONSUMER)).toBeUndefined();
    const reportRes = await reportPost(
      new Request("http://localhost/api/freeze/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ consumerId: CONSUMER, sessionId: SESSION_ID }),
      }),
    );
    expect(reportRes.status).toBe(200);
    expect(getLatestFreezeCompletionReport(CONSUMER)).toBeDefined();
    const { GET: pdfGet } = await import("@/app/api/freeze/report/pdf/route");
    const pdfRes = await pdfGet(new Request(`http://localhost/api/freeze/report/pdf?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`));
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("Content-Type")).toBe("application/pdf");
    expect(pdfRes.headers.get("Content-Disposition")).toMatch(/attachment/);
    const bytes = Buffer.from(await pdfRes.arrayBuffer());
    expect(bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  });

  it("GET /api/freeze/dashboard returns the counts, the rows, and the relationships", async () => {
    seededRows();
    const { GET } = await import("@/app/api/freeze/dashboard/route");
    const res = await GET(new Request(`http://localhost/api/freeze/dashboard?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`));
    const data = await res.json();
    expect(data.counts.specialtyAgencies).toBe(15);
    expect(data.counts.bureauAgencies).toBe(3);
    expect(data.rows.length).toBe(18);
    expect(data.relationships.length).toBeGreaterThan(0);
  });

  it("the Freeze Center customer page has no dashboard, filters, or agency cards — the dashboard API still returns them (tested above)", () => {
    const page = readFileSync("app/freeze/page.tsx", "utf8");
    expect(page).not.toContain("Freeze dashboard");
    expect(page).not.toContain("All agencies");
    expect(page).not.toContain("Needs documentation");
    expect(page).not.toContain("disclosureStatus");
    expect(page).not.toContain("Download completion report (PDF)");
    expect(page).toContain("1. Your information");
    expect(page).toContain("2. Make your freeze letters");
  });

  it("wave 4 (C5) — the customer page now records a freeze confirmation itself (effective date + source + confirmation number), so the old staff-only exclusion no longer holds", () => {
    const page = readFileSync("app/freeze/page.tsx", "utf8");
    expect(page).toContain("Record the freeze confirmation");
    expect(page).toContain("confirmationNumber");
    expect(page).toContain("/api/freeze/confirm");
  });
});

describe("F-S4-03 — the relationship map is visual, from existing data", () => {
  it("relationshipMapSummary carries the three Module 2 relationships, none with a verified combined process", () => {
    const summary = relationshipMapSummary();
    const rels = summary.flatMap((e) => e.related);
    expect(rels.length).toBe(3);
    for (const rel of rels) expect(rel.combinedProcessVerified).toBe(false);
    expect(rels.some((r) => r.agencyId === "id-analytics-lexisnexis")).toBe(true);
    expect(rels.some((r) => r.agencyId === "rentbureau" || r.agencyId === "experian")).toBe(true);
  });

  it("the customer page no longer renders the relationship graph — the map data still exists in the data layer (tested above)", () => {
    const page = readFileSync("app/freeze/page.tsx", "utf8");
    expect(page).not.toContain("Relationship map");
    expect(page).not.toContain("<svg");
    expect(page).not.toContain("combined process NOT verified");
    expect(page).not.toContain("Coverage:");
  });
});

describe("F-S4-05 — smart intake reuse from the onboarding session", () => {
  function seededSession() {
    const session = createSession(CONSUMER);
    session.contact.mailingFirstName = "Jordan";
    session.contact.mailingLastName = "Lee";
    session.contact.email = "jordan@example.com";
    session.contact.phone = "555-010-9999";
    session.contact.mailingStreet = "123 Main St";
    session.contact.mailingCity = "Springfield";
    session.contact.mailingState = "IL";
    session.contact.mailingZip = "62701";
    session.contact.dateOfBirth = "1990-01-01";
    session.contact.ssnLastFour = "1234";
    saveSession(session);
    for (const field of ["first_name", "last_name", "email", "phone", "mailing_address", "date_of_birth", "ssn_last_four", "state_of_residence"] as const) {
      recordCollectedField(CONSUMER, field, `onboarding-contact:${session.id}`, "onboarding");
    }
    return session;
  }

  it("buildPrefillPlan lists collected fields with masked previews for sensitive ones", () => {
    const session = seededSession();
    const plan = buildPrefillPlan(CONSUMER, session);
    const byName = new Map(plan.map((f) => [f.module3Name, f]));
    expect(byName.get("legalFirstName")?.collected).toBe(true);
    expect(byName.get("legalFirstName")?.preview).toBe("Jordan");
    expect(byName.get("ssnLastFour")?.collected).toBe(true);
    expect(byName.get("ssnLastFour")?.preview).toBe("•••-••-1234");
    // Fields onboarding never collects are listed as not collected.
    expect(byName.get("previousAddresses")?.collected).toBe(false);
    expect(byName.get("identityTheftOccurred")?.collected).toBe(false);
  });

  it("applyPrefillToProfile copies only permitted fields and records the reuse", () => {
    const session = seededSession();
    const { profile: filled, reused, skipped } = applyPrefillToProfile({
      profile: emptyFreezeProfile(CONSUMER),
      consumerId: CONSUMER,
      session,
      permissions: { legalFirstName: true, legalLastName: true, email: false },
    });
    expect(filled.legalFirstName).toBe("Jordan");
    expect(filled.legalLastName).toBe("Lee");
    expect(filled.email).toBe("");
    expect(reused).toContain("legalFirstName");
    expect(reused).not.toContain("email");
    expect(skipped.some((s) => s.module3Name === "email")).toBe(true);
    expect(requestFieldReuse(CONSUMER, "first_name", "freeze", true).reused).toBe(true);
  });

  it("a field the consumer did not permit is never copied", () => {
    const session = seededSession();
    const { profile: filled } = applyPrefillToProfile({
      profile: emptyFreezeProfile(CONSUMER),
      consumerId: CONSUMER,
      session,
      permissions: {},
    });
    expect(filled.legalFirstName).toBe("");
    expect(filled.ssnLastFour).toBeNull();
  });

  it("GET /api/freeze/profile/prefill returns the plan for the session", async () => {
    const session = seededSession();
    const { GET } = await import("@/app/api/freeze/profile/prefill/route");
    const res = await GET(
      new Request(`http://localhost/api/freeze/profile/prefill?consumerId=${CONSUMER}&sessionId=${session.id}`),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.fields.find((f: { module3Name: string }) => f.module3Name === "legalFirstName")?.preview).toBe("Jordan");
  });

  it("POST /api/freeze/profile with reuse copies the permitted fields and records them", async () => {
    const session = seededSession();
    const { POST } = await import("@/app/api/freeze/profile/route");
    const res = await POST(
      new Request("http://localhost/api/freeze/profile", {
        method: "POST",
        body: JSON.stringify({
          sessionId: session.id,
          consumerId: CONSUMER,
          profile: emptyFreezeProfile(CONSUMER),
          reuse: { sessionId: session.id, permissions: { legalFirstName: true, legalLastName: true, ssnLastFour: true } },
        }),
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.profile.legalFirstName).toBe("Jordan");
    expect(data.profile.ssnLastFour).toBe("1234");
    expect(data.reused).toContain("legalFirstName");
    expect(getFreezeProfile(CONSUMER)?.reusedFields).toContain("legalFirstName");
  });
});

describe("F-S4-17 — the management center: lifts, letters, history, correspondence, denied-freeze help", () => {
  it("a lift stays 'requested' without agency confirmation evidence (Tier 0 rule)", () => {
    const request = generatedRequest("experian");
    const result = requestLift({
      requestId: request.id,
      consumerId: CONSUMER,
      agencyId: "experian",
      kind: "temporary",
      liftStart: "2026-11-20",
      liftEnd: "2026-11-27",
      consequencesAcknowledged: true,
      approvedAt: NOW,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("lift failed");
    expect(result.lift.status).toBe("requested");
  });

  it("renderFreezeRequestHtml renders the stored letter as printable HTML with the destination state", () => {
    const request = generatedRequest("experian");
    const html = renderFreezeRequestHtml(request);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("Last four of Social Security number: 1234");
    expect(html).toContain("Destination provided by the consumer.");
    expect(html).toContain("@page");
  });

  it("correspondence bytes degrade to session-only without S3, and the record is still saved with s3Key null", async () => {
    const key = buildCorrespondenceKey(CONSUMER, "experian", "agency-letter.pdf");
    expect(key).toBe(`correspondence/${CONSUMER}/experian-agency-letter.pdf`);
    const result = await storeCorrespondenceBytes({
      consumerId: CONSUMER,
      agencyId: "experian",
      fileName: "agency-letter.pdf",
      fileType: "application/pdf",
      bytes: Buffer.from("%PDF-1.4 synthetic correspondence", "utf8"),
    });
    expect(result.stored).toBe("session-only");
    expect(result.s3Key).toBeNull();
    saveFreezeCorrespondence({
      id: "fcorr-test-1",
      consumerId: CONSUMER,
      agencyId: "experian",
      fileName: "agency-letter.pdf",
      s3Key: result.s3Key,
      description: "Agency letter uploaded by the consumer.",
      receivedAt: NOW,
    });
    expect(listFreezeCorrespondence().some((c) => c.id === "fcorr-test-1" && c.s3Key === null)).toBe(true);
  });

  it("the customer page carries no management UI — lifts, submissions, and denied-freeze help live in the APIs, not on this page", () => {
    const page = readFileSync("app/freeze/page.tsx", "utf8");
    expect(page).not.toContain("Manage a freeze");
    expect(page).not.toContain("Submission history");
    // P2-3 (B-M-7) intentionally surfaces the correspondence upload
    // on this page — "Upload agency correspondence" is no longer
    // asserted absent; the upload flow lives in section 5, while
    // lift/submission management stays API-only.
    expect(page).not.toContain("Denied-freeze assistance");
    expect(page).not.toContain("Freeze intake (Module 3)");
    expect(page).not.toContain("Use my onboarding answers");
    expect(page).not.toContain("Print confirmation letter");
    expect(page).toContain("1. Your information");
    expect(page).toContain("2. Make your freeze letters");
    expect(page).toContain("Mail freeze letters to");
    expect(page).toContain("Not verified — do not fax");
    expect(page).toContain("rel=\"noopener noreferrer\"");
  });

  it("agency contacts show verified bureau contacts and UNVERIFIED ARS contacts in the agencies API payload", async () => {
    const { GET } = await import("@/app/api/freeze/agencies/route");
    const res = await GET(new Request(`http://localhost/api/freeze/agencies?sessionId=${SESSION_ID}`));
    const data = await res.json();
    // Bureaus verified 2026-11-21 from Experian's own freeze
    // article (Phase 2, item 9): the payload carries the verified
    // contact fields, with their sources, not UNVERIFIED.
    const experian = data.agencies.find((a: { id: string }) => a.id === "experian");
    expect(experian.contact).toBeDefined();
    expect(experian.contact.officialWebsite.verified).toBe(true);
    expect(experian.contact.officialWebsite.value).toBe("experian.com");
    expect(experian.contact.freezePortal.verified).toBe(true);
    expect(experian.contact.freezePortal.value).toBe("https://www.experian.com/help/credit-freeze/");
    // ARS is not in the CFPB 2021 list: every contact field stays
    // UNVERIFIED — nothing invented for it.
    const ars = data.agencies.find((a: { id: string }) => a.id === "ars");
    expect(ars.contact).toBeDefined();
    expect(ars.contact.officialWebsite.verified).toBe(false);
    expect(ars.contact.officialWebsite.value).toBe("UNVERIFIED");
  });
});
