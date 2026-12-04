/**
 * Tier 1 — foundation gaps (GAP-AUDIT-REPORT.md, Tier 1 section).
 *
 * Every test asserts the SPEC, never the old deviation. Verification
 * uses synthetic fixtures only (Jordan Lee / 123 Main St / Springfield
 * IL 62701 convention) — no real consumer data anywhere, no real API
 * call (the Anthropic client is tested against a fake fetch, exactly
 * as in tests/anthropic-client.test.ts), nothing pushed or deployed.
 * Test 33 is NOT scored here and must never pass on synthetic data.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  __resetAnthropicForTests,
  __setAnthropicFetchForTests,
} from "@/lib/integrations/anthropic-client";
import {
  attemptModelCall,
  buildSystemPrompt,
  PART_I_CHARTER,
  type StepRenderInput,
} from "@/lib/onboarding/model";
import { EMPTY_PROFILE } from "@/lib/onboarding/profile";
import {
  decryptForJob,
  hasSecret,
  isVaultConfigured,
  storeSecret,
  VaultNotConfiguredError,
  __clearVaultForTests,
} from "@/lib/foundation/vault";
import {
  getAgencyCredentialRef,
  registerAgencyCredential,
} from "@/lib/freeze/management";
import {
  CONSENT_SCOPES,
  getConsent,
  hasTransmissionAuthorization,
  isConsentActive,
  listConsents,
  recordConsent,
  revokeConsent,
  __clearConsentLedgerForTests,
} from "@/lib/foundation/consent";
import { aiAgentHasScope, assertAiAgentScope } from "@/lib/foundation/permissions";
import { LEGAL_AUTHORITIES, mayCite } from "@/lib/legal/authorities";
import { addAuthority } from "@/lib/staff/admin";
import { getStaffMember } from "@/lib/staff/store";
import { redactText, scanForIdentifiers } from "@/lib/fixture-runner/redaction";
import {
  runFixture,
  scoreManifest,
  type FixtureManifest,
} from "@/lib/fixture-runner/runner";
import { assignPermanentId, mergeExtractionRows } from "@/lib/onboarding/upload";
import type { ExtractionRow } from "@/lib/onboarding/first-look";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { POST as postConsent, GET as getConsentRoute } from "@/app/api/onboarding/consent/route";
import { POST as postUpload } from "@/app/api/onboarding/upload/route";

/** Synthetic identity (the repo's fixture convention). */
const IDENTITY = {
  fullName: "Jordan Lee",
  address: "123 Main St, Springfield, IL 62701",
  reportNumber: "EX-2026-884210",
  dateOfBirth: "1990-01-02",
};

const NO_FLAGS = {
  needs_human: false,
  identity_theft: false,
  active_lawsuit: false,
  bankruptcy: false,
  time_sensitive_deadline: false,
};

/** A valid II.5 JSON object for the welcome step (same shape as
 *  tests/anthropic-client.test.ts VALID_WELCOME_JSON). */
const VALID_WELCOME_JSON = {
  headline: "Your credit, enforced the right way",
  message:
    "Every item on your credit report must be accurate, complete, and verifiable, and federal law gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you.\n\nSetup takes about four minutes and has seven short steps. Your answers shape your plan, so the items that matter most to your goal are worked first. You can skip any step and come back later. Nothing is final until you have reviewed it, and nothing is sent anywhere without your say-so.",
  avatar_script:
    "Every item on your credit report must be accurate, complete, and verifiable, and federal law gives you the right to dispute anything that is not. You are not asking for a favor. You are using a right the law already gives you.",
  key_points: [
    "Every item must be accurate and verifiable",
    "You have the right to dispute what is not",
    "Setup takes about four minutes",
  ],
  next_question: "What is the main thing better credit does for you?",
  input_type: "single_select",
  quick_replies: ["Buy a home", "Get a car", "Lower my rates", "Rent a place", "Business funding", "Fix errors"],
  input_placeholder: "",
  action_items: [],
  first_look_line: "",
  encouragement: "You are starting with the facts on your side.",
  cta_label: "Start my plan",
  minutes_remaining: 4,
  captured_profile: {
    goal_category: "unknown",
    goal_summary: "",
    target_timeline: "unknown",
    documents_ready: [],
    problem_types: [],
    update_preference: "unknown",
    experience_level: "unknown",
    sentiment: "neutral",
    notes_for_team: "",
  },
  flags: { ...NO_FLAGS },
};

function anthropicOkResponse(text: string) {
  return {
    ok: true,
    status: 200,
    text: async () =>
      JSON.stringify({
        id: "msg_test",
        type: "message",
        role: "assistant",
        model: "claude-sonnet-5-5",
        content: [{ type: "text", text }],
        usage: { input_tokens: 1200, output_tokens: 180 },
      }),
  };
}

function welcomeInput(overrides: Partial<StepRenderInput> = {}): StepRenderInput {
  return {
    stepId: "welcome",
    previousResponses: {},
    latestInput: "",
    quickReplies: [],
    firstLook: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// S0-02 — identity vault: real AES-256-GCM encryption
// ---------------------------------------------------------------------------

describe("S0-02 — identity vault (I.5, I.7, I.10)", () => {
  const TEST_KEY = "0123456789abcdef".repeat(4); // 64 hex chars = 32 raw key bytes
  let savedKey: string | undefined;

  beforeEach(() => {
    savedKey = process.env.VAULT_ENCRYPTION_KEY;
    process.env.VAULT_ENCRYPTION_KEY = TEST_KEY;
    __clearVaultForTests();
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.VAULT_ENCRYPTION_KEY;
    else process.env.VAULT_ENCRYPTION_KEY = savedKey;
    __clearVaultForTests();
  });

  it("stores encrypted and decrypts only inside a document-render or submission job", () => {
    expect(isVaultConfigured()).toBe(true);
    const ref = storeSecret("portal_credential", "consumer-1", "synthetic-credential-value");
    expect(ref.ref).toMatch(/^vault_portal_credential_[0-9a-f]+$/);
    expect(ref.ref).not.toContain("synthetic-credential-value");
    expect(hasSecret(ref.ref)).toBe(true);
    expect(decryptForJob(ref.ref, "document_render")).toBe("synthetic-credential-value");
    expect(decryptForJob(ref.ref, "submission")).toBe("synthetic-credential-value");
  });

  it("two stores of the same value get different references (random IV) and both decrypt", () => {
    const a = storeSecret("provider_token", "consumer-1", "same-value");
    const b = storeSecret("provider_token", "consumer-1", "same-value");
    expect(a.ref).not.toBe(b.ref);
    expect(decryptForJob(a.ref, "submission")).toBe("same-value");
    expect(decryptForJob(b.ref, "submission")).toBe("same-value");
  });

  it("decrypt refuses any purpose other than the two allowed jobs", () => {
    const ref = storeSecret("ssn", "consumer-1", "synthetic-secret");
    expect(() => decryptForJob(ref.ref, "read" as never)).toThrow(/only inside a document-render or submission job/);
    expect(() => decryptForJob(ref.ref, "export" as never)).toThrow(/only inside a document-render or submission job/);
    expect(() => decryptForJob("vault_ssn_does-not-exist", "submission")).toThrow(/No vault secret/);
  });

  it("decrypt fails when the key changes (wrong key or tampered ciphertext)", () => {
    const ref = storeSecret("ssn", "consumer-1", "synthetic-secret");
    process.env.VAULT_ENCRYPTION_KEY = "fedcba9876543210".repeat(4);
    expect(() => decryptForJob(ref.ref, "submission")).toThrow(/wrong key or tampered/);
  });

  it("refuses cleanly when no key is configured, and stores nothing", () => {
    delete process.env.VAULT_ENCRYPTION_KEY;
    expect(isVaultConfigured()).toBe(false);
    expect(() => storeSecret("ssn", "consumer-1", "synthetic-secret")).toThrow(VaultNotConfiguredError);
    expect(() => storeSecret("ssn", "consumer-1", "synthetic-secret")).toThrow(/not configured/);
  });

  it("freeze credential registration stores a portal credential in the vault and returns only the reference", () => {
    const result = registerAgencyCredential({
      consumerId: "consumer-1",
      agencyId: "sagestream",
      kind: "portal_credential",
      value: "synthetic-portal-credential",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.ref).not.toContain("synthetic-portal-credential");
    expect(getAgencyCredentialRef("consumer-1", "sagestream", "portal_credential")).toBe(result.ref);
    expect(decryptForJob(result.ref, "submission")).toBe("synthetic-portal-credential");
    expect(
      registerAgencyCredential({ consumerId: "consumer-1", agencyId: "sagestream", kind: "portal_credential", value: "" }),
    ).toEqual({ ok: false, reason: "A credential value is required." });
  });
});

// ---------------------------------------------------------------------------
// S0-03 — consent ledger: record / revoke / list + capture step
// ---------------------------------------------------------------------------

describe("S0-03 — consent ledger (I.6, I.10)", () => {
  beforeEach(() => {
    __clearConsentLedgerForTests();
    __clearStoreForTests();
  });
  afterEach(() => {
    __clearConsentLedgerForTests();
    __clearStoreForTests();
  });

  it("records, lists, and revokes a consent; the record stays auditable", () => {
    const record = recordConsent({ consumerId: "consumer-1", scope: "credit_report_upload_and_analysis" });
    expect(record.granted).toBe(true);
    expect(record.revokedAt).toBeNull();
    expect(isConsentActive(record)).toBe(true);
    expect(listConsents("consumer-1")).toHaveLength(1);
    expect(getConsent(record.id)).toBe(record);
    const revoked = revokeConsent(record.id);
    expect(revoked?.revokedAt).not.toBeNull();
    expect(isConsentActive(revoked!)).toBe(false);
    expect(listConsents("consumer-1")).toHaveLength(1); // revoked, not deleted
    expect(revokeConsent(record.id)).toBeNull(); // already revoked
    expect(revokeConsent("consent_does-not-exist")).toBeNull();
  });

  it("recording the same active consent twice returns the same record (no duplicates)", () => {
    const a = recordConsent({ consumerId: "consumer-1", scope: "identity_document_processing" });
    const b = recordConsent({ consumerId: "consumer-1", scope: "identity_document_processing" });
    expect(b.id).toBe(a.id);
    expect(listConsents("consumer-1")).toHaveLength(1);
  });

  it("rejects a scope outside the 11 I.10 scopes", () => {
    expect(() =>
      recordConsent({ consumerId: "consumer-1", scope: "send_everything" as never }),
    ).toThrow(/Unknown consent scope/);
    expect(CONSENT_SCOPES).toHaveLength(11);
  });

  it("a recorded transmission consent satisfies the test-9 check", () => {
    recordConsent({
      consumerId: "consumer-1",
      scope: "mailing_dispute_package",
      destination: "Equifax",
      documentIds: ["doc-1"],
    });
    const records = listConsents("consumer-1");
    expect(hasTransmissionAuthorization(records, "mailing_dispute_package", "Equifax", ["doc-1"])).toBe(true);
    expect(hasTransmissionAuthorization(records, "mailing_dispute_package", "Experian", ["doc-1"])).toBe(false);
  });

  it("the consent route records preparation consents and refuses a transmission consent without destination + documents", async () => {
    const session = createSession("consumer-1");
    const ok = await postConsent(
      new Request("http://localhost/api/onboarding/consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId: session.id,
          consents: [
            { scope: "identity_document_processing" },
            { scope: "dispute_document_generation" },
          ],
        }),
      }),
    );
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as { consents: { scope: string }[] };
    expect(okBody.consents.map((c) => c.scope).sort()).toEqual([
      "dispute_document_generation",
      "identity_document_processing",
    ]);
    const bad = await postConsent(
      new Request("http://localhost/api/onboarding/consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, consents: [{ scope: "mailing_dispute_package" }] }),
      }),
    );
    expect(bad.status).toBe(400);
    const listed = await getConsentRoute(new Request(`http://localhost/api/onboarding/consent?sessionId=${session.id}`));
    const listedBody = (await listed.json()) as { consents: unknown[] };
    expect(listedBody.consents).toHaveLength(2);
  });

  it("uploading a report records the upload-and-analysis consent (the upload is the granting act)", async () => {
    const session = createSession("consumer-1");
    const res = await postUpload(
      new Request("http://localhost/api/onboarding/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sessionId: session.id,
          bureau: "Experian",
          fileName: "experian.pdf",
          fileType: "application/pdf",
          fileSizeBytes: 1024,
        }),
      }),
    );
    expect(res.status).toBe(200);
    const consents = listConsents("consumer-1", "credit_report_upload_and_analysis");
    expect(consents).toHaveLength(1);
    expect(isConsentActive(consents[0])).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// S0-04 — RLS policies + AI-agent minimum scope
// ---------------------------------------------------------------------------

describe("S0-04 — RLS per-role policies + AI-agent scope (I.7)", () => {
  const sql = fs.readFileSync(
    path.resolve(__dirname, "../supabase/migrations/0009_tier1_consent_rls.sql"),
    "utf-8",
  );

  it("the consent scope CHECK names exactly the 11 I.10 scopes", () => {
    for (const scope of CONSENT_SCOPES) {
      expect(sql).toContain(`'${scope}'`);
    }
    expect(sql).toContain("consumer_authorizations_scope_check");
  });

  it("consumer own-row and staff-select policies exist for representative tables", () => {
    for (const table of ["onboarding_sessions", "consumer_authorizations", "dispute_documents", "freeze_requests", "legal_authorities"]) {
      if (table === "legal_authorities") {
        expect(sql).toContain(`on ${table} for select to authenticated`);
      } else {
        expect(sql).toContain(`on ${table} for select using (auth.uid() = consumer_id)`);
        expect(sql).toContain(`on ${table} for select using ((auth.jwt() ->> 'role') in ('case_manager', 'administrator', 'compliance_reviewer'))`);
      }
    }
    // 48 uuid-consumer tables x 5 + 6 text-consumer tables x 5 + logs 4 + snapshots 2 + reference 4 + staff-owned 8.
    expect(sql.match(/create policy/g)?.length).toBe(288);
  });

  it("no policy touches the vault, the test tables, or the ai_agent role", () => {
    const policyLines = sql.split("\n").filter((l) => l.startsWith("create policy"));
    expect(policyLines.some((l) => l.includes("freeze_credentials_vault"))).toBe(false);
    expect(policyLines.some((l) => l.includes("test_fixtures") || l.includes("test_runs"))).toBe(false);
    expect(policyLines.some((l) => l.includes("ai_agent"))).toBe(false);
  });

  it("the append-only logs get no update/delete policy in this migration", () => {
    expect(sql).not.toMatch(/on activity_log\s+for (update|delete)/i);
    expect(sql).not.toMatch(/on freeze_activity_logs\s+for (update|delete)/i);
  });

  it("the AI agent holds only its declared minimum scope per task", () => {
    expect(() => assertAiAgentScope("onboarding_render", "read:own-consumer")).not.toThrow();
    expect(() => assertAiAgentScope("onboarding_render", "write:own-audit-run")).toThrow(/does not hold scope/);
    expect(() => assertAiAgentScope("onboarding_render", "decrypt:vault")).toThrow(/does not hold scope/);
    expect(() => assertAiAgentScope("unknown_task" as never, "read:own-consumer")).toThrow(/Unknown AI-agent task/);
    expect(aiAgentHasScope("audit", "write:own-audit-run")).toBe(true);
    expect(aiAgentHasScope("audit", "write:own-freeze-submission")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// S0-05 — legal library: count, source links, verification dates, seed
// ---------------------------------------------------------------------------

describe("S0-05 — legal authority library (Part III §8)", () => {
  it("counts 41 rows (39 §8 rows + 2 dated extensions), 39 verified, 2 unverified", () => {
    expect(LEGAL_AUTHORITIES).toHaveLength(41);
    expect(LEGAL_AUTHORITIES.filter((a) => a.verified)).toHaveLength(39);
    const unverified = LEGAL_AUTHORITIES.filter((a) => !a.verified).map((a) => a.id).sort();
    expect(unverified).toEqual(["case-richardson", "case-white-transunion"]);
    // The two rows beyond §8 are the documented extension, not drift.
    expect(LEGAL_AUTHORITIES.find((a) => a.id === "fcra-1681c-1")?.verified).toBe(true);
    expect(LEGAL_AUTHORITIES.find((a) => a.id === "croa-1679")?.verified).toBe(true);
  });

  it("every verified row carries a source link and a real verification date; unverified rows carry neither", () => {
    for (const row of LEGAL_AUTHORITIES) {
      if (row.verified) {
        expect(row.sourceUrl, row.id).toMatch(/^https:\/\//);
        expect(row.verificationDate, row.id).toBe("2026-11-19");
      } else {
        expect(row.verificationDate, row.id).toBeNull();
        expect(row.sourceUrl, row.id).toBeUndefined();
      }
    }
  });

  it("the unverified rows are never citable", () => {
    expect(mayCite("case-richardson")).toBe(false);
    expect(mayCite("case-white-transunion")).toBe(false);
    expect(mayCite("fcra-1681i")).toBe(true);
  });

  it("migration 0010 seeds the DB table from the TS library, row for row", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "../supabase/migrations/0010_tier1_legal_seed.sql"),
      "utf-8",
    );
    expect(sql.match(/^insert into legal_authorities/gm)?.length).toBe(41);
    const seen = new Set<string>();
    for (const row of LEGAL_AUTHORITIES) {
      expect(sql).toContain(`('${row.id}', '${row.kind}', '${row.citation}'`);
      expect(sql).toContain(row.sourceUrl ?? "NULL");
      if (row.verified) {
        expect(sql).toContain(`true, '2026-11-19'`);
      }
      seen.add(row.id);
    }
    expect(seen.size).toBe(41);
    // Unverified rows seed as unverified with a NULL verification date.
    expect(sql).toContain(`('case-richardson', 'case', 'Richardson v. Equifax (no citation supplied)'`);
    expect(sql).toContain(`false, NULL, 'Master Prompt Part III §8', NULL,`);
  });

  it("a newly added authority starts unverified with no verification date (not a seed date)", () => {
    const adm = getStaffMember("staff-adm-1")!;
    const added = addAuthority(
      {
        id: "fcra-tier1-test-1681x",
        kind: "statute",
        citation: "15 U.S.C. § 1681x (tier-1 test row)",
        substance: "Test-only authority row added by the Tier 1 test.",
        binds: "nationwide CRAs",
        source: "Tier 1 test",
      },
      adm,
    );
    expect(added.verified).toBe(false);
    expect(added.verificationDate).toBeNull();
    expect(mayCite("fcra-tier1-test-1681x")).toBe(false);
  });

});

// ---------------------------------------------------------------------------
// S0-06 + S7-a + S7-b — redaction gate (full VIII.2a list) + scoring
// ---------------------------------------------------------------------------

describe("S0-06 — redaction gate, full VIII.2a list", () => {
  it("redacts name, address, report number, and bare DOB from identity values", () => {
    const r = redactText(
      "Jordan Lee lives at 123 Main St, Springfield, IL 62701. Report EX-2026-884210. Born 01/02/1990. Account in good standing.",
      IDENTITY,
    );
    expect(r.redactedText).not.toContain("Jordan Lee");
    expect(r.redactedText).not.toContain("123 Main St");
    expect(r.redactedText).not.toContain("Springfield");
    expect(r.redactedText).not.toContain("EX-2026-884210");
    expect(r.redactedText).not.toContain("01/02/1990");
    expect(r.redactedText).toContain("Account in good standing.");
    expect(r.violations).toEqual([]);
  });

  it("redacts a bare birthdate in any printed form, but leaves other dates alone", () => {
    const r = redactText("DOB 1990-01-02. Date opened: 03/15/2019. Balance as of 06/30/2026.", IDENTITY);
    expect(r.redactedText).not.toContain("1990-01-02");
    expect(r.redactedText).toContain("03/15/2019");
    expect(r.redactedText).toContain("06/30/2026");
    expect(r.violations).toEqual([]);
  });

  it("redacts labeled and bare 6–9-digit account numbers, but not balances", () => {
    const labeled = redactText("Account: 12345678. Balance: 250000. Past due: $1,200.", IDENTITY);
    expect(labeled.redactedText).not.toContain("12345678");
    expect(labeled.redactedText).toContain("Balance: 250000");
    expect(labeled.redactedText).toContain("Past due: $1,200.");
    expect(labeled.violations).toEqual([]);
    const bare = redactText("Reference 12345678 on file.", IDENTITY);
    expect(bare.redactedText).not.toContain("12345678");
    expect(bare.violations).toEqual([]);
  });

  it("tokenizes on the full account value: two accounts sharing a last four get different tokens", () => {
    const r = redactText("Account: 123456781234. Account: 987656781234.", IDENTITY);
    const tokens = [...r.redactedText.matchAll(/\[ACCT-[0-9a-f]+\]/g)].map((m) => m[0]);
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).not.toBe(tokens[1]);
    // The same full account reads the same across files.
    const again = redactText("Account: 123456781234.", IDENTITY);
    expect(again.redactedText).toContain(tokens[0]);
  });

  it("redacts report/confirmation numbers, phone numbers, and ID image references", () => {
    const r = redactText(
      "Confirmation Number: ABC-12345. Call 555-123-4567. Image: data:image/png;base64,iVBORw0KGgo=.",
      IDENTITY,
    );
    expect(r.redactedText).not.toContain("ABC-12345");
    expect(r.redactedText).not.toContain("555-123-4567");
    expect(r.redactedText).not.toContain("data:image");
    expect(r.violations).toEqual([]);
    expect(scanForIdentifiers("call 555-123-4567")).toContain("Phone number present");
    expect(scanForIdentifiers("see data:image/png;base64,AAAA")).toContain("ID image reference present");
    expect(scanForIdentifiers("Confirmation Number: ABC-12345")).toContain("Report/confirmation number present");
  });

  it("the scan flags a name, address, or DOB that survives redaction", () => {
    expect(scanForIdentifiers("Jordan Lee", IDENTITY)).toContain("Full name present");
    expect(scanForIdentifiers("123 Main St, Springfield, IL 62701", IDENTITY)).toContain("Full address present");
    expect(scanForIdentifiers("Born January 2, 1990", IDENTITY)).toContain("Date-of-birth pattern present");
    // Without identity values, a bare date is audit data and is not flagged.
    expect(scanForIdentifiers("Born January 2, 1990")).not.toContain("Date-of-birth pattern present");
  });
});

describe("S7-a/b — manifest scoring (VIII.3)", () => {
  const manifest: FixtureManifest = {
    id: "FX-01",
    kind: "SYNTHETIC_PLACEHOLDER",
    real: false,
    description: "Synthetic manifest shape for scorer arithmetic only.",
    proves: "scoring",
    expectedFindings: ["AC-1:status-current-with-late-marks", "AC-2:past-due-greater-than-balance"],
    expectedNoFindings: ["AC-3:clean"],
    expectedStatuses: ["Not Started"],
    expectedFlags: ["identity_theft"],
    fixtureText: "SYNTHETIC PLACEHOLDER.",
  };

  it("scores found / missed / extra, including expected-no-finding hits", () => {
    const score = scoreManifest(manifest, {
      findings: ["AC-1:status-current-with-late-marks", "AC-3:clean", "AC-9:unexpected"],
      statuses: ["Not Started"],
      flags: ["identity_theft"],
    });
    expect(score.found).toEqual(["AC-1:status-current-with-late-marks"]);
    expect(score.missed).toEqual(["AC-2:past-due-greater-than-balance"]);
    expect(score.extra).toEqual(["AC-3:clean", "AC-9:unexpected"]);
    expect(score.unexpectedNoFindings).toEqual(["AC-3:clean"]);
    expect(score.passed).toBe(false);
  });

  it("passes only on an exact match of findings, statuses, and flags", () => {
    const score = scoreManifest(manifest, {
      findings: ["AC-1:status-current-with-late-marks", "AC-2:past-due-greater-than-balance"],
      statuses: ["Not Started"],
      flags: ["identity_theft"],
    });
    expect(score.passed).toBe(true);
    const badStatus = scoreManifest(manifest, {
      findings: ["AC-1:status-current-with-late-marks", "AC-2:past-due-greater-than-balance"],
      statuses: ["Dispute Sent"],
      flags: ["identity_theft"],
    });
    expect(badStatus.passed).toBe(false);
    expect(badStatus.statusMismatches).toEqual(["Not Started", "Dispute Sent"]);
  });

  it("scores a real fixture with actual output, but never a synthetic placeholder", () => {
    const real: FixtureManifest = { ...manifest, kind: "REAL_REDACTED", real: true };
    const scored = runFixture(real, true, {
      findings: ["AC-1:status-current-with-late-marks", "AC-2:past-due-greater-than-balance"],
      statuses: ["Not Started"],
      flags: ["identity_theft"],
    });
    expect(scored.audit).toMatch(/^SCORED — found 2, missed 0, extra 0/);
    expect(scored.score?.passed).toBe(true);
    // The same actual output against the synthetic placeholder stays NOT_RUN: scoring it would be circular.
    const circular = runFixture(manifest, true, {
      findings: ["AC-1:status-current-with-late-marks", "AC-2:past-due-greater-than-balance"],
      statuses: ["Not Started"],
      flags: ["identity_theft"],
    });
    expect(circular.audit.startsWith("NOT_RUN")).toBe(true);
    expect(circular.score).toBeUndefined();
    // A real fixture without actual output is still NOT_RUN (test 33).
    expect(runFixture(real, true).audit.startsWith("NOT_RUN")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// S1-11 — permanent IDs do not collide
// ---------------------------------------------------------------------------

describe("S1-11 — permanent IDs (Part III §5; test 23)", () => {
  it("two different accounts sharing bureau, type, and last four get different IDs", () => {
    const a = assignPermanentId("Experian", "AC", "1234", "First Bank Card");
    const b = assignPermanentId("Experian", "AC", "1234", "Second Bank Card");
    expect(a).not.toBe(b);
    expect(assignPermanentId("Experian", "AC", "1234", "First Bank Card")).toBe(a);
  });

  it("the 3-argument form keeps the Session 1 hash, so existing IDs never renumber", () => {
    const legacy = assignPermanentId("Experian", "AC", "1234");
    expect(assignPermanentId("Experian", "AC", "1234")).toBe(legacy);
    expect(assignPermanentId("Experian", "AC", "1234", "First Bank Card")).not.toBe(legacy);
  });

  it("merging keeps two distinct accounts that collided on a legacy ID, and still dedupes a true re-upload", () => {
    const row = (accountName: string): ExtractionRow => ({
      permanentId: assignPermanentId("Experian", "AC", "1234"),
      bureau: "Experian",
      accountName,
      accountLastFour: "1234",
      accountType: "credit card",
      status: "current",
      category: "late",
      sourceLabel: "REPORT-SHOWN",
    });
    const merged = mergeExtractionRows([row("First Bank Card")], [row("Second Bank Card")]);
    expect(merged).toHaveLength(2);
    expect(mergeExtractionRows(merged, [row("First Bank Card")])).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// S1-02 — II.5 validation is all-or-nothing; flags are deterministic
// ---------------------------------------------------------------------------

describe("S1-02 — II.5 all-or-nothing validation + deterministic flags", () => {
  let savedKey: string | undefined;
  let savedModel: string | undefined;
  let capturedSystem = "";
  // The fake fetch answers with whatever this holds when the call runs.
  let currentJson: Record<string, unknown> = VALID_WELCOME_JSON;

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    savedModel = process.env.ANTHROPIC_MODEL;
    process.env.ANTHROPIC_API_KEY = "test-api-key-LEAK-CHECK-98765";
    delete process.env.ANTHROPIC_MODEL;
    __resetAnthropicForTests();
    capturedSystem = "";
    __setAnthropicFetchForTests(async (_url: string, init: { body: string }) => {
      try {
        capturedSystem = (JSON.parse(init.body as string).system as string) ?? "";
      } catch {
        capturedSystem = "";
      }
      return anthropicOkResponse(JSON.stringify(currentJson));
    });
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    if (savedModel === undefined) delete process.env.ANTHROPIC_MODEL;
    else process.env.ANTHROPIC_MODEL = savedModel;
    __resetAnthropicForTests();
  });

  // The fake fetch answers with whatever this holds when the call runs.
  const valid = (): Record<string, unknown> =>
    JSON.parse(JSON.stringify(VALID_WELCOME_JSON)) as Record<string, unknown>;

  it("rejects an invented enum value instead of coercing it (goal_category, sentiment)", async () => {
    const badGoal = valid();
    (badGoal.captured_profile as Record<string, unknown>).goal_category = "buy_a_yacht";
    currentJson = badGoal;
    const out = await attemptModelCall(welcomeInput(), EMPTY_PROFILE);
    expect(out).toBeNull(); // falls back to the static text

    const badSentiment = valid();
    (badSentiment.captured_profile as Record<string, unknown>).sentiment = "ecstatic";
    currentJson = badSentiment;
    expect(await attemptModelCall(welcomeInput(), EMPTY_PROFILE)).toBeNull();

    const badArray = valid();
    (badArray.captured_profile as Record<string, unknown>).documents_ready = ["photo_id", "passport"];
    currentJson = badArray;
    expect(await attemptModelCall(welcomeInput(), EMPTY_PROFILE)).toBeNull();
  });

  it("rejects an over-long goal_summary / notes_for_team instead of truncating it", async () => {
    const longGoal = valid();
    (longGoal.captured_profile as Record<string, unknown>).goal_summary =
      "one two three four five six seven eight nine ten eleven twelve thirteen";
    currentJson = longGoal;
    expect(await attemptModelCall(welcomeInput(), EMPTY_PROFILE)).toBeNull();

    const longNotes = valid();
    (longNotes.captured_profile as Record<string, unknown>).notes_for_team =
      Array.from({ length: 41 }, (_, i) => `word${i}`).join(" ");
    currentJson = longNotes;
    expect(await attemptModelCall(welcomeInput(), EMPTY_PROFILE)).toBeNull();
  });

  it("rejects prose wrapped around the JSON object, but still accepts one fenced block", async () => {
    currentJson = valid();
    // Prose around the object: the old parser extracted the braced substring.
    __setAnthropicFetchForTests(async () => anthropicOkResponse(`Here is the step JSON:\n${JSON.stringify(currentJson)}\nHope that helps.`));
    expect(await attemptModelCall(welcomeInput(), EMPTY_PROFILE)).toBeNull();

    // One fenced block whose entire content is the object is still accepted.
    __setAnthropicFetchForTests(async () => anthropicOkResponse(`\`\`\`json\n${JSON.stringify(currentJson)}\n\`\`\``));
    const out = await attemptModelCall(welcomeInput(), EMPTY_PROFILE);
    expect(out?.source).toBe("model");
  });

  it("renders the deterministic flags, never the model's own flag values", async () => {
    const modelSaysTheft = valid();
    modelSaysTheft.flags = {
      needs_human: true,
      identity_theft: true,
      active_lawsuit: true,
      bankruptcy: true,
      time_sensitive_deadline: true,
    };
    currentJson = modelSaysTheft;
    // Deterministic detection found nothing: the model must not raise identity_theft.
    const out = await attemptModelCall(welcomeInput({ deterministicFlags: { ...NO_FLAGS } }), EMPTY_PROFILE);
    expect(out?.source).toBe("model");
    expect(out?.flags).toEqual(NO_FLAGS);

    // Deterministic detection found identity theft: the model must not clear it.
    const modelSaysNothing = valid();
    modelSaysNothing.flags = { ...NO_FLAGS };
    currentJson = modelSaysNothing;
    const out2 = await attemptModelCall(
      welcomeInput({ deterministicFlags: { ...NO_FLAGS, identity_theft: true, needs_human: true } }),
      EMPTY_PROFILE,
    );
    expect(out2?.flags.identity_theft).toBe(true);
    expect(out2?.flags.needs_human).toBe(true);
    expect(out2?.flags.active_lawsuit).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// S1-01 — Part I is prepended to the onboarding model call
// ---------------------------------------------------------------------------

describe("S1-01 — Part I charter prepended (I.12)", () => {
  let savedKey: string | undefined;
  let savedModel: string | undefined;
  let capturedSystem = "";

  beforeEach(() => {
    savedKey = process.env.ANTHROPIC_API_KEY;
    savedModel = process.env.ANTHROPIC_MODEL;
    process.env.ANTHROPIC_API_KEY = "test-api-key-LEAK-CHECK-98765";
    delete process.env.ANTHROPIC_MODEL;
    __resetAnthropicForTests();
    capturedSystem = "";
    __setAnthropicFetchForTests(async (_url: string, init: { body: string }) => {
      try {
        capturedSystem = (JSON.parse(init.body as string).system as string) ?? "";
      } catch {
        capturedSystem = "";
      }
      return anthropicOkResponse(JSON.stringify(VALID_WELCOME_JSON));
    });
  });

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = savedKey;
    if (savedModel === undefined) delete process.env.ANTHROPIC_MODEL;
    else process.env.ANTHROPIC_MODEL = savedModel;
    __resetAnthropicForTests();
  });

  it("the charter carries I.3 precedence, I.4 truth-state, and I.13 rails explicitly", () => {
    expect(PART_I_CHARTER).toContain("Precedence (I.3)");
    expect(PART_I_CHARTER).toContain("Truth state (I.4)");
    expect(PART_I_CHARTER).toContain("Compliance rails (I.13)");
    expect(PART_I_CHARTER).toContain("CONSUMER-PROVIDED");
    expect(PART_I_CHARTER).toContain("1679e");
    // Compact: the onboarding call already runs near the output cap.
    expect(PART_I_CHARTER.split(/\s+/).filter(Boolean).length).toBeLessThan(400);
  });

  it("buildSystemPrompt puts the charter before the II.4 runtime prompt", () => {
    const system = buildSystemPrompt(welcomeInput(), EMPTY_PROFILE);
    expect(system).toContain(PART_I_CHARTER);
    expect(system.indexOf(PART_I_CHARTER)).toBe(0);
    expect(system.indexOf("# ROLE")).toBeGreaterThan(system.indexOf(PART_I_CHARTER));
  });

  it("the system prompt actually sent to the model starts with the charter", async () => {
    const out = await attemptModelCall(welcomeInput(), EMPTY_PROFILE);
    expect(out?.source).toBe("model");
    expect(capturedSystem.startsWith("# PART I — SYSTEM CHARTER")).toBe(true);
    expect(capturedSystem).toContain("Precedence (I.3)");
    expect(capturedSystem).toContain("Truth state (I.4)");
    expect(capturedSystem).toContain("Compliance rails (I.13)");
    expect(capturedSystem).toContain("# ROLE");
  });
});
