/**
 * Defect 6 — Command Center shows "0 of 3 reports" after an upload
 * (2026-11-21).
 *
 * Live evidence: visited after an upload but before the audit ran,
 * the Command Center showed "You have uploaded 0 of 3 reports"
 * and "Audit: Not started". Root cause: assembleInput took the
 * onboarding session from the registration map — which only the
 * fixtures/seed path ever writes — so a real consumer's session
 * was never there and the dashboard assembled with session null.
 * The dashboard route already verified ownership with the
 * session id in the query, then threw it away.
 *
 * The fix: assembleInput accepts the verified session id and uses
 * that session when it belongs to the consumer, falling back to
 * the registered session otherwise. The dashboard route passes the
 * id it verified.
 *
 * Synthetic data only (Jordan Lee). No real consumer data.
 *
 * Run: npx vitest run tests/command-center-session.test.ts
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  createSession,
  saveSession,
  __clearStoreForTests,
} from "@/lib/onboarding/store";
import { recordMergedUpload } from "@/lib/onboarding/upload";
import { assembleInput } from "@/lib/command-center/assemble";
import { buildDashboard } from "@/lib/command-center/orchestrator";
import { clearAudits } from "@/lib/audit/store";
import { clearCommandCenterStore } from "@/lib/command-center/store";

beforeEach(() => {
  __clearStoreForTests();
  clearAudits();
  clearCommandCenterStore();
});

afterEach(() => {
  __clearStoreForTests();
  clearAudits();
  clearCommandCenterStore();
});

describe("Command Center dashboard — the verified session, not the registration map", () => {
  it("an unregistered session with uploads still reports them when its id is passed", () => {
    const session = createSession("jordan-consumer");
    const { slots } = recordMergedUpload(session.uploadSlots, {
      fileName: "report.txt",
      fileType: "text/plain",
      fileSizeBytes: 100,
    });
    session.uploadSlots = slots;
    saveSession(session);
    // No registerSession call anywhere: this is the real-consumer
    // path, and the registration map is empty.
    const withoutSession = buildDashboard(assembleInput("jordan-consumer"));
    expect(withoutSession.enforcement.reportsReceived).toBe(0);
    const withSession = buildDashboard(assembleInput("jordan-consumer", undefined, session.id));
    expect(withSession.enforcement.reportsReceived).toBe(3);
    expect(withSession.enforcement.auditState).toBe("Not started");
    // The next action is no longer "upload your reports": all
    // three are in, and the audit has not run yet.
    expect(withSession.nextAction.title).not.toMatch(/uploaded 0 of 3/);
  });

  it("a session id for another consumer is ignored, and the registered session is the fallback", () => {
    const mine = createSession("jordan-consumer");
    const { slots } = recordMergedUpload(mine.uploadSlots, {
      fileName: "report.txt",
      fileType: "text/plain",
      fileSizeBytes: 100,
    });
    mine.uploadSlots = slots;
    saveSession(mine);
    const other = createSession("other-consumer");
    saveSession(other);
    const dashboard = buildDashboard(assembleInput("jordan-consumer", undefined, other.id));
    expect(dashboard.enforcement.reportsReceived).toBe(0);
  });

  it("GET /api/command-center/dashboard uses the verified session id", async () => {
    const session = createSession("jordan-consumer");
    const { slots } = recordMergedUpload(session.uploadSlots, {
      fileName: "report.txt",
      fileType: "text/plain",
      fileSizeBytes: 100,
    });
    session.uploadSlots = slots;
    saveSession(session);
    const { GET } = await import("@/app/api/command-center/dashboard/route");
    const res = await GET(
      new Request(
        `http://localhost/api/command-center/dashboard?consumerId=jordan-consumer&sessionId=${session.id}`,
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      enforcement: { reportsReceived: number; auditState: string };
      nextAction: { title: string };
    };
    expect(body.enforcement.reportsReceived).toBe(3);
    expect(body.enforcement.auditState).toBe("Not started");
    expect(body.nextAction.title).not.toMatch(/uploaded 0 of 3/);
  });
});
