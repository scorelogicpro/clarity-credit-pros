/**
 * Freeze fix wave 3 — session binding (audit B1/B2/B3/B6/B7).
 *
 * Every freeze route requires the consumer's onboarding session:
 * the freeze consumer id is the session's consumerId, and the
 * session id is the ownership proof. The refusal rule is uniform:
 * - no session id at all → 403 with the shared plain-words
 *   message;
 * - a session id that names no session → 404 ("Session not
 *   found.");
 * - a session for a different consumer → 403 with the shared
 *   message.
 * Id-keyed mutations load the record first, then require its
 * owning session (404 when the record is missing, 403 when it
 * belongs to someone else).
 *
 * Synthetic fixtures only (Jordan Lee / Springfield IL). No real
 * API calls, no pushes, no deploys.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { CONSUMER_SESSION_REQUIRED_MESSAGE } from "@/lib/command-center/session";
import { clearFreezeStore, getFreezeProfile, getFreezeRequest, listFreezeRequests, saveFreezeLift } from "@/lib/freeze/store";
import { FX_FREEZE_PROFILE } from "@/lib/freeze/fixtures";
import { emptyFreezeProfile, mergeFreezeProfile } from "@/lib/freeze/profile";
import {
  generateRequest,
  openModeForFlag,
  runEligibility,
  saveProfile,
} from "@/lib/freeze/engine";
import { requestLift } from "@/lib/freeze/management";
import { GET as getRequests, POST as postRequests } from "@/app/api/freeze/requests/route";
import { GET as getProfile, POST as postProfile } from "@/app/api/freeze/profile/route";
import { POST as postConfirm } from "@/app/api/freeze/confirm/route";
import { PATCH as patchMode } from "@/app/api/freeze/mode/route";
import { POST as postLifts } from "@/app/api/freeze/lifts/route";
import { GET as getAgencies } from "@/app/api/freeze/agencies/route";
import type { FreezeConsumerProfile, FreezeEvidence } from "@/lib/freeze/types";

const CONSUMER = "test-consumer-freeze-binding";
const OTHER_CONSUMER = "test-consumer-freeze-binding-other";
const UNKNOWN_SESSION = "session-that-does-not-exist";
const DESTINATION = "PO Box 1, Springfield, IL 62701 (consumer-verified)";

let OWNER_SESSION = "";
let OTHER_SESSION = "";

function jordanLeeProfile(consumerId = CONSUMER): FreezeConsumerProfile {
  const merged = mergeFreezeProfile(emptyFreezeProfile(consumerId), {
    ...FX_FREEZE_PROFILE,
    consumerId,
    legalFirstName: "Jordan",
    legalLastName: "Lee",
    currentAddress: "123 Main St, Springfield, IL 62701",
    dateOfBirth: "1990-01-01",
    ssnLastFour: "6789",
    email: "jordan@example.com",
    telephone: "555-010-9999",
    stateOfResidence: "IL",
    timingNoticeAcknowledged: true,
    prepareAuthorized: true,
    submitAuthorized: true,
  });
  if (!merged.ok) throw new Error(`Jordan Lee profile failed to merge: ${merged.reason}`);
  return merged.profile;
}

/** One drafted template-A request for ChexSystems, via the engine. */
function draftedRequest(consumerId = CONSUMER) {
  const assessment = runEligibility({ consumerId, agencyId: "chexsystems" });
  const generated = generateRequest({
    consumerId,
    agencyId: "chexsystems",
    template: "A",
    profile: jordanLeeProfile(consumerId),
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

function postJson(route: (req: Request) => Promise<Response>, url: string, body: Record<string, unknown>) {
  return route(
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  __clearStoreForTests();
  clearFreezeStore();
  OWNER_SESSION = createSession(CONSUMER).id;
  OTHER_SESSION = createSession(OTHER_CONSUMER).id;
});

describe("wave 3 — no session is refused with 403", () => {
  it("GET /api/freeze/requests without a session is 403 and leaks nothing", async () => {
    draftedRequest();
    const res = await getRequests(new Request(`http://localhost/api/freeze/requests?consumerId=${CONSUMER}`));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
  });

  it("GET /api/freeze/profile without a session is 403", async () => {
    saveProfile(jordanLeeProfile());
    const res = await getProfile(new Request(`http://localhost/api/freeze/profile?consumerId=${CONSUMER}`));
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
  });

  it("POST /api/freeze/profile without a session is 403 and saves nothing", async () => {
    const res = await postJson(postProfile, "http://localhost/api/freeze/profile", {
      consumerId: CONSUMER,
      profile: jordanLeeProfile(),
    });
    expect(res.status).toBe(403);
    expect(getFreezeProfile(CONSUMER)).toBeUndefined();
  });

  it("POST /api/freeze/confirm without a session is 403 and leaves the request drafted", async () => {
    const request = draftedRequest();
    const res = await postJson(postConfirm, "http://localhost/api/freeze/confirm", {
      requestId: request.id,
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      evidence: OFFICIAL_EVIDENCE,
    });
    expect(res.status).toBe(403);
    expect(getFreezeRequest(request.id)?.status).toBe("REQUEST_DRAFTED");
  });

  it("PATCH /api/freeze/mode without a session is 403", async () => {
    const mode = openModeForFlag({ consumerId: CONSUMER, identityTheft: true, profile: jordanLeeProfile() });
    if (!mode) throw new Error("mode did not open");
    const res = await patchMode(
      new Request("http://localhost/api/freeze/mode", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ modeId: mode.id, elements: { proofOfIdentity: true }, evidence: { proofOfIdentity: "DL-1" } }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it("GET /api/freeze/agencies without a session is 403", async () => {
    const res = await getAgencies(new Request("http://localhost/api/freeze/agencies"));
    expect(res.status).toBe(403);
  });
});

describe("wave 3 — an unknown session is a 404", () => {
  it("GET /api/freeze/requests with an unknown session is 404", async () => {
    draftedRequest();
    const res = await getRequests(
      new Request(`http://localhost/api/freeze/requests?consumerId=${CONSUMER}&sessionId=${UNKNOWN_SESSION}`),
    );
    expect(res.status).toBe(404);
  });

  it("POST /api/freeze/profile with an unknown session is 404", async () => {
    const res = await postJson(postProfile, "http://localhost/api/freeze/profile", {
      sessionId: UNKNOWN_SESSION,
      consumerId: CONSUMER,
      profile: jordanLeeProfile(),
    });
    expect(res.status).toBe(404);
  });

  it("PATCH /api/freeze/mode with an unknown session is 404", async () => {
    const mode = openModeForFlag({ consumerId: CONSUMER, identityTheft: true, profile: jordanLeeProfile() });
    if (!mode) throw new Error("mode did not open");
    const res = await patchMode(
      new Request("http://localhost/api/freeze/mode", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId: UNKNOWN_SESSION,
          modeId: mode.id,
          elements: { proofOfIdentity: true },
          evidence: { proofOfIdentity: "DL-1" },
        }),
      }),
    );
    expect(res.status).toBe(404);
  });
});

describe("wave 3 — a wrong-owner session is 403", () => {
  it("GET /api/freeze/requests with another consumer's session is 403 and lists nothing", async () => {
    draftedRequest();
    const res = await getRequests(
      new Request(`http://localhost/api/freeze/requests?consumerId=${CONSUMER}&sessionId=${OTHER_SESSION}`),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
  });

  it("GET /api/freeze/profile with another consumer's session is 403", async () => {
    saveProfile(jordanLeeProfile());
    const res = await getProfile(
      new Request(`http://localhost/api/freeze/profile?consumerId=${CONSUMER}&sessionId=${OTHER_SESSION}`),
    );
    expect(res.status).toBe(403);
  });

  it("POST /api/freeze/profile with another consumer's session is 403 and does not overwrite", async () => {
    saveProfile(jordanLeeProfile());
    const res = await postJson(postProfile, "http://localhost/api/freeze/profile", {
      sessionId: OTHER_SESSION,
      consumerId: CONSUMER,
      profile: { ...jordanLeeProfile(), legalFirstName: "Mallory" },
    });
    expect(res.status).toBe(403);
    expect(getFreezeProfile(CONSUMER)?.legalFirstName).toBe("Jordan");
  });

  it("POST /api/freeze/confirm with another consumer's session is 403", async () => {
    const request = draftedRequest();
    const res = await postJson(postConfirm, "http://localhost/api/freeze/confirm", {
      sessionId: OTHER_SESSION,
      requestId: request.id,
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      evidence: OFFICIAL_EVIDENCE,
    });
    expect(res.status).toBe(403);
    expect(getFreezeRequest(request.id)?.status).toBe("REQUEST_DRAFTED");
  });

  it("PATCH /api/freeze/mode with another consumer's session is 403", async () => {
    const mode = openModeForFlag({ consumerId: CONSUMER, identityTheft: true, profile: jordanLeeProfile() });
    if (!mode) throw new Error("mode did not open");
    const res = await patchMode(
      new Request("http://localhost/api/freeze/mode", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId: OTHER_SESSION,
          modeId: mode.id,
          elements: { proofOfIdentity: true },
          evidence: { proofOfIdentity: "DL-1" },
        }),
      }),
    );
    expect(res.status).toBe(403);
    expect(mode.elements.proofOfIdentity).toBe(false);
  });
});

describe("wave 3 — the owning session keeps working (happy paths)", () => {
  it("GET /api/freeze/requests returns only the owning consumer's rows", async () => {
    const mine = draftedRequest(CONSUMER);
    draftedRequest(OTHER_CONSUMER);
    const res = await getRequests(
      new Request(`http://localhost/api/freeze/requests?consumerId=${CONSUMER}&sessionId=${OWNER_SESSION}`),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.requests.map((r: { id: string }) => r.id)).toEqual([mine.id]);
  });

  it("POST then GET /api/freeze/profile round-trips the profile for the owner", async () => {
    const saved = await postJson(postProfile, "http://localhost/api/freeze/profile", {
      sessionId: OWNER_SESSION,
      consumerId: CONSUMER,
      profile: jordanLeeProfile(),
    });
    expect(saved.status).toBe(200);
    const res = await getProfile(
      new Request(`http://localhost/api/freeze/profile?consumerId=${CONSUMER}&sessionId=${OWNER_SESSION}`),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.profile.legalFirstName).toBe("Jordan");
    expect(data.profile.ssnLastFour).toBe("6789");
  });

  it("POST /api/freeze/confirm confirms for the owner", async () => {
    const request = draftedRequest();
    const res = await postJson(postConfirm, "http://localhost/api/freeze/confirm", {
      sessionId: OWNER_SESSION,
      requestId: request.id,
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      evidence: OFFICIAL_EVIDENCE,
    });
    expect(res.status).toBe(200);
    expect(getFreezeRequest(request.id)?.status).toBe("FREEZE_CONFIRMED");
  });

  it("PATCH /api/freeze/mode records the element with evidence for the owner", async () => {
    const mode = openModeForFlag({ consumerId: CONSUMER, identityTheft: true, profile: jordanLeeProfile() });
    if (!mode) throw new Error("mode did not open");
    const res = await patchMode(
      new Request("http://localhost/api/freeze/mode", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId: OWNER_SESSION,
          modeId: mode.id,
          elements: { proofOfIdentity: true },
          evidence: { proofOfIdentity: "Driver's licence DL-1234" },
        }),
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { mode: { elements: { proofOfIdentity: boolean } } };
    expect(body.mode.elements.proofOfIdentity).toBe(true);
  });

  it("POST /api/freeze/requests still refuses a full SSN for the owner (B4 intact)", async () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "chexsystems" });
    const { status, data } = await (async () => {
      const res = await postJson(postRequests, "http://localhost/api/freeze/requests", {
        sessionId: OWNER_SESSION,
        consumerId: CONSUMER,
        agencyId: "chexsystems",
        template: "A",
        profile: { ...jordanLeeProfile(), ssnLastFour: "123456789" },
        assessmentId: assessment.id,
        consumerProvidedDestination: DESTINATION,
      });
      return { status: res.status, data: (await res.json()) as Record<string, unknown> };
    })();
    expect(status).toBe(400);
    expect(String(data.error)).toMatch(/full Social Security number/i);
    expect(listFreezeRequests()).toEqual([]);
  });
});

describe("wave 3 — id-keyed mutation: lift confirm (B7)", () => {
  it("confirming another consumer's lift is 403; an unknown session is 404; the owner confirms", async () => {
    const requested = requestLift({
      requestId: "freq-binding",
      consumerId: CONSUMER,
      agencyId: "chexsystems",
      kind: "temporary",
      liftStart: "2026-12-01",
      liftEnd: "2026-12-15",
      consequencesAcknowledged: true,
      approvedAt: "2026-11-21T00:00:00Z",
    });
    if (!requested.ok) throw new Error(`setup lift failed: ${requested.reason}`);
    // requestLift builds the lift; the route's create branch is
    // what saves it — persist it here so the confirm route can
    // load it.
    saveFreezeLift(requested.lift);
    const liftId = requested.lift.id;
    const confirmBody = (sessionId: string) => ({
      action: "confirm",
      sessionId,
      liftId,
      confirmationNumber: "LIFT-123",
      confirmationSource: "Experian online portal",
      evidenceKind: "official_portal_confirmation",
    });
    const noSession = await postJson(postLifts, "http://localhost/api/freeze/lifts", {
      action: "confirm",
      liftId,
      confirmationNumber: "LIFT-123",
      confirmationSource: "Experian online portal",
      evidenceKind: "official_portal_confirmation",
    });
    expect(noSession.status).toBe(403);
    const wrongOwner = await postJson(postLifts, "http://localhost/api/freeze/lifts", confirmBody(OTHER_SESSION));
    expect(wrongOwner.status).toBe(403);
    const unknown = await postJson(postLifts, "http://localhost/api/freeze/lifts", confirmBody(UNKNOWN_SESSION));
    expect(unknown.status).toBe(404);
    const owner = await postJson(postLifts, "http://localhost/api/freeze/lifts", confirmBody(OWNER_SESSION));
    expect(owner.status).toBe(200);
    const data = (await owner.json()) as { lift: { status: string } };
    expect(data.lift.status).toBe("active");
  });

  it("confirming a missing lift is 404", async () => {
    const res = await postJson(postLifts, "http://localhost/api/freeze/lifts", {
      action: "confirm",
      sessionId: OWNER_SESSION,
      liftId: "flift-00000000",
      confirmationNumber: "LIFT-123",
      confirmationSource: "Experian online portal",
      evidenceKind: "official_portal_confirmation",
    });
    expect(res.status).toBe(404);
  });
});

describe("wave 3 — the Freeze Center mints its session in the background", () => {
  it("the page mints an onboarding session, keeps it in sessionStorage, and never mints a random id", () => {
    const page = readFileSync("app/freeze/page.tsx", "utf8");
    expect(page).toContain("/api/onboarding/session");
    expect(page).toContain("freeze-session-id");
    expect(page).toContain("sessionId");
    expect(page).not.toContain("crypto.randomUUID");
    expect(page).not.toContain("freeze-consumer-id\", id");
    expect(page).toContain("We could not start your freeze session");
    // Every freeze fetch carries the session id.
    expect(page).toContain("sessionId=${encodeURIComponent(sessionId)}");
    expect(page).toContain("sessionId,");
  });
});
