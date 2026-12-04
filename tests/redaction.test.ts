import { describe, it, expect } from "vitest";
import { redactText, scanForIdentifiers, redactionGate, stableToken } from "@/lib/fixture-runner/redaction";
import { runFixture, validateManifest, type FixtureManifest } from "@/lib/fixture-runner/runner";
import fs from "fs";
import path from "path";

const placeholder = (id: string): FixtureManifest =>
  JSON.parse(
    fs.readFileSync(
      path.resolve(__dirname, `../fixtures/synthetic/${id.toLowerCase()}.placeholder.json`),
      "utf-8",
    ),
  );

describe("Redaction gate (VIII.2a)", () => {
  it("stable tokens are deterministic, so cross-bureau matching still works", () => {
    expect(stableToken("acct", "1234")).toBe(stableToken("acct", "1234"));
    expect(stableToken("acct", "1234")).not.toBe(stableToken("acct", "5678"));
  });
  it("redacts SSN, email, and phone, and the scan then passes", () => {
    const r = redactText("SSN 123-45-6789, email a@example.com, phone 555-123-4567, acct 123456789012");
    expect(r.replacements).toBeGreaterThan(0);
    expect(r.violations).toEqual([]);
    expect(scanForIdentifiers(r.redactedText)).toEqual([]);
  });
  it("the gate fails without reviewer confirmation, and passes with it on clean text", () => {
    const clean = "SYNTHETIC PLACEHOLDER. Account masked to last four: ....1234.";
    expect(redactionGate(clean, false).passed).toBe(false);
    expect(redactionGate(clean, true).passed).toBe(true);
    expect(redactionGate("SSN 123-45-6789", true).passed).toBe(false);
  });
});

describe("Fixture runner (Part VIII)", () => {
  it("all 16 placeholder manifests load, validate, and are marked synthetic", () => {
    const ids = Array.from({ length: 16 }, (_, i) => `FX-${String(i + 1).padStart(2, "0")}`);
    for (const id of ids) {
      const m = placeholder(id);
      expect(validateManifest(m)).toEqual([]);
      expect(m.real).toBe(false);
      expect(m.kind).toBe("SYNTHETIC_PLACEHOLDER");
    }
  });
  it("a fixture run reports the audit as NOT_RUN on a synthetic placeholder, with the honest reason (Session 7 fix)", () => {
    const result = runFixture(placeholder("FX-01"), true);
    expect(result.manifestValid).toBe(true);
    expect(result.redactionGatePassed).toBe(true);
    expect(result.audit).toBe(
      "NOT_RUN — synthetic placeholder: no reviewer-written expected-results manifest; scoring it would be circular (test 33 needs real redacted fixtures)",
    );
  });
});
