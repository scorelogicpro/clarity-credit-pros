/**
 * Auth-repair wave (FA-001–FA-007, FA-013) — regression tests.
 *
 * Every test here FAILS on the unfixed code and passes with the
 * fix: an unauthenticated call to a locked route is a 403, a
 * caller-supplied `now` is a 400, an expired or revoked session is
 * refused, rapid minting is a 429, and a staff release is
 * grantable only with the owner-held token.
 *
 * Synthetic data only: Jordan Lee, Springfield IL 62701; Alex
 * Morgan is the FX-01 demo consumer.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { runAudit } from "@/lib/audit/engine";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearAudits } from "@/lib/audit/store";
import type { ReportDocument } from "@/lib/audit/types";
import { CONSUMER_SESSION_REQUIRED_MESSAGE } from "@/lib/command-center/session";
import { clearCommandCenterStore } from "@/lib/command-center/store";
import {
  SESSION_TTL_MS,
  __clearStoreForTests,
  createSession,
  getSession,
} from "@/lib/onboarding/store";
import { clearDocumentsStore, getConfirmationSet } from "@/lib/documents/store";
import { prepareConfirmationSet } from "@/lib/documents/engine";
import { SYNTHETIC_CONSUMER } from "@/lib/documents/fixtures";
import { clearFreezeStore } from "@/lib/freeze/store";
import { __resetRateLimitsForTests } from "@/lib/http/rate-limit";
import {
  STAFF_SIGN_IN_REQUIRED_MESSAGE,
  STAFF_TOKEN_UNAUTHORIZED_MESSAGE,
} from "@/lib/staff/auth";
import { hasRelease } from "@/lib/staff/release";
import { POST as postAuditRun } from "@/app/api/audit/run/route";
import { POST as postDraft } from "@/app/api/documents/draft/route";
import { POST as postEscalate } from "@/app/api/documents/escalate/route";
import { POST as postRespond } from "@/app/api/documents/respond/route";
import { POST as postFlush } from "@/app/api/command-center/notifications/flush/route";
import { POST as postMissingCheck } from "@/app/api/onboarding/reports-missing-check/route";
import {
  DELETE as deleteSessionRoute,
  GET as getSessionRoute,
  POST as postSessionRoute,
} from "@/app/api/onboarding/session/route";
import { POST as postDecisions } from "@/app/api/staff/decisions/route";
import { GET as getQueues } from "@/app/api/staff/queues/route";

const CRON_SECRET = "test-cron-secret-do-not-use-in-production";
const STAFF_TOKEN = "test-staff-token-do-not-use-in-production";

function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function report(content: ReportDocument["content"]): ReportDocument {
  return {
    bureau: "Experian",
    reportDate: "2026-11-10",
    pages: [{ pageNumber: 1, readable: true }],
    content,
  };
}

const MISSING_DOFD_ACCOUNT = {
  creditor: "First Bank Card",
  accountLastFour: "1234",
  status: "Charged off",
  paymentStatus: "Charged off",
  balance: 2500,
  dateOpened: "2019-03-01",
};

/** A session with a complete contact, so profileFromSession succeeds. */
function jordanSession(consumerId = "consumer-jordan") {
  const session = createSession(consumerId);
  session.contact.mailingFirstName = "Jordan";
  session.contact.mailingLastName = "Lee";
  session.contact.mailingStreet = "123 Main St";
  session.contact.mailingCity = "Springfield";
  session.contact.mailingState = "IL";
  session.contact.mailingZip = "62701";
  session.contact.email = "jordan.lee@example.com";
  session.contact.phone = "555-987-6543";
  session.contact.dateOfBirth = "1990-01-15";
  session.contact.ssnLastFour = "1234";
  return session;
}

const ENCLOSURES = { photoId: true, proofOfAddress: true };
const IMAGE_KEYS = {
  photoId: "identity/test-consumer/photo-id.jpg",
  proofOfAddress: "identity/test-consumer/proof-of-address.jpg",
};

let savedCronSecret: string | undefined;
let savedStaffToken: string | undefined;

beforeEach(() => {
  __clearStoreForTests();
  clearAudits();
  clearDocumentsStore();
  clearCommandCenterStore();
  clearFreezeStore();
  __resetRateLimitsForTests();
  savedCronSecret = process.env.CRON_SECRET;
  savedStaffToken = process.env.STAFF_RELEASE_TOKEN;
  delete process.env.CRON_SECRET;
  delete process.env.STAFF_RELEASE_TOKEN;
});

afterEach(() => {
  if (savedCronSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = savedCronSecret;
  if (savedStaffToken === undefined) delete process.env.STAFF_RELEASE_TOKEN;
  else process.env.STAFF_RELEASE_TOKEN = savedStaffToken;
});

describe("FA-001 — persisted /api/audit/run needs the owning session", () => {
  it("a bare consumerId is refused with 403 and mints nothing", async () => {
    const res = await postAuditRun(
      postJson("http://localhost/api/audit/run", {
        consumerId: "consumer-jordan",
        reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
      }),
    );
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(CONSUMER_SESSION_REQUIRED_MESSAGE);
  });

  it("a foreign session is refused with 403", async () => {
    const foreign = createSession("consumer-someone-else");
    const res = await postAuditRun(
      postJson("http://localhost/api/audit/run", {
        consumerId: "consumer-jordan",
        sessionId: foreign.id,
        reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
      }),
    );
    expect(res.status).toBe(403);
  });

  it("the owning session persists the run", async () => {
    const session = createSession("consumer-jordan");
    const res = await postAuditRun(
      postJson("http://localhost/api/audit/run", {
        consumerId: "consumer-jordan",
        sessionId: session.id,
        reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
      }),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { id: string }).id).toMatch(/^audit-/);
  });

  it("re-classification without the owning session is refused; with it, it works", async () => {
    const run = runAudit({
      consumerId: "consumer-jordan",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
    });
    const finding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    const refused = await postAuditRun(
      postJson("http://localhost/api/audit/run", {
        auditRunId: run.id,
        unsupportedItemIds: [finding.itemPermanentId],
      }),
    );
    expect(refused.status).toBe(403);
    const session = createSession("consumer-jordan");
    const ok = await postAuditRun(
      postJson("http://localhost/api/audit/run", {
        auditRunId: run.id,
        sessionId: session.id,
        unsupportedItemIds: [finding.itemPermanentId],
      }),
    );
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { reclassified: boolean }).reclassified).toBe(true);
  });

  it("a demo-consumer run is still re-classifiable without a session", async () => {
    const run = runAudit({
      consumerId: "synthetic-consumer",
      reports: [report({ accounts: [MISSING_DOFD_ACCOUNT] })],
    });
    const finding = run.findings.find((f) => f.fieldName === "date_of_first_delinquency")!;
    const res = await postAuditRun(
      postJson("http://localhost/api/audit/run", {
        auditRunId: run.id,
        unsupportedItemIds: [finding.itemPermanentId],
      }),
    );
    expect(res.status).toBe(200);
  });
});

describe("FA-002 — /api/documents/draft binds drafting to the owning session", () => {
  function realRun() {
    const run = runAudit({ consumerId: "consumer-jordan", reports: FX_01 });
    const set = prepareConfirmationSet(run, "consumer-jordan");
    return { run, set };
  }

  it("no session + a real run + an invented profile is refused with 403", async () => {
    const { run, set } = realRun();
    const res = await postDraft(
      postJson("http://localhost/api/documents/draft", {
        auditRunId: run.id,
        setId: set.id,
        profile: SYNTHETIC_CONSUMER,
        identityEnclosures: ENCLOSURES,
        identityImageKeys: IMAGE_KEYS,
      }),
    );
    expect(res.status).toBe(403);
  });

  it("a foreign session is refused with 403", async () => {
    const { run, set } = realRun();
    const foreign = createSession("consumer-someone-else");
    const res = await postDraft(
      postJson("http://localhost/api/documents/draft", {
        auditRunId: run.id,
        setId: set.id,
        sessionId: foreign.id,
        identityEnclosures: ENCLOSURES,
        identityImageKeys: IMAGE_KEYS,
      }),
    );
    expect(res.status).toBe(403);
  });

  it("the owning session drafts from the stored contact", async () => {
    const { run, set } = realRun();
    const session = jordanSession();
    const res = await postDraft(
      postJson("http://localhost/api/documents/draft", {
        auditRunId: run.id,
        setId: set.id,
        sessionId: session.id,
        identityEnclosures: ENCLOSURES,
        identityImageKeys: IMAGE_KEYS,
      }),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { documents: unknown[] }).documents.length).toBeGreaterThan(0);
  });

  it("the demo run still drafts from a caller-supplied profile without a session", async () => {
    const run = runAudit({ consumerId: "synthetic-consumer", reports: FX_01 });
    const set = prepareConfirmationSet(run, "synthetic-consumer");
    const res = await postDraft(
      postJson("http://localhost/api/documents/draft", {
        auditRunId: run.id,
        setId: set.id,
        profile: SYNTHETIC_CONSUMER,
        identityEnclosures: ENCLOSURES,
        identityImageKeys: IMAGE_KEYS,
      }),
    );
    expect(res.status).toBe(200);
    expect(getConfirmationSet(set.id)).toBeDefined();
  });
});

describe("FA-003 — escalate / respond need the run owner's session", () => {
  function seededRun() {
    const run = runAudit({ consumerId: "consumer-jordan", reports: FX_01 });
    const set = prepareConfirmationSet(run, "consumer-jordan");
    return { run, set };
  }

  it("escalate without a session is refused with 403; with the owning session it works", async () => {
    const { run, set } = seededRun();
    const body = {
      auditRunId: run.id,
      confirmationSetId: set.id,
      profile: SYNTHETIC_CONSUMER,
      approvals: [{ type: "F", companyName: "Old Store Card" }],
      desiredResolution: "Delete the inaccurate items and report the result in writing.",
    };
    expect((await postEscalate(postJson("http://localhost/api/documents/escalate", body))).status).toBe(403);
    const session = createSession("consumer-jordan");
    const ok = await postEscalate(
      postJson("http://localhost/api/documents/escalate", { ...body, sessionId: session.id }),
    );
    expect(ok.status).toBe(200);
  });

  it("escalate with a foreign session is refused with 403", async () => {
    const { run, set } = seededRun();
    const foreign = createSession("consumer-someone-else");
    const res = await postEscalate(
      postJson("http://localhost/api/documents/escalate", {
        auditRunId: run.id,
        confirmationSetId: set.id,
        sessionId: foreign.id,
        profile: SYNTHETIC_CONSUMER,
        approvals: [{ type: "F", companyName: "Old Store Card" }],
        desiredResolution: "Delete the inaccurate items and report the result in writing.",
      }),
    );
    expect(res.status).toBe(403);
  });

  it("respond without a session is refused with 403; with the owning session it works", async () => {
    const { run } = seededRun();
    const finding = run.findings[0];
    const body = {
      auditRunId: run.id,
      response: {
        id: "resp-1",
        trackingRowId: "row-1",
        findingIds: [finding.id],
        receivedDate: "2026-11-20",
        type: "verified",
        summary: "The bureau verified the item.",
        updatedReportEnclosed: true,
        frivolousNoticeGiven: null,
        reinsertionClaimed: false,
        reinsertionNoticeGiven: null,
      },
      receivedByDeadline: true,
      writtenResultsWithReport: true,
      evidenceConsidered: true,
      stillReportedUnchanged: false,
    };
    expect((await postRespond(postJson("http://localhost/api/documents/respond", body))).status).toBe(403);
    const session = createSession("consumer-jordan");
    const ok = await postRespond(
      postJson("http://localhost/api/documents/respond", { ...body, sessionId: session.id }),
    );
    expect(ok.status).toBe(200);
  });
});

describe("FA-004 — notification flush is gated and runs on server time", () => {
  it("without CRON_SECRET configured the endpoint fails closed with 503", async () => {
    const res = await postFlush(
      postJson("http://localhost/api/command-center/notifications/flush", {}, { "x-cron-secret": "anything" }),
    );
    expect(res.status).toBe(503);
  });

  it("with a secret configured, no secret is 403 and a wrong secret is 403", async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    const none = await postFlush(postJson("http://localhost/api/command-center/notifications/flush", {}));
    expect(none.status).toBe(403);
    const wrong = await postFlush(
      postJson(
        "http://localhost/api/command-center/notifications/flush",
        {},
        { "x-cron-secret": "not-the-secret" },
      ),
    );
    expect(wrong.status).toBe(403);
  });

  it("with the right secret the flush proceeds and sends nothing when nothing is queued", async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    const res = await postFlush(
      postJson(
        "http://localhost/api/command-center/notifications/flush",
        {},
        { "x-cron-secret": CRON_SECRET },
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { delivered: unknown[]; stillQueued: unknown[]; skipped: unknown[] };
    expect(body.delivered).toEqual([]);
    expect(body.stillQueued).toEqual([]);
  });

  it("a caller-supplied now is refused with 400 even with the right secret", async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    const res = await postFlush(
      postJson(
        "http://localhost/api/command-center/notifications/flush",
        { now: "2026-11-21T12:00:00.000Z" },
        { "x-cron-secret": CRON_SECRET },
      ),
    );
    expect(res.status).toBe(400);
  });

  it("the owning consumer may flush only their own consumerId", async () => {
    const session = createSession("consumer-jordan");
    const ok = await postFlush(
      postJson("http://localhost/api/command-center/notifications/flush", { sessionId: session.id }),
    );
    expect(ok.status).toBe(200);
    const foreign = await postFlush(
      postJson("http://localhost/api/command-center/notifications/flush", {
        sessionId: session.id,
        consumerId: "consumer-someone-else",
      }),
    );
    expect(foreign.status).toBe(403);
    const unknown = await postFlush(
      postJson("http://localhost/api/command-center/notifications/flush", { sessionId: "sess_nope" }),
    );
    expect(unknown.status).toBe(404);
  });
});

describe("FA-005 — reports-missing check is gated and runs on server time", () => {
  it("without CRON_SECRET configured the endpoint fails closed with 503", async () => {
    const res = await postMissingCheck(
      postJson("http://localhost/api/onboarding/reports-missing-check", {}, { "x-cron-secret": "anything" }),
    );
    expect(res.status).toBe(503);
  });

  it("with a secret configured, no secret is 403 and the right secret proceeds", async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    const none = await postMissingCheck(postJson("http://localhost/api/onboarding/reports-missing-check", {}));
    expect(none.status).toBe(403);
    const ok = await postMissingCheck(
      postJson(
        "http://localhost/api/onboarding/reports-missing-check",
        {},
        { "x-cron-secret": CRON_SECRET },
      ),
    );
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { checked: number }).checked).toBe(0);
  });

  it("a caller-supplied now is refused with 400 even with the right secret", async () => {
    process.env.CRON_SECRET = CRON_SECRET;
    const res = await postMissingCheck(
      postJson(
        "http://localhost/api/onboarding/reports-missing-check",
        { now: "2027-01-01T00:00:00.000Z" },
        { "x-cron-secret": CRON_SECRET },
      ),
    );
    expect(res.status).toBe(400);
  });
});

describe("FA-006 — rate limiting and id entropy", () => {
  it("new session ids are UUID-format with 122 bits of randomness", () => {
    const session = createSession();
    expect(session.id).toMatch(/^sess_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(session.consumerId).toMatch(/^consumer_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(createSession().id).not.toBe(session.id);
  });

  it("minting sessions rapidly hits 429 with a Retry-After header", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await postSessionRoute(new Request("http://localhost/api/onboarding/session", { method: "POST" }));
      statuses.push(res.status);
      if (res.status === 429) {
        expect(res.headers.get("Retry-After")).toMatch(/^\d+$/);
      }
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(201));
    expect(statuses[10]).toBe(429);
  });
});

describe("FA-007 — sessions expire, revoke, and rotate", () => {
  it("a new session carries a 30-day expiry", () => {
    const session = createSession("consumer-jordan");
    const expiresAt = new Date(session.expiresAt).getTime();
    const now = Date.now();
    expect(expiresAt - now).toBeGreaterThan(SESSION_TTL_MS - 60_000);
    expect(expiresAt - now).toBeLessThanOrEqual(SESSION_TTL_MS);
    expect(session.revokedAt).toBeNull();
  });

  it("an expired session is refused everywhere it is resolved", async () => {
    const session = createSession("consumer-jordan");
    session.expiresAt = new Date(Date.now() - 1000).toISOString();
    expect(getSession(session.id)).toBeUndefined();
    const res = await getSessionRoute(
      new Request(`http://localhost/api/onboarding/session?id=${session.id}`),
    );
    expect(res.status).toBe(404);
  });

  it("revoking a session ends it: the route reports it and the id stops resolving", async () => {
    const session = createSession("consumer-jordan");
    const revoked = await deleteSessionRoute(
      new Request(`http://localhost/api/onboarding/session?id=${session.id}`, { method: "DELETE" }),
    );
    expect(revoked.status).toBe(200);
    expect(((await revoked.json()) as { revoked: boolean }).revoked).toBe(true);
    expect(getSession(session.id)).toBeUndefined();
    const again = await getSessionRoute(
      new Request(`http://localhost/api/onboarding/session?id=${session.id}`),
    );
    expect(again.status).toBe(404);
    const unknown = await deleteSessionRoute(
      new Request("http://localhost/api/onboarding/session?id=sess_nope", { method: "DELETE" }),
    );
    expect(unknown.status).toBe(404);
  });

  it("rotating a session re-issues it: the new id works and the old id does not", async () => {
    const session = createSession("consumer-jordan");
    const res = await postSessionRoute(
      postJson("http://localhost/api/onboarding/session", { action: "rotate", sessionId: session.id }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { sessionId: string; consumerId: string; expiresAt: string };
    expect(body.sessionId).not.toBe(session.id);
    expect(body.sessionId).toMatch(/^sess_/);
    expect(body.consumerId).toBe("consumer-jordan");
    expect(getSession(session.id)).toBeUndefined();
    const rotated = getSession(body.sessionId);
    expect(rotated?.consumerId).toBe("consumer-jordan");
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("a live session still survives a resume after navigation", async () => {
    const session = createSession("consumer-jordan");
    const res = await getSessionRoute(
      new Request(`http://localhost/api/onboarding/session?id=${session.id}`),
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { sessionId: string }).sessionId).toBe(session.id);
  });
});

describe("FA-013 — staff releases are grantable with the owner-held token, and only then", () => {
  const decisionBody = { staffId: "staff-cr-1", action: "release", itemKey: "finding:F-12345678" };

  it("with no token configured the decisions endpoint stays 403-locked exactly as before", async () => {
    // Merge note (FA-013 + Phase 2 item 5): the endpoint now tries
    // the staff session first and the token second. With no token
    // configured the token path does not exist, so a caller with no
    // session gets the sign-in message — the 403 and the
    // fail-closed behavior are unchanged, only which refusal is
    // named. The token refusal still applies when a token IS
    // configured (next test).
    const res = await postDecisions(postJson("http://localhost/api/staff/decisions", decisionBody));
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  });

  it("with a token configured, no token or a wrong token is 403", async () => {
    process.env.STAFF_RELEASE_TOKEN = STAFF_TOKEN;
    const none = await postDecisions(postJson("http://localhost/api/staff/decisions", decisionBody));
    expect(none.status).toBe(403);
    expect(((await none.json()) as { error: string }).error).toBe(STAFF_TOKEN_UNAUTHORIZED_MESSAGE);
    const wrong = await postDecisions(
      postJson("http://localhost/api/staff/decisions", decisionBody, { "x-staff-token": "wrong" }),
    );
    expect(wrong.status).toBe(403);
    expect(((await wrong.json()) as { error: string }).error).toBe(STAFF_TOKEN_UNAUTHORIZED_MESSAGE);
  });

  it("with the right token a compliance reviewer can grant a release, and the gate sees it", async () => {
    process.env.STAFF_RELEASE_TOKEN = STAFF_TOKEN;
    expect(hasRelease("finding:F-12345678")).toBe(false);
    const res = await postDecisions(
      postJson("http://localhost/api/staff/decisions", decisionBody, { "x-staff-token": STAFF_TOKEN }),
    );
    expect(res.status).toBe(200);
    expect(hasRelease("finding:F-12345678")).toBe(true);
  });

  it("with the right token the owner can read the queues; without it the queue stays locked", async () => {
    // Merge note: see the decisions test above — with no token
    // configured, the refusal names sign-in (session tried first).
    const locked = await getQueues(
      new Request("http://localhost/api/staff/queues?staffId=staff-cr-1"),
    );
    expect(locked.status).toBe(403);
    expect(((await locked.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
    process.env.STAFF_RELEASE_TOKEN = STAFF_TOKEN;
    const open = await getQueues(
      new Request("http://localhost/api/staff/queues?staffId=staff-cr-1", {
        headers: { "x-staff-token": STAFF_TOKEN },
      }),
    );
    expect(open.status).toBe(200);
    expect(((await open.json()) as { queues: unknown }).queues).toBeDefined();
  });
});
