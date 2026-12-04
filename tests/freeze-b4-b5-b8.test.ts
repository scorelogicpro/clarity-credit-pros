/**
 * Freeze audit wave 1 — B4 (full SSN via the direct API path),
 * B5 (confirm flips any request), B8 (re-running letter
 * generation wipes drafted letters).
 *
 * Synthetic fixtures only (Jordan Lee / Springfield IL). The
 * SSN-shaped values below are dummy inputs the task requires the
 * tests to send ("123456789", "123-45-6789", "12345") — they are
 * never real SSNs, and every test asserts they are refused,
 * never persisted, and never printed.
 *
 * B8 note: the wipe is client-side only — app/freeze/page.tsx
 * `setDrafted(made)` replaces the drafted list (the page fix
 * belongs to the parallel wave; this file does not touch the
 * page). The tests here prove the server side never wipes: a
 * second generation for a new agency adds a request, it never
 * removes an earlier one — and a re-run for the same agency and
 * template refreshes that request in place under the SAME
 * reference (freeze fix follow-up: the reference used to
 * increment on every re-run, so a printed letter's reference
 * stopped matching the page).
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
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
  listFreezeConfirmations,
  listFreezeRequests,
} from "@/lib/freeze/store";
import { mergeFreezeProfile, recordProfileAuthorizations } from "@/lib/freeze/profile";
import { generateRequest, runEligibility, verifyFreeze } from "@/lib/freeze/engine";
import { buildFreezeLetter, scanFreezeLetter } from "@/lib/freeze/requests";
import { POST as postRequests } from "@/app/api/freeze/requests/route";
import { POST as postConfirm } from "@/app/api/freeze/confirm/route";
import type { FreezeConsumerProfile, FreezeEvidence } from "@/lib/freeze/types";

const CONSUMER = "test-consumer-jordan";
const OTHER_CONSUMER = "test-consumer-other";
const DESTINATION = "PO Box 1, Springfield, IL 62701 (consumer-verified)";

/** Owning sessions (wave 3): every freeze route requires the
 *  owning session id — the B4 route tests carry the owner's, and
 *  the B5 mismatch test carries the other consumer's, so the
 *  route-level ownership refusal is still the one under test. */
let SESSION_ID = "";
let OTHER_SESSION_ID = "";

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

function requestsBody(profile: FreezeConsumerProfile, assessmentId: string): Record<string, unknown> {
  return {
    sessionId: SESSION_ID,
    consumerId: CONSUMER,
    agencyId: "chexsystems",
    template: "A",
    profile,
    assessmentId,
    consumerProvidedDestination: DESTINATION,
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
  OTHER_SESSION_ID = createSession(OTHER_CONSUMER).id;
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

describe("B4 — a full SSN in the caller profile is refused, never printed, never persisted", () => {
  it("POST /api/freeze/requests refuses a nine-digit SSN with a plain-words 400", async () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const bad = { ...jordanLeeProfile(), ssnLastFour: "123456789" };
    const { status, data } = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(bad, assessment.id),
    );
    expect(status).toBe(400);
    expect(String(data.error)).toMatch(/full Social Security number/i);
    expect(listFreezeRequests()).toEqual([]);
    expect(JSON.stringify(data)).not.toContain("123456789");
  });

  it("POST /api/freeze/requests refuses a dashed SSN with a plain-words 400", async () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const bad = { ...jordanLeeProfile(), ssnLastFour: "123-45-6789" };
    const { status, data } = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(bad, assessment.id),
    );
    expect(status).toBe(400);
    expect(String(data.error)).toMatch(/full Social Security number/i);
    expect(listFreezeRequests()).toEqual([]);
    expect(JSON.stringify(data)).not.toContain("123-45-6789");
  });

  it("POST /api/freeze/requests refuses a five-digit SSN value with a 400", async () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const bad = { ...jordanLeeProfile(), ssnLastFour: "12345" };
    const { status, data } = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(bad, assessment.id),
    );
    expect(status).toBe(400);
    expect(String(data.error)).toMatch(/four digits/i);
    expect(listFreezeRequests()).toEqual([]);
    expect(JSON.stringify(data)).not.toContain("12345");
  });

  it("POST /api/freeze/requests refuses a malformed date of birth with a 400", async () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const bad = { ...jordanLeeProfile(), dateOfBirth: "01/01/1990" };
    const { status, data } = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(bad, assessment.id),
    );
    expect(status).toBe(400);
    expect(String(data.error)).toMatch(/YYYY-MM-DD/);
    expect(listFreezeRequests()).toEqual([]);
  });

  it("generateRequest (defense-in-depth) refuses a full SSN before any letter is built or saved", () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    for (const ssn of ["123456789", "123-45-6789"]) {
      const bad = { ...jordanLeeProfile(), ssnLastFour: ssn };
      const result = generateRequest({
        consumerId: CONSUMER,
        agencyId: "chexsystems",
        template: "A",
        profile: bad,
        assessmentId: assessment.id,
        consumerProvidedDestination: DESTINATION,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toMatch(/full Social Security number/i);
    }
    expect(listFreezeRequests()).toEqual([]);
  });

  it("scanFreezeLetter flags a full SSN in letter text, dashed or nine-digit", () => {
    expect(scanFreezeLetter("Last four of Social Security number: 123-45-6789")).not.toEqual([]);
    expect(scanFreezeLetter("Last four of Social Security number: 123456789")).not.toEqual([]);
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const clean = buildFreezeLetter({
      template: "A",
      agencyName: "ChexSystems",
      profile: jordanLeeProfile(),
      assessment,
      destination: DESTINATION,
      date: "2026-11-19",
    });
    expect(scanFreezeLetter(clean)).toEqual([]);
  });

  it("buildFreezeLetter never prints a full SSN — a malformed value falls back to the bracketed line", () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const bad = { ...jordanLeeProfile(), ssnLastFour: "123456789" };
    const text = buildFreezeLetter({
      template: "A",
      agencyName: "ChexSystems",
      profile: bad,
      assessment,
      destination: DESTINATION,
      date: "2026-11-19",
    });
    expect(text).not.toContain("123456789");
    expect(text).toContain("[last four only — full number never printed]");
  });

  it("the intake path is unchanged: a valid last-four profile still generates, and no last-four still generates", async () => {
    // Wave 4 (B1): the requests route now requires a recorded
    // prepare-authorized consent row — the profile route records
    // it from the same profile the page saves before generating.
    recordProfileAuthorizations(jordanLeeProfile());
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const { status, data } = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(jordanLeeProfile(), assessment.id),
    );
    expect(status).toBe(200);
    const request = data.request as { letterText: string };
    expect(request.letterText).toContain("Jordan Lee");
    expect(request.letterText).toContain("Last four of Social Security number: 6789");
    expect(request.letterText).not.toContain("Alex Morgan");

    const noSsn = { ...jordanLeeProfile(), ssnLastFour: null };
    const second = await postJson(
      postRequests,
      "http://localhost/api/freeze/requests",
      requestsBody(noSsn, assessment.id),
    );
    expect(second.status).toBe(200);
    const secondRequest = second.data.request as { letterText: string };
    expect(secondRequest.letterText).toContain("[last four only — full number never printed]");
  });
});

describe("B5 — confirm refuses a request that belongs to another consumer or agency", () => {
  it("verifyFreeze refuses a mismatched consumerId and leaves the request unconfirmed", () => {
    const request = draftedRequest();
    const result = verifyFreeze({
      requestId: request.id,
      consumerId: OTHER_CONSUMER,
      agencyId: "chexsystems",
      evidence: OFFICIAL_EVIDENCE,
    });
    expect(result.confirmed).toBe(false);
    expect(result.status).toBe(400);
    expect(result.reason).toMatch(/does not belong to this consumer and agency/i);
    expect(getFreezeRequest(request.id)?.status).toBe("REQUEST_DRAFTED");
    expect(listFreezeConfirmations()).toEqual([]);
  });

  it("verifyFreeze refuses a mismatched agencyId and leaves the request unconfirmed", () => {
    const request = draftedRequest();
    const result = verifyFreeze({
      requestId: request.id,
      consumerId: CONSUMER,
      agencyId: "sagestream",
      evidence: OFFICIAL_EVIDENCE,
    });
    expect(result.confirmed).toBe(false);
    expect(result.status).toBe(400);
    expect(result.reason).toMatch(/does not belong to this consumer and agency/i);
    expect(getFreezeRequest(request.id)?.status).toBe("REQUEST_DRAFTED");
    expect(listFreezeConfirmations()).toEqual([]);
  });

  it("POST /api/freeze/confirm returns 400 for a mismatched consumerId", async () => {
    const request = draftedRequest();
    const { status, data } = await postJson(postConfirm, "http://localhost/api/freeze/confirm", {
      sessionId: OTHER_SESSION_ID,
      requestId: request.id,
      consumerId: OTHER_CONSUMER,
      agencyId: "chexsystems",
      evidence: OFFICIAL_EVIDENCE,
    });
    expect(status).toBe(400);
    expect(data.confirmed).toBe(false);
    expect(String(data.reason)).toMatch(/does not belong to this consumer and agency/i);
    expect(getFreezeRequest(request.id)?.status).toBe("REQUEST_DRAFTED");
  });

  it("matching consumer and agency still confirm — and the evidence-quality checks are intact", async () => {
    const request = draftedRequest();
    const ok = verifyFreeze({
      requestId: request.id,
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      evidence: OFFICIAL_EVIDENCE,
    });
    expect(ok.confirmed).toBe(true);
    expect(getFreezeRequest(request.id)?.status).toBe("FREEZE_CONFIRMED");

    const second = draftedRequest();
    // Freeze fix follow-up: a re-run for the same agency and
    // template reuses the first request (same reference, confirmed
    // status preserved) — so the status a refused confirmation
    // must leave untouched is FREEZE_CONFIRMED, not a fresh draft.
    const statusBefore = getFreezeRequest(second.id)?.status;
    const receipt = verifyFreeze({
      requestId: second.id,
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      evidence: { ...OFFICIAL_EVIDENCE, kind: "mailing_receipt" },
    });
    expect(receipt.confirmed).toBe(false);
    expect(receipt.reason).toMatch(/mailing receipt/i);
    expect(getFreezeRequest(second.id)?.status).toBe(statusBefore);
  });
});

describe("B8 — the server side never wipes drafted letters on a re-run", () => {
  it("generating for a second agency keeps the first drafted request, letter text intact", () => {
    const first = draftedRequest();
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "sagestream" });
    const second = generateRequest({
      consumerId: CONSUMER,
      agencyId: "sagestream",
      template: "A",
      profile: jordanLeeProfile(),
      assessmentId: assessment.id,
      consumerProvidedDestination: DESTINATION,
    });
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error(`second generation failed: ${second.reason}`);
    // A genuinely new agency mints a fresh reference.
    expect(second.request.id).not.toBe(first.id);
    const stored = listFreezeRequests();
    expect(stored.length).toBe(2);
    expect(stored.map((r) => r.id)).toContain(first.id);
    expect(getFreezeRequest(first.id)?.letterText).toBe(first.letterText);
    expect(getFreezeRequest(first.id)?.letterText).toContain("Jordan Lee");
  });

  it("generating twice for the same agency and template reuses the same reference — one stored request, content refreshed", () => {
    const first = draftedRequest();
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const second = generateRequest({
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      template: "A",
      profile: jordanLeeProfile(),
      assessmentId: assessment.id,
      consumerProvidedDestination: "PO Box 2, Springfield, IL 62701 (consumer-verified)",
    });
    expect(second.ok).toBe(true);
    if (!second.ok) throw new Error(`re-generation failed: ${second.reason}`);
    // Same reference, not a new one: a customer who already printed
    // the letter keeps seeing the reference on the printed copy.
    expect(second.request.id).toBe(first.id);
    const stored = listFreezeRequests().filter((r) => r.agencyId === "chexsystems");
    expect(stored.length).toBe(1);
    // The content is refreshed in place: the new destination is on
    // the stored request and printed in its letter; the old
    // destination is gone.
    const refreshed = getFreezeRequest(first.id);
    expect(refreshed?.destination).toBe("PO Box 2, Springfield, IL 62701 (consumer-verified)");
    expect(refreshed?.letterText).toContain("PO Box 2, Springfield, IL 62701");
    expect(refreshed?.letterText).not.toContain("PO Box 1, Springfield, IL 62701");
    expect(refreshed?.createdAt).toBe(first.createdAt);
  });

  it("re-generation preserves already-recorded lifecycle state — a confirmed freeze keeps its status and reference", () => {
    const first = draftedRequest();
    const confirmed = verifyFreeze({
      requestId: first.id,
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      evidence: OFFICIAL_EVIDENCE,
    });
    expect(confirmed.confirmed).toBe(true);
    const second = draftedRequest();
    expect(second.id).toBe(first.id);
    const stored = getFreezeRequest(first.id);
    expect(stored?.status).toBe("FREEZE_CONFIRMED");
    expect(stored?.module9Stage).toBe("FREEZE CONFIRMED");
    expect(stored?.createdAt).toBe(first.createdAt);
  });

  it("POST /api/freeze/requests twice returns the same reference — the page's re-run path", async () => {
    recordProfileAuthorizations(jordanLeeProfile());
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const body = requestsBody(jordanLeeProfile(), assessment.id);
    const first = await postJson(postRequests, "http://localhost/api/freeze/requests", body);
    expect(first.status).toBe(200);
    const firstRequest = first.data.request as Record<string, unknown>;
    const second = await postJson(postRequests, "http://localhost/api/freeze/requests", body);
    expect(second.status).toBe(200);
    const secondRequest = second.data.request as Record<string, unknown>;
    expect(secondRequest.id).toBe(firstRequest.id);
    const stored = listFreezeRequests().filter((r) => r.agencyId === "chexsystems");
    expect(stored.length).toBe(1);
  });
});
