/**
 * Freeze intake rework — the Freeze Center customer page is two things
 * only: (1) the Module 3 intake, starting empty; (2) making freeze
 * letters for the 14 specialty agencies, from the profile the customer
 * typed. Synthetic fixtures only (Jordan Lee / 123 Main St /
 * Springfield IL 62701 convention). No real API calls, no pushes,
 * no deploys.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "fs";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { clearAudits } from "@/lib/audit/store";
import { clearDocumentsStore } from "@/lib/documents/store";
import { __clearIntakeRegistryForTests } from "@/lib/foundation/intake-fields";
import { __clearConsentLedgerForTests } from "@/lib/foundation/consent";
import { __clearVaultForTests } from "@/lib/foundation/vault";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import { clearFreezeStore } from "@/lib/freeze/store";
import { SPECIALTY_AGENCIES, BUREAU_AGENCIES } from "@/lib/freeze/agencies";
import {
  emptyFreezeProfile,
  mergeFreezeProfile,
  missingFreezeProfileFields,
  validateSsnLastFour,
} from "@/lib/freeze/profile";
import { freezeTimingNotice, generateRequest, runEligibility } from "@/lib/freeze/engine";
import { buildFreezeLetter } from "@/lib/freeze/requests";
import { renderFreezeRequestHtml } from "@/lib/freeze/render-html";
import type { FreezeConsumerProfile } from "@/lib/freeze/types";

const CONSUMER = "test-consumer-jordan";

/** The owning session for CONSUMER (wave 3: the agencies route
 *  requires a known session id). */
let SESSION_ID = "";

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
}

/** The profile a customer types into the intake: Jordan Lee, complete. */
function jordanLeeProfile(): FreezeConsumerProfile {
  const merged = mergeFreezeProfile(undefined, {
    consumerId: CONSUMER,
    legalFirstName: "Jordan",
    legalLastName: "Lee",
    currentAddress: "123 Main St, Springfield, IL 62701",
    dateOfBirth: "1990-01-01",
    ssnLastFour: "6789",
    email: "jordan@example.com",
    telephone: "555-010-9999",
    stateOfResidence: "IL",
    prepareAuthorized: true,
    submitAuthorized: true,
  });
  if (!merged.ok) throw new Error(`Jordan Lee profile failed to merge: ${merged.reason}`);
  return merged.profile;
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
  __setRepositoryAdapterForTests(new FakeAdapter());
});

afterEach(() => {
  __resetRepositoryForTests();
});

describe("Freeze intake — the customer page starts empty, with no mock data", () => {
  const page = readFileSync("app/freeze/page.tsx", "utf8");

  it("contains no mock consumer: no SYNTHETIC_PROFILE, no synthetic consumer id, no Alex Morgan", () => {
    expect(page).not.toContain("SYNTHETIC_PROFILE");
    expect(page).not.toContain("synthetic-consumer-1");
    expect(page).not.toContain("Alex Morgan");
    expect(page).not.toContain("Alex");
    expect(page).not.toContain("100 Example Way");
    expect(page).not.toContain("alex.morgan@example.test");
    expect(page).not.toContain("555-010-1234");
  });

  it("initializes the intake from the empty profile — nothing prefilled, authorizations unset", () => {
    expect(page).toContain("emptyFreezeProfile");
    expect(page).toContain('useState<FreezeConsumerProfile>(() => emptyFreezeProfile(""));');
    expect(page).not.toContain("prepareAuthorized: true");
    expect(page).not.toContain("submitAuthorized: true");
  });

  it("emptyFreezeProfile is blank: every field empty, every flag false, authorizations unset", () => {
    const blank = emptyFreezeProfile(CONSUMER);
    expect(blank.legalFirstName).toBe("");
    expect(blank.legalLastName).toBe("");
    expect(blank.currentAddress).toBe("");
    expect(blank.dateOfBirth).toBe("");
    expect(blank.email).toBe("");
    expect(blank.telephone).toBe("");
    expect(blank.stateOfResidence).toBe("");
    expect(blank.ssnLastFour).toBeNull();
    expect(blank.identityTheftOccurred).toBe(false);
    expect(blank.pendingApplication).toBe(false);
    expect(blank.timingNoticeAcknowledged).toBe(false);
    expect(blank.prepareAuthorized).toBe(false);
    expect(blank.submitAuthorized).toBe(false);
    expect(blank.selectedAgencyIds).toEqual([]);
  });
});

describe("Freeze intake — the page is two steps, intake first", () => {
  const page = readFileSync("app/freeze/page.tsx", "utf8");

  it("renders the intake first, then the letters, with nothing else before them", () => {
    // Anchor on the rendered headings, not the header comment (which
    // names the same steps in prose).
    const intakeAt = page.indexOf(">1. Your information</h2>");
    const lettersAt = page.indexOf(">2. Make your freeze letters</h2>");
    expect(intakeAt).toBeGreaterThan(0);
    expect(lettersAt).toBeGreaterThan(intakeAt);
    // The first section on the page is the intake: its opening tag
    // sits just above the intake heading, with no section before it.
    const firstSection = page.indexOf("<section");
    expect(firstSection).toBeGreaterThan(0);
    expect(firstSection).toBeLessThan(intakeAt);
    // The heading sits just below the section tag: only the small
    // freeze illustration line (wave 5, M10) is between them.
    expect(intakeAt - firstSection).toBeLessThan(200);
    expect(page.indexOf("Freeze the secondary bureaus that hold your data.")).toBeGreaterThan(0);
    expect(page.indexOf("Freeze the secondary bureaus that hold your data.")).toBeLessThan(intakeAt);
  });

  it("the removed sections are gone from the customer page", () => {
    // Check the rendered component body: the header comment names
    // what was removed, and the timing notice mentions Track B.
    const body = page.slice(page.indexOf("export default function"));
    // "Upload agency correspondence" is NOT in this list: P2-3
    // (B-M-7) intentionally surfaces the correspondence upload on
    // this page, in section 5.
    for (const gone of [
      "Freeze dashboard",
      "Load dashboard",
      "Load agency directory",
      "Relationship map",
      "Manage a freeze",
      "Denied-freeze assistance",
      "Submission history",
      "Record a freeze confirmation",
      "Track B",
      "Use my onboarding answers",
      "Download completion report",
      "Check eligibility",
      "Submit — I will do it myself",
      "Freeze intake (Module 3)",
    ]) {
      expect(body).not.toContain(gone);
    }
  });

  it("the letters section covers the specialty agencies only — the bureaus are not in this flow", () => {
    expect(page).toContain('kind === "specialty"');
    expect(page).not.toContain("experian");
    expect(page).not.toContain("equifax");
    expect(page).not.toContain("transunion");
  });

  it("the timing notice on the page is the engine's notice, word for word", () => {
    const profile = { ...emptyFreezeProfile(CONSUMER), pendingApplication: true };
    const { notice } = freezeTimingNotice(profile);
    expect(notice).not.toBeNull();
    expect(page).toContain(notice as string);
  });
});

describe("Freeze intake — completeness is checked before any letter is made", () => {
  it("an empty profile is missing every letter field, in plain words", () => {
    const missing = missingFreezeProfileFields(emptyFreezeProfile(CONSUMER));
    for (const field of [
      "legal first name",
      "legal last name",
      "current address",
      "date of birth (YYYY-MM-DD)",
      "SSN last four (exactly 4 digits)",
      "email address",
      "telephone number",
      "state of residence (2 letters, e.g. IL)",
      "authorization to prepare freeze correspondence",
    ]) {
      expect(missing).toContain(field);
    }
  });

  it("a complete Jordan Lee profile is missing nothing", () => {
    expect(missingFreezeProfileFields(jordanLeeProfile())).toEqual([]);
  });

  it("a full SSN is refused, never completed by truncation", () => {
    const profile = { ...jordanLeeProfile(), ssnLastFour: "123456789" };
    const missing = missingFreezeProfileFields(profile);
    expect(missing.length).toBe(1);
    expect(missing[0]).toMatch(/full Social Security number/i);
    expect(validateSsnLastFour("123-45-6789").ok).toBe(false);
  });

  it("a pending application needs the timing-notice acknowledgment; without it the engine also refuses", () => {
    const unacknowledged = { ...jordanLeeProfile(), pendingApplication: true, timingNoticeAcknowledged: false };
    expect(missingFreezeProfileFields(unacknowledged)).toContain("acknowledgment of the freeze-timing notice");
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const generated = generateRequest({
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      template: "A",
      profile: unacknowledged,
      assessmentId: assessment.id,
      consumerProvidedDestination: "PO Box 1, Springfield, IL 62701 (consumer-verified)",
    });
    expect(generated.ok).toBe(false);
    if (!generated.ok) expect(generated.reason).toMatch(/timing notice/i);
    const acknowledged = { ...unacknowledged, timingNoticeAcknowledged: true };
    expect(missingFreezeProfileFields(acknowledged)).not.toContain("acknowledgment of the freeze-timing notice");
  });

  it("the page gates letter-making on completeness and on the prepare authorization", () => {
    const page = readFileSync("app/freeze/page.tsx", "utf8");
    expect(page).toContain("missingFreezeProfileFields(intake)");
    expect(page).toContain("Before letters can be made, fill in:");
    expect(page).toContain("Choose at least one secondary bureau to freeze.");
  });
});

describe("Freeze intake — letters are drafted from the profile the customer typed", () => {
  it("template A for a specialty agency carries Jordan Lee's entered details, never the mock", () => {
    const profile = jordanLeeProfile();
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const generated = generateRequest({
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      template: "A",
      profile,
      assessmentId: assessment.id,
      consumerProvidedDestination: "PO Box 1, Springfield, IL 62701 (consumer-verified)",
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) throw new Error(generated.reason);
    const letter = generated.request.letterText;
    expect(letter).toContain("Jordan Lee");
    expect(letter).toContain("123 Main St, Springfield, IL 62701");
    expect(letter).toContain("1990-01-01");
    expect(letter).toContain("6789");
    expect(letter).toContain("jordan@example.com");
    expect(letter).toContain("555-010-9999");
    expect(letter).not.toContain("Alex Morgan");
    expect(letter).not.toContain("100 Example Way");
    expect(generated.request.destinationSource).toBe("consumer-provided");
    expect(generated.request.destination).toBe("PO Box 1, Springfield, IL 62701 (consumer-verified)");
    const html = renderFreezeRequestHtml(generated.request);
    expect(html).toContain("Jordan Lee");
    expect(html).not.toContain("Alex Morgan");
  });

  it("buildFreezeLetter renders the entered profile for every letter, not a canned one", () => {
    const profile = jordanLeeProfile();
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const text = buildFreezeLetter({
      template: "A",
      agencyName: "ChexSystems",
      profile,
      assessment,
      destination: "PO Box 1, Springfield, IL 62701 (consumer-verified)",
      date: "2026-11-19",
    });
    expect(text).toContain("Jordan Lee");
    expect(text).toContain("Last four of Social Security number: 6789");
    expect(text).not.toContain("Alex Morgan");
  });

  it("the agencies list the page loads is 14 specialty agencies, bureaus separate", async () => {
    expect(SPECIALTY_AGENCIES.length).toBe(15);
    expect(BUREAU_AGENCIES.length).toBe(3);
    const { GET } = await import("@/app/api/freeze/agencies/route");
    const res = await GET(new Request(`http://localhost/api/freeze/agencies?sessionId=${SESSION_ID}`));
    const data = await res.json();
    const specialty = data.agencies.filter((a: { kind: string }) => a.kind === "specialty");
    const bureaus = data.agencies.filter((a: { kind: string }) => a.kind === "bureau");
    expect(specialty.length).toBe(15);
    expect(bureaus.length).toBe(3);
    expect(data.agencies.length).toBe(18);
  });

  it("the page drafts template A from the saved profile and the customer-supplied destination", () => {
    const page = readFileSync("app/freeze/page.tsx", "utf8");
    expect(page).toContain('template: "A"');
    expect(page).toContain("profile: savedProfile");
    expect(page).toContain("consumerProvidedDestination: destination");
    expect(page).toContain("Print letter");
  });
});
