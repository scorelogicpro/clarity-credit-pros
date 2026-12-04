/**
 * Supabase data layer tests — post-Session 7 go-live work.
 *
 * The repository layer is tested against a fake in-memory adapter
 * (never a live database): the mirror writes typed rows + snapshots,
 * hydration rebuilds the stores, and the fallback keeps the app
 * working when Supabase is unavailable or misconfigured.
 *
 * Run: npm test (this file is part of the suite).
 */

import { describe, it, expect, beforeEach } from "vitest";
import { uuidv5, uuidFor, consumerUuid, agencyUuid } from "@/lib/foundation/uuid";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  flushPendingMirrors,
  getPersistenceMode,
  getRepositoryDiagnostics,
  isRepositoryConfigured,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import { ensureHydrated, __resetHydrationForTests } from "@/lib/integrations/hydration";
import { getIntegrationStatus } from "@/lib/integrations/status";
import {
  __clearStoreForTests,
  createSession,
  getSession,
  saveResponse,
  saveSession,
} from "@/lib/onboarding/store";
import { runAudit } from "@/lib/audit/engine";
import { clearAudits, getAudit } from "@/lib/audit/store";
import { FX_01 } from "@/lib/audit/fixtures";
import { clearFreezeStore, listFreezeRequests } from "@/lib/freeze/store";
import {
  approveAndSubmitRequest,
  generateRequest,
  runEligibility,
} from "@/lib/freeze/engine";
import {
  clearCommandCenterStore,
  getCommandCenterActivityLog,
  logCommandCenterActivity,
  verifyCommandCenterActivityLog,
} from "@/lib/command-center/store";
import { clearStaffStore } from "@/lib/staff/store";
import { __loadActivityLog as loadDocumentsLog, getActivityLog as getDocumentsLog } from "@/lib/documents/engine";

/** Minimal in-memory stand-in for Supabase (upsert / delete / select). */
class FakeAdapter implements RepositoryAdapter {
  tables = new Map<string, Map<string, Record<string, unknown>>>();
  selects = 0;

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
    this.selects += 1;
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

/** Adapter whose upserts fail until app_id is stripped (pre-0008). */
class MissingAppIdAdapter extends FakeAdapter {
  stripped = 0;

  override async upsert(table: string, row: Record<string, unknown>, onConflict = "id"): Promise<void> {
    if ("app_id" in row) {
      this.stripped += 1;
      throw new Error(`column "app_id" of relation "${table}" does not exist`);
    }
    await super.upsert(table, row, onConflict);
  }
}

/** Adapter that fails every write (outage). */
class FailingAdapter extends FakeAdapter {
  override async upsert(): Promise<void> {
    throw new Error("network down");
  }
  override async selectAll(): Promise<Record<string, unknown>[]> {
    throw new Error("network down");
  }
}

function resetAll(): void {
  __resetRepositoryForTests();
  __resetHydrationForTests();
  __clearStoreForTests();
  clearAudits();
  clearFreezeStore();
  clearCommandCenterStore();
  clearStaffStore();
  loadDocumentsLog([]);
}

beforeEach(() => {
  resetAll();
});

describe("deterministic uuids", () => {
  it("uuidv5 is deterministic, version 5, and distinct per input", () => {
    const a = uuidv5("7e37ede7-7a08-47db-94f3-24168b1288e1", "onboarding_sessions:sess_1");
    const b = uuidv5("7e37ede7-7a08-47db-94f3-24168b1288e1", "onboarding_sessions:sess_1");
    const c = uuidv5("7e37ede7-7a08-47db-94f3-24168b1288e1", "onboarding_sessions:sess_2");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a[14]).toBe("5"); // version nibble
    expect(["8", "9", "a", "b"]).toContain(a[19].toLowerCase()); // variant nibble
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("uuidFor / consumerUuid / agencyUuid are stable per (table, app id)", () => {
    expect(uuidFor("freeze_requests", "freq-00000001")).toBe(uuidFor("freeze_requests", "freq-00000001"));
    expect(uuidFor("freeze_requests", "freq-00000001")).not.toBe(uuidFor("freeze_submissions", "freq-00000001"));
    expect(consumerUuid("consumer_abc")).toBe(consumerUuid("consumer_abc"));
    expect(consumerUuid(null)).toBeNull();
    expect(agencyUuid("experian")).toBe(agencyUuid("experian"));
    expect(agencyUuid("experian")).not.toBe(agencyUuid("equifax"));
  });
});

describe("repository availability", () => {
  it("reports memory mode when no Supabase credentials are present", () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(isRepositoryConfigured()).toBe(false);
    expect(getPersistenceMode()).toBe("memory");
  });

  it("reports postgres mode with an injected adapter", () => {
    __setRepositoryAdapterForTests(new FakeAdapter());
    expect(isRepositoryConfigured()).toBe(true);
    expect(getPersistenceMode()).toBe("postgres");
  });
});

describe("status notes reflect the actual state", () => {
  it("says no credentials on file when Supabase is unconfigured", () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const supabase = getIntegrationStatus().find((i) => i.name.startsWith("Supabase"));
    expect(supabase?.state).toBe("NOT_CONFIGURED");
    expect(supabase?.note).toMatch(/no Supabase project credentials on file/);
  });

  it("says credentials are set when Supabase is configured", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key-for-test-only";
    const supabase = getIntegrationStatus().find((i) => i.name.startsWith("Supabase"));
    expect(supabase?.state).toBe("CONFIGURED_UNVERIFIED");
    expect(supabase?.note).toMatch(/Credentials are set/);
    expect(supabase?.note).not.toMatch(/no Supabase project credentials on file/);
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });
});

describe("onboarding mirror + hydration", () => {
  it("mirrors a session to typed rows and a snapshot, then hydrates it back", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const session = createSession("consumer_dl_1");
    saveResponse(
      session,
      { stepId: "goal", quickReplies: ["Buy a home"], text: "", skipped: false },
      session.profile,
      { needs_human: false, identity_theft: true, active_lawsuit: false, bankruptcy: false, time_sensitive_deadline: false },
    );
    await flushPendingMirrors();

    const sessionRows = fake.rows("onboarding_sessions");
    expect(sessionRows).toHaveLength(1);
    expect(sessionRows[0].id).toBe(uuidFor("onboarding_sessions", session.id));
    expect(sessionRows[0].app_id).toBe(session.id);
    expect(sessionRows[0].consumer_id).toBe(consumerUuid("consumer_dl_1"));
    expect(sessionRows[0].current_step).toBe("welcome");
    const responseRows = fake.rows("onboarding_responses");
    expect(responseRows).toHaveLength(1);
    expect(responseRows[0].step_id).toBe("goal");
    const flagRows = fake.rows("onboarding_flags");
    expect(flagRows.map((r) => r.flag)).toEqual(["identity_theft"]);
    const snapshots = fake.rows("record_snapshots");
    expect(snapshots.some((r) => r.aggregate === "onboarding_sessions" && r.app_id === session.id)).toBe(true);

    // Restart: clear memory, hydrate from the fake, session is back whole.
    __clearStoreForTests();
    await ensureHydrated();
    const restored = getSession(session.id);
    expect(restored?.consumerId).toBe("consumer_dl_1");
    expect(restored?.responses.goal).toBeDefined();
    expect(restored?.flags.identity_theft).toBe(true);
  });

  it("deletes a flag row when the flag turns off", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const session = createSession("consumer_dl_2");
    const flagsOn = { needs_human: false, identity_theft: true, active_lawsuit: false, bankruptcy: false, time_sensitive_deadline: false };
    const flagsOff = { needs_human: false, identity_theft: false, active_lawsuit: false, bankruptcy: false, time_sensitive_deadline: false };
    saveResponse(session, { stepId: "goal", quickReplies: [], text: "", skipped: false }, session.profile, flagsOn);
    await flushPendingMirrors();
    expect(fake.rows("onboarding_flags")).toHaveLength(1);
    saveResponse(session, { stepId: "goal", quickReplies: [], text: "changed", skipped: false }, session.profile, flagsOff);
    await flushPendingMirrors();
    expect(fake.rows("onboarding_flags")).toHaveLength(0);
  });

  it("persists direct session mutations through saveSession", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const session = createSession("consumer_dl_3");
    session.completed = true;
    session.currentStep = "complete";
    saveSession(session);
    await flushPendingMirrors();
    expect(fake.rows("onboarding_sessions")[0].current_step).toBe("complete");
    __clearStoreForTests();
    await ensureHydrated();
    expect(getSession(session.id)?.completed).toBe(true);
  });

  it("hydration runs once per process (second call does no selects)", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    await ensureHydrated();
    const selectsAfterFirst = fake.selects;
    expect(selectsAfterFirst).toBeGreaterThan(0);
    await ensureHydrated();
    expect(fake.selects).toBe(selectsAfterFirst);
  });
});

describe("audit mirror + hydration", () => {
  it("mirrors an audit run to its typed tables and hydrates it back", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const run = runAudit({ consumerId: "consumer_dl_audit", reports: FX_01 });
    expect(run.findings.length).toBeGreaterThan(0);
    await flushPendingMirrors();

    expect(fake.rows("audit_runs")).toHaveLength(1);
    expect(fake.rows("audit_runs")[0].id).toBe(run.id);
    expect(fake.rows("credit_reports").length).toBeGreaterThan(0);
    expect(fake.rows("report_items").length).toBe(run.items.length);
    expect(fake.rows("findings").length).toBe(run.findings.length);
    expect(fake.rows("audit_deliverables").length).toBe(8);
    expect(fake.rows("audit_account_cards").length).toBe(run.cards.length);
    expect(fake.rows("record_snapshots").some((r) => r.aggregate === "audit_runs" && r.app_id === run.id)).toBe(true);

    clearAudits();
    await ensureHydrated();
    const restored = getAudit(run.id);
    expect(restored).toBeDefined();
    expect(restored?.findings.length).toBe(run.findings.length);
    expect(restored?.items.length).toBe(run.items.length);
    expect(restored?.deliverables.executiveSummary.accountsExamined).toBe(
      run.deliverables.executiveSummary.accountsExamined,
    );
  });
});

describe("freeze mirror, hydration, and counter reseed", () => {
  const CONSUMER = "consumer_dl_freeze";
  const profile = {
    consumerId: CONSUMER,
    legalFirstName: "Test",
    legalLastName: "Consumer",
    previousNames: [],
    currentAddress: "1 Test Way, Testville, TX 75001",
    previousAddresses: [],
    dateOfBirth: "1990-01-01",
    email: "test@example.invalid",
    telephone: "555-0100",
    stateOfResidence: "TX",
    identityTheftOccurred: false,
    ftcIdentityTheftReport: false,
    policeReport: false,
    selectedAgencyIds: ["experian"],
    reusedFields: [],
    pendingApplication: false,
    timingNoticeAcknowledged: false,
    goalCategory: null,
    ssnLastFour: "1234",
    prepareAuthorized: true,
    submitAuthorized: true,
    prepareAuthorizationId: null,
    submitAuthorizationId: null,
  };

  it("mirrors a submitted freeze request and hydrates it back", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "experian" });
    const generated = generateRequest({
      consumerId: CONSUMER,
      agencyId: "experian",
      template: "A",
      profile,
      assessmentId: assessment.id,
      consumerProvidedDestination: "https://www.experian.com/freeze (consumer-verified)",
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) throw new Error("generation failed in test");
    const submitted = approveAndSubmitRequest({
      requestId: generated.request.id,
      consumerId: CONSUMER,
      channel: "consumer-action",
      authorizations: [
        {
          id: "auth-dl-1",
          consumerId: CONSUMER,
          scope: "external_submission",
          granted: true,
          grantedAt: new Date().toISOString(),
          revokedAt: null,
          destination: generated.request.destination,
          documentIds: [generated.request.id],
        },
      ],
    });
    expect(submitted.ok).toBe(true);
    await flushPendingMirrors();

    expect(fake.rows("freeze_requests")).toHaveLength(1);
    expect(fake.rows("freeze_requests")[0].app_id).toBe(generated.request.id);
    expect(fake.rows("freeze_requests")[0].agency_id).toBe(agencyUuid("experian"));
    expect(fake.rows("freeze_submissions")).toHaveLength(1);
    expect(fake.rows("consumer_authorizations")).toHaveLength(1);
    expect(fake.rows("specialty_agencies").length).toBe(0); // seeded by hydration, not by the mirror

    clearFreezeStore();
    await ensureHydrated();
    // The directory seed ran during hydration.
    expect(fake.rows("specialty_agencies").length).toBe(18);
    const restored = listFreezeRequests();
    expect(restored).toHaveLength(1);
    expect(restored[0].id).toBe(generated.request.id);
    expect(restored[0].agencyId).toBe("experian");
    expect(restored[0].status).toBe("SUBMITTED");
  });

  it("never reuses a freeze request id after hydration (counter reseed)", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: "experian" });
    const generated = generateRequest({
      consumerId: CONSUMER,
      agencyId: "experian",
      template: "A",
      profile,
      assessmentId: assessment.id,
      consumerProvidedDestination: "https://www.experian.com/freeze (consumer-verified)",
    });
    expect(generated.ok).toBe(true);
    if (!generated.ok) throw new Error("generation failed in test");
    const firstId = generated.request.id;
    await flushPendingMirrors();

    // Restart: clear memory, hydrate, then generate another request.
    clearFreezeStore();
    await ensureHydrated();
    expect(listFreezeRequests().map((r) => r.id)).toContain(firstId);
    const assessment2 = runEligibility({ consumerId: CONSUMER, agencyId: "equifax" });
    const generated2 = generateRequest({
      consumerId: CONSUMER,
      agencyId: "equifax",
      template: "A",
      profile,
      assessmentId: assessment2.id,
      consumerProvidedDestination: "https://www.equifax.com/freeze (consumer-verified)",
    });
    expect(generated2.ok).toBe(true);
    if (!generated2.ok) throw new Error("second generation failed in test");
    expect(generated2.request.id).not.toBe(firstId);
    // Counters are sequential: the second id sorts after the first.
    expect(generated2.request.id > firstId).toBe(true);
  });
});

describe("activity log mirror + hydration", () => {
  it("mirrors a command-center log entry and restores the chain", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    logCommandCenterActivity({
      consumerId: "consumer_dl_log",
      actor: "consumer",
      action: "notification_preferences_updated",
      sourceRecord: "prefs",
      targetRecord: "prefs",
      detail: "Preferences updated in test.",
    });
    await flushPendingMirrors();
    const rows = fake.rows("activity_log");
    expect(rows).toHaveLength(1);
    expect(rows[0].action).toBe("notification_preferences_updated");
    expect(rows[0].app_id).toBe("command-center:audit-1");
    // The whole-log snapshot is the exact copy (app ids + hashes).
    const snapshots = fake.rows("record_snapshots").filter((r) => r.aggregate === "activity_log");
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].app_id).toBe("command-center");
    expect((snapshots[0].snapshot as { entries: Array<{ consumerId: string }> }).entries[0].consumerId).toBe(
      "consumer_dl_log",
    );

    clearCommandCenterStore();
    await ensureHydrated();
    const restored = getCommandCenterActivityLog();
    expect(restored).toHaveLength(1);
    expect(restored[0].action).toBe("notification_preferences_updated");
    expect(restored[0].id).toBe("audit-1");
    expect(restored[0].consumerId).toBe("consumer_dl_log");
    expect(verifyCommandCenterActivityLog()).toBe(true);
  });

  it("rebuilds the chain from typed rows when the snapshot is missing", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    // A profile row is needed for the typed path: the consumer uuid
    // resolves back to the app id through the profile index.
    createSession("consumer_dl_log");
    logCommandCenterActivity({
      consumerId: "consumer_dl_log",
      actor: "consumer",
      action: "notification_preferences_updated",
      sourceRecord: "prefs",
      targetRecord: "prefs",
      detail: "Preferences updated in test.",
    });
    await flushPendingMirrors();
    expect(fake.rows("activity_log")).toHaveLength(1);
    // Simulate a failed snapshot write: drop only the log snapshot.
    fake.tables.get("record_snapshots")?.delete("activity_log:command-center");

    clearCommandCenterStore();
    await ensureHydrated();
    const restored = getCommandCenterActivityLog();
    expect(restored).toHaveLength(1);
    expect(restored[0].consumerId).toBe("consumer_dl_log");
    expect(verifyCommandCenterActivityLog()).toBe(true);
  });

  it("mirrors documents-engine log entries to the shared activity log", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const before = getDocumentsLog().length;
    // prepareConfirmationSet logs "confirmation_set_created".
    const run = runAudit({ consumerId: "consumer_dl_doclog", reports: FX_01 });
    const { prepareConfirmationSet } = await import("@/lib/documents/engine");
    prepareConfirmationSet(run, "consumer_dl_doclog");
    await flushPendingMirrors();
    expect(getDocumentsLog().length).toBe(before + 1);
    const rows = fake.rows("activity_log").filter((r) => r.action === "confirmation_set_created");
    expect(rows).toHaveLength(1);
    expect(rows[0].app_id).toBe(`documents:audit-${before + 1}`);
  });
});

describe("fallback behaviour", () => {
  it("a failing adapter never breaks the store (in-memory stays authoritative)", async () => {
    __setRepositoryAdapterForTests(new FailingAdapter());
    const session = createSession("consumer_dl_fail");
    expect(getSession(session.id)).toBeDefined();
    await flushPendingMirrors();
    expect(getSession(session.id)?.consumerId).toBe("consumer_dl_fail");
    expect(getRepositoryDiagnostics().length).toBeGreaterThan(0);
    // Still postgres mode (an adapter is configured); the failure is
    // recorded, not thrown.
    expect(getPersistenceMode()).toBe("postgres");
  });

  it("ensureHydrated never rejects when Supabase is down", async () => {
    __setRepositoryAdapterForTests(new FailingAdapter());
    await expect(ensureHydrated()).resolves.toBeUndefined();
    expect(getSession("missing")).toBeUndefined();
  });

  it("a missing app_id column degrades to mirroring without it (pre-0008)", async () => {
    const fake = new MissingAppIdAdapter();
    __setRepositoryAdapterForTests(fake);
    const session = createSession("consumer_dl_noappid");
    await flushPendingMirrors();
    // The row was still written, without app_id.
    const rows = fake.rows("onboarding_sessions");
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty("app_id");
    expect(rows[0].id).toBe(uuidFor("onboarding_sessions", session.id));
    // One diagnostic explains the degradation.
    expect(getRepositoryDiagnostics().some((d) => d.message.includes("migration 0008"))).toBe(true);
    // The second save does not retry the failing shape.
    const strippedBefore = fake.stripped;
    saveSession(session);
    await flushPendingMirrors();
    expect(fake.stripped).toBe(strippedBefore);
  });

  it("fixture-style suspension keeps synthetic data out of Postgres", async () => {
    const fake = new FakeAdapter();
    __setRepositoryAdapterForTests(fake);
    const { suspendMirror, resumeMirror } = await import("@/lib/integrations/supabase-client");
    suspendMirror();
    try {
      createSession("consumer_fixture");
    } finally {
      resumeMirror();
    }
    await flushPendingMirrors();
    expect(fake.rows("onboarding_sessions")).toHaveLength(0);
    expect(fake.rows("record_snapshots")).toHaveLength(0);
  });
});
