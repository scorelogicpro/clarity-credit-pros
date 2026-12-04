/**
 * Audit page runs do not persist — page-audit Blocker 3, plus the
 * summary parenthetical and second-pass review line.
 *
 * - POST /api/audit/run { reports, persist: false } (the /audit page
 *   path) runs the same engine but saves the audit to no consumer:
 *   no tracking log is opened, nothing is recorded on a session, and
 *   the run is never filed under the shared fake id "ui-consumer".
 *   The response carries persisted: false plus the grouped cards.
 * - POST { consumerId, reports } (documents demo / session-adjacent
 *   path) and POST { sessionId } keep persisting exactly as today:
 *   the run is stored under the real consumer id, a tracking log
 *   opens, and the session records auditRunId — except the
 *   persisted path now requires the owning sessionId (FA-001): a
 *   bare consumerId is refused with 403.
 * - The literal consumerId "ui-consumer" is refused with 400.
 *
 * Synthetic data only: Jordan Lee, 123 Main St, Springfield IL 62701.
 */
import { describe, it, expect, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { POST as postAuditRun } from "@/app/api/audit/run/route";
import { GET as getStaffConsumers } from "@/app/api/staff/consumers/route";
import { STAFF_SIGN_IN_REQUIRED_MESSAGE } from "@/lib/staff/auth";
import { clearAudits, listAudits } from "@/lib/audit/store";
import type { ReportDocument } from "@/lib/audit/types";
import { clearDocumentsStore, listTrackingLogs } from "@/lib/documents/store";
import {
  __clearStoreForTests,
  createSession,
  getSession,
} from "@/lib/onboarding/store";

function postJson(url: string, body: unknown) {
  return new Request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** One synthetic Experian report for Jordan Lee — the same minimal
 *  shape the extraction tests use, with the mandated synthetic
 *  identity (last four only, never a full SSN). */
function jordanReports(): ReportDocument[] {
  return [
    {
      bureau: "Experian",
      reportDate: "2026-11-10",
      pages: [{ pageNumber: 1, readable: true }],
      content: {
        personalInfo: { legalName: "Jordan Lee", dateOfBirth: "1990-01-15", ssnLastFour: "1234" },
        addresses: [{ street: "123 Main St", city: "Springfield", state: "IL", zip: "62701", current: true }],
        accounts: [
          {
            creditor: "First Bank Card",
            accountLastFour: "1234",
            status: "Charged off",
            paymentStatus: "Charged off",
            balance: 2500,
            dateOpened: "2019-03-01",
            dofd: "2021-05-01",
            dateReported: "2026-11-01",
          },
        ],
        inquiries: [{ company: "Car Dealer", date: "2024-12-01", type: "hard" }],
      },
    },
  ];
}

describe("page-run audits (persist: false) do not persist under a shared id", () => {
  beforeEach(() => {
    clearAudits();
    clearDocumentsStore();
    __clearStoreForTests();
  });

  it("runs without a consumerId, returns persisted:false + cards, opens no tracking log, touches no shared id", async () => {
    const res = await postAuditRun(
      postJson("http://localhost/api/audit/run", { reports: jordanReports(), persist: false }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      id: string;
      auditLabel: string;
      persisted: boolean;
      cards: number;
      cardsByGroup: Record<string, unknown[]>;
      findingCardsByGroup: Record<string, unknown[]>;
      modelCalls: number;
      secondPassReview: { status: string; issues: string[] } | null;
    };
    expect(body.persisted).toBe(false);
    expect(typeof body.id).toBe("string");
    expect(body.auditLabel).toBe("PARTIAL");
    expect(body.cards).toBe(1);
    expect(Object.keys(body.cardsByGroup).sort()).toEqual([
      "Being disputed",
      "Looks accurate",
      "Needs your answer",
    ]);
    expect(body.modelCalls).toBe(0);
    const amended = listAudits().find((r) => r.id === body.id);
    expect(amended?.qualityGate.passed).toBe(true);
    // No run anywhere under the shared fake id.
    expect(listAudits().some((r) => r.consumerId === "ui-consumer")).toBe(false);
    // The run is filed under a per-run ephemeral id, never a consumer.
    const run = listAudits().find((r) => r.id === body.id);
    expect(run?.consumerId.startsWith("page-run-")).toBe(true);
    // No tracking log opens for an unsaved page run.
    expect(listTrackingLogs().some((l) => l.auditRunId === body.id)).toBe(false);
    // …and the ephemeral id never appears as a consumer in the staff console.
    // The staff consumers endpoint no longer lists anyone without
    // staff sign-in (D-S1, P0-1): it refuses with 403, so no
    // consumer id — page-run or otherwise — is exposed through it.
    const consumers = await getStaffConsumers(
      new Request("http://localhost/api/staff/consumers"),
    );
    expect(consumers.status).toBe(403);
    expect(((await consumers.json()) as { error: string }).error).toBe(STAFF_SIGN_IN_REQUIRED_MESSAGE);
  });

  it("ignores a supplied shared id on the page path — it still never persists under it", async () => {
    const res = await postAuditRun(
      postJson("http://localhost/api/audit/run", {
        consumerId: "ui-consumer",
        reports: jordanReports(),
        persist: false,
      }),
    );
    expect(res.status).toBe(200);
    expect(listAudits().some((r) => r.consumerId === "ui-consumer")).toBe(false);
  });
});

describe("persisted paths still persist exactly as today", () => {
  beforeEach(() => {
    clearAudits();
    clearDocumentsStore();
    __clearStoreForTests();
  });

  it("consumerId path: a bare consumerId is refused with 403 (FA-001) — only the owning session persists a run", async () => {
    const bare = await postAuditRun(
      postJson("http://localhost/api/audit/run", {
        consumerId: "consumer-jordan",
        reports: jordanReports(),
      }),
    );
    expect(bare.status).toBe(403);
    expect(listAudits().some((r) => r.consumerId === "consumer-jordan")).toBe(false);
    expect(listTrackingLogs().length).toBe(0);
    // A foreign session is refused too.
    const foreign = createSession("consumer-someone-else");
    const foreignRes = await postAuditRun(
      postJson("http://localhost/api/audit/run", {
        consumerId: "consumer-jordan",
        sessionId: foreign.id,
        reports: jordanReports(),
      }),
    );
    expect(foreignRes.status).toBe(403);
    expect(listAudits().some((r) => r.consumerId === "consumer-jordan")).toBe(false);
    // The owning session persists exactly as before: run stored
    // under the real consumer id, tracking log opened, shape
    // unchanged.
    const session = createSession("consumer-jordan");
    const res = await postAuditRun(
      postJson("http://localhost/api/audit/run", {
        consumerId: "consumer-jordan",
        sessionId: session.id,
        reports: jordanReports(),
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      id: string;
      auditLabel: string;
      persisted?: boolean;
      cardsByGroup?: unknown;
      modelCalls: number;
    };
    // Exact shape as today: no page-path fields leak into persisted runs.
    expect("persisted" in body).toBe(false);
    expect("cardsByGroup" in body).toBe(false);
    expect(listAudits().some((r) => r.id === body.id && r.consumerId === "consumer-jordan")).toBe(true);
    expect(listTrackingLogs().some((l) => l.auditRunId === body.id)).toBe(true);
  });

  it("session path: run stored, tracking log opened, session records auditRunId", async () => {
    const session = createSession("consumer-jordan");
    session.reportDocuments = jordanReports();
    session.extractionStatus = "ready";
    const res = await postAuditRun(
      postJson("http://localhost/api/audit/run", { sessionId: session.id }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string; persisted?: boolean };
    expect("persisted" in body).toBe(false);
    expect(getSession(session.id)?.auditRunId).toBe(body.id);
    expect(listAudits().some((r) => r.id === body.id && r.consumerId === "consumer-jordan")).toBe(true);
    expect(listTrackingLogs().some((l) => l.auditRunId === body.id)).toBe(true);
  });

  it("the literal shared id is refused with 400 on the persisted path", async () => {
    const res = await postAuditRun(
      postJson("http://localhost/api/audit/run", {
        consumerId: "ui-consumer",
        reports: jordanReports(),
      }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("ui-consumer");
    expect(listAudits().some((r) => r.consumerId === "ui-consumer")).toBe(false);
  });

  it("a missing consumerId is still 400 unless persist:false is explicit", async () => {
    const res = await postAuditRun(
      postJson("http://localhost/api/audit/run", { reports: jordanReports() }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("consumerId is required.");
  });
});

describe("audit page — no shared id, not-saved copy, data-driven summary", () => {
  function readPage(): string {
    return fs.readFileSync(path.resolve(__dirname, "../app/audit/page.tsx"), "utf-8");
  }

  it("never sends the shared fake id; runs with persist:false and says the audit is not saved", () => {
    const src = readPage();
    expect(src).not.toContain("ui-consumer");
    expect(src).toContain("persist: false");
    expect(src).toContain("This audit is not saved — run it from your onboarding session to keep it.");
  });

  it("names the v2.0 audit and renders its FINAL REPORT from the run data", () => {
    const src = readPage();
    expect(src).toContain("Audit: Forensic Auditor v2.0; model calls: {summary.modelCalls}.");
    expect(src).toContain("<ForensicV2Report view={summary.v2Report} />");
    expect(src).not.toContain("Second-pass model review:");
    expect(src).not.toContain("deterministic rules only");
  });

  it("uses the inline grouped cards for unsaved runs", () => {
    const src = readPage();
    expect(src).toContain("cardsByGroup");
    expect(src).toContain("findingCardsByGroup");
  });
});
