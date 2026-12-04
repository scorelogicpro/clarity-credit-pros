import { describe, it, expect } from "vitest";
import { truthStateFor, mayAllege } from "@/lib/foundation/truth-state";
import { maskAccountNumber, looksLikeFullSsn, scrubForLog } from "@/lib/foundation/masking";
import { isConsentActive, hasTransmissionAuthorization, type ConsentRecord } from "@/lib/foundation/consent";
import { appendAuditEntry, verifyAuditChain } from "@/lib/foundation/audit";
import { mailReadiness, type StoredDocument } from "@/lib/foundation/documents";
import { assertStatusIsolation, FREEZE_STATUSES, DISPUTE_STATUSES } from "@/lib/foundation/permissions";
import { isVaultConfigured, storeSecret } from "@/lib/foundation/vault";
import { getIntegrationStatus } from "@/lib/integrations/status";
import { mayCite, citableAuthorities, LEGAL_AUTHORITIES } from "@/lib/legal/authorities";

describe("Session 0 — truth state (I.4)", () => {
  it("REPORT-SHOWN is confirmed only as reported, never as true", () => {
    const t = truthStateFor("REPORT-SHOWN", "CONFIRMED");
    expect(t.confirmedAs).toContain("reported");
    expect(mayAllege(t)).toBe(true); // reported facts may be stated as reported
  });
  it("an AI inference can never be alleged", () => {
    const t = truthStateFor("AI_INFERENCE", "UNCONFIRMED");
    expect(mayAllege(t)).toBe(false);
    expect(t.confirmationState).toBe("UNCONFIRMED");
  });
});

describe("Session 0 — masking (I.7)", () => {
  it("masks account numbers to last four", () => {
    expect(maskAccountNumber("1234567890")).toBe("•••• 7890");
  });
  it("detects and refuses to log a full SSN", () => {
    expect(looksLikeFullSsn("123-45-6789")).toBe(true);
    expect(() => scrubForLog("ssn 123-45-6789")).toThrow();
  });
});

describe("Session 0 — consent ledger (I.10)", () => {
  const active: ConsentRecord = {
    id: "c1", consumerId: "consumer-1", scope: "mailing_dispute_package",
    granted: true, grantedAt: "2026-11-17T00:00:00.000Z", revokedAt: null,
    destination: "Equifax", documentIds: ["doc-1"],
  };
  it("an active consent is active; a revoked one is not", () => {
    expect(isConsentActive(active)).toBe(true);
    expect(isConsentActive({ ...active, revokedAt: "2026-11-17T01:00:00.000Z" })).toBe(false);
  });
  it("a transmission needs matching destination + document list (test 9)", () => {
    expect(hasTransmissionAuthorization([active], "mailing_dispute_package", "Equifax", ["doc-1"])).toBe(true);
    expect(hasTransmissionAuthorization([active], "mailing_dispute_package", "Experian", ["doc-1"])).toBe(false);
    expect(hasTransmissionAuthorization([active], "mailing_dispute_package", "Equifax", ["doc-2"])).toBe(false);
  });
});

describe("Session 0 — append-only audit log (I.5)", () => {
  it("hash chain verifies, and tampering breaks it", () => {
    let log = appendAuditEntry([], { consumerId: "c1", actor: "system", action: "session0.start", sourceRecord: null, targetRecord: null, detail: "start" });
    log = appendAuditEntry(log, { consumerId: "c1", actor: "system", action: "session0.check", sourceRecord: null, targetRecord: null, detail: "check" });
    expect(verifyAuditChain(log)).toBe(true);
    const tampered = [...log];
    tampered[0] = { ...tampered[0], detail: "forged" };
    expect(verifyAuditChain(tampered)).toBe(false);
  });
});

describe("Session 0 — documents (test 7)", () => {
  it("a letter without identity enclosures is DRAFT — NOT MAIL-READY", () => {
    const doc: StoredDocument = { id: "d1", consumerId: "c1", kind: "dispute_letter", version: 1, itemIds: ["AC-0001"], title: "Letter", hasIdentityEnclosures: false, createdAt: "2026-11-17T00:00:00.000Z" };
    expect(mailReadiness(doc)).toBe("DRAFT — NOT MAIL-READY: identity enclosures outstanding");
    expect(mailReadiness({ ...doc, hasIdentityEnclosures: true })).toBe("MAIL-READY");
  });
});

describe("Session 0 — status isolation (I.6, test 15)", () => {
  it("dispute and freeze status vocabularies are disjoint", () => {
    expect(DISPUTE_STATUSES.length).toBe(5);
    expect(FREEZE_STATUSES.length).toBe(20);
    const overlap = DISPUTE_STATUSES.filter((s) => (FREEZE_STATUSES as readonly string[]).includes(s));
    expect(overlap).toEqual([]);
    expect(() => assertStatusIsolation("Not Started", "FREEZE_CONFIRMED")).not.toThrow();
  });
});

describe("Session 0 — vault + integrations (Awaiting Integration)", () => {
  it("vault is not configured without a key, and storing refuses", () => {
    expect(isVaultConfigured()).toBe(false);
    expect(() => storeSecret("ssn", "c1")).toThrow(/not configured/);
  });
  it("Stripe is NOT_CONFIGURED and billing stays off", () => {
    const stripe = getIntegrationStatus().find((i) => i.name.startsWith("Stripe"));
    expect(stripe?.state).toBe("NOT_CONFIGURED");
  });
  it("all integrations are unconfigured in a clean environment", () => {
    for (const i of getIntegrationStatus()) {
      expect(["NOT_CONFIGURED", "CONFIGURED_UNVERIFIED"]).toContain(i.state);
    }
  });
});

describe("Session 0 — legal authority library (§8)", () => {
  it("unverified cases may never be cited", () => {
    expect(mayCite("case-richardson")).toBe(false);
    expect(mayCite("case-white-transunion")).toBe(false);
    expect(mayCite("fcra-1681i")).toBe(true);
    expect(mayCite("case-safeco-burr")).toBe(true);
  });
  it("every citable row is verified, and unverified rows are exactly the two named in §8", () => {
    const unverified = LEGAL_AUTHORITIES.filter((a) => !a.verified).map((a) => a.id).sort();
    expect(unverified).toEqual(["case-richardson", "case-white-transunion"]);
    expect(citableAuthorities().every((a) => a.verified)).toBe(true);
  });
});
