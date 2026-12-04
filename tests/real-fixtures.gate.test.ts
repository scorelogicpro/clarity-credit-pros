/**
 * Test 33 gate — Phase 2, item 8 (Master Prompt Part VIII, test 33).
 *
 * This test is NOT part of the default `npm test` suite: it stays
 * RED until real redacted fixtures are dropped into
 * `fixtures/real/`, and the main suite must stay green without
 * them. Run it on its own:
 *
 *   npm run test:real-fixtures
 *
 * While `fixtures/real/` holds no `*.json` manifests the test
 * FAILS with the clear message "No real fixtures" and the exact
 * next step (drop redacted FX-01–FX-16 manifests in, per
 * fixtures/real/README.md). Once manifests are present it
 * validates each one — kind REAL_REDACTED, real: true, manifest
 * structure valid, redaction gate passed — and refuses any file
 * that is actually synthetic (a SYNTHETIC_PLACEHOLDER in real/
 * fails the gate: mislabelled data must never pass as real).
 *
 * Scoring against actual build output is the runner's job
 * (runFixture with actuals) and is NOT asserted here: the gate
 * turns green when real fixtures exist and are valid. Full
 * FX-01–FX-16 coverage is reported, not required — a partial set
 * still passes the gate, and the report says which FX ids are
 * still missing.
 *
 * Real fixtures are redacted consumer reports supplied by the
 * owner with a consent/ownership record. They never appear in a
 * consumer account or a production count, and they are never
 * fabricated here: this file invents no fixture data.
 */

import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { runAllFixtures, validateManifest, type FixtureManifest } from "@/lib/fixture-runner/runner";

const ROOT = path.resolve(__dirname, "..");
const REAL_DIR = path.join(ROOT, "fixtures/real");
const EXPECTED_IDS = Array.from({ length: 16 }, (_, i) => `FX-${String(i + 1).padStart(2, "0")}`);

function loadRealManifests(): FixtureManifest[] {
  if (!fs.existsSync(REAL_DIR)) return [];
  return fs
    .readdirSync(REAL_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(fs.readFileSync(path.join(REAL_DIR, f), "utf-8")) as FixtureManifest);
}

describe("test 33 gate — real redacted fixtures", () => {
  it("fails with 'No real fixtures' while fixtures/real/ is empty; validates every real manifest once present", () => {
    const manifests = loadRealManifests();
    expect(
      manifests.length,
      "No real fixtures: fixtures/real/ is empty. Test 33 (Part VIII) cannot run until real redacted " +
        "FX-01–FX-16 manifests are dropped into fixtures/real/ — see fixtures/real/README.md. " +
        "Synthetic placeholders in fixtures/synthetic/ do not count: scoring them would be circular.",
    ).toBeGreaterThan(0);

    const presentIds = new Set<string>();
    for (const manifest of manifests) {
      expect(
        manifest.kind,
        `${manifest.id}: a file in fixtures/real/ must be kind REAL_REDACTED, not ${manifest.kind} — mislabelled data must never pass as real.`,
      ).toBe("REAL_REDACTED");
      expect(manifest.real, `${manifest.id}: real must be true in fixtures/real/.`).toBe(true);
      presentIds.add(manifest.id);
      const problems = validateManifest(manifest);
      expect(problems, `${manifest.id}: manifest is invalid: ${problems.join("; ")}`).toEqual([]);
    }

    // Every manifest must pass the redaction gate (VIII.2a): no
    // live SSN, DOB, email, phone, full address, or full account
    // number may survive in a real fixture.
    const results = runAllFixtures(manifests, true);
    expect(results).toHaveLength(manifests.length);
    for (const r of results) {
      expect(r.manifestValid, `${r.fixtureId}: manifest invalid`).toBe(true);
      expect(r.redactionGatePassed, `${r.fixtureId}: redaction gate failed — ${r.redactionViolations.join("; ")}`).toBe(true);
      expect(r.redactionViolations).toEqual([]);
    }

    // Report coverage — informational, not a failure: a partial
    // set still passes the gate.
    const missing = EXPECTED_IDS.filter((id) => !presentIds.has(id));
    if (missing.length > 0) {
      console.log(`[test 33 gate] real fixtures present: ${[...presentIds].sort().join(", ")}; still missing: ${missing.join(", ")}`);
    } else {
      console.log("[test 33 gate] all 16 real fixtures present (FX-01–FX-16).");
    }
    // Nothing is scored here: runFixture scores only with actual
    // build output, which this gate does not supply.
    expect(results.every((r) => r.audit.startsWith("NOT_RUN"))).toBe(true);
  });
});
