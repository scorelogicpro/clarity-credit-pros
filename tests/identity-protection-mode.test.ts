/**
 * Identity Protection — idempotent open, on-mount restore, and
 * session wiring (page-audit Blockers 2 and 4, Confusing 3, 2026-11-19).
 *
 * Opening the mode twice returns the existing mode instead of a
 * fresh one (elements preserved, §7 questions not re-appended), the
 * mode is restored by GET, PATCH enforces the evidence rule, and a
 * mode opens from a real onboarding session's profile — never from a
 * hardcoded person. All data is synthetic (Jordan Lee).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getSessionRoute } from "@/app/api/onboarding/session/route";
import { GET as getMode, PATCH as patchMode, POST as postMode } from "@/app/api/freeze/mode/route";
import { clearDocumentsStore, listConfirmationSets } from "@/lib/documents/store";
import { openModeForFlag } from "@/lib/freeze/engine";
import { updateIdentityTheftElements } from "@/lib/freeze/mode";
import {
  clearFreezeStore,
  getIdentityProtectionMode,
  listIdentityProtectionModes,
  saveIdentityProtectionMode,
} from "@/lib/freeze/store";
import type { FreezeConsumerProfile, IdentityProtectionMode } from "@/lib/freeze/types";
import { __resetRepositoryForTests } from "@/lib/integrations/supabase-client";
import { __clearStoreForTests, createSession, saveSession } from "@/lib/onboarding/store";

const CONSUMER = "test-consumer-ip-mode";

/** The owning session for CONSUMER (wave 3: the mode routes
 *  require the owning session id). */
let SESSION_ID = "";

function jordanProfile(consumerId: string, overrides: Partial<FreezeConsumerProfile> = {}): FreezeConsumerProfile {
  return {
    consumerId,
    legalFirstName: "Jordan",
    legalLastName: "Lee",
    previousNames: [],
    currentAddress: "123 Main St, Springfield, IL 62701",
    previousAddresses: [],
    dateOfBirth: "1990-05-14",
    email: "jordan.lee@example.test",
    telephone: "555-010-1234",
    stateOfResidence: "IL",
    ssnLastFour: "1234",
    identityTheftOccurred: true,
    ftcIdentityTheftReport: false,
    policeReport: false,
    selectedAgencyIds: ["experian", "equifax", "transunion"],
    reusedFields: [],
    pendingApplication: false,
    timingNoticeAcknowledged: false,
    goalCategory: "home",
    prepareAuthorized: false,
    submitAuthorized: false,
    prepareAuthorizationId: null,
    submitAuthorizationId: null,
    ...overrides,
  };
}

function postModeRequest(body: Record<string, unknown>) {
  return new Request("http://localhost/api/freeze/mode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: SESSION_ID, ...body }),
  });
}

function patchModeRequest(body: Record<string, unknown>) {
  return new Request("http://localhost/api/freeze/mode", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId: SESSION_ID, ...body }),
  });
}

beforeEach(() => {
  __clearStoreForTests();
  SESSION_ID = createSession(CONSUMER).id;
  clearFreezeStore();
  clearDocumentsStore();
});

afterEach(() => {
  __resetRepositoryForTests();
});

describe("openModeForFlag is idempotent", () => {
  it("a second open returns the existing mode with its elements intact", () => {
    const first = openModeForFlag({ consumerId: CONSUMER, identityTheft: true, profile: jordanProfile(CONSUMER) });
    expect(first).not.toBeNull();
    const updated = updateIdentityTheftElements(
      first!,
      { proofOfIdentity: true },
      { proofOfIdentity: "Driver's licence DL-1234" },
    );
    saveIdentityProtectionMode(updated);
    const second = openModeForFlag({ consumerId: CONSUMER, identityTheft: true, profile: jordanProfile(CONSUMER) });
    expect(second!.id).toBe(first!.id);
    expect(second!.elements.proofOfIdentity).toBe(true);
    expect(second!.elementEvidence!.proofOfIdentity).toBe("Driver's licence DL-1234");
    expect(listIdentityProtectionModes().length).toBe(1);
  });

  it("a second open does not re-append the §7 questions", () => {
    openModeForFlag({ consumerId: CONSUMER, identityTheft: true, profile: jordanProfile(CONSUMER) });
    openModeForFlag({ consumerId: CONSUMER, identityTheft: true, profile: jordanProfile(CONSUMER) });
    const cards = listConfirmationSets()
      .filter((s) => s.consumerId === CONSUMER)
      .flatMap((s) => s.cards.filter((c) => c.kind === "identity_theft"));
    expect(cards.length).toBe(6);
  });

  it("no profile flag pre-ticks an element at open", () => {
    const mode = openModeForFlag({
      consumerId: CONSUMER,
      identityTheft: true,
      profile: jordanProfile(CONSUMER, { ftcIdentityTheftReport: true }),
    });
    expect(mode!.elements).toEqual({
      proofOfIdentity: false,
      identityTheftReport: false,
      identificationOfInformation: false,
      consumerStatement: false,
    });
    expect(mode!.blockRequestEligible).toBe(false);
  });

  it("still returns null without the identity_theft flag", () => {
    expect(openModeForFlag({ consumerId: CONSUMER, identityTheft: false, profile: jordanProfile(CONSUMER) })).toBeNull();
    expect(getIdentityProtectionMode(CONSUMER)).toBeUndefined();
  });
});

describe("POST /api/freeze/mode is idempotent and GET restores", () => {
  it("POST twice returns the same mode id, and GET restores it", async () => {
    const body = { consumerId: CONSUMER, identityTheft: true, profile: jordanProfile(CONSUMER) };
    const first = (await (await postMode(postModeRequest(body))).json()) as { mode: IdentityProtectionMode };
    const second = (await (await postMode(postModeRequest(body))).json()) as { mode: IdentityProtectionMode };
    expect(first.mode).not.toBeNull();
    expect(second.mode.id).toBe(first.mode.id);
    expect(listIdentityProtectionModes().length).toBe(1);

    const restored = (await (await getMode(new Request(`http://localhost/api/freeze/mode?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`))).json()) as {
      mode: IdentityProtectionMode | null;
    };
    expect(restored.mode?.id).toBe(first.mode.id);
  });

  it("GET with no mode returns null, not an error", async () => {
    const res = await getMode(new Request(`http://localhost/api/freeze/mode?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { mode: unknown }).mode).toBeNull();
  });

  it("POST without the flag opens nothing", async () => {
    const res = await postMode(postModeRequest({ consumerId: CONSUMER, identityTheft: false, profile: jordanProfile(CONSUMER) }));
    const body = (await res.json()) as { mode: IdentityProtectionMode | null; note?: string };
    expect(body.mode).toBeNull();
    expect(body.note).toMatch(/identity_theft flag/);
  });
});

describe("PATCH /api/freeze/mode enforces the evidence rule", () => {
  async function openMode(): Promise<IdentityProtectionMode> {
    const res = await postMode(
      postModeRequest({ consumerId: CONSUMER, identityTheft: true, profile: jordanProfile(CONSUMER) }),
    );
    return ((await res.json()) as { mode: IdentityProtectionMode }).mode;
  }

  it("a tick without evidence stays false and the response names it", async () => {
    const mode = await openMode();
    const res = await patchMode(
      patchModeRequest({ consumerId: CONSUMER, modeId: mode.id, elements: { proofOfIdentity: true } }),
    );
    const body = (await res.json()) as { mode: IdentityProtectionMode; note?: string };
    expect(body.mode.elements.proofOfIdentity).toBe(false);
    expect(body.mode.blockRequestEligible).toBe(false);
    expect(body.note).toMatch(/Evidence is required/);
    expect(body.note).toMatch(/proofOfIdentity/);
  });

  it("a tick with its evidence recorded sticks, and all four with evidence open the gate", async () => {
    const mode = await openMode();
    const one = (await (
      await patchMode(
        patchModeRequest({
          consumerId: CONSUMER,
          modeId: mode.id,
          elements: { proofOfIdentity: true },
          evidence: { proofOfIdentity: "Driver's licence DL-1234" },
        }),
      )
    ).json()) as { mode: IdentityProtectionMode; note?: string };
    expect(one.mode.elements.proofOfIdentity).toBe(true);
    expect(one.note).toBeUndefined();
    expect(one.mode.blockRequestEligible).toBe(false);

    const all = (await (
      await patchMode(
        patchModeRequest({
          consumerId: CONSUMER,
          modeId: mode.id,
          elements: { identityTheftReport: true, identificationOfInformation: true, consumerStatement: true },
          evidence: {
            identityTheftReport: "FTC report 12345678",
            identificationOfInformation: "Experian account …1234",
            consumerStatement: "Signed consumer statement 2026-11-19",
          },
        }),
      )
    ).json()) as { mode: IdentityProtectionMode };
    expect(all.mode.blockRequestEligible).toBe(true);
  });

  it("rejects a non-string evidence value", async () => {
    const mode = await openMode();
    const res = await patchMode(
      patchModeRequest({ consumerId: CONSUMER, modeId: mode.id, elements: {}, evidence: { proofOfIdentity: 42 } }),
    );
    expect(res.status).toBe(400);
  });
});

describe("a mode opens from a real onboarding session's profile", () => {
  it("POST with a session-derived profile opens the mode for that consumer", async () => {
    const session = createSession(CONSUMER);
    session.contact.mailingFirstName = "Jordan";
    session.contact.mailingLastName = "Lee";
    session.contact.mailingStreet = "123 Main St";
    session.contact.mailingCity = "Springfield";
    session.contact.mailingState = "IL";
    session.contact.mailingZip = "62701";
    session.contact.dateOfBirth = "1990-05-14";
    session.contact.email = "jordan.lee@example.test";
    session.contact.phone = "555-010-1234";
    session.contact.ssnLastFour = "1234";
    session.flags.identity_theft = true;
    session.profile.goal_category = "home";
    saveSession(session);

    const summary = (await (
      await getSessionRoute(new Request(`http://localhost/api/onboarding/session?id=${session.id}`))
    ).json()) as {
      consumerId: string;
      profile: { goal_category: string };
      flags: { identity_theft: boolean };
      contact: {
        mailingFirstName: string | null;
        mailingLastName: string | null;
        mailingStreet: string | null;
        mailingCity: string | null;
        mailingState: string | null;
        mailingZip: string | null;
        dateOfBirth: string | null;
        email: string | null;
        phone: string | null;
        ssnLastFour: string | null;
      };
    };
    expect(summary.contact.mailingFirstName).toBe("Jordan");
    expect(summary.contact.mailingLastName).toBe("Lee");
    expect(summary.flags.identity_theft).toBe(true);

    // The page builds the freeze profile from the session summary the
    // same way: names/address/DOB/email/phone from the contact, the
    // SSN last four never sent back (the endpoint returns it masked).
    const contact = summary.contact;
    const address = [contact.mailingStreet, [contact.mailingCity, contact.mailingState].filter(Boolean).join(" "), contact.mailingZip]
      .filter(Boolean)
      .join(", ");
    const profile = jordanProfile(summary.consumerId, {
      legalFirstName: contact.mailingFirstName ?? "",
      legalLastName: contact.mailingLastName ?? "",
      currentAddress: address,
      dateOfBirth: contact.dateOfBirth ?? "",
      email: contact.email ?? "",
      telephone: contact.phone ?? "",
      stateOfResidence: contact.mailingState ?? "",
      ssnLastFour: null,
    });
    expect(profile.ssnLastFour).toBeNull();
    expect(summary.contact.ssnLastFour).not.toBe("1234");

    const res = await postMode(
      postModeRequest({ consumerId: summary.consumerId, identityTheft: summary.flags.identity_theft, profile }),
    );
    const body = (await res.json()) as { mode: IdentityProtectionMode };
    expect(body.mode).not.toBeNull();
    expect(body.mode.consumerId).toBe(session.consumerId);
    expect(body.mode.elements.identityTheftReport).toBe(false);
    expect(getIdentityProtectionMode(session.consumerId)?.id).toBe(body.mode.id);
  });
});
