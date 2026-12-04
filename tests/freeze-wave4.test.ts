/**
 * Freeze fix wave 4 — spec wiring + honesty (C1–C12, B1 consent
 * row, B/F/G response-state caveat).
 *
 * Synthetic fixtures only (Jordan Lee / Springfield IL).
 *
 * - C1: letters claim only enclosures the consumer confirmed.
 * - C2: the submit checkbox is a standing authorization for a
 *   future submission step, not a claim that anything is submitted
 *   from the page.
 * - C3: the identity-theft flag opens Identity Protection Mode and
 *   surfaces the Action Plan (fraud-alert durations stated honestly).
 * - C4: an optional per-agency disclosure-request step before freezes.
 * - C5: a freeze confirmation is recorded (effective date + source
 *   + confirmation number) via /api/freeze/confirm.
 * - C6: "I mailed it" records a consumer-action submission and
 *   surfaces the Day 0–30 reminders (Day 5 → D, Day 15 → E).
 * - C7: state-law assessment keyed on residence, Alabama included —
 *   every state UNVERIFIED until verified law is recorded.
 * - C8: the §1681c-1 scan checks assessment.authorityIds directly.
 * - C9: the eligibility route refuses bare client booleans (400);
 *   a client-true boolean can never flip an outcome.
 * - C10: previous names / previous addresses on the intake.
 * - C11: no-statute letter wording asks for any published procedure
 *   or for the procedure that applies.
 * - C12: lift/remove letters (I/J) only for a FREEZE_CONFIRMED freeze.
 * - B1: the requests route requires a recorded prepare-authorized
 *   consent row before generateRequest.
 * - Item 14: B/F/G are offered only for the recorded
 *   consumer-reported response state.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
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
import {
  clearFreezeStore,
  getFreezeRequest,
  listFreezeRequests,
  listFreezeSubmissions,
} from "@/lib/freeze/store";
import { mergeFreezeProfile, recordProfileAuthorizations } from "@/lib/freeze/profile";
import { generateRequest, runEligibility, saveProfile, verifyFreeze } from "@/lib/freeze/engine";
import { assessEligibility } from "@/lib/freeze/eligibility";
import { assessStateFreezeLaw, VERIFIED_STATE_FREEZE_LAW } from "@/lib/freeze/state-law";
import { buildFreezeLetter, generateFreezeRequest as generateFreezeRequestLib, scanFreezeLetter } from "@/lib/freeze/requests";
import { POST as postRequests } from "@/app/api/freeze/requests/route";
import { POST as postEligibility } from "@/app/api/freeze/eligibility/route";
import { POST as postConfirm } from "@/app/api/freeze/confirm/route";
import { POST as postMode } from "@/app/api/freeze/mode/route";
import { GET as getDisclosures, POST as postDisclosures } from "@/app/api/freeze/disclosures/route";
import { GET as getResponseState, POST as postResponseState } from "@/app/api/freeze/response-state/route";
import { POST as postSubmit } from "@/app/api/freeze/submit/route";
import { GET as getFollowups, POST as postFollowups } from "@/app/api/freeze/followups/route";
import type { FreezeConsumerProfile, FreezeEvidence } from "@/lib/freeze/types";

const CONSUMER = "test-consumer-jordan";
const DESTINATION = "PO Box 1, Springfield, IL 62701 (consumer-verified)";

let SESSION_ID = "";

/** Minimal in-memory stand-in for Supabase (same shape as the B4 test's adapter). */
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

function jordanLeeProfile(): FreezeConsumerProfile {
  const merged = mergeFreezeProfile(undefined, {
    consumerId: CONSUMER,
    legalFirstName: "Jordan",
    legalLastName: "Lee",
    currentAddress: "123 Main St, Springfield, IL 62701",
    dateOfBirth: "1990-01-01",
    email: "jordan@example.com",
    telephone: "555-010-9999",
    stateOfResidence: "IL",
    ssnLastFour: "6789",
    prepareAuthorized: true,
    submitAuthorized: true,
    timingNoticeAcknowledged: true,
  });
  if (!merged.ok) throw new Error(`Jordan Lee profile failed to merge: ${merged.reason}`);
  return merged.profile;
}

/** Record the profile's prepare + submit authorizations in the
 *  consent ledger, the way the profile route does on save. */
function recordAuthorizations(): void {
  recordProfileAuthorizations(jordanLeeProfile());
}

async function postJson(
  route: (req: Request) => Promise<Response>,
  url: string,
  body: unknown,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await route(
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

async function getJson(
  route: (req: Request) => Promise<Response>,
  url: string,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await route(new Request(url));
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

function requestsBody(
  profile: FreezeConsumerProfile,
  assessmentId: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    sessionId: SESSION_ID,
    consumerId: CONSUMER,
    agencyId: "chexsystems",
    template: "A",
    profile,
    assessmentId,
    consumerProvidedDestination: DESTINATION,
    ...extra,
  };
}

/** One drafted template-A request for ChexSystems, via the engine. */
function draftedRequest() {
  const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
  const generated = generateRequest({
    consumerId: CONSUMER,
    agencyId: "chexsystems",
    template: "A",
    profile: jordanLeeProfile(),
    assessmentId: assessment.id,
    consumerProvidedDestination: DESTINATION,
  });
  if (!generated.ok) throw new Error(`setup generation failed: ${generated.reason}`);
  return generated.request;
}

const OFFICIAL_EVIDENCE: FreezeEvidence = {
  kind: "official_written_confirmation",
  effectiveDate: "2026-11-16",
  confirmationNumber: "CS-123456",
  agencyReferenceNumber: null,
  source: "ChexSystems written confirmation letter",
  verificationDate: "2026-11-16",
  documentId: null,
};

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

describe("C1 — letters claim only enclosures the consumer confirmed", () => {
  it("buildFreezeLetter claims exactly the confirmed documents, and no others", () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const text = buildFreezeLetter({
      template: "A",
      agencyName: "ChexSystems",
      profile: jordanLeeProfile(),
      assessment,
      destination: DESTINATION,
      date: "2026-11-19",
      confirmedEnclosures: ["Government-issued photo identification"],
    });
    expect(text).toContain("Supporting documents enclosed: Government-issued photo identification.");
    expect(text).not.toContain("Proof of current address");
  });

  it("with nothing confirmed the letter claims no enclosures, stated plainly", () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const text = buildFreezeLetter({
      template: "A",
      agencyName: "ChexSystems",
      profile: jordanLeeProfile(),
      assessment,
      destination: DESTINATION,
      date: "2026-11-19",
      confirmedEnclosures: [],
    });
    expect(text).toContain("Supporting documents enclosed: none confirmed.");
    expect(text).toContain("This letter claims no enclosed documents");
    expect(text).not.toContain("Government-issued photo identification");
    expect(text).not.toContain("Proof of current address");
  });

  it("a profile flag is not a confirmation: an FTC report on file is not claimed enclosed", () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const profile = { ...jordanLeeProfile(), ftcIdentityTheftReport: true, policeReport: true };
    const text = buildFreezeLetter({
      template: "A",
      agencyName: "ChexSystems",
      profile,
      assessment,
      destination: DESTINATION,
      date: "2026-11-19",
    });
    expect(text).not.toContain("FTC Identity Theft Report");
    expect(text).not.toContain("Police report");
    expect(text).toContain("none confirmed");
  });

  it("POST /api/freeze/requests threads the confirmed set into the stored letter", async () => {
    recordAuthorizations();
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const { status, data } = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(jordanLeeProfile(), assessment.id, {
        confirmedEnclosures: ["Proof of current address"],
      }),
    );
    expect(status).toBe(200);
    const request = data.request as { letterText: string; confirmedEnclosures: string[] };
    expect(request.letterText).toContain("Supporting documents enclosed: Proof of current address.");
    expect(request.confirmedEnclosures).toEqual(["Proof of current address"]);
  });
});

describe("C7 — state-law assessment, including Alabama", () => {
  it("the verified state-law registry holds Alabama (Ala. Code § 8-35-2)", () => {
    expect(Object.keys(VERIFIED_STATE_FREEZE_LAW)).toEqual(["AL"]);
  });

  it("Alabama returns a VERIFIED result with the statute and its official source", () => {
    const result = assessStateFreezeLaw("AL");
    expect(result.state).toBe("AL");
    expect(result.result).toBe("VERIFIED");
    expect(result.statute).toBe("Ala. Code § 8-35-2");
    expect(result.source).toContain("law.justia.com/codes/alabama/2022/title-8/chapter-35/section-8-35-2/");
    expect(result.verifiedOn).toBe("2026-11-21");
  });

  it("every other state is UNVERIFIED too, and the assessment carries the result", () => {
    for (const state of ["IL", "CA", "TX", "NY"]) {
      expect(assessStateFreezeLaw(state).result).toBe("UNVERIFIED");
    }
    const assessment = assessEligibility({
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      stateOfResidence: "AL",
    });
    expect(assessment.stateLaw?.state).toBe("AL");
    expect(assessment.stateLaw?.result).toBe("VERIFIED");
    expect(assessment.outcome).toBe("ADDITIONAL LEGAL REVIEW REQUIRED");
  });
});

describe("C8 — the §1681c-1 scan checks the assessment's authorities directly", () => {
  it("fires on a specialty agency whose authorities include fcra-1681c-1, whatever the prose says", () => {
    const problems = scanFreezeLetter("Dear ChexSystems: please place a freeze.", {
      authorityIds: ["fcra-1681c-1"],
      agencyKind: "specialty",
    });
    expect(problems).toContain("§ 1681c-1 cited in a demand to a specialty agency.");
  });

  it("does not fire for a bureau, or for a specialty agency without that authority", () => {
    expect(
      scanFreezeLetter("Dear Equifax: please place a freeze.", {
        authorityIds: ["fcra-1681c-1"],
        agencyKind: "bureau",
      }),
    ).toEqual([]);
    expect(
      scanFreezeLetter("Dear ChexSystems: please place a freeze.", {
        authorityIds: [],
        agencyKind: "specialty",
      }),
    ).toEqual([]);
  });

  it("generateFreezeRequest refuses a specialty-agency letter carrying fcra-1681c-1", () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    // A forged assessment object carrying fcra-1681c-1 for a
    // specialty agency: the direct authority check fires even
    // though the prose contains neither "specialty" nor "demand".
    const forged = { ...assessment, authorityIds: ["fcra-1681c-1"] };
    const result = generateRequest({
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      template: "A",
      profile: jordanLeeProfile(),
      assessmentId: assessment.id,
      consumerProvidedDestination: DESTINATION,
    });
    expect(result.ok).toBe(true);
    const blocked = generateFreezeRequestLib({
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      template: "A",
      profile: jordanLeeProfile(),
      assessment: forged,
      consumerProvidedDestination: DESTINATION,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.reason).toMatch(/1681c-1/);
  });
});

describe("C9 — eligibility accepts only server-recorded verification", () => {
  it("POST /api/freeze/eligibility refuses bare client booleans with a 400", async () => {
    for (const flags of [
      { voluntaryProcedureVerified: true },
      { procedureVerifiedFromOfficialSource: true },
      { coveredCraVerified: false },
      { coveredCraVerified: true },
    ]) {
      const { status, data } = await postJson(postEligibility, "http://localhost/api/freeze/eligibility", {
        sessionId: SESSION_ID,
        consumerId: CONSUMER,
        agencyId: "chexsystems",
        ...flags,
      });
      expect(status).toBe(400);
      expect(String(data.error)).toMatch(/server-side only/i);
    }
  });

  it("a client-true boolean can never flip an outcome at the engine level either", () => {
    // ARS is the no-verified-procedure example now (ChexSystems'
    // procedure was verified 2026-11-21): a bare client assertion
    // still cannot flip it.
    const assessment = assessEligibility({
      consumerId: CONSUMER,
      agencyId: "ars",
      voluntaryProcedureVerified: true,
    });
    expect(assessment.outcome).toBe("NO VERIFIED FREEZE PROCEDURE");
    const notCovered = assessEligibility({
      consumerId: CONSUMER,
      agencyId: "ars",
      coveredCraVerified: false,
    });
    expect(notCovered.outcome).toBe("NO VERIFIED FREEZE PROCEDURE");
  });

  it("with a recorded source the server-recorded flag does flip the outcome", () => {
    const assessment = assessEligibility({
      consumerId: CONSUMER,
      agencyId: "ars",
      voluntaryProcedureVerified: true,
      verificationSource: "ARS consumer site, verified 2026-11-21",
    });
    expect(assessment.outcome).toBe("VOLUNTARY RESTRICTION AVAILABLE");
  });

  it("a plain eligibility call still assesses NO VERIFIED FREEZE PROCEDURE", async () => {
    const { status, data } = await postJson(postEligibility, "http://localhost/api/freeze/eligibility", {
      sessionId: SESSION_ID,
      consumerId: CONSUMER,
      agencyId: "ars",
      stateOfResidence: "IL",
    });
    expect(status).toBe(200);
    const assessment = data.assessment as { outcome: string; stateLaw: { state: string; result: string } };
    expect(assessment.outcome).toBe("NO VERIFIED FREEZE PROCEDURE");
    expect(assessment.stateLaw.state).toBe("IL");
    expect(assessment.stateLaw.result).toBe("UNVERIFIED");
  });
});

describe("C11 — no-statute letter wording", () => {
  it("asks for any published procedure, or for the procedure that applies", () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const text = buildFreezeLetter({
      template: "A",
      agencyName: "ChexSystems",
      profile: jordanLeeProfile(),
      assessment,
      destination: DESTINATION,
      date: "2026-11-19",
    });
    expect(text).toContain("apply any freeze procedure you publish, or tell me what procedure applies");
    expect(text).not.toContain("apply its own published freeze procedure");
  });
});

describe("B1 — the requests route requires a recorded prepare-authorized consent row", () => {
  it("POST /api/freeze/requests is 403 without a recorded consent row", async () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const { status, data } = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(jordanLeeProfile(), assessment.id),
    );
    expect(status).toBe(403);
    expect(String(data.error)).toMatch(/No recorded authorization to prepare freeze correspondence/i);
    expect(listFreezeRequests()).toEqual([]);
  });

  it("POST /api/freeze/requests succeeds once the prepare authorization is recorded", async () => {
    recordAuthorizations();
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const { status, data } = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(jordanLeeProfile(), assessment.id),
    );
    expect(status).toBe(200);
    expect((data.request as { id: string }).id).toMatch(/^freq-/);
  });

  it("a profile flag alone is not a consent row: prepareAuthorized true with no ledger record is still 403", async () => {
    // recordProfileAuthorizations is deliberately NOT called here.
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const profile = { ...jordanLeeProfile(), prepareAuthorized: true };
    const { status } = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(profile, assessment.id),
    );
    expect(status).toBe(403);
  });
});

describe("C12 — lift/remove letters are gated on a confirmed freeze", () => {
  it("POST /api/freeze/requests refuses template I with no FREEZE_CONFIRMED record", async () => {
    recordAuthorizations();
    const request = draftedRequest();
    expect(request.status).toBe("REQUEST_DRAFTED");
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const { status, data } = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(jordanLeeProfile(), assessment.id, { template: "I" }),
    );
    expect(status).toBe(422);
    expect(String(data.error)).toMatch(/No confirmed freeze is recorded/i);
  });

  it("template I generates once the freeze is confirmed", async () => {
    recordAuthorizations();
    const request = draftedRequest();
    const confirmed = verifyFreeze({
      requestId: request.id,
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      evidence: OFFICIAL_EVIDENCE,
    });
    expect(confirmed.confirmed).toBe(true);
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const { status, data } = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(jordanLeeProfile(), assessment.id, { template: "J" }),
    );
    expect(status).toBe(200);
    expect((data.request as { template: string }).template).toBe("J");
  });
});

describe("Item 14 — B/F/G only for the recorded consumer-reported response state", () => {
  it("POST /api/freeze/requests refuses template F with no recorded response state", async () => {
    recordAuthorizations();
    draftedRequest();
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const { status, data } = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(jordanLeeProfile(), assessment.id, { template: "F" }),
    );
    expect(status).toBe(422);
    expect(String(data.error)).toMatch(/No agency response matching this reply letter/i);
  });

  it("recording the response state unlocks exactly the matching template", async () => {
    recordAuthorizations();
    draftedRequest();
    const recorded = await postJson(postResponseState, "http://localhost/api/freeze/response-state", {
      sessionId: SESSION_ID,
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      state: "denied",
    });
    expect(recorded.status).toBe(200);
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const denied = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(jordanLeeProfile(), assessment.id, { template: "F" }),
    );
    expect(denied.status).toBe(200);
    const wrong = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(jordanLeeProfile(), assessment.id, { template: "B" }),
    );
    expect(wrong.status).toBe(422);
  });

  it("GET /api/freeze/response-state lists the recorded reports", async () => {
    await postJson(postResponseState, "http://localhost/api/freeze/response-state", {
      sessionId: SESSION_ID,
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      state: "confirmation-number-issued",
      detail: "The agency gave confirmation number CS-999 by phone.",
    });
    const { status, data } = await getJson(
      getResponseState,
      `http://localhost/api/freeze/response-state?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`,
    );
    expect(status).toBe(200);
    const responses = data.responses as { agencyId: string; state: string; sourceLabel: string }[];
    expect(responses).toHaveLength(1);
    expect(responses[0].state).toBe("confirmation-number-issued");
    expect(responses[0].sourceLabel).toBe("CONSUMER-PROVIDED_INFORMATION");
  });
});

describe("C3 — the identity-theft flag opens Identity Protection Mode", () => {
  it("POST /api/freeze/mode opens the mode with the Action Plan and honest fraud-alert durations", async () => {
    const { status, data } = await postJson(postMode, "http://localhost/api/freeze/mode", {
      sessionId: SESSION_ID,
      consumerId: CONSUMER,
      identityTheft: true,
      profile: { ...jordanLeeProfile(), identityTheftOccurred: true, ftcIdentityTheftReport: true },
    });
    expect(status).toBe(200);
    const mode = data.mode as { actionPlan: { step: string }[]; blockRequestEligible: boolean };
    expect(mode).toBeTruthy();
    expect(mode.blockRequestEligible).toBe(false);
    const steps = mode.actionPlan.map((s) => s.step).join(" ");
    expect(steps).toMatch(/initial fraud alert \(1 year\)/i);
    expect(steps).toMatch(/extended fraud alert \(7 years\)/i);
  });
});

describe("C4 — disclosure requests before freezes", () => {
  it("POST records a disclosure request and GET lists it", async () => {
    const { status, data } = await postJson(postDisclosures, "http://localhost/api/freeze/disclosures", {
      action: "request",
      sessionId: SESSION_ID,
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      deliveryMethod: "mail",
    });
    expect(status).toBe(200);
    expect((data.disclosure as { agencyId: string; status: string }).agencyId).toBe("chexsystems");
    const listed = await getJson(
      getDisclosures,
      `http://localhost/api/freeze/disclosures?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`,
    );
    expect(listed.status).toBe(200);
    expect((listed.data.disclosures as { id: string }[])).toHaveLength(1);
  });
});

describe("C5 — recording a freeze confirmation from the page's route", () => {
  it("POST /api/freeze/confirm with effective date + source + number confirms the freeze", async () => {
    const request = draftedRequest();
    const { status, data } = await postJson(postConfirm, "http://localhost/api/freeze/confirm", {
      sessionId: SESSION_ID,
      requestId: request.id,
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      evidence: OFFICIAL_EVIDENCE,
    });
    expect(status).toBe(200);
    expect(data.confirmed).toBe(true);
    expect(getFreezeRequest(request.id)?.status).toBe("FREEZE_CONFIRMED");
  });

  it("a mailing receipt still cannot confirm, even with a date and source", async () => {
    const request = draftedRequest();
    const { status, data } = await postJson(postConfirm, "http://localhost/api/freeze/confirm", {
      sessionId: SESSION_ID,
      requestId: request.id,
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      evidence: {
        kind: "mailing_receipt",
        effectiveDate: "2026-11-16",
        confirmationNumber: "9400111111111111111111",
        agencyReferenceNumber: null,
        source: "USPS certified mail receipt",
        verificationDate: "2026-11-16",
        documentId: null,
      },
    });
    expect(status).toBe(422);
    expect(String(data.reason)).toMatch(/mailing receipt/i);
    expect(getFreezeRequest(request.id)?.status).toBe("REQUEST_DRAFTED");
  });
});

describe("C6 — mailing a printed letter records a consumer-action submission and surfaces reminders", () => {
  it("without a standing submit authorization the mailing is refused", async () => {
    const request = draftedRequest();
    const { status, data } = await postJson(postSubmit, "http://localhost/api/freeze/submit", {
      sessionId: SESSION_ID,
      requestId: request.id,
      consumerId: CONSUMER,
      channel: "consumer-action",
      authorizations: [],
    });
    expect(status).toBe(422);
    expect(String(data.error)).toMatch(/No matching authorization row/i);
    // The approval step moves the request before the refused
    // submission — pre-existing engine order — but no submission
    // is recorded and the request is never SUBMITTED.
    expect(getFreezeRequest(request.id)?.status).toBe("AWAITING_CONSUMER_APPROVAL");
    expect(listFreezeSubmissions()).toEqual([]);
  });

  it("with the standing authorization, mailing records the submission and builds the Day 0–30 schedule", async () => {
    recordAuthorizations();
    const request = draftedRequest();
    const { status, data } = await postJson(postSubmit, "http://localhost/api/freeze/submit", {
      sessionId: SESSION_ID,
      requestId: request.id,
      consumerId: CONSUMER,
      channel: "consumer-action",
      authorizations: [],
    });
    expect(status).toBe(200);
    expect((data.submission as { channel: string }).channel).toBe("consumer-action");
    expect(getFreezeRequest(request.id)?.status).toBe("SUBMITTED");
    const followups = await getJson(
      getFollowups,
      `http://localhost/api/freeze/followups?requestId=${request.id}&sessionId=${SESSION_ID}`,
    );
    expect(followups.status).toBe(200);
    const days = (followups.data.followups as { day: number }[]).map((f) => f.day);
    expect(days).toEqual([0, 1, 5, 10, 15, 30]);
  });

  it("completing the Day 5 reminder with no response generates the template D letter", async () => {
    recordAuthorizations();
    // The follow-up completion needs the stored profile (it
    // generates the follow-up letter from it), so save it first.
    saveProfile(jordanLeeProfile());
    const request = draftedRequest();
    await postJson(postSubmit, "http://localhost/api/freeze/submit", {
      sessionId: SESSION_ID,
      requestId: request.id,
      consumerId: CONSUMER,
      channel: "consumer-action",
      authorizations: [],
    });
    const followups = await getJson(
      getFollowups,
      `http://localhost/api/freeze/followups?requestId=${request.id}&sessionId=${SESSION_ID}`,
    );
    const day5 = (followups.data.followups as { id: string; day: number }[]).find((f) => f.day === 5);
    if (!day5) throw new Error("Day 5 follow-up was not built");
    const { status, data } = await postJson(postFollowups, "http://localhost/api/freeze/followups", {
      sessionId: SESSION_ID,
      followupId: day5.id,
      action: "complete",
      state: "no-response",
    });
    expect(status).toBe(200);
    const correspondence = data.correspondence as { template: string } | null;
    expect(correspondence?.template).toBe("D");
    expect((data.followup as { done: boolean }).done).toBe(true);
  });
});

describe("C2 / C10 / page wiring — the Freeze Center shows the new steps", () => {
  const page = readFileSync("app/freeze/page.tsx", "utf8");

  it("C2: the submit checkbox is a standing authorization for a future step, not a submission", () => {
    expect(page).toContain("standing authorization only");
    expect(page).toContain("nothing is submitted from this page");
    expect(page).not.toContain("I authorize submitting freeze requests for me\n");
  });

  it("C10: previous names and previous addresses are optional intake inputs", () => {
    expect(page).toContain("Previous names (optional, separated by commas)");
    expect(page).toContain("Previous addresses (optional, separated by commas)");
    expect(page).toContain("previousNames");
    expect(page).toContain("previousAddresses");
  });

  it("C1: the checklist is shown and only confirmed documents are sent with a letter", () => {
    expect(page).toContain("Documents to enclose with your letters");
    expect(page).toContain("confirmedEnclosures");
    expect(page).toContain("/api/freeze/deliverables");
  });

  it("C3: the Action Plan is surfaced with honest fraud-alert durations", () => {
    expect(page).toContain("Identity Protection Action Plan");
    expect(page).toContain("An initial fraud alert lasts 1 year");
    expect(page).toContain("extended fraud alert lasts 7 years");
    expect(page).toContain("/api/freeze/mode");
  });

  it("C4 (2026-11-22): the disclosure request is inside each freeze letter — no separate section", () => {
    expect(page).not.toContain("Before you freeze: request your disclosures (optional)");
    expect(page).toContain("Also requests your consumer disclosure");
    expect(page).toContain("/api/freeze/disclosures");
  });

  it("C5: the confirmation-recording step is on each drafted letter", () => {
    expect(page).toContain("Record the freeze confirmation");
    expect(page).toContain("Record confirmation");
    expect(page).toContain("/api/freeze/confirm");
  });

  it("C6: mailing a letter and its reminders are on the page", () => {
    expect(page).toContain("I mailed this letter");
    expect(page).toContain("Reminders after mailing");
    expect(page).toContain("Template D (Failure to Acknowledge Request)");
    expect(page).toContain("Template E (Delayed Processing Follow-Up)");
    expect(page).toContain("/api/freeze/submit");
    expect(page).toContain("/api/freeze/followups");
  });

  it("C12: lift/remove letters are labelled as meaningful only for a placed and confirmed freeze", () => {
    expect(page).toContain("Lift and removal letters are meaningful only if the freeze was placed and");
    expect(page).toContain("confirmed — no confirmation is recorded for this agency yet");
    expect(page).toContain("confirmedAgencies");
  });

  it("Item 14: the reply flow records what the agency said before offering the reply letter", () => {
    expect(page).toContain("Record what the agency said");
    expect(page).toContain("/api/freeze/response-state");
    expect(page).toContain("Recorded: ");
  });
});

describe("disclosure request inside the freeze letter (2026-11-22)", () => {
  it("template A asks for the § 1681g(a) disclosure and keeps the freeze separate", async () => {
    const { buildFreezeLetter, DISCLOSURE_REQUEST_PARAGRAPH } = await import("@/lib/freeze/requests");
    const letter = buildFreezeLetter({
      template: "A",
      agencyName: "Innovis",
      profile: { consumerId: "c", legalFirstName: "Jordan", legalLastName: "Lee", previousNames: [], currentAddress: "100 Test Way, Testville, AL 36000", previousAddresses: [], dateOfBirth: "1980-01-01", email: "j@example.com", telephone: "2055550100", stateOfResidence: "AL", ssnLastFour: "1234" } as never,
      assessment: { authorityIds: [] } as never,
      destination: "Innovis Consumer Assistance, P.O. Box 530088, Atlanta, GA 30353-0088",
      date: "2026-11-22",
    });
    expect(letter).toContain(DISCLOSURE_REQUEST_PARAGRAPH);
    expect(letter).toContain("15 U.S.C. § 1681g(a)");
    expect(letter).toMatch(/please place the freeze whether or not you hold a file/);
  });
});
